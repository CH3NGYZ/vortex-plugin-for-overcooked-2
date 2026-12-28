'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const installers = require('../game-overcooked2/installers');
const manifest = require('../game-overcooked2/info.json');

const runtime = path.resolve(__dirname, '../game-overcooked2');
const testTempRoot = path.resolve(__dirname, '../TMP');
const removeTestTempRoot = !fs.existsSync(testTempRoot);
const slash = (value) => value.replace(/\\/g, '/');

function register(apiOverrides = {}, gamePath = 'C:/Games/Overcooked! 2') {
  const games = [];
  const handlers = [];
  const modTypes = [];
  const notifications = [];
  const discovered = gamePath === null ? {} : {
    [installers.GAME_ID]: { path: gamePath },
  };
  const api = {
    fs: {
      ensureDirWritableAsync: async () => {},
      statAsync: async () => ({}),
    },
    util: {
      GameStoreHelper: {
        findByAppId: async (id, store) => {
          assert.equal(id, '728880');
          assert.equal(store, 'steam');
          return { gamePath: 'C:/Games/Overcooked! 2' };
        },
      },
      getSafe: (value, segments, fallback) => {
        let current = value;
        for (const segment of segments) {
          if (current === undefined || current === null) {
            return fallback;
          }
          current = current[segment];
        }
        return current === undefined ? fallback : current;
      },
      ProcessCanceled: Error,
    },
    ...apiOverrides,
  };
  const sandbox = {
    module: { exports: {} },
    require: (name) => name === '@nexusmods/vortex-api' ? api : require(path.isAbsolute(name)
      || !name.startsWith('.') ? name : path.join(runtime, name)),
  };
  vm.runInNewContext(fs.readFileSync(path.join(runtime, 'index.js'), 'utf8'), sandbox);
  assert.equal(sandbox.module.exports.default({
    registerGame: (game) => games.push(game),
    registerInstaller: (id, priority, supports, install) => handlers.push({ id, priority, supports, install }),
    registerModType: (id, priority, isSupported, getPath, testType, options) =>
      modTypes.push({ id, priority, isSupported, getPath, test: testType, options }),
    api: {
      getState: () => ({ settings: { gameMode: { discovered } } }),
      sendNotification: (notification) => notifications.push(notification),
    },
  }), true);
  return { game: games[0], handlers, modTypes, notifications };
}

async function installMap(files, archiveName = 'Weekend.zip', contents = {}) {
  fs.mkdirSync(testTempRoot, { recursive: true });
  const extracted = fs.mkdtempSync(path.join(testTempRoot, 'oc2-vortex-test-'));
  try {
    for (const file of files.filter((name) => !/[\\/]$/.test(name))) {
      const target = path.join(extracted, ...slash(file).split('/'));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, contents[file] || Buffer.from('UnityFS\0synthetic-test-data'));
    }
    return await installers.installMaps(files, extracted, 'overcooked2', undefined, undefined,
      undefined, path.join(testTempRoot, archiveName));
  } finally {
    fs.rmSync(extracted, { recursive: true, force: true });
  }
}

function destinations(result) {
  return result.instructions.filter((instruction) => instruction.type === 'copy').map((instruction) => {
    return slash(instruction.destination);
  });
}

function pe(machine) {
  const buffer = Buffer.alloc(0x100);
  buffer.write('MZ', 0, 'ascii');
  buffer.writeUInt32LE(0x80, 0x3c);
  Buffer.from([0x50, 0x45, 0x00, 0x00]).copy(buffer, 0x80);
  buffer.writeUInt16LE(machine, 0x84);
  return buffer;
}

function x86Pe() {
  return pe(0x014c);
}

function x64Pe() {
  return pe(0x8664);
}

function writeSetupGame(rootPath, hookContents = x86Pe()) {
  const files = [
    ['.doorstop_version', Buffer.from('4.5.0')],
    ['winhttp.dll', hookContents],
    ['doorstop_config.ini', Buffer.from('targetAssembly=BepInEx\\\\core\\\\BepInEx.Preloader.dll')],
    ['BepInEx/core/BepInEx.dll', x86Pe()],
    ['BepInEx/core/BepInEx.Preloader.dll', x86Pe()],
    ['BepInEx/plugins/OC2DIYLevel/OC2DIYLevel.dll', Buffer.from('test')],
    ['BepInEx/plugins/OC2DIYLevel/common/.keep', Buffer.from('test')],
  ];
  for (const [relative, contents] of files) {
    const filePath = path.join(rootPath, ...relative.split('/'));
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, contents);
  }
}

