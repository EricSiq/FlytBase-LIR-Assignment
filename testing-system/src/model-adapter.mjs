import { redactValue } from './artifact-store.mjs';

const VERDICTS = new Set(['PASS', 'FAIL', 'INCONCLUSIVE', 'BLOCKED']);
const REF_RE = /^[A-Za-z0-9._-]{1,100}$/;
const RESPONSE_KEYS = new Set(['verdict', 'summary', 'evidenceRefs', 'uncertainty', 'usage', 'action', 'toolName', 'args']);

export const MODEL_RESPONSE_CONTRACT = Object.freeze({
  schemaVersion: 1,
  allowedVerdicts: Object.freeze(['PASS', 'FAIL', 'INCONCLUSIVE', 'BLOCKED']),
  finalResponseFields: Object.freeze(['verdict', 'summary', 'evidenceRefs', 'uncertainty']),
  toolCallResponse: Object.freeze({
    action: 'call_tool',
    verdict: 'INCONCLUSIVE',
    requiredFields: Object.freeze(['action', 'toolName', 'args', 'verdict', 'summary', 'evidenceRefs', 'uncertainty']),
  }),
});

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Validates structured model output so malformed responses cannot become PASS or FAIL.
 */
export function validateModelResponse(raw) {
  if (!isPlainObject(raw) || !Object.keys(raw).every((k) => RESPONSE_KEYS.has(k))) {
    return { ok: false, error: 'malformed-model-response' };
  }
  if (!VERDICTS.has(raw.verdict)) return { ok: false, error: 'malformed-model-response' };
  if (raw.usage != null && !isPlainObject(raw.usage)) return { ok: false, error: 'malformed-model-response' };
  if (typeof raw.summary !== 'string' || raw.summary.length < 1 || raw.summary.length > 1000) {
    return { ok: false, error: 'malformed-model-response' };
  }
  if (!Array.isArray(raw.evidenceRefs) || !raw.evidenceRefs.every((r) => typeof r === 'string' && REF_RE.test(r))) {
    return { ok: false, error: 'malformed-model-response' };
  }
  if (!Array.isArray(raw.uncertainty) || !raw.uncertainty.every((u) => typeof u === 'string' && u.length >= 1 && u.length <= 500)) {
    return { ok: false, error: 'malformed-model-response' };
  }
  if ((raw.verdict === 'PASS' || raw.verdict === 'FAIL') && raw.evidenceRefs.length === 0) {
    return { ok: false, error: 'malformed-model-response' };
  }
  if ((raw.verdict === 'INCONCLUSIVE' || raw.verdict === 'BLOCKED') && raw.uncertainty.length === 0) {
    return { ok: false, error: 'malformed-model-response' };
  }
  if (raw.action !== undefined) {
    if (raw.action !== 'call_tool' || raw.verdict !== 'INCONCLUSIVE'
      || typeof raw.toolName !== 'string' || !raw.toolName || !isPlainObject(raw.args)) {
      return { ok: false, error: 'malformed-model-response' };
    }
  }
  return { ok: true, value: raw };
}

/**
 * Fake local-only adapter for WP-5.2 tests. Never performs network I/O.
 */
export function createFakeLocalAdapter({
  provider = 'local-fake',
  model = 'fake-v1',
  available = true,
  unavailableReason = 'provider-unavailable',
  respond = () => ({ verdict: 'INCONCLUSIVE', summary: 'default-fake', evidenceRefs: [], uncertainty: ['fake-default'] }),
} = {}) {
  return {
    provider,
    model,
    available,
    unavailableReason,
    complete: (req) => respond(req),
  };
}

/**
 * Provider-neutral model runner with bounded redacted traces, cancellation,
 * timeouts, and BLOCKED handling for unavailable providers. No automatic fallback.
 */
