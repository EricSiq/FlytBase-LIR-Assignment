import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runScopedInvestigationWorkflow } from '../src/investigation-workflow.mjs';

test('scoped investigation workflow runs deterministic healthy + switchable-defect cases and keeps live model + blind evaluation BLOCKED without approval', async () => {
  const artifactRootDir = mkdtempSync(join(tmpdir(), 'inv-wf-blocked-'));
  try {
    const report = await runScopedInvestigationWorkflow({
      provider: 'gemini',
      approvedForExternalCalls: false,
      artifactRootDir,
    });

    assert.equal(report.blindEvaluationStatus, 'BLOCKED');
    assert.deepEqual(report.deterministicCounts, {
      total: 3, PASS: 1, FAIL: 2, INCONCLUSIVE: 0, BLOCKED: 0,
    });
    assert.equal(report.providerCounts.blocked, 3);
    assert.equal(report.caseResults[0].deterministicVerdict, 'PASS');
    assert.equal(report.caseResults[1].deterministicVerdict, 'FAIL');
    assert.equal(report.caseResults[2].deterministicVerdict, 'FAIL');
    assert.equal(existsSync(report.caseResults[0].manifestPath), true);
    const manifest = JSON.parse(readFileSync(report.caseResults[0].manifestPath, 'utf8'));
    assert.equal(manifest.artifacts[0].evidenceRef, 'ev-healthy-1');
  } finally {
    rmSync(artifactRootDir, { recursive: true, force: true });
  }
});

test('scoped investigation workflow reports separate Gemini and Groq provider counts, abstentions, errors, and budget enforcement', async () => {
  // Mocked Gemini: 1 PASS (agrees), 1 refusal/abstention (INCONCLUSIVE), 1 HTTP 500 error (INCONCLUSIVE).
  let gemIdx = 0;
  const gemReport = await runScopedInvestigationWorkflow({
    provider: 'gemini',
    approvedForExternalCalls: true,
    env: { GEMINI_API_KEY: 'gem-secret-wf' },
    fetchImpl: async (_url, init) => {
      assert.doesNotMatch(init.body, /defect|stale-as-live|replay-regression/i);
      gemIdx += 1;
      if (gemIdx === 1) {
        return {
          ok: true,
          json: async () => ({
            candidates: [{ content: { parts: [{ text: JSON.stringify({ verdict: 'PASS', summary: 'healthy', evidenceRefs: ['ev-healthy-1'], uncertainty: [] }) }] } }],
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10, totalTokenCount: 20 },
          }),
        };
      }
      if (gemIdx === 2) {
        return { ok: true, json: async () => ({ promptFeedback: { blockReason: 'SAFETY' } }) };
      }
      return { ok: false, status: 500 };
    },
  });

  assert.equal(gemReport.provider, 'gemini');
  assert.equal(gemReport.blindEvaluationStatus, 'BLOCKED');
  assert.equal(gemReport.providerCounts.PASS, 1);
  assert.equal(gemReport.providerCounts.abstentions, 2);
  assert.equal(gemReport.providerCounts.errors, 1);
  assert.equal(gemReport.providerCounts.agreesWithDeterministic, 1);
  assert.equal(gemReport.caseResults[0].budgetsUsed.modelCallsUsed, 1);
  assert.equal(JSON.stringify(gemReport).includes('gem-secret-wf'), false);

  // Mocked Groq: enforces controller maxModelCalls = 0 budget exhaustion cleanly.
  const groqBudgetBlocked = await runScopedInvestigationWorkflow({
    provider: 'groq',
    approvedForExternalCalls: true,
    env: { GROQ_API: 'groq-secret-wf' },
    budget: { maxToolCalls: 10, maxModelCalls: 0, maxWallClockMs: 5000, maxArtifactBytes: 65536 },
    fetchImpl: async () => { throw new Error('must-not-be-called-when-budget-0'); },
  });
  assert.equal(groqBudgetBlocked.provider, 'groq');
  assert.equal(groqBudgetBlocked.providerCounts.errors, 3);
  assert.equal(groqBudgetBlocked.caseResults[0].modelOutcome.reason, 'model-budget-exhausted');
});
