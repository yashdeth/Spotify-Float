import { DEFAULT_SETTINGS, DEFAULT_SHORTCUTS, MESSAGE_TYPES } from '../shared/constants.js';
import { sendRuntimeMessage } from '../shared/messaging.js';
import { clamp, eventToShortcut, formatShortcutLabel, formatTime } from '../shared/utils.js';

const saveStatus = document.getElementById('saveStatus');
const shortcutList = document.getElementById('shortcutList');
const sleepStatusText = document.getElementById('sleepStatusText');
const customSleepMin = document.getElementById('customSleepMin');

const SHORTCUT_LABELS = {
  playPause: 'Play / Pause',
  nextTrack: 'Next Track',
  previousTrack: 'Previous Track',
  toggleLyrics: 'Toggle Lyrics Panel',
  toggleMinimize: 'Minimize / Restore',
  closePanel: 'Close Lyrics / Drawer',
};

let currentSettings = { ...DEFAULT_SETTINGS, shortcuts: { ...DEFAULT_SHORTCUTS } };
let sleepTimerEnd = null;

function flashSaved(msg = 'Saved') {
  saveStatus.textContent = msg;
  clearTimeout(flashSaved._t);
  flashSaved._t = setTimeout(() => {
    saveStatus.textContent = 'All changes saved';
  }, 1600);
}

async function persistPatch(patch) {
  currentSettings = {
    ...currentSettings,
    ...patch,
    shortcuts: {
      ...currentSettings.shortcuts,
      ...(patch.shortcuts || {}),
    },
  };
  const res = await sendRuntimeMessage(MESSAGE_TYPES.UPDATE_SETTINGS, patch);
  if (res?.ok && res.settings) {
    currentSettings = res.settings;
    flashSaved('Saved');
  }
}

function bindValueControl(id, key, transform = (v) => v, displayId = null, displayFmt = null) {
  const el = document.getElementById(id);
  if (!el) return;
  const isCheckbox = el.type === 'checkbox';
  const isNumber = el.type === 'number';
  const eventName = isCheckbox || isNumber || el.tagName === 'SELECT' ? 'change' : 'input';

  const updateDisplay = (val) => {
    if (displayId) {
      const d = document.getElementById(displayId);
      if (d) d.textContent = displayFmt ? displayFmt(val) : String(val);
    }
  };

  if (isCheckbox) {
    el.checked = Boolean(currentSettings[key]);
  } else {
    el.value = String(currentSettings[key]);
  }
  updateDisplay(currentSettings[key]);

  el.addEventListener(eventName, async () => {
    const raw = isCheckbox ? el.checked : el.value;
    let val = transform(raw);
    if (isNumber) {
      const min = el.min !== '' ? Number(el.min) : -Infinity;
      const max = el.max !== '' ? Number(el.max) : Infinity;
      val = clamp(Number.isFinite(val) ? val : currentSettings[key], min, max);
      el.value = String(val);
    }
    updateDisplay(val);

    // Request optional host permission cleanly when user enables persistent all-sites overlay
    if (key === 'overlayAllSites' && val === true && chrome.permissions?.request) {
      try {
        const granted = await chrome.permissions.request({
          origins: ['http://*/*', 'https://*/*'],
        });
        if (!granted) {
          el.checked = false;
          flashSaved('Permission declined');
          return;
        }
      } catch {
        el.checked = false;
        return;
      }
    }

    await persistPatch({ [key]: val });
  });
}

function renderShortcuts() {
  shortcutList.textContent = '';
  for (const [key, label] of Object.entries(SHORTCUT_LABELS)) {
    const row = document.createElement('div');
    row.className = 'shortcut-row';

    const span = document.createElement('span');
    span.textContent = label;

    const input = document.createElement('input');
    input.type = 'text';
    input.readOnly = true;
    input.className = 'shortcut-capture';
    input.value = formatShortcutLabel(currentSettings.shortcuts?.[key] || DEFAULT_SHORTCUTS[key]);

    input.addEventListener('focus', () => {
      input.classList.add('recording');
      input.value = 'Press keys…';
    });

    input.addEventListener('blur', () => {
      input.classList.remove('recording');
      input.value = formatShortcutLabel(currentSettings.shortcuts?.[key] || DEFAULT_SHORTCUTS[key]);
    });

    input.addEventListener('keydown', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const combo = eventToShortcut(e);
      if (!combo) return;
      input.blur();
      await persistPatch({ shortcuts: { [key]: combo } });
      renderShortcuts();
    });

    row.appendChild(span);
    row.appendChild(input);
    shortcutList.appendChild(row);
  }
}

function updateSleepStatusUi() {
  if (typeof sleepTimerEnd === 'number' && sleepTimerEnd > Date.now()) {
    const rem = Math.max(0, Math.ceil((sleepTimerEnd - Date.now()) / 1000));
    sleepStatusText.textContent = `Active — pausing playback in ${formatTime(rem)}`;
  } else {
    sleepStatusText.textContent = 'No active sleep timer.';
  }
}

