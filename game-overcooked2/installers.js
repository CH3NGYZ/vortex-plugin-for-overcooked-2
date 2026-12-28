'use strict';

const fs = require('fs');
const path = require('path');

const GAME_ID = 'overcooked2';
const MAP_ROOT = 'OC2DIYLevel/levels';

function archiveFiles(files) {
  return files.filter((file) => !/[\\/]$/.test(file)).map((source) => {
    const relative = source.replace(/\\/g, '/');
    const parts = relative.split('/');
    if (parts.some((part) => !part || part === '.' || part === '..'
      || /[<>:"|?*\x00-\x1f]/.test(part) || /[. ]$/.test(part)
      || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) {
      throw new Error('Unsafe archive path: ' + source);
    }
    return { source, relative, parts };
  }).filter((file) => file.parts[0] !== '__MACOSX' && !file.parts.includes('.DS_Store'));
}

function mapSets(entries) {
  if (entries.some((file) => /\.(dll|exe|so|dylib)$/i.test(file.relative))) {
    return [];
  }
  // DIYLevel searches each set directory with GetFiles("info*").
  const setsByRoot = new Map();
  for (const info of entries.filter((file) => /^info/i.test(path.posix.basename(file.relative)))) {
    const root = path.posix.dirname(info.relative);
    const key = root.toLowerCase();
    const set = setsByRoot.get(key) || { root, infoFiles: [] };
    set.infoFiles.push(info);
    setsByRoot.set(key, set);
  }
  return [...setsByRoot.values()].filter((set) => entries.some((file) =>
    path.posix.dirname(file.relative).toLowerCase() === set.root.toLowerCase()
      && path.posix.extname(file.relative) === ''
      && !/^info/i.test(path.posix.basename(file.relative))));
}

function pluginFiles(entries) {
  const dlls = entries.filter((file) => /\.dll$/i.test(file.relative));
  if (dlls.length === 0) {
    return undefined;
  }
  if (entries.some((file) => /^(winhttp|version|doorstop.*|bepinex)\.dll$/i.test(path.posix.basename(file.relative))
    || /(^|\/)bepinex\/(?!plugins\/)/i.test(file.relative)
    || /(^|\/)doorstop_config\.ini$/i.test(file.relative))) {
    throw new Error('Install the BepInEx loader, patchers and configuration separately. Use a plugin-only package.');
  }
  const roots = new Map();
  for (const file of dlls) {
    const index = file.parts.findIndex((part) => /^plugins$/i.test(part));
    const root = index < 0 ? '' : file.parts.slice(0, index + 1).join('/') + '/';
    const key = root.toLowerCase();
    if (!roots.has(key)) {
      roots.set(key, root);
    }
  }
  if (roots.size !== 1) {
    throw new Error('The archive mixes plugin roots. Split the package first.');
  }
  const root = [...roots.values()][0];
  const normalizedRoot = root.toLowerCase();
  return entries.filter((file) => file.relative.toLowerCase().startsWith(normalizedRoot))
    .map((file) => ({ ...file, destination: file.relative.slice(root.length) }));
}

function copyInstructions(files) {
  const destinations = new Set();
  return files.map((file) => {
    const key = file.destination.toLowerCase();
    if (destinations.has(key)) {
      throw new Error('Conflicting archive destination: ' + file.destination);
    }
    destinations.add(key);
    return { type: 'copy', source: file.source, destination: path.join(...file.destination.split('/')) };
  });
}

function testMaps(files, gameId) {
  if (gameId !== GAME_ID) {
    return Promise.resolve({ supported: false, requiredFiles: [] });
  }
  const sets = mapSets(archiveFiles(files));
  return Promise.resolve({
    supported: sets.length > 0,
    requiredFiles: sets.flatMap((set) => set.infoFiles.map((info) => info.source)),
  });
}

async function installMaps(files, destinationPath, gameId, progress, choices, unattended, archivePath) {
  if (gameId !== GAME_ID) {
    throw new Error('Unsupported game.');
  }
  const entries = archiveFiles(files);
  const sets = mapSets(entries);
  if (sets.length === 0) {
    throw new Error('Expected a DIYLevel map-set with an info* bundle and a sibling content bundle.');
  }
  const outputs = [];
  for (const set of sets) {
    for (const info of set.infoFiles) {
      const handle = await fs.promises.open(path.join(destinationPath, ...info.relative.split('/')), 'r');
      try {
        const header = Buffer.alloc(9);
        await handle.read(header, 0, header.length, 0);
        if (!/^Unity(FS|Raw|Web)\x00/.test(header.toString('ascii'))) {
          throw new Error('The map info file is not a Unity AssetBundle: ' + info.source);
        }
      } finally {
        await handle.close();
      }
    }
    const name = set.root === '.'
      ? path.basename(archivePath || destinationPath).replace(/(?:\.(?:zip|7z|rar)|\.installing)$/i, '')
      : path.posix.basename(set.root);
    // Reuse archive path validation for the inferred loose-map name.
    archiveFiles([name]);
    if (/^(levels|plugins|bepinex|oc2diylevel)$/i.test(name)) {
      throw new Error('Give the map-set its own named directory or a descriptive archive name.');
    }
    const prefix = set.root === '.' ? '' : set.root + '/';
    const normalizedPrefix = prefix.toLowerCase();
    for (const file of entries.filter((entry) => entry.relative.toLowerCase().startsWith(normalizedPrefix))) {
      outputs.push({ ...file, destination: MAP_ROOT + '/' + name + '/' + file.relative.slice(prefix.length) });
    }
  }
  return { instructions: copyInstructions(outputs) };
}

function testPlugins(files, gameId) {
  const supported = gameId === GAME_ID && pluginFiles(archiveFiles(files)) !== undefined;
  return Promise.resolve({ supported, requiredFiles: [] });
}

function installPlugins(files, destinationPath, gameId) {
  if (gameId !== GAME_ID) {
    throw new Error('Unsupported game.');
  }
  const outputs = pluginFiles(archiveFiles(files));
  if (outputs === undefined) {
    throw new Error('Expected a BepInEx plugin DLL package.');
  }
  return Promise.resolve({ instructions: copyInstructions(outputs) });
}

module.exports = { GAME_ID, testMaps, installMaps, testPlugins, installPlugins };
