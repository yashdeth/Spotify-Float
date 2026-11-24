import { MESSAGE_TYPES } from './constants.js';

const VALID_TYPES = new Set(Object.values(MESSAGE_TYPES));

export function isValidMessage(message) {
  return Boolean(
    message &&
      typeof message === 'object' &&
      typeof message.type === 'string' &&
      VALID_TYPES.has(message.type)
  );
}

export function createMessage(type, payload = {}) {
  return {
    type,
    payload,
    sentAt: Date.now(),
  };
}

/**
 * Safe wrapper around chrome.runtime.sendMessage that gracefully handles
 * disconnected contexts, unloaded extensions, and missing receivers.
 */
export async function sendRuntimeMessage(type, payload = {}) {
  if (typeof chrome === 'undefined' || !chrome.runtime?.id) {
    return { ok: false, error: 'Extension context unavailable' };
  }
  try {
    const response = await chrome.runtime.sendMessage(createMessage(type, payload));
    return response ?? { ok: true };
  } catch (err) {
    const msg = err?.message || String(err);
    return { ok: false, error: msg };
  }
}

/**
 * Safe wrapper around chrome.tabs.sendMessage.
 */
export async function sendTabMessage(tabId, type, payload = {}) {
  if (typeof chrome === 'undefined' || !chrome.tabs?.sendMessage || typeof tabId !== 'number') {
    return { ok: false, error: 'Tab messaging unavailable' };
  }
  try {
    const response = await chrome.tabs.sendMessage(tabId, createMessage(type, payload));
    return response ?? { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}
