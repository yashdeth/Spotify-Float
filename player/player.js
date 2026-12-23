/**
 * Mode A: Document Picture-in-Picture Host Controller.
 * Launches a single compact Document PiP window from a valid user gesture,
 * shrinks the PiP window down around the circular orb on minimize,
 * restores the saved expanded dimensions on tap, and persists user resizes.
 */
import { MESSAGE_TYPES, PRESENTATION_MODES } from '../shared/constants.js';
import { sendRuntimeMessage } from '../shared/messaging.js';
import { getGeometry, saveGeometryDebounced } from '../shared/storage.js';
import { clamp, debounce } from '../shared/utils.js';
import { SpotifyFloatUI } from './player-ui.js';

const launchBtn = document.getElementById('launchPipBtn');
const switchOverlayBtn = document.getElementById('switchOverlayBtn');
const openOptionsBtn = document.getElementById('openOptionsBtn');
const hostStatus = document.getElementById('hostStatus');
const hostDescription = document.getElementById('hostDescription');

let pipWindow = null;
let pipUi = null;
let savedExpandedOuter = { width: 300, height: 320 };
let isCurrentlyMinimized = false;

function isDocumentPipSupported() {
  return Boolean(
    typeof window !== 'undefined' &&
      'documentPictureInPicture' in window &&
      typeof window.documentPictureInPicture?.requestWindow === 'function'
  );
}

function updateSupportUi() {
  if (!isDocumentPipSupported()) {
    launchBtn.disabled = true;
    launchBtn.textContent = 'Document PiP Unsupported';
    hostDescription.textContent =
      'Your version of Chrome does not support the Document Picture-in-Picture API. Switch to Browser Overlay mode to use the floating player on normal webpages.';
    hostStatus.textContent = 'Chrome 116+ desktop is required for Document PiP.';
  }
}

async function openPipWindow() {
  if (!isDocumentPipSupported()) {
    hostStatus.textContent = 'Document Picture-in-Picture is not supported in this browser.';
    return;
  }

  // Prevent duplicate PiP windows
  if (pipWindow && !pipWindow.closed) {
    try {
      pipWindow.focus();
      hostStatus.textContent = 'Floating player is already open.';
      return;
    } catch {
      cleanupPip();
    }
  }

  try {
    const geo = await getGeometry();
    const width = clamp(geo.expanded?.width || 300, 210, 540);
    const height = clamp(geo.expanded?.height || 320, 100, 680);

    pipWindow = await window.documentPictureInPicture.requestWindow({
      width,
      height,
    });

    savedExpandedOuter = {
      width: pipWindow.outerWidth || width,
      height: pipWindow.outerHeight || height,
    };
    isCurrentlyMinimized = false;

    const pipDoc = pipWindow.document;
    pipDoc.title = 'Spotify Float';

    const baseStyle = pipDoc.createElement('style');
    baseStyle.textContent = `
      html, body {
        margin: 0;
        padding: 0;
        width: 100%;
        height: 100%;
        overflow: hidden;
        background: #0c1210;
      }
    `;
    pipDoc.head.appendChild(baseStyle);

    const link = pipDoc.createElement('link');
    link.rel = 'stylesheet';
    link.href = chrome.runtime.getURL('player/player.css');
    pipDoc.head.appendChild(link);

    const mount = pipDoc.createElement('div');
    mount.style.width = '100%';
    mount.style.height = '100%';
    pipDoc.body.appendChild(mount);

    pipUi = new SpotifyFloatUI({
      mountEl: mount,
      targetWindow: pipWindow,
      mode: PRESENTATION_MODES.PIP,
      onClose: () => {
        if (pipWindow && !pipWindow.closed) {
          pipWindow.close();
        }
      },
      onMinimizeChange: (minimized) => {
        if (!pipWindow || pipWindow.closed) return;
        isCurrentlyMinimized = minimized;
        try {
          if (minimized) {
            // Capture current expanded outer dimensions before shrinking
            if (pipWindow.outerWidth >= 180 && pipWindow.outerHeight >= 100) {
              savedExpandedOuter = {
                width: pipWindow.outerWidth,
                height: pipWindow.outerHeight,
              };
            }
            // Shrink PiP window down as small as Chrome/OS allows around the circular orb
            pipWindow.resizeTo(116, 116);
          } else {
            // Restore saved expanded PiP window dimensions
            pipWindow.resizeTo(savedExpandedOuter.width, savedExpandedOuter.height);
          }
        } catch {
          // Some OS window managers clamp or ignore resizeTo; UI still collapses cleanly
        }
      },
    });

    // Save user's preferred expanded PiP dimensions whenever resized (only while not minimized)
    const onPipResize = debounce(async () => {
      if (!pipWindow || pipWindow.closed || isCurrentlyMinimized) return;
      if (pipWindow.innerWidth >= 180 && pipWindow.innerHeight >= 140) {
        savedExpandedOuter = {
          width: pipWindow.outerWidth || pipWindow.innerWidth,
          height: pipWindow.outerHeight || pipWindow.innerHeight,
        };
        const latestGeo = await getGeometry();
        latestGeo.expanded.width = clamp(Math.round(pipWindow.innerWidth), 210, 540);
        latestGeo.expanded.height = clamp(Math.round(pipWindow.innerHeight), 100, 680);
        saveGeometryDebounced(latestGeo);
      }
    }, 400);
    pipWindow.addEventListener('resize', onPipResize);

    await pipUi.init();

    launchBtn.textContent = 'Focus Floating Player';
    hostStatus.textContent = 'Floating player active. Keep this tab open while browsing other tabs.';

    pipWindow.addEventListener('pagehide', () => {
      onPipResize.cancel();
      cleanupPip();
    });
  } catch (err) {
    hostStatus.textContent = `Could not open floating window: ${err?.message || 'Permission or gesture required.'}`;
    cleanupPip();
  }
}

function cleanupPip() {
  if (pipUi) {
    pipUi.destroy();
    pipUi = null;
  }
  pipWindow = null;
  isCurrentlyMinimized = false;
  if (isDocumentPipSupported()) {
    launchBtn.textContent = 'Launch Floating Player';
    hostStatus.textContent = 'Floating window closed. Click Launch to reopen anytime.';
  }
}

launchBtn.addEventListener('click', () => {
  openPipWindow();
});

switchOverlayBtn.addEventListener('click', async () => {
  if (pipWindow && !pipWindow.closed) {
    pipWindow.close();
  }
  await sendRuntimeMessage(MESSAGE_TYPES.SWITCH_MODE, {
    mode: PRESENTATION_MODES.OVERLAY,
    launch: false,
  });
  hostStatus.textContent = 'Switched to Browser Overlay mode. Open any webpage and click Spotify Float in the toolbar.';
});

openOptionsBtn.addEventListener('click', () => {
  sendRuntimeMessage(MESSAGE_TYPES.OPEN_OPTIONS);
});

window.addEventListener('beforeunload', () => {
  if (pipWindow && !pipWindow.closed) {
    pipWindow.close();
  }
  cleanupPip();
});

updateSupportUi();
