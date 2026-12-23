/**
 * Spotify Float — Manifest V3 Background Service Worker
 *
 * Manages:
 *  - Authoritative Spotify tab discovery & multi-tab arbitration
 *  - Patch-based player state & throttled progress broadcasts
 *  - Layered lyrics resolution (Spotify native -> LRCLIB fallback)
 *  - Persistent sleep timer via chrome.alarms (pauses ONLY if playing)
 *  - Recently played history & settings persistence
 *  - Presentation mode switching (Document PiP vs. Browser Overlay)
 */
import {
  ALARM_NAMES,
  LYRICS_STATUS,
  MESSAGE_TYPES,
  PRESENTATION_MODES,
  STORAGE_KEYS,
} from '../shared/constants.js';
import { StateManager } from '../shared/state-manager.js';
import { isValidMessage, sendTabMessage } from '../shared/messaging.js';
import {
  clearRecentTracks,
  getGeometry,
  getRecentTracks,
  getSettings,
  recordRecentTrack,
  saveGeometryNow,
  saveSettings,
  storageGet,
  storageSet,
} from '../shared/storage.js';
import { isSupportedWebUrl } from '../shared/utils.js';
import { LyricsCoordinator } from '../lyrics/lyrics.js';

const stateManager = new StateManager();
const lyricsCoordinator = new LyricsCoordinator();

let initPromise = null;
let overlaySessionActive = false;
let globalUiState = null;

/**
 * Restore persisted state after MV3 service worker restart/suspension.
 */
async function ensureInitialized() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const stored = await storageGet([
      STORAGE_KEYS.SLEEP_TIMER,
      STORAGE_KEYS.OVERLAY_ACTIVE,
    ]);

    overlaySessionActive = Boolean(stored[STORAGE_KEYS.OVERLAY_ACTIVE]);
    globalUiState = await getGeometry();

    // Restore sleep timer if still valid in the future
    const sleepEnd = stored[STORAGE_KEYS.SLEEP_TIMER];
    if (typeof sleepEnd === 'number' && sleepEnd > Date.now()) {
      stateManager.setSleepTimerEnd(sleepEnd);
      const existingAlarm = await chrome.alarms.get(ALARM_NAMES.SLEEP_TIMER);
      if (!existingAlarm) {
        chrome.alarms.create(ALARM_NAMES.SLEEP_TIMER, { when: sleepEnd });
      }
    } else if (sleepEnd) {
      await storageSet({ [STORAGE_KEYS.SLEEP_TIMER]: null });
      stateManager.setSleepTimerEnd(null);
    }

    // Ping any open Spotify tabs so state reconnects immediately after worker wake
    await discoverSpotifyTabs();
  })();
  return initPromise;
}

async function discoverSpotifyTabs() {
  try {
    const tabs = await chrome.tabs.query({ url: 'https://open.spotify.com/*' });
    await Promise.all(
      tabs
        .filter((tab) => typeof tab.id === 'number')
        .map(async (tab) => {
          const res = await sendTabMessage(tab.id, MESSAGE_TYPES.PING_SPOTIFY, {});
          if (res?.ok && res.state) {
            const result = stateManager.ingestSpotifyTabUpdate(tab.id, res.state);
            if (result.accepted && result.trackChanged) {
              lyricsCoordinator.cancelInFlight(result.state.trackKey);
            }
          }
        })
    );
  } catch {
    // Ignore tab query errors
  }
}

/**
 * Broadcast a message to all extension pages (Popup, Player/PiP host, Options)
 * and, if Browser Overlay is active, to tabs hosting the overlay.
 */
function broadcastRuntime(type, payload) {
  try {
    chrome.runtime.sendMessage({ type, payload, sentAt: Date.now() }).catch(() => {});
  } catch {
    // No active extension listeners
  }
}

async function broadcastToOverlayTabs(type, payload) {
  if (!overlaySessionActive) return;
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (typeof tab.id === 'number' && isSupportedWebUrl(tab.url)) {
        sendTabMessage(tab.id, type, payload);
      }
    }
  } catch {
    // Ignore
  }
}

