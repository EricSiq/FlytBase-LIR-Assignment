import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyFrameProgress } from '../src/synthetic-video-player.mjs';

test('frame progress is unknown or paused without sufficient decoder evidence', () => {
  const base = { connected: true, hidden: false, paused: false, readyState: 4, previous: 10, current: 12 };
  assert.equal(classifyFrameProgress(base), 'advancing');
  assert.equal(classifyFrameProgress({ ...base, current: 10 }), 'no-progress-observed');
  assert.equal(classifyFrameProgress({ ...base, current: 1 }), 'unknown');
  assert.equal(classifyFrameProgress({ ...base, previous: null }), 'unknown');
  assert.equal(classifyFrameProgress({ ...base, connected: false }), 'disconnected');
  assert.equal(classifyFrameProgress({ ...base, hidden: true }), 'unknown-page-hidden');
  assert.equal(classifyFrameProgress({ ...base, paused: true }), 'paused');
  assert.equal(classifyFrameProgress({ ...base, readyState: 1 }), 'buffering');
});

test('late response for a previous selection cannot replace the selected sample', async () => {
  const { createSyntheticVideoPlayer } = await import('../src/synthetic-video-player.mjs');
  const panel = { hidden: true, dataset: {} };
  const status = { textContent: '' };
  const video = { paused: true, readyState: 4, src: '', pause() { this.paused = true; }, load() {}, removeAttribute() { this.src = ''; }, async play() { this.paused = false; }, getVideoPlaybackQuality() { return { totalVideoFrames: 1 }; } };
  const pending = [];
  const player = createSyntheticVideoPlayer({ panel, video, status, documentRef: { hidden: false }, fetchImpl: (url) => new Promise((resolve) => pending.push({ url, resolve })) });
  const state = { joinStatus: 'joined', connectionStatus: 'connected', incidentId: 'inc-1', droneTelemetry: { status: 'connected', devices: [{ deviceId: 'drone-1' }, { deviceId: 'drone-2' }] } };
  const response = (id) => ({ ok: true, headers: new Headers({ 'content-length': '1', 'content-type': 'video/mp4', 'x-synthetic-drone-id': id }), blob: async () => new Blob(['x'], { type: 'video/mp4' }) });
  try {
    player.sync({ ...state, selectedDroneId: 'drone-1' }, 'test-token');
    player.sync({ ...state, selectedDroneId: 'drone-2' }, 'test-token');
    assert.equal(pending.length, 2);
    pending[1].resolve(response('drone-2'));
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(panel.dataset.feedId, 'drone-2');
    const selectedUrl = video.src;
    pending[0].resolve(response('drone-1'));
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(panel.dataset.feedId, 'drone-2');
    assert.equal(video.src, selectedUrl);
  } finally { player.close(); }
});
