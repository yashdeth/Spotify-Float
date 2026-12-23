/**
 * Multi-fallback, language-resilient Spotify Web Player DOM inspection
 * and control helpers. Avoids relying exclusively on data-testid,
 * English-only aria-labels, generated class names, or rigid DOM nesting.
 */
import { clamp, parseTimeString } from './utils.js';

const PLAY_KEYWORDS = [
  'play', 'reproducir', 'lecture', 'lire', 'wiedergabe', 'abspielen',
  'riproduci', 'tocar', 'afspelen', '재생', '再生', '播放', 'воспроизвести',
];
const PAUSE_KEYWORDS = [
  'pause', 'pausa', 'pausar', 'pausieren', 'pauzeren', '일시 정지', '一時停止', '暂停', 'пауза',
];
const NEXT_KEYWORDS = [
  'next', 'siguiente', 'suivant', 'weiter', 'successivo', 'próxima', 'volgende', '다음', '次へ', '下一首',
];
const PREV_KEYWORDS = [
  'previous', 'anterior', 'précédent', 'zurück', 'precedente', 'vorige', '이전', '前へ', '上一首',
];
const LIKE_SAVE_KEYWORDS = [
  'save to your library', 'add to liked', 'save to liked', 'like', 'guardar', 'ajouter', 'speichern', 'salva', 'salvar', '좋아요', 'お気に入り', '收藏',
];
const LIKE_REMOVE_KEYWORDS = [
  'remove from your library', 'remove from liked', 'in your library', 'saved', 'eliminar', 'supprimer', 'entfernen', 'rimuovi', 'remover', '삭제', '削除',
];
const VOLUME_KEYWORDS = ['volume', 'volumen', 'lautstärke', 'vol', '음량', '音量', 'громкость'];
const PROGRESS_KEYWORDS = ['change progress', 'progress', 'seek', 'progreso', 'progression', 'fortschritt', 'avanzamento', '진행', '再生位置'];

function matchesAnyKeyword(text, keywords) {
  if (!text) return false;
  const lower = text.toLowerCase();
  return keywords.some((kw) => lower.includes(kw));
}

function getAccessibleLabel(el) {
  if (!el) return '';
  return [
    el.getAttribute?.('aria-label') || '',
    el.getAttribute?.('title') || '',
    el.textContent || '',
  ]
    .join(' ')
    .trim();
}

export function findNowPlayingBar(root = document) {
  return (
    root.querySelector('footer[data-testid="now-playing-bar"]') ||
    root.querySelector('[data-testid="now-playing-bar"]') ||
    root.querySelector('footer[role="contentinfo"]') ||
    root.querySelector('footer') ||
    root.querySelector('[role="contentinfo"]')
  );
}

export function findPlayPauseButton(bar) {
  if (!bar) return null;
  const direct = bar.querySelector('button[data-testid="control-button-playpause"]');
  if (direct) return direct;

  const buttons = Array.from(bar.querySelectorAll('button'));
  // Prefer buttons whose aria-label matches play/pause keywords
  const labeled = buttons.find((btn) => {
    const label = getAccessibleLabel(btn);
    return matchesAnyKeyword(label, PLAY_KEYWORDS) || matchesAnyKeyword(label, PAUSE_KEYWORDS);
  });
  if (labeled) return labeled;

  // Structural fallback: middle button inside the transport control group (3+ buttons)
  const groups = Array.from(bar.querySelectorAll('div')).filter((d) => {
    const directBtns = Array.from(d.children).filter((c) => c.tagName === 'BUTTON');
    return directBtns.length >= 3 && directBtns.length <= 5;
  });
  for (const group of groups) {
    const btns = Array.from(group.children).filter((c) => c.tagName === 'BUTTON');
    const mid = btns[Math.floor(btns.length / 2)];
    if (mid) return mid;
  }
  return null;
}

