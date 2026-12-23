/**
 * SpotifyFloatUI — Unified Floating Player with:
 *  - Normal mode (lyrics OFF): Full-size song banner, timeline, transport controls,
 *    and tap-to-open volume control.
 *  - Lyrics mode (lyrics ON): Lyrics occupy most of the window; compact song banner
 *    on bottom-left beside the song timeline, and playback controls below it.
 *  - True collapse-to-orb minimize & restore.
 */
import {
  DEFAULT_GEOMETRY,
  DEFAULT_SETTINGS,
  DEFAULT_SHORTCUTS,
  EDGE_SNAP_MARGIN,
  LYRICS_STATUS,
  MESSAGE_TYPES,
} from '../shared/constants.js';
import { sendRuntimeMessage } from '../shared/messaging.js';
import { getGeometry } from '../shared/storage.js';
import {
  clamp,
  computeSnappedPosition,
  debounce,
  eventToShortcut,
  formatTime,
  hexToRgb,
  isEditableElement,
  isSafeImageUrl,
} from '../shared/utils.js';
import { findActiveLyricIndex } from '../lyrics/lrc-parser.js';

const ICONS = {
  play: '<svg viewBox="0 0 24 24"><path d="M8 5.14v14l11-7-11-7z"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>',
  prev: '<svg viewBox="0 0 24 24"><path d="M6 6h2v12H6zm3.5 6l8.5 6V6z"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path d="M16 6h2v12h-2zM6 18l8.5-6L6 6z"/></svg>',
  heartOutline: '<svg viewBox="0 0 24 24"><path d="M16.5 3c-1.74 0-3.41.81-4.5 2.09C10.91 3.81 9.24 3 7.5 3 4.42 3 2 5.42 2 8.5c0 3.78 3.4 6.86 8.55 11.54L12 21.35l1.45-1.32C18.6 15.36 22 12.28 22 8.5 22 5.42 19.58 3 16.5 3zm-4.4 15.55-.1.1-.1-.1C7.14 14.24 4 11.39 4 8.5 4 6.5 5.5 5 7.5 5c1.54 0 3.04.99 3.57 2.36h1.87C13.46 5.99 14.96 5 16.5 5c2 0 3.5 1.5 3.5 3.5 0 2.89-3.14 5.74-7.9 10.05z"/></svg>',
  heartFilled: '<svg viewBox="0 0 24 24"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>',
  volume: '<svg viewBox="0 0 24 24"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02z"/></svg>',
  lyrics: '<svg viewBox="0 0 24 24"><path d="M4 6h16v2H4zm0 5h12v2H4zm0 5h8v2H4zm13-1v4.28A2 2 0 1 1 15 21a2 2 0 0 1 2-2V13h4v2h-4z"/></svg>',
  minimize: '<svg viewBox="0 0 24 24"><path d="M5 11h14v2H5z"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M18.3 5.71 12 12l6.3 6.29-1.41 1.42L10.59 13.4 4.29 19.71 2.88 18.3 9.17 12 2.88 5.71 4.29 4.29l6.3 6.3 6.29-6.3z"/></svg>',
  settings: '<svg viewBox="0 0 24 24"><path d="M19.14 12.94c.04-.31.06-.63.06-.94s-.02-.63-.06-.94l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.6-.22l-2.39.96a7.05 7.05 0 0 0-1.63-.94l-.36-2.54a.49.49 0 0 0-.49-.42h-3.84a.49.49 0 0 0-.49.42l-.36 2.54c-.58.23-1.13.55-1.63.94l-2.39-.96a.5.5 0 0 0-.6.22L2.71 8.84a.5.5 0 0 0 .12.64l2.03 1.58c-.04.31-.06.63-.06.94s.02.63.06.94l-2.03 1.58a.5.5 0 0 0-.12.64l1.92 3.32c.13.22.39.31.6.22l2.39-.96c.5.39 1.05.71 1.63.94l.36 2.54c.05.24.25.42.49.42h3.84c.24 0 .44-.18.49-.42l.36-2.54c.58-.23 1.13-.55 1.63-.94l2.39.96c.22.09.47 0 .6-.22l1.92-3.32a.5.5 0 0 0-.12-.64l-2.03-1.58zM12 15.5A3.5 3.5 0 1 1 12 8.5a3.5 3.5 0 0 1 0 7z"/></svg>',
  timer: '<svg viewBox="0 0 24 24"><path d="M9 2h6v2H9zm3 4a8 8 0 1 0 8 8 8 8 0 0 0-8-8zm1 9h-2V9h2z"/></svg>',
  queue: '<svg viewBox="0 0 24 24"><path d="M3 6h14v2H3zm0 5h14v2H3zm0 5h10v2H3zm16-2v4l3-2-3-2z"/></svg>',
  history: '<svg viewBox="0 0 24 24"><path d="M13 3a9 9 0 1 0 9 9h-2a7 7 0 1 1-7-7v3l4-4-4-4v3zm-1 5v5l4.28 2.54.72-1.21-3.5-2.08V8H12z"/></svg>',
  musicNote: '<svg viewBox="0 0 24 24"><path d="M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6z"/></svg>',
};

export class SpotifyFloatUI {
  constructor({
    mountEl,
    targetWindow = window,
    mode = 'overlay',
    onClose = null,
    onMinimizeChange = null,
  }) {
    this.mountEl = mountEl;
    this.win = targetWindow;
    this.doc = targetWindow.document;
    this.mode = mode; // 'pip' | 'overlay'
    this.onClose = onClose;
    this.onMinimizeChange = onMinimizeChange;

    this.state = null;
    this.settings = { ...DEFAULT_SETTINGS, shortcuts: { ...DEFAULT_SHORTCUTS } };
    this.geometry = JSON.parse(JSON.stringify(DEFAULT_GEOMETRY));

    this.lyricsOpen = false;
    this.volumeOpen = false;
    this.activeDrawer = null;
    this.isSeeking = false;
    this.isAdjustingVolume = false;
    this.lastRenderedTrackKey = '';
    this.lastRenderedArt = '';
    this.lastActiveLyricIdx = -1;
    this.rafId = null;
    this.autoHideTimer = null;
    this.sleepCountdownTimer = null;
    this.isPointerInside = false;
    this.destroyed = false;

    this._boundListeners = [];
    this._buildDom();
    this._bindEvents();
  }

  async init() {
    const [stateRes, settingsRes, uiStateRes] = await Promise.all([
      sendRuntimeMessage(MESSAGE_TYPES.GET_PLAYER_STATE),
      sendRuntimeMessage(MESSAGE_TYPES.GET_SETTINGS),
      sendRuntimeMessage(MESSAGE_TYPES.GET_OVERLAY_UI_STATE),
    ]);

    if (this.destroyed) return;

    if (settingsRes?.ok && settingsRes.settings) {
      this.settings = {
        ...DEFAULT_SETTINGS,
        ...settingsRes.settings,
        shortcuts: { ...DEFAULT_SHORTCUTS, ...(settingsRes.settings.shortcuts || {}) },
      };
    }
    this.geometry = uiStateRes?.ok && uiStateRes.uiState ? uiStateRes.uiState : await getGeometry();

    this.applySettings();
    this._applyGeometry();

    const shouldRestoreMin = this.settings.restoreLastState !== false && this.geometry.isMinimized;
    this._setMinimizedVisual(shouldRestoreMin, false);

    if (stateRes?.ok && stateRes.state) {
      this.applyFullState(stateRes.state);
    }

    if (this.settings.restoreLastState !== false) {
      if (this.geometry.lyricsOpen) {
        await this._setLyricsVisual(true, false);
      }
      if (this.geometry.volumeOpen) {
        this._setVolumeOpen(true, false);
      }
    }

    // Reveal seamlessly after exact state & geometry are hydrated (no flicker/flash)
    this.root.style.visibility = 'visible';

    this._startRafLoop();
    this._startSleepCountdownLoop();
    this._resetAutoHideTimer();
  }

