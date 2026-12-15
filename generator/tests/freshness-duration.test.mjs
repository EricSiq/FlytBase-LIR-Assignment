import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshnessDurations } from '../src/freshness-duration.mjs';

test('counts only observed subscribed intervals', () => {
  const topic = 't', clientId = 'c';
  const client = [{ kind: 'client_connect', clientId, tsUtcMs: 0 }, { kind: 'client_subscribe', clientId, topic, tsUtcMs: 100 }, { kind: 'client_disconnect', clientId, tsUtcMs: 800 }];
  const labels = [{ kind: 'freshness_label', clientId, topic, state: 'live', tsUtcMs: 0 }, { kind: 'freshness_label', clientId, topic, state: 'stale', tsUtcMs: 500 }];
  const d = freshnessDurations(labels, client, 0, 1000)['c\0t'];
  assert.equal(d.live, 400); assert.equal(d.stale, 300); assert.equal(d.disconnected, 200);
  assert.equal(Object.values(d).reduce((a, b) => a + b, 0), 900);
});
