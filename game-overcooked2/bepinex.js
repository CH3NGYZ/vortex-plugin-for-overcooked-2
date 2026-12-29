'use strict';

const fs = require('fs');
const path = require('path');
const { GAME_ID, FRAMEWORK_TYPE, FRAMEWORK_DEPENDENCIES } = require('./installers');

const NEXUS_MOD_ID = 115;
const FALLBACK_FILE_ID = 11579;
const DOWNLOAD_CATEGORIES = new Set(['MAIN', 'OPTIONAL']);
const FILE_CATEGORIES = { 1: 'MAIN', 2: 'UPDATE', 3: 'OPTIONAL', 5: 'MISCELLANEOUS' };
const nexusDownloadPage = (id) =>
  `https://www.nexusmods.com/site/mods/${NEXUS_MOD_ID}?tab=files&file_id=${id}&nmm=1`;

function parseVersion(value) {
  const match = typeof value === 'string' && /^v?(\d+\.\d+\.\d+(?:\.\d+)?)$/i.exec(value.trim());
  if (!match) return undefined;
  const parts = match[1].split('.').map(Number);
  if (!parts.every(Number.isSafeInteger)) return undefined;
  return { label: parts.join('.'), parts: [parts[0], parts[1], parts[2], parts[3] ?? 0] };
}

function compareVersions(left, right) {
  for (let i = 0; i < left.parts.length; i++) {
    if (left.parts[i] !== right.parts[i]) return left.parts[i] - right.parts[i];
  }
  return 0;
}

function isDownloadable(file) {
  const rawCategoryId = typeof file.category_id === 'string' && /^\d+$/.test(file.category_id)
    ? Number(file.category_id) : file.category_id;
  const idCategory = Object.hasOwn(FILE_CATEGORIES, rawCategoryId) ? FILE_CATEGORIES[rawCategoryId] : undefined;
  const nameCategory = [file.category_name, file.category].find((value) => typeof value === 'string')
    ?.trim().toUpperCase();
  return (rawCategoryId === undefined || idCategory !== undefined)
    && (file.category_name === undefined || typeof file.category_name === 'string')
    && (file.category === undefined || typeof file.category === 'string')
    && (file.category_name === undefined || file.category === undefined
      || file.category_name.trim().toUpperCase() === file.category.trim().toUpperCase())
    && (idCategory !== undefined || nameCategory !== undefined)
    && (idCategory === undefined || nameCategory === undefined || idCategory === nameCategory)
    && DOWNLOAD_CATEGORIES.has(idCategory ?? nameCategory)
    && file.is_downloadable !== false && file.downloadable !== false
    && file.is_archived !== true && file.is_archived !== 1 && file.archived !== true && file.archived !== 1;
}

function isWindowsX86(file) {
  const names = [file.file_name, file.name].filter((value) => typeof value === 'string');
  const tokens = (name) => name.toLowerCase().split(/[^a-z0-9]+/);
  if (names.some((name) => /x86[^a-z0-9]*64/i.test(name) || tokens(name).some((token) =>
    /^(?:x64|amd64|arm\d*|aarch64|linux|osx|macos|mac|darwin|il2cpp|win64|windows64|64bit|alpha\d*|beta\d*|rc\d*|preview\d*|pre\d*|prerelease|nightly|experimental|dev|snapshot)$/.test(token)))) {
    return false;
  }
  return names.some((name) => {
    const parts = tokens(name);
    return (parts.includes('x86') && (parts.includes('win') || parts.includes('windows')))
      // Historical Windows releases used this exact archive pattern; other platforms named their OS.
      || /^BepInEx_x86_5\.4\.\d+(?:\.\d+)?\.zip$/i.test(name);
  });
}

function latestFramework(files) {
  if (!Array.isArray(files)) return undefined;
  let latest;
  for (const file of files) {
    const id = typeof file?.file_id === 'string' && /^\d+$/.test(file.file_id)
      ? Number(file.file_id) : file?.file_id;
    if (!file || !Number.isSafeInteger(id) || id <= 0
      || !isDownloadable(file) || !isWindowsX86(file)) continue;
    // Nexus file rows use version/file_version labels; the display name may carry the numeric release.
    const label = [file.file_version, file.version].find((value) => typeof value === 'string');
    const names = [file.name, file.file_name].filter((value) => typeof value === 'string');
    const releaseName = names.map((name) => /BepInEx[^0-9]{0,24}v?(\d+(?:\.\d+){2,3})/i.exec(name)?.[1])
      .find((value) => value !== undefined);
    const version = parseVersion(label) ?? parseVersion(releaseName);
    if (version?.parts[0] !== 5 || version.parts[1] !== 4) continue;
    const order = latest ? compareVersions(version, latest.version) : 1;
    if (order > 0 || (order === 0 && id > latest.id)) latest = { id, version };
  }
  return latest;
}