async function installFramework(files, archiveName = 'BepInEx_win_x86_5.4.23.5.zip', contents = {}) {
  fs.mkdirSync(testTempRoot, { recursive: true });
  const extracted = fs.mkdtempSync(path.join(testTempRoot, 'oc2-vortex-framework-'));
  try {
    for (const file of files.filter((name) => !/[\\/]$/.test(name))) {
      const target = path.join(extracted, ...slash(file).split('/'));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const fallback = /\.dll$/i.test(file) ? x86Pe() : Buffer.from('synthetic framework file');
      const fileContents = Object.prototype.hasOwnProperty.call(contents, file) ? contents[file] : fallback;
      fs.writeFileSync(target, fileContents);
    }
    return await installers.installFramework(files, extracted, 'overcooked2', undefined,
      undefined, undefined, path.join(testTempRoot, archiveName));
  } finally {
    fs.rmSync(extracted, { recursive: true, force: true });
  }
}

test('runtime manifest has the Nexus numeric ID and required local metadata', () => {
  assert.equal(manifest.id, 'game-overcooked2');
  assert.equal(manifest.name, 'Overcooked 2');
  assert.equal(manifest.gameId, 5891);
  assert.notEqual(manifest.gameId, 728880);
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  for (const key of ['author', 'description']) {
    assert.equal(typeof manifest[key], 'string');
    assert.ok(manifest[key].length > 0);
  }
  assert.deepEqual(fs.readdirSync(runtime).sort(), ['gameart.png', 'index.js', 'info.json', 'installers.js']);
});

test('entry point registers actual Steam discovery, manual-path markers and deployment root', async () => {
  const { game, handlers, modTypes } = register();
  assert.equal(game.id, 'overcooked2');
  assert.equal(game.name, manifest.name);
  assert.equal(game.details.steamAppId, 728880);
  assert.equal(game.environment.SteamAPPId, '728880');
  assert.equal(await game.queryPath(), 'C:/Games/Overcooked! 2');
  assert.equal(game.executable(), 'Overcooked2.exe');
  assert.deepEqual(Array.from(game.requiredFiles, slash), [
    'Overcooked2.exe', 'Overcooked2_Data/globalgamemanagers',
  ]);
  assert.equal(slash(game.queryModPath()), '.');
  assert.equal(game.mergeMods, true);
  assert.equal(game.logo, 'gameart.png');
  assert.deepEqual(handlers.map((handler) => handler.priority), [10, 25, 30, 99]);
  assert.deepEqual(modTypes.map((modType) => modType.id), [
    installers.FRAMEWORK_TYPE, installers.PLUGIN_TYPE, installers.MAP_TYPE,
  ]);
  for (const modType of modTypes) {
    assert.equal(modType.isSupported(game.id), true);
    assert.equal(modType.isSupported('anothergame'), false);
    assert.equal(modType.getPath(game), 'C:/Games/Overcooked! 2');
    assert.equal(await modType.test([], game.id), false);
  }
  const undiscovered = register({}, null);
  assert.equal(undiscovered.modTypes[0].getPath(undiscovered.game), undefined);
  assert.equal(handlers[0].install, installers.installFramework);
  assert.equal(handlers[1].install, installers.installMaps);
  assert.equal(handlers[2].install, installers.installPlugins);
  assert.equal((await handlers[3].supports(['README.md'], game.id)).supported, true);
  for (const handler of handlers) {
    assert.equal((await handler.supports(['Mod.dll'], 'anothergame')).supported, false);
  }
  await assert.rejects(handlers[3].install(), /Unsupported OC2 archive/);
});

test('setup reports separate dependencies and creates only the deployment root', async () => {
  const directories = [];
  const { game, notifications } = register({ fs: {
    ensureDirWritableAsync: async (directory) => directories.push(slash(directory)),
    statAsync: async () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }); },
  } });
  await game.setup({ path: 'C:/Games/OC2' });
  assert.deepEqual(directories, ['C:/Games/OC2/BepInEx/plugins']);
  assert.equal(notifications.length, 1);
  assert.match(notifications[0].message, /BepInEx/);
  assert.match(notifications[0].message, /DIYLevel/);
  assert.match(notifications[0].message, /common assets/);
});

