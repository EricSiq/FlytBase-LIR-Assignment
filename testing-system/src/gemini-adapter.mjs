import { resolveProviderConfig } from './provider-config.mjs';

const REFUSAL_REASONS = new Set(['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII']);

function extractUsage(meta) {
  if (!meta || typeof meta !== 'object') return null;
  const out = {};
  if (Number.isInteger(meta.promptTokenCount)) out.promptTokens = meta.promptTokenCount;
  if (Number.isInteger(meta.candidatesTokenCount)) out.completionTokens = meta.candidatesTokenCount;
  if (Number.isInteger(meta.totalTokenCount)) out.totalTokens = meta.totalTokenCount;
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * Gemini adapter for testing-system's createModelRunner().
 * Enforces maxOutputTokens, timeout/cancellation, local response validation,
 * and sanitized errors without recording credentials.
 */
export function createGeminiAdapter({
  model,
  env = process.env,
  maxOutputTokens = 512,
  timeoutMs = 5000,
  retryOnTimeout = false,
  fetchImpl = fetch,
} = {}) {
  if (!Number.isInteger(maxOutputTokens) || maxOutputTokens < 1 || maxOutputTokens > 8192) {
    return { provider: 'gemini', model: model ?? 'gemini-3.8-flash', available: false, unavailableReason: 'invalid-max-output-tokens' };
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300000) {
    return { provider: 'gemini', model: model ?? 'gemini-3.8-flash', available: false, unavailableReason: 'invalid-timeout-ms' };
  }

  const cfg = resolveProviderConfig({ provider: 'gemini', model, env });
  if (!cfg.ok) {
    return {
      provider: 'gemini',
      model: model ?? 'gemini-3.8-flash',
      available: false,
      unavailableReason: cfg.error,
    };
  }

  return {
    provider: cfg.safeSummary.provider,
    model: cfg.safeSummary.model,
    available: true,
    safeSummary: cfg.safeSummary,
    async complete({ prompt, signal }) {
      if (signal?.aborted) throw new Error('gemini-cancelled');
      const req = cfg.buildRequest({ prompt });
      req.body.generationConfig = {
        ...req.body.generationConfig,
        maxOutputTokens,
      };

      const maxAttempts = retryOnTimeout === true ? 2 : 1;
      let lastStages = null;
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        const attemptTimeoutMs = attempt === 1 ? timeoutMs : Math.min(timeoutMs * 2, 300000);
        const ac = new AbortController();
        const onAbort = () => ac.abort('cancelled');
        signal?.addEventListener('abort', onAbort, { once: true });
        const timer = setTimeout(() => ac.abort('timeout'), attemptTimeoutMs);
        const tStart = Date.now();
        let stage = 'connect-or-ttfb';
        let headersMs = null;
        let bodyMs = null;

        try {
          const res = await fetchImpl(req.url, {
            method: 'POST',
            headers: req.headers,
            body: JSON.stringify(req.body),
            signal: ac.signal,
          });
          headersMs = Date.now() - tStart;
          if (!res.ok) {
            throw new Error(`gemini-http-${res.status}`);
          }

          stage = 'response-body';
          const tBody = Date.now();
          const json = await res.json();
          bodyMs = Date.now() - tBody;
          lastStages = { attempt, stage: 'complete', headersMs, bodyMs, totalMs: Date.now() - tStart };

          const usage = extractUsage(json?.usageMetadata);
          const blockReason = json?.promptFeedback?.blockReason;
          const candidate = json?.candidates?.[0];
          const finishReason = candidate?.finishReason;

          if (typeof blockReason === 'string' && blockReason.length > 0) {
            return {
              verdict: 'INCONCLUSIVE',
              summary: `gemini-refusal:${blockReason}`,
              evidenceRefs: [],
              uncertainty: [`model-refusal:${blockReason}`],
              ...(usage ? { usage } : {}),
            };
          }
          if (typeof finishReason === 'string' && REFUSAL_REASONS.has(finishReason)) {
            return {
              verdict: 'INCONCLUSIVE',
              summary: `gemini-refusal:${finishReason}`,
              evidenceRefs: [],
              uncertainty: [`model-refusal:${finishReason}`],
              ...(usage ? { usage } : {}),
            };
          }
          if (finishReason && finishReason !== 'STOP') throw new Error('gemini-incomplete-response');

          const text = candidate?.content?.parts?.[0]?.text;
          if (typeof text !== 'string' || text.trim().length === 0) {
            throw new Error('gemini-empty-response');
          }

          let parsed;
          try {
            parsed = JSON.parse(text);
          } catch {
            throw new Error('gemini-invalid-json');
          }
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error('gemini-invalid-response-shape');
          }
          return usage && parsed.usage === undefined ? { ...parsed, usage } : parsed;
        } catch (err) {
          lastStages = { attempt, stage, headersMs, bodyMs, totalMs: Date.now() - tStart };
          if (signal?.aborted) throw new Error('gemini-cancelled');
          if (ac.signal.aborted) {
            if (attempt < maxAttempts) continue;
            const outErr = new Error('gemini-timeout');
            outErr.timingStages = lastStages;
            throw outErr;
          }
          const msg = String(err?.message ?? '');
          if (/^gemini-(http-\d+|empty-response|invalid-json|invalid-response-shape|incomplete-response)$/.test(msg)) {
            err.timingStages = lastStages;
            throw err;
          }
          const netErr = new Error(stage === 'connect-or-ttfb' ? 'gemini-network-error' : 'gemini-request-failed');
          netErr.timingStages = lastStages;
          throw netErr;
        } finally {
          clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
        }
      }
    },
  };
}
