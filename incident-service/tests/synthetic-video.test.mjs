import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSyntheticVideoSamples } from '../src/synthetic-video.mjs';
import { loadConfig } from '../src/config.mjs';

test('synthetic video generation is bounded and does not pass credentials to the child', async () => {
  const calls = [];
  const previous = process.env.GROQ_API;
  process.env.GROQ_API = 'secret-test-value';
  try {
    const result = await createSyntheticVideoSamples({ run: async (command, args, opts) => {
      calls.push({ command, args, opts });
      return { status: 0, stdout: Buffer.from('synthetic') };
    } });
    assert.deepEqual([...result.keys()], ['drone-1', 'drone-2']);
    assert.ok(calls.every((c) => c.command === 'ffmpeg' && c.opts.timeout === 15000 && c.opts.maxBuffer === 2 * 1024 * 1024));
    assert.equal(calls.some((c) => Object.hasOwn(c.opts.env, 'GROQ_API')), false);
    assert.equal(await createSyntheticVideoSamples({ run: async () => { throw new Error('ffmpeg failed'); } }), null);
  } finally { if (previous === undefined) delete process.env.GROQ_API; else process.env.GROQ_API = previous; }
});

test('synthetic sample video cannot be enabled without synthetic drones', () => {
  assert.throws(() => loadConfig({ INCIDENT_ENABLE_SYNTHETIC_VIDEO: 'true' }), /synthetic-video-requires-drones/);
  assert.throws(() => loadConfig({ INCIDENT_ENABLE_SYNTHETIC_VIDEO: 'yes' }), /invalid-synthetic-video-mode/);
});
