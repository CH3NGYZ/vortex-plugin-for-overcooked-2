'use strict';

const fs = require('fs');
const path = require('path');

const GAME_ID = 'overcooked2';
const FRAMEWORK_TYPE = 'oc2-bepinex-framework';
const PLUGIN_TYPE = 'oc2-bepinex-plugin';
const MAP_TYPE = 'oc2-diylevel-map';
const FRAMEWORK_BOOTSTRAP = '.doorstop_version';
const FRAMEWORK_HOOK = 'winhttp.dll';
const FRAMEWORK_CONFIG = 'doorstop_config.ini';
const FRAMEWORK_CORE = 'BepInEx/core/BepInEx.dll';
const FRAMEWORK_PRELOADER = 'BepInEx/core/BepInEx.Preloader.dll';
const FRAMEWORK_DEPENDENCIES = [
  { name: 'BepInEx bootstrap', relativePath: FRAMEWORK_BOOTSTRAP },
  { name: 'BepInEx Windows x86 hook', relativePath: FRAMEWORK_HOOK },
  { name: 'BepInEx Doorstop configuration', relativePath: FRAMEWORK_CONFIG },
  { name: 'BepInEx core', relativePath: FRAMEWORK_CORE },
  { name: 'BepInEx preloader', relativePath: FRAMEWORK_PRELOADER },
];
const FRAMEWORK_REQUIRED = FRAMEWORK_DEPENDENCIES.map((dependency) => dependency.relativePath);
const MAP_ROOT = 'BepInEx/plugins/OC2DIYLevel/levels';
const PLUGIN_ROOT = 'BepInEx/plugins';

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

function copyInstructions(files, type) {
  const destinations = new Set();
  const instructions = files.map((file) => {
    const key = file.destination.toLowerCase();
    if (destinations.has(key)) {
      throw new Error('Conflicting archive destination: ' + file.destination);
    }
    destinations.add(key);
    return { type: 'copy', source: file.source, destination: path.join(...file.destination.split('/')) };
  });
  instructions.push({ type: 'setmodtype', value: type });
  return instructions;
}

function mapSets(entries) {
  if (entries.some((file) => /\.(dll|exe|so|dylib)$/i.test(file.relative))) {
    return [];
  }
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
    .map((file) => ({ ...file, destination: PLUGIN_ROOT + '/' + file.relative.slice(root.length) }));
}

function frameworkFiles(entries) {
  const core = entries.find((file) => file.relative.toLowerCase().endsWith('/bepinex/core/bepinex.dll')
    || file.relative.toLowerCase() === 'bepinex/core/bepinex.dll');
  if (core === undefined) {
    return undefined;
  }
  const coreIndex = core.parts.findIndex((part) => part.toLowerCase() === 'bepinex');
  const prefix = core.parts.slice(0, coreIndex).join('/');
  const prefixPath = prefix ? prefix + '/' : '';
  const required = new Set(FRAMEWORK_REQUIRED.map((file) => prefixPath + file));
  if (!requiredIsPresent(entries, required)) {
    return undefined;
  }
  const frameworkEntries = prefixPath
    ? entries.filter((file) => file.relative.toLowerCase().startsWith(prefixPath.toLowerCase()))
    : entries;
  return frameworkEntries.map((file) => ({
    ...file,
    destination: file.relative.slice(prefixPath.length),
  }));
}

function requiredIsPresent(entries, required) {
  const names = new Set(entries.map((file) => file.relative.toLowerCase()));
  return [...required].every((file) => names.has(file.toLowerCase()));
}

function isX64Archive(archivePath) {
  return /(?:^|[_-])(?:win_)?x64(?:[_-]|\.)/i.test(path.basename(archivePath || ''));
}

function assertX86PeBuffer(contents, label) {
  const hasDosHeader = Buffer.isBuffer(contents)
    && contents.length >= 0x40
    && contents.toString('ascii', 0, 2) === 'MZ';
  if (!hasDosHeader) {
    throw new Error('The BepInEx framework ' + label + ' is not a PE file.');
  }
  const peOffset = contents.readUInt32LE(0x3c);
  const hasX86Machine = peOffset + 6 <= contents.length
    && contents.toString('ascii', peOffset, peOffset + 4) === 'PE\0\0'
    && contents.readUInt16LE(peOffset + 4) === 0x014c;
  if (!hasX86Machine) {
    throw new Error('The BepInEx framework must be the x86 asset.');
  }
}

async function assertX86Pe(filePath, label) {
  assertX86PeBuffer(await fs.promises.readFile(filePath), label);
}

async function validateFrameworkInstallation(gamePath) {
  await assertX86Pe(path.join(gamePath, FRAMEWORK_HOOK), FRAMEWORK_HOOK);
  await assertX86Pe(path.join(gamePath, ...FRAMEWORK_CORE.split('/')), FRAMEWORK_CORE);
  await assertX86Pe(path.join(gamePath, ...FRAMEWORK_PRELOADER.split('/')), FRAMEWORK_PRELOADER);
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
  return { instructions: copyInstructions(outputs, MAP_TYPE) };
}

function testFramework(files, gameId, archivePath) {
  if (gameId !== GAME_ID || isX64Archive(archivePath)) {
    return Promise.resolve({ supported: false, requiredFiles: [] });
  }
  const entries = archiveFiles(files);
  const framework = frameworkFiles(entries);
  return Promise.resolve({
    supported: framework !== undefined,
    requiredFiles: framework === undefined ? [] : FRAMEWORK_REQUIRED.map((required) =>
      framework.find((file) => file.destination.toLowerCase() === required.toLowerCase())?.source),
  });
}

async function installFramework(files, destinationPath, gameId, progress, choices, unattended, archivePath) {
  if (gameId !== GAME_ID) {
    throw new Error('Unsupported game.');
  }
  if (isX64Archive(archivePath)) {
    throw new Error('The Overcooked 2 extension requires the BepInEx Windows x86 asset.');
  }
  const entries = archiveFiles(files);
  const framework = frameworkFiles(entries);
  if (framework === undefined) {
    throw new Error(
      'Expected a complete BepInEx x86 archive with Doorstop files, BepInEx.dll and BepInEx.Preloader.dll.',
    );
  }
  const hook = framework.find((file) => file.destination.toLowerCase() === FRAMEWORK_HOOK);
  const core = framework.find((file) =>
    file.destination.toLowerCase() === FRAMEWORK_CORE.toLowerCase());
  const preloader = framework.find((file) =>
    file.destination.toLowerCase() === FRAMEWORK_PRELOADER.toLowerCase());
  if (hook === undefined || core === undefined || preloader === undefined) {
    throw new Error('The BepInEx framework archive is missing a required x86 loader file.');
  }
  await assertX86Pe(path.join(destinationPath, ...hook.relative.split('/')), FRAMEWORK_HOOK);
  await assertX86Pe(path.join(destinationPath, ...core.relative.split('/')), FRAMEWORK_CORE);
  await assertX86Pe(path.join(destinationPath, ...preloader.relative.split('/')), FRAMEWORK_PRELOADER);
  return { instructions: copyInstructions(framework, FRAMEWORK_TYPE) };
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
  return Promise.resolve({ instructions: copyInstructions(outputs, PLUGIN_TYPE) });
}

module.exports = {
  GAME_ID,
  FRAMEWORK_TYPE,
  FRAMEWORK_DEPENDENCIES,
  PLUGIN_TYPE,
  MAP_TYPE,
  testMaps,
  installMaps,
  testFramework,
  installFramework,
  validateFrameworkInstallation,
  testPlugins,
  installPlugins,
};
