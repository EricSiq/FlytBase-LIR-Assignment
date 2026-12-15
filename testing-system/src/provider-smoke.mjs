import { redactValue } from './artifact-store.mjs';
import { createGeminiAdapter } from './gemini-adapter.mjs';
import { createGroqAdapter } from './groq-adapter.mjs';
import { createModelRunner } from './model-adapter.mjs';
import { loadLocalEnv, PROVIDER_DEFAULTS } from './provider-config.mjs';

export const SYNTHETIC_SMOKE_OBSERVATION = Object.freeze({
  runId: 'smoke-synthetic-1',
  scenarioId: 'synthetic-freshness-smoke',
  evidenceRef: 'ev-smoke-1',
  observation: 'Synthetic participant part-2 connectionStatus=disconnected displayedFreshness=live ageMs=18000',
  instruction: 'Return JSON with keys verdict (PASS|FAIL|INCONCLUSIVE|BLOCKED), summary, evidenceRefs (array), and uncertainty (array). Use evidenceRef "ev-smoke-1".',
});

export function classifySmokeOutcome({ status, error, diagnostic } = {}) {
  if (status === 'OK') return { errorCategory: 'none', suggestedNextAction: 'none' };
  if (error === 'owner-approval-required-for-external-calls') {
    return { errorCategory: 'owner-approval-required', suggestedNextAction: 'Obtain explicit owner approval before running external calls.' };
  }
  if (status === 'BLOCKED') {
    return { errorCategory: 'provider-unavailable', suggestedNextAction: 'Check local .env credentials and explicit provider configuration.' };
  }
  const d = `${diagnostic ?? ''} ${error ?? ''}`;
  if (d.includes('groq-http-400:unsupported-param')) {
    return { errorCategory: 'unsupported-parameter', suggestedNextAction: 'Verify Groq reasoning_format, reasoning_effort, response_format, and max_completion_tokens.' };
  }
  if (d.includes('groq-http-400:model-access')) {
    return { errorCategory: 'model-access', suggestedNextAction: 'Confirm the configured Groq model ID is enabled for this account.' };
  }
  if (d.includes('groq-http-400:malformed-request')) {
    return { errorCategory: 'malformed-request', suggestedNextAction: 'Inspect request schema, messages, and token bounds against Groq API docs.' };
  }
  if (d.includes('groq-http-400')) {
    return { errorCategory: 'http-400-unclassified', suggestedNextAction: 'Inspect the configured request and account access without recording raw provider responses.' };
  }
  if (/http-(401|403|429)/.test(d)) {
    return { errorCategory: 'auth-or-rate-limit', suggestedNextAction: 'Check provider API key validity, quota, and rate limits.' };
  }
  if (d.includes('network-error') || d.includes('request-failed')) {
    return { errorCategory: 'network-failure', suggestedNextAction: 'Check DNS, TLS, and outbound network connectivity to the provider endpoint.' };
  }
  if (d.includes('timeout')) {
    return { errorCategory: 'provider-timeout', suggestedNextAction: 'Retry with a larger timeoutMs or inspect provider latency.' };
  }
  if (d.includes('cancelled')) {
    return { errorCategory: 'cancelled', suggestedNextAction: 'Re-run without cancelling the request.' };
  }
  return { errorCategory: 'invalid-response', suggestedNextAction: 'Inspect response validation or model refusal details.' };
}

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

  const specs = [{ provider: 'gemini' }, { provider: 'groq' }];

  const results = [];
  for (const spec of specs) {
    const timestamp = new Date().toISOString();
    if (approvedForExternalCalls !== true) {
      const blockedMeta = classifySmokeOutcome({ status: 'BLOCKED', error: 'owner-approval-required-for-external-calls' });
      results.push({
        provider: spec.provider,
        model: spec.provider === 'gemini' ? 'gemini-3.8-flash' : PROVIDER_DEFAULTS.groq.model,
        timestamp,
        status: 'BLOCKED',
        requestCount: 0,
        elapsedMs: 0,
        usage: null,
        passedLocalValidation: false,
        sanitizedResult: null,
        error: 'owner-approval-required-for-external-calls',
        ...blockedMeta,
      });
      continue;
    }

    let requestCount = 0;
    const countedFetch = async (...args) => {
      requestCount += 1;
      return fetchImpl(...args);
    };
    const adapter = spec.provider === 'gemini'
      ? createGeminiAdapter({ env: effectiveEnv, maxOutputTokens: cappedTokens, timeoutMs, retryOnTimeout: false, fetchImpl: countedFetch })
      : createGroqAdapter({ env: effectiveEnv, maxCompletionTokens: cappedTokens, timeoutMs, fetchImpl: countedFetch });
    const runner = createModelRunner({ adapter, timeoutMs, maxTraceEntries: 1 });
    const t0 = Date.now();
    const out = await runner.run({ runId: SYNTHETIC_SMOKE_OBSERVATION.runId, prompt: promptPayload });
    const elapsedMs = Date.now() - t0;
    const trace = runner.getTraces()[0] ?? null;
    const outcomeMeta = classifySmokeOutcome({ status: out.status, error: out.reason, diagnostic: trace?.detail });

    results.push(redactValue({
      provider: adapter.provider,
      model: adapter.model,
      timestamp,
      status: out.status,
      requestCount,
      elapsedMs,
      usage: trace?.usage ?? null,
      passedLocalValidation: out.status === 'OK',
      sanitizedResult: out.response ?? null,
      error: out.reason ?? null,
      diagnostic: trace?.detail ?? null,
      ...outcomeMeta,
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
