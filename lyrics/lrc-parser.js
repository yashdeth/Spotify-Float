/**
 * Robust LRC parser and active-line synchronization helper.
 * Supports:
 *  - [mm:ss.xx], [mm:ss.xxx], [mm:ss]
 *  - Multiple timestamps per line: [00:12.40][01:05.20]Chorus line
 *  - [offset:ms] global shift tag
 *  - Repeated lines and empty instrumental cues
 *  - Unsynchronized plain lyrics fallback (explicitly marked synced: false)
 */

const TIMESTAMP_GLOBAL_RE = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const OFFSET_RE = /^\[offset:\s*([+-]?\d+)\s*\]$/i;
const META_TAG_RE = /^\[(ar|ti|al|au|by|length|re|ve):.*\]$/i;

export function parseLrc(lrcText) {
  if (typeof lrcText !== 'string' || !lrcText.trim()) {
    return { synced: false, lines: [], offsetMs: 0 };
  }

  const rawLines = lrcText.replace(/\r\n?/g, '\n').split('\n');
  let offsetMs = 0;
  const timedLines = [];

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const offsetMatch = trimmed.match(OFFSET_RE);
    if (offsetMatch) {
      const parsedOffset = Number(offsetMatch[1]);
      if (Number.isFinite(parsedOffset)) offsetMs = parsedOffset;
      continue;
    }

    if (META_TAG_RE.test(trimmed)) {
      continue;
    }

    TIMESTAMP_GLOBAL_RE.lastIndex = 0;
    const timestamps = [];
    let match;
    while ((match = TIMESTAMP_GLOBAL_RE.exec(trimmed)) !== null) {
      const minutes = Number(match[1]);
      const seconds = Number(match[2]);
      const fracRaw = match[3] || '0';
      // Normalize fractional digits: .4 -> 0.400, .40 -> 0.400, .405 -> 0.405
      const fracSeconds =
        fracRaw.length === 1
          ? Number(fracRaw) / 10
          : fracRaw.length === 2
          ? Number(fracRaw) / 100
          : Number(fracRaw.slice(0, 3)) / 1000;
      const timeSec = minutes * 60 + seconds + fracSeconds;
      if (Number.isFinite(timeSec) && timeSec >= 0) {
        timestamps.push(timeSec);
      }
    }

    if (timestamps.length === 0) continue;

    const lyricText = trimmed.replace(TIMESTAMP_GLOBAL_RE, '').trim();
    for (const time of timestamps) {
      timedLines.push({
        time,
        text: lyricText,
      });
    }
  }

  if (timedLines.length === 0) {
    return { synced: false, lines: [], offsetMs };
  }

  // Apply global [offset:ms] uniformly regardless of where the tag appeared
  if (offsetMs !== 0) {
    for (const item of timedLines) {
      item.time = Math.max(0, Number((item.time + offsetMs / 1000).toFixed(3)));
    }
  } else {
    for (const item of timedLines) {
      item.time = Math.max(0, Number(item.time.toFixed(3)));
    }
  }

  // Stable sort by timestamp ascending
  timedLines.sort((a, b) => a.time - b.time);

  // Filter out leading/trailing empty cues while preserving mid-song instrumental breaks
  const cleaned = [];
  for (let i = 0; i < timedLines.length; i++) {
    const item = timedLines[i];
    if (!item.text) {
      // Collapse consecutive empty cues into one subtle instrumental break
      if (cleaned.length > 0 && cleaned[cleaned.length - 1].text !== '♪') {
        cleaned.push({ time: item.time, text: '♪' });
      }
    } else {
      cleaned.push(item);
    }
  }
  while (cleaned.length > 0 && cleaned[cleaned.length - 1].text === '♪') {
    cleaned.pop();
  }

  return {
    synced: true,
    lines: cleaned,
    offsetMs,
  };
}

export function parsePlainLyrics(plainText) {
  if (typeof plainText !== 'string' || !plainText.trim()) {
    return { synced: false, lines: [] };
  }
  const lines = plainText
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((text) => ({ time: null, text }));
  return { synced: false, lines };
}

/**
 * Find the active lyric line index for a given playback position (in seconds)
 * using binary search. Returns -1 if before the first lyric or unsynced.
 */
export function findActiveLyricIndex(lines, positionSec) {
  if (!Array.isArray(lines) || lines.length === 0) return -1;
  if (typeof positionSec !== 'number' || !Number.isFinite(positionSec) || positionSec < 0) {
    return -1;
  }
  if (typeof lines[0].time !== 'number') return -1;

  // Small 80ms lead compensation makes visual transitions feel crisp
  const target = positionSec + 0.08;
  if (target < lines[0].time) return -1;

  let low = 0;
  let high = lines.length - 1;
  let best = 0;

  while (low <= high) {
    const mid = (low + high) >> 1;
    const t = lines[mid].time;
    if (t <= target) {
      best = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  // If multiple identical timestamps exist, advance to the last one at that exact timestamp
  while (best + 1 < lines.length && lines[best + 1].time <= target) {
    best++;
  }
  return best;
}