test('setup accepts present x86 dependencies and propagates access errors', async () => {
  fs.mkdirSync(testTempRoot, { recursive: true });
  const readyRoot = fs.mkdtempSync(path.join(testTempRoot, 'oc2-setup-ready-'));
  try {
    writeSetupGame(readyRoot);
    const ready = register({ fs: {
      ensureDirWritableAsync: async () => {},
      statAsync: (filePath) => fs.promises.stat(filePath),
    } });
    await ready.game.setup({ path: readyRoot });
    assert.equal(ready.notifications.length, 0);
  } finally {
    fs.rmSync(readyRoot, { recursive: true, force: true });
  }
  const denied = register({ fs: {
    ensureDirWritableAsync: async () => {},
    statAsync: async () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); },
  } });
  await assert.rejects(denied.game.setup({ path: 'C:/Games/OC2' }), /denied/);
});

test('setup reports an installed BepInEx loader with x64 bootstrap files as invalid', async () => {
  fs.mkdirSync(testTempRoot, { recursive: true });
  const wrongRoot = fs.mkdtempSync(path.join(testTempRoot, 'oc2-setup-x64-'));
  try {
    writeSetupGame(wrongRoot, x64Pe());
    const invalid = register({ fs: {
      ensureDirWritableAsync: async () => {},
      statAsync: (filePath) => fs.promises.stat(filePath),
    } });
    await invalid.game.setup({ path: wrongRoot });
    assert.equal(invalid.notifications.length, 1);
    assert.match(invalid.notifications[0].message, /valid BepInEx Windows x86 framework/);
  } finally {
    fs.rmSync(wrongRoot, { recursive: true, force: true });
  }
});

for (const prefix of ['', 'Release/', 'levels/', 'OC2DIYLevel/levels/',
  'BepInEx/plugins/OC2DIYLevel/levels/', 'Wrapper/BepInEx/plugins/OC2DIYLevel/levels/']) {
  test('map-set deployment removes wrapper directories from ' + (prefix || 'archive root'), async () => {
    const files = [prefix + 'Weekend/info', prefix + 'Weekend/kitchen', prefix + 'Weekend/textures/data'];
    assert.equal((await installers.testMaps(files, 'overcooked2')).supported, true);
    const output = await installMap(files);
    assert.equal(output.instructions.at(-1).value, installers.MAP_TYPE);
    assert.deepEqual(destinations(output), [
      'BepInEx/plugins/OC2DIYLevel/levels/Weekend/info',
      'BepInEx/plugins/OC2DIYLevel/levels/Weekend/kitchen',
      'BepInEx/plugins/OC2DIYLevel/levels/Weekend/textures/data',
    ]);
    const { game } = register();
    assert.deepEqual(output.instructions.filter((instruction) => instruction.type === 'copy').map((instruction) => slash(path.join(
      game.queryModPath(), instruction.destination,
    ))), [
      'BepInEx/plugins/OC2DIYLevel/levels/Weekend/info',
      'BepInEx/plugins/OC2DIYLevel/levels/Weekend/kitchen',
      'BepInEx/plugins/OC2DIYLevel/levels/Weekend/textures/data',
    ]);
    assert.deepEqual(output.instructions.filter((instruction) => instruction.type === 'copy')
      .map((instruction) => instruction.source), files);
  });
}

test('loose map bundles use the archive name exactly once', async () => {
  assert.deepEqual(destinations(await installMap(['info', 'kitchen', 'readme.txt'])), [
    'BepInEx/plugins/OC2DIYLevel/levels/Weekend/info', 'BepInEx/plugins/OC2DIYLevel/levels/Weekend/kitchen',
    'BepInEx/plugins/OC2DIYLevel/levels/Weekend/readme.txt',
  ]);
});

test('multiple map-sets and Windows separators preserve each set independently', async () => {
  const files = ['Pack\\levels\\A\\info', 'Pack\\levels\\A\\kitchen',
    'Pack\\levels\\B\\info_123', 'Pack\\levels\\B\\kitchen'];
  assert.deepEqual(destinations(await installMap(files)), [
    'BepInEx/plugins/OC2DIYLevel/levels/A/info', 'BepInEx/plugins/OC2DIYLevel/levels/A/kitchen',
    'BepInEx/plugins/OC2DIYLevel/levels/B/info_123', 'BepInEx/plugins/OC2DIYLevel/levels/B/kitchen',
  ]);
});

test('DIYLevel info* bundle names with extensions are accepted', async () => {
  const files = ['Set/info.bundle', 'Set/kitchen'];
  assert.equal((await installers.testMaps(files, 'overcooked2')).supported, true);
  assert.deepEqual(destinations(await installMap(files)), [
    'BepInEx/plugins/OC2DIYLevel/levels/Set/info.bundle', 'BepInEx/plugins/OC2DIYLevel/levels/Set/kitchen',
  ]);
});

