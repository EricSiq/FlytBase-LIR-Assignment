import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SYNTHETIC_SMOKE_OBSERVATION, runProviderSmokeTest } from '../src/provider-smoke.mjs';

test('runProviderSmokeTest marks live calls BLOCKED without owner approval and makes zero network calls', async () => {
  let called = 0;
  const report = await runProviderSmokeTest({
    approvedForExternalCalls: false,
    env: { GEMINI_API_KEY: 'gem-secret', GROQ_API: 'groq-secret' },
    fetchImpl: async () => {
      called += 1;
      throw new Error('must-not-call');
    },
  });

  assert.equal(called, 0);
  assert.equal(report.approvedForExternalCalls, false);
  assert.equal(report.results.length, 2);
  assert.equal(report.results[0].status, 'BLOCKED');
  assert.equal(report.results[0].passedLocalValidation, false);
  assert.equal(typeof report.results[0].timestamp, 'string');
  assert.equal(report.results[0].error, 'owner-approval-required-for-external-calls');
  assert.equal(report.results[1].status, 'BLOCKED');
  assert.equal(report.results[1].passedLocalValidation, false);
  assert.equal(report.results[1].error, 'owner-approval-required-for-external-calls');
  assert.equal(JSON.stringify(report).includes('gem-secret'), false);
  assert.equal(JSON.stringify(report).includes('groq-secret'), false);
});

test('runProviderSmokeTest sends identical synthetic text with mocked fetch when approved and records sanitized results', async () => {
  const seenPrompts = [];
  const report = await runProviderSmokeTest({
    approvedForExternalCalls: true,
    maxTokens: 999, // capped to 256
    env: { GEMINI_API_KEY: 'gem-secret-123', GROQ_API: 'groq-secret-456' },
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body);
      if (url.includes('generativelanguage.googleapis.com')) {
        seenPrompts.push(body.contents[0].parts[0].text);
        return {
          ok: true,
          json: async () => ({
            candidates: [{ content: { parts: [{ text: JSON.stringify({ verdict: 'FAIL', summary: 'disconnected shown live', evidenceRefs: ['ev-smoke-1'], uncertainty: ['stale-displayed-as-live'] }) }] } }],
            usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 15, totalTokenCount: 35 },
          }),
        };
      }
      seenPrompts.push(body.messages[1].content);
      return {
        ok: true,
        json: async () => ({
          choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ verdict: 'FAIL', summary: 'disconnected shown live', evidenceRefs: ['ev-smoke-1'], uncertainty: ['stale-displayed-as-live'] }) } }],
          usage: { prompt_tokens: 21, completion_tokens: 16, total_tokens: 37 },
        }),
      };
    },
  });

  assert.equal(report.maxTokens, 256);
  assert.equal(report.maxCallsPerProvider, 1);
  assert.equal(seenPrompts.length, 2);
  assert.equal(seenPrompts[0], seenPrompts[1]);
  assert.equal(seenPrompts[0], JSON.stringify(SYNTHETIC_SMOKE_OBSERVATION));

  assert.equal(report.results[0].provider, 'gemini');
  assert.equal(report.results[0].status, 'OK');
  assert.equal(report.results[0].passedLocalValidation, true);
  assert.equal(typeof report.results[0].timestamp, 'string');
  assert.deepEqual(report.results[0].usage, { promptTokens: 20, completionTokens: 15, totalTokens: 35 });

  assert.equal(report.results[1].provider, 'groq');
  assert.equal(report.results[1].status, 'OK');
  assert.equal(report.results[1].passedLocalValidation, true);
  assert.deepEqual(report.results[1].usage, { promptTokens: 21, completionTokens: 16, totalTokens: 37 });

  const serialized = JSON.stringify(report);
  assert.equal(serialized.includes('gem-secret-123'), false);
  assert.equal(serialized.includes('groq-secret-456'), false);
});


test('smoke test reports sanitized provider HTTP diagnostics', async () => {
  const report = await runProviderSmokeTest({ approvedForExternalCalls: true, envPath: null,
    env: { GEMINI_API_KEY: 'secret-a', GROQ_API: 'secret-b' },
    fetchImpl: async (url) => ({ ok: false, status: url.includes('googleapis') ? 404 : 401 }) });
  assert.equal(report.results[0].status, 'INCONCLUSIVE');
  assert.equal(report.results[0].diagnostic, 'gemini-http-404');
  assert.equal(report.results[0].errorCategory, 'invalid-response');
  assert.equal(report.results[1].status, 'INCONCLUSIVE');
  assert.equal(report.results[1].diagnostic, 'groq-http-401');
  assert.equal(report.results[1].errorCategory, 'auth-or-rate-limit');
  assert.equal(typeof report.results[1].suggestedNextAction, 'string');
  assert.equal(JSON.stringify(report).includes('secret-'), false);
});

test('smoke test classifies Groq 400 and Gemini network failure safely without leaking raw messages', async () => {
  const report = await runProviderSmokeTest({
    approvedForExternalCalls: true,
    envPath: null,
    env: { GEMINI_API_KEY: 'secret-a', GROQ_API: 'secret-b' },
    fetchImpl: async (url) => {
      if (url.includes('googleapis')) throw new TypeError('RAW_NET_SECRET_DETAIL');
      return {
        ok: false,
        status: 400,
        json: async () => ({ error: { code: 'model_not_found', param: 'model', message: 'RAW_GROQ_SECRET_BODY' } }),
      };
    },
  });
  assert.equal(report.results[0].status, 'INCONCLUSIVE');
  assert.equal(report.results[0].requestCount, 1);
  assert.equal(report.results[0].diagnostic, 'gemini-network-error');
  assert.equal(report.results[0].errorCategory, 'network-failure');
  assert.equal(report.results[1].status, 'INCONCLUSIVE');
  assert.equal(report.results[1].requestCount, 1);
  assert.equal(report.results[1].diagnostic, 'groq-http-400:model-access');
  assert.equal(report.results[1].errorCategory, 'model-access');
  const serialized = JSON.stringify(report);
  assert.equal(serialized.includes('RAW_NET_SECRET_DETAIL'), false);
  assert.equal(serialized.includes('RAW_GROQ_SECRET_BODY'), false);
});

test('smoke test makes at most 1 HTTP request per provider on Gemini timeout and scrubs secrets in 400 fields', async () => {
  let geminiCalls = 0;
  let groqCalls = 0;
  const report = await runProviderSmokeTest({
    approvedForExternalCalls: true,
    envPath: null,
    timeoutMs: 25,
    env: { GEMINI_API_KEY: 'gem-key-secret', GROQ_API: 'groq-key-secret' },
    fetchImpl: async (url, init) => {
      if (url.includes('googleapis')) {
        geminiCalls += 1;
        return new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        });
      }
      groqCalls += 1;
      return {
        ok: false,
        status: 400,
        json: async () => ({ error: { code: 'groq-key-secret', param: 'groq-key-secret', message: 'groq-key-secret' } }),
      };
    },
  });
  assert.equal(geminiCalls, 1);
  assert.equal(groqCalls, 1);
  assert.equal(report.results[0].requestCount, 1);
  assert.equal(report.results[0].status, 'INCONCLUSIVE');
  assert.equal(report.results[0].errorCategory, 'provider-timeout');
  assert.equal(report.results[1].requestCount, 1);
  assert.equal(report.results[1].diagnostic, 'groq-http-400');
  assert.equal(report.results[1].errorCategory, 'http-400-unclassified');
  assert.equal(JSON.stringify(report).includes('groq-key-secret'), false);
  assert.equal(JSON.stringify(report).includes('gem-key-secret'), false);
});
