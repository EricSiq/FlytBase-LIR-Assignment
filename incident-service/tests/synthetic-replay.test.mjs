import test from 'node:test';
import assert from 'node:assert/strict';
import { createSyntheticReplay } from '../src/synthetic-replay.mjs';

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
