import { test } from 'node:test';
import assert from 'node:assert/strict';
import { measureClockDrift } from '../src/clock-check.mjs';

test('measures observed wall and monotonic drift for each process', () => {
  const stream = [{ tsUtcMs: 1000, monoMs: 100 }, { tsUtcMs: 2003, monoMs: 1100 }];
  const result = measureClockDrift([stream]);
  assert.equal(result.maxDriftMs, 3);
  assert.equal(result.uncertaintyMs, 5);
  assert.equal(measureClockDrift([[stream[0]]]).ok, false);
});
