export const EXTENSION_NAME = 'Spotify Float';
export const EXTENSION_VERSION = '1.0.0';

export const PRESENTATION_MODES = Object.freeze({
  PIP: 'pip',
  OVERLAY: 'overlay',
});

export const THEMES = Object.freeze({
  SPOTIFY_GLASS: 'spotify-glass',
  AMOLED: 'amoled',
  TRANSLUCENT: 'translucent',
  CUSTOM: 'custom',
});

export const LYRICS_STATUS = Object.freeze({
  IDLE: 'idle',
  LOADING: 'loading',
  SYNCED: 'synced',
  UNSYNCED: 'unsynced',
  SPOTIFY_NATIVE: 'spotify-native',
  UNAVAILABLE: 'unavailable',
  ERROR: 'error',
});

export const MESSAGE_TYPES = Object.freeze({
  // State & lifecycle
  GET_PLAYER_STATE: 'GET_PLAYER_STATE',
  PLAYER_STATE_UPDATED: 'PLAYER_STATE_UPDATED',
  PROGRESS_UPDATED: 'PROGRESS_UPDATED',
  SPOTIFY_TAB_STATE: 'SPOTIFY_TAB_STATE',
  SPOTIFY_TAB_DISCONNECTED: 'SPOTIFY_TAB_DISCONNECTED',
  SPOTIFY_NATIVE_LYRICS: 'SPOTIFY_NATIVE_LYRICS',
  PING_SPOTIFY: 'PING_SPOTIFY',

  // Playback commands
  PLAY: 'PLAY',
  PAUSE: 'PAUSE',
  PLAY_PAUSE: 'PLAY_PAUSE',
  NEXT_TRACK: 'NEXT_TRACK',
  PREVIOUS_TRACK: 'PREVIOUS_TRACK',
  SEEK: 'SEEK',
  SET_VOLUME: 'SET_VOLUME',
  TOGGLE_LIKE: 'TOGGLE_LIKE',
  EXECUTE_SPOTIFY_COMMAND: 'EXECUTE_SPOTIFY_COMMAND',

  // Lyrics
  GET_LYRICS: 'GET_LYRICS',
  RETRY_LYRICS: 'RETRY_LYRICS',
  LYRICS_UPDATED: 'LYRICS_UPDATED',

  // Sleep timer
  SET_SLEEP_TIMER: 'SET_SLEEP_TIMER',
  CLEAR_SLEEP_TIMER: 'CLEAR_SLEEP_TIMER',
  GET_SLEEP_TIMER: 'GET_SLEEP_TIMER',
  SLEEP_TIMER_UPDATED: 'SLEEP_TIMER_UPDATED',

  // Floating player & mode control
  OPEN_FLOATING_PLAYER: 'OPEN_FLOATING_PLAYER',
  CLOSE_FLOATING_PLAYER: 'CLOSE_FLOATING_PLAYER',
  MOUNT_OVERLAY: 'MOUNT_OVERLAY',
  UNMOUNT_OVERLAY: 'UNMOUNT_OVERLAY',
  SWITCH_MODE: 'SWITCH_MODE',
  GET_OVERLAY_UI_STATE: 'GET_OVERLAY_UI_STATE',
  UPDATE_OVERLAY_UI_STATE: 'UPDATE_OVERLAY_UI_STATE',
  OVERLAY_UI_STATE_UPDATED: 'OVERLAY_UI_STATE_UPDATED',

  // Settings & history
  GET_SETTINGS: 'GET_SETTINGS',
  UPDATE_SETTINGS: 'UPDATE_SETTINGS',
  SETTINGS_UPDATED: 'SETTINGS_UPDATED',
  GET_RECENT_TRACKS: 'GET_RECENT_TRACKS',
  CLEAR_RECENT_TRACKS: 'CLEAR_RECENT_TRACKS',
  OPEN_SPOTIFY_TAB: 'OPEN_SPOTIFY_TAB',
  OPEN_OPTIONS: 'OPEN_OPTIONS',
});

export const STORAGE_KEYS = Object.freeze({
  SETTINGS: 'sf_settings',
  GEOMETRY: 'sf_geometry',
  RECENT_TRACKS: 'sf_recent_tracks',
  SLEEP_TIMER: 'sf_sleep_timer',
  ACTIVE_TAB: 'sf_active_tab',
  LAST_SNAPSHOT: 'sf_last_snapshot',
  OVERLAY_ACTIVE: 'sf_overlay_active',
});

export const ALARM_NAMES = Object.freeze({
  SLEEP_TIMER: 'sf_sleep_timer_alarm',
});

export const DEFAULT_SHORTCUTS = Object.freeze({
  playPause: 'Space',
  nextTrack: 'Ctrl+ArrowRight',
  previousTrack: 'Ctrl+ArrowLeft',
  toggleLyrics: 'Ctrl+Shift+KeyL',
  toggleMinimize: 'Ctrl+Shift+KeyM',
  closePanel: 'Escape',
});

export const DEFAULT_SETTINGS = Object.freeze({
  // General
  presentationMode: PRESENTATION_MODES.PIP,
  autoOpenOnPlay: false,
  restoreLastState: true,
  hideOnFullscreen: true,
  overlayAllSites: true,

  // Appearance
  theme: THEMES.SPOTIFY_GLASS,
  opacity: 0.92,
  accentColor: '#1db954',
  borderRadius: 20,
  animationsEnabled: true,
  reducedMotion: 'system', // 'system' | 'always' | 'never'
  dynamicArtBackground: true,

  // Player
  defaultWidth: 300,
  defaultHeight: 320,
  minimizedSize: 72,
  rememberPosition: true,
  edgeSnapping: true,
  edgeSnapThreshold: 24,
  autoHideEnabled: false,
  autoHideDelaySec: 12,
  revealOnHover: false,

  // Lyrics
  lyricsFallbackEnabled: true,
  lyricsFontSize: 15,
  lyricsLineSpacing: 1.55,
  lyricsTextAlign: 'center', // 'left' | 'center'
  lyricsHighlightIntensity: 'high', // 'subtle' | 'medium' | 'high'
  lyricsAutoScroll: true,
  lyricsDefaultWidth: 320,
  lyricsDefaultHeight: 230,

  // Shortcuts
  shortcuts: { ...DEFAULT_SHORTCUTS },
});

export const DEFAULT_GEOMETRY = Object.freeze({
  expanded: {
    x: 24,
    y: 24,
    width: 300,
    height: 320,
  },
  minimized: {
    x: 24,
    y: 24,
    size: 72,
  },
  isMinimized: false,
  lyricsOpen: false,
  volumeOpen: false,
  lyrics: {
    x: 380,
    y: 24,
    width: 320,
    height: 230,
  },
});

export const MAX_RECENT_TRACKS = 30;
export const LYRICS_CACHE_LIMIT = 40;
export const STORAGE_DEBOUNCE_MS = 450;
export const EDGE_SNAP_MARGIN = 14;
