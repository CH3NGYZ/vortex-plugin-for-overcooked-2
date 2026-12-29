'use strict';

const path = require('path');
const { fs, util, selectors } = require('@nexusmods/vortex-api');
const installers = require('./installers');
const { createFrameworkCheck } = require('./bepinex');

const STEAM_APP_ID = '728880';

async function hasValidFramework(gamePath) {
  try {
    for (const { relativePath } of installers.FRAMEWORK_DEPENDENCIES) {
      if (!(await fs.statAsync(path.join(gamePath, relativePath))).isFile()) return false;
    }
    await installers.validateFrameworkInstallation(gamePath);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT' || /not a PE file|must be the x86 asset/.test(error.message)) return false;
    throw error;
  }
}

function main(context) {
  const checkFramework = createFrameworkCheck(context.api, util, selectors);
  context.registerGame({
    id: installers.GAME_ID,
    name: 'Overcooked 2',
    logo: 'gameart.png',
    mergeMods: true,
    queryPath: () => util.GameStoreHelper.findByAppId(STEAM_APP_ID, 'steam')
      .then((game) => game.gamePath),
    // Vortex resolves installer instruction destinations relative to this path.
    // A root path lets each installer state its complete game-relative target.
    queryModPath: () => '.',
    executable: () => 'Overcooked2.exe',
    requiredFiles: ['Overcooked2.exe', path.join('Overcooked2_Data', 'globalgamemanagers')],
    environment: { SteamAPPId: STEAM_APP_ID },
    details: { steamAppId: Number(STEAM_APP_ID) },
    setup: async (discovery) => {
      await fs.ensureDirWritableAsync(path.join(discovery.path, 'BepInEx', 'plugins'));
      const diyDependencies = [
        ['DIYLevel (required for maps)', path.join('BepInEx', 'plugins', 'OC2DIYLevel', 'OC2DIYLevel.dll')],
        ['DIYLevel common assets (required for maps)', path.join('BepInEx', 'plugins', 'OC2DIYLevel', 'common')],
      ];
      const missingDiy = [];
      for (const [name, relative] of diyDependencies) {
        try {
          await fs.statAsync(path.join(discovery.path, relative));
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
          missingDiy.push(name);
        }
      }
      if (missingDiy.length > 0) {
        context.api.sendNotification({
          id: 'overcooked2-dependencies',
          type: 'warning',
          title: 'Overcooked 2 dependencies',
          message: 'Install separately using the authors’ instructions. Missing components — '
            + missingDiy.join(', ') + '. DIYLevel must be in BepInEx/plugins/OC2DIYLevel for map deployment.',
        });
      }
      await checkFramework(discovery.path, !(await hasValidFramework(discovery.path)));
    },
  });

  const rootPath = (game) => util.getSafe(
    context.api.getState(),
    ['settings', 'gameMode', 'discovered', game.id, 'path'],
    undefined,
  );
  const supported = (gameId) => gameId === installers.GAME_ID;
  context.registerModType(installers.FRAMEWORK_TYPE, 10, supported, rootPath,
    () => Promise.resolve(false), { mergeMods: true, name: 'BepInEx framework' });
  context.registerModType(installers.PLUGIN_TYPE, 11, supported, rootPath,
    () => Promise.resolve(false), { mergeMods: true, name: 'BepInEx plugin' });
  context.registerModType(installers.MAP_TYPE, 12, supported, rootPath,
    () => Promise.resolve(false), { mergeMods: true, name: 'DIYLevel map set' });

  context.registerInstaller('oc2-bepinex-framework', 10,
    installers.testFramework, installers.installFramework);
  context.registerInstaller('oc2-diylevel-maps', 25, installers.testMaps, installers.installMaps);
  context.registerInstaller('oc2-bepinex-plugins', 30, installers.testPlugins, installers.installPlugins);
  // Prevent Vortex's generic fallback from deploying unknown packages into the game root.
  context.registerInstaller('oc2-unsupported-package', 99,
    (files, gameId) => Promise.resolve({ supported: gameId === installers.GAME_ID, requiredFiles: [] }),
    () => Promise.reject(new util.ProcessCanceled(
      'Unsupported OC2 archive. Use the BepInEx x86 framework, a BepInEx plugin-only package, or a DIYLevel map-set with info* and content bundles.',
    )));
  return true;
}

module.exports = { default: main };
