'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const installers = require('../game-overcooked2/installers');
const { createFrameworkCheck, latestFramework } = require('../game-overcooked2/bepinex');
const manifest = require('../game-overcooked2/info.json');

const runtime = path.resolve(__dirname, '../game-overcooked2');
const testTempRoot = path.resolve(__dirname, '../TMP');
const removeTestTempRoot = !fs.existsSync(testTempRoot);
const slash = (value) => value.replace(/\\/g, '/');

function register(apiOverrides = {}, gamePath = 'C:/Games/Overcooked! 2', extensionApiOverrides = {}) {
  const games = [];
  const handlers = [];
  const modTypes = [];
  const notifications = [];
  const dialogs = [];
  const openedPages = [];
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
      opn: async (url) => openedPages.push(url),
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
      showDialog: (type, title, content, actions) => new Promise((reply) => {
        dialogs.push({ type, title, content, actions, reply });
      }),
      ...extensionApiOverrides,
    },
  }), true);
  return { game: games[0], handlers, modTypes, notifications, dialogs, openedPages };
}

async function installExtracted(install, files, archiveName, fileContents) {
  fs.mkdirSync(testTempRoot, { recursive: true });
  const extracted = fs.mkdtempSync(path.join(testTempRoot, 'oc2-vortex-test-'));
  try {
    for (const file of files.filter((name) => !/[\\/]$/.test(name))) {
      const target = path.join(extracted, ...slash(file).split('/'));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, fileContents(file));
    }
    return await install(files, extracted, installers.GAME_ID, undefined, undefined,
      undefined, path.join(testTempRoot, archiveName));
  } finally {
    fs.rmSync(extracted, { recursive: true, force: true });
  }
}

const unityBundle = Buffer.from('UnityFS\0synthetic-test-data');

function installMap(files, archiveName = 'Weekend.zip', contents = {}) {
  return installExtracted(installers.installMaps, files, archiveName,
    (file) => contents[file] ?? unityBundle);
}

async function selectInstaller(files, archiveName = 'Weekend.zip', gameId = installers.GAME_ID) {
  const { handlers } = register();
  for (const handler of handlers.sort((left, right) => left.priority - right.priority)) {
    if ((await handler.supports(files, gameId, archiveName)).supported) {
      return handler;
    }
  }
  return undefined;
}

async function installRegistered(files, archiveName = 'Weekend.zip') {
  const handler = await selectInstaller(files, archiveName);
  assert.ok(handler, 'the OC2 extension must select an installer');
  const result = await installExtracted(handler.install, files, archiveName,
    (file) => /\.dll$/i.test(file) ? x86Pe() : unityBundle);
  return { handler: handler.id, ...result };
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
  ];
  for (const [relative, contents] of files) {
    const filePath = path.join(rootPath, ...relative.split('/'));
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, contents);
  }
}

function installFramework(files, archiveName = 'BepInEx_win_x86_5.4.23.5.zip', contents = {}) {
  return installExtracted(installers.installFramework, files, archiveName,
    (file) => contents[file] ?? (/\.dll$/i.test(file) ? x86Pe() : 'synthetic framework file'));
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
  assert.deepEqual(fs.readdirSync(runtime).sort(), ['bepinex.js', 'gameart.png', 'index.js', 'info.json', 'installers.js']);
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

const setupFs = {
  ensureDirWritableAsync: async () => {},
  statAsync: (filePath) => fs.promises.stat(filePath),
};
const nexusFile = (file_id, version, overrides = {}) => ({
  file_id, version, file_name: `BepInEx_win_x86-release-${file_id}.zip`, category_id: 1, category_name: 'MAIN',
  ...overrides,
});
const fallbackPage = 'https://www.nexusmods.com/site/mods/115?tab=files&file_id=11579&nmm=1';

function registerMissing(ext, onMkdir = async () => {}) {
  return register({ fs: {
    ensureDirWritableAsync: onMkdir,
    statAsync: async () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }); },
  } }, undefined, { ext });
}

