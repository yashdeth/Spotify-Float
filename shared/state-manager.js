import { LYRICS_STATUS } from './constants.js';
import { buildTrackKey } from './utils.js';

export function createInitialPlayerState() {
  return {
    connected: false,
    activeTabId: null,
    trackKey: '',
    trackId: null,
    title: '',
    artist: '',
    album: '',
    artwork: '',
    duration: 0,
    position: 0,
    playbackRate: 1,
    isPlaying: false,
    volume: null, // 0..1 or null if unavailable
    isMuted: false,
    liked: null, // true | false | null (unavailable)
    canSeek: false,
    canControlVolume: false,
    queue: [],
    queueAvailable: false,
    lyricsStatus: LYRICS_STATUS.IDLE,
    lyricsSource: null, // 'spotify' | 'lrclib' | null
    lyricsSynced: false,
    lyrics: [],
    currentLyricIndex: -1,
    lyricsTrackKey: '',
    lyricsError: null,
    sleepTimerEnd: null,
    seq: 0,
    updatedAt: 0,
  };
}

/**
 * Centralized patch-based state manager with sequence-number ordering
 * and multi-tab authoritative Spotify source arbitration.
 */
export class StateManager {
  constructor(initialState = createInitialPlayerState()) {
    this._state = { ...createInitialPlayerState(), ...initialState };
    this._tabs = new Map(); // tabId -> { connected, isPlaying, lastUpdatedAt, snapshot }
    this._listeners = new Set();
  }

  getState() {
    return { ...this._state };
  }

  /**
   * Return lightweight state excluding the lyrics array (to avoid broadcasting
   * large lyric arrays on every progress or control update).
   */
  getLightState() {
    const { lyrics, ...rest } = this._state;
    return { ...rest, lyricsCount: Array.isArray(lyrics) ? lyrics.length : 0 };
  }

