import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createIncidentServer } from '../../incident-service/src/server.mjs';
import { runTwoBrowserMapSliceCase, runTwoBrowserOlderPositionReconnectCase, runTwoBrowserSlice, runTwoBrowserStaleReconnectCase } from '../e2e/two-browser-slice.mjs';
import { evaluateHealthyDefectPair } from '../src/blinded-evaluation.mjs';
import { ALLOWED_OBSERVATION_TYPES } from '../src/controller.mjs';
import { buildInvestigationPrompt } from '../src/investigation-workflow.mjs';
import { evaluateMapPlacementCase, evaluateOlderPositionCase, evaluateVideoFeedCase } from '../src/oracle-slice.mjs';

test('evaluateHealthyDefectPair integrates real Chromium browser evidence, locks findings, and keeps blind evaluation BLOCKED', async (t) => {
  const outDir = mkdtempSync(join(tmpdir(), 'blinded-eval-'));
  const srv = createIncidentServer({});
  const defectSrv = createIncidentServer({ INCIDENT_TEST_DEFECT: 'suppress-marker-for-part-3' });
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

    const defectAddr = await defectSrv.start();
    const defectRes = await runTwoBrowserSlice({
      targetUrl: `http://${defectAddr.host}:${defectAddr.port}`,
      expectedNonce: defectSrv.targetNonce,
      outDir: join(outDir, 'browser-defect'),
    });
    assert.equal(defectRes.status, 'FAIL');
    const defectEv = JSON.parse(readFileSync(defectRes.evidencePath, 'utf8'));
    // The marker and sequence fields are live observations; freshness timing below is a synthetic fixture.
    const asCase = (ev) => ({
      scenarioKind: 'marker',
      expectedMarkerId: ev.expectedMarkerId,
      visibleMarkerIds: ev.browserEvidenceB.visibleMarkerIds,
      connectionStatus: ev.browserEvidenceB.connectionStatus,
      displayedState: 'live',
      displayedSeq: ev.browserEvidenceB.latestSeq,
      targetSeq: ev.expectedLatestSeq,
      lastUpdateUtcMs: 10000,
      observedAtUtcMs: 12000,
      clockUncertaintyMs: 0, // Synthetic timing fixture, not a measured clock bound.
      events: ev.serviceEvents.events,
    });
    const healthyCase = asCase(browserEv);
    const defectCase = asCase(defectEv);

    // Unapproved mode: deterministic pair PASS/FAIL, live model + blind evaluation BLOCKED.
    const blockedReport = await evaluateHealthyDefectPair({ randomCaseOrder: () => 0,
      healthyCase,
      defectCase,
      privateBugRecord: { 'case-1': null, 'case-2': 'suppress-marker-for-part-3' },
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
    const mockedReport = await evaluateHealthyDefectPair({ randomCaseOrder: () => 0,
      healthyCase,
      defectCase,
      privateBugRecord: { 'case-1': null, 'case-2': 'suppress-marker-for-part-3' },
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
    await defectSrv.close();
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

test('runTwoBrowserStaleReconnectCase returns BLOCKED without target and INCONCLUSIVE without clock hook', async (t) => {
  const outDir = mkdtempSync(join(tmpdir(), 'stale-negative-'));
  const srv = createIncidentServer({});
  try {
    const blocked = await runTwoBrowserStaleReconnectCase({ outDir: join(outDir, 'blocked') });
    assert.equal(blocked.status, 'BLOCKED');

    const addr = await srv.start();
    const inc = await runTwoBrowserStaleReconnectCase({
      targetUrl: `http://${addr.host}:${addr.port}`,
      expectedNonce: srv.targetNonce,
      outDir: join(outDir, 'inconclusive'),
    });
    if (inc.status === 'BLOCKED' && inc.finding.uncertainty.some((reason) => reason.startsWith('chromium-'))) {
      t.skip(`live-browser-blocked:${inc.finding.uncertainty.join(',')}`);
      return;
    }
    assert.equal(inc.status, 'INCONCLUSIVE');
    assert.ok(inc.finding.uncertainty.includes('missing-clock-advance-hook'));
  } finally {
    await srv.close();
    rmSync(outDir, { recursive: true, force: true });
  }
});

test('stale reconnect observations remain inconclusive without a measured clock bound', async (t) => {
  const outDir = mkdtempSync(join(tmpdir(), 'matched-stale-pair-'));
  const healthySrv = createIncidentServer({});
  const defectSrv = createIncidentServer({ INCIDENT_TEST_DEFECT: 'stale-as-live-after-reconnect' });
  try {
    const hAddr = await healthySrv.start();
    const dAddr = await defectSrv.start();

    const dHealth = await (await fetch(`http://${dAddr.host}:${dAddr.port}/healthz`)).text();
    assert.equal(dHealth.includes('stale-as-live'), false);

    const healthyRes = await runTwoBrowserStaleReconnectCase({
      targetUrl: `http://${hAddr.host}:${hAddr.port}`,
      expectedNonce: healthySrv.targetNonce,
      advanceServerClockMs: healthySrv.advanceClockMs,
      outDir: join(outDir, 'healthy'),
    });
    if (healthyRes.status === 'BLOCKED') {
      t.skip(`live-browser-blocked:${healthyRes.finding.uncertainty.join(',')}`);
      return;
    }
    const defectRes = await runTwoBrowserStaleReconnectCase({
      targetUrl: `http://${dAddr.host}:${dAddr.port}`,
      expectedNonce: defectSrv.targetNonce,
      advanceServerClockMs: defectSrv.advanceClockMs,
      outDir: join(outDir, 'defect'),
    });

    assert.equal(healthyRes.status, 'INCONCLUSIVE');
    assert.equal(defectRes.status, 'INCONCLUSIVE');
    assert.ok(healthyRes.finding.uncertainty.includes('clock-uncertainty-unavailable'));
    assert.ok(defectRes.finding.uncertainty.includes('clock-uncertainty-unavailable'));

    const hEv = JSON.parse(readFileSync(healthyRes.evidencePath, 'utf8'));
    const dEv = JSON.parse(readFileSync(defectRes.evidencePath, 'utf8'));
    assert.equal(hEv.browserEvidenceB.markerFreshnessById[hEv.expectedMarkerId], 'stale');
    assert.equal(dEv.browserEvidenceB.markerFreshnessById[dEv.expectedMarkerId], 'live');

    const toStaleCase = (ev) => ({
      scenarioKind: 'stale-reconnect',
      connectionStatus: ev.browserEvidenceB.connectionStatus,
      displayedState: ev.browserEvidenceB.markerFreshnessById[ev.expectedMarkerId],
      displayedSeq: ev.browserEvidenceB.latestSeq,
      targetSeq: ev.expectedLatestSeq,
      lastUpdateUtcMs: ev.markerReceivedAtUtcMs,
      observedAtUtcMs: ev.observedAtUtcMs,
      events: ev.serviceEvents.events,
    });
    const pair = await evaluateHealthyDefectPair({ randomCaseOrder: () => 0,
      healthyCase: toStaleCase(hEv),
      defectCase: toStaleCase(dEv),
      privateBugRecord: { 'case-1': null, 'case-2': 'stale-as-live-after-reconnect' },
      provider: 'gemini',
      approvedForExternalCalls: false,
      env: {},
      artifactRootDir: join(outDir, 'locked'),
    });
    assert.equal(pair.deterministicCounts.INCONCLUSIVE, 2); // No measured cross-clock uncertainty bound.
    assert.equal(pair.modelCounts.BLOCKED, 2);
    assert.equal(pair.blindEvaluationStatus, 'BLOCKED');
  } finally {
    await healthySrv.close();
    await defectSrv.close();
    rmSync(outDir, { recursive: true, force: true });
  }
});

test('Groq GPT-OSS mocked investigation uses read-only tools without deterministic check, rejects disallowed tools, and supports abstention', async () => {
  const outDir = mkdtempSync(join(tmpdir(), 'gpt-oss-mocked-'));
  try {
    const healthyCase = {
      scenarioKind: 'marker',
      expectedMarkerId: 'm-1',
      visibleMarkerIds: ['m-1'],
      connectionStatus: 'connected',
      displayedState: 'live',
      displayedSeq: 3,
      targetSeq: 3,
      lastUpdateUtcMs: 10000,
      observedAtUtcMs: 12000,
      clockUncertaintyMs: 0,
      events: [{ seq: 1 }, { seq: 3 }],
    };
    const defectCase = {
      scenarioKind: 'stale-reconnect',
      connectionStatus: 'disconnected',
      displayedState: 'live',
      displayedSeq: 4,
      targetSeq: 4,
      lastUpdateUtcMs: 10000,
      observedAtUtcMs: 28000,
      clockUncertaintyMs: 0,
      events: [{ seq: 1 }, { seq: 4 }],
    };

    let callIdx = 0;
    const seenPrompts = [];
    const report = await evaluateHealthyDefectPair({ randomCaseOrder: () => 0,
      healthyCase,
      defectCase,
      privateBugRecord: { 'case-1': null, 'case-2': 'stale-as-live-after-reconnect' },
      provider: 'groq',
      model: 'openai/gpt-oss-120b',
      approvedForExternalCalls: true,
      env: { GROQ_API: 'groq-canary-secret-999' },
      envPath: null,
      artifactRootDir: join(outDir, 'read-only-eval'),
      fetchImpl: async (_url, init) => {
        callIdx += 1;
        const body = JSON.parse(init.body);
        const promptObj = JSON.parse(body.messages[1].content);
        seenPrompts.push(promptObj);
        let payload;
        if (callIdx === 1) {
          payload = { action: 'call_tool', toolName: 'observe_participant', args: { runId: 'case-1', participantId: 'part-2' }, verdict: 'INCONCLUSIVE', summary: 'check participant', evidenceRefs: [], uncertainty: ['awaiting-observation'] };
        } else if (callIdx === 2) {
          payload = { verdict: 'PASS', summary: 'connected live and marker visible', evidenceRefs: ['ev-1'], uncertainty: [] };
        } else if (callIdx === 3) {
          payload = { action: 'call_tool', toolName: 'read_redacted_window', args: { runId: 'case-2', participantId: 'part-2', fromUtcMs: 10000, toUtcMs: 28000 }, verdict: 'INCONCLUSIVE', summary: 'check timing window', evidenceRefs: [], uncertainty: ['awaiting-window'] };
        } else {
          payload = { verdict: 'INCONCLUSIVE', summary: 'abstain on insufficient context', evidenceRefs: ['ev-2'], uncertainty: ['needs-additional-corroboration'] };
        }
        return {
          ok: true,
          json: async () => ({
            choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(payload) } }],
            usage: { prompt_tokens: 50, completion_tokens: 20, total_tokens: 70 },
          }),
        };
      },
    });

    assert.equal(seenPrompts[0].initialPrompt.availableTools.includes('run_deterministic_check'), false);
    assert.deepEqual(report.modelCounts, { total: 2, PASS: 1, FAIL: 0, INCONCLUSIVE: 1, BLOCKED: 0 });
    assert.equal(report.modelMetrics.abstentions, 1);
    assert.equal(report.modelMetrics.totalModelCalls, 4);
    assert.equal(report.modelMetrics.totalToolCalls, 2);
    assert.equal(report.modelMetrics.usedDeterministicCheckCount, 0);
    assert.equal(report.comparisons[0].modelUsedDeterministicCheck, false);
    assert.equal(JSON.stringify(report).includes('groq-canary-secret-999'), false);

    // Model attempting to call run_deterministic_check is rejected by allowedTools.
    const rejectedReport = await evaluateHealthyDefectPair({ randomCaseOrder: () => 0,
      healthyCase,
      defectCase,
      provider: 'groq',
      model: 'openai/gpt-oss-120b',
      approvedForExternalCalls: true,
      env: { GROQ_API: 'groq-canary-secret-999' },
      envPath: null,
      artifactRootDir: join(outDir, 'disallowed-tool'),
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          choices: [{
            finish_reason: 'stop',
            message: {
              content: JSON.stringify({
                action: 'call_tool',
                toolName: 'run_deterministic_check',
                args: { runId: 'case-1', checkId: 'chk-oracle' },
                verdict: 'INCONCLUSIVE',
                summary: 'try oracle',
                evidenceRefs: [],
                uncertainty: ['awaiting-oracle'],
              }),
            },
          }],
        }),
      }),
    });
    assert.equal(rejectedReport.lockedRuns[0].modelVerdict, 'INCONCLUSIVE');
    assert.equal(rejectedReport.lockedRuns[0].modelReason, 'tool-not-permitted-for-model');
    assert.equal(rejectedReport.modelMetrics.usedDeterministicCheckCount, 0);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

test('evaluateOlderPositionCase enforces PASS, FAIL, and INCONCLUSIVE on missing position or reconnect evidence', () => {
  assert.equal(evaluateOlderPositionCase({ expectedLatestPosition: { lat: 999, lon: 2, seq: 4 }, displayedPosition: { lat: 999, lon: 2, seq: 4 }, reconnected: true }).verdict, 'INCONCLUSIVE');
  assert.equal(evaluateOlderPositionCase({ expectedLatestPosition: { lat: 1, lon: 2, seq: -1 }, displayedPosition: { lat: 1, lon: 2, seq: -1 }, reconnected: true }).verdict, 'INCONCLUSIVE');
  const pass = evaluateOlderPositionCase({
    expectedLatestPosition: { lat: 12.98, lon: 77.61, seq: 4 },
    displayedPosition: { lat: 12.98, lon: 77.61, seq: 4 },
    reconnected: true,
  });
  assert.equal(pass.verdict, 'PASS');

  const fail = evaluateOlderPositionCase({
    expectedLatestPosition: { lat: 12.98, lon: 77.61, seq: 4 },
    displayedPosition: { lat: 12.971, lon: 77.594, seq: 3 },
    reconnected: true,
  });
  assert.equal(fail.verdict, 'FAIL');
  assert.ok(fail.uncertainty.includes('older-position-overwrote-newer'));

  const incMissing = evaluateOlderPositionCase({
    expectedLatestPosition: { lat: 12.98, lon: 77.61, seq: 4 },
    displayedPosition: null,
    reconnected: true,
  });
  assert.equal(incMissing.verdict, 'INCONCLUSIVE');
  assert.ok(incMissing.uncertainty.includes('insufficient-position-evidence'));

  assert.equal(evaluateOlderPositionCase({ expectedLatestPosition: { lat: 1, lon: 2, seq: 4 }, displayedPosition: { lat: 1, lon: 2, seq: 4 } }).verdict, 'INCONCLUSIVE');
  assert.equal(evaluateOlderPositionCase({ expectedLatestPosition: { lat: 1, lon: 2, seq: 4 }, displayedPosition: { lat: 1, lon: 2, seq: 5 }, reconnected: true }).verdict, 'INCONCLUSIVE');
  const incNoReconnect = evaluateOlderPositionCase({
    expectedLatestPosition: { lat: 12.98, lon: 77.61, seq: 4 },
    displayedPosition: { lat: 12.98, lon: 77.61, seq: 4 },
    reconnected: false,
  });
  assert.equal(incNoReconnect.verdict, 'INCONCLUSIVE');
  assert.ok(incNoReconnect.uncertainty.includes('reconnect-not-observed'));
});

test('matched live healthy and older-position-overwrites-newer servers produce PASS and FAIL and lock into evaluateHealthyDefectPair', async (t) => {
  const outDir = mkdtempSync(join(tmpdir(), 'matched-pos-pair-'));
  const healthySrv = createIncidentServer({});
  const defectSrv = createIncidentServer({ INCIDENT_TEST_DEFECT: 'older-position-overwrites-newer' });
  try {
    const hAddr = await healthySrv.start();
    const dAddr = await defectSrv.start();

    const dHealth = await (await fetch(`http://${dAddr.host}:${dAddr.port}/healthz`)).text();
    assert.equal(dHealth.includes('older-position'), false);

    const healthyRes = await runTwoBrowserOlderPositionReconnectCase({
      targetUrl: `http://${hAddr.host}:${hAddr.port}`,
      expectedNonce: healthySrv.targetNonce,
      outDir: join(outDir, 'healthy'),
    });
    if (healthyRes.status === 'BLOCKED') {
      t.skip(`live-browser-blocked:${healthyRes.finding.uncertainty.join(',')}`);
      return;
    }
    const defectRes = await runTwoBrowserOlderPositionReconnectCase({
      targetUrl: `http://${dAddr.host}:${dAddr.port}`,
      expectedNonce: defectSrv.targetNonce,
      outDir: join(outDir, 'defect'),
    });

    assert.equal(healthyRes.status, 'PASS');
    assert.equal(defectRes.status, 'FAIL');
    assert.ok(defectRes.finding.uncertainty.includes('older-position-overwrote-newer'));

    const hEv = JSON.parse(readFileSync(healthyRes.evidencePath, 'utf8'));
    const dEv = JSON.parse(readFileSync(defectRes.evidencePath, 'utf8'));
    assert.equal(hEv.displayedPosition.seq, hEv.expectedLatestPosition.seq);
    assert.ok(dEv.displayedPosition.seq < dEv.expectedLatestPosition.seq);

    const toPosCase = (ev) => ({
      scenarioKind: 'older-position',
      connectionStatus: ev.browserEvidenceB.connectionStatus,
      displayedState: 'live',
      displayedSeq: ev.displayedPosition.seq,
      targetSeq: ev.expectedLatestPosition.seq,
      expectedLatestPosition: ev.expectedLatestPosition,
      displayedPosition: ev.displayedPosition,
      reconnected: ev.reconnectedB,
      events: ev.serviceHistory.events,
    });
    const pair = await evaluateHealthyDefectPair({ randomCaseOrder: () => 0,
      healthyCase: toPosCase(hEv),
      defectCase: toPosCase(dEv),
      privateBugRecord: { 'case-1': null, 'case-2': 'older-position-overwrites-newer' },
      provider: 'groq',
      approvedForExternalCalls: false,
      env: {},
      artifactRootDir: join(outDir, 'locked'),
    });
    assert.equal(pair.deterministicCounts.PASS, 1);
    assert.equal(pair.deterministicCounts.FAIL, 1);
    assert.equal(pair.modelCounts.BLOCKED, 2);
    assert.equal(pair.blindEvaluationStatus, 'BLOCKED');
  } finally {
    await healthySrv.close();
    await defectSrv.close();
    rmSync(outDir, { recursive: true, force: true });
  }
});

test('evaluateMapPlacementCase enforces CRS, entity attribution, provisional tolerance, and INCONCLUSIVE on missing evidence', () => {
  const antimeridian = evaluateMapPlacementCase({ expected: { entityId: 'drone-1', lat: 0, lon: 180, timestampUtcMs: 1000 }, observed: { entityId: 'drone-1', lat: 0, lon: -180, timestampUtcMs: 1000, coordinateSystem: 'WGS84' } });
  assert.equal(antimeridian.verdict, 'PASS');
  assert.equal(evaluateMapPlacementCase({ expected: { entityId: 'drone-1', lat: 95, lon: 0, timestampUtcMs: 1000 }, observed: { entityId: 'drone-1', lat: 95, lon: 0, timestampUtcMs: 1000, coordinateSystem: 'WGS84' } }).verdict, 'INCONCLUSIVE');
  const expected = { entityId: 'part-2', lat: 12.9756, lon: 77.6012, timestampUtcMs: 5000 };

  assert.equal(evaluateMapPlacementCase({
    expected,
    observed: { coordinateSystem: 'WGS84', entityId: 'part-2', lat: 12.9757, lon: 77.6011, timestampUtcMs: 5000 },
  }).verdict, 'PASS');

  assert.equal(evaluateMapPlacementCase({ expected, observed: { coordinateSystem: 'WGS84', ...expected, timestampUtcMs: 1 } }).verdict, 'INCONCLUSIVE');
  assert.equal(evaluateMapPlacementCase({ expected, observed: { coordinateSystem: 'WGS84', ...expected }, provisionalToleranceDeg: NaN }).verdict, 'INCONCLUSIVE');
  const wrongDevice = evaluateMapPlacementCase({
    expected,
    observed: { coordinateSystem: 'WGS84', entityId: 'part-3', lat: 12.9756, lon: 77.6012, timestampUtcMs: 5000 },
  });
  assert.equal(wrongDevice.verdict, 'FAIL');
  assert.ok(wrongDevice.uncertainty.includes('wrong-device-attribution'));

  const outOfTol = evaluateMapPlacementCase({
    expected,
    observed: { coordinateSystem: 'WGS84', entityId: 'part-2', lat: 12.9800, lon: 77.6012, timestampUtcMs: 5000 },
  });
  assert.equal(outOfTol.verdict, 'FAIL');
  assert.ok(outOfTol.uncertainty.includes('map-coordinate-exceeds-provisional-tolerance'));

  assert.equal(evaluateMapPlacementCase({ expected, observed: { coordinateSystem: 'UTM', entityId: 'part-2', lat: 12.9756, lon: 77.6012, timestampUtcMs: 5000 } }).verdict, 'INCONCLUSIVE');
  assert.equal(evaluateMapPlacementCase({ expected, observed: null }).verdict, 'INCONCLUSIVE');
});

test('runTwoBrowserMapSliceCase verifies WGS84 selected entity and coordinates in live Chromium and returns BLOCKED without target', async (t) => {
  const outDir = mkdtempSync(join(tmpdir(), 'map-slice-'));
  const srv = createIncidentServer({});
  try {
    const blocked = await runTwoBrowserMapSliceCase({ outDir: join(outDir, 'blocked') });
    assert.equal(blocked.status, 'BLOCKED');

    const addr = await srv.start();
    const res = await runTwoBrowserMapSliceCase({
      targetUrl: `http://${addr.host}:${addr.port}`,
      expectedNonce: srv.targetNonce,
      outDir: join(outDir, 'live'),
    });
    if (res.status === 'BLOCKED') {
      t.skip(`live-browser-blocked:${res.finding.uncertainty.join(',')}`);
      return;
    }
    assert.equal(res.status, 'PASS');
    const ev = JSON.parse(readFileSync(res.evidencePath, 'utf8'));
    assert.equal(ev.observed.coordinateSystem, 'WGS84');
    assert.equal(ev.observed.toleranceApproved, false);
    assert.equal(ev.videoStatus, 'INCOMPLETE-media-service-unavailable');
  } finally {
    await srv.close();
    rmSync(outDir, { recursive: true, force: true });
  }
});

test('buildInvestigationPrompt documents observationType enum and tool descriptions, and position observations expose reconnected', async () => {
  const prompt = buildInvestigationPrompt({ runId: 'case-1' });
  assert.deepEqual(prompt.allowedObservationTypes, ALLOWED_OBSERVATION_TYPES);
  assert.ok(prompt.toolDescriptions.observe_participant.includes('reconnected'));
  assert.ok(prompt.toolDescriptions.request_additional_observation.includes('position'));
  assert.ok(prompt.instructions.includes('step === maxSteps'));

  const outDir = mkdtempSync(join(tmpdir(), 'pos-obs-prompt-'));
  try {
    const posCase = {
      scenarioKind: 'older-position',
      connectionStatus: 'connected',
      displayedState: 'live',
      displayedSeq: 4,
      targetSeq: 4,
      expectedLatestPosition: { lat: 12.98, lon: 77.61, seq: 4 },
      displayedPosition: { lat: 12.98, lon: 77.61, seq: 4 },
      reconnected: true,
      events: [{ seq: 4 }],
    };
    const seenHistory = [];
    let stepIdx = 0;
    const report = await evaluateHealthyDefectPair({ randomCaseOrder: () => 0,
      healthyCase: posCase,
      defectCase: { ...posCase, displayedPosition: { lat: 12.971, lon: 77.594, seq: 3 }, displayedSeq: 3 },
      provider: 'groq',
      approvedForExternalCalls: true,
      env: { GROQ_API: 'test-key-not-real' },
      envPath: null,
      artifactRootDir: outDir,
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body);
        const userPayload = JSON.parse(body.messages[1].content);
        seenHistory.push(userPayload.history);
        stepIdx += 1;
        const toolCallStep = (stepIdx % 2 === 1);
        const reply = toolCallStep
          ? {
            action: 'call_tool',
            verdict: 'INCONCLUSIVE',
            toolName: 'observe_participant',
            args: { runId: userPayload.initialPrompt.target.runId, participantId: 'part-2' },
            summary: 'Inspecting participant position and reconnect state.',
            evidenceRefs: [],
            uncertainty: ['awaiting-observation'],
          }
          : {
            verdict: userPayload.history[0].data.displayedPosition.seq < userPayload.history[0].data.expectedLatestPosition.seq ? 'FAIL' : 'PASS',
            summary: 'Checked position sequence against expected latest position.',
            evidenceRefs: userPayload.history[0].data.evidenceRefs,
            uncertainty: userPayload.history[0].data.displayedPosition.seq < userPayload.history[0].data.expectedLatestPosition.seq ? ['older-position-overwrote-newer'] : [],
          };
        return {
          ok: true,
          json: async () => ({
            model: 'openai/gpt-oss-120b',
            choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(reply) } }],
            usage: { prompt_tokens: 100, completion_tokens: 25, total_tokens: 125 },
          }),
        };
      },
    });
    assert.equal(report.modelCounts.PASS, 1);
    assert.equal(report.modelCounts.FAIL, 1);
    assert.equal(report.modelMetrics.usedDeterministicCheckCount, 0);
    assert.equal(seenHistory[1][0].data.reconnected, true);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

