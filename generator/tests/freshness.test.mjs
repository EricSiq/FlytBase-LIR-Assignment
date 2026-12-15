import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshness } from '../src/freshness.mjs';

test('negative clock differences remain bounded or unknown', () => {
  const base = { available: true, connected: true, intervalMs: 1000, clockUncertaintyMs: 4 };
  assert.equal(freshness({ ...base, ageMs: -3 }).state, 'live');
  assert.deepEqual(freshness({ ...base, ageMs: -5 }), { state: null, reason: 'negative-clock-skew-exceeds-uncertainty' });
});

test('freshness boundaries, precedence and uncertainty', () => {
  const base = { available: true, connected: true, intervalMs: 1000 };
  assert.equal(freshness({ ...base, ageMs: 1000 }).state, 'live');
  assert.equal(freshness({ ...base, ageMs: 1001 }).state, 'delayed');
  assert.equal(freshness({ ...base, ageMs: 3001 }).state, 'stale');
  assert.equal(freshness({ ...base, available: false, connected: false }).state, 'unavailable');
  assert.equal(freshness({ ...base, connected: false }).state, 'disconnected');
  assert.equal(freshness({ ...base, ageMs: 1000, clockUncertaintyMs: 1 }).state, null);
  assert.equal(freshness({ ...base }).state, null);
});