test('Nexus selection ranks numeric 5.4 versions, including a fourth component', () => {
  const candidates = [
    nexusFile(99, 'public-ip-unknown'), nexusFile(60, '5.4.10'), nexusFile(10, '5.4.9'),
    nexusFile(7, 'v5.4.10.12', { category_id: '3', category_name: undefined }),
    nexusFile(8, '5.4.22', { category_id: undefined, category_name: ' optional ' }),
    nexusFile(71, '5.4.23.5', {
      name: 'BepInEx v5.4.23.5 Windows x86 (32-bit)',
      file_name: 'BepInEx_win_x86_5.4.23.5-115-5-4-23-5.zip',
    }),
  ];
  assert.equal(latestFramework(candidates.slice(0, 3)).id, 60);
  assert.equal(latestFramework(candidates.slice(0, 4)).id, 7);
  assert.equal(latestFramework(candidates.slice(0, -1)).id, 8);
  const result = latestFramework(candidates.reverse());
  assert.equal(result.id, 71);
  assert.deepEqual(result.version.parts, [5, 4, 23, 5]);
  assert.deepEqual(latestFramework([nexusFile('11579', '5.4.23.5', {
    file_version: '5.4.23.5', category_id: '1', category_name: 'MAIN',
    name: 'BepInEx v5.4.23.5 Windows x86 (32-bit)',
  })]).version.parts, [5, 4, 23, 5]);
});

test('Nexus selection rejects ambiguous architecture, prereleases and ineligible rows', () => {
  const rejected = [
    ...['BepInEx_win_x64.zip', 'BepInEx_linux_x86.zip', 'BepInEx_osx_x86.zip',
      'BepInEx_win_x86_64.zip', 'BepInEx_win_x86_il2cpp.zip', 'BepInEx_win_x86_rc1.zip',
      'BepInEx_win_x86_nightly.zip', 'BepInEx_win.zip', 'BepInEx_x86.zip',
      'BepInEx_win_x86_macos.zip'].map((file_name) => ({ file_name })),
    { name: 'Linux x86' }, { name: 'BepInEx Windows x86 (Beta)' },
    ...['5.5.1', '6.0.0', '5.4.99-beta.1', '5.4.99.1-preview', '5.4.99.1.2', '5.4'].map((version) => ({ version })),
    { category_id: 4 }, { category_id: 6 }, { category_name: 'UPDATE' }, { category_name: 'MISCELLANEOUS' },
    { category_name: 'OLD_VERSION' }, { category_name: 'ARCHIVED' },
    { category_name: null }, { category_id: undefined, category_name: undefined },
    { category_id: '1', category_name: 'UPDATE' }, { archived: true }, { archived: 1 },
    { is_downloadable: false }, { downloadable: false }, { is_archived: true }, { file_id: 0 },
  ];
  for (const row of rejected) assert.equal(latestFramework([nexusFile(100, '5.4.99', row)]), undefined, JSON.stringify(row));
});

test('managing the game never prompts for DIYLevel and offers BepInEx only as its own MOD', async () => {
  const directories = [];
  const listingCalls = [];
  const { game, notifications, dialogs, openedPages } = registerMissing({
    nexusFetchModFiles: async (...args) => {
      listingCalls.push(args);
      return [nexusFile(999, '5.4.99', { category_name: 'ARCHIVED' }), nexusFile(12345, '5.4.24')];
    },
  }, async (directory) => directories.push(slash(directory)));
  await game.setup({ path: 'C:/Games/OC2' });
  assert.deepEqual(directories, [], 'game management creates no plugin or dependency folders');
  assert.deepEqual(listingCalls, [['site', 115]]);
  assert.equal(notifications.length, 0, 'DIYLevel is not a game-management dependency');
  assert.equal(dialogs.length, 1);
  assert.match(dialogs[0].content.text, /5\.4\.24/);
  assert.match(dialogs[0].content.text, /file_id=12345/);
  assert.deepEqual(dialogs[0].actions.map(({ label }) => label), ['Close', 'Download with Vortex']);
  assert.deepEqual(openedPages, []);
  dialogs[0].reply({ action: 'Download with Vortex' });
  await game.setup({ path: 'C:/Games/OC2' });
  assert.equal(dialogs.length, 1);
  assert.equal(listingCalls.length, 1);
  assert.deepEqual(openedPages, ['https://www.nexusmods.com/site/mods/115?tab=files&file_id=12345&nmm=1']);
});

