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
  const entries = files.map((source) => {
    const directory = /[\\/]$/.test(source);
    const relative = source.replace(/\\/g, '/').replace(/\/$/, '');
    const parts = relative.split('/');
    if (parts.some((part) => !part || part === '.' || part === '..'
      || /[<>:"|?*\x00-\x1f]/.test(part) || /[. ]$/.test(part)
      || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) {
      throw new Error('Unsafe archive path: ' + source);
    }
    return { source, relative, parts, directory };
  });
  const names = new Map();
  for (const entry of entries) {
    const key = entry.relative.toLowerCase();
    if (names.has(key) && (!entry.directory || !names.get(key))) {
      throw new Error('Conflicting archive destination: ' + entry.source);
    }
    names.set(key, entry.directory);
  }
  for (const entry of entries) {
    for (let length = 1; length < entry.parts.length; length += 1) {
      if (names.get(entry.parts.slice(0, length).join('/').toLowerCase()) === false) {
        throw new Error('Conflicting archive destination: ' + entry.source);
      }
    }
  }
  return entries.filter((file) => !file.directory && !file.parts.includes('__MACOSX')
    && !/^(?:\.DS_Store|\._.*|Thumbs\.db)$/i.test(file.parts.at(-1)));
}

function isDocumentation(file) {
  return /^(?:readme|license|licence|changelog|changes|copying)(?:[-_ ][\w -]+)?(?:\.(?:txt|md|rst|html?|pdf))?$/i
    .test(file.parts.at(-1));
}

function filesUnderRoot(entries, root) {
  const prefix = root.toLowerCase();
  const outside = entries.filter((file) => !file.relative.toLowerCase().startsWith(prefix));
  if (outside.some((file) => !isDocumentation(file))) {
    throw new Error('Conflicting archive roots. Split the package first.');
  }
  return entries.filter((file) => file.relative.toLowerCase().startsWith(prefix));
}

function archiveDirectoryName(archivePath, extractedPath) {
  const name = path.posix.basename((archivePath || extractedPath || '').replace(/\\/g, '/'))
    .replace(/\.installing$/i, '').replace(/\.(?:zip|7z|rar)$/i, '');
  archiveFiles([name]);
  return name;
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
  const sets = mapCandidates(entries);
  if (sets.length === 0) {
    return sets;
  }
  const layouts = new Set();
  for (const set of sets) {
    const parts = set.root.split('/');
    const index = parts.findIndex((part) => /^(bepinex|plugins|oc2diylevel|levels)$/i.test(part));
    if (index >= 0 && !/^(?:(?:(?:bepinex\/)?plugins\/)?oc2diylevel\/)?levels\/[^/]+$/i
      .test(parts.slice(index).join('/'))) {
      throw new Error('Conflicting map root. Use OC2DIYLevel/levels/<map-set> for a deployed layout.');
    }
    if (set.root === '.' && entries.some((file) =>
      /^(?:bepinex|plugins|oc2diylevel|levels|doorstop_config\.ini|\.doorstop_version)$/i.test(file.parts[0]))) {
      throw new Error('Conflicting map roots. The loose map contains a separate deployed layout.');
    }
    layouts.add(index < 0 ? '' : path.posix.dirname(set.root).toLowerCase());
  }
  if (layouts.size !== 1) {
    throw new Error('Conflicting map roots. Split loose and deployed map layouts first.');
  }
  if (entries.some((file) => !isDocumentation(file) && !sets.some((set) =>
    set.root === '.' || file.relative.toLowerCase().startsWith(set.root.toLowerCase() + '/')))) {
    throw new Error('Conflicting archive roots. The map package contains files outside its map sets.');
  }
  return sets;
}

function isLoaderInfo(file) {
  return /^info/i.test(file.parts.at(-1));
}

function mapCandidates(entries) {
  const setsByRoot = new Map();
  for (const info of entries.filter(isLoaderInfo)) {
    const root = path.posix.dirname(info.relative);
    const key = root.toLowerCase();
    const set = setsByRoot.get(key) || { root, infoFiles: [] };
    set.infoFiles.push(info);
    setsByRoot.set(key, set);
  }
  // Detect on ModManager's info/info_ convention, plus the supported info.bundle-style names.
  // Validate all info* siblings: DIYLevel itself may try any one of them.
  return [...setsByRoot].filter(([key, set]) =>
    set.infoFiles.some((info) => /^info(?:$|[_.])/i.test(info.parts.at(-1)))
    && entries.some((file) => path.posix.dirname(file.relative).toLowerCase() === key
      && path.posix.extname(file.relative) === '' && !isLoaderInfo(file) && !isDocumentation(file)))
    .map(([, set]) => set);
}

function isDll(file) {
  return /\.dll$/i.test(file.relative);
}

function pluginLayout(entries) {
  if (!entries.some(isDll)) {
    return undefined;
  }
  if (entries.some((file) => /^(winhttp|version|doorstop.*|bepinex)\.dll$/i.test(file.parts.at(-1))
    || /(^|\/)bepinex\/(?!plugins\/)/i.test(file.relative)
    || /(^|\/)(?:doorstop_config\.ini|\.doorstop_version)$/i.test(file.relative))) {
    throw new Error('Install the BepInEx loader, patchers and configuration separately. Use a plugin-only package.');
  }

  const maps = mapCandidates(entries);
  const names = new Set(entries.map((file) => file.relative.toLowerCase()));
  const diyLevelOwnsMaps = maps.length > 0 && maps.every((set) => {
    const match = /^((?:.*\/)?oc2diylevel)\/levels\/[^/]+$/i.exec(set.root);
    return match && names.has(match[1].toLowerCase() + '/oc2diylevel.dll');
  });
  if (maps.length > 0 && !diyLevelOwnsMaps) {
    if (maps.length !== 1) {
      throw new Error('The archive mixes one plugin payload with multiple map roots. Package each custom map separately.');
    }
    return {
      payload: entries.filter((entry) => !isDocumentation(entry)),
      mixedMap: maps[0],
    };
  }

  // The published DIYLevel archive is flat: OC2DIYLevel.dll and common resources
  // are siblings at ZIP root. Also accept one named DIYLevel/OC2DIYLevel/ wrapper.
  const diyLevel = entries.find((entry) => /^oc2diylevel\.dll$/i.test(entry.parts.at(-1))
    && entry.parts.length <= 2);
  if (diyLevel !== undefined) {
    const prefix = path.posix.dirname(diyLevel.relative);
    const common = prefix === '.' ? 'common' : prefix + '/common';
    if (entries.some((entry) => entry.relative.toLowerCase() === common.toLowerCase()
      || entry.relative.toLowerCase().startsWith(common.toLowerCase() + '/'))) {
      return { payload: entries.filter((entry) => !isDocumentation(entry)), diyLevel: prefix === '.' ? '' : prefix };
    }
  }

  const roots = new Set();
  for (const file of entries.filter((entry) => !isDocumentation(entry))) {
    const index = file.parts.slice(0, -1).findIndex((part, depth) => /^bepinex$/i.test(part)
      || (/^plugins$/i.test(part) && (depth === 0 || isDll(file))));
    if (index >= 0) {
      const length = /^bepinex$/i.test(file.parts[index]) ? index + 2 : index + 1;
      roots.add(file.parts.slice(0, length).join('/').toLowerCase() + '/');
    }
  }
  if (roots.size > 1) {
    throw new Error('The archive mixes plugin roots. Split the package first.');
  }
  const root = [...roots][0] || '';
  const payload = filesUnderRoot(entries, root);

  // As in ModManager, give mixed loose payloads their own folder. Single directories
  // already have a namespace, and archives of only root DLLs can deploy directly.
  const layoutFiles = payload.filter((entry) => !isDocumentation(entry));
  const singleDirectory = layoutFiles.every((file) => file.parts.length > 1)
    && new Set(layoutFiles.map((file) => file.parts[0].toLowerCase())).size === 1;
  const onlyRootDlls = layoutFiles.every((file) => file.parts.length === 1 && isDll(file));
  const stripParts = root === '' ? 0 : root.split('/').length - 1;
  return { payload, stripParts, needsDirectory: stripParts === 0 && !singleDirectory && !onlyRootDlls };
}

function frameworkFiles(entries) {
  const cores = entries.filter((file) => /(?:^|\/)bepinex\/core\/bepinex\.dll$/i.test(file.relative));
  const prefixes = cores.map((file) => file.relative.slice(0, -FRAMEWORK_CORE.length))
    .filter((prefix) => requiredIsPresent(entries,
      new Set(FRAMEWORK_REQUIRED.map((required) => prefix + required))));
  if (prefixes.length === 0) {
    return undefined;
  }
  if (prefixes.length !== 1) {
    throw new Error('Conflicting framework roots. Install one framework package at a time.');
  }
  const prefix = prefixes[0];
  const framework = filesUnderRoot(entries, prefix).map((file) => ({
    ...file, destination: file.relative.slice(prefix.length),
  }));
  if (framework.some((file) => !/^bepinex\//i.test(file.destination)
    && !FRAMEWORK_REQUIRED.some((required) => required.toLowerCase() === file.destination.toLowerCase())
    && !isDocumentation(file))) {
    throw new Error('Conflicting framework payload. Keep the loader and BepInEx tree together.');
  }
  return framework;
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
  const mapNames = new Set();
  // Match ModManager's closest-info-directory ownership for nested map sets.
  const orderedSets = [...sets].sort((left, right) => right.root.length - left.root.length);
  const owners = new Map(entries.map((file) => [file.source, orderedSets.find((set) =>
    set.root === '.' || file.relative.toLowerCase().startsWith(set.root.toLowerCase() + '/'))]));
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
      ? archiveDirectoryName(archivePath, destinationPath)
      : path.posix.basename(set.root);
    if (mapNames.has(name.toLowerCase())) {
      throw new Error('Conflicting map-set destination: ' + name);
    }
    mapNames.add(name.toLowerCase());
    if (/^(levels|plugins|bepinex|oc2diylevel)$/i.test(name)) {
      throw new Error('Give the map-set its own named directory or a descriptive archive name.');
    }
    const prefix = set.root === '.' ? '' : set.root + '/';
    for (const file of entries.filter((entry) => owners.get(entry.source) === set)) {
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
  const supported = gameId === GAME_ID && pluginLayout(archiveFiles(files)) !== undefined;
  return Promise.resolve({ supported, requiredFiles: [] });
}

function installPlugins(files, destinationPath, gameId, progress, choices, unattended, archivePath) {
  if (gameId !== GAME_ID) {
    throw new Error('Unsupported game.');
  }
  const layout = pluginLayout(archiveFiles(files));
  if (layout === undefined) {
    throw new Error('Expected a BepInEx plugin DLL package.');
  }
  if (layout.diyLevel !== undefined) {
    return Promise.resolve({ instructions: copyInstructions(layout.payload.map((file) => {
      const relative = layout.diyLevel === '' ? file.relative
        : file.relative.slice(layout.diyLevel.length + 1);
      return { ...file, destination: PLUGIN_ROOT + '/OC2DIYLevel/' + relative };
    }), PLUGIN_TYPE) });
  }
  if (layout.mixedMap !== undefined) {
    const set = layout.mixedMap;
    const name = set.root === '.'
      ? archiveDirectoryName(archivePath, destinationPath)
      : path.posix.basename(set.root);
    if (/^(levels|plugins|bepinex|oc2diylevel)$/i.test(name)) {
      throw new Error('Give the custom map package its own named directory or a descriptive archive name.');
    }
    const prefix = set.root === '.' ? '' : set.root + '/';
    const outputs = layout.payload.map((file) => {
      const relative = prefix !== '' && file.relative.toLowerCase().startsWith(prefix.toLowerCase())
        ? file.relative.slice(prefix.length)
        : file.relative;
      return { ...file, destination: MAP_ROOT + '/' + name + '/' + relative };
    });
    return Promise.resolve({ instructions: copyInstructions(outputs, MAP_TYPE) });
  }
  const target = layout.needsDirectory
    ? PLUGIN_ROOT + '/' + archiveDirectoryName(archivePath, destinationPath) : PLUGIN_ROOT;
  const outputs = layout.payload.map((file) => ({
    ...file, destination: target + '/' + file.parts.slice(layout.stripParts).join('/'),
  }));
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
