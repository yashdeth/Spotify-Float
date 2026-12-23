import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildTrackKey,
  computeSnappedPosition,
  formatTime,
  isSafeImageUrl,
  normalizeText,
  parseTimeString,
} from '../shared/utils.js';
import { findActiveLyricIndex, parseLrc, parsePlainLyrics } from '../lyrics/lrc-parser.js';
import { fetchFromLrclib, scoreCandidate, selectBestCandidate } from '../lyrics/lrclib.js';
import { LyricsCoordinator } from '../lyrics/lyrics.js';
import { StateManager } from '../shared/state-manager.js';
import { readPlaybackTimes } from '../shared/spotify-controls.js';
import { LYRICS_STATUS } from '../shared/constants.js';

test('normalizeText & buildTrackKey preserve non-Latin scripts', () => {
  assert.equal(normalizeText('夜に駆ける'), '夜に駆ける');
  assert.equal(normalizeText('Café & Déjà Vu!'), 'cafe and deja vu');

  const key1 = buildTrackKey('夜に駆ける', 'YOASOBI');
  const key2 = buildTrackKey('アイドル', 'YOASOBI');
  assert.equal(key1, '夜に駆ける|yoasobi');
  assert.notEqual(key1, key2);

  const bothNonLatin = buildTrackKey('夜に駆ける', '幾田りら');
  assert.equal(bothNonLatin, '夜に駆ける|幾田りら');
});

test('time and URL helpers', () => {
  assert.equal(formatTime(65), '1:05');
  assert.equal(formatTime(3665), '1:01:05');
  assert.equal(parseTimeString('03:42'), 222);
  assert.equal(parseTimeString('-01:15'), 75);
  assert.equal(isSafeImageUrl('https://i.scdn.co/image/abc'), true);
  assert.equal(isSafeImageUrl('javascript:alert(1)'), false);

  const snap = computeSnappedPosition(18, 20, 300, 320, 1280, 720, 24, 14);
  assert.deepEqual(snap, { x: 14, y: 14, snapped: true });
});

test('parseLrc collapses consecutive empty cues and applies offset anywhere', () => {
  const lrc = [
    '[00:10.00]First line',
    '[00:15.00]',
    '[00:18.00]',
    '[00:22.00][00:40.00]Chorus',
    '[offset:500]',
  ].join('\n');

  const parsed = parseLrc(lrc);
  assert.equal(parsed.synced, true);
  assert.equal(parsed.offsetMs, 500);
  assert.deepEqual(
    parsed.lines.map((l) => l.text),
    ['First line', '♪', 'Chorus', 'Chorus']
  );
  assert.equal(parsed.lines[0].time, 10.5);

  assert.equal(findActiveLyricIndex(parsed.lines, 10.0), -1);
  assert.equal(findActiveLyricIndex(parsed.lines, 10.5), 0);
  assert.equal(findActiveLyricIndex(parsed.lines, 22.5), 2);
});

test('parsePlainLyrics returns unsynced lines', () => {
  const res = parsePlainLyrics('Line one\n\nLine two\n');
  assert.equal(res.synced, false);
  assert.equal(res.lines.length, 2);
});

test('lrclib scoring handles non-Latin tracks and rejects instrumental/duration mismatches', () => {
  const target = {
    title: '夜に駆ける',
    artist: 'YOASOBI',
    album: 'THE BOOK',
    duration: 258,
  };
  const good = {
    trackName: '夜に駆ける',
    artistName: 'YOASOBI',
    albumName: 'THE BOOK',
    duration: 258,
    syncedLyrics: '[00:10.00]沈むように溶けてゆくように',
  };
  const instrumental = {
    ...good,
    trackName: '夜に駆ける - Instrumental',
    instrumental: true,
  };
  const wrongDuration = {
    ...good,
    duration: 120,
  };

  assert.equal(scoreCandidate(target, good).rejected, false);
  assert.equal(scoreCandidate(target, instrumental).rejected, true);
  assert.equal(scoreCandidate(target, wrongDuration).rejected, true);
  assert.equal(selectBestCandidate(target, [instrumental, wrongDuration, good]), good);
});

test('LyricsCoordinator deduplicates in-flight requests and handles native clear', async () => {
  let fetchCalls = 0;
  const mockFetch = async () => {
    fetchCalls += 1;
    await new Promise((r) => setTimeout(r, 20));
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          trackName: 'Song A',
          artistName: 'Artist A',
          albumName: 'Album A',
          duration: 200,
          syncedLyrics: '[00:05.00]Hello world',
        };
      },
    };
  };

  const coord = new LyricsCoordinator({ fetchImpl: mockFetch });
  const track = {
    trackKey: 'song a|artist a|200',
    title: 'Song A',
    artist: 'Artist A',
    album: 'Album A',
    duration: 200,
  };

  const [r1, r2] = await Promise.all([
    coord.resolveLyrics(track),
    coord.resolveLyrics(track),
  ]);
  assert.equal(fetchCalls, 1);
  assert.equal(r1.status, LYRICS_STATUS.SYNCED);
  assert.equal(r2.status, LYRICS_STATUS.SYNCED);

  // Native lyrics take priority, and clearing them allows LRCLIB fallback again
  coord.cancelInFlight('song b|artist b|180');
  const native = coord.ingestSpotifyNativeLyrics('song b|artist b|180', ['Line 1'], 0);
  assert.equal(native.status, LYRICS_STATUS.SPOTIFY_NATIVE);
  assert.equal(await coord.resolveLyrics({ trackKey: 'song b|artist b|180', title: 'Song B', artist: 'Artist B' }), null);

  coord.clearSpotifyNativeLyrics('song b|artist b|180');
  const fallback = await coord.resolveLyrics({
    trackKey: 'song b|artist b|180',
    title: 'Song A',
    artist: 'Artist A',
    album: 'Album A',
    duration: 200,
  });
  assert.equal(fallback.status, LYRICS_STATUS.SYNCED);
});