async function init() {
  const [settingsRes, sleepRes] = await Promise.all([
    sendRuntimeMessage(MESSAGE_TYPES.GET_SETTINGS),
    sendRuntimeMessage(MESSAGE_TYPES.GET_SLEEP_TIMER),
  ]);
  if (settingsRes?.ok && settingsRes.settings) {
    currentSettings = {
      ...DEFAULT_SETTINGS,
      ...settingsRes.settings,
      shortcuts: { ...DEFAULT_SHORTCUTS, ...(settingsRes.settings.shortcuts || {}) },
    };
  }
  sleepTimerEnd = sleepRes?.sleepTimerEnd ?? null;

  bindValueControl('presentationMode', 'presentationMode');
  bindValueControl('autoOpenOnPlay', 'autoOpenOnPlay', Boolean);
  bindValueControl('restoreLastState', 'restoreLastState', Boolean);
  bindValueControl('hideOnFullscreen', 'hideOnFullscreen', Boolean);
  bindValueControl('overlayAllSites', 'overlayAllSites', Boolean);

  bindValueControl('theme', 'theme');
  bindValueControl('accentColor', 'accentColor');
  bindValueControl('opacity', 'opacity', Number, 'opacityVal', (v) => `${Math.round(v * 100)}%`);
  bindValueControl('borderRadius', 'borderRadius', Number, 'borderRadiusVal', (v) => `${v}px`);
  bindValueControl('reducedMotion', 'reducedMotion');
  bindValueControl('animationsEnabled', 'animationsEnabled', Boolean);
  bindValueControl('dynamicArtBackground', 'dynamicArtBackground', Boolean);

  bindValueControl('defaultWidth', 'defaultWidth', Number);
  bindValueControl('defaultHeight', 'defaultHeight', Number);
  bindValueControl('minimizedSize', 'minimizedSize', Number, 'minimizedSizeVal', (v) => `${v}px`);
  bindValueControl('rememberPosition', 'rememberPosition', Boolean);
  bindValueControl('edgeSnapping', 'edgeSnapping', Boolean);
  bindValueControl('autoHideEnabled', 'autoHideEnabled', Boolean);
  bindValueControl('autoHideDelaySec', 'autoHideDelaySec', Number);
  bindValueControl('revealOnHover', 'revealOnHover', Boolean);

  bindValueControl('lyricsFallbackEnabled', 'lyricsFallbackEnabled', Boolean);
  bindValueControl('lyricsFontSize', 'lyricsFontSize', Number, 'lyricsFontSizeVal', (v) => `${v}px`);
  bindValueControl('lyricsLineSpacing', 'lyricsLineSpacing', Number, 'lyricsLineSpacingVal', (v) => Number(v).toFixed(2));
  bindValueControl('lyricsTextAlign', 'lyricsTextAlign');
  bindValueControl('lyricsHighlightIntensity', 'lyricsHighlightIntensity');
  bindValueControl('lyricsAutoScroll', 'lyricsAutoScroll', Boolean);

  renderShortcuts();
  updateSleepStatusUi();
  setInterval(updateSleepStatusUi, 1000);
}

document.getElementById('resetShortcutsBtn').addEventListener('click', async () => {
  await persistPatch({ shortcuts: { ...DEFAULT_SHORTCUTS } });
  renderShortcuts();
});

document.querySelectorAll('[data-sleep]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const mins = Number(btn.getAttribute('data-sleep'));
    const res = await sendRuntimeMessage(MESSAGE_TYPES.SET_SLEEP_TIMER, { minutes: mins });
    if (res?.ok) {
      sleepTimerEnd = res.sleepTimerEnd;
      updateSleepStatusUi();
      flashSaved(`Timer set: ${mins}m`);
    }
  });
});

document.getElementById('setCustomSleepBtn').addEventListener('click', async () => {
  const mins = Number(customSleepMin.value);
  if (!Number.isFinite(mins) || mins < 1 || mins > 720) {
    flashSaved('Enter 1–720 min');
    return;
  }
  const res = await sendRuntimeMessage(MESSAGE_TYPES.SET_SLEEP_TIMER, { minutes: mins });
  if (res?.ok) {
    sleepTimerEnd = res.sleepTimerEnd;
    updateSleepStatusUi();
    flashSaved(`Timer set: ${mins}m`);
  } else {
    flashSaved(res?.error || 'Could not set timer');
  }
});

document.getElementById('clearSleepBtn').addEventListener('click', async () => {
  await sendRuntimeMessage(MESSAGE_TYPES.CLEAR_SLEEP_TIMER);
  sleepTimerEnd = null;
  updateSleepStatusUi();
  flashSaved('Timer cleared');
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === MESSAGE_TYPES.SLEEP_TIMER_UPDATED) {
    sleepTimerEnd = msg.payload?.sleepTimerEnd ?? null;
    updateSleepStatusUi();
  }
});

init();
