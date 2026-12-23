/**
 * Spotify Web Player Content Script (https://open.spotify.com/*)
 * Reads playback state (MediaSession first, multi-fallback DOM second),
 * observes Spotify's visible lyrics panel when open, extracts visible queue
 * previews if present, and executes playback commands cleanly.
 */
(async () => {
  if (window.__SPOTIFY_FLOAT_SPOTIFY_INIT__) return;
  window.__SPOTIFY_FLOAT_SPOTIFY_INIT__ = true;

  let constants, utils, controls, messaging;
  try {
    [constants, utils, controls, messaging] = await Promise.all([
      import(chrome.runtime.getURL('shared/constants.js')),
      import(chrome.runtime.getURL('shared/utils.js')),
      import(chrome.runtime.getURL('shared/spotify-controls.js')),
      import(chrome.runtime.getURL('shared/messaging.js')),
    ]);
  } catch (err) {
    console.warn('[Spotify Float] Failed to initialize Spotify modules:', err);
    return;
  }

  const { MESSAGE_TYPES } = constants;
  const { buildTrackKey, debounce, isSafeImageUrl } = utils;
  const {
    executeSpotifyAction,
    findNowPlayingBar,
    getLikedState,
    inferPlayingStateFromDom,
    readPlaybackTimes,
    readVolumeState,
  } = controls;
  const { isValidMessage, sendRuntimeMessage } = messaging;

  let barObserver = null;
  let observedBar = null;
  let lyricsObserver = null;
  let observedLyricsContainer = null;
  let pollTimer = null;
  let lastTrackKey = '';
  let lastNativeLyricsSig = '';
  let lastSnapshotSentAt = 0;

  /**
   * Read track metadata using MediaSession as preferred source,
   * with multi-fallback visible DOM extraction (never og:title).
   */
  function extractTrackMetadata(bar) {
    let title = '';
    let artist = '';
    let album = '';
    let artwork = '';

    // Source 1: navigator.mediaSession.metadata
    const ms = navigator.mediaSession?.metadata;
    if (ms) {
      if (typeof ms.title === 'string') title = ms.title.trim();
      if (typeof ms.artist === 'string') artist = ms.artist.trim();
      if (typeof ms.album === 'string') album = ms.album.trim();
      if (Array.isArray(ms.artwork) && ms.artwork.length > 0) {
        // Pick largest artwork available
        const sorted = [...ms.artwork].sort((a, b) => {
          const sa = parseInt((a.sizes || '0').split('x')[0], 10) || 0;
          const sb = parseInt((b.sizes || '0').split('x')[0], 10) || 0;
          return sb - sa;
        });
        const bestSrc = sorted[0]?.src || '';
        if (isSafeImageUrl(bestSrc)) artwork = bestSrc;
      }
    }

    // Source 2: Visible Now Playing Bar DOM fallback
    if (bar) {
      if (!title) {
        const titleEl =
          bar.querySelector('[data-testid="context-item-link"]') ||
          bar.querySelector('[data-testid="nowplaying-track-link"]') ||
          bar.querySelector('a[href*="/track/"]') ||
          bar.querySelector('a[href*="/episode/"]') ||
          bar.querySelector('a[href*="/album/"]');
        if (titleEl) title = (titleEl.textContent || '').trim();
      }

      if (!artist) {
        const artistEls = bar.querySelectorAll(
          '[data-testid="context-item-info-artist"], [data-testid="context-item-info-artists"] a, [data-testid="context-item-info-subtitles"] a, a[href*="/artist/"]'
        );
        if (artistEls.length > 0) {
          const names = Array.from(artistEls)
            .map((el) => (el.textContent || '').trim())
            .filter(Boolean);
          artist = [...new Set(names)].join(', ');
        }
      }

      if (!artwork) {
        const img =
          bar.querySelector('[data-testid="cover-art-image"]') ||
          bar.querySelector('img[src*="i.scdn.co"]') ||
          bar.querySelector('img');
        const src = img?.currentSrc || img?.src || '';
        if (isSafeImageUrl(src)) artwork = src;
      }
    }

    return { title, artist, album, artwork };
  }

  function extractIsPlaying(bar) {
    const msState = navigator.mediaSession?.playbackState;
    if (msState === 'playing') return true;
    if (msState === 'paused') return false;
    const domState = inferPlayingStateFromDom(bar);
    return domState === true;
  }

  /**
   * Read upcoming queue tracks ONLY if Spotify's visible queue panel exposes them.
   * Never fabricates queue entries.
   */
  function extractVisibleQueue() {
    const queueContainer =
      document.querySelector('[data-testid="queue-page"]') ||
      document.querySelector('[aria-label*="Queue" i]') ||
      document.querySelector('aside [role="list"]');
    if (!queueContainer) {
      return { queue: [], queueAvailable: false };
    }

    const rows = Array.from(
      queueContainer.querySelectorAll('[data-testid="tracklist-row"], [role="listitem"]')
    ).slice(0, 6);

    const upcoming = [];
    for (const row of rows) {
      const titleEl = row.querySelector('a[href*="/track/"], [dir="auto"]');
      const artistEl = row.querySelector('a[href*="/artist/"]');
      const t = (titleEl?.textContent || '').trim();
      const a = (artistEl?.textContent || '').trim();
      if (t) {
        upcoming.push({ title: t, artist: a });
      }
    }

    return {
      queue: upcoming.slice(0, 4),
      queueAvailable: upcoming.length > 0,
    };
  }

  /**
   * Detect Spotify's native full-page lyrics panel (excluding the compact Now Playing
   * right-sidebar preview card, which only shows one paragraph at a time).
   */
  function isInsideSidebarPreview(el) {
    if (!el || typeof el.closest !== 'function') return false;
    return Boolean(
      el.closest('aside, [data-testid="now-playing-view"], [aria-label*="Now playing" i]')
    );
  }

  function findVisibleLyricsLines() {
    const mainRoot = document.querySelector('main') || document;
    const primary = Array.from(mainRoot.querySelectorAll('[data-testid="fullscreen-lyric"]')).filter(
      (el) => !isInsideSidebarPreview(el)
    );
    if (primary.length >= 6) return primary;

    const secondary = Array.from(mainRoot.querySelectorAll('[data-testid="lyrics-line"]')).filter(
      (el) => !isInsideSidebarPreview(el)
    );
    if (secondary.length >= 6) return secondary;
    return [];
  }

  function findVisibleLyricsContainer() {
    const lines = findVisibleLyricsLines();
    if (lines.length > 0 && lines[0].parentElement) {
      return lines[0].parentElement;
    }
    return null;
  }

  function isBrightWhiteColor(colorStr) {
    const m = (colorStr || '').match(/rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\s*\)/i);
    if (!m) return false;
    const r = Number(m[1]);
    const g = Number(m[2]);
    const b = Number(m[3]);
    const a = m[4] !== undefined ? Number(m[4]) : 1;
    return r >= 240 && g >= 240 && b >= 240 && a >= 0.92;
  }

  function getLyricNodeSignal(node) {
    const cls = (node.className || '').toString().toLowerCase();
    const explicit =
      node.getAttribute('aria-current') === 'true' ||
      node.getAttribute('data-active') === 'true' ||
      cls.includes('active');

    let brightWhite = false;
    const targets = [node, node.firstElementChild].filter(Boolean);
    for (const el of targets) {
      try {
        const style = window.getComputedStyle(el);
        const opacity = parseFloat(style.opacity || '1');
        if (isBrightWhiteColor(style.color) && opacity >= 0.95) {
          brightWhite = true;
          break;
        }
      } catch {
        // Ignore computed style failure
      }
    }
    return { explicit, brightWhite };
  }

  function extractNativeVisibleLyrics() {
    const lineNodes = findVisibleLyricsLines();
    if (lineNodes.length < 6) return null;

    const lines = [];
    const signals = [];

    for (let i = 0; i < lineNodes.length; i++) {
      const node = lineNodes[i];
      const text = (node.textContent || '').trim();
      if (!text) continue;
      lines.push(text);
      signals.push(getLyricNodeSignal(node));
    }

    if (lines.length < 6) return null;

    let activeIndex = -1;
    const explicitIdx = signals.findIndex((s) => s.explicit);
    if (explicitIdx !== -1) {
      activeIndex = explicitIdx;
    } else {
      const whiteIndices = [];
      for (let i = 0; i < signals.length; i++) {
        if (signals[i].brightWhite) whiteIndices.push(i);
      }
      // Only treat white color as active highlight when it distinguishes active line(s) from dimmed lines
      if (whiteIndices.length >= 1 && whiteIndices.length <= 2 && whiteIndices.length < lines.length) {
        activeIndex = whiteIndices[whiteIndices.length - 1];
      }
    }

    return { lines, activeIndex };
  }

  function pushNativeLyricsIfChanged() {
    if (!lastTrackKey) return;
    const native = extractNativeVisibleLyrics();
    if (!native) {
      if (lastNativeLyricsSig) {
        lastNativeLyricsSig = '';
        sendRuntimeMessage(MESSAGE_TYPES.SPOTIFY_NATIVE_LYRICS, {
          trackKey: lastTrackKey,
          lines: [],
          activeIndex: -1,
          cleared: true,
        });
      }
      return;
    }
    const sig = `${lastTrackKey}|${native.activeIndex}|${native.lines.length}`;
    if (sig === lastNativeLyricsSig) return;
    lastNativeLyricsSig = sig;
    sendRuntimeMessage(MESSAGE_TYPES.SPOTIFY_NATIVE_LYRICS, {
      trackKey: lastTrackKey,
      lines: native.lines,
      activeIndex: native.activeIndex,
    });
  }

  function ensureLyricsObserver() {
    const container = findVisibleLyricsContainer();
    if (container === observedLyricsContainer) return;

    if (lyricsObserver) {
      lyricsObserver.disconnect();
      lyricsObserver = null;
      observedLyricsContainer = null;
    }

    if (container) {
      observedLyricsContainer = container;
      const onLyricsMutation = debounce(() => pushNativeLyricsIfChanged(), 90);
      lyricsObserver = new MutationObserver(onLyricsMutation);
      lyricsObserver.observe(container, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'style', 'aria-current', 'data-active'],
      });
      pushNativeLyricsIfChanged();
    }
  }

  function buildSnapshot(now = Date.now()) {
    const bar = findNowPlayingBar(document);
    if (!bar) return null;

    ensureBarObserver(bar);
    ensureLyricsObserver();

    const meta = extractTrackMetadata(bar);
    const times = readPlaybackTimes(bar);
    const vol = readVolumeState(bar);
    const isPlaying = extractIsPlaying(bar);
    const liked = getLikedState(bar);
    const { queue, queueAvailable } = extractVisibleQueue();

    const trackKey = buildTrackKey(meta.title, meta.artist);
    if (trackKey !== lastTrackKey) {
      lastTrackKey = trackKey;
      lastNativeLyricsSig = '';
    }

    return {
      connected: true,
      title: meta.title,
      artist: meta.artist,
      album: meta.album,
      artwork: meta.artwork,
      duration: times.duration,
      position: times.position,
      playbackRate: 1,
      isPlaying,
      volume: vol.volume,
      isMuted: vol.isMuted,
      canControlVolume: vol.canControlVolume,
      canSeek: times.canSeek,
      liked,
      queue,
      queueAvailable,
      updatedAt: now,
    };
  }

  async function readAndSendState(force = false) {
    if (!chrome.runtime?.id) {
      cleanup();
      return null;
    }

    const now = Date.now();
    if (!force && now - lastSnapshotSentAt < 180) return null;

    const snapshot = buildSnapshot(now);
    if (!snapshot) return null;

    lastSnapshotSentAt = now;
    await sendRuntimeMessage(MESSAGE_TYPES.SPOTIFY_TAB_STATE, snapshot);
    pushNativeLyricsIfChanged();
    return snapshot;
  }

  const debouncedReadAndSend = debounce(() => readAndSendState(false), 120);

  function ensureBarObserver(bar) {
    if (!bar || bar === observedBar) return;
    if (barObserver) {
      barObserver.disconnect();
      barObserver = null;
    }
    observedBar = bar;
    barObserver = new MutationObserver(() => {
      debouncedReadAndSend();
    });
    barObserver.observe(bar, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['aria-label', 'aria-checked', 'aria-pressed', 'value', 'src'],
    });
  }

  function handleRuntimeMessage(message, _sender, sendResponse) {
    if (!isValidMessage(message)) return false;

    if (message.type === MESSAGE_TYPES.PING_SPOTIFY) {
      const snapshot = buildSnapshot(Date.now());
      if (snapshot) {
        lastSnapshotSentAt = snapshot.updatedAt;
        sendRuntimeMessage(MESSAGE_TYPES.SPOTIFY_TAB_STATE, snapshot);
        pushNativeLyricsIfChanged();
      }
      sendResponse({ ok: true, state: snapshot });
      return false;
    }

    if (message.type === MESSAGE_TYPES.EXECUTE_SPOTIFY_COMMAND) {
      const { command, payload } = message.payload || {};
      const result = executeSpotifyAction(command, payload, document);
      // Push refreshed state shortly after command executes
      setTimeout(() => readAndSendState(true), 120);
      setTimeout(() => readAndSendState(true), 450);
      sendResponse(result);
      return false;
    }

    return false;
  }

  function cleanup() {
    if (barObserver) {
      barObserver.disconnect();
      barObserver = null;
    }
    if (lyricsObserver) {
      lyricsObserver.disconnect();
      lyricsObserver = null;
    }
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    debouncedReadAndSend.cancel();
    try {
      chrome.runtime.onMessage.removeListener(handleRuntimeMessage);
    } catch {
      // Ignore if context invalidated
    }
  }

  chrome.runtime.onMessage.addListener(handleRuntimeMessage);

  // Initial read + low-frequency fallback poll (every 2s) for progress reconciliation
  // and detecting Spotify route/layout changes without observing the entire document.
  readAndSendState(true);
  pollTimer = setInterval(() => {
    readAndSendState(false);
  }, 2000);

  let disconnectedSent = false;
  function handleUnload() {
    if (!disconnectedSent) {
      disconnectedSent = true;
      sendRuntimeMessage(MESSAGE_TYPES.SPOTIFY_TAB_DISCONNECTED, {});
    }
    cleanup();
  }

  window.addEventListener('pagehide', handleUnload);
  window.addEventListener('beforeunload', handleUnload);
})();
