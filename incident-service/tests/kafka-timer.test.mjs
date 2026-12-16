import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const RequestQueue = require('kafkajs/src/network/requestQueue');

test('Kafka request queue does not schedule an empty negative-delay timer and still retries pending requests', () => {
  const queue = new RequestQueue({ logger: { debug() {} } });
  const original = global.setTimeout;
  const delays = [];
  global.setTimeout = (_fn, delay) => { delays.push(delay); return { fake: true }; };
  try {
    queue.scheduleCheckPendingRequests();
    assert.deepEqual(delays, []);
    queue.pending.push({});
    queue.scheduleCheckPendingRequests();
    assert.deepEqual(delays, [10]);
  } finally { global.setTimeout = original; queue.throttleCheckTimeoutId = null; queue.destroy(); }
});
