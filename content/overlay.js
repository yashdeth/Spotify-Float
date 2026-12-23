/**
 * Mode B: In-Browser Floating Overlay Content Script.
 * Connects to the single authoritative global overlay state in the background
 * service worker so every tab mirrors the exact same overlay seamlessly.
 */
(async () => {
  if (window.__SPOTIFY_FLOAT_OVERLAY_BRIDGE__) return;
  window.__SPOTIFY_FLOAT_OVERLAY_BRIDGE__ = true;

  const HOST_ID = 'spotify-float-overlay-host';
  let constants, messaging, uiModule;

  try {
    [constants, messaging, uiModule] = await Promise.all([
      import(chrome.runtime.getURL('shared/constants.js')),
      import(chrome.runtime.getURL('shared/messaging.js')),
      import(chrome.runtime.getURL('player/player-ui.js')),
    ]);
  } catch (err) {
    console.warn('[Spotify Float] Overlay module load failed:', err);
    return;
  }

  const { MESSAGE_TYPES, PRESENTATION_MODES } = constants;
  const { isValidMessage, sendRuntimeMessage } = messaging;
  const { SpotifyFloatUI } = uiModule;

  let hostEl = null;
  let uiInstance = null;
  let hideOnFullscreen = true;

  function removeDuplicates() {
    const existing = document.querySelectorAll(`#${HOST_ID}`);
    existing.forEach((node) => node.remove());
  }

  function updateFullscreenVisibility() {
    if (!hostEl) return;
    const isFs = Boolean(document.fullscreenElement);
    hostEl.classList.toggle('sf-fullscreen-hidden', Boolean(hideOnFullscreen && isFs));
  }

  async function mountOverlay() {
    if (window.location.hostname === 'open.spotify.com') {
      unmountOverlay();
      return;
    }
    if (uiInstance && hostEl && document.documentElement.contains(hostEl)) {
      // Already mounted — immediately sync to latest global overlay state
      await uiInstance.syncFromGlobal();
      return;
    }

    unmountOverlay();
    removeDuplicates();

    const settingsRes = await sendRuntimeMessage(MESSAGE_TYPES.GET_SETTINGS);
    if (settingsRes?.ok && settingsRes.settings) {
      hideOnFullscreen = settingsRes.settings.hideOnFullscreen !== false;
    }

    hostEl = document.createElement('div');
    hostEl.id = HOST_ID;
    hostEl.setAttribute('data-spotify-float', 'true');

    const shadow = hostEl.attachShadow({ mode: 'open' });

    const overlayCss = document.createElement('link');
    overlayCss.rel = 'stylesheet';
    overlayCss.href = chrome.runtime.getURL('content/overlay.css');

    const playerCss = document.createElement('link');
    playerCss.rel = 'stylesheet';
    playerCss.href = chrome.runtime.getURL('player/player.css');

    const waitStyles = Promise.all([
      new Promise((resolve) => {
        overlayCss.addEventListener('load', resolve, { once: true });
        overlayCss.addEventListener('error', resolve, { once: true });
      }),
      new Promise((resolve) => {
        playerCss.addEventListener('load', resolve, { once: true });
        playerCss.addEventListener('error', resolve, { once: true });
      }),
    ]);

    shadow.appendChild(overlayCss);
    shadow.appendChild(playerCss);

    const mountRoot = document.createElement('div');
    mountRoot.style.width = '100%';
    mountRoot.style.height = '100%';
    shadow.appendChild(mountRoot);

    (document.documentElement || document.body).appendChild(hostEl);
    await waitStyles;

    uiInstance = new SpotifyFloatUI({
      mountEl: mountRoot,
      targetWindow: window,
      mode: PRESENTATION_MODES.OVERLAY,
      onClose: () => {
        unmountOverlay();
        sendRuntimeMessage(MESSAGE_TYPES.CLOSE_FLOATING_PLAYER);
      },
    });

    await uiInstance.init();
    updateFullscreenVisibility();
  }

  function unmountOverlay() {
    if (uiInstance) {
      uiInstance.destroy();
      uiInstance = null;
    }
    if (hostEl && hostEl.parentNode) {
      hostEl.parentNode.removeChild(hostEl);
    }
    hostEl = null;
    removeDuplicates();
  }

  document.addEventListener('fullscreenchange', updateFullscreenVisibility);

  function ensureMountedOnSpa() {
    if (uiInstance && hostEl && !document.documentElement.contains(hostEl)) {
      document.documentElement.appendChild(hostEl);
    }
  }
  window.addEventListener('popstate', ensureMountedOnSpa);

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!isValidMessage(message)) return false;

    if (message.type === MESSAGE_TYPES.MOUNT_OVERLAY) {
      mountOverlay()
        .then(() => sendResponse({ ok: true }))
        .catch((err) => sendResponse({ ok: false, error: err?.message }));
      return true;
    }

    if (message.type === MESSAGE_TYPES.UNMOUNT_OVERLAY) {
      unmountOverlay();
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === MESSAGE_TYPES.SETTINGS_UPDATED && message.payload) {
      hideOnFullscreen = message.payload.hideOnFullscreen !== false;
      updateFullscreenVisibility();
    }

    return false;
  });

  // Self-hydrate immediately on script injection (eliminates executeScript -> sendTabMessage race!)
  try {
    const uiRes = await sendRuntimeMessage(MESSAGE_TYPES.GET_OVERLAY_UI_STATE);
    if (uiRes?.ok && uiRes.overlayActive) {
      await mountOverlay();
    }
  } catch {
    // Ignore
  }
})();
