/**
 * LRCLIB fallback lyrics provider (https://lrclib.net/docs).
 * Uses /api/get first when full metadata is present, then falls back to /api/search
 * with strict variant-aware scoring so mismatched recordings are never displayed.
 */
import { EXTENSION_NAME, EXTENSION_VERSION } from '../shared/constants.js';
import { normalizeText } from '../shared/utils.js';
import { parseLrc, parsePlainLyrics } from './lrc-parser.js';

const LRCLIB_BASE = 'https://lrclib.net/api';

const VARIANT_FLAGS = [
  { key: 'live', re: /\b(live|en vivo|unplugged|concert|session|bbc radio)\b/i },
  { key: 'acoustic', re: /\b(acoustic|acustico|stripped)\b/i },
  { key: 'instrumental', re: /\b(instrumental|karaoke|backing track)\b/i },
  { key: 'remix', re: /\b(remix|mix|club edit|dub|mashup|vip)\b/i },
  { key: 'sped_slowed', re: /\b(sped up|slowed|reverb|nightcore|8d)\b/i },
  { key: 'remastered', re: /\b(remaster|remastered)\b/i },
  { key: 'demo', re: /\b(demo|rough mix)\b/i },
];

export function extractVariantFlags(text) {
  const flags = new Set();
  if (typeof text !== 'string') return flags;
  for (const { key, re } of VARIANT_FLAGS) {
    if (re.test(text)) flags.add(key);
  }
  return flags;
}

/**
 * Strip common parenthetical / hyphenated edition tags for core title comparison.
 */
export function stripEditionTags(title) {
  if (typeof title !== 'string') return '';
  return title
    .replace(
      /\s*[\(\[][^\)\]]*(remaster|live|feat\.?|ft\.?|with\s|from\s|version|edit|explicit|clean|deluxe|bonus|mono|stereo|single|album|soundtrack|anniversary)[^\)\]]*[\)\]]/gi,
      ''
    )
    .replace(
      /\s*-\s*(remaster(ed)?(\s*\d{4})?|live.*|radio edit|single version|acoustic|explicit|clean|mono|stereo|from\s.*|soundtrack.*|\d{4}\s+mix.*|bonus track.*).*$/i,
      ''
    )
    .replace(/\s+(feat\.?|ft\.?|featuring)\s+.*$/i, '')
    .trim();
}

export function tokenSimilarity(a, b) {
  const normA = normalizeText(a);
  const normB = normalizeText(b);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;
  if (normA.includes(normB) || normB.includes(normA)) {
    const ratio = Math.min(normA.length, normB.length) / Math.max(normA.length, normB.length);
    return 0.72 + 0.28 * ratio;
  }

  const tokensA = new Set(normA.split(' ').filter(Boolean));
  const tokensB = new Set(normB.split(' ').filter(Boolean));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let overlap = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) overlap++;
  }
  return (2 * overlap) / (tokensA.size + tokensB.size);
}

/**
 * Score an LRCLIB candidate against the target track.
 * Returns { score, rejected, reason }.
 */
