import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createIncidentServer } from '../../incident-service/src/server.mjs';
import { evaluateTwoParticipantSlice } from '../src/checks-slice.mjs';
import { verifyIsolatedTarget } from '../src/target-guard.mjs';
import { validateFinding } from '../src/validate.mjs';
import { runTwoBrowserSlice } from '../e2e/two-browser-slice.mjs';

test('verifyIsolatedTarget refuses unsafe/non-test targets and accepts isolated incident-service', async () => {
  assert.equal((await verifyIsolatedTarget('https://prod.example.com')).ok, false);
  assert.equal((await verifyIsolatedTarget('http://127.0.0.1:4000')).ok, false);
  assert.equal((await verifyIsolatedTarget('http://localhost:4010')).ok, false);

  const nonIsolated = await verifyIsolatedTarget('http://127.0.0.1:4555', async () => ({
    ok: true,
    json: async () => ({ status: 'ok', mode: 'production', syntheticOnly: false }),
  }));
  assert.equal(nonIsolated.ok, false);

  const srv = createIncidentServer({});
  try {
    const { host, port } = await srv.start();
    const okRes = await verifyIsolatedTarget(`http://${host}:${port}`);
    assert.equal(okRes.ok, true);
    assert.equal(okRes.health.mode, 'isolated-test');
  } finally {
    await srv.close();
  }
});

test('evaluateTwoParticipantSlice produces 4 verdicts and never turns missing evidence into PASS or FAIL', () => {
  const base = {
    runId: 'run-slice-1',
    observedAtIso: '2026-12-15T09:20:00.000Z',
    targetVerified: true,
    environmentAvailable: true,
    expectedMarkerId: 'evt-m1',
    expectedLatestSeq: 3,
    serviceEvents: {
      evidenceId: 'svc-ev-1',
      events: [{ seq: 3, kind: 'marker_added', payload: { eventId: 'evt-m1' } }],
    },
    browserEvidenceA: { evidenceId: 'br-a-1', visibleMarkerIds: ['evt-m1'] },
    browserEvidenceB: {
      evidenceId: 'br-b-1',
      visibleMarkerIds: ['evt-m1'],
      reconnected: true,
      connectionStatus: 'connected',
      latestSeq: 3,
      staleDisplayedAsLive: false,
    },
  };

  const passF = evaluateTwoParticipantSlice(base);
  assert.equal(passF.verdict, 'PASS');
  assert.equal(validateFinding(passF).ok, true);

  const failF = evaluateTwoParticipantSlice({
    ...base,
    browserEvidenceB: { ...base.browserEvidenceB, visibleMarkerIds: [], reconnected: false },
  });
  assert.equal(failF.verdict, 'FAIL');

  const incMissingB = evaluateTwoParticipantSlice({ ...base, browserEvidenceB: null });
  assert.equal(incMissingB.verdict, 'INCONCLUSIVE');
  assert.ok(incMissingB.uncertainty.includes('missing-browser-B-evidence'));

  const incMissingService = evaluateTwoParticipantSlice({ ...base, serviceEvents: null });
  assert.equal(incMissingService.verdict, 'INCONCLUSIVE');

  const blocked = evaluateTwoParticipantSlice({
    ...base,
    targetVerified: false,
    environmentAvailable: false,
    environmentReason: 'chromium-executable-missing',
  });
  assert.equal(blocked.verdict, 'BLOCKED');
});

test('runTwoBrowserSlice marks live run BLOCKED when Chromium is missing without mutating targets', async () => {
  const outDir = mkdtempSync(join(tmpdir(), 'slice-blocked-'));
  try {
    const res = await runTwoBrowserSlice({
      targetUrl: 'http://127.0.0.1:4000',
      outDir,
      pwModuleUrl: 'file:///nonexistent-playwright/index.mjs',
    });
    assert.equal(res.status, 'BLOCKED');
    assert.equal(res.finding.verdict, 'BLOCKED');
    assert.equal(existsSync(res.findingPath), true);
    const saved = JSON.parse(readFileSync(res.findingPath, 'utf8'));
    assert.equal(validateFinding(saved).ok, true);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});
