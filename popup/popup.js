import { MESSAGE_TYPES, PRESENTATION_MODES } from '../shared/constants.js';
import { sendRuntimeMessage } from '../shared/messaging.js';
import { isSafeImageUrl } from '../shared/utils.js';

const statusDot = document.getElementById('statusDot');
const statusLabel = document.getElementById('statusLabel');
const trackArt = document.getElementById('trackArt');
const trackTitle = document.getElementById('trackTitle');
const trackArtist = document.getElementById('trackArtist');
const playPauseBtn = document.getElementById('playPauseBtn');
const prevBtn = document.getElementById('prevBtn');
const nextBtn = document.getElementById('nextBtn');
const modePipBtn = document.getElementById('modePipBtn');
const modeOverlayBtn = document.getElementById('modeOverlayBtn');
const launchBtn = document.getElementById('launchBtn');
const openSpotifyBtn = document.getElementById('openSpotifyBtn');
const closeOverlayBtn = document.getElementById('closeOverlayBtn');
const openSettingsBtn = document.getElementById('openSettingsBtn');
const feedbackMsg = document.getElementById('feedbackMsg');

let currentMode = PRESENTATION_MODES.PIP;
let overlayAllSites = true;

function renderState(state) {
  if (!state) return;
  statusDot.classList.toggle('connected', Boolean(state.connected));
  statusLabel.textContent = state.connected
    ? state.isPlaying
      ? 'Playing on Spotify'
      : 'Spotify Connected'
    : 'Spotify Disconnected';

  if (state.connected && state.title) {
    trackTitle.textContent = state.title;
    trackArtist.textContent = state.artist || 'Unknown Artist';
    if (state.artwork && isSafeImageUrl(state.artwork)) {
      trackArt.src = state.artwork;
      trackArt.style.visibility = 'visible';
    } else {
      trackArt.style.visibility = 'hidden';
    }
  } else {
    trackTitle.textContent = 'No active track';
    trackArtist.textContent = 'Open open.spotify.com to connect';
    trackArt.style.visibility = 'hidden';
  }

  playPauseBtn.textContent = state.isPlaying ? '⏸' : '▶';
}

function renderMode(mode) {
  currentMode = mode === PRESENTATION_MODES.OVERLAY ? PRESENTATION_MODES.OVERLAY : PRESENTATION_MODES.PIP;
  modePipBtn.classList.toggle('active', currentMode === PRESENTATION_MODES.PIP);
  modeOverlayBtn.classList.toggle('active', currentMode === PRESENTATION_MODES.OVERLAY);
  launchBtn.textContent =
    currentMode === PRESENTATION_MODES.PIP
      ? 'Launch Desktop PiP Player'
      : 'Show Browser Overlay Here';
}

function setFeedback(text) {
  feedbackMsg.textContent = text || '';
}

async function init() {
  const [stateRes, settingsRes] = await Promise.all([
    sendRuntimeMessage(MESSAGE_TYPES.GET_PLAYER_STATE),
    sendRuntimeMessage(MESSAGE_TYPES.GET_SETTINGS),
  ]);
  if (stateRes?.ok) renderState(stateRes.state);
  if (settingsRes?.ok && settingsRes.settings) {
    overlayAllSites = settingsRes.settings.overlayAllSites !== false;
    renderMode(settingsRes.settings.presentationMode);
  }
}

modePipBtn.addEventListener('click', async () => {
  renderMode(PRESENTATION_MODES.PIP);
  await sendRuntimeMessage(MESSAGE_TYPES.SWITCH_MODE, {
    mode: PRESENTATION_MODES.PIP,
    launch: false,
  });
  setFeedback('Mode set to Desktop Picture-in-Picture.');
});

modeOverlayBtn.addEventListener('click', async () => {
  renderMode(PRESENTATION_MODES.OVERLAY);
  await sendRuntimeMessage(MESSAGE_TYPES.SWITCH_MODE, {
    mode: PRESENTATION_MODES.OVERLAY,
    launch: false,
  });
  setFeedback('Mode set to Browser Overlay.');
});

launchBtn.addEventListener('click', async () => {
  setFeedback('');
  if (currentMode === PRESENTATION_MODES.OVERLAY && overlayAllSites && chrome.permissions?.contains) {
    try {
      const hasAll = await chrome.permissions.contains({ origins: ['http://*/*', 'https://*/*'] });
      if (!hasAll && chrome.permissions?.request) {
        await chrome.permissions.request({ origins: ['http://*/*', 'https://*/*'] });
      }
    } catch {
      // Fall back to activeTab if user declines
    }
  }
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const res = await sendRuntimeMessage(MESSAGE_TYPES.OPEN_FLOATING_PLAYER, {
    mode: currentMode,
    tabId: activeTab?.id,
  });
  if (res?.ok) {
    window.close();
  } else {
    setFeedback(res?.error || 'Could not launch floating player.');
  }
});

playPauseBtn.addEventListener('click', () => sendRuntimeMessage(MESSAGE_TYPES.PLAY_PAUSE));
prevBtn.addEventListener('click', () => sendRuntimeMessage(MESSAGE_TYPES.PREVIOUS_TRACK));
nextBtn.addEventListener('click', () => sendRuntimeMessage(MESSAGE_TYPES.NEXT_TRACK));
openSpotifyBtn.addEventListener('click', () => sendRuntimeMessage(MESSAGE_TYPES.OPEN_SPOTIFY_TAB));
closeOverlayBtn.addEventListener('click', async () => {
  await sendRuntimeMessage(MESSAGE_TYPES.CLOSE_FLOATING_PLAYER);
  setFeedback('Browser overlay hidden.');
});
openSettingsBtn.addEventListener('click', () => sendRuntimeMessage(MESSAGE_TYPES.OPEN_OPTIONS));

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === MESSAGE_TYPES.PLAYER_STATE_UPDATED) {
    renderState(msg.payload);
  }
});

init();