// Wire StateManager notifications to targeted broadcasts
stateManager.subscribe((changeType, payload) => {
  if (changeType === 'state') {
    broadcastRuntime(MESSAGE_TYPES.PLAYER_STATE_UPDATED, payload);
    broadcastToOverlayTabs(MESSAGE_TYPES.PLAYER_STATE_UPDATED, payload);
  } else if (changeType === 'progress') {
    broadcastRuntime(MESSAGE_TYPES.PROGRESS_UPDATED, payload);
    broadcastToOverlayTabs(MESSAGE_TYPES.PROGRESS_UPDATED, payload);
  } else if (changeType === 'lyrics') {
    broadcastRuntime(MESSAGE_TYPES.LYRICS_UPDATED, payload);
    broadcastToOverlayTabs(MESSAGE_TYPES.LYRICS_UPDATED, payload);
  } else if (changeType === 'sleepTimer') {
    broadcastRuntime(MESSAGE_TYPES.SLEEP_TIMER_UPDATED, payload);
    broadcastToOverlayTabs(MESSAGE_TYPES.SLEEP_TIMER_UPDATED, payload);
  }
});

async function forwardCommandToSpotify(command, payload = {}) {
  let targetTabId = stateManager.getState().activeTabId;
  if (typeof targetTabId !== 'number') {
    const tabs = await chrome.tabs.query({ url: 'https://open.spotify.com/*' });
    if (tabs.length > 0 && typeof tabs[0].id === 'number') {
      targetTabId = tabs[0].id;
    }
  }
  if (typeof targetTabId !== 'number') {
    return { ok: false, error: 'No open Spotify Web Player tab found.' };
  }

  const res = await sendTabMessage(targetTabId, MESSAGE_TYPES.EXECUTE_SPOTIFY_COMMAND, {
    command,
    payload,
  });

  if (!res.ok) {
    // Tab may have been refreshed or closed — rediscover once
    await discoverSpotifyTabs();
  }
  return res;
}

async function handleGetLyrics(forceRefresh = false) {
  const state = stateManager.getState();
  if (!state.connected || !state.trackKey) {
    return {
      ok: true,
      lyrics: {
        trackKey: '',
        lyricsStatus: LYRICS_STATUS.UNAVAILABLE,
        lyricsSource: null,
        lyricsSynced: false,
        lyrics: [],
        currentLyricIndex: -1,
        lyricsError: 'Connect to Spotify Web Player to load lyrics.',
      },
    };
  }

  // Return already-loaded lyrics for this track unless forced
  if (
    !forceRefresh &&
    state.lyricsTrackKey === state.trackKey &&
    (state.lyricsStatus === LYRICS_STATUS.SYNCED ||
      state.lyricsStatus === LYRICS_STATUS.UNSYNCED ||
      state.lyricsStatus === LYRICS_STATUS.SPOTIFY_NATIVE)
  ) {
    return {
      ok: true,
      lyrics: {
        trackKey: state.lyricsTrackKey,
        lyricsStatus: state.lyricsStatus,
        lyricsSource: state.lyricsSource,
        lyricsSynced: state.lyricsSynced,
        lyrics: state.lyrics,
        currentLyricIndex: state.currentLyricIndex,
        lyricsError: state.lyricsError,
      },
    };
  }

  // Notify listeners that lyrics are loading (avoid duplicate transition if already loading this track)
  if (forceRefresh || state.lyricsStatus !== LYRICS_STATUS.LOADING || state.lyricsTrackKey !== state.trackKey) {
    stateManager.applyLyricsUpdate({
      trackKey: state.trackKey,
      status: LYRICS_STATUS.LOADING,
      source: null,
      synced: false,
      lines: [],
      currentLyricIndex: -1,
      error: null,
    });
  }

  const settings = await getSettings();
  const resolved = await lyricsCoordinator.resolveLyrics(
    {
      trackKey: state.trackKey,
      title: state.title,
      artist: state.artist,
      album: state.album,
      duration: state.duration,
    },
    {
      fallbackEnabled: settings.lyricsFallbackEnabled,
      forceRefresh,
    }
  );

  if (resolved) {
    stateManager.applyLyricsUpdate(resolved);
  }

  const latest = stateManager.getState();
  return {
    ok: true,
    lyrics: {
      trackKey: latest.lyricsTrackKey,
      lyricsStatus: latest.lyricsStatus,
      lyricsSource: latest.lyricsSource,
      lyricsSynced: latest.lyricsSynced,
      lyrics: latest.lyrics,
      currentLyricIndex: latest.currentLyricIndex,
      lyricsError: latest.lyricsError,
    },
  };
}