test('every info* bundle in one set is validated before copying it once', async () => {
  const files = ['Set/info', 'Set/info_2', 'Set/kitchen'];
  const detection = await installers.testMaps(files, 'overcooked2');
  assert.deepEqual(detection.requiredFiles, ['Set/info', 'Set/info_2']);
  assert.equal((await installMap(files)).instructions.filter((instruction) => instruction.type === 'copy').length, 3);
  await assert.rejects(installMap(files, 'Set.zip', { 'Set/info_2': 'plain text' }),
    /not a Unity AssetBundle: .*info_2/);
});

test('info* candidates with non-AssetBundle contents are rejected during installation', async () => {
  const files = ['Set/info.txt', 'Set/kitchen'];
  assert.equal((await installers.testMaps(files, 'overcooked2')).supported, true);
  await assert.rejects(installMap(files, 'Set.zip', { 'Set/info.txt': 'plain text' }),
    /not a Unity AssetBundle/);
});

test('ordinary mods, JSON, empty levels and documentation do not match the map installer', async () => {
  for (const files of [
    ['Mod.dll'], ['OC2DIYLevel.dll', 'common'], ['Mod/info', 'Mod/content', 'Mod/Mod.dll'],
    ['Set/info.json', 'Set/map.json'], ['Set/info.bundle'],
    ['levels/'], ['Set/info'], ['Set/info', 'Set/readme.txt'], ['README.md'],
  ]) {
    assert.equal((await installers.testMaps(files, 'overcooked2')).supported, false, files.join(', '));
  }
});

test('map installation verifies the info bundle signature', async () => {
  await assert.rejects(installMap(['Set/info', 'Set/kitchen'], 'Set.zip', {
    'Set/info': 'ordinary informational text',
  }), /not a Unity AssetBundle/);
});

test('colliding map names and ambiguous loose names fail before returning instructions', async () => {
  await assert.rejects(installMap(['X/Set/info', 'X/Set/kitchen', 'Y/set/info', 'Y/set/kitchen']), /Conflicting/);
  await assert.rejects(installMap(['info', 'kitchen'], 'levels.zip'), /own named directory/);
});

test('complete BepInEx x86 framework package matches and deploys to the game root', async () => {
  const files = [
    '.doorstop_version', 'doorstop_config.ini', 'winhttp.dll',
    'BepInEx/core/BepInEx.dll', 'BepInEx/core/BepInEx.Preloader.dll',
  ];
  const detection = await installers.testFramework(files, 'overcooked2');
  assert.equal(detection.supported, true);
  assert.deepEqual(detection.requiredFiles, [
    '.doorstop_version', 'winhttp.dll', 'doorstop_config.ini',
    'BepInEx/core/BepInEx.dll', 'BepInEx/core/BepInEx.Preloader.dll',
  ]);
  const result = await installFramework(files);
  assert.deepEqual(destinations(result), [
    '.doorstop_version', 'doorstop_config.ini', 'winhttp.dll',
    'BepInEx/core/BepInEx.dll', 'BepInEx/core/BepInEx.Preloader.dll',
  ]);
  assert.equal(result.instructions.at(-1).type, 'setmodtype');
  assert.equal(result.instructions.at(-1).value, installers.FRAMEWORK_TYPE);
});

test('framework installer resolves loader paths case-insensitively', async () => {
  const files = [
    '.DOORSTOP_VERSION', 'WinHttp.dll', 'Doorstop_Config.ini',
    'BepInEx/Core/BepInEx.dll', 'BepInEx/Core/BepInEx.Preloader.dll',
  ];
  assert.equal((await installers.testFramework(files, 'overcooked2')).supported, true);
  assert.deepEqual(destinations(await installFramework(files)), files);
});

test('framework installer ignores files outside its archive wrapper', async () => {
  const files = [
    'Release/.doorstop_version', 'Release/doorstop_config.ini', 'Release/winhttp.dll',
    'Release/BepInEx/core/BepInEx.dll', 'Release/BepInEx/core/BepInEx.Preloader.dll', 'README.txt',
  ];
  const result = await installFramework(files);
  assert.deepEqual(destinations(result), [
    '.doorstop_version', 'doorstop_config.ini', 'winhttp.dll',
    'BepInEx/core/BepInEx.dll', 'BepInEx/core/BepInEx.Preloader.dll',
  ]);
});

