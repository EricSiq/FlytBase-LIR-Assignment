import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { evaluateHealthyDefectPair } from '../src/blinded-evaluation.mjs';

const base = { scenarioKind: 'marker', expectedMarkerId: 'marker-1', visibleMarkerIds: ['marker-1'], connectionStatus: 'connected', displayedState: 'live', displayedSeq: 1, targetSeq: 1, lastUpdateUtcMs: 10000, observedAtUtcMs: 12000, clockUncertaintyMs: 0, events: [{ seq: 1 }] }; // One synthetic clock.

test('private expected outcomes follow either case permutation after findings are locked', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'evaluation-order-'));
  try {
    for (const order of [0, 1]) {
      const report = await evaluateHealthyDefectPair({ healthyCase: base, defectCase: { ...base, visibleMarkerIds: [] }, randomCaseOrder: () => order, env: {}, envPath: null, artifactRootDir: join(dir, String(order)) });
      assert.equal(report.comparisons.every((c) => c.deterministicCorrect), true);
      assert.equal(report.comparisons[order === 0 ? 0 : 1].expectedBug, null);
      assert.equal(report.blindEvaluationStatus, 'BLOCKED');
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('pair evaluation requires artifacts and a supported provider', async () => {
  await assert.rejects(() => evaluateHealthyDefectPair({ randomCaseOrder: () => 0, healthyCase: base, defectCase: base }), /artifact-root-required/);
  await assert.rejects(() => evaluateHealthyDefectPair({ randomCaseOrder: () => 0, provider: 'unknown', artifactRootDir: 'unused' }), /unsupported-provider/);
});

test('missing marker evidence is inconclusive and model outcomes are locked', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'evaluation-contract-'));
  try {
    const report = await evaluateHealthyDefectPair({ randomCaseOrder: () => 0, healthyCase: { ...base, visibleMarkerIds: undefined }, defectCase: { ...base, visibleMarkerIds: [] }, env: {}, envPath: dir, artifactRootDir: dir });
    assert.equal(report.deterministicCounts.INCONCLUSIVE, 1);
    assert.equal(report.deterministicCounts.FAIL, 1);
    for (const run of report.lockedRuns) {
      const manifest = JSON.parse(readFileSync(run.manifestPath, 'utf8'));
      const findingEntry = manifest.artifacts.find((item) => item.name === 'deterministic-finding.json');
      assert.ok(findingEntry);
      const findingRaw = readFileSync(join(dir, run.aliasId, findingEntry.name));
      assert.equal(createHash('sha256').update(findingRaw).digest('hex'), findingEntry.sha256);
      assert.deepEqual(JSON.parse(findingRaw).uncertainty, run.deterministicReasons);
      const entry = manifest.artifacts.find((item) => item.name === 'model-result.json');
      assert.ok(entry);
      const raw = readFileSync(join(dir, run.aliasId, entry.name));
      assert.equal(createHash('sha256').update(raw).digest('hex'), entry.sha256);
      assert.equal(JSON.parse(raw).verdict, 'BLOCKED');
    }
    assert.equal(report.comparisons.find((item) => item.deterministicVerdict === 'INCONCLUSIVE').deterministicCorrect, null);
    assert.equal(report.comparisons.every((item) => item.agreesWithDeterministic === null), true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('retained evidence includes position and reconnect observations used by the oracle', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'position-evidence-'));
  try {
    const c = { scenarioKind: 'older-position', reconnected: true,
      expectedLatestPosition: { lat: 1, lon: 2, seq: 4 },
      displayedPosition: { lat: 1, lon: 2, seq: 4 } };
    const report = await evaluateHealthyDefectPair({ randomCaseOrder: () => 0, healthyCase: c, defectCase: { ...c, reconnected: undefined }, env: {}, envPath: null, artifactRootDir: dir });
    assert.equal(report.deterministicCounts.PASS, 1);
    assert.equal(report.deterministicCounts.INCONCLUSIVE, 1);
    const evidence = JSON.parse(readFileSync(join(dir, 'case-1', 'ev-1.json'), 'utf8'));
    assert.deepEqual(evidence.expectedLatestPosition, c.expectedLatestPosition);
    assert.deepEqual(evidence.displayedPosition, c.displayedPosition);
    assert.equal(evidence.reconnected, true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('position investigation receives position-specific requirements without marker prerequisites', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'position-requirements-'));
  try {
    const c = { scenarioKind: 'older-position', reconnected: true, expectedLatestPosition: { lat: 1, lon: 2, seq: 4 }, displayedPosition: { lat: 1, lon: 2, seq: 4 } };
    let seen = 0;
    await evaluateHealthyDefectPair({ randomCaseOrder: () => 0, healthyCase: c, defectCase: c, provider: 'groq', approvedForExternalCalls: true, env: { GROQ_API: 'fake-test-key' }, envPath: null, artifactRootDir: dir, fetchImpl: async (_url, init) => {
      const prompt = JSON.parse(JSON.parse(init.body).messages[1].content);
      const prior = prompt.history;
      if (prior.length) {
        assert.ok(prior[0].data.requirements.includes('after-reconnect-displayed-position-matches-latest-source-position'));
        assert.equal(prior[0].data.requirements.some((x) => x.includes('marker')), false);
        seen++;
      }
      const reply = prior.length ? { verdict: 'INCONCLUSIVE', summary: 'done', evidenceRefs: [], uncertainty: ['test'] } : { verdict: 'INCONCLUSIVE', action: 'call_tool', toolName: 'list_requirements', args: { scenarioId: 'sc-eval' }, summary: 'inspect', evidenceRefs: [], uncertainty: ['pending'] };
      return { ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(reply) } }] }) };
    } });
    assert.equal(seen, 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