export function scoreCandidate(target, candidate) {
  if (!candidate || typeof candidate !== 'object') {
    return { score: -1, rejected: true, reason: 'Invalid candidate' };
  }

  const hasSynced = typeof candidate.syncedLyrics === 'string' && candidate.syncedLyrics.trim().length > 0;
  const hasPlain = typeof candidate.plainLyrics === 'string' && candidate.plainLyrics.trim().length > 0;
  if (!hasSynced && !hasPlain) {
    return { score: -1, rejected: true, reason: 'No lyrics content' };
  }

  const targetCoreTitle = stripEditionTags(target.title || '');
  const candCoreTitle = stripEditionTags(candidate.trackName || candidate.name || '');

  const titleSimFull = tokenSimilarity(target.title || '', candidate.trackName || candidate.name || '');
  const titleSimCore = tokenSimilarity(targetCoreTitle, candCoreTitle);
  const titleSim = Math.max(titleSimFull, titleSimCore);

  // Split multi-artist strings ("Artist A, Artist B") and compare primary + full
  const targetArtists = (target.artist || '').split(/,|&|feat\.?|ft\.?/i).map((s) => s.trim()).filter(Boolean);
  const candArtists = (candidate.artistName || '').split(/,|&|feat\.?|ft\.?/i).map((s) => s.trim()).filter(Boolean);
  let artistSim = tokenSimilarity(target.artist || '', candidate.artistName || '');
  if (targetArtists.length > 0 && candArtists.length > 0) {
    const primarySim = tokenSimilarity(targetArtists[0], candArtists[0]);
    artistSim = Math.max(artistSim, primarySim);
  }

  // Hard reject clearly unrelated title or artist
  if (titleSim < 0.55) {
    return { score: 0, rejected: true, reason: `Title mismatch (${titleSim.toFixed(2)})` };
  }
  if (artistSim < 0.45) {
    return { score: 0, rejected: true, reason: `Artist mismatch (${artistSim.toFixed(2)})` };
  }

  // Variant conflict check (live, acoustic, instrumental, remix, sped_slowed, demo)
  const targetFlags = extractVariantFlags(`${target.title || ''} ${target.album || ''}`);
  const candFlags = extractVariantFlags(`${candidate.trackName || ''} ${candidate.albumName || ''}`);

  let variantPenalty = 0;
  for (const critical of ['instrumental', 'live', 'acoustic', 'remix', 'sped_slowed', 'demo']) {
    const tHas = targetFlags.has(critical);
    const cHas = candFlags.has(critical);
    if (tHas !== cHas) {
      // Instrumental mismatch is an automatic reject (cannot show vocal lyrics for instrumental)
      if (critical === 'instrumental') {
        return { score: 0, rejected: true, reason: 'Instrumental/vocal mismatch' };
      }
      variantPenalty += 0.28;
    }
  }
  if (candidate.instrumental === true && !targetFlags.has('instrumental')) {
    return { score: 0, rejected: true, reason: 'Candidate marked instrumental' };
  }

  // Duration comparison
  let durationScore = 0.5;
  const targetDur = Number(target.duration);
  const candDur = Number(candidate.duration);
  if (Number.isFinite(targetDur) && targetDur > 0 && Number.isFinite(candDur) && candDur > 0) {
    const delta = Math.abs(targetDur - candDur);
    if (delta > 30) {
      return { score: 0, rejected: true, reason: `Duration mismatch (${delta.toFixed(1)}s)` };
    }
    if (delta <= 2) durationScore = 1.0;
    else if (delta <= 5) durationScore = 0.85;
    else if (delta <= 10) durationScore = 0.65;
    else if (delta <= 18) durationScore = 0.35;
    else durationScore = 0.1;
  }

  // Album bonus (mild, since singles vs. compilations differ)
  let albumBonus = 0;
  if (target.album && candidate.albumName) {
    const albumSim = tokenSimilarity(target.album, candidate.albumName);
    if (albumSim >= 0.7) albumBonus = 0.08;
  }

  // Prefer synchronized lyrics and fuller lyric transcripts over tiny 1-paragraph stubs
  const syncedLineCount = hasSynced ? candidate.syncedLyrics.trim().split('\n').length : 0;
  const plainLineCount = hasPlain ? candidate.plainLyrics.trim().split('\n').length : 0;
  const maxLines = Math.max(syncedLineCount, plainLineCount);
  const syncedBonus = hasSynced && syncedLineCount >= 4 ? 0.14 : hasSynced ? 0.05 : 0;
  const stubPenalty = maxLines < 4 ? 0.25 : 0;

  const score =
    titleSim * 0.42 +
    artistSim * 0.32 +
    durationScore * 0.16 +
    albumBonus +
    syncedBonus -
    variantPenalty -
    stubPenalty;

  if (score < 0.62) {
    return { score, rejected: true, reason: `Score below threshold (${score.toFixed(2)})` };
  }

  return { score, rejected: false, reason: null };
}