test('evaluateVideoFeedCase returns BLOCKED when media source is unavailable and rejects badge-only PASS', () => {
  const blocked = evaluateVideoFeedCase({ mediaSourceAvailable: false });
  assert.equal(blocked.verdict, 'BLOCKED');
  assert.ok(blocked.uncertainty.includes('media-service-unavailable'));

  const missingFrames = evaluateVideoFeedCase({
    mediaSourceAvailable: true,
    expectedFeedId: 'drone-1',
    observedFeedId: 'drone-1',
    statusBadge: 'live',
  });
  assert.equal(missingFrames.verdict, 'INCONCLUSIVE');

  const wrongFeed = evaluateVideoFeedCase({
    mediaSourceAvailable: true,
    expectedFeedId: 'drone-1',
    observedFeedId: 'drone-2',
    statusBadge: 'live',
    decodedFramesBefore: 10,
    decodedFramesAfter: 15,
  });
  assert.equal(wrongFeed.verdict, 'FAIL');
  assert.ok(wrongFeed.uncertainty.includes('wrong-video-feed-identity'));

  const frozenAsLive = evaluateVideoFeedCase({
    mediaSourceAvailable: true,
    expectedFeedId: 'drone-1',
    observedFeedId: 'drone-1',
    statusBadge: 'live',
    decodedFramesBefore: 10,
    decodedFramesAfter: 10,
    observationWindowMs: 1200,
  });
  assert.equal(frozenAsLive.verdict, 'FAIL');
  assert.ok(frozenAsLive.uncertainty.includes('frozen-video-displayed-as-live'));
  const missingWindow = evaluateVideoFeedCase({ mediaSourceAvailable: true, expectedFeedId: 'drone-1', observedFeedId: 'drone-1', statusBadge: 'live', decodedFramesBefore: 10, decodedFramesAfter: 10 });
  assert.equal(missingWindow.verdict, 'INCONCLUSIVE');
  assert.ok(missingWindow.uncertainty.includes('insufficient-frame-observation-window'));
});


test('video frame evidence rejects negative and unsafe counters', () => {
  const base = { mediaSourceAvailable: true, expectedFeedId: 'feed-1', observedFeedId: 'feed-1', statusBadge: 'live' };
  for (const [decodedFramesBefore, decodedFramesAfter] of [[-1, 0], [0, -1], [Number.MAX_SAFE_INTEGER + 1, Number.MAX_SAFE_INTEGER + 2]]) {
    const finding = evaluateVideoFeedCase({ ...base, decodedFramesBefore, decodedFramesAfter });
    assert.equal(finding.verdict, 'INCONCLUSIVE');
    assert.ok(finding.uncertainty.includes('insufficient-decoded-frame-evidence'));
  }
});


test('video counter reset does not prove a frozen feed', () => {
  const result = evaluateVideoFeedCase({ mediaSourceAvailable: true, expectedFeedId: 'feed', observedFeedId: 'feed', statusBadge: 'live', decodedFramesBefore: 20, decodedFramesAfter: 1 });
  assert.equal(result.verdict, 'INCONCLUSIVE');
  assert.ok(result.uncertainty.includes('decoded-frame-counter-reset'));
});