  _buildDom() {
    this.root = this.doc.createElement('div');
    this.root.className = 'sf-root';
    this.root.setAttribute('data-mode', this.mode);
    this.root.style.visibility = 'hidden';
    this.root.innerHTML = `
      <div class="sf-stage">
        <section class="sf-player" role="region" aria-label="Spotify Float Player">
          <header class="sf-header" data-drag-handle="player">
            <div class="sf-brand">
              <span class="sf-status-dot" data-el="statusDot"></span>
              <span class="sf-brand-name" data-el="statusText">Spotify Float</span>
            </div>
            <div class="sf-header-actions">
              <button class="sf-icon-btn sf-compact-exit-lyrics" data-action="closeLyrics" title="Exit lyrics" aria-label="Exit lyrics">${ICONS.lyrics}</button>
              <button class="sf-icon-btn" data-action="settings" title="Settings" aria-label="Settings">${ICONS.settings}</button>
              <button class="sf-icon-btn" data-action="minimize" title="Minimize to circle" aria-label="Minimize">${ICONS.minimize}</button>
              <button class="sf-icon-btn" data-action="close" title="Close" aria-label="Close">${ICONS.close}</button>
            </div>
          </header>

          <div class="sf-disconnected-card" data-el="disconnectedCard">
            <div class="sf-disconnected-title">Spotify Web Player not detected</div>
            <div class="sf-disconnected-sub">Open open.spotify.com and play a track to control it from Spotify Float.</div>
            <button class="sf-primary-btn" data-action="openSpotify">Open Spotify Web</button>
          </div>

          <div class="sf-body" data-el="playerBody">
            <!-- Lyrics Section: hidden by default; occupies most of window when toggled ON -->
            <section class="sf-lyrics-inline" data-el="lyricsInline" aria-label="Synchronized Lyrics">
              <div class="sf-lyrics-bar">
                <div class="sf-lyrics-badge">
                  <span>Lyrics</span>
                  <span class="sf-lyrics-source-tag" data-el="lyricsSourceTag">Off</span>
                </div>
                <div class="sf-lyrics-controls">
                  <button class="sf-icon-btn" data-action="lyricsFontDec" title="Smaller text" aria-label="Smaller text">A-</button>
                  <button class="sf-icon-btn" data-action="lyricsFontInc" title="Larger text" aria-label="Larger text">A+</button>
                  <button class="sf-icon-btn" data-action="closeLyrics" title="Hide lyrics" aria-label="Hide lyrics">${ICONS.close}</button>
                </div>
              </div>
              <div class="sf-lyrics-viewport" data-el="lyricsViewport">
                <div class="sf-lyrics-list" data-el="lyricsList"></div>
              </div>
            </section>

            <!-- Deck:
                 Normal mode: Full-size banner -> Title/Artist -> Timeline -> Controls
                 Lyrics mode: Bottom-left compact banner beside Title/Artist + Timeline -> Controls below -->
            <div class="sf-deck">
              <div class="sf-banner-timeline">
                <div class="sf-art-wrap">
                  <div class="sf-art-placeholder" data-el="artPlaceholder">${ICONS.musicNote}</div>
                  <img class="sf-art-img" data-el="artImg" alt="Album artwork" style="display:none" />
                </div>

                <div class="sf-info-timeline">
                  <div class="sf-meta">
                    <div class="sf-title" data-el="title">Not Playing</div>
                    <div class="sf-artist" data-el="artist">Open Spotify to start</div>
                    <div class="sf-album" data-el="album"></div>
                  </div>

                  <div class="sf-progress-section">
                    <input class="sf-range" type="range" min="0" max="100" step="0.5" value="0" data-el="seekBar" aria-label="Playback progress" />
                    <div class="sf-time-row">
                      <span data-el="timeCurrent">0:00</span>
                      <span data-el="timeDuration">0:00</span>
                    </div>
                  </div>
                </div>
              </div>

              <!-- Tap-to-open Volume Slider (hidden until Volume button is tapped) -->
              <div class="sf-volume-popover" data-el="volumePopover">
                <span class="sf-icon-btn" style="pointer-events:none;width:20px;height:20px">${ICONS.volume}</span>
                <input class="sf-range sf-volume-slider" type="range" min="0" max="1" step="0.02" value="1" data-el="volumeBar" aria-label="Volume" />
                <span class="sf-volume-pct" data-el="volumePct">100%</span>
              </div>

              <!-- Transport Controls Row -->
              <div class="sf-controls-row">
                <div class="sf-controls-left">
                  <button class="sf-icon-btn" data-action="like" data-el="likeBtn" title="Save to Liked Songs" aria-label="Like track">${ICONS.heartOutline}</button>
                  <button class="sf-icon-btn" data-action="toggleVolume" data-el="volumeBtn" title="Volume" aria-label="Toggle volume control">${ICONS.volume}</button>
                </div>

                <div class="sf-transport">
                  <button class="sf-icon-btn" data-action="prev" title="Previous track" aria-label="Previous track">${ICONS.prev}</button>
                  <button class="sf-play-btn" data-action="playPause" data-el="playPauseBtn" title="Play / Pause" aria-label="Play or pause">${ICONS.play}</button>
                  <button class="sf-icon-btn" data-action="next" title="Next track" aria-label="Next track">${ICONS.next}</button>
                </div>

                <div class="sf-controls-right">
                  <button class="sf-icon-btn" data-action="toggleLyrics" data-el="lyricsBtn" title="Toggle Lyrics" aria-label="Toggle lyrics">${ICONS.lyrics}</button>
                </div>
              </div>

              <!-- Utility Row (Normal mode) -->
              <div class="sf-extras">
                <div class="sf-utility-bar">
                  <button class="sf-pill-btn" data-action="drawerSleep" data-el="sleepPill">${ICONS.timer}<span data-el="sleepLabel">Sleep</span></button>
                  <button class="sf-pill-btn" data-action="drawerQueue" data-el="queuePill">${ICONS.queue}<span>Queue</span></button>
                  <button class="sf-pill-btn" data-action="drawerRecent" data-el="recentPill">${ICONS.history}<span>Recent</span></button>
                </div>

                <div class="sf-drawer" data-el="drawer"></div>
              </div>
            </div>
          </div>

          <div class="sf-toast" data-el="toast"></div>
          <div class="sf-resize-handle" data-resize-handle="player" title="Resize"></div>
        </section>

        <button class="sf-mini-orb sf-hidden" data-el="miniOrb" title="Tap to restore Spotify Float" aria-label="Restore floating player">
          <img class="sf-mini-art" data-el="miniArt" alt="Album art" draggable="false" />
          <span class="sf-mini-indicator" aria-hidden="true"></span>
        </button>
      </div>
    `;

    this.mountEl.appendChild(this.root);

    this.el = {};
    this.root.querySelectorAll('[data-el]').forEach((node) => {
      this.el[node.getAttribute('data-el')] = node;
    });
    this.el.player = this.root.querySelector('.sf-player');

    const fallbackIcon =
      typeof chrome !== 'undefined' && chrome.runtime?.getURL
        ? chrome.runtime.getURL('assets/icon128.png')
        : '';
    if (fallbackIcon) {
      this.el.miniArt.src = fallbackIcon;
      this.el.miniArt.addEventListener(
        'error',
        () => {
          if (this.el.miniArt.src !== fallbackIcon) {
            this.el.miniArt.src = fallbackIcon;
          }
        },
        { once: true }
      );
    }
  }

  _on(target, event, handler, opts) {
    target.addEventListener(event, handler, opts);
    this._boundListeners.push({ target, event, handler, opts });
  }

