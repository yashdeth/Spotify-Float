/**
 * Layered Lyrics Coordinator:
 *  - Priority 1: Spotify native visible lyrics (pushed from content/spotify.js)
 *  - Priority 2: LRCLIB fallback (with LRU cache, AbortController cancellation,
 *    and generation-ID guard against stale asynchronous responses).
 */
import { LYRICS_CACHE_LIMIT, LYRICS_STATUS } from '../shared/constants.js';
import { fetchFromLrclib } from './lrclib.js';

export class LyricsCoordinator {
  constructor({ fetchImpl = fetch } = {}) {
    this._fetchImpl = fetchImpl;
    this._cache = new Map(); // trackKey -> lyricsPayload
    this._activeTrackKey = '';
    this._requestGen = 0;
    this._activeController = null;
    this._spotifyNativeTrackKey = '';
  }

  _cacheSet(trackKey, value) {
    if (!trackKey) return;
    if (this._cache.has(trackKey)) {
      this._cache.delete(trackKey);
    }
    this._cache.set(trackKey, value);
    if (this._cache.size > LYRICS_CACHE_LIMIT) {
      const oldestKey = this._cache.keys().next().value;
      this._cache.delete(oldestKey);
    }
  }

  getCached(trackKey) {
    if (!trackKey || !this._cache.has(trackKey)) return null;
    const val = this._cache.get(trackKey);
    // Refresh LRU recency
    this._cache.delete(trackKey);
    this._cache.set(trackKey, val);
    return val;
  }

  /**
   * Cancel any in-flight lyrics network request (e.g. on track change).
   */
  cancelInFlight(newTrackKey = '') {
    this._requestGen += 1;
    this._activeTrackKey = newTrackKey;
    if (this._activeController) {
      try {
        this._activeController.abort();
      } catch {
        // Ignore abort errors
      }
      this._activeController = null;
    }
    if (newTrackKey !== this._spotifyNativeTrackKey) {
      this._spotifyNativeTrackKey = '';
    }
  }

  /**
   * Ingest Priority 1 Spotify native visible lyrics from content script.
   * Returns a normalized lyrics payload if valid for the active track, else null.
   */
  ingestSpotifyNativeLyrics(trackKey, lines, activeIndex = -1) {
    if (!trackKey || trackKey !== this._activeTrackKey) return null;
    if (!Array.isArray(lines) || lines.length === 0) return null;

    // Cancel any fallback LRCLIB request because Spotify native lyrics are active
    if (this._activeController) {
      try {
        this._activeController.abort();
      } catch {
        // Ignore
      }
      this._activeController = null;
    }

    this._spotifyNativeTrackKey = trackKey;
    const payload = {
      trackKey,
      status: LYRICS_STATUS.SPOTIFY_NATIVE,
      source: 'spotify',
      synced: activeIndex >= 0,
      lines: lines.map((text) => ({ time: null, text: String(text) })),
      currentLyricIndex: activeIndex,
      error: null,
    };
    return payload;
  }

  /**
   * Request lyrics for a track. Returns a resolved lyrics payload or null if
   * superseded/cancelled by a newer track change.
   */
  async resolveLyrics(track, { fallbackEnabled = true, forceRefresh = false } = {}) {
    const trackKey = track?.trackKey || '';
    if (!trackKey || !track?.title) {
      return {
        trackKey,
        status: LYRICS_STATUS.UNAVAILABLE,
        source: null,
        synced: false,
        lines: [],
        currentLyricIndex: -1,
        error: null,
      };
    }

    // If Spotify native lyrics are already active for this track and not forced refresh, keep them
    if (!forceRefresh && this._spotifyNativeTrackKey === trackKey) {
      return null;
    }

    if (!forceRefresh) {
      const cached = this.getCached(trackKey);
      if (cached) return cached;
    }

    if (!fallbackEnabled) {
      return {
        trackKey,
        status: LYRICS_STATUS.UNAVAILABLE,
        source: null,
        synced: false,
        lines: [],
        currentLyricIndex: -1,
        error: 'Open Spotify lyrics or enable LRCLIB fallback in Settings.',
      };
    }

    this.cancelInFlight(trackKey);
    const myGen = this._requestGen;
    const controller = new AbortController();
    this._activeController = controller;

    try {
      const result = await fetchFromLrclib(track, {
        signal: controller.signal,
        fetchImpl: this._fetchImpl,
      });

      // Reject outdated asynchronous response
      if (myGen !== this._requestGen || this._activeTrackKey !== trackKey) {
        return null;
      }
      this._activeController = null;

      if (!result || !Array.isArray(result.lines) || result.lines.length === 0) {
        const unavailable = {
          trackKey,
          status: LYRICS_STATUS.UNAVAILABLE,
          source: null,
          synced: false,
          lines: [],
          currentLyricIndex: -1,
          error: null,
        };
        this._cacheSet(trackKey, unavailable);
        return unavailable;
      }

      const payload = {
        trackKey,
        status: result.synced ? LYRICS_STATUS.SYNCED : LYRICS_STATUS.UNSYNCED,
        source: result.source,
        synced: result.synced,
        lines: result.lines,
        currentLyricIndex: -1,
        error: null,
      };
      this._cacheSet(trackKey, payload);
      return payload;
    } catch (err) {
      if (err?.name === 'AbortError' || myGen !== this._requestGen || this._activeTrackKey !== trackKey) {
        return null;
      }
      this._activeController = null;
      return {
        trackKey,
        status: LYRICS_STATUS.ERROR,
        source: null,
        synced: false,
        lines: [],
        currentLyricIndex: -1,
        error: 'Could not reach LRCLIB. Check your connection and retry.',
      };
    }
  }
}
