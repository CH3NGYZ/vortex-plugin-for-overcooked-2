'use strict';

const path = require('path');
const { fs, util } = require('@nexusmods/vortex-api');
const installers = require('./installers');

const STEAM_APP_ID = '728880';

function main(context) {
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
      const dependencies = [
        ...installers.FRAMEWORK_DEPENDENCIES.map(({ name, relativePath }) => [name, relativePath]),
        ['DIYLevel (required for maps)', path.join('BepInEx', 'plugins', 'OC2DIYLevel', 'OC2DIYLevel.dll')],
        ['DIYLevel common assets (required for maps)', path.join('BepInEx', 'plugins', 'OC2DIYLevel', 'common')],
      ];
      const missing = [];
      const missingPaths = new Set();
      for (const [name, relative] of dependencies) {
        try {
          await fs.statAsync(path.join(discovery.path, relative));
        } catch (error) {
          if (error.code !== 'ENOENT') {
            throw error;
          }
          missing.push(name);
          missingPaths.add(relative);
        }
      }
      const frameworkIsComplete = !installers.FRAMEWORK_DEPENDENCIES.some(({ relativePath }) =>
        missingPaths.has(relativePath));
      if (frameworkIsComplete) {
        try {
          await installers.validateFrameworkInstallation(discovery.path);
        } catch (error) {
          if (/not a PE file|must be the x86 asset/.test(error.message)) {
            missing.push('valid BepInEx Windows x86 framework');
          } else {
            throw error;
          }
        }
      }
      if (missing.length > 0) {
        context.api.sendNotification({
          id: 'overcooked2-dependencies',
          type: 'warning',
          title: 'Overcooked 2 dependencies',
          message: 'Install separately using the authors’ instructions. Missing components — '
            + missing.join(', ') + '. DIYLevel must be in BepInEx/plugins/OC2DIYLevel for map deployment.',
        });
      }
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
