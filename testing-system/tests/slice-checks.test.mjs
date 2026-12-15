import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createIncidentServer } from '../../incident-service/src/server.mjs';
import { evaluateTwoParticipantSlice } from '../src/checks-slice.mjs';
import { verifyIsolatedTarget } from '../src/target-guard.mjs';
import { validateFinding } from '../src/validate.mjs';
import { runTwoBrowserClosureCase, runTwoBrowserSlice } from '../e2e/two-browser-slice.mjs';

test('verifyIsolatedTarget requires ownership nonce and refuses spoofed loopback healthz', async () => {
  assert.equal((await verifyIsolatedTarget('https://prod.example.com', { expectedNonce: 'nonce-1234567890abcd' })).ok, false);
  assert.equal((await verifyIsolatedTarget('http://127.0.0.1:4000', { expectedNonce: 'nonce-1234567890abcd' })).ok, false);
  assert.equal((await verifyIsolatedTarget('http://localhost:4010', { expectedNonce: 'nonce-1234567890abcd' })).ok, false);
  assert.equal((await verifyIsolatedTarget('http://127.0.0.1:4555')).reason, 'missing-expected-target-nonce');

  const spoofed = await verifyIsolatedTarget('http://127.0.0.1:4555', {
    expectedNonce: 'nonce-1234567890abcd',
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ status: 'ok', mode: 'isolated-test', syntheticOnly: true, targetNonce: 'wrong-nonce-123456' }),
    }),
  });
  assert.equal(spoofed.ok, false);
  assert.equal(spoofed.reason, 'target-ownership-mismatch');

  const srv = createIncidentServer({});
  try {
    const { host, port } = await srv.start();
    const okRes = await verifyIsolatedTarget(`http://${host}:${port}`, { expectedNonce: srv.targetNonce });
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

  const incMissingStaleFlag = evaluateTwoParticipantSlice({
    ...base,
    browserEvidenceB: { ...base.browserEvidenceB, staleDisplayedAsLive: undefined },
  });
  assert.equal(incMissingStaleFlag.verdict, 'INCONCLUSIVE');
  assert.ok(incMissingStaleFlag.uncertainty.includes('missing-stale-as-live-observation'));

  const incMissingField = evaluateTwoParticipantSlice({
    ...base,
    browserEvidenceB: { evidenceId: 'br-b-1', staleDisplayedAsLive: false },
  });
  assert.equal(incMissingField.verdict, 'INCONCLUSIVE');

  const failStaleAsLive = evaluateTwoParticipantSlice({
    ...base,
    browserEvidenceB: { ...base.browserEvidenceB, staleDisplayedAsLive: true },
  });
  assert.equal(failStaleAsLive.verdict, 'FAIL');
  assert.ok(failStaleAsLive.uncertainty.includes('stale-displayed-as-live'));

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

test('runTwoBrowserSlice measures DOM observations and returns INCONCLUSIVE when browser evidence is incomplete', async () => {
  const outDir = mkdtempSync(join(tmpdir(), 'slice-inconclusive-'));
  const srv = createIncidentServer({});
  try {
    const { host, port } = await srv.start();
    const mockPwPath = join(outDir, 'mock-pw.mjs');
    // Mock Playwright whose Browser B never exposes data-latest-seq or offline transition.
    writeFileSync(mockPwPath, `
      export const chromium = {
        executablePath: () => ${JSON.stringify(process.execPath)},
        launch: async () => ({
          newContext: async () => ({
            setOffline: async () => {},
            newPage: async () => ({
              goto: async () => {},
              fill: async () => {},
              click: async () => {},
              waitForSelector: async () => {},
              waitForFunction: async () => { throw new Error('timeout'); },
              evaluate: async () => '',
              screenshot: async () => {},
              locator: (sel) => ({
                getAttribute: async () => (sel === 'main.lir-shell' ? 'connected' : null),
                evaluateAll: async () => [],
              }),
            }),
          }),
          close: async () => {},
        }),
      };
    `, 'utf8');

    const res = await runTwoBrowserSlice({
      targetUrl: `http://${host}:${port}`,
      expectedNonce: srv.targetNonce,
      outDir,
      pwModuleUrl: pathToFileURL(mockPwPath).href,
    });

    assert.equal(res.status, 'INCONCLUSIVE');
    assert.equal(res.finding.verdict, 'INCONCLUSIVE');
    assert.ok(res.finding.uncertainty.includes('missing-browser-B-evidence'));
    assert.ok(res.finding.uncertainty.includes('missing-stale-as-live-observation'));
    assert.equal(existsSync(res.evidencePath), true);
    const savedEvidence = JSON.parse(readFileSync(res.evidencePath, 'utf8'));
    assert.equal(savedEvidence.browserEvidenceB.wasDisconnectedDuringOutage, false);
    assert.equal(savedEvidence.browserEvidenceB.latestSeq, undefined);
  } finally {
    await srv.close();
    rmSync(outDir, { recursive: true, force: true });
  }
});

test('runTwoBrowserClosureCase marks BLOCKED without target and INCONCLUSIVE when DOM closure attrs are missing', async () => {
  const outDir = mkdtempSync(join(tmpdir(), 'closure-check-'));
  const srv = createIncidentServer({});
  try {
    const blocked = await runTwoBrowserClosureCase({
      targetUrl: null,
      outDir: join(outDir, 'blocked'),
      pwModuleUrl: 'file:///nonexistent-playwright/index.mjs',
    });
    assert.equal(blocked.status, 'BLOCKED');

    const { host, port } = await srv.start();
    const mockPwPath = join(outDir, 'mock-pw-closure.mjs');
    writeFileSync(mockPwPath, `
      export const chromium = {
        executablePath: () => ${JSON.stringify(process.execPath)},
        launch: async () => ({
          newContext: async () => ({
            newPage: async () => ({
              goto: async () => {}, fill: async () => {}, click: async () => {},
              waitForSelector: async () => {},
              evaluate: async () => '',
              screenshot: async () => {},
              locator: () => ({ getAttribute: async () => null }),
            }),
          }),
          close: async () => {},
        }),
      };
    `, 'utf8');
    const inc = await runTwoBrowserClosureCase({
      targetUrl: `http://${host}:${port}`,
      expectedNonce: srv.targetNonce,
      outDir: join(outDir, 'inc'),
      pwModuleUrl: pathToFileURL(mockPwPath).href,
    });
    assert.equal(inc.status, 'INCONCLUSIVE');
    assert.ok(inc.finding.uncertainty.includes('missing-closure-dom-observation'));

    // Launch failure (e.g. EPERM / sandbox restriction) must return BLOCKED, never throw or PASS.
    const failLaunchPw = join(outDir, 'mock-pw-launch-fail.mjs');
    writeFileSync(failLaunchPw, `
      export const chromium = {
        executablePath: () => ${JSON.stringify(process.execPath)},
        launch: async () => { throw new Error('EPERM: browser launch denied'); },
      };
    `, 'utf8');
    const launchBlocked = await runTwoBrowserSlice({
      targetUrl: `http://${host}:${port}`,
      expectedNonce: srv.targetNonce,
      outDir: join(outDir, 'launch-blocked'),
      pwModuleUrl: pathToFileURL(failLaunchPw).href,
    });
    assert.equal(launchBlocked.status, 'BLOCKED');
    assert.match(launchBlocked.finding.uncertainty[0], /^chromium-launch-failed:EPERM/);
  } finally {
    await srv.close();
    rmSync(outDir, { recursive: true, force: true });
  }
});
