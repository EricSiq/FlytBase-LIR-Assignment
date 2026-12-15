import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeLocalAdapter, createModelRunner, MODEL_RESPONSE_CONTRACT, validateModelResponse } from '../src/model-adapter.mjs';
import { validateFinding } from '../src/validate.mjs';

test('model response rejects non-object usage', () => {
  const response = { verdict: 'PASS', summary: 'ok', evidenceRefs: ['e1'], uncertainty: [] };
  assert.equal(validateModelResponse({ ...response, usage: 'bad' }).ok, false);
  assert.equal(validateModelResponse({ ...response, usage: { tokens: 3 } }).ok, true);
});

test('model runner returns BLOCKED when provider is missing or unavailable without fallback', async () => {
  const noAdapter = createModelRunner({ adapter: null });
  const r1 = await noAdapter.run({ runId: 'run-1', prompt: 'check' });
  assert.equal(r1.status, 'BLOCKED');
  assert.equal(r1.reason, 'provider-unavailable');

  const unavail = createModelRunner({
    adapter: createFakeLocalAdapter({ available: false, unavailableReason: 'credentials-not-configured' }),
  });
  const r2 = await unavail.run({ runId: 'run-1', prompt: 'check' });
  assert.equal(r2.status, 'BLOCKED');
  assert.equal(r2.reason, 'credentials-not-configured');
});

test('model runner validates structured response, redacts prompt/traces, and emits valid modelTrace', async () => {
  let seenPrompt = null;
  const runner = createModelRunner({
    promptTemplateVersion: 'tmpl-v1',
    adapter: createFakeLocalAdapter({
      respond: ({ prompt }) => {
        seenPrompt = prompt;
        return {
          verdict: 'PASS',
          summary: 'Marker seen with Bearer secret-token-123456',
          evidenceRefs: ['ev-1'],
          uncertainty: [],
        };
      },
    }),
  });

  const out = await runner.run({
    runId: 'run-1',
    prompt: { text: 'Inspect', ownerToken: 'tok-super-secret', auth: 'Bearer abcdefgh123456' },
  });
  assert.equal(out.status, 'OK');
  assert.equal(seenPrompt.ownerToken, '[REDACTED]');
  assert.equal(seenPrompt.auth, 'Bearer [REDACTED]');
  assert.equal(out.response.summary, 'Marker seen with Bearer [REDACTED]');
  assert.equal(out.modelTrace.redaction, 'secrets-and-bearer-tokens-redacted');
  assert.deepEqual(out.modelTrace.traceRefs, ['trace-1']);

  const findingCheck = validateFinding({
    schemaVersion: 1,
    findingId: 'f-m1',
    requirementId: 'FR-4.3',
    requirementVersion: 'v1',
    scenarioId: 'sc-1',
    runId: 'run-1',
    verdict: out.response.verdict,
    evidenceRefs: out.response.evidenceRefs,
    ruleId: 'model-assist-v1',
    policyVersion: 'provisional-v1',
    observedAt: '2026-12-15T11:30:00.000Z',
    uncertainty: out.response.uncertainty,
    reproduction: 'fake local adapter',
    modelTrace: out.modelTrace,
  });
  assert.equal(findingCheck.ok, true);
});

test('model runner rejects malformed responses and enforces timeout, cancellation, failure, and trace bounds', async () => {
  // Malformed responses: non-object, PASS without evidenceRefs, extra key.
  for (const bad of [
    'not-an-object',
    { verdict: 'PASS', summary: 'ok', evidenceRefs: [], uncertainty: [] },
    { verdict: 'PASS', summary: 'ok', evidenceRefs: ['ev-1'], uncertainty: [], extra: 1 },
  ]) {
    const r = createModelRunner({ adapter: createFakeLocalAdapter({ respond: () => bad }) });
    const out = await r.run({ runId: 'run-1', prompt: 'x' });
    assert.equal(out.status, 'INCONCLUSIVE');
    assert.equal(out.reason, 'malformed-model-response');
  }

  // Timeout.
  const slow = createModelRunner({
    timeoutMs: 20,
    adapter: createFakeLocalAdapter({
      respond: () => new Promise((resolve) => setTimeout(() => resolve({
        verdict: 'PASS', summary: 'late', evidenceRefs: ['ev-1'], uncertainty: [],
      }), 100)),
    }),
  });
  const timedOut = await slow.run({ runId: 'run-1', prompt: 'x' });
  assert.equal(timedOut.status, 'INCONCLUSIVE');
  assert.equal(timedOut.reason, 'model-timeout');

  // External cancellation.
  const ac = new AbortController();
  const cancellable = createModelRunner({
    timeoutMs: 500,
    adapter: createFakeLocalAdapter({
      respond: ({ signal }) => new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      }),
    }),
  });
  setTimeout(() => ac.abort(), 15);
  const cancelled = await cancellable.run({ runId: 'run-1', prompt: 'x', signal: ac.signal });
  assert.equal(cancelled.status, 'INCONCLUSIVE');
  assert.equal(cancelled.reason, 'model-cancelled');

  // Adapter error.
  const failing = createModelRunner({
    adapter: createFakeLocalAdapter({ respond: () => { throw new Error('boom'); } }),
  });
  const failed = await failing.run({ runId: 'run-1', prompt: 'x' });
  assert.equal(failed.status, 'INCONCLUSIVE');
  assert.equal(failed.reason, 'model-adapter-error');

  // Bounded trace cap.
  const bounded = createModelRunner({
    maxTraceEntries: 1,
    adapter: createFakeLocalAdapter({
      respond: () => ({ verdict: 'PASS', summary: 'ok', evidenceRefs: ['ev-1'], uncertainty: [] }),
    }),
  });
  await bounded.run({ runId: 'run-1', prompt: 'first' });
  await bounded.run({ runId: 'run-1', prompt: 'second' });
  assert.equal(bounded.getTraces().length, 1);
  assert.equal(bounded.isTraceTruncated(), true);
});