  _bindEvents() {
    this._on(this.root, 'click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) {
        // Clickable synced lyric line -> seek to timestamp
        const lyricLine = e.target.closest('.sf-lyric-line[data-time]');
        if (lyricLine && this.state?.canSeek) {
          const targetTime = Number(lyricLine.dataset.time);
          if (Number.isFinite(targetTime) && targetTime >= 0) {
            if (this.state) {
              this.state.position = targetTime;
              this.state.updatedAt = Date.now();
            }
            sendRuntimeMessage(MESSAGE_TYPES.SEEK, { position: targetTime });
            return;
          }
        }
        // Close volume popover if user clicks outside volume popover & volume button
        if (
          this.volumeOpen &&
          !e.target.closest('[data-el="volumePopover"]') &&
          !e.target.closest('[data-action="toggleVolume"]')
        ) {
          this._setVolumeOpen(false);
        }
        return;
      }
      const action = btn.getAttribute('data-action');
      this._handleAction(action, btn);
    });

    // Seek bar
    const endSeeking = () => {
      this.isSeeking = false;
    };
    this._on(this.el.seekBar, 'pointerdown', () => {
      this.isSeeking = true;
    });
    this._on(this.el.seekBar, 'pointerup', endSeeking);
    this._on(this.el.seekBar, 'pointercancel', endSeeking);
    this._on(this.el.seekBar, 'blur', endSeeking);
    this._on(this.el.seekBar, 'input', () => {
      this.isSeeking = true;
      this.el.timeCurrent.textContent = formatTime(Number(this.el.seekBar.value));
    });
    this._on(this.el.seekBar, 'change', async () => {
      const targetPos = Number(this.el.seekBar.value);
      this.isSeeking = false;
      if (this.state) {
        this.state.position = targetPos;
        this.state.updatedAt = Date.now();
      }
      const res = await sendRuntimeMessage(MESSAGE_TYPES.SEEK, { position: targetPos });
      if (!res?.ok) this.showToast(res?.error || 'Seek unavailable');
    });

    // Volume bar (inside tap-to-open popover)
    const sendVolumeDebounced = debounce((vol) => {
      sendRuntimeMessage(MESSAGE_TYPES.SET_VOLUME, { volume: vol });
    }, 60);
    this._sendVolumeDebounced = sendVolumeDebounced;
    const endVolumeAdjust = () => {
      this.isAdjustingVolume = false;
    };
    this._on(this.el.volumeBar, 'pointerdown', () => {
      this.isAdjustingVolume = true;
    });
    this._on(this.el.volumeBar, 'pointerup', endVolumeAdjust);
    this._on(this.el.volumeBar, 'pointercancel', endVolumeAdjust);
    this._on(this.el.volumeBar, 'blur', endVolumeAdjust);
    this._on(this.el.volumeBar, 'input', () => {
      this.isAdjustingVolume = true;
      const vol = clamp(Number(this.el.volumeBar.value), 0, 1);
      this.el.volumePct.textContent = `${Math.round(vol * 100)}%`;
      sendVolumeDebounced(vol);
    });
    this._on(this.el.volumeBar, 'change', () => {
      this.isAdjustingVolume = false;
      sendVolumeDebounced.cancel();
      const vol = clamp(Number(this.el.volumeBar.value), 0, 1);
      this.el.volumePct.textContent = `${Math.round(vol * 100)}%`;
      sendRuntimeMessage(MESSAGE_TYPES.SET_VOLUME, { volume: vol });
    });

    // Dragging & Resizing
    if (this.mode === 'overlay') {
      this._setupDrag(
        this.el.player.querySelector('[data-drag-handle="player"]'),
        this.el.player,
        'expanded'
      );
      this._setupDrag(this.el.miniOrb, this.el.miniOrb, 'minimized', () => {
        this.setMinimized(false);
      });
      this._setupResize(
        this.el.player.querySelector('[data-resize-handle="player"]'),
        this.el.player,
        'expanded',
        210,
        100,
        540,
        680
      );
    } else {
      this._on(this.el.miniOrb, 'click', () => {
        this.setMinimized(false);
      });
    }

    // Auto-hide interaction tracking
    const markActive = () => {
      this.isPointerInside = true;
      this._clearAutoHideTimer();
    };
    const markLeave = () => {
      this.isPointerInside = false;
      this._resetAutoHideTimer();
    };
    this._on(this.el.player, 'pointerenter', markActive);
    this._on(this.el.player, 'pointerleave', markLeave);

    // Optional hover-to-reveal on minimized orb
    this._on(this.el.miniOrb, 'pointerenter', () => {
      if (this.settings.revealOnHover && this.geometry.isMinimized) {
        this.setMinimized(false);
      }
    });

    this._on(this.win, 'keydown', (e) => this._handleKeydown(e));

    this._on(this.win, 'resize', () => {
      if (this.mode === 'overlay') this._applyGeometry();
    });

    this._on(this.doc, 'visibilitychange', () => {
      if (this.destroyed) return;
      if (this.doc.visibilityState === 'visible') {
        this.syncFromGlobal();
        this._startRafLoop();
      } else {
        this._stopRafLoop();
      }
    });

    this._runtimeMessageHandler = (msg) => {
      if (this.destroyed || !msg || !msg.type) return;
      if (msg.type === MESSAGE_TYPES.PLAYER_STATE_UPDATED) {
        this.applyLightState(msg.payload);
      } else if (msg.type === MESSAGE_TYPES.PROGRESS_UPDATED) {
        this.applyProgressTick(msg.payload);
      } else if (msg.type === MESSAGE_TYPES.LYRICS_UPDATED) {
        this.applyLyricsState(msg.payload);
      } else if (msg.type === MESSAGE_TYPES.SETTINGS_UPDATED) {
        this.settings = {
          ...DEFAULT_SETTINGS,
          ...msg.payload,
          shortcuts: { ...DEFAULT_SHORTCUTS, ...(msg.payload?.shortcuts || {}) },
        };
        this.applySettings();
      } else if (msg.type === MESSAGE_TYPES.SLEEP_TIMER_UPDATED) {
        if (this.state) this.state.sleepTimerEnd = msg.payload?.sleepTimerEnd ?? null;
        this._updateSleepBadge();
      } else if (msg.type === MESSAGE_TYPES.OVERLAY_UI_STATE_UPDATED && msg.payload) {
        this._applyRemoteUiState(msg.payload);
      }
    };
    if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
      chrome.runtime.onMessage.addListener(this._runtimeMessageHandler);
    }

    if (typeof this.win.ResizeObserver === 'function' && this.el.lyricsViewport) {
      this._lyricsResizeObserver = new this.win.ResizeObserver(() => {
        if (!this.destroyed && this.lyricsOpen && this.el.lyricsViewport.clientHeight > 0) {
          this._pendingLyricCenter = false;
          this._centerActiveLyric(true);
        }
      });
      this._lyricsResizeObserver.observe(this.el.lyricsViewport);
    }
  }

  _setVolumeOpen(open, persist = true) {
    this.volumeOpen = Boolean(open);
    this.geometry.volumeOpen = this.volumeOpen;
    this.el.volumePopover.classList.toggle('sf-open', this.volumeOpen);
    this.el.volumeBtn.classList.toggle('sf-active', this.volumeOpen);
    if (persist) {
      this._pushGlobalUiState({ volumeOpen: this.volumeOpen });
    }
  }

  _pushGlobalUiState(patch) {
    sendRuntimeMessage(MESSAGE_TYPES.UPDATE_OVERLAY_UI_STATE, patch);
  }

  _applyRemoteUiState(nextUi) {
    if (!nextUi || this.destroyed) return;
    const isHiddenTab = this.doc.visibilityState !== 'visible';
    if (isHiddenTab) {
      this.el.player.style.transition = 'none';
      this.el.miniOrb.style.transition = 'none';
    }
    this.geometry = {
      expanded: { ...this.geometry.expanded, ...(nextUi.expanded || {}) },
      minimized: { ...this.geometry.minimized, ...(nextUi.minimized || {}) },
      isMinimized: Boolean(nextUi.isMinimized),
      lyricsOpen: Boolean(nextUi.lyricsOpen),
      volumeOpen: Boolean(nextUi.volumeOpen),
      lyrics: { ...this.geometry.lyrics, ...(nextUi.lyrics || {}) },
    };
    this._applyGeometry();
    if (this.el.player.classList.contains('sf-hidden') !== this.geometry.isMinimized) {
      this._setMinimizedVisual(this.geometry.isMinimized, false);
    }
    if (this.lyricsOpen !== this.geometry.lyricsOpen) {
      this._setLyricsVisual(this.geometry.lyricsOpen, false);
    }
    if (this.volumeOpen !== this.geometry.volumeOpen) {
      this._setVolumeOpen(this.geometry.volumeOpen, false);
    }
    if (isHiddenTab) {
      this.win.requestAnimationFrame(() => {
        if (!this.destroyed) {
          this.el.player.style.transition = '';
          this.el.miniOrb.style.transition = '';
        }
      });
    }
  }

  async syncFromGlobal() {
    if (this.destroyed) return;
    const [uiRes, stateRes] = await Promise.all([
      sendRuntimeMessage(MESSAGE_TYPES.GET_OVERLAY_UI_STATE),
      sendRuntimeMessage(MESSAGE_TYPES.GET_PLAYER_STATE),
    ]);
    if (this.destroyed) return;
    this.el.player.style.transition = 'none';
    this.el.miniOrb.style.transition = 'none';
    if (uiRes?.ok && uiRes.uiState) {
      this._applyRemoteUiState(uiRes.uiState);
    }
    if (stateRes?.ok && stateRes.state) {
      this.applyFullState(stateRes.state);
    }
    this.win.requestAnimationFrame(() => {
      if (!this.destroyed) {
        this.el.player.style.transition = '';
        this.el.miniOrb.style.transition = '';
      }
    });
  }

  async _handleAction(action) {
    this._resetAutoHideTimer();
    switch (action) {
      case 'playPause': {
        const res = await sendRuntimeMessage(MESSAGE_TYPES.PLAY_PAUSE);
        if (!res?.ok) this.showToast(res?.error || 'Control unavailable');
        break;
      }
      case 'next': {
        const res = await sendRuntimeMessage(MESSAGE_TYPES.NEXT_TRACK);
        if (!res?.ok) this.showToast(res?.error || 'Next track unavailable');
        break;
      }
      case 'prev': {
        const res = await sendRuntimeMessage(MESSAGE_TYPES.PREVIOUS_TRACK);
        if (!res?.ok) this.showToast(res?.error || 'Previous track unavailable');
        break;
      }
      case 'like': {
        const res = await sendRuntimeMessage(MESSAGE_TYPES.TOGGLE_LIKE);
        if (!res?.ok) this.showToast(res?.error || 'Like control unavailable');
        break;
      }
      case 'toggleVolume':
        this._setVolumeOpen(!this.volumeOpen);
        break;
      case 'minimize':
        this._setVolumeOpen(false);
        this.setMinimized(true);
        break;
      case 'close':
        if (this.onClose) this.onClose();
        else sendRuntimeMessage(MESSAGE_TYPES.CLOSE_FLOATING_PLAYER);
        break;
      case 'settings':
        sendRuntimeMessage(MESSAGE_TYPES.OPEN_OPTIONS);
        break;
      case 'openSpotify':
        sendRuntimeMessage(MESSAGE_TYPES.OPEN_SPOTIFY_TAB);
        break;
      case 'toggleLyrics':
        this.setLyricsOpen(!this.lyricsOpen);
        break;
      case 'closeLyrics':
        this.setLyricsOpen(false);
        break;
      case 'lyricsFontInc': {
        const nextSize = clamp((this.settings.lyricsFontSize || 14) + 1, 11, 24);
        this.settings.lyricsFontSize = nextSize;
        this.root.style.setProperty('--sf-lyrics-size', `${nextSize}px`);
        sendRuntimeMessage(MESSAGE_TYPES.UPDATE_SETTINGS, { lyricsFontSize: nextSize });
        break;
      }
      case 'lyricsFontDec': {
        const nextSize = clamp((this.settings.lyricsFontSize || 14) - 1, 11, 24);
        this.settings.lyricsFontSize = nextSize;
        this.root.style.setProperty('--sf-lyrics-size', `${nextSize}px`);
        sendRuntimeMessage(MESSAGE_TYPES.UPDATE_SETTINGS, { lyricsFontSize: nextSize });
        break;
      }
      case 'drawerSleep':
        this._toggleDrawer('sleep');
        break;
      case 'drawerQueue':
        this._toggleDrawer('queue');
        break;
      case 'drawerRecent':
        this._toggleDrawer('recent');
        break;
      case 'retryLyrics':
        sendRuntimeMessage(MESSAGE_TYPES.RETRY_LYRICS);
        break;
    }
  }

  _handleKeydown(e) {
    const actualTarget = e.composedPath?.()[0] || e.target;
    if (isEditableElement(actualTarget)) return;
    const pressed = eventToShortcut(e);
    if (!pressed) return;
    const sc = this.settings.shortcuts || {};

    // In Browser Overlay mode, unmodified keys (e.g. Space, Escape) only fire when focus is inside the overlay
    // so we never hijack page scrolling or media playback on host webpages.
    const hasModifier = e.ctrlKey || e.altKey || e.metaKey;
    const isOverlayFocused =
      this.mode === 'pip' ||
      Boolean(e.composedPath?.().includes(this.root)) ||
      this.root.contains(actualTarget);
    if (!hasModifier && !isOverlayFocused) return;

    if (pressed === sc.playPause) {
      e.preventDefault();
      this._handleAction('playPause');
    } else if (pressed === sc.nextTrack) {
      e.preventDefault();
      this._handleAction('next');
    } else if (pressed === sc.previousTrack) {
      e.preventDefault();
      this._handleAction('prev');
    } else if (pressed === sc.toggleLyrics) {
      e.preventDefault();
      this._handleAction('toggleLyrics');
    } else if (pressed === sc.toggleMinimize) {
      e.preventDefault();
      this.setMinimized(!this.geometry.isMinimized);
    } else if (pressed === sc.closePanel) {
      if (this.volumeOpen) {
        e.preventDefault();
        this._setVolumeOpen(false);
      } else if (this.lyricsOpen) {
        e.preventDefault();
        this.setLyricsOpen(false);
      } else if (this.activeDrawer) {
        e.preventDefault();
        this._toggleDrawer(null);
      }
    }
  }

  applySettings() {
    const s = this.settings;
    this.root.setAttribute('data-theme', s.theme || 'spotify-glass');

    const reduced =
      !s.animationsEnabled || s.reducedMotion === 'always'
        ? 'true'
        : s.reducedMotion === 'never'
        ? 'false'
        : 'system';
    this.root.setAttribute('data-reduced-motion', reduced);

    const accent = s.theme === 'custom' ? s.accentColor || '#1db954' : '#1db954';
    const rgb = hexToRgb(accent);
    this.root.style.setProperty('--sf-accent', accent);
    this.root.style.setProperty('--sf-accent-rgb', `${rgb.r}, ${rgb.g}, ${rgb.b}`);
    this.root.style.setProperty('--sf-opacity', String(clamp(Number(s.opacity) || 0.94, 0.55, 1)));
    this.root.style.setProperty('--sf-radius', `${clamp(Number(s.borderRadius) || 18, 8, 32)}px`);
    this.root.style.setProperty('--sf-min-size', `${clamp(Number(s.minimizedSize) || 72, 64, 80)}px`);
    this.root.style.setProperty('--sf-lyrics-size', `${clamp(Number(s.lyricsFontSize) || 14, 11, 24)}px`);
    this.root.style.setProperty('--sf-lyrics-lh', String(clamp(Number(s.lyricsLineSpacing) || 1.48, 1.2, 2.2)));
    this.root.style.setProperty('--sf-lyrics-align', s.lyricsTextAlign === 'left' ? 'left' : 'center');

    this.el.lyricsInline.setAttribute('data-highlight', s.lyricsHighlightIntensity || 'high');
    this.el.lyricsList.setAttribute('data-align', s.lyricsTextAlign === 'left' ? 'left' : 'center');

    if (!s.dynamicArtBackground) {
      this._resetArtworkColor();
    } else if (this.state?.artwork && isSafeImageUrl(this.state.artwork)) {
      this._extractArtworkColor(this.state.artwork);
    }

    this._resetAutoHideTimer();
  }

  _resetArtworkColor() {
    this.root.style.setProperty('--sf-art-r', '29');
    this.root.style.setProperty('--sf-art-g', '185');
    this.root.style.setProperty('--sf-art-b', '84');
  }

  _applyGeometry() {
    if (this.mode === 'pip') return;

    const vw = this.win.innerWidth || 800;
    const vh = this.win.innerHeight || 600;

    const exp = this.geometry.expanded;
    const w = clamp(exp.width || this.settings.defaultWidth || 300, 210, Math.min(540, vw - 16));
    const h = clamp(exp.height || this.settings.defaultHeight || 320, 100, Math.min(680, vh - 16));
    const ex = clamp(exp.x ?? 24, EDGE_SNAP_MARGIN, Math.max(EDGE_SNAP_MARGIN, vw - w - EDGE_SNAP_MARGIN));
    const ey = clamp(exp.y ?? 24, EDGE_SNAP_MARGIN, Math.max(EDGE_SNAP_MARGIN, vh - h - EDGE_SNAP_MARGIN));

    this.el.player.style.width = `${w}px`;
    this.el.player.style.height = `${h}px`;
    this.el.player.style.left = `${ex}px`;
    this.el.player.style.top = `${ey}px`;

    const minSize = clamp(this.settings.minimizedSize || 72, 64, 80);
    const mx = clamp(
      this.geometry.minimized.x ?? ex,
      EDGE_SNAP_MARGIN,
      Math.max(EDGE_SNAP_MARGIN, vw - minSize - EDGE_SNAP_MARGIN)
    );
    const my = clamp(
      this.geometry.minimized.y ?? ey,
      EDGE_SNAP_MARGIN,
      Math.max(EDGE_SNAP_MARGIN, vh - minSize - EDGE_SNAP_MARGIN)
    );
    this.el.miniOrb.style.left = `${mx}px`;
    this.el.miniOrb.style.top = `${my}px`;
  }

  setMinimized(minimized) {
    this._setMinimizedVisual(minimized, true);
  }

  _setMinimizedVisual(minimized, persist) {
    const nextMin = Boolean(minimized);
    this.geometry.isMinimized = nextMin;

    if (nextMin) {
      this.el.player.classList.add('sf-hidden');
      this.el.miniOrb.classList.remove('sf-hidden');
    } else {
      this.el.miniOrb.classList.add('sf-hidden');
      this.el.player.classList.remove('sf-hidden');
      this._applyGeometry();
    }

    if (typeof this.onMinimizeChange === 'function') {
      this.onMinimizeChange(nextMin);
    }

    if (persist) {
      this._pushGlobalUiState({ isMinimized: nextMin });
    }
  }

  async setLyricsOpen(open) {
    await this._setLyricsVisual(open, true);
  }

  async _setLyricsVisual(open, persist) {
    this.lyricsOpen = Boolean(open);
    this.geometry.lyricsOpen = this.lyricsOpen;
    this.el.lyricsBtn.classList.toggle('sf-active', this.lyricsOpen);
    this.el.playerBody.classList.toggle('sf-lyrics-mode', this.lyricsOpen);

    if (persist) {
      this._pushGlobalUiState({ lyricsOpen: this.lyricsOpen });
    }

    if (this.lyricsOpen) {
      if (this.mode === 'overlay') {
        const curH = parseFloat(this.el.player.style.height) || this.geometry.expanded.height || 320;
        if (curH < 280) {
          this.el.player.style.height = '320px';
        }
      }
      const res = await sendRuntimeMessage(MESSAGE_TYPES.GET_LYRICS);
      if (res?.ok && res.lyrics) {
        this.applyLyricsState(res.lyrics);
      }
    } else if (this.mode === 'overlay') {
      this._applyGeometry();
    }
  }

  applyFullState(state) {
    this.state = { ...state };
    this._renderMetadata();
    this._renderLyricsDom();
    this._updateSleepBadge();
  }

  applyLightState(lightState) {
    const prevLyrics = this.state?.lyrics || [];
    const prevTrackKey = this.state?.trackKey || '';
    const trackChanged = lightState.trackKey !== prevTrackKey;

    this.state = {
      ...(this.state || {}),
      ...lightState,
      lyrics: trackChanged ? [] : prevLyrics,
    };

    this._renderMetadata();
    this._updateSleepBadge();

    if (trackChanged) {
      this.lastActiveLyricIdx = -1;
      if (this.lyricsOpen) {
        this._renderLyricsDom();
        sendRuntimeMessage(MESSAGE_TYPES.GET_LYRICS).then((res) => {
          if (res?.ok && res.lyrics) this.applyLyricsState(res.lyrics);
        });
      }
    } else if (
      this.lyricsOpen &&
      lightState.connected &&
      lightState.lyricsStatus === LYRICS_STATUS.IDLE &&
      (!this.state.lyrics || this.state.lyrics.length === 0)
    ) {
      sendRuntimeMessage(MESSAGE_TYPES.GET_LYRICS).then((res) => {
        if (res?.ok && res.lyrics) this.applyLyricsState(res.lyrics);
      });
    }
  }

  applyProgressTick(tick) {
    if (!this.state) return;
    if (typeof tick.seq === 'number' && tick.seq < (this.state.seq || 0)) return;
    this.state.position = tick.position;
    this.state.duration = tick.duration;
    this.state.isPlaying = tick.isPlaying;
    this.state.playbackRate = tick.playbackRate || 1;
    this.state.updatedAt = tick.updatedAt || Date.now();
    this.state.seq = tick.seq ?? this.state.seq;
  }

  applyLyricsState(lyricsPayload) {
    if (!this.state) return;
    if (lyricsPayload.trackKey && lyricsPayload.trackKey !== this.state.trackKey) {
      return;
    }
    const prevLines = this.state.lyrics || [];
    const nextLines = Array.isArray(lyricsPayload.lyrics) ? lyricsPayload.lyrics : [];
    const sameSpotifyLines =
      this.state.lyricsSource === 'spotify' &&
      lyricsPayload.lyricsSource === 'spotify' &&
      lyricsPayload.lyricsStatus === LYRICS_STATUS.SPOTIFY_NATIVE &&
      prevLines.length > 0 &&
      prevLines.length === nextLines.length &&
      prevLines[0]?.text === nextLines[0]?.text &&
      prevLines[prevLines.length - 1]?.text === nextLines[nextLines.length - 1]?.text &&
      this.el.lyricsList.children.length === nextLines.length;

    this.state.lyricsStatus = lyricsPayload.lyricsStatus;
    this.state.lyricsSource = lyricsPayload.lyricsSource;
    this.state.lyricsSynced = Boolean(lyricsPayload.lyricsSynced);
    this.state.lyrics = nextLines;
    this.state.currentLyricIndex = lyricsPayload.currentLyricIndex ?? -1;
    this.state.lyricsError = lyricsPayload.lyricsError || null;

    if (sameSpotifyLines) {
      this._highlightLyricIndex(this.state.currentLyricIndex, false);
      return;
    }

    this.lastActiveLyricIdx = -1;
    this._renderLyricsDom();
  }

  _renderMetadata() {
    const s = this.state;
    if (!s) return;

    this.el.statusDot.classList.toggle('sf-connected', Boolean(s.connected));
    this.el.statusText.textContent = s.connected
      ? s.isPlaying
        ? 'Playing'
        : 'Paused'
      : 'Disconnected';

    this.el.disconnectedCard.classList.toggle('sf-visible', !s.connected);
    this.el.playerBody.classList.toggle('sf-hidden', !s.connected);
    this.el.miniOrb.classList.toggle('sf-playing', Boolean(s.connected && s.isPlaying));

    if (!s.connected) return;

    const trackChanged = s.trackKey !== this.lastRenderedTrackKey;
    if (trackChanged) {
      this.lastRenderedTrackKey = s.trackKey;
      this.el.title.classList.add('sf-meta-swap');
      setTimeout(() => {
        if (!this.destroyed) this.el.title.classList.remove('sf-meta-swap');
      }, 150);
    }

    this.el.title.textContent = s.title || 'Unknown Track';
    this.el.artist.textContent = s.artist || 'Unknown Artist';
    this.el.album.textContent = s.album || '';
    this.el.album.style.display = s.album ? 'block' : 'none';

    if (s.artwork && isSafeImageUrl(s.artwork)) {
      if (s.artwork !== this.lastRenderedArt) {
        this.lastRenderedArt = s.artwork;
        this.el.artImg.classList.add('sf-art-swap');
        this.el.artImg.onload = () => {
          this.el.artImg.style.display = 'block';
          this.el.artPlaceholder.style.display = 'none';
          this.el.artImg.classList.remove('sf-art-swap');
          if (this.settings.dynamicArtBackground) {
            this._extractArtworkColor(s.artwork);
          }
        };
        this.el.artImg.onerror = () => {
          this.el.artImg.style.display = 'none';
          this.el.artPlaceholder.style.display = 'flex';
        };
        this.el.artImg.src = s.artwork;
        this.el.miniArt.src = s.artwork;
      }
    } else {
      this.lastRenderedArt = '';
      this.el.artImg.style.display = 'none';
      this.el.artPlaceholder.style.display = 'flex';
      this._resetArtworkColor();
    }

    this.el.playPauseBtn.innerHTML = s.isPlaying ? ICONS.pause : ICONS.play;
    this.el.playPauseBtn.setAttribute('aria-label', s.isPlaying ? 'Pause' : 'Play');

    if (s.liked === null || s.liked === undefined) {
      this.el.likeBtn.disabled = true;
      this.el.likeBtn.classList.remove('sf-active');
      this.el.likeBtn.innerHTML = ICONS.heartOutline;
      this.el.likeBtn.title = 'Like status unavailable';
    } else {
      this.el.likeBtn.disabled = false;
      this.el.likeBtn.classList.toggle('sf-active', s.liked === true);
      this.el.likeBtn.innerHTML = s.liked ? ICONS.heartFilled : ICONS.heartOutline;
      this.el.likeBtn.title = s.liked ? 'Remove from Liked Songs' : 'Save to Liked Songs';
    }

    this.el.seekBar.disabled = !s.canSeek || !s.duration;
    this.el.seekBar.max = String(s.duration || 100);
    this.el.timeDuration.textContent = formatTime(s.duration || 0);

    this.el.volumeBar.disabled = !s.canControlVolume;
    this.el.volumeBtn.disabled = !s.canControlVolume;
    if (!this.isAdjustingVolume && typeof s.volume === 'number') {
      this.el.volumeBar.value = String(s.volume);
      this.el.volumePct.textContent = `${Math.round(s.volume * 100)}%`;
    }

    if (this.activeDrawer === 'queue') {
      this._renderDrawerContent();
    }
  }

  _extractArtworkColor(url) {
    try {
      const img = new this.win.Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const canvas = this.doc.createElement('canvas');
          canvas.width = 16;
          canvas.height = 16;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, 16, 16);
          const { data } = ctx.getImageData(0, 0, 16, 16);
          let r = 0, g = 0, b = 0, count = 0;
          for (let i = 0; i < data.length; i += 4) {
            const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
            if (lum > 28 && lum < 230) {
              r += data[i];
              g += data[i + 1];
              b += data[i + 2];
              count++;
            }
          }
          if (count > 0) {
            this.root.style.setProperty('--sf-art-r', String(Math.round(r / count)));
            this.root.style.setProperty('--sf-art-g', String(Math.round(g / count)));
            this.root.style.setProperty('--sf-art-b', String(Math.round(b / count)));
          }
        } catch {
          // CORS fallback
        }
      };
      img.src = url;
    } catch {
      // Ignore
    }
  }

  _renderLyricsDom() {
    const s = this.state;
    const list = this.el.lyricsList;
    list.textContent = '';
    this.lastActiveLyricIdx = -1;
    this._pendingLyricCenter = false;

    if (!s || !s.connected) {
      this.el.lyricsSourceTag.textContent = 'Offline';
      this._renderLyricsEmpty('Play a song on Spotify to view lyrics.', false);
      return;
    }

    const status = s.lyricsStatus;
    if (status === LYRICS_STATUS.LOADING) {
      this.el.lyricsSourceTag.textContent = 'Loading…';
      this._renderLyricsEmpty('Finding lyrics…', false);
      return;
    }

    if (
      status === LYRICS_STATUS.UNAVAILABLE ||
      status === LYRICS_STATUS.ERROR ||
      !s.lyrics ||
      s.lyrics.length === 0
    ) {
      this.el.lyricsSourceTag.textContent = 'Unavailable';
      this._renderLyricsEmpty(s.lyricsError || 'Lyrics unavailable for this track.', true);
      return;
    }

    if (s.lyricsSource === 'spotify') {
      this.el.lyricsSourceTag.textContent = s.lyricsSynced ? 'Spotify Live' : 'Spotify';
    } else if (s.lyricsSource === 'lrclib') {
      this.el.lyricsSourceTag.textContent = s.lyricsSynced ? 'LRCLIB Synced' : 'LRCLIB Unsynced';
    } else {
      this.el.lyricsSourceTag.textContent = 'Lyrics';
    }

    const frag = this.doc.createDocumentFragment();
    s.lyrics.forEach((line, idx) => {
      const div = this.doc.createElement('div');
      div.className = 'sf-lyric-line';
      div.dataset.idx = String(idx);
      if (typeof line.time === 'number' && Number.isFinite(line.time)) {
        div.dataset.time = String(line.time);
        div.classList.add('sf-lyric-seekable');
      }
      div.textContent = line.text || '';
      frag.appendChild(div);
    });
    list.appendChild(frag);

    this._syncLyricsHighlight(true);
  }

  _getEstimatedPosition() {
    const s = this.state;
    if (!s || !s.connected) return 0;
    let estPos = s.position || 0;
    if (s.isPlaying && s.updatedAt > 0) {
      const elapsed = (Date.now() - s.updatedAt) / 1000;
      estPos = clamp(estPos + elapsed * (s.playbackRate || 1), 0, s.duration || estPos + elapsed);
    }
    return estPos;
  }

  _syncLyricsHighlight(instant = false) {
    const s = this.state;
    if (!s || !s.connected || !Array.isArray(s.lyrics) || s.lyrics.length === 0) return;
    if (s.lyricsSource === 'spotify' && typeof s.currentLyricIndex === 'number') {
      this._highlightLyricIndex(s.currentLyricIndex, instant);
    } else if (s.lyricsSynced && s.lyricsSource === 'lrclib') {
      const idx = findActiveLyricIndex(s.lyrics, this._getEstimatedPosition());
      this._highlightLyricIndex(idx, instant);
    }
  }

  _renderLyricsEmpty(message, showRetry) {
    const wrap = this.doc.createElement('div');
    wrap.className = 'sf-lyrics-empty';
    const msgEl = this.doc.createElement('div');
    msgEl.textContent = message;
    wrap.appendChild(msgEl);
    if (showRetry) {
      const btn = this.doc.createElement('button');
      btn.className = 'sf-lyrics-retry-btn';
      btn.setAttribute('data-action', 'retryLyrics');
      btn.textContent = 'Retry';
      wrap.appendChild(btn);
    }
    this.el.lyricsList.appendChild(wrap);
  }

  _centerActiveLyric(instant = false) {
    if (!this.lyricsOpen || !this.settings.lyricsAutoScroll) return;
    const activeIdx = this.lastActiveLyricIdx;
    const nodes = this.el.lyricsList.children;
    if (activeIdx < 0 || activeIdx >= nodes.length) return;
    const activeNode = nodes[activeIdx];
    const viewport = this.el.lyricsViewport;
    if (!activeNode || !viewport || viewport.clientHeight <= 0) return;

    const vpRect = viewport.getBoundingClientRect();
    const nodeRect = activeNode.getBoundingClientRect();
    const delta = (nodeRect.top + nodeRect.height / 2) - (vpRect.top + vpRect.height / 2);
    const targetTop = Math.max(0, viewport.scrollTop + delta);
    viewport.scrollTo({ top: targetTop, behavior: instant ? 'auto' : 'smooth' });
  }

  _highlightLyricIndex(activeIdx, instant = false) {
    if (activeIdx === this.lastActiveLyricIdx && !this._pendingLyricCenter) return;
    const nodes = this.el.lyricsList.children;
    if (activeIdx !== this.lastActiveLyricIdx) {
      this.lastActiveLyricIdx = activeIdx;
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        node.classList.toggle('sf-lyric-active', i === activeIdx);
        node.classList.toggle('sf-lyric-past', activeIdx >= 0 && i < activeIdx);
      }
    }
    const viewport = this.el.lyricsViewport;
    if (!viewport || viewport.clientHeight <= 0) {
      this._pendingLyricCenter = activeIdx >= 0;
      return;
    }
    this._pendingLyricCenter = false;
    this._centerActiveLyric(instant);
  }

  _startRafLoop() {
    if (this.rafId || this.destroyed) return;
    if (this.mode === 'overlay' && this.doc.visibilityState === 'hidden') return;
    const tick = () => {
      if (this.destroyed || (this.mode === 'overlay' && this.doc.visibilityState === 'hidden')) {
        this.rafId = null;
        return;
      }
      const s = this.state;
      if (s && s.connected) {
        const estPos = this._getEstimatedPosition();

        if (!this.isSeeking) {
          this.el.seekBar.value = String(estPos);
          this.el.timeCurrent.textContent = formatTime(estPos);
        }

        if (this.lyricsOpen && s.lyricsSynced && s.lyricsSource === 'lrclib' && Array.isArray(s.lyrics)) {
          const idx = findActiveLyricIndex(s.lyrics, estPos);
          this._highlightLyricIndex(idx);
        }
      }
      this.rafId = this.win.requestAnimationFrame(tick);
    };
    this.rafId = this.win.requestAnimationFrame(tick);
  }

  _stopRafLoop() {
    if (this.rafId) {
      this.win.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  async _toggleDrawer(kind) {
    if (this.activeDrawer === kind || kind === null) {
      this.activeDrawer = null;
      this.el.drawer.classList.remove('sf-open');
    } else {
      this.activeDrawer = kind;
      this.el.drawer.classList.add('sf-open');
      await this._renderDrawerContent();
    }
    this.el.sleepPill.classList.toggle('sf-active', this.activeDrawer === 'sleep' || Boolean(this.state?.sleepTimerEnd));
    this.el.queuePill.classList.toggle('sf-active', this.activeDrawer === 'queue');
    this.el.recentPill.classList.toggle('sf-active', this.activeDrawer === 'recent');
  }

  async _renderDrawerContent() {
    const drawer = this.el.drawer;
    drawer.textContent = '';

    if (this.activeDrawer === 'sleep') {
      const header = this.doc.createElement('div');
      header.className = 'sf-drawer-header';
      header.textContent = 'Sleep Timer';
      drawer.appendChild(header);

      const presets = this.doc.createElement('div');
      presets.className = 'sf-sleep-presets';
      for (const mins of [15, 30, 45, 60]) {
        const b = this.doc.createElement('button');
        b.className = 'sf-pill-btn';
        b.textContent = `${mins}m`;
        b.onclick = async () => {
          const res = await sendRuntimeMessage(MESSAGE_TYPES.SET_SLEEP_TIMER, { minutes: mins });
          if (res?.ok) this.showToast(`Sleep timer set for ${mins} min`);
        };
        presets.appendChild(b);
      }
      if (this.state?.sleepTimerEnd) {
        const clr = this.doc.createElement('button');
        clr.className = 'sf-pill-btn';
        clr.textContent = 'Clear';
        clr.onclick = async () => {
          await sendRuntimeMessage(MESSAGE_TYPES.CLEAR_SLEEP_TIMER);
          this.showToast('Sleep timer cleared');
          this._renderDrawerContent();
        };
        presets.appendChild(clr);
      }
      drawer.appendChild(presets);

      const customRow = this.doc.createElement('div');
      customRow.className = 'sf-sleep-custom';
      const input = this.doc.createElement('input');
      input.type = 'number';
      input.min = '1';
      input.max = '720';
      input.placeholder = 'Min';
      input.className = 'sf-sleep-input';
      const setBtn = this.doc.createElement('button');
      setBtn.className = 'sf-pill-btn';
      setBtn.textContent = 'Set';
      setBtn.onclick = async () => {
        const m = Number(input.value);
        if (!Number.isFinite(m) || m < 1) return;
        const res = await sendRuntimeMessage(MESSAGE_TYPES.SET_SLEEP_TIMER, { minutes: m });
        if (res?.ok) this.showToast(`Sleep timer set for ${m} min`);
      };
      customRow.appendChild(input);
      customRow.appendChild(setBtn);
      drawer.appendChild(customRow);
      return;
    }

    if (this.activeDrawer === 'queue') {
      const header = this.doc.createElement('div');
      header.className = 'sf-drawer-header';
      header.textContent = 'Up Next';
      drawer.appendChild(header);

      const queue = this.state?.queue || [];
      if (!this.state?.queueAvailable || queue.length === 0) {
        const empty = this.doc.createElement('div');
        empty.style.fontSize = '11.5px';
        empty.style.color = 'var(--sf-text-muted)';
        empty.textContent = 'Queue preview unavailable — open Spotify’s Queue panel to display upcoming tracks.';
        drawer.appendChild(empty);
        return;
      }

      const list = this.doc.createElement('div');
      list.className = 'sf-drawer-list';
      for (const item of queue) {
        const row = this.doc.createElement('div');
        row.className = 'sf-drawer-item';
        const txt = this.doc.createElement('div');
        txt.className = 'sf-drawer-item-text';
        const t = this.doc.createElement('div');
        t.className = 'sf-drawer-item-title';
        t.textContent = item.title;
        const a = this.doc.createElement('div');
        a.className = 'sf-drawer-item-sub';
        a.textContent = item.artist || '';
        txt.appendChild(t);
        txt.appendChild(a);
        row.appendChild(txt);
        list.appendChild(row);
      }
      drawer.appendChild(list);
      return;
    }

    if (this.activeDrawer === 'recent') {
      const header = this.doc.createElement('div');
      header.className = 'sf-drawer-header';
      header.textContent = 'Recently Played';
      drawer.appendChild(header);

      const res = await sendRuntimeMessage(MESSAGE_TYPES.GET_RECENT_TRACKS);
      const tracks = res?.tracks || [];
      if (tracks.length === 0) {
        const empty = this.doc.createElement('div');
        empty.style.fontSize = '11.5px';
        empty.style.color = 'var(--sf-text-muted)';
        empty.textContent = 'No recently detected tracks yet.';
        drawer.appendChild(empty);
        return;
      }

      const list = this.doc.createElement('div');
      list.className = 'sf-drawer-list';
      for (const tr of tracks.slice(0, 8)) {
        const row = this.doc.createElement('div');
        row.className = 'sf-drawer-item';
        if (tr.artwork && isSafeImageUrl(tr.artwork)) {
          const img = this.doc.createElement('img');
          img.className = 'sf-drawer-thumb';
          img.src = tr.artwork;
          img.alt = '';
          row.appendChild(img);
        }
        const txt = this.doc.createElement('div');
        txt.className = 'sf-drawer-item-text';
        const t = this.doc.createElement('div');
        t.className = 'sf-drawer-item-title';
        t.textContent = tr.title;
        const a = this.doc.createElement('div');
        a.className = 'sf-drawer-item-sub';
        a.textContent = tr.artist || '';
        txt.appendChild(t);
        txt.appendChild(a);
        row.appendChild(txt);
        list.appendChild(row);
      }
      drawer.appendChild(list);
    }
  }

  _startSleepCountdownLoop() {
    this.sleepCountdownTimer = setInterval(() => {
      if (!this.destroyed && this.state?.sleepTimerEnd && this.doc.visibilityState !== 'hidden') {
        this._updateSleepBadge();
      }
    }, 1000);
  }

  _updateSleepBadge() {
    const end = this.state?.sleepTimerEnd;
    if (typeof end === 'number' && end > Date.now()) {
      const remSec = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      this.el.sleepLabel.textContent = formatTime(remSec);
      this.el.sleepPill.classList.add('sf-active');
    } else {
      this.el.sleepLabel.textContent = 'Sleep';
      this.el.sleepPill.classList.toggle('sf-active', this.activeDrawer === 'sleep');
    }
  }

  _setupDrag(handleEl, targetEl, geoKey, onClickOnly = null) {
    if (!handleEl || !targetEl) return;
    let dragging = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origTop = 0;

    const onDown = (e) => {
      if (e.button !== 0) return;
      const interactive = e.target.closest('button, input');
      if (interactive && interactive !== handleEl) return;
      e.preventDefault();
      dragging = true;
      moved = false;
      startX = e.clientX;
      startY = e.clientY;
      origLeft = parseFloat(targetEl.style.left) || 24;
      origTop = parseFloat(targetEl.style.top) || 24;
      targetEl.classList.remove('sf-snapping');
      this.win.addEventListener('pointermove', onMove);
      this.win.addEventListener('pointerup', onUp);
    };

    const onMove = (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true;
      if (!moved) return;

      const rect = targetEl.getBoundingClientRect();
      const vw = this.win.innerWidth || 800;
      const vh = this.win.innerHeight || 600;
      const nextX = clamp(origLeft + dx, 4, Math.max(4, vw - rect.width - 4));
      const nextY = clamp(origTop + dy, 4, Math.max(4, vh - rect.height - 4));
      targetEl.style.left = `${nextX}px`;
      targetEl.style.top = `${nextY}px`;
    };

    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      this.win.removeEventListener('pointermove', onMove);
      this.win.removeEventListener('pointerup', onUp);

      if (!moved && onClickOnly) {
        onClickOnly();
        return;
      }

      const rect = targetEl.getBoundingClientRect();
      let finalX = parseFloat(targetEl.style.left) || origLeft;
      let finalY = parseFloat(targetEl.style.top) || origTop;

      if (this.settings.edgeSnapping) {
        const snap = computeSnappedPosition(
          finalX,
          finalY,
          rect.width,
          rect.height,
          this.win.innerWidth || 800,
          this.win.innerHeight || 600,
          this.settings.edgeSnapThreshold || 24,
          EDGE_SNAP_MARGIN
        );
        if (snap.snapped) {
          targetEl.classList.add('sf-snapping');
          finalX = snap.x;
          finalY = snap.y;
          targetEl.style.left = `${finalX}px`;
          targetEl.style.top = `${finalY}px`;
        }
      }

      this.geometry[geoKey].x = Math.round(finalX);
      this.geometry[geoKey].y = Math.round(finalY);
      if (this.settings.rememberPosition) {
        this._pushGlobalUiState({ [geoKey]: this.geometry[geoKey] });
      }
    };

    this._on(handleEl, 'pointerdown', onDown);
  }

  _setupResize(handleEl, targetEl, geoKey, minW, minH, maxW, maxH) {
    if (!handleEl || !targetEl) return;
    let resizing = false;
    let startX = 0;
    let startY = 0;
    let origW = 0;
    let origH = 0;

    const onDown = (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      resizing = true;
      startX = e.clientX;
      startY = e.clientY;
      const rect = targetEl.getBoundingClientRect();
      origW = rect.width;
      origH = rect.height;
      this.win.addEventListener('pointermove', onMove);
      this.win.addEventListener('pointerup', onUp);
    };

    const onMove = (e) => {
      if (!resizing) return;
      const nextW = clamp(origW + (e.clientX - startX), minW, maxW);
      const nextH = clamp(origH + (e.clientY - startY), minH, maxH);
      targetEl.style.width = `${Math.round(nextW)}px`;
      targetEl.style.height = `${Math.round(nextH)}px`;
    };

    const onUp = () => {
      if (!resizing) return;
      resizing = false;
      this.win.removeEventListener('pointermove', onMove);
      this.win.removeEventListener('pointerup', onUp);
      const nextWidth = Math.round(parseFloat(targetEl.style.width) || origW);
      const nextHeight = Math.round(parseFloat(targetEl.style.height) || origH);
      this.geometry[geoKey].width = nextWidth;
      this.geometry[geoKey].height = nextHeight;
      this._pushGlobalUiState({ [geoKey]: { width: nextWidth, height: nextHeight } });
    };

    this._on(handleEl, 'pointerdown', onDown);
  }

  _resetAutoHideTimer() {
    this._clearAutoHideTimer();
    if (!this.settings.autoHideEnabled || this.geometry.isMinimized || this.isPointerInside) return;
    const delayMs = clamp(Number(this.settings.autoHideDelaySec) || 12, 3, 120) * 1000;
    this.autoHideTimer = setTimeout(() => {
      if (!this.destroyed && !this.isPointerInside && !this.lyricsOpen) {
        this.setMinimized(true);
      }
    }, delayMs);
  }

  _clearAutoHideTimer() {
    if (this.autoHideTimer) {
      clearTimeout(this.autoHideTimer);
      this.autoHideTimer = null;
    }
  }

  showToast(message) {
    if (!this.el.toast) return;
    this.el.toast.textContent = message;
    this.el.toast.classList.add('sf-visible');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      if (!this.destroyed) this.el.toast.classList.remove('sf-visible');
    }, 2400);
  }

  destroy() {
    this.destroyed = true;
    if (this._lyricsResizeObserver) {
      this._lyricsResizeObserver.disconnect();
      this._lyricsResizeObserver = null;
    }
    this._stopRafLoop();
    if (this._sendVolumeDebounced) this._sendVolumeDebounced.cancel();
    if (this.sleepCountdownTimer) clearInterval(this.sleepCountdownTimer);
    this._clearAutoHideTimer();

    for (const { target, event, handler, opts } of this._boundListeners) {
      try {
        target.removeEventListener(event, handler, opts);
      } catch {
        // Ignore
      }
    }
    this._boundListeners = [];

    if (this._runtimeMessageHandler && typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
      try {
        chrome.runtime.onMessage.removeListener(this._runtimeMessageHandler);
      } catch {
        // Ignore
      }
    }

    if (this.root && this.root.parentNode) {
      this.root.parentNode.removeChild(this.root);
    }
  }
}
