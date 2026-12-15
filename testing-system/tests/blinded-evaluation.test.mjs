import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createIncidentServer } from '../../incident-service/src/server.mjs';
import { runTwoBrowserSlice } from '../e2e/two-browser-slice.mjs';
import { evaluateHealthyDefectPair } from '../src/blinded-evaluation.mjs';

test('evaluateHealthyDefectPair integrates real Chromium browser evidence, locks findings, and keeps blind evaluation BLOCKED', async (t) => {
  const outDir = mkdtempSync(join(tmpdir(), 'blinded-eval-'));
  const srv = createIncidentServer({});
  try {
    const { host, port } = await srv.start();
    const sliceRes = await runTwoBrowserSlice({
      targetUrl: `http://${host}:${port}`,
      expectedNonce: srv.targetNonce,
      outDir: join(outDir, 'browser-slice'),
    });
    if (sliceRes.status === 'BLOCKED') {
      t.skip(`live-browser-blocked:${sliceRes.finding.uncertainty.join(',')}`);
      return;
    }
    assert.equal(sliceRes.status, 'PASS');
    const browserEv = JSON.parse(readFileSync(sliceRes.evidencePath, 'utf8'));

    const healthyCase = {
      connectionStatus: browserEv.browserEvidenceB.connectionStatus,
      displayedState: 'live',
      displayedSeq: browserEv.browserEvidenceB.latestSeq,
      targetSeq: browserEv.expectedLatestSeq,
      lastUpdateUtcMs: 10000,
      observedAtUtcMs: 12000,
      events: browserEv.serviceEvents.events,
    };
    const defectCase = {
      connectionStatus: 'disconnected',
      displayedState: 'live',
      displayedSeq: 4,
      targetSeq: 4,
      lastUpdateUtcMs: 10000,
      observedAtUtcMs: 28000,
      events: [{ seq: 4 }],
    };

    // Unapproved mode: deterministic pair PASS/FAIL, live model + blind evaluation BLOCKED.
    const blockedReport = await evaluateHealthyDefectPair({
      healthyCase,
      defectCase,
      provider: 'gemini',
      approvedForExternalCalls: false,
      env: {},
      envPath: null,
      artifactRootDir: join(outDir, 'locked-blocked'),
    });
    assert.equal(blockedReport.blindEvaluationStatus, 'BLOCKED');
    assert.equal(blockedReport.blindEvaluationReason, 'os-level-process-sandbox-unavailable');
    assert.deepEqual(blockedReport.deterministicCounts, { total: 2, PASS: 1, FAIL: 1, INCONCLUSIVE: 0, BLOCKED: 0 });
    assert.equal(blockedReport.modelCounts.BLOCKED, 2);
    assert.equal(blockedReport.lockedRuns.every((r) => !r.leakageDetected && existsSync(r.manifestPath)), true);
    assert.equal(blockedReport.comparisons.every((c) => c.deterministicCorrect === true), true);

    // Approved mocked model-directed loop citing authorized tool evidenceRefs.
    let step = 0;
    const mockedReport = await evaluateHealthyDefectPair({
      healthyCase,
      defectCase,
      provider: 'gemini',
      approvedForExternalCalls: true,
      env: { GEMINI_API_KEY: 'gem-canary-secret-123' },
      envPath: null,
      artifactRootDir: join(outDir, 'locked-mocked'),
      fetchImpl: async () => {
        step += 1;
        const isCall = step % 2 === 1;
        const evRef = step <= 2 ? 'ev-1' : 'ev-2';
        const runAlias = step <= 2 ? 'case-1' : 'case-2';
        const payload = isCall
          ? {
            action: 'call_tool',
            toolName: 'observe_participant',
            args: { runId: runAlias, participantId: 'part-2' },
            verdict: 'INCONCLUSIVE',
            summary: 'observe first',
            evidenceRefs: [],
            uncertainty: ['awaiting-tool-result'],
          }
          : {
            verdict: step === 2 ? 'PASS' : 'FAIL',
            summary: 'evaluated',
            evidenceRefs: [evRef],
            uncertainty: step === 2 ? [] : ['disconnected-displayed-live'],
          };
        return {
          ok: true,
          json: async () => ({
            candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }],
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10, totalTokenCount: 20 },
          }),
        };
      },
    });
    assert.equal(mockedReport.blindEvaluationStatus, 'BLOCKED');
    assert.deepEqual(mockedReport.modelCounts, { total: 2, PASS: 1, FAIL: 1, INCONCLUSIVE: 0, BLOCKED: 0 });
    assert.equal(JSON.stringify(mockedReport).includes('gem-canary-secret-123'), false);
  } finally {
    await srv.close();
    rmSync(outDir, { recursive: true, force: true });
  }
});

test('matched live healthy and switchable-defect servers produce PASS and FAIL without exposing defect switch to tester', async (t) => {
  const outDir = mkdtempSync(join(tmpdir(), 'matched-live-pair-'));
  const healthySrv = createIncidentServer({});
  const defectSrv = createIncidentServer({ INCIDENT_TEST_DEFECT: 'suppress-marker-for-part-3' });
  try {
    const hAddr = await healthySrv.start();
    const dAddr = await defectSrv.start();

    const hHealth = await (await fetch(`http://${hAddr.host}:${hAddr.port}/healthz`)).text();
    const dHealth = await (await fetch(`http://${dAddr.host}:${dAddr.port}/healthz`)).text();
    assert.equal(dHealth.includes('suppress-marker'), false);
    assert.equal(hHealth.includes('defect'), false);

    const healthyRes = await runTwoBrowserSlice({
      targetUrl: `http://${hAddr.host}:${hAddr.port}`,
      expectedNonce: healthySrv.targetNonce,
      outDir: join(outDir, 'healthy'),
    });
    if (healthyRes.status === 'BLOCKED') {
      t.skip(`live-browser-blocked:${healthyRes.finding.uncertainty.join(',')}`);
      return;
    }
    const defectRes = await runTwoBrowserSlice({
      targetUrl: `http://${dAddr.host}:${dAddr.port}`,
      expectedNonce: defectSrv.targetNonce,
      outDir: join(outDir, 'defect'),
    });

    assert.equal(healthyRes.status, 'PASS');
    assert.equal(defectRes.status, 'FAIL');
    assert.ok(defectRes.finding.uncertainty.includes('marker-missing-in-browser-B'));
    assert.equal(existsSync(defectRes.evidencePath), true);
    const defectEv = JSON.parse(readFileSync(defectRes.evidencePath, 'utf8'));
    assert.equal(defectEv.browserEvidenceA.visibleMarkerIds.includes(defectEv.expectedMarkerId), true);
    assert.equal(defectEv.browserEvidenceB.visibleMarkerIds.includes(defectEv.expectedMarkerId), false);
  } finally {
    await healthySrv.close();
    await defectSrv.close();
    rmSync(outDir, { recursive: true, force: true });
  }
});