async function setSleepTimer(minutes) {
  const mins = Number(minutes);
  if (!Number.isFinite(mins) || mins <= 0 || mins > 720) {
    return { ok: false, error: 'Invalid sleep timer duration (1–720 minutes).' };
  }
  const endTime = Date.now() + Math.round(mins * 60 * 1000);
  await chrome.alarms.clear(ALARM_NAMES.SLEEP_TIMER);
  chrome.alarms.create(ALARM_NAMES.SLEEP_TIMER, { when: endTime });
  await storageSet({ [STORAGE_KEYS.SLEEP_TIMER]: endTime });
  stateManager.setSleepTimerEnd(endTime);
  return { ok: true, sleepTimerEnd: endTime };
}

async function clearSleepTimer() {
  await chrome.alarms.clear(ALARM_NAMES.SLEEP_TIMER);
  await storageSet({ [STORAGE_KEYS.SLEEP_TIMER]: null });
  stateManager.setSleepTimerEnd(null);
  return { ok: true, sleepTimerEnd: null };
}

/**
 * Sleep timer expiration handler:
 * 1. Re-discover/ping authoritative Spotify tab (handles service worker cold wake).
 * 2. Check authoritative Spotify playback state.
 * 3. Pause ONLY if music is currently playing.
 * 4. Never restart paused music.
 * 5. Clear alarm & persisted timestamp.
 * 6. Show completion notification / status.
 */
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== ALARM_NAMES.SLEEP_TIMER) return;
  await ensureInitialized();

  const currentTabId = stateManager.getState().activeTabId;
  if (typeof currentTabId === 'number') {
    const pingRes = await sendTabMessage(currentTabId, MESSAGE_TYPES.PING_SPOTIFY, {});
    if (pingRes?.ok && pingRes.state) {
      stateManager.ingestSpotifyTabUpdate(currentTabId, pingRes.state);
    } else {
      await discoverSpotifyTabs();
    }
  } else {
    await discoverSpotifyTabs();
  }

  const state = stateManager.getState();
  let didPause = false;
  if (state.connected && state.isPlaying) {
    const res = await forwardCommandToSpotify('PAUSE');
    didPause = Boolean(res.ok && !res.noop);
  }

  await clearSleepTimer();

  try {
    if (chrome.notifications?.create) {
      chrome.notifications.create(`sf-sleep-${Date.now()}`, {
        type: 'basic',
        iconUrl: chrome.runtime.getURL('assets/icon128.png'),
        title: 'Spotify Float — Sleep Timer Finished',
        message: didPause
          ? 'Playback was paused by your sleep timer.'
          : 'Sleep timer finished (music was already paused).',
      });
    }
  } catch {
    // Notifications optional
  }
});

async function injectOverlayIntoTab(tabId) {
  if (typeof tabId !== 'number') return { ok: false, error: 'No active tab available.' };
  try {
    const tab = await chrome.tabs.get(tabId);
    if (tab?.url && tab.url.startsWith('https://open.spotify.com/')) {
      sendTabMessage(tabId, MESSAGE_TYPES.UNMOUNT_OVERLAY, {});
      return { ok: true, hiddenOnSpotify: true };
    }
    if (!tab || !isSupportedWebUrl(tab.url)) {
      return {
        ok: false,
        error: 'Browser overlay cannot run on restricted Chrome pages (such as chrome:// or Chrome Web Store).',
      };
    }
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content/overlay.js'],
    });
    await sendTabMessage(tabId, MESSAGE_TYPES.MOUNT_OVERLAY, {});
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err?.message || 'Could not inject overlay on this page.',
    };
  }
}

async function unmountAllOverlays() {
  overlaySessionActive = false;
  await storageSet({ [STORAGE_KEYS.OVERLAY_ACTIVE]: false });
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (typeof tab.id === 'number' && isSupportedWebUrl(tab.url)) {
        sendTabMessage(tab.id, MESSAGE_TYPES.UNMOUNT_OVERLAY, {});
      }
    }
  } catch {
    // Ignore
  }
}

async function closePipHostTabs() {
  try {
    const playerUrl = chrome.runtime.getURL('player/player.html');
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (tab.url && tab.url.startsWith(playerUrl) && typeof tab.id === 'number') {
        chrome.tabs.remove(tab.id).catch(() => {});
      }
    }
  } catch {
    // Ignore
  }
}

