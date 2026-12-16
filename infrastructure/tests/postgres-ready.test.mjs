import test from 'node:test';
import assert from 'node:assert/strict';
import { waitForPostgresContainer } from './helpers/postgres-ready.mjs';

test('PostgreSQL readiness retries failed probes with a delay', async () => {
  let time = 0, attempts = 0;
  const delays = [];
  await waitForPostgresContainer('test-pg', {
    now: () => time,
    probe: async () => { if (++attempts < 3) throw new Error('starting'); },
    delay: async (ms) => { delays.push(ms); time += ms; },
  });
  assert.equal(attempts, 3);
  assert.deepEqual(delays, [250, 250]);
});

test('PostgreSQL readiness stops at its deadline and retains the probe error', async () => {
  let time = 0;
  const failure = new Error('unavailable');
  await assert.rejects(waitForPostgresContainer('test-pg', {
    timeoutMs: 400, now: () => time,
    probe: async () => { throw failure; },
    delay: async (ms) => { time += ms; },
  }), (error) => error.cause === failure && /within 400ms/.test(error.message));
  assert.equal(time, 400);
});