test('StateManager arbitrates multi-tab playback and rejects stale timestamps', () => {
  const sm = new StateManager();
  const r1 = sm.ingestSpotifyTabUpdate(1, {
    title: 'Track 1',
    artist: 'Artist 1',
    duration: 200,
    isPlaying: false,
    updatedAt: 1000,
  });
  assert.equal(r1.accepted, true);
  assert.equal(sm.getState().activeTabId, 1);

  // Playing tab 2 takes priority over paused tab 1
  const r2 = sm.ingestSpotifyTabUpdate(2, {
    title: 'Track 2',
    artist: 'Artist 2',
    duration: 180,
    isPlaying: true,
    updatedAt: 1100,
  });
  assert.equal(r2.accepted, true);
  assert.equal(sm.getState().activeTabId, 2);

  // Stale message on tab 2 rejected
  const stale = sm.ingestSpotifyTabUpdate(2, {
    title: 'Old Track',
    artist: 'Old Artist',
    duration: 100,
    isPlaying: true,
    updatedAt: 900,
  });
  assert.equal(stale.accepted, false);
  assert.equal(sm.getState().title, 'Track 2');

  // Closing tab 2 falls back to tab 1
  sm.removeSpotifyTab(2);
  assert.equal(sm.getState().activeTabId, 1);
  assert.equal(sm.getState().title, 'Track 1');
});

test('fetchFromLrclib rejects cleanly on HTTP error', async () => {
  await assert.rejects(
    () =>
      fetchFromLrclib(
        { title: 'X', artist: 'Y' },
        {
          fetchImpl: async () => ({ ok: false, status: 500 }),
        }
      ),
    /LRCLIB HTTP 500/
  );
});

test('readPlaybackTimes reconstructs total duration when Spotify displays negative remaining time', () => {
  const fakeBar = {
    querySelector(sel) {
      if (sel === '[data-testid="playback-position"]') return { textContent: '1:10' };
      if (sel === '[data-testid="playback-duration"]') return { textContent: '-2:20' };
      return null;
    },
    querySelectorAll() {
      return [];
    },
  };
  const res = readPlaybackTimes(fakeBar);
  assert.equal(res.position, 70);
  assert.equal(res.duration, 210);
});

test('StateManager preserves trackKey & lyrics across duration settling and upgrades unsynced native lyrics', async () => {
  const sm = new StateManager();
  sm.ingestSpotifyTabUpdate(1, {
    title: 'Track A',
    artist: 'Artist A',
    duration: 0,
    isPlaying: true,
    updatedAt: 1000,
  });
  sm.applyLyricsUpdate({
    trackKey: 'track a|artist a',
    status: LYRICS_STATUS.SYNCED,
    source: 'lrclib',
    synced: true,
    lines: [{ time: 1, text: 'Hello' }],
  });

  // Duration settles from 0 -> 215 without wiping loaded lyrics
  const r2 = sm.ingestSpotifyTabUpdate(1, {
    title: 'Track A',
    artist: 'Artist A',
    duration: 215,
    isPlaying: true,
    updatedAt: 1200,
  });
  assert.equal(r2.trackChanged, false);
  assert.equal(r2.progressOnly, false);
  assert.equal(sm.getState().lyrics.length, 1);

  // Unsynced native lyrics can be upgraded by synced LRCLIB lyrics
  const coord = new LyricsCoordinator({
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async json() {
        return {
          trackName: 'Track A',
          artistName: 'Artist A',
          albumName: 'Album A',
          duration: 215,
          syncedLyrics: '[00:05.00]Synced line',
        };
      },
    }),
  });
  coord.cancelInFlight('track a|artist a');
  const nativeUnsynced = coord.ingestSpotifyNativeLyrics('track a|artist a', ['Line 1'], -1);
  assert.equal(nativeUnsynced.synced, false);

  const upgraded = await coord.resolveLyrics({
    trackKey: 'track a|artist a',
    title: 'Track A',
    artist: 'Artist A',
    album: 'Album A',
    duration: 215,
  });
  assert.equal(upgraded.status, LYRICS_STATUS.SYNCED);
  assert.equal(upgraded.source, 'lrclib');
});

test('selectBestCandidate prefers full song synced lyrics over 1-paragraph stub', () => {
  const target = {
    title: 'Full Song',
    artist: 'Test Artist',
    album: 'Test Album',
    duration: 210,
  };
  const stub = {
    trackName: 'Full Song',
    artistName: 'Test Artist',
    albumName: 'Test Album',
    duration: 210,
    syncedLyrics: '[00:10.00]Only one line\n[00:15.00]Second line',
  };
  const full = {
    trackName: 'Full Song',
    artistName: 'Test Artist',
    albumName: 'Test Album',
    duration: 210,
    syncedLyrics: [
      '[00:10.00]Line 1',
      '[00:15.00]Line 2',
      '[00:20.00]Line 3',
      '[00:25.00]Line 4',
      '[00:30.00]Line 5',
    ].join('\n'),
  };
  assert.equal(selectBestCandidate(target, [stub, full]), full);
});