async function openFloatingPlayer(requestedMode, activeTabId) {
  const settings = await getSettings();
  const mode = requestedMode || settings.presentationMode || PRESENTATION_MODES.PIP;

  if (mode === PRESENTATION_MODES.OVERLAY) {
    await closePipHostTabs();
    overlaySessionActive = true;
    await storageSet({ [STORAGE_KEYS.OVERLAY_ACTIVE]: true });

    let targetId = activeTabId;
    if (typeof targetId !== 'number') {
      const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      targetId = activeTab?.id;
    }
    const primaryRes = await injectOverlayIntoTab(targetId);
    return primaryRes;
  }

  // Mode A: Document Picture-in-Picture host page
  await unmountAllOverlays();
  const playerUrl = chrome.runtime.getURL('player/player.html');
  const existing = await chrome.tabs.query({});
  const hostTab = existing.find((t) => t.url && t.url.startsWith(playerUrl));

  if (hostTab && typeof hostTab.id === 'number') {
    await chrome.tabs.update(hostTab.id, { active: true });
    if (typeof hostTab.windowId === 'number') {
      await chrome.windows.update(hostTab.windowId, { focused: true }).catch(() => {});
    }
    return { ok: true, mode: PRESENTATION_MODES.PIP, tabId: hostTab.id };
  }

  const created = await chrome.tabs.create({ url: playerUrl, active: true });
  return { ok: true, mode: PRESENTATION_MODES.PIP, tabId: created.id };
}

// Re-inject overlay on tab switch / navigation if user enabled persistent overlay across sites
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  await ensureInitialized();
  if (!overlaySessionActive) return;
  const settings = await getSettings();
  if (settings.presentationMode !== PRESENTATION_MODES.OVERLAY || !settings.overlayAllSites) return;
  injectOverlayIntoTab(tabId).catch(() => {});
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  await ensureInitialized();

  // Handle Spotify tab navigating away from open.spotify.com
  if (changeInfo.url && stateManager.getTrackedTabIds().includes(tabId)) {
    if (!changeInfo.url.startsWith('https://open.spotify.com/')) {
      stateManager.removeSpotifyTab(tabId);
    }
  }

  if (
    changeInfo.status === 'complete' &&
    overlaySessionActive &&
    tab?.active &&
    isSupportedWebUrl(tab.url)
  ) {
    const settings = await getSettings();
    if (settings.presentationMode === PRESENTATION_MODES.OVERLAY && settings.overlayAllSites) {
      injectOverlayIntoTab(tabId).catch(() => {});
    }
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  await ensureInitialized();
  if (stateManager.getTrackedTabIds().includes(tabId)) {
    stateManager.removeSpotifyTab(tabId);
  }
});