  subscribe(listener) {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  _emit(changeType, payload) {
    for (const fn of this._listeners) {
      try {
        fn(changeType, payload, this.getState());
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  /**
   * Select authoritative Spotify tab according to the specification:
   * 1. Prefer a Spotify tab reporting active playback (isPlaying === true).
   * 2. If multiple tabs are playing, use the most recently updated active source.
   * 3. If playback stops, preserve the current selected source if still connected.
   * 4. If selected tab closes, pick another eligible connected Spotify tab.
   * 5. If no Spotify tab is available, return null (disconnected).
   */
  selectAuthoritativeTab() {
    const connectedTabs = [];
    for (const [tabId, info] of this._tabs.entries()) {
      if (info && info.connected) {
        connectedTabs.push({ tabId, ...info });
      }
    }

    if (connectedTabs.length === 0) return null;

    const playingTabs = connectedTabs.filter((t) => t.isPlaying);
    if (playingTabs.length > 0) {
      playingTabs.sort((a, b) => (b.lastUpdatedAt || 0) - (a.lastUpdatedAt || 0));
      return playingTabs[0].tabId;
    }

    // Preserve currently selected tab if still connected
    if (
      this._state.activeTabId !== null &&
      this._tabs.has(this._state.activeTabId) &&
      this._tabs.get(this._state.activeTabId).connected
    ) {
      return this._state.activeTabId;
    }

    // Otherwise choose most recently updated connected tab
    connectedTabs.sort((a, b) => (b.lastUpdatedAt || 0) - (a.lastUpdatedAt || 0));
    return connectedTabs[0].tabId;
  }

  /**
   * Ingest an update from a specific Spotify tab.
   * Returns { accepted, trackChanged, progressOnly, state }.
   */
  ingestSpotifyTabUpdate(tabId, patch, now = Date.now()) {
    if (typeof tabId !== 'number') {
      return { accepted: false, trackChanged: false, progressOnly: false, state: this.getState() };
    }

    const prevTabInfo = this._tabs.get(tabId) || {
      connected: true,
      isPlaying: false,
      lastUpdatedAt: 0,
      snapshot: {},
    };

    const incomingTs = typeof patch.updatedAt === 'number' ? patch.updatedAt : now;
    if (incomingTs < prevTabInfo.lastUpdatedAt) {
      // Reject stale out-of-order message from the same tab
      return { accepted: false, trackChanged: false, progressOnly: false, state: this.getState() };
    }

    const mergedSnapshot = {
      ...prevTabInfo.snapshot,
      ...patch,
      updatedAt: incomingTs,
    };

    this._tabs.set(tabId, {
      connected: patch.connected !== false,
      isPlaying: Boolean(mergedSnapshot.isPlaying),
      lastUpdatedAt: incomingTs,
      snapshot: mergedSnapshot,
    });

    const authoritativeTabId = this.selectAuthoritativeTab();
    if (authoritativeTabId !== tabId) {
      // Another tab is authoritative; do not overwrite main player state
      return { accepted: false, trackChanged: false, progressOnly: false, state: this.getState() };
    }

    return this._applyAuthoritativeSnapshot(tabId, mergedSnapshot, incomingTs);
  }

  removeSpotifyTab(tabId) {
    this._tabs.delete(tabId);
    const nextTabId = this.selectAuthoritativeTab();

    if (nextTabId === null) {
      const wasConnected = this._state.connected;
      this._state = {
        ...createInitialPlayerState(),
        sleepTimerEnd: this._state.sleepTimerEnd,
        seq: this._state.seq + 1,
        updatedAt: Date.now(),
      };
      if (wasConnected) {
        this._emit('state', this.getLightState());
      }
      return { switchedTo: null, state: this.getState() };
    }

    if (nextTabId !== this._state.activeTabId) {
      const info = this._tabs.get(nextTabId);
      this._applyAuthoritativeSnapshot(nextTabId, info.snapshot, info.lastUpdatedAt || Date.now());
    }
    return { switchedTo: nextTabId, state: this.getState() };
  }

  _applyAuthoritativeSnapshot(tabId, snapshot, now) {
    const prev = this._state;
    const nextTitle = typeof snapshot.title === 'string' ? snapshot.title : prev.title;
    const nextArtist = typeof snapshot.artist === 'string' ? snapshot.artist : prev.artist;
    const nextDuration =
      typeof snapshot.duration === 'number' && Number.isFinite(snapshot.duration)
        ? snapshot.duration
        : prev.duration;

    const nextTrackKey = buildTrackKey(nextTitle, nextArtist);
    const trackChanged = Boolean(nextTrackKey !== prev.trackKey);

    const metadataChanged =
      trackChanged ||
      Math.round(prev.duration || 0) !== Math.round(nextDuration || 0) ||
      prev.activeTabId !== tabId ||
      prev.connected !== true ||
      prev.album !== (snapshot.album ?? prev.album) ||
      prev.artwork !== (snapshot.artwork ?? prev.artwork) ||
      prev.isPlaying !== Boolean(snapshot.isPlaying) ||
      prev.liked !== (snapshot.liked !== undefined ? snapshot.liked : prev.liked) ||
      prev.volume !== (snapshot.volume !== undefined ? snapshot.volume : prev.volume) ||
      prev.isMuted !== Boolean(snapshot.isMuted ?? prev.isMuted) ||
      prev.canSeek !== Boolean(snapshot.canSeek ?? prev.canSeek) ||
      prev.canControlVolume !== Boolean(snapshot.canControlVolume ?? prev.canControlVolume) ||
      prev.queueAvailable !== Boolean(snapshot.queueAvailable ?? prev.queueAvailable);

    const nextState = {
      ...prev,
      connected: true,
      activeTabId: tabId,
      trackKey: nextTrackKey,
      trackId: snapshot.trackId ?? nextTrackKey,
      title: nextTitle,
      artist: nextArtist,
      album: snapshot.album !== undefined ? snapshot.album : prev.album,
      artwork: snapshot.artwork !== undefined ? snapshot.artwork : prev.artwork,
      duration: nextDuration,
      position:
        typeof snapshot.position === 'number' && Number.isFinite(snapshot.position)
          ? snapshot.position
          : prev.position,
      playbackRate:
        typeof snapshot.playbackRate === 'number' && snapshot.playbackRate > 0
          ? snapshot.playbackRate
          : 1,
      isPlaying: Boolean(snapshot.isPlaying),
      volume: snapshot.volume !== undefined ? snapshot.volume : prev.volume,
      isMuted: Boolean(snapshot.isMuted ?? prev.isMuted),
      liked: snapshot.liked !== undefined ? snapshot.liked : prev.liked,
      canSeek: Boolean(snapshot.canSeek ?? prev.canSeek),
      canControlVolume: Boolean(snapshot.canControlVolume ?? prev.canControlVolume),
      queue: Array.isArray(snapshot.queue) ? snapshot.queue : prev.queue,
      queueAvailable: Boolean(snapshot.queueAvailable ?? prev.queueAvailable),
      seq: prev.seq + 1,
      updatedAt: now,
    };

    if (trackChanged) {
      // Immediately clear previous track's lyrics to prevent stale display
      nextState.lyricsStatus = nextTrackKey ? LYRICS_STATUS.IDLE : LYRICS_STATUS.IDLE;
      nextState.lyricsSource = null;
      nextState.lyricsSynced = false;
      nextState.lyrics = [];
      nextState.currentLyricIndex = -1;
      nextState.lyricsTrackKey = nextTrackKey;
      nextState.lyricsError = null;
    }

    this._state = nextState;

    const progressOnly = !metadataChanged;
    if (progressOnly) {
      this._emit('progress', {
        position: nextState.position,
        duration: nextState.duration,
        isPlaying: nextState.isPlaying,
        playbackRate: nextState.playbackRate,
        seq: nextState.seq,
        updatedAt: nextState.updatedAt,
      });
    } else {
      this._emit('state', this.getLightState());
    }

    return { accepted: true, trackChanged, progressOnly, state: this.getState() };
  }

  /**
   * Apply a lyrics update only if it matches the current trackKey.
   */
  applyLyricsUpdate(lyricsPayload) {
    if (!lyricsPayload || lyricsPayload.trackKey !== this._state.trackKey) {
      return false;
    }
    this._state = {
      ...this._state,
      lyricsStatus: lyricsPayload.status || LYRICS_STATUS.UNAVAILABLE,
      lyricsSource: lyricsPayload.source || null,
      lyricsSynced: Boolean(lyricsPayload.synced),
      lyrics: Array.isArray(lyricsPayload.lines) ? lyricsPayload.lines : [],
      currentLyricIndex:
        typeof lyricsPayload.currentLyricIndex === 'number'
          ? lyricsPayload.currentLyricIndex
          : -1,
      lyricsTrackKey: lyricsPayload.trackKey,
      lyricsError: lyricsPayload.error || null,
      seq: this._state.seq + 1,
    };
    this._emit('lyrics', {
      trackKey: this._state.lyricsTrackKey,
      lyricsStatus: this._state.lyricsStatus,
      lyricsSource: this._state.lyricsSource,
      lyricsSynced: this._state.lyricsSynced,
      lyrics: this._state.lyrics,
      currentLyricIndex: this._state.currentLyricIndex,
      lyricsError: this._state.lyricsError,
      seq: this._state.seq,
    });
    return true;
  }

  setSleepTimerEnd(timestampOrNull) {
    this._state = {
      ...this._state,
      sleepTimerEnd: typeof timestampOrNull === 'number' ? timestampOrNull : null,
      seq: this._state.seq + 1,
    };
    this._emit('sleepTimer', { sleepTimerEnd: this._state.sleepTimerEnd });
  }

  getTrackedTabIds() {
    return Array.from(this._tabs.keys());
  }
}
