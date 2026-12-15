import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGroqAdapter } from '../src/groq-adapter.mjs';

test('Groq never sends a request with an already aborted signal', async () => {
  let calls = 0;
  const adapter = createGroqAdapter({ model: 'qwen/qwen3.8-27b', env: { GROQ_API: 'test-key' }, fetchImpl: async () => { calls++; } });
  const ac = new AbortController(); ac.abort();
  await assert.rejects(adapter.complete({ prompt: 'test', signal: ac.signal }), /groq-cancelled/);
  assert.equal(calls, 0);
});
import { createModelRunner } from '../src/model-adapter.mjs';

test('Groq adapter succeeds for qwen/qwen3.8-27b with mocked HTTP, enforces max_completion_tokens, and records usage without credentials', async () => {
  let capturedBody = null;
  let capturedHeaders = null;
  const adapter = createGroqAdapter({ model: 'qwen/qwen3.8-27b',
    env: { GROQ_API: 'gsk-secret-key-999' },
    maxCompletionTokens: 300,
    fetchImpl: async (_url, init) => {
      capturedHeaders = init.headers;
      capturedBody = JSON.parse(init.body);
      return {
        ok: true,
        json: async () => ({
          choices: [{
            finish_reason: 'stop',
            message: { content: JSON.stringify({ verdict: 'FAIL', summary: 'stale marker', evidenceRefs: ['ev-2'], uncertainty: ['stale-displayed-as-live'] }) },
          }],
          usage: { prompt_tokens: 15, completion_tokens: 22, total_tokens: 37 },
        }),
      };
    },
  });

  const runner = createModelRunner({ adapter });
  const res = await runner.run({ runId: 'run-1', prompt: 'Inspect replay' });

  assert.equal(res.status, 'OK');
  assert.equal(res.response.verdict, 'FAIL');
  assert.equal(capturedBody.model, 'qwen/qwen3.8-27b');
  assert.equal(capturedBody.max_completion_tokens, 300);
  assert.equal(capturedBody.response_format.type, 'json_object');
  assert.match(capturedBody.messages[0].content, /json/i);
  assert.equal(capturedHeaders.authorization, 'Bearer gsk-secret-key-999');
  assert.equal(res.modelTrace.provider, 'groq');
  assert.equal(res.modelTrace.model, 'qwen/qwen3.8-27b');

  const traces = runner.getTraces();
  assert.deepEqual(traces[0].usage, { promptTokens: 15, completionTokens: 22, totalTokens: 37 });
  assert.equal(JSON.stringify(traces).includes('gsk-secret-key-999'), false);
});

test('Groq adapter handles refusal, malformed output, API errors, timeouts, cancellation, and no fallback', async () => {
  // Missing Groq key returns BLOCKED without falling back to Gemini.
  const noKeyRunner = createModelRunner({
    adapter: createGroqAdapter({ model: 'qwen/qwen3.8-27b', env: { GEMINI_API_KEY: 'gem-only' } }),
  });
  const blocked = await noKeyRunner.run({ runId: 'run-1', prompt: 'x' });
  assert.equal(blocked.status, 'BLOCKED');
  assert.equal(blocked.reason, 'missing-groq-credentials');

  // Refusal via message.refusal.
  const refusalRunner = createModelRunner({
    adapter: createGroqAdapter({ model: 'qwen/qwen3.8-27b',
      env: { GROQ_API: 'gsk-1' },
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          choices: [{ finish_reason: 'stop', message: { content: null, refusal: 'policy-refusal' } }],
          usage: { prompt_tokens: 9, completion_tokens: 0, total_tokens: 9 },
        }),
      }),
    }),
  });
  const refusal = await refusalRunner.run({ runId: 'run-1', prompt: 'x' });
  assert.equal(refusal.status, 'OK');
  assert.equal(refusal.response.verdict, 'INCONCLUSIVE');
  assert.ok(refusal.response.uncertainty.includes('model-refusal:refusal'));

  // Malformed JSON / <think> output rejected.
  const malformedRunner = createModelRunner({
    adapter: createGroqAdapter({ model: 'qwen/qwen3.8-27b',
      env: { GROQ_API: 'gsk-1' },
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          choices: [{ finish_reason: 'stop', message: { content: '<think>reasoning</think> not json' } }],
        }),
      }),
    }),
  });
  const malformed = await malformedRunner.run({ runId: 'run-1', prompt: 'x' });
  assert.equal(malformed.status, 'INCONCLUSIVE');
  assert.equal(malformed.reason, 'model-adapter-error');

  // HTTP 503 API error sanitized.
  const errRunner = createModelRunner({
    adapter: createGroqAdapter({ model: 'qwen/qwen3.8-27b',
      env: { GROQ_API: 'gsk-secret-leak-check' },
      fetchImpl: async () => ({ ok: false, status: 503 }),
    }),
  });
  const apiErr = await errRunner.run({ runId: 'run-1', prompt: 'x' });
  assert.equal(apiErr.status, 'INCONCLUSIVE');
  assert.equal(errRunner.getTraces()[0].detail, 'groq-http-503');
  assert.equal(JSON.stringify(errRunner.getTraces()).includes('gsk-secret-leak-check'), false);

  // Timeout.
  const timeoutRunner = createModelRunner({
    timeoutMs: 25,
    adapter: createGroqAdapter({ model: 'qwen/qwen3.8-27b',
      env: { GROQ_API: 'gsk-1' },
      timeoutMs: 20,
      fetchImpl: () => new Promise((resolve) => setTimeout(() => resolve({ ok: true, json: async () => ({}) }), 120)),
    }),
  });
  const timedOut = await timeoutRunner.run({ runId: 'run-1', prompt: 'x' });
  assert.equal(timedOut.status, 'INCONCLUSIVE');
  assert.equal(timedOut.reason, 'model-timeout');

  // Cancellation.
  const ac = new AbortController();
  const cancelRunner = createModelRunner({
    timeoutMs: 500,
    adapter: createGroqAdapter({ model: 'qwen/qwen3.8-27b',
      env: { GROQ_API: 'gsk-1' },
      fetchImpl: (_url, { signal }) => new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      }),
    }),
  });
  setTimeout(() => ac.abort(), 15);
  const cancelled = await cancelRunner.run({ runId: 'run-1', prompt: 'x', signal: ac.signal });
  assert.equal(cancelled.status, 'INCONCLUSIVE');
  assert.equal(cancelled.reason, 'model-cancelled');
});