test('adapter traces allowlist diagnostic codes and discard arbitrary exception text', async () => {
  for (const [provider, message, expected] of [
    ['gemini', 'gemini-http-404', 'gemini-http-404'],
    ['groq', 'groq-http-401', 'groq-http-401'],
    ['gemini', 'gemini-http-404 secret-token', 'unclassified-adapter-error'],
    ['local-fake', 'credential=secret-token', 'unclassified-adapter-error'],
  ]) {
    const adapter = createFakeLocalAdapter({ provider, respond: () => { throw new Error(message); } });
    const runner = createModelRunner({ adapter });
    await runner.run({ runId: 'run-1', prompt: 'x' });
    assert.equal(runner.getTraces()[0].detail, expected);
    assert.equal(JSON.stringify(runner.getTraces()).includes('secret-token'), false);
  }
});

test('Groq classifies HTTP 400 safely and sends Qwen3 JSON-mode reasoning options', async () => {
  const { createGroqAdapter } = await import('../src/groq-adapter.mjs');
  let sentBody = null;
  const adapter = createGroqAdapter({
    model: 'qwen/qwen3.8-27b',
    env: { GROQ_API: 'groq-secret-xyz' },
    maxCompletionTokens: 128,
    fetchImpl: async (_url, init) => {
      sentBody = JSON.parse(init.body);
      return {
        ok: false,
        status: 400,
        json: async () => ({ error: { code: 'unsupported_parameter', param: 'reasoning_format', message: 'RAW_SECRET_MSG' } }),
      };
    },
  });
  await assert.rejects(() => adapter.complete({ prompt: 'hi' }), { message: 'groq-http-400:unsupported-param' });
  assert.equal(sentBody.reasoning_format, 'hidden');
  assert.equal(sentBody.reasoning_effort, 'none');
  assert.deepEqual(sentBody.response_format, { type: 'json_object' });
});

test('Gemini distinguishes network error from timeout and retries once on timeout', async () => {
  const { createGeminiAdapter } = await import('../src/gemini-adapter.mjs');
  const netAdapter = createGeminiAdapter({
    env: { GEMINI_API_KEY: 'gem-secret-xyz' },
    fetchImpl: async () => { throw new TypeError('fetch failed'); },
  });
  await assert.rejects(() => netAdapter.complete({ prompt: 'hi' }), (err) => err.message === 'gemini-network-error' && err.timingStages?.stage === 'connect-or-ttfb');

  let calls = 0;
  const retryAdapter = createGeminiAdapter({
    env: { GEMINI_API_KEY: 'gem-secret-xyz' },
    timeoutMs: 25,
    retryOnTimeout: true,
    fetchImpl: async (_url, { signal }) => {
      calls += 1;
      if (calls === 1) {
        return new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        });
      }
      return {
        ok: true,
        json: async () => ({
          candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ verdict: 'PASS', summary: 'ok', evidenceRefs: ['ev-1'], uncertainty: [] }) }] } }],
        }),
      };
    },
  });
  const out = await retryAdapter.complete({ prompt: 'hi' });
  assert.equal(calls, 2);
  assert.equal(out.verdict, 'PASS');
});


test('Groq GPT-OSS uses supported reasoning options without Qwen settings', async () => {
  const { createGroqAdapter } = await import('../src/groq-adapter.mjs');
  let body;
  const adapter = createGroqAdapter({ env: { GROQ_API: 'fake' }, fetchImpl: async (_url, init) => {
    body = JSON.parse(init.body);
    return { ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ verdict: 'INCONCLUSIVE', summary: 'unknown', evidenceRefs: [], uncertainty: ['missing'] }) } }] }) };
  } });
  await adapter.complete({ prompt: 'test' });
  assert.equal(body.model, 'openai/gpt-oss-120b');
  assert.equal(body.reasoning_effort, 'low');
  assert.equal(Object.hasOwn(body, 'reasoning_format'), false);
});

test('MODEL_RESPONSE_CONTRACT and validateModelResponse enforce exact tool-call and final-verdict shapes', () => {
  assert.deepEqual(MODEL_RESPONSE_CONTRACT.allowedVerdicts, ['PASS', 'FAIL', 'INCONCLUSIVE', 'BLOCKED']);
  assert.equal(MODEL_RESPONSE_CONTRACT.toolCallResponse.action, 'call_tool');

  assert.equal(validateModelResponse({
    action: 'call_tool',
    toolName: 'observe_participant',
    args: { runId: 'case-1', participantId: 'part-2' },
    verdict: 'INCONCLUSIVE',
    summary: 'inspect participant state',
    evidenceRefs: [],
    uncertainty: ['awaiting-observation'],
  }).ok, true);

  for (const invalidCall of [
    { action: 'call_tool', toolName: 'observe_participant', args: { runId: 'case-1', participantId: 'part-2' }, verdict: 'PASS', summary: 'bad', evidenceRefs: ['ev-1'], uncertainty: [] },
    { action: 'call_tool', toolName: '', args: {}, verdict: 'INCONCLUSIVE', summary: 'bad', evidenceRefs: [], uncertainty: ['u'] },
    { action: 'other', toolName: 'observe_participant', args: {}, verdict: 'INCONCLUSIVE', summary: 'bad', evidenceRefs: [], uncertainty: ['u'] },
  ]) {
    assert.equal(validateModelResponse(invalidCall).ok, false);
  }
});
