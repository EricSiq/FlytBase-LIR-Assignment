import { existsSync, readFileSync } from 'node:fs';

const MODEL_NAME_RE = /^[A-Za-z0-9._:/-]{1,120}$/;

export const PROVIDER_DEFAULTS = Object.freeze({
  gemini: Object.freeze({
    model: 'gemini-3.8-flash',
    endpointBase: 'https://generativelanguage.googleapis.com/v1beta/models',
    authHeaderName: 'x-goog-api-key',
  }),
  groq: Object.freeze({
    model: 'openai/gpt-oss-120b',
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    authHeaderName: 'authorization',
  }),
});

function nonEmptyEnv(val) {
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : null;
}

/**
 * Loads KEY=VALUE pairs from a local .env file into a fresh env object without mutating
 * or logging secrets. Existing baseEnv keys take precedence.
 */
export function loadLocalEnv(envPath = '.env', baseEnv = process.env) {
  const merged = { ...baseEnv };
  if (!envPath || !existsSync(envPath)) return merged;
  const raw = readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!Object.hasOwn(merged, key) || merged[key] === '') {
      merged[key] = val;
    }
  }
  return merged;
}

/**
 * Resolves explicit Gemini or Groq provider configuration without automatic fallback.
 * Never returns or logs raw API keys in safeSummary or error messages.
 */
export function resolveProviderConfig({ provider, model, env = process.env } = {}) {
  const selected = (provider ?? nonEmptyEnv(env.TESTING_MODEL_PROVIDER) ?? '').trim().toLowerCase();
  if (!selected) return { ok: false, error: 'provider-not-selected' };
  if (selected !== 'gemini' && selected !== 'groq') return { ok: false, error: 'unsupported-provider' };

  const defaults = PROVIDER_DEFAULTS[selected];
  const envModel = selected === 'gemini' ? nonEmptyEnv(env.TESTING_GEMINI_MODEL) : nonEmptyEnv(env.TESTING_GROQ_MODEL);
  const resolvedModel = (model ?? envModel ?? defaults.model).trim();
  if (!MODEL_NAME_RE.test(resolvedModel) || resolvedModel.includes('..')) {
    return { ok: false, error: 'invalid-model-name' };
  }

  let apiKey = null;
  let credentialSource = null;
  if (selected === 'gemini') {
    apiKey = nonEmptyEnv(env.GEMINI_API_KEY);
    if (!apiKey) return { ok: false, error: 'missing-gemini-credentials' };
    credentialSource = 'GEMINI_API_KEY';
  } else {
    const groqPrimary = nonEmptyEnv(env.GROQ_API);
    const groqAlias = nonEmptyEnv(env.GROQ_API_KEY);
    if (groqPrimary && groqAlias && groqPrimary !== groqAlias) {
      return { ok: false, error: 'conflicting-groq-credentials' };
    }
    apiKey = groqPrimary ?? groqAlias;
    if (!apiKey) return { ok: false, error: 'missing-groq-credentials' };
    credentialSource = groqPrimary ? 'GROQ_API' : 'GROQ_API_KEY';
  }

  const endpoint = selected === 'gemini'
    ? `${defaults.endpointBase}/${encodeURIComponent(resolvedModel)}:generateContent`
    : defaults.endpoint;

  const safeSummary = Object.freeze({
    provider: selected,
    model: resolvedModel,
    endpoint,
    authHeaderName: defaults.authHeaderName,
    credentialSource,
    credentialPresent: true,
  });

  function buildRequest({ prompt, systemPrompt = '' } = {}) {
    const promptText = typeof prompt === 'string' ? prompt : JSON.stringify(prompt ?? '');
    if (selected === 'gemini') {
      return {
        url: endpoint,
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: {
          ...(systemPrompt ? { systemInstruction: { parts: [{ text: systemPrompt }] } } : {}),
          contents: [{ parts: [{ text: promptText }] }],
          generationConfig: { responseMimeType: 'application/json' },
        },
      };
    }
    return {
      url: endpoint,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body: {
        model: resolvedModel,
        messages: [
          ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
          { role: 'user', content: promptText },
        ],
        response_format: { type: 'json_object' },
      },
    };
  }

  return { ok: true, safeSummary, buildRequest };
}

/**
 * Builds an adapter for testing-system's createModelRunner().
 * Returns available: false (BLOCKED) if provider or credentials are missing/conflicting.
 */
export function createConfiguredProviderAdapter({
  provider,
  model,
  env = process.env,
  fetchImpl = fetch,
} = {}) {
  const cfg = resolveProviderConfig({ provider, model, env });
  if (!cfg.ok) {
    return {
      provider: (provider ?? env.TESTING_MODEL_PROVIDER ?? 'unconfigured') || 'unconfigured',
      model: model ?? 'unconfigured',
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
      const req = cfg.buildRequest({ prompt });
      const res = await fetchImpl(req.url, {
        method: 'POST',
        headers: req.headers,
        body: JSON.stringify(req.body),
        signal,
      });
      if (!res.ok) throw new Error(`provider-http-${res.status}`);
      const json = await res.json();
      const text = cfg.safeSummary.provider === 'gemini'
        ? json?.candidates?.[0]?.content?.parts?.[0]?.text
        : json?.choices?.[0]?.message?.content;
      if (typeof text !== 'string') throw new Error('empty-provider-response');
      return JSON.parse(text);
    },
  };
}
