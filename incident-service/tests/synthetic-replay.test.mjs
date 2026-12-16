import test from 'node:test';
import assert from 'node:assert/strict';
import { createSyntheticReplay, createWorkerBackedReplay } from '../src/synthetic-replay.mjs';

test('synthetic replay uses only local monotonic elapsed time and supports controls', () => {
  let time = 0;
  const replay = createSyntheticReplay({ now: () => time });
  assert.equal(replay.snapshot().sourceType, 'synthetic');
  assert.equal(replay.snapshot().sourceUtcMs, null);
  replay.control('speed', 2);
  replay.control('play');
  time = 1500;
  assert.equal(replay.snapshot().sample.offsetMs, 2000);
  assert.deepEqual(replay.snapshot().points.map((x) => x.evidenceRef), ['synthetic-replay-sample-1', 'synthetic-replay-sample-2']);
  replay.control('pause'); time = 2500;
  assert.equal(replay.snapshot().positionMs, 3000);
  assert.equal(replay.control('restart').positionMs, 0);
  assert.equal(replay.snapshot().points.length, 1);
  assert.throws(() => replay.control('speed', NaN));
  assert.throws(() => replay.control('arm'));
});

test('worker replay bounds queued requests and restores the clock on rejected workers', async () => {
  let release;
  const blocked = new Promise((resolve) => { release = resolve; });
  const replay = createWorkerBackedReplay({
    now: () => 0,
    launchWorker: async () => { await blocked; throw new Error('worker failed'); },
  });
  const requests = Array.from({ length: 4 }, () => replay.control('play'));
  const overflow = await replay.snapshot();
  assert.equal(overflow.status, 503);
  assert.equal(overflow.body.reason, 'replay-queue-full');
  release();
  for (const result of await Promise.all(requests)) {
    assert.equal(result.status, 503);
    assert.equal(result.body.reason, 'replay-worker-failed');
  }
});