export function findNextButton(bar) {
  if (!bar) return null;
  const direct = bar.querySelector('button[data-testid="control-button-skip-forward"]');
  if (direct) return direct;

  const buttons = Array.from(bar.querySelectorAll('button'));
  const labeled = buttons.find((btn) => matchesAnyKeyword(getAccessibleLabel(btn), NEXT_KEYWORDS));
  if (labeled) return labeled;

  const playBtn = findPlayPauseButton(bar);
  if (playBtn && playBtn.nextElementSibling?.tagName === 'BUTTON') {
    return playBtn.nextElementSibling;
  }
  return null;
}

export function findPreviousButton(bar) {
  if (!bar) return null;
  const direct = bar.querySelector('button[data-testid="control-button-skip-back"]');
  if (direct) return direct;

  const buttons = Array.from(bar.querySelectorAll('button'));
  const labeled = buttons.find((btn) => matchesAnyKeyword(getAccessibleLabel(btn), PREV_KEYWORDS));
  if (labeled) return labeled;

  const playBtn = findPlayPauseButton(bar);
  if (playBtn && playBtn.previousElementSibling?.tagName === 'BUTTON') {
    return playBtn.previousElementSibling;
  }
  return null;
}

export function findLikeButton(bar) {
  if (!bar) return null;
  const direct =
    bar.querySelector('button[data-testid="add-button"]') ||
    bar.querySelector('button[data-testid="control-button-heart"]');
  if (direct) return direct;

  const buttons = Array.from(bar.querySelectorAll('button'));
  // Look in the left/track info area for a button with aria-checked or like keywords
  return (
    buttons.find((btn) => {
      const label = getAccessibleLabel(btn);
      return (
        matchesAnyKeyword(label, LIKE_SAVE_KEYWORDS) ||
        matchesAnyKeyword(label, LIKE_REMOVE_KEYWORDS)
      );
    }) || null
  );
}

export function getLikedState(bar) {
  const btn = findLikeButton(bar);
  if (!btn) return null;

  const ariaChecked = btn.getAttribute('aria-checked');
  if (ariaChecked === 'true') return true;
  if (ariaChecked === 'false') return false;

  const ariaPressed = btn.getAttribute('aria-pressed');
  if (ariaPressed === 'true') return true;
  if (ariaPressed === 'false') return false;

  const label = getAccessibleLabel(btn);
  if (matchesAnyKeyword(label, LIKE_REMOVE_KEYWORDS)) return true;
  if (matchesAnyKeyword(label, LIKE_SAVE_KEYWORDS)) return false;

  return null;
}

export function findProgressInput(bar) {
  if (!bar) return null;
  const direct = bar.querySelector('[data-testid="playback-progressbar"] input[type="range"]');
  if (direct) return direct;

  const ranges = Array.from(bar.querySelectorAll('input[type="range"]'));
  const byLabel = ranges.find((el) => matchesAnyKeyword(getAccessibleLabel(el), PROGRESS_KEYWORDS));
  if (byLabel) return byLabel;

  // Progress bar usually has a larger max value (duration in ms or seconds > 10)
  const byMax = ranges.find((el) => Number(el.max) > 10);
  return byMax || null;
}

export function findVolumeInput(bar) {
  if (!bar) return null;
  const direct = bar.querySelector('[data-testid="volume-bar"] input[type="range"]');
  if (direct) return direct;

  const ranges = Array.from(bar.querySelectorAll('input[type="range"]'));
  const byLabel = ranges.find((el) => matchesAnyKeyword(getAccessibleLabel(el), VOLUME_KEYWORDS));
  if (byLabel) return byLabel;

  // Volume slider typically has max <= 1 (0..1) or 100 while distinct from progress bar
  const progress = findProgressInput(bar);
  return ranges.find((el) => el !== progress) || null;
}

