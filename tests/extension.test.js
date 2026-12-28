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

function register(apiOverrides = {}) {
  const games = [];
  const handlers = [];
  const notifications = [];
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
    api: { sendNotification: (notification) => notifications.push(notification) },
  }), true);
  return { game: games[0], handlers, notifications };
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
  return result.instructions.map((instruction) => {
    assert.equal(instruction.type, 'copy');
    return slash(instruction.destination);
  });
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
  assert.deepEqual(fs.readdirSync(runtime).sort(), ['index.js', 'info.json', 'installers.js']);
});

test('entry point registers actual Steam discovery, manual-path markers and deployment root', async () => {
  const { game, handlers } = register();
  assert.equal(game.id, 'overcooked2');
  assert.equal(game.name, manifest.name);
  assert.equal(game.details.steamAppId, 728880);
  assert.equal(game.environment.SteamAPPId, '728880');
  assert.equal(await game.queryPath(), 'C:/Games/Overcooked! 2');
  assert.equal(game.executable(), 'Overcooked2.exe');
  assert.deepEqual(Array.from(game.requiredFiles, slash), [
    'Overcooked2.exe', 'Overcooked2_Data/globalgamemanagers',
  ]);
  assert.equal(slash(game.queryModPath()), 'BepInEx/plugins');
  assert.equal(game.mergeMods, true);
  assert.equal(game.logo, undefined);
  assert.deepEqual(handlers.map((handler) => handler.priority), [25, 30, 99]);
  assert.equal(handlers[0].install, installers.installMaps);
  assert.equal(handlers[1].install, installers.installPlugins);
  assert.equal((await handlers[2].supports(['README.md'], game.id)).supported, true);
  for (const handler of handlers) {
    assert.equal((await handler.supports(['Mod.dll'], 'anothergame')).supported, false);
  }
  await assert.rejects(handlers[2].install(), /Unsupported OC2 archive/);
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

test('setup accepts present dependencies and propagates access errors', async () => {
  const ready = register();
  await ready.game.setup({ path: 'C:/Games/OC2' });
  assert.equal(ready.notifications.length, 0);
  const denied = register({ fs: {
    ensureDirWritableAsync: async () => {},
    statAsync: async () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); },
  } });
  await assert.rejects(denied.game.setup({ path: 'C:/Games/OC2' }), /denied/);
});

for (const prefix of ['', 'Release/', 'levels/', 'OC2DIYLevel/levels/',
  'BepInEx/plugins/OC2DIYLevel/levels/', 'Wrapper/BepInEx/plugins/OC2DIYLevel/levels/']) {
  test('map-set deployment removes wrapper directories from ' + (prefix || 'archive root'), async () => {
    const files = [prefix + 'Weekend/info', prefix + 'Weekend/kitchen', prefix + 'Weekend/textures/data'];
    assert.equal((await installers.testMaps(files, 'overcooked2')).supported, true);
    const output = await installMap(files);
    assert.deepEqual(destinations(output), [
      'OC2DIYLevel/levels/Weekend/info',
      'OC2DIYLevel/levels/Weekend/kitchen',
      'OC2DIYLevel/levels/Weekend/textures/data',
    ]);
    const { game } = register();
    assert.deepEqual(output.instructions.map((instruction) => slash(path.join(
      game.queryModPath(), instruction.destination,
    ))), [
      'BepInEx/plugins/OC2DIYLevel/levels/Weekend/info',
      'BepInEx/plugins/OC2DIYLevel/levels/Weekend/kitchen',
      'BepInEx/plugins/OC2DIYLevel/levels/Weekend/textures/data',
    ]);
    assert.deepEqual(output.instructions.map((instruction) => instruction.source), files);
  });
}

test('loose map bundles use the archive name exactly once', async () => {
  assert.deepEqual(destinations(await installMap(['info', 'kitchen', 'readme.txt'])), [
    'OC2DIYLevel/levels/Weekend/info', 'OC2DIYLevel/levels/Weekend/kitchen',
    'OC2DIYLevel/levels/Weekend/readme.txt',
  ]);
});

test('multiple map-sets and Windows separators preserve each set independently', async () => {
  const files = ['Pack\\levels\\A\\info', 'Pack\\levels\\A\\kitchen',
    'Pack\\levels\\B\\info_123', 'Pack\\levels\\B\\kitchen'];
  assert.deepEqual(destinations(await installMap(files)), [
    'OC2DIYLevel/levels/A/info', 'OC2DIYLevel/levels/A/kitchen',
    'OC2DIYLevel/levels/B/info_123', 'OC2DIYLevel/levels/B/kitchen',
  ]);
});

test('DIYLevel info* bundle names with extensions are accepted', async () => {
  const files = ['Set/info.bundle', 'Set/kitchen'];
  assert.equal((await installers.testMaps(files, 'overcooked2')).supported, true);
  assert.deepEqual(destinations(await installMap(files)), [
    'OC2DIYLevel/levels/Set/info.bundle', 'OC2DIYLevel/levels/Set/kitchen',
  ]);
});

test('every info* bundle in one set is validated before copying it once', async () => {
  const files = ['Set/info', 'Set/info_2', 'Set/kitchen'];
  const detection = await installers.testMaps(files, 'overcooked2');
  assert.deepEqual(detection.requiredFiles, ['Set/info', 'Set/info_2']);
  assert.equal((await installMap(files)).instructions.length, 3);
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

for (const prefix of ['', 'plugins/', 'BepInEx/plugins/', 'Release/BepInEx/plugins/']) {
  test('ordinary plugin package deploys relative to plugins from ' + (prefix || 'archive root'), async () => {
    const files = [prefix + 'MyMod/MyMod.dll', prefix + 'MyMod/assets/data.json'];
    assert.equal((await installers.testPlugins(files, 'overcooked2')).supported, true);
    assert.deepEqual(destinations(await installers.installPlugins(files, '', 'overcooked2')), [
      'MyMod/MyMod.dll', 'MyMod/assets/data.json',
    ]);
  });
}

test('flat DLLs, Windows separators and independently supplied DIYLevel directory deploy correctly', async () => {
  assert.deepEqual(destinations(await installers.installPlugins(['Mod.dll'], '', 'overcooked2')), ['Mod.dll']);
  assert.deepEqual(destinations(await installers.installPlugins([
    'BepInEx\\plugins\\OC2DIYLevel\\OC2DIYLevel.dll', 'BepInEx\\plugins\\OC2DIYLevel\\common',
  ], '', 'overcooked2')), ['OC2DIYLevel/OC2DIYLevel.dll', 'OC2DIYLevel/common']);
});

test('plugin roots with different casing preserve all files and use one destination root', async () => {
  const files = [
    'BepInEx/plugins/MyMod/MyMod.dll',
    'BepInEx/Plugins/MyMod/assets/data.json',
    'BepInEx/Plugins/OtherMod/OtherMod.dll',
  ];
  assert.deepEqual(destinations(await installers.installPlugins(files, '', 'overcooked2')), [
    'MyMod/MyMod.dll', 'MyMod/assets/data.json', 'OtherMod/OtherMod.dll',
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
