import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGeminiAdapter } from '../src/gemini-adapter.mjs';

test('Gemini never sends a request with an already aborted signal', async () => {
  let calls = 0;
  const adapter = createGeminiAdapter({ env: { GEMINI_API_KEY: 'test-key' }, fetchImpl: async () => { calls++; } });
  const ac = new AbortController(); ac.abort();
  await assert.rejects(adapter.complete({ prompt: 'test', signal: ac.signal }), /gemini-cancelled/);
  assert.equal(calls, 0);
});
import { createModelRunner } from '../src/model-adapter.mjs';

test('Gemini adapter succeeds with mocked HTTP, enforces maxOutputTokens, and records usage without credentials', async () => {
  let capturedBody = null;
  let capturedHeaders = null;
  const adapter = createGeminiAdapter({
    env: { GEMINI_API_KEY: 'gem-secret-key-999' },
    maxOutputTokens: 256,
    fetchImpl: async (_url, init) => {
      capturedHeaders = init.headers;
      capturedBody = JSON.parse(init.body);
      return {
        ok: true,
        json: async () => ({
          candidates: [{
            finishReason: 'STOP',
            content: { parts: [{ text: JSON.stringify({ verdict: 'PASS', summary: 'observed', evidenceRefs: ['ev-1'], uncertainty: [] }) }] },
          }],
          usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 18, totalTokenCount: 30 },
        }),
      };
    },
  });

  const runner = createModelRunner({ adapter });
  const res = await runner.run({ runId: 'run-1', prompt: 'Check marker' });

  assert.equal(res.status, 'OK');
  assert.equal(res.response.verdict, 'PASS');
  assert.equal(capturedBody.generationConfig.maxOutputTokens, 256);
  assert.equal(capturedHeaders['x-goog-api-key'], 'gem-secret-key-999');
  assert.equal(res.modelTrace.provider, 'gemini');
  assert.equal(res.modelTrace.model, 'gemini-3.8-flash');

  const traces = runner.getTraces();
  assert.equal(traces.length, 1);
  assert.deepEqual(traces[0].usage, { promptTokens: 12, completionTokens: 18, totalTokens: 30 });
  assert.equal(typeof traces[0].durationMs, 'number');
  assert.equal(JSON.stringify(traces).includes('gem-secret-key-999'), false);
});

test('Gemini adapter handles refusal, malformed output, API errors, and cancellation cleanly', async () => {
  // Refusal via promptFeedback.blockReason.
  const refusalRunner = createModelRunner({
    adapter: createGeminiAdapter({
      env: { GEMINI_API_KEY: 'gem-secret-1' },
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          promptFeedback: { blockReason: 'SAFETY' },
          usageMetadata: { promptTokenCount: 10, totalTokenCount: 10 },
        }),
      }),
    }),
  });
  const refusal = await refusalRunner.run({ runId: 'run-1', prompt: 'x' });
  assert.equal(refusal.status, 'OK');
  assert.equal(refusal.response.verdict, 'INCONCLUSIVE');
  assert.ok(refusal.response.uncertainty.includes('model-refusal:SAFETY'));

  // Malformed JSON output.
  const malformedRunner = createModelRunner({
    adapter: createGeminiAdapter({
      env: { GEMINI_API_KEY: 'gem-secret-1' },
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: '{not-valid-json' }] } }],
        }),
      }),
    }),
  });
  const malformed = await malformedRunner.run({ runId: 'run-1', prompt: 'x' });
  assert.equal(malformed.status, 'INCONCLUSIVE');
  assert.equal(malformed.reason, 'model-adapter-error');

  // Schema-invalid JSON output (PASS with empty evidenceRefs).
  const invalidSchemaRunner = createModelRunner({
    adapter: createGeminiAdapter({
      env: { GEMINI_API_KEY: 'gem-secret-1' },
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: JSON.stringify({ verdict: 'PASS', summary: 'x', evidenceRefs: [], uncertainty: [] }) }] } }],
        }),
      }),
    }),
  });
  const invalidSchema = await invalidSchemaRunner.run({ runId: 'run-1', prompt: 'x' });
  assert.equal(invalidSchema.status, 'INCONCLUSIVE');
  assert.equal(invalidSchema.reason, 'malformed-model-response');

  // API error (HTTP 429) produces sanitized error without leaking secret.
  const errRunner = createModelRunner({
    adapter: createGeminiAdapter({
      env: { GEMINI_API_KEY: 'gem-secret-leak-check' },
      fetchImpl: async () => ({ ok: false, status: 429 }),
    }),
  });
  const apiErr = await errRunner.run({ runId: 'run-1', prompt: 'x' });
  assert.equal(apiErr.status, 'INCONCLUSIVE');
  assert.equal(apiErr.reason, 'model-adapter-error');
  assert.equal(errRunner.getTraces()[0].detail, 'gemini-http-429');
  assert.equal(JSON.stringify(errRunner.getTraces()).includes('gem-secret-leak-check'), false);

  // Cancellation via AbortSignal.
  const ac = new AbortController();
  const cancelRunner = createModelRunner({
    timeoutMs: 500,
    adapter: createGeminiAdapter({
      env: { GEMINI_API_KEY: 'gem-secret-1' },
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
