import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redactValue } from '../src/artifact-store.mjs';
import { createModelRunner } from '../src/model-adapter.mjs';
import {
  PROVIDER_DEFAULTS,
  createConfiguredProviderAdapter,
  loadLocalEnv,
  resolveProviderConfig,
} from '../src/provider-config.mjs';

test('resolveProviderConfig enforces explicit provider selection, defaults, and no automatic fallback', () => {
  assert.equal(PROVIDER_DEFAULTS.gemini.model, 'gemini-3.8-flash');
  assert.equal(PROVIDER_DEFAULTS.groq.model, 'openai/gpt-oss-120b');

  // Unset provider never falls back even when both keys exist.
  const noProvider = resolveProviderConfig({
    env: { GEMINI_API_KEY: 'gem-key', GROQ_API: 'groq-key' },
  });
  assert.equal(noProvider.ok, false);
  assert.equal(noProvider.error, 'provider-not-selected');

  // Missing Gemini key does not fall back to Groq.
  const missingGem = resolveProviderConfig({
    provider: 'gemini',
    env: { GROQ_API: 'groq-key' },
  });
  assert.equal(missingGem.ok, false);
  assert.equal(missingGem.error, 'missing-gemini-credentials');

  // Unsupported provider & unsafe model name rejected.
  assert.equal(resolveProviderConfig({ provider: 'openai', env: {} }).error, 'unsupported-provider');
  assert.equal(resolveProviderConfig({
    provider: 'gemini',
    model: '../evil',
    env: { GEMINI_API_KEY: 'gem-key' },
  }).error, 'invalid-model-name');
});

test('resolveProviderConfig supports GROQ_API, GROQ_API_KEY alias, and rejects conflicting values', () => {
  const primary = resolveProviderConfig({
    provider: 'groq',
    env: { GROQ_API: 'gsk-primary' },
  });
  assert.equal(primary.ok, true);
  assert.equal(primary.safeSummary.model, 'openai/gpt-oss-120b');
  assert.equal(primary.safeSummary.credentialSource, 'GROQ_API');
  assert.equal(primary.safeSummary.endpoint, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(JSON.stringify(primary.safeSummary).includes('gsk-primary'), false);

  const alias = resolveProviderConfig({
    provider: 'groq',
    env: { GROQ_API_KEY: 'gsk-alias' },
  });
  assert.equal(alias.ok, true);
  assert.equal(alias.safeSummary.credentialSource, 'GROQ_API_KEY');

  const identical = resolveProviderConfig({
    provider: 'groq',
    env: { GROQ_API: 'gsk-same', GROQ_API_KEY: 'gsk-same' },
  });
  assert.equal(identical.ok, true);

  const conflict = resolveProviderConfig({
    provider: 'groq',
    env: { GROQ_API: 'gsk-one', GROQ_API_KEY: 'gsk-two' },
  });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.error, 'conflicting-groq-credentials');
});

test('createConfiguredProviderAdapter works offline with mocked fetch, redacts headers, and returns BLOCKED when unconfigured', async () => {
  // Missing credentials -> BLOCKED in model runner.
  const blockedAdapter = createConfiguredProviderAdapter({ provider: 'gemini', env: {} });
  const blockedRunner = createModelRunner({ adapter: blockedAdapter });
  const blockedOut = await blockedRunner.run({ runId: 'run-1', prompt: 'hello' });
  assert.equal(blockedOut.status, 'BLOCKED');
  assert.equal(blockedOut.reason, 'missing-gemini-credentials');

  // Offline mocked Gemini call.
  let seenUrl = null;
  let seenHeaders = null;
  const gemAdapter = createConfiguredProviderAdapter({
    env: { TESTING_MODEL_PROVIDER: 'gemini', GEMINI_API_KEY: 'gem-dummy-secret' },
    fetchImpl: async (url, init) => {
      seenUrl = url;
      seenHeaders = init.headers;
      return {
        ok: true,
        json: async () => ({
          candidates: [{
            content: {
              parts: [{ text: JSON.stringify({ verdict: 'PASS', summary: 'ok', evidenceRefs: ['ev-1'], uncertainty: [] }) }],
            },
          }],
        }),
      };
    },
  });
  assert.equal(JSON.stringify(gemAdapter).includes('gem-dummy-secret'), false);

  const runner = createModelRunner({ adapter: gemAdapter });
  const res = await runner.run({ runId: 'run-1', prompt: 'check' });
  assert.equal(res.status, 'OK');
  assert.equal(seenUrl, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent');
  assert.equal(seenHeaders['x-goog-api-key'], 'gem-dummy-secret');
  assert.equal(redactValue(seenHeaders)['x-goog-api-key'], '[REDACTED]');
});

test('loadLocalEnv parses temp .env safely without mutating baseEnv or overwriting existing keys', () => {
  const dir = mkdtempSync(join(tmpdir(), 'env-loader-'));
  try {
    const envFile = join(dir, '.env');
    writeFileSync(envFile, '# comment\nGEMINI_API_KEY="gem-from-file"\nGROQ_API=groq-from-file\n', 'utf8');
    const base = { GEMINI_API_KEY: 'gem-override' };
    const loaded = loadLocalEnv(envFile, base);
    assert.equal(loaded.GEMINI_API_KEY, 'gem-override');
    assert.equal(loaded.GROQ_API, 'groq-from-file');
    assert.equal(base.GROQ_API, undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
