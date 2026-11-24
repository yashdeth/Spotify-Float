import {
  DEFAULT_GEOMETRY,
  DEFAULT_SETTINGS,
  DEFAULT_SHORTCUTS,
  MAX_RECENT_TRACKS,
  STORAGE_DEBOUNCE_MS,
  STORAGE_KEYS,
} from './constants.js';
import { debounce, deepEqual } from './utils.js';

function getStorageArea() {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    return chrome.storage.local;
  }
  return null;
}

export async function storageGet(keys) {
  const area = getStorageArea();
  if (!area) return {};
  try {
    return await area.get(keys);
  } catch {
    return {};
  }
}

export async function storageSet(items) {
  const area = getStorageArea();
  if (!area) return false;
  try {
    await area.set(items);
    return true;
  } catch {
    return false;
  }
}

export async function getSettings() {
  const res = await storageGet(STORAGE_KEYS.SETTINGS);
  const stored = res[STORAGE_KEYS.SETTINGS] || {};
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    shortcuts: {
      ...DEFAULT_SHORTCUTS,
      ...(stored.shortcuts || {}),
    },
  };
}

export async function saveSettings(partial) {
  const current = await getSettings();
  const next = {
    ...current,
    ...partial,
    shortcuts: {
      ...current.shortcuts,
      ...(partial.shortcuts || {}),
    },
  };
  if (deepEqual(current, next)) {
    return next;
  }
  await storageSet({ [STORAGE_KEYS.SETTINGS]: next });
  return next;
}

export async function getGeometry() {
  const res = await storageGet(STORAGE_KEYS.GEOMETRY);
  const stored = res[STORAGE_KEYS.GEOMETRY] || {};
  return {
    expanded: { ...DEFAULT_GEOMETRY.expanded, ...(stored.expanded || {}) },
    minimized: { ...DEFAULT_GEOMETRY.minimized, ...(stored.minimized || {}) },
    isMinimized: Boolean(stored.isMinimized ?? DEFAULT_GEOMETRY.isMinimized),
    lyricsOpen: Boolean(stored.lyricsOpen ?? DEFAULT_GEOMETRY.lyricsOpen),
    volumeOpen: Boolean(stored.volumeOpen ?? DEFAULT_GEOMETRY.volumeOpen),
    lyrics: { ...DEFAULT_GEOMETRY.lyrics, ...(stored.lyrics || {}) },
  };
}

async function writeGeometryImmediate(geometry) {
  const snapshot = JSON.parse(JSON.stringify(geometry));
  await storageSet({ [STORAGE_KEYS.GEOMETRY]: snapshot });
}

export const saveGeometryDebounced = debounce((geometry) => {
  writeGeometryImmediate(geometry);
}, STORAGE_DEBOUNCE_MS);

export async function saveGeometryNow(geometry) {
  saveGeometryDebounced.cancel();
  await writeGeometryImmediate(geometry);
}

export async function getRecentTracks() {
  const res = await storageGet(STORAGE_KEYS.RECENT_TRACKS);
  return Array.isArray(res[STORAGE_KEYS.RECENT_TRACKS])
    ? res[STORAGE_KEYS.RECENT_TRACKS]
    : [];
}

/**
 * Append a track to recently played while preventing duplicate consecutive
 * entries from polling of the same song.
 */
export async function recordRecentTrack(track) {
  if (!track || !track.trackKey || !track.title) return [];
  const list = await getRecentTracks();
  if (list.length > 0 && list[0].trackKey === track.trackKey) {
    // Same track as most recent entry — avoid duplicate write
    return list;
  }
  const filtered = list.filter((item) => item.trackKey !== track.trackKey);
  const next = [
    {
      trackKey: track.trackKey,
      title: track.title,
      artist: track.artist || '',
      album: track.album || '',
      artwork: track.artwork || '',
      timestamp: Date.now(),
    },
    ...filtered,
  ].slice(0, MAX_RECENT_TRACKS);
  await storageSet({ [STORAGE_KEYS.RECENT_TRACKS]: next });
  return next;
}

export async function clearRecentTracks() {
  await storageSet({ [STORAGE_KEYS.RECENT_TRACKS]: [] });
}