export function readPlaybackTimes(bar) {
  if (!bar) return { position: 0, duration: 0, canSeek: false };

  let position = null;
  let duration = null;
  let remaining = null;

  const posEl = bar.querySelector('[data-testid="playback-position"]');
  const durEl = bar.querySelector('[data-testid="playback-duration"]');
  if (posEl) position = parseTimeString(posEl.textContent || '');
  if (durEl) {
    const durText = (durEl.textContent || '').trim();
    const parsedDur = parseTimeString(durText);
    if (durText.startsWith('-')) {
      remaining = parsedDur;
    } else {
      duration = parsedDur;
    }
  }

  // Fallback: scan short text nodes in bar matching MM:SS or H:MM:SS
  if (position === null || (duration === null && remaining === null)) {
    const timeNodes = [];
    const candidates = bar.querySelectorAll('div, span');
    for (const node of candidates) {
      if (node.children.length === 0) {
        const txt = (node.textContent || '').trim();
        if (/^-?\d{1,2}:\d{2}(:\d{2})?$/.test(txt)) {
          const parsed = parseTimeString(txt);
          if (parsed !== null) {
            timeNodes.push({ val: parsed, isNeg: txt.startsWith('-') });
          }
        }
      }
    }
    if (timeNodes.length >= 2) {
      if (position === null) position = timeNodes[0].val;
      const last = timeNodes[timeNodes.length - 1];
      if (last.isNeg) {
        if (remaining === null) remaining = last.val;
      } else if (duration === null) {
        duration = last.val;
      }
    }
  }

  const progressInput = findProgressInput(bar);
  if (progressInput) {
    const maxVal = Number(progressInput.max);
    const curVal = Number(progressInput.value);
    if (Number.isFinite(maxVal) && maxVal > 0 && Number.isFinite(curVal)) {
      // Spotify often uses milliseconds in input[type="range"] max
      const isMs = maxVal > 10000;
      if (duration === null || duration === 0) duration = isMs ? maxVal / 1000 : maxVal;
      if (position === null) position = isMs ? curVal / 1000 : curVal;
    }
  }

  // If Spotify is displaying remaining time (-MM:SS) and progressInput didn't give duration, reconstruct total
  if ((duration === null || duration === 0) && remaining !== null && position !== null) {
    duration = position + remaining;
  }

  return {
    position: position ?? 0,
    duration: duration ?? 0,
    canSeek: Boolean(progressInput || bar.querySelector('[data-testid="playback-progressbar"]')),
  };
}

export function readVolumeState(bar) {
  const input = findVolumeInput(bar);
  if (!input) return { volume: null, isMuted: false, canControlVolume: false };

  const min = Number(input.min) || 0;
  const max = Number(input.max) || 1;
  const val = Number(input.value);
  if (!Number.isFinite(val) || max <= min) {
    return { volume: null, isMuted: false, canControlVolume: true };
  }
  const normalized = clamp((val - min) / (max - min), 0, 1);
  return {
    volume: Number(normalized.toFixed(3)),
    isMuted: normalized === 0,
    canControlVolume: true,
  };
}

export function inferPlayingStateFromDom(bar) {
  const playBtn = findPlayPauseButton(bar);
  if (!playBtn) return null;
  const label = getAccessibleLabel(playBtn);
  // When the button says "Pause", playback is currently active
  if (matchesAnyKeyword(label, PAUSE_KEYWORDS)) return true;
  if (matchesAnyKeyword(label, PLAY_KEYWORDS)) return false;
  return null;
}

/**
 * Set a React-controlled <input type="range"> value reliably and dispatch
 * input + change events so Spotify's player updates immediately.
 */
function setRangeInputValue(input, normalizedRatio) {
  if (!input) return false;
  const min = Number(input.min) || 0;
  const max = Number(input.max) || 1;
  const targetValue = min + clamp(normalizedRatio, 0, 1) * (max - min);

  const nativeSetter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement?.prototype || {},
    'value'
  )?.set;

  if (nativeSetter) {
    nativeSetter.call(input, String(targetValue));
  } else {
    input.value = String(targetValue);
  }

  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}

