import { PROVIDER_DEFAULTS, resolveProviderConfig } from './provider-config.mjs';

function extractGroqUsage(usage) {
  if (!usage || typeof usage !== 'object') return null;
  const out = {};
  if (Number.isInteger(usage.prompt_tokens)) out.promptTokens = usage.prompt_tokens;
  if (Number.isInteger(usage.completion_tokens)) out.completionTokens = usage.completion_tokens;
  if (Number.isInteger(usage.total_tokens)) out.totalTokens = usage.total_tokens;
  return Object.keys(out).length > 0 ? out : null;
}

const UNSUPPORTED_GROQ_PARAMS = new Set([
  'reasoning_format',
  'reasoning_effort',
  'response_format',
  'max_completion_tokens',
  'max_tokens',
]);

async function classifyGroqHttpError(res) {
  if (res.status !== 400) return `groq-http-${res.status}`;
  let errObj = null;
  try {
    const parsed = await res.json();
    errObj = parsed?.error && typeof parsed.error === 'object' ? parsed.error : null;
  } catch {
    errObj = null;
  }
  const code = typeof errObj?.code === 'string' ? errObj.code.toLowerCase() : '';
  const type = typeof errObj?.type === 'string' ? errObj.type.toLowerCase() : '';
  const param = typeof errObj?.param === 'string' ? errObj.param.toLowerCase() : '';
  if (code === 'model_not_found' || code === 'model_decommissioned' || param === 'model') {
    return 'groq-http-400:model-access';
  }
  if (code === 'unsupported_parameter' || code === 'unknown_parameter' || UNSUPPORTED_GROQ_PARAMS.has(param)) {
    return 'groq-http-400:unsupported-param';
  }
  if (type === 'invalid_request_error') {
    return 'groq-http-400:malformed-request';
  }
  return 'groq-http-400';
}

/**
 * Groq adapter for configured models behind createModelRunner().
 * Uses Groq Chat Completions (max_completion_tokens, json_object with JSON system instruction,
 * reasoning_format/reasoning_effort per Groq Qwen3 docs), normalizes snake_case usage,
 * and sanitizes errors without automatic fallback or credential leaks.
 */
export function createGroqAdapter({
  model,
  env = process.env,
  maxCompletionTokens = 512,
  timeoutMs = 5000,
  reasoningFormat,
  reasoningEffort,
  fetchImpl = fetch,
} = {}) {
  if (!Number.isInteger(maxCompletionTokens) || maxCompletionTokens < 1 || maxCompletionTokens > 8192) {
    return { provider: 'groq', model: model ?? PROVIDER_DEFAULTS.groq.model, available: false, unavailableReason: 'invalid-max-completion-tokens' };
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300000) {
    return { provider: 'groq', model: model ?? PROVIDER_DEFAULTS.groq.model, available: false, unavailableReason: 'invalid-timeout-ms' };
  }

  const cfg = resolveProviderConfig({ provider: 'groq', model, env });
  if (!cfg.ok) {
    return {
      provider: 'groq',
      model: model ?? PROVIDER_DEFAULTS.groq.model,
      available: false,
      unavailableReason: cfg.error,
    };
  }

  const isGptOss = /^openai\/gpt-oss-(?:20b|120b)$/.test(cfg.safeSummary.model);
  const effectiveFormat = reasoningFormat === undefined ? (isGptOss ? null : 'hidden') : reasoningFormat;
  const effectiveEffort = reasoningEffort === undefined ? (isGptOss ? 'low' : 'none') : reasoningEffort;

  return {
    provider: cfg.safeSummary.provider,
    model: cfg.safeSummary.model,
    available: true,
    safeSummary: cfg.safeSummary,
    async complete({ prompt, signal }) {
      if (signal?.aborted) throw new Error('groq-cancelled');
      // Groq json_object mode requires the word "json" in messages; provide a strict JSON system instruction.
      const req = cfg.buildRequest({
        prompt,
        systemPrompt: 'Respond strictly with a valid JSON object matching the requested schema.',
      });
      req.body.max_completion_tokens = maxCompletionTokens;
      if (effectiveFormat) req.body.reasoning_format = effectiveFormat;
      if (effectiveEffort) req.body.reasoning_effort = effectiveEffort;

      const ac = new AbortController();
      const onAbort = () => ac.abort('cancelled');
      signal?.addEventListener('abort', onAbort, { once: true });
      const timer = setTimeout(() => ac.abort('timeout'), timeoutMs);

      try {
        const res = await fetchImpl(req.url, {
          method: 'POST',
          headers: req.headers,
          body: JSON.stringify(req.body),
          signal: ac.signal,
        });
        if (!res.ok) {
          throw new Error(await classifyGroqHttpError(res));
        }

        const json = await res.json();
        const usage = extractGroqUsage(json?.usage);
        const choice = json?.choices?.[0];
        const refusal = choice?.message?.refusal;
        const finishReason = choice?.finish_reason;

        if (typeof refusal === 'string' && refusal.trim().length > 0) {
          return {
            verdict: 'INCONCLUSIVE',
            summary: 'groq-refusal',
            evidenceRefs: [],
            uncertainty: ['model-refusal:refusal'],
            ...(usage ? { usage } : {}),
          };
        }
        if (finishReason === 'content_filter') {
          return {
            verdict: 'INCONCLUSIVE',
            summary: 'groq-refusal:content_filter',
            evidenceRefs: [],
            uncertainty: ['model-refusal:content_filter'],
            ...(usage ? { usage } : {}),
          };
        }
        if (finishReason && finishReason !== 'stop') throw new Error('groq-incomplete-response');

        const text = choice?.message?.content;
        if (typeof text !== 'string' || text.trim().length === 0) {
          throw new Error('groq-empty-response');
        }

        let parsed;
        try {
          parsed = JSON.parse(text);
        } catch {
          throw new Error('groq-invalid-json');
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('groq-invalid-response-shape');
        }
        return usage && parsed.usage === undefined ? { ...parsed, usage } : parsed;
      } catch (err) {
        if (signal?.aborted) throw new Error('groq-cancelled');
        if (ac.signal.aborted) throw new Error('groq-timeout');
        const msg = String(err?.message ?? '');
        if (/^groq-(http-400:(model-access|unsupported-param|malformed-request)|http-\d+|empty-response|invalid-json|invalid-response-shape|incomplete-response)$/.test(msg)) {
          throw err;
        }
        throw new Error('groq-request-failed');
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      }
    },
  };
}
