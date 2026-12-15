import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runSyntheticVideoProbe } from '../e2e/synthetic-video.mjs';

test('synthetic moving and static video advances frames; paused live display is detected', async (t) => {
  const result = await runSyntheticVideoProbe();
  if (result.status === 'BLOCKED') { t.skip(result.reason); return; }
  assert.equal(result.status, 'OK', result.reason);
  for (const scene of ['moving', 'static']) {
    assert.equal(result.results[scene].progressing, 'PASS');
    assert.equal(result.results[scene].pausedDisplayedLive, 'FAIL');
  }
});