test('framework matching requires bootstrap and core markers and rejects x64 packages', async () => {
  const incomplete = ['winhttp.dll', 'BepInEx/core/BepInEx.dll'];
  assert.equal((await installers.testFramework(incomplete, 'overcooked2')).supported, false);
  const complete = [
    '.doorstop_version', 'winhttp.dll', 'doorstop_config.ini',
    'BepInEx/core/BepInEx.dll', 'BepInEx/core/BepInEx.Preloader.dll',
  ];
  assert.equal((await installers.testFramework(complete, 'overcooked2', 'BepInEx_win_x64_public.zip')).supported, false);
  await assert.rejects(installFramework(complete, 'BepInEx_win_x86_public.zip', {
    'winhttp.dll': Buffer.from('not a PE'),
  }), /x86 asset|not a PE/);
});

for (const prefix of ['', 'plugins/', 'BepInEx/plugins/', 'Release/BepInEx/plugins/']) {
  test('ordinary plugin package deploys relative to plugins from ' + (prefix || 'archive root'), async () => {
    const files = [prefix + 'MyMod/MyMod.dll', prefix + 'MyMod/assets/data.json'];
    assert.equal((await installers.testPlugins(files, 'overcooked2')).supported, true);
    const result = await installers.installPlugins(files, '', 'overcooked2');
    assert.equal(result.instructions.at(-1).value, installers.PLUGIN_TYPE);
    assert.deepEqual(destinations(result), [
      'BepInEx/plugins/MyMod/MyMod.dll', 'BepInEx/plugins/MyMod/assets/data.json',
    ]);
  });
}

test('flat DLLs, Windows separators and independently supplied DIYLevel directory deploy correctly', async () => {
  assert.deepEqual(destinations(await installers.installPlugins(['Mod.dll'], '', 'overcooked2')), ['BepInEx/plugins/Mod.dll']);
  assert.deepEqual(destinations(await installers.installPlugins([
    'BepInEx\\plugins\\OC2DIYLevel\\OC2DIYLevel.dll', 'BepInEx\\plugins\\OC2DIYLevel\\common',
  ], '', 'overcooked2')), ['BepInEx/plugins/OC2DIYLevel/OC2DIYLevel.dll', 'BepInEx/plugins/OC2DIYLevel/common']);
});

test('plugin roots with different casing preserve all files and use one destination root', async () => {
  const files = [
    'BepInEx/plugins/MyMod/MyMod.dll',
    'BepInEx/Plugins/MyMod/assets/data.json',
    'BepInEx/Plugins/OtherMod/OtherMod.dll',
  ];
  assert.deepEqual(destinations(await installers.installPlugins(files, '', 'overcooked2')), [
    'BepInEx/plugins/MyMod/MyMod.dll', 'BepInEx/plugins/MyMod/assets/data.json', 'BepInEx/plugins/OtherMod/OtherMod.dll',
  ]);
});

test('loader archives and mixed plugin roots produce an actionable error', () => {
  for (const files of [
    ['BepInEx/core/BepInEx.dll', 'winhttp.dll'],
    ['BepInEx/plugins/Mod.dll', 'BepInEx/config/settings.cfg'],
    ['winhttp.dll', 'BepInEx/plugins/Mod.dll'],
    ['BepInEx/plugins/Mod.dll', 'Other.dll'],
    ['A/plugins/One.dll', 'B/plugins/Two.dll'],
  ]) {
    assert.throws(() => installers.testPlugins(files, 'overcooked2'), /separately|mixes plugin roots/);
  }
});

test('unsafe paths and case-insensitive file collisions are rejected', async () => {
  for (const file of ['../Mod.dll', '/Mod.dll', 'C:\\Mod.dll', 'Set/../Mod.dll',
    'Set/CON.dll', 'Set/file./Mod.dll', 'Set//Mod.dll', 'Set/Mod.dll:stream']) {
    assert.throws(() => installers.testMaps([file], 'overcooked2'), /Unsafe archive path/);
  }
  assert.throws(() => installers.installPlugins(['Mod.dll', 'mod.dll'], '', 'overcooked2'), /Conflicting/);
  assert.equal((await installers.testPlugins(['Set/info', 'Set/kitchen'], 'overcooked2')).supported, false);
  await assert.rejects(installers.installMaps([], '', 'anothergame'), /Unsupported game/);
  assert.throws(() => installers.installPlugins(['Mod.dll'], '', 'anothergame'), /Unsupported game/);
});

test.after(() => {
  if (!removeTestTempRoot || !fs.existsSync(testTempRoot)) {
    return;
  }
  if (fs.readdirSync(testTempRoot).length === 0) {
    fs.rmdirSync(testTempRoot);
  }
});