/**
 * Click along a progress bar track if the range input does not respond alone.
 */
function simulateSliderClick(barElement, ratio) {
  if (!barElement || typeof barElement.getBoundingClientRect !== 'function') return false;
  const rect = barElement.getBoundingClientRect();
  if (!rect || rect.width <= 0) return false;
  const clientX = rect.left + clamp(ratio, 0, 1) * rect.width;
  const clientY = rect.top + rect.height / 2;

  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
    barElement.dispatchEvent(
      new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX,
        clientY,
        button: 0,
      })
    );
  }
  return true;
}

export function executeSpotifyAction(action, payload = {}, root = document) {
  const bar = findNowPlayingBar(root);
  if (!bar) {
    return { ok: false, error: 'Spotify player bar not found' };
  }

  switch (action) {
    case 'PLAY_PAUSE': {
      const btn = findPlayPauseButton(bar);
      if (!btn) return { ok: false, error: 'Play/pause control unavailable' };
      btn.click();
      return { ok: true };
    }
    case 'PLAY': {
      const playing =
        (typeof navigator !== 'undefined' && navigator.mediaSession?.playbackState === 'playing') ||
        inferPlayingStateFromDom(bar) === true;
      if (playing) return { ok: true, noop: true };
      const btn = findPlayPauseButton(bar);
      if (!btn) return { ok: false, error: 'Play control unavailable' };
      btn.click();
      return { ok: true };
    }
    case 'PAUSE': {
      const playing =
        (typeof navigator !== 'undefined' && navigator.mediaSession?.playbackState === 'playing') ||
        inferPlayingStateFromDom(bar) === true;
      if (!playing) return { ok: true, noop: true };
      const btn = findPlayPauseButton(bar);
      if (!btn) return { ok: false, error: 'Pause control unavailable' };
      btn.click();
      return { ok: true };
    }
    case 'NEXT_TRACK': {
      const btn = findNextButton(bar);
      if (!btn) return { ok: false, error: 'Next track control unavailable' };
      btn.click();
      return { ok: true };
    }
    case 'PREVIOUS_TRACK': {
      const btn = findPreviousButton(bar);
      if (!btn) return { ok: false, error: 'Previous track control unavailable' };
      btn.click();
      return { ok: true };
    }
    case 'TOGGLE_LIKE': {
      const btn = findLikeButton(bar);
      if (!btn) return { ok: false, error: 'Like control unavailable' };
      btn.click();
      return { ok: true };
    }
    case 'SET_VOLUME': {
      const vol = clamp(Number(payload.volume), 0, 1);
      const input = findVolumeInput(bar);
      if (!input) return { ok: false, error: 'Volume control unavailable' };
      setRangeInputValue(input, vol);
      const volContainer = bar.querySelector('[data-testid="volume-bar"] [data-testid="progress-bar"]');
      if (volContainer) simulateSliderClick(volContainer, vol);
      return { ok: true, volume: vol };
    }
    case 'SEEK': {
      const { duration } = readPlaybackTimes(bar);
      const targetSec = Number(payload.position);
      if (!Number.isFinite(targetSec) || duration <= 0) {
        return { ok: false, error: 'Seek unavailable for current track' };
      }
      const ratio = clamp(targetSec / duration, 0, 1);
      const input = findProgressInput(bar);
      const barTrack =
        bar.querySelector('[data-testid="playback-progressbar"] [data-testid="progress-bar"]') ||
        bar.querySelector('[data-testid="playback-progressbar"]');
      if (!input && !barTrack) {
        return { ok: false, error: 'Seek bar unavailable' };
      }
      if (input) setRangeInputValue(input, ratio);
      if (barTrack) simulateSliderClick(barTrack, ratio);
      return { ok: true, position: targetSec };
    }
    default:
      return { ok: false, error: `Unsupported action: ${action}` };
  }
}