// Main message router
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!isValidMessage(message)) {
    return false;
  }

  (async () => {
    await ensureInitialized();
    const { type, payload = {} } = message;

    switch (type) {
      case MESSAGE_TYPES.SPOTIFY_TAB_STATE: {
        const tabId = sender?.tab?.id;
        if (typeof tabId !== 'number') {
          sendResponse({ ok: false });
          return;
        }
        const prevPlaying = stateManager.getState().isPlaying;
        const result = stateManager.ingestSpotifyTabUpdate(tabId, payload);

        if (result.accepted && result.trackChanged) {
          lyricsCoordinator.cancelInFlight(result.state.trackKey);
          if (result.state.trackKey && result.state.title) {
            recordRecentTrack(result.state).catch(() => {});
          }
        }

        // Optional auto-open browser overlay when Spotify starts playing
        if (result.accepted && !prevPlaying && result.state.isPlaying) {
          const settings = await getSettings();
          if (settings.autoOpenOnPlay && settings.presentationMode === PRESENTATION_MODES.OVERLAY && !overlaySessionActive) {
            openFloatingPlayer(PRESENTATION_MODES.OVERLAY).catch(() => {});
          }
        }

        sendResponse({ ok: true });
        return;
      }

      case MESSAGE_TYPES.SPOTIFY_TAB_DISCONNECTED: {
        const tabId = sender?.tab?.id;
        if (typeof tabId === 'number') {
          stateManager.removeSpotifyTab(tabId);
        }
        sendResponse({ ok: true });
        return;
      }

      case MESSAGE_TYPES.SPOTIFY_NATIVE_LYRICS: {
        const tabId = sender?.tab?.id;
        if (tabId !== stateManager.getState().activeTabId) {
          sendResponse({ ok: false });
          return;
        }
        if (payload.cleared || !Array.isArray(payload.lines) || payload.lines.length === 0) {
          lyricsCoordinator.clearSpotifyNativeLyrics(payload.trackKey);
          const cur = stateManager.getState();
          if (cur.trackKey === payload.trackKey && cur.lyricsSource === 'spotify') {
            stateManager.applyLyricsUpdate({
              trackKey: payload.trackKey,
              status: LYRICS_STATUS.IDLE,
              source: null,
              synced: false,
              lines: [],
              currentLyricIndex: -1,
              error: null,
            });
          }
          sendResponse({ ok: true });
          return;
        }
        const nativePayload = lyricsCoordinator.ingestSpotifyNativeLyrics(
          payload.trackKey,
          payload.lines,
          payload.activeIndex
        );
        if (nativePayload) {
          stateManager.applyLyricsUpdate(nativePayload);
        }
        sendResponse({ ok: true });
        return;
      }

      case MESSAGE_TYPES.GET_PLAYER_STATE: {
        if (!stateManager.getState().connected) {
          await discoverSpotifyTabs();
        }
        sendResponse({ ok: true, state: stateManager.getState() });
        return;
      }

      case MESSAGE_TYPES.PLAY:
      case MESSAGE_TYPES.PAUSE:
      case MESSAGE_TYPES.PLAY_PAUSE:
      case MESSAGE_TYPES.NEXT_TRACK:
      case MESSAGE_TYPES.PREVIOUS_TRACK:
      case MESSAGE_TYPES.SEEK:
      case MESSAGE_TYPES.SET_VOLUME:
      case MESSAGE_TYPES.TOGGLE_LIKE: {
        const res = await forwardCommandToSpotify(type, payload);
        sendResponse(res);
        return;
      }

      case MESSAGE_TYPES.GET_LYRICS: {
        const res = await handleGetLyrics(false);
        sendResponse(res);
        return;
      }

      case MESSAGE_TYPES.RETRY_LYRICS: {
        const res = await handleGetLyrics(true);
        sendResponse(res);
        return;
      }

      case MESSAGE_TYPES.SET_SLEEP_TIMER: {
        const res = await setSleepTimer(payload.minutes);
        sendResponse(res);
        return;
      }

      case MESSAGE_TYPES.CLEAR_SLEEP_TIMER: {
        const res = await clearSleepTimer();
        sendResponse(res);
        return;
      }

      case MESSAGE_TYPES.GET_SLEEP_TIMER: {
        sendResponse({ ok: true, sleepTimerEnd: stateManager.getState().sleepTimerEnd });
        return;
      }

      case MESSAGE_TYPES.OPEN_FLOATING_PLAYER: {
        const res = await openFloatingPlayer(payload.mode, payload.tabId);
        sendResponse(res);
        return;
      }

      case MESSAGE_TYPES.CLOSE_FLOATING_PLAYER: {
        await unmountAllOverlays();
        sendResponse({ ok: true });
        return;
      }

      case MESSAGE_TYPES.GET_OVERLAY_UI_STATE: {
        if (!globalUiState) globalUiState = await getGeometry();
        sendResponse({
          ok: true,
          overlayActive: overlaySessionActive,
          uiState: globalUiState,
        });
        return;
      }

      case MESSAGE_TYPES.UPDATE_OVERLAY_UI_STATE: {
        const current = globalUiState || (await getGeometry());
        globalUiState = {
          expanded: { ...current.expanded, ...(payload.expanded || {}) },
          minimized: { ...current.minimized, ...(payload.minimized || {}) },
          isMinimized:
            payload.isMinimized !== undefined ? Boolean(payload.isMinimized) : current.isMinimized,
          lyricsOpen:
            payload.lyricsOpen !== undefined ? Boolean(payload.lyricsOpen) : current.lyricsOpen,
          volumeOpen:
            payload.volumeOpen !== undefined ? Boolean(payload.volumeOpen) : current.volumeOpen,
          lyrics: { ...current.lyrics, ...(payload.lyrics || {}) },
        };
        await saveGeometryNow(globalUiState);
        broadcastRuntime(MESSAGE_TYPES.OVERLAY_UI_STATE_UPDATED, globalUiState);
        broadcastToOverlayTabs(MESSAGE_TYPES.OVERLAY_UI_STATE_UPDATED, globalUiState);
        sendResponse({ ok: true, uiState: globalUiState });
        return;
      }

      case MESSAGE_TYPES.SWITCH_MODE: {
        const nextMode = payload.mode;
        if (nextMode !== PRESENTATION_MODES.PIP && nextMode !== PRESENTATION_MODES.OVERLAY) {
          sendResponse({ ok: false, error: 'Invalid presentation mode' });
          return;
        }
        const updated = await saveSettings({ presentationMode: nextMode });
        broadcastRuntime(MESSAGE_TYPES.SETTINGS_UPDATED, updated);
        broadcastToOverlayTabs(MESSAGE_TYPES.SETTINGS_UPDATED, updated);
        if (payload.launch !== false) {
          const res = await openFloatingPlayer(nextMode, payload.tabId);
          sendResponse(res);
        } else {
          if (nextMode === PRESENTATION_MODES.PIP) await unmountAllOverlays();
          else await closePipHostTabs();
          sendResponse({ ok: true, settings: updated });
        }
        return;
      }

      case MESSAGE_TYPES.GET_SETTINGS: {
        const settings = await getSettings();
        sendResponse({ ok: true, settings });
        return;
      }

      case MESSAGE_TYPES.UPDATE_SETTINGS: {
        const updated = await saveSettings(payload);
        broadcastRuntime(MESSAGE_TYPES.SETTINGS_UPDATED, updated);
        broadcastToOverlayTabs(MESSAGE_TYPES.SETTINGS_UPDATED, updated);

        // Sync default player dimensions to active geometry when explicitly changed in Settings
        if (payload.defaultWidth !== undefined || payload.defaultHeight !== undefined) {
          const current = globalUiState || (await getGeometry());
          globalUiState = {
            ...current,
            expanded: {
              ...current.expanded,
              ...(payload.defaultWidth !== undefined ? { width: updated.defaultWidth } : {}),
              ...(payload.defaultHeight !== undefined ? { height: updated.defaultHeight } : {}),
            },
          };
          await saveGeometryNow(globalUiState);
          broadcastRuntime(MESSAGE_TYPES.OVERLAY_UI_STATE_UPDATED, globalUiState);
          broadcastToOverlayTabs(MESSAGE_TYPES.OVERLAY_UI_STATE_UPDATED, globalUiState);
        }

        sendResponse({ ok: true, settings: updated });
        return;
      }

      case MESSAGE_TYPES.GET_RECENT_TRACKS: {
        const tracks = await getRecentTracks();
        sendResponse({ ok: true, tracks });
        return;
      }

      case MESSAGE_TYPES.CLEAR_RECENT_TRACKS: {
        await clearRecentTracks();
        sendResponse({ ok: true, tracks: [] });
        return;
      }

      case MESSAGE_TYPES.OPEN_SPOTIFY_TAB: {
        const tabs = await chrome.tabs.query({ url: 'https://open.spotify.com/*' });
        if (tabs.length > 0 && typeof tabs[0].id === 'number') {
          await chrome.tabs.update(tabs[0].id, { active: true });
          if (typeof tabs[0].windowId === 'number') {
            await chrome.windows.update(tabs[0].windowId, { focused: true }).catch(() => {});
          }
        } else {
          await chrome.tabs.create({ url: 'https://open.spotify.com/', active: true });
        }
        sendResponse({ ok: true });
        return;
      }

      case MESSAGE_TYPES.OPEN_OPTIONS: {
        await chrome.runtime.openOptionsPage();
        sendResponse({ ok: true });
        return;
      }

      default:
        sendResponse({ ok: false, error: 'Unhandled message type' });
    }
  })().catch((err) => {
    sendResponse({ ok: false, error: err?.message || String(err) });
  });

  return true; // Keep message channel open for async response
});

chrome.runtime.onInstalled.addListener(async () => {
  await ensureInitialized();
  // Auto-inject into already-open Spotify Web Player tabs so users don't need a manual refresh
  try {
    const tabs = await chrome.tabs.query({ url: 'https://open.spotify.com/*' });
    for (const tab of tabs) {
      if (typeof tab.id === 'number') {
        chrome.scripting
          .executeScript({ target: { tabId: tab.id }, files: ['content/spotify.js'] })
          .catch(() => {});
      }
    }
  } catch {
    // Ignore
  }
});

chrome.runtime.onStartup.addListener(() => {
  ensureInitialized();
});
