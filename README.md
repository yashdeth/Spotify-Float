# Spotify Float

A lightweight, Manifest V3 Chrome extension that adds a glassmorphism floating music player with compact synchronized lyrics for **Spotify Web Player** (`https://open.spotify.com/`), without requiring Spotify developer API credentials or OAuth.

---

## Features

- **Two Presentation Modes (Shared State & UI Engine)**
  - **Desktop Floating Mode (Document Picture-in-Picture)**: Opens a separate always-on-top Picture-in-Picture window that stays visible as you switch Chrome tabs.
  - **In-Browser Floating Overlay**: Injects a Shadow DOM-isolated floating widget directly onto normal `http://` and `https://` webpages without breaking page clicks or leaking styles.
- **Zero-API Spotify Web Player Integration**: Reads playback metadata via `navigator.mediaSession` with multi-fallback, language-resilient DOM extraction and controls (Play/Pause, Previous, Next, Seek, Volume, Like/Save, and multi-tab arbitration).
- **True Minimize & Restore**: Collapses to a compact draggable album-art orb (`64–80px`) while preserving saved expanded dimensions separately.
- **Compact Synchronized Lyrics Panel**:
  - Hidden by default — opens only when you click the **Lyrics** button, keeping the main player intact.
  - **Priority 1**: Reads Spotify's visible native lyrics interface when open.
  - **Priority 2**: Falls back to [LRCLIB](https://lrclib.net/) (`/api/get` then `/api/search` with variant-aware scoring that rejects live/instrumental/duration mismatches).
  - Frame-smooth `requestAnimationFrame` timestamp interpolation, auto-scroll, font-size/spacing/alignment controls, compact takeover mode, and stale-response cancellation.
- **Smart Features**: Smart edge snapping, auto-hide after inactivity with hover-to-reveal, configurable keyboard shortcuts, 4 glassmorphism themes + custom accent + opacity slider, dynamic album-art ambient gradient, persistent `chrome.alarms` sleep timer (pauses only active playback), local recently played history, and visible queue preview when available.

---

## Installation (Chrome Developer Mode)

1. Download and unzip `spotify-float.zip` to a permanent folder on your computer.
2. Open Google Chrome and navigate to `chrome://extensions/`.
3. Enable **Developer mode** using the toggle in the top-right corner.
4. Click **Load unpacked** and select the extracted `spotify-float` folder (the directory containing `manifest.json`).
5. Pin **Spotify Float** to your Chrome toolbar for quick access.

---

## How to Use

### 1. Open Spotify Web Player
Open [https://open.spotify.com/](https://open.spotify.com/), sign in to your Spotify account, and start playing a track.

### 2. Launch the Floating Player
Click the **Spotify Float** icon in the Chrome toolbar:
- **Desktop PiP Mode (Default)**: Click **Launch Desktop PiP Player**. This opens the lightweight Spotify Float host tab — click **Launch Floating Player** inside that tab to open the Document Picture-in-Picture window. Keep the host tab open in the background while browsing other tabs.
- **Browser Overlay Mode**: Switch the mode toggle to **Browser Overlay** and click **Show Browser Overlay Here** to display the floating widget on the current webpage. To automatically show the overlay across all websites as you switch tabs, enable **Auto-display browser overlay across all supported websites** in Settings (which requests Chrome's optional `http://*/*` and `https://*/*` host permission).

### 3. Use the Compact Lyrics Panel
- Click the **Lyrics** button in the floating player (or press `Ctrl + Shift + L`).
- Adjust font size with `A-` / `A+`, or resize the player window for a larger or ultra-compact lyrics view.
- Closing the lyrics view returns cleanly to the full artwork banner without closing the player.

### 4. Configure Settings
Click the gear icon in the floating player or popup (or right-click the extension icon → **Options**) to customize themes, opacity, border radius, reduced motion, default dimensions, edge snapping, auto-hide, lyrics typography, keyboard shortcuts, and the sleep timer.

---

## Troubleshooting

- **Player shows "Spotify Web Player not detected"**: Ensure `https://open.spotify.com/` is open in a Chrome tab and refresh the Spotify tab once after installing or reloading the extension.
- **Document PiP window closes immediately**: Chrome ties a Document Picture-in-Picture window's lifetime to its opener tab. Keep the `Spotify Float — Desktop PiP` host tab open in the background (it uses minimal memory).
- **Browser Overlay doesn't appear on a page**: Chrome blocks content scripts on restricted browser surfaces (`chrome://`, `chrome-extension://`, Chrome Web Store, and local PDF viewers). Use Desktop PiP mode on those pages.
- **Lyrics show "Lyrics unavailable"**: Either Spotify's native lyrics panel is not open and LRCLIB does not have a confident match for that track/version, or LRCLIB fallback is disabled in Settings. Click **Retry** or open Spotify's built-in lyrics view.
- **Like button is disabled**: Spotify's DOM did not expose a reliable liked/saved state for the current item (e.g., podcasts or layout changes). Spotify Float intentionally shows an unavailable state rather than guessing.

---

## Known Limitations

- **Single Document PiP Window**: Chrome permits only one Document Picture-in-Picture window per opener tab; therefore, the main player and compact lyrics panel live inside the same PiP window rather than two independent OS windows.
- **Document PiP Window Controls & Fullscreen**: Operating-system window snapping, minimum PiP window dimensions, and OS-level fullscreen layering are controlled by Chrome and your OS and cannot be overridden by extensions.
- **Audio Visualizer Omitted**: Spotify Web Player streams DRM-protected audio via EME. Accessing real audio waveform data without invasive `tabCapture` audio re-routing is not possible, so no fake visualizer is included.
- **Queue Preview**: Spotify Web Player only renders upcoming queue tracks in the DOM when Spotify's Queue panel is open. When closed, Spotify Float honestly reports that queue preview is unavailable rather than fabricating tracks.
- **External Fallback Service**: When Spotify's native lyrics panel is not open and fallback is enabled, track title, artist, album, and duration are queried over HTTPS against the public [LRCLIB](https://lrclib.net/) API. No Spotify credentials, cookies, or personal user data are ever collected or transmitted.
