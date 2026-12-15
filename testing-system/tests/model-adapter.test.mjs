import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeLocalAdapter, createModelRunner, validateModelResponse } from '../src/model-adapter.mjs';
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