export function selectBestCandidate(target, candidates) {
  if (!Array.isArray(candidates) || candidates.length === 0) return null;
  let best = null;
  let bestScore = -Infinity;

  for (const cand of candidates) {
    const evaluation = scoreCandidate(target, cand);
    if (!evaluation.rejected && evaluation.score > bestScore) {
      best = cand;
      bestScore = evaluation.score;
    }
  }
  return best;
}

function formatResult(candidate) {
  if (!candidate) return null;
  if (typeof candidate.syncedLyrics === 'string' && candidate.syncedLyrics.trim()) {
    const parsed = parseLrc(candidate.syncedLyrics);
    if (parsed.synced && parsed.lines.length > 0) {
      return {
        source: 'lrclib',
        synced: true,
        lines: parsed.lines,
        matchedTrack: candidate.trackName || '',
        matchedArtist: candidate.artistName || '',
      };
    }
  }
  if (typeof candidate.plainLyrics === 'string' && candidate.plainLyrics.trim()) {
    const parsed = parsePlainLyrics(candidate.plainLyrics);
    if (parsed.lines.length > 0) {
      return {
        source: 'lrclib',
        synced: false,
        lines: parsed.lines,
        matchedTrack: candidate.trackName || '',
        matchedArtist: candidate.artistName || '',
      };
    }
  }
  return null;
}

async function fetchJson(url, signal, fetchImpl = fetch) {
  const response = await fetchImpl(url, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'X-Client': `${EXTENSION_NAME}/${EXTENSION_VERSION}`,
    },
    signal,
  });
  if (response.status === 404) return { notFound: true, data: null };
  if (!response.ok) {
    throw new Error(`LRCLIB HTTP ${response.status}`);
  }
  const data = await response.json();
  return { notFound: false, data };
}

/**
 * Fetch best matching lyrics from LRCLIB for a track.
 * Uses /api/get first when title + artist + album + duration are available,
 * then falls back to /api/search with strict candidate scoring.
 */
export async function fetchFromLrclib(track, { signal, fetchImpl = fetch } = {}) {
  const title = (track?.title || '').trim();
  const artist = (track?.artist || '').trim();
  const album = (track?.album || '').trim();
  const duration = Math.round(Number(track?.duration) || 0);

  if (!title || !artist) {
    return null;
  }

  // Step 1: Exact lookup via /api/get when full identifying fields are available
  if (album && duration > 0) {
    const getParams = new URLSearchParams({
      track_name: title,
      artist_name: artist,
      album_name: album,
      duration: String(duration),
    });
    try {
      const exactRes = await fetchJson(`${LRCLIB_BASE}/get?${getParams.toString()}`, signal, fetchImpl);
      if (!exactRes.notFound && exactRes.data) {
        const evalRes = scoreCandidate(track, exactRes.data);
        if (!evalRes.rejected) {
          const formatted = formatResult(exactRes.data);
          if (formatted) return formatted;
        }
      }
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      // Fall through to /api/search if /api/get fails transiently
    }
  }

  // Step 2: Fallback to /api/search with cleaned title + artist variants
  const primaryArtist = artist.split(/,|&|·|\/|feat\.?|ft\.?/i)[0].trim() || artist;
  const coreTitle = stripEditionTags(title) || title;

  const searchQueries = [];
  if (artist !== primaryArtist) {
    searchQueries.push(new URLSearchParams({ track_name: coreTitle, artist_name: artist }));
  }
  searchQueries.push(new URLSearchParams({ track_name: coreTitle, artist_name: primaryArtist }));
  searchQueries.push(new URLSearchParams({ q: `${coreTitle} ${primaryArtist}` }));

  for (const params of searchQueries) {
    try {
      const searchRes = await fetchJson(`${LRCLIB_BASE}/search?${params.toString()}`, signal, fetchImpl);
      if (Array.isArray(searchRes.data) && searchRes.data.length > 0) {
        const best = selectBestCandidate(track, searchRes.data);
        if (best) return formatResult(best);
      }
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      throw err;
    }
  }

  return null;
}