export function createModelRunner({
  adapter = null,
  promptTemplateVersion = 'v1',
  timeoutMs = 5000,
  maxTraceEntries = 32,
  maxTraceBytes = 16384,
} = {}) {
  const traces = [];
  let traceBytes = 0;
  let traceTruncated = false;

  function appendTrace(entry) {
    if (traceTruncated || traces.length >= maxTraceEntries) {
      traceTruncated = true;
      return null;
    }
    const clean = redactValue(entry);
    const bytes = Buffer.byteLength(JSON.stringify(clean), 'utf8');
    if (traceBytes + bytes > maxTraceBytes) {
      traceTruncated = true;
      return null;
    }
    traceBytes += bytes;
    traces.push(clean);
    return clean.traceRef;
  }

  async function run({ runId, prompt, signal, controller } = {}) {
    if (!adapter || typeof adapter.complete !== 'function' || adapter.available !== true) {
      return {
        status: 'BLOCKED',
        reason: adapter?.unavailableReason || 'provider-unavailable',
        modelTrace: null,
      };
    }

    if (controller) {
      const budgetCheck = controller.consumeModelCall();
      if (!budgetCheck.ok) {
        return { status: 'INCONCLUSIVE', reason: budgetCheck.error, modelTrace: null };
      }
    }

    const provider = String(adapter.provider || 'unknown-provider').slice(0, 80);
    const model = String(adapter.model || 'unknown-model').slice(0, 80);
    const traceRef = `trace-${traces.length + 1}`;
    const makeTraceMeta = (ref) => ({
      provider,
      model,
      promptTemplateVersion,
      traceRefs: ref ? [ref] : [],
      redaction: 'secrets-and-bearer-tokens-redacted',
    });

    if (signal?.aborted) {
      const ref = appendTrace({ traceRef, runId, status: 'cancelled', error: 'model-cancelled' });
      return { status: 'INCONCLUSIVE', reason: 'model-cancelled', modelTrace: makeTraceMeta(ref) };
    }

    const ac = new AbortController();
    const onAbort = () => ac.abort('external-abort');
    signal?.addEventListener('abort', onAbort, { once: true });

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ac.abort('timeout');
    }, timeoutMs);

    const started = Date.now();
    const redactedPrompt = redactValue(prompt);

    try {
      const raw = await Promise.race([
        Promise.resolve().then(() => adapter.complete({
          runId,
          prompt: redactedPrompt,
          promptTemplateVersion,
          signal: ac.signal,
        })),
        new Promise((_, reject) => {
          ac.signal.addEventListener('abort', () => {
            reject(new Error(timedOut ? 'model-timeout' : 'model-cancelled'));
          }, { once: true });
        }),
      ]);

      const redactedResp = redactValue(raw);
      const valid = validateModelResponse(redactedResp);
      if (!valid.ok) {
        const ref = appendTrace({
          traceRef,
          runId,
          status: 'malformed',
          durationMs: Date.now() - started,
          error: valid.error,
        });
        return { status: 'INCONCLUSIVE', reason: valid.error, modelTrace: makeTraceMeta(ref) };
      }

      const ref = appendTrace({
        traceRef,
        runId,
        status: 'ok',
        durationMs: Date.now() - started,
        prompt: redactedPrompt,
        verdict: valid.value.verdict,
        usage: valid.value.usage ?? null,
      });
      return {
        status: 'OK',
        response: valid.value,
        modelTrace: makeTraceMeta(ref),
      };
    } catch (err) {
      const reason = timedOut
        ? 'model-timeout'
        : signal?.aborted
          ? 'model-cancelled'
          : 'model-adapter-error';
      // Arbitrary exception text can contain credentials or response bodies.
      const message = typeof err?.message === 'string' ? err.message : '';
      const allowed = provider === 'gemini'
        ? /^gemini-(?:http-[1-5][0-9]{2}|network-error|empty-response|invalid-json|invalid-response-shape|incomplete-response|request-failed|timeout|cancelled)$/
        : provider === 'groq'
          ? /^groq-(?:http-400:(?:model-access|unsupported-param|malformed-request)|http-[1-5][0-9]{2}|empty-response|invalid-json|invalid-response-shape|incomplete-response|request-failed|timeout|cancelled)$/
          : null;
      const detail = allowed?.test(message) ? message : 'unclassified-adapter-error';
      const ref = appendTrace({
        traceRef,
        runId,
        status: 'error',
        durationMs: Date.now() - started,
        error: reason,
        detail,
      });
      return { status: 'INCONCLUSIVE', reason, diagnostic: detail, modelTrace: makeTraceMeta(ref) };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  return {
    run,
    getTraces: () => traces.map((t) => ({ ...t })),
    isTraceTruncated: () => traceTruncated,
  };
}