async function deployedVersion(api, selectors, gamePath) {
  try {
    const state = api.getState();
    const settings = state.settings?.profiles;
    const profiles = state.persistent?.profiles;
    const active = profiles?.[settings?.activeProfileId];
    // Setup can run during activation, before OC2 is the active profile.
    const profile = active?.gameId === GAME_ID ? active : profiles?.[settings?.lastActiveProfile?.[GAME_ID]];
    if (profile?.gameId !== GAME_ID) return undefined;
    const enabled = Object.entries(state.persistent?.mods?.[GAME_ID] ?? {}).filter(([id, mod]) =>
      mod.type === FRAMEWORK_TYPE && mod.state === 'installed' && profile.modState?.[id]?.enabled === true);
    if (enabled.length !== 1) return undefined;
    const [, mod] = enabled[0];
    const version = parseVersion(mod.attributes?.fileVersion ?? mod.attributes?.version);
    const staging = selectors?.installPathForGame?.(state, GAME_ID);
    const folder = mod.installationPath;
    if (!version || !staging || !folder || folder === '.' || folder === '..'
      || path.win32.basename(folder) !== folder) return undefined;
    // An enabled mod may not have been deployed yet or its on-disk files may have been replaced.
    for (const { relativePath } of FRAMEWORK_DEPENDENCIES) {
      const [deployed, staged] = await Promise.all([
        fs.promises.readFile(path.join(gamePath, relativePath)),
        fs.promises.readFile(path.join(staging, folder, relativePath)),
      ]);
      if (!deployed.equals(staged)) return undefined;
    }
    return version;
  } catch {
    return undefined;
  }
}

function createFrameworkCheck(api, util, selectors) {
  const prompted = new Set();
  const notified = new Set();
  return async (gamePath, missing) => {
    if (missing && prompted.has(gamePath)) return;
    const installed = missing ? undefined : await deployedVersion(api, selectors, gamePath);
    if (!missing && !installed) return;

    let latest;
    try {
      latest = latestFramework(await api.ext?.nexusFetchModFiles?.('site', NEXUS_MOD_ID));
    } catch {
      // Nexus may be unreachable or Vortex may not be signed in.
    }
    if (!missing) {
      if (!latest || compareVersions(latest.version, installed) <= 0 || notified.has(latest.id)) return;
      notified.add(latest.id);
      api.sendNotification({
        id: 'overcooked2-bepinex-update',
        type: 'info',
        title: 'BepInEx update available',
        message: `Nexus Mods has BepInEx ${latest.version.label} for Windows x86 (installed: ${installed.label}). No files were changed.`,
      });
      return;
    }

    if (prompted.has(gamePath)) return;
    prompted.add(gamePath);
    const fileId = latest?.id ?? FALLBACK_FILE_ID;
    const page = nexusDownloadPage(fileId);
    const message = 'A valid BepInEx Windows x86 framework is missing from the game folder. '
      + (latest ? `Nexus Mods lists BepInEx ${latest.version.label} for Windows x86.`
        : 'Could not verify the latest version on Nexus Mods. This link is a known Windows x86 fallback.')
      + ` Choose Download with Vortex, confirm the download on Nexus Mods, then install, enable and deploy the framework for Overcooked 2.\n\n${page}`;
    if (typeof util.opn !== 'function') {
      api.sendNotification({ type: 'warning', title: 'BepInEx Windows x86 required', message });
      return;
    }
    const open = 'Download with Vortex';
    try {
      // Open Nexus's Mod Manager Download page; the site handles the Vortex handoff.
      Promise.resolve(api.showDialog('question', 'BepInEx Windows x86 required', { text: message },
        [{ label: 'Close' }, { label: open }]))
        .then((result) => result?.action === open ? util.opn(page) : undefined)
        .catch(() => api.sendNotification({ type: 'warning', title: 'BepInEx Windows x86 required', message }));
    } catch {
      api.sendNotification({ type: 'warning', title: 'BepInEx Windows x86 required', message });
    }
  };
}

module.exports = { createFrameworkCheck, latestFramework };