test('missing framework uses the known fallback without calling it the latest', async () => {
  for (const ext of [undefined, { nexusFetchModFiles: async () => { throw new Error('offline'); } },
    { nexusFetchModFiles: async () => [nexusFile(999, '5.4.99', { category_name: 'ARCHIVED' })] }]) {
    const { game, dialogs, openedPages } = registerMissing(ext);
    await game.setup({ path: 'C:/Games/OC2' });
    assert.equal(dialogs.length, 1);
    assert.match(dialogs[0].content.text, /Could not verify the latest version/);
    assert.ok(dialogs[0].content.text.includes(fallbackPage));
    assert.deepEqual(openedPages, []);
    dialogs[0].reply({ action: 'Download with Vortex' });
    await Promise.resolve();
    assert.deepEqual(openedPages, [fallbackPage]);
  }
});

test('a newer Nexus version only notifies for a Vortex-managed, deployed framework', async () => {
  fs.mkdirSync(testTempRoot, { recursive: true });
  const root = fs.mkdtempSync(path.join(testTempRoot, 'oc2-framework-version-'));
  const staging = path.join(root, 'staging');
  const gamePath = path.join(root, 'game');
  try {
    writeSetupGame(gamePath);
    const installPath = path.join(staging, 'bepinex-framework');
    writeSetupGame(installPath);
    const profileId = 'profile';
    const modId = 'framework-mod';
    const state = {
      settings: { profiles: { activeProfileId: profileId } },
      persistent: {
        profiles: { [profileId]: { gameId: installers.GAME_ID, modState: { [modId]: { enabled: true } } } },
        mods: { [installers.GAME_ID]: { [modId]: {
          type: installers.FRAMEWORK_TYPE, state: 'installed', installationPath: 'bepinex-framework',
          attributes: { version: '5.4.22' },
        } } },
      },
    };
    const notifications = [];
    const openedPages = [];
    const api = {
      getState: () => state,
      sendNotification: (item) => notifications.push(item),
      ext: { nexusFetchModFiles: async () => [nexusFile(11579, '5.4.23.5', {
        name: 'BepInEx v5.4.23.5 Windows x86 (32-bit)',
        file_name: 'BepInEx_win_x86_5.4.23.5-115-5-4-23-5.zip',
      })] },
    };
    const util = { opn: async (url) => openedPages.push(url) };
    const check = createFrameworkCheck(api, util, { installPathForGame: () => staging });
    await check(gamePath, false);
    assert.equal(notifications.length, 1);
    assert.equal(notifications[0].type, 'info');
    assert.match(notifications[0].message, /5\.4\.23\.5/);
    assert.match(notifications[0].message, /installed: 5\.4\.22/);
    assert.match(notifications[0].message, /No files were changed/);
    assert.deepEqual(openedPages, []);
    await check(gamePath, false);
    assert.equal(notifications.length, 1, 'one reminder per version per session');

    const attributes = state.persistent.mods[installers.GAME_ID][modId].attributes;
    attributes.version = [5, 4, 23, 5].join('.');
    const checkAgain = createFrameworkCheck(api, util, { installPathForGame: () => staging });
    await checkAgain(gamePath, false);
    assert.equal(notifications.length, 1, 'a current framework has no update');

    attributes.version = '5.4.22';
    fs.writeFileSync(path.join(installPath, '.doorstop_version'), 'different staging file');
    await checkAgain(gamePath, false);
    assert.equal(notifications.length, 1, 'unverified deployment does not get an update reminder');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('setup accepts present x86 dependencies and propagates access errors', async () => {
  fs.mkdirSync(testTempRoot, { recursive: true });
  const readyRoot = fs.mkdtempSync(path.join(testTempRoot, 'oc2-setup-ready-'));
  try {
    writeSetupGame(readyRoot);
    const ready = register({ fs: setupFs });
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
    const invalid = register({ fs: setupFs });
    await invalid.game.setup({ path: wrongRoot });
    assert.equal(invalid.notifications.length, 0);
    assert.equal(invalid.dialogs.length, 1);
    assert.match(invalid.dialogs[0].content.text, /valid BepInEx Windows x86 framework/);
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

test('every info* bundle the loader could open is validated before copying the set once', async () => {
  const files = ['Set/info', 'Set/info_2', 'Set/kitchen'];
  const detection = await installers.testMaps(files, 'overcooked2');
  assert.deepEqual(detection.requiredFiles, ['Set/info', 'Set/info_2']);
  assert.equal((await installMap(files)).instructions.filter((instruction) => instruction.type === 'copy').length, 3);
  await assert.rejects(installMap(files, 'Set.zip', { 'Set/info_2': 'plain text' }),
    /not a Unity AssetBundle: .*info_2/);
  await assert.rejects(installMap([...files, 'Set/information.txt'], 'Set.zip', {
    'Set/information.txt': 'plain text',
  }), /not a Unity AssetBundle: .*information\.txt/);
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
    ['levels/'], ['Set/info'], ['Set/info', 'Set/readme.txt'], ['Set/info', 'Set/README'],
    ['Set/information', 'Set/kitchen'], ['README.md'],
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

test('repackaged DIYLevel BepInEx/plugins tree keeps one correct managed root', async () => {
  const files = [
    'BepInEx/plugins/OC2DIYLevel/common', 'BepInEx/plugins/OC2DIYLevel/common01',
    'BepInEx/plugins/OC2DIYLevel/common01_textures', 'BepInEx/plugins/OC2DIYLevel/common02',
    'BepInEx/plugins/OC2DIYLevel/common03', 'BepInEx/plugins/OC2DIYLevel/common04',
    'BepInEx/plugins/OC2DIYLevel/LevelEditorStub.dll',
    'BepInEx/plugins/OC2DIYLevel/modules/IngredientSplitter/IngredientSplitterMod.dll',
    'BepInEx/plugins/OC2DIYLevel/modules/IngredientSplitter/IngredientSplitterStub.dll',
    'BepInEx/plugins/OC2DIYLevel/OC2DIYLevel.dll',
  ];
  assert.equal((await installers.testPlugins(files, 'overcooked2')).supported, true);
  const result = await installers.installPlugins(files, '', 'overcooked2');
  assert.equal(result.instructions.at(-1).value, installers.PLUGIN_TYPE);
  assert.deepEqual(destinations(result), files);
  const legacyFlat = ['common', 'common01', 'OC2DIYLevel.dll'];
  assert.equal((await installers.testPlugins(legacyFlat, 'overcooked2')).supported, true,
    'a DLL package may still be handled by the generic plugin installer');
  assert.deepEqual(destinations(await installers.installPlugins(legacyFlat, '', 'overcooked2',
    undefined, undefined, undefined, 'legacy-flat.zip')),
  ['BepInEx/plugins/legacy-flat/common', 'BepInEx/plugins/legacy-flat/common01',
    'BepInEx/plugins/legacy-flat/OC2DIYLevel.dll'],
  'the old flat layout has no dedicated DIYLevel routing');
});

test('flat pure-map packages use their archive name as the map root', async () => {
  const levels = [[1, 6], [2, 4], [3, 4], [4, 4], [5, 6], [6, 4]];
  const story = ['info_oc1_story'];
  for (let level = 1; level <= levels.length; level += 1) {
    for (let stage = 1; stage <= levels[level - 1][1]; stage += 1) {
      story.push(`s_oc1_story_${level}_${stage}`);
    }
  }
  for (const [archive, files] of [
    ['test_level.zip', ['info_test_level', 's_test_level', 's_test_level_2', 's_test_level_3', 's_test_level_4', 's_test_level_5']],
    ['oc1_story.zip', story],
  ]) {
    assert.equal((await installers.testMaps(files, 'overcooked2')).supported, true);
    const result = await installMap(files, archive);
    assert.equal(result.instructions.at(-1).value, installers.MAP_TYPE);
    assert.deepEqual(destinations(result), files.map((file) =>
      'BepInEx/plugins/OC2DIYLevel/levels/' + path.basename(archive, '.zip') + '/' + file));
  }
});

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
    assert.throws(() => installers.testPlugins(files, 'overcooked2'), /separately|mixes plugin roots|Conflicting archive roots/);
  }
});

test('custom map plus DLL packages deploy together under the map directory', async () => {
  const files = [
    'BlameTheKeyboard.dll',
    'keyboard_1.0.0/info_twin_wok',
    'keyboard_1.0.0/s_tw_cargo_easy',
    'keyboard_1.0.0/s_tw_cargo_hard',
  ];
  assert.equal((await installers.testMaps(files, 'overcooked2')).supported, false);
  assert.equal((await installers.testPlugins(files, 'overcooked2')).supported, true);
  const result = await installRegistered(files, 'Keyboard_v1.0.0.zip');
  assert.equal(result.handler, 'oc2-bepinex-plugins');
  assert.equal(result.instructions.at(-1).value, installers.MAP_TYPE);
  assert.deepEqual(destinations(result), [
    'BepInEx/plugins/OC2DIYLevel/levels/keyboard_1.0.0/BlameTheKeyboard.dll',
    'BepInEx/plugins/OC2DIYLevel/levels/keyboard_1.0.0/info_twin_wok',
    'BepInEx/plugins/OC2DIYLevel/levels/keyboard_1.0.0/s_tw_cargo_easy',
    'BepInEx/plugins/OC2DIYLevel/levels/keyboard_1.0.0/s_tw_cargo_hard',
  ]);
});

test('DIYLevel itself keeps its own plugin tree when it bundles maps', async () => {
  const files = [
    'OC2DIYLevel/OC2DIYLevel.dll',
    'OC2DIYLevel/common/data',
    'OC2DIYLevel/levels/Weekend/info',
    'OC2DIYLevel/levels/Weekend/kitchen',
  ];
  const result = await installRegistered(files);
  assert.equal(result.handler, 'oc2-bepinex-plugins');
  assert.equal(result.instructions.at(-1).value, installers.PLUGIN_TYPE);
  assert.deepEqual(destinations(result), files.map((file) => 'BepInEx/plugins/' + file));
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

for (const prefix of ['', 'plugins/', 'BepInEx/plugins/', 'Release/v1/BepInEx/plugins/']) {
  test('registered installer preserves plugin trees from ' + (prefix || 'bare package'), async () => {
    const files = [prefix + 'OC2DIYLevel/OC2DIYLevel.dll', prefix + 'OC2DIYLevel/common',
      prefix + 'OC2DIYLevel/assets/icons/icon.png', prefix + 'OC2DIYLevel/levels/Weekend/info',
      prefix + 'OC2DIYLevel/levels/Weekend/kitchen'];
    const result = await installRegistered(files);
    assert.equal(result.handler, 'oc2-bepinex-plugins');
    assert.deepEqual(destinations(result), [
      'BepInEx/plugins/OC2DIYLevel/OC2DIYLevel.dll', 'BepInEx/plugins/OC2DIYLevel/common',
      'BepInEx/plugins/OC2DIYLevel/assets/icons/icon.png',
      'BepInEx/plugins/OC2DIYLevel/levels/Weekend/info',
      'BepInEx/plugins/OC2DIYLevel/levels/Weekend/kitchen',
    ]);
    assert.deepEqual(result.instructions.filter((instruction) => instruction.type === 'copy')
      .map((instruction) => instruction.source), files);
  });
}

for (const prefix of ['', 'Release/v1/']) {
  test('registered framework wins over bundled plugins from ' + (prefix || 'archive root'), async () => {
    const payload = ['.doorstop_version', 'winhttp.dll', 'doorstop_config.ini',
      'BepInEx/core/BepInEx.dll', 'BepInEx/core/BepInEx.Preloader.dll',
      'BepInEx/plugins/MyMod/MyMod.dll', 'BepInEx/plugins/MyMod/assets/data'];
    const result = await installRegistered(payload.map((file) => prefix + file));
    assert.equal(result.handler, 'oc2-bepinex-framework');
    assert.deepEqual(destinations(result), payload);
  });
}

for (const prefix of ['', 'Release/', 'plugins/OC2DIYLevel/levels/',
  'Release/v1/BepInEx/plugins/OC2DIYLevel/levels/']) {
  test('registered map installer preserves set resources from ' + (prefix || 'archive root'), async () => {
    const files = [prefix + 'Weekend/info', prefix + 'Weekend/kitchen',
      prefix + 'Weekend/assets/textures/data'];
    const result = await installRegistered(files);
    assert.equal(result.handler, 'oc2-diylevel-maps');
    assert.deepEqual(destinations(result), [
      'BepInEx/plugins/OC2DIYLevel/levels/Weekend/info',
      'BepInEx/plugins/OC2DIYLevel/levels/Weekend/kitchen',
      'BepInEx/plugins/OC2DIYLevel/levels/Weekend/assets/textures/data',
    ]);
  });
}

test('registered plugin installer preserves single directory trees and root DLLs', async () => {
  for (const files of [
    ['MyMod/MyMod.dll', 'MyMod/assets/plugins/data'],
    ['Wrapper/MyMod/MyMod.dll', 'Wrapper/MyMod/assets/data'],
    ['One.dll', 'Two.dll'],
  ]) {
    const result = await installRegistered(files);
    assert.equal(result.handler, 'oc2-bepinex-plugins');
    assert.deepEqual(destinations(result), files.map((file) => 'BepInEx/plugins/' + file));
  }
});

test('registered plugin installer isolates mixed loose resources under the archive name', async () => {
  for (const files of [
    ['MyMod.dll', 'settings.json', 'assets/plugins/data'],
    ['One/One.dll', 'Two/Two.dll', 'assets/data'],
  ]) {
    const result = await installRegistered(files, 'My Mod.1.0.ZIP');
    assert.equal(result.handler, 'oc2-bepinex-plugins');
    assert.equal(result.instructions.at(-1).value, installers.PLUGIN_TYPE);
    assert.deepEqual(destinations(result), files.map((file) => 'BepInEx/plugins/My Mod.1.0/' + file));
  }
  assert.deepEqual(destinations(await installers.installPlugins(['Mod.dll', 'data/file'],
    'C:\\Staging\\Local.7z.installing', installers.GAME_ID)),
  ['BepInEx/plugins/Local/Mod.dll', 'BepInEx/plugins/Local/data/file']);
  assert.throws(() => installers.installPlugins(['Mod.dll', 'data/file'], '', installers.GAME_ID,
    undefined, undefined, undefined, 'C:\\Downloads\\NUL.zip'), /Unsafe archive path/);
});

test('registered map installer uses the archive name for loose bundles', async () => {
  const looseMap = await installRegistered(['info', 'kitchen', 'assets/data'], 'Holiday.zip');
  assert.equal(looseMap.handler, 'oc2-diylevel-maps');
  assert.deepEqual(destinations(looseMap), ['info', 'kitchen', 'assets/data']
    .map((file) => 'BepInEx/plugins/OC2DIYLevel/levels/Holiday/' + file));
});

test('nested loose map sets use the closest info directory without duplicate copies', async () => {
  const result = await installRegistered(['Outer/info', 'Outer/kitchen', 'Outer/assets/data',
    'Outer/Inner/info', 'Outer/Inner/kitchen', 'Outer/Inner/assets/data']);
  assert.deepEqual(destinations(result), [
    'BepInEx/plugins/OC2DIYLevel/levels/Outer/info',
    'BepInEx/plugins/OC2DIYLevel/levels/Outer/kitchen',
    'BepInEx/plugins/OC2DIYLevel/levels/Outer/assets/data',
    'BepInEx/plugins/OC2DIYLevel/levels/Inner/info',
    'BepInEx/plugins/OC2DIYLevel/levels/Inner/kitchen',
    'BepInEx/plugins/OC2DIYLevel/levels/Inner/assets/data',
  ]);
  assert.equal(new Set(destinations(result)).size, 6);
});

test('map sets with colliding destination names fail even when their filenames differ', async () => {
  await assert.rejects(installRegistered(['One/Set/info_one', 'One/Set/kitchen_one',
    'Two/set/info_two', 'Two/set/kitchen_two']), /Conflicting map-set destination/);
  await assert.rejects(installRegistered(['info', 'kitchen', 'Weekend/info_nested',
    'Weekend/kitchen_nested'], 'Weekend.zip'), /Conflicting map-set destination/);
});

test('loose map collections retain distinct sets across ordinary grouping folders', async () => {
  const result = await installRegistered(['One/A/info', 'One/A/kitchen',
    'Two/B/info', 'Two/B/kitchen']);
  assert.deepEqual(destinations(result), [
    'BepInEx/plugins/OC2DIYLevel/levels/A/info', 'BepInEx/plugins/OC2DIYLevel/levels/A/kitchen',
    'BepInEx/plugins/OC2DIYLevel/levels/B/info', 'BepInEx/plugins/OC2DIYLevel/levels/B/kitchen',
  ]);
});

test('unknown packages reach the registered rejection fallback', async () => {
  for (const files of [[], ['README.md'], ['assets/data'], ['Set/info'],
    ['Set/info.json', 'Set/map.json'], ['levels/']]) {
    const handler = await selectInstaller(files);
    assert.equal(handler.id, 'oc2-unsupported-package');
    await assert.rejects(handler.install(), /Unsupported OC2 archive/);
  }
});

test('registered selection rejects incompatible roots before a handler can deploy a subset', async () => {
  const framework = ['.doorstop_version', 'winhttp.dll', 'doorstop_config.ini',
    'BepInEx/core/BepInEx.dll', 'BepInEx/core/BepInEx.Preloader.dll'];
  for (const files of [
    ['BepInEx/plugins/Mod.dll', 'Other.dll'],
    ['Mod.dll', 'BepInEx/plugins/Other/assets/data'],
    ['Mod.dll', 'plugins/Other/assets/data'],
    ['Release/plugins/Mod.dll', 'assets/data'],
    ['Release/plugins/Mod.dll', 'Other/plugins/assets/data'],
    ['A/plugins/One.dll', 'B/plugins/Two.dll'],
    ['BepInEx/plugins/Mod.dll', 'BepInEx/config/settings.cfg'],
    ['Set/info', 'Set/kitchen', 'unrelated/assets/data'],
    ['Set/info', 'Set/kitchen', 'BepInEx/config/settings.cfg'],
    ['info', 'kitchen', 'BepInEx/config/settings.cfg'],
    ['Mod.dll', '.doorstop_version'],
    ['Release/plugins/Mod.dll', 'README.dll'],
    ['BepInEx/plugins/OC2DIYLevel/levels/Set/info',
      'BepInEx/plugins/OC2DIYLevel/levels/Set/kitchen', 'Other/info', 'Other/kitchen'],
    ['BepInEx/plugins/Other/levels/Set/info', 'BepInEx/plugins/Other/levels/Set/kitchen'],
    ['BepInEx/config/Set/info', 'BepInEx/config/Set/kitchen'],
    [...framework.map((file) => 'Release/' + file), 'Other.dll'],
    [...framework, 'Other.dll'],
    [...framework.map((file) => 'One/' + file), ...framework.map((file) => 'Two/' + file)],
  ]) {
    await assert.rejects(selectInstaller(files), /Conflicting|mixes|separately/,
      files.join(', '));
  }
});

test('registered installers reject unsafe directory entries and source collisions', async () => {
  for (const file of ['../', '/absolute/', 'C:\\outside\\', 'Bad/../', 'NUL/', 'Bad//',
    '__MACOSX/../unsafe/', 'Bad/file:stream/']) {
    await assert.rejects(selectInstaller(['Mod.dll', file]), /Unsafe archive path/, file);
  }
  for (const files of [
    ['Mod.dll', 'mod.dll'], ['Mod.dll', 'Mod.dll/data'], ['MyMod/', 'MyMod'],
    ['Set/info', 'Set/kitchen', 'Set/kitchen/data'],
  ]) {
    await assert.rejects(selectInstaller(files), /Conflicting archive destination/);
  }
});

test('documented wrappers ignore documentation and macOS metadata after validating paths', async () => {
  const result = await installRegistered(['Release/BepInEx/plugins/Mod/Mod.dll',
    'Release/BepInEx/plugins/Mod/assets/data', 'README.md',
    '__MACOSX/Release/._Mod.dll', 'Release/Thumbs.db', 'Release/.DS_Store']);
  assert.deepEqual(destinations(result), ['BepInEx/plugins/Mod/Mod.dll',
    'BepInEx/plugins/Mod/assets/data']);
  const maps = await installRegistered(['Release/Set/info', 'Release/Set/kitchen', 'README.txt']);
  assert.deepEqual(destinations(maps), ['BepInEx/plugins/OC2DIYLevel/levels/Set/info',
    'BepInEx/plugins/OC2DIYLevel/levels/Set/kitchen']);
});

test('wrapper traversal has no fixed depth limit', async () => {
  const prefix = Array.from({ length: 40 }, (_, index) => 'Wrapper' + index).join('/') + '/';
  const result = await installRegistered([prefix + 'BepInEx/plugins/Mod/Mod.dll']);
  assert.deepEqual(destinations(result), ['BepInEx/plugins/Mod/Mod.dll']);
});

test.after(() => {
  if (!removeTestTempRoot || !fs.existsSync(testTempRoot)) {
    return;
  }
  if (fs.readdirSync(testTempRoot).length === 0) {
    fs.rmdirSync(testTempRoot);
  }
});
