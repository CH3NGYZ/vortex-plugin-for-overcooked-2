'use strict';

const path = require('path');
const { fs, util } = require('@nexusmods/vortex-api');
const installers = require('./installers');

const STEAM_APP_ID = '728880';

function main(context) {
  context.registerGame({
    id: installers.GAME_ID,
    name: 'Overcooked 2',
    mergeMods: true,
    queryPath: () => util.GameStoreHelper.findByAppId(STEAM_APP_ID, 'steam')
      .then((game) => game.gamePath),
    queryModPath: () => path.join('BepInEx', 'plugins'),
    executable: () => 'Overcooked2.exe',
    requiredFiles: ['Overcooked2.exe', path.join('Overcooked2_Data', 'globalgamemanagers')],
    environment: { SteamAPPId: STEAM_APP_ID },
    details: { steamAppId: Number(STEAM_APP_ID) },
    setup: async (discovery) => {
      await fs.ensureDirWritableAsync(path.join(discovery.path, 'BepInEx', 'plugins'));
      const dependencies = [
        ['BepInEx', path.join('BepInEx', 'core', 'BepInEx.dll')],
        ['DIYLevel (required for maps)', path.join('BepInEx', 'plugins', 'OC2DIYLevel', 'OC2DIYLevel.dll')],
        ['DIYLevel common assets (required for maps)', path.join('BepInEx', 'plugins', 'OC2DIYLevel', 'common')],
      ];
      const missing = [];
      for (const [name, relative] of dependencies) {
        try {
          await fs.statAsync(path.join(discovery.path, relative));
        } catch (error) {
          if (error.code !== 'ENOENT') {
            throw error;
          }
          missing.push(name);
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
  context.registerInstaller('oc2-diylevel-maps', 25, installers.testMaps, installers.installMaps);
  context.registerInstaller('oc2-bepinex-plugins', 30, installers.testPlugins, installers.installPlugins);
  // Prevent Vortex's generic fallback from deploying unknown packages into plugins.
  context.registerInstaller('oc2-unsupported-package', 99,
    (files, gameId) => Promise.resolve({ supported: gameId === installers.GAME_ID, requiredFiles: [] }),
    () => Promise.reject(new util.ProcessCanceled(
      'Unsupported OC2 archive. Use a BepInEx plugin-only package or a DIYLevel map-set with info* and content bundles. Install BepInEx itself separately.',
    )));
  return true;
}

module.exports = { default: main };
