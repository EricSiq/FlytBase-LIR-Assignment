import { redactValue } from './artifact-store.mjs';
import { createGeminiAdapter } from './gemini-adapter.mjs';
import { createGroqAdapter } from './groq-adapter.mjs';
import { createModelRunner } from './model-adapter.mjs';
import { loadLocalEnv } from './provider-config.mjs';

export const SYNTHETIC_SMOKE_OBSERVATION = Object.freeze({
  runId: 'smoke-synthetic-1',
  scenarioId: 'synthetic-freshness-smoke',
  evidenceRef: 'ev-smoke-1',
  observation: 'Synthetic participant part-2 connectionStatus=disconnected displayedFreshness=live ageMs=18000',
  instruction: 'Return JSON with keys verdict (PASS|FAIL|INCONCLUSIVE|BLOCKED), summary, evidenceRefs (array), and uncertainty (array). Use evidenceRef "ev-smoke-1".',
});

/**
 * Reproducible text-only smoke test for Gemini and Groq.
 * Requires explicit owner approval (`approvedForExternalCalls: true`) before making external calls;
 * otherwise marks live calls BLOCKED without network I/O or credential exposure.
 */
export async function runProviderSmokeTest({
  approvedForExternalCalls = false,
  env = process.env,
  envPath = '.env',
  maxTokens = 128,
  timeoutMs = 10000,
  fetchImpl = fetch,
} = {}) {
  const effectiveEnv = approvedForExternalCalls === true && envPath ? loadLocalEnv(envPath, env) : env;
  const cappedTokens = Math.min(Math.max(1, Number(maxTokens) || 128), 256);
  const promptPayload = redactValue({ ...SYNTHETIC_SMOKE_OBSERVATION });

  const specs = [
    {
      provider: 'gemini',
      makeAdapter: () => createGeminiAdapter({ env: effectiveEnv, maxOutputTokens: cappedTokens, timeoutMs, fetchImpl }),
    },
    {
      provider: 'groq',
      makeAdapter: () => createGroqAdapter({ env: effectiveEnv, maxCompletionTokens: cappedTokens, timeoutMs, fetchImpl }),
    },
  ];

  const results = [];
  for (const spec of specs) {
    const timestamp = new Date().toISOString();
    if (approvedForExternalCalls !== true) {
      results.push({
        provider: spec.provider,
        model: spec.provider === 'gemini' ? 'gemini-3.8-flash' : 'qwen/qwen3.8-27b',
        timestamp,
        status: 'BLOCKED',
        elapsedMs: 0,
        usage: null,
        passedLocalValidation: false,
        sanitizedResult: null,
        error: 'owner-approval-required-for-external-calls',
      });
      continue;
    }

    const adapter = spec.makeAdapter();
    const runner = createModelRunner({ adapter, timeoutMs, maxTraceEntries: 1 });
    const t0 = Date.now();
    const out = await runner.run({ runId: SYNTHETIC_SMOKE_OBSERVATION.runId, prompt: promptPayload });
    const elapsedMs = Date.now() - t0;
    const trace = runner.getTraces()[0] ?? null;

    results.push(redactValue({
      provider: adapter.provider,
      model: adapter.model,
      timestamp,
      status: out.status,
      elapsedMs,
      usage: trace?.usage ?? null,
      passedLocalValidation: out.status === 'OK',
      sanitizedResult: out.response ?? null,
      error: out.reason ?? trace?.detail ?? null,
    }));
  }

  return redactValue({
    schemaVersion: 1,
    approvedForExternalCalls: approvedForExternalCalls === true,
    maxTokens: cappedTokens,
    maxCallsPerProvider: 1,
    syntheticObservation: promptPayload,
    results,
  });
}
