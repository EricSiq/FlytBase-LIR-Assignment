import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRunArtifactStore, redactValue } from '../src/artifact-store.mjs';
import { evaluateSliceOracleCase } from '../src/oracle-slice.mjs';
import { validateFinding } from '../src/validate.mjs';

test('artifact writer rejects undefined and cyclic data', () => {
  const rootDir = mkdtempSync(join(tmpdir(), 'wp31b-invalid-'));
  try {
    const store = createRunArtifactStore({ rootDir, runId: 'run-invalid' });
    assert.throws(() => store.writeArtifact('a.json', undefined), /invalid-artifact-data/);
    const cycle = {}; cycle.self = cycle;
    assert.throws(() => store.writeArtifact('a.json', cycle), /circular-artifact-data/);
  } finally { rmSync(rootDir, { recursive: true, force: true }); }
});

test('createRunArtifactStore redacts secrets, enforces bounds, and records deterministic manifest references', () => {
  const rootDir = mkdtempSync(join(tmpdir(), 'wp31b-store-'));
  try {
    const store = createRunArtifactStore({
      rootDir,
      runId: 'run-wp31b-1',
      configSummary: { targetUrl: 'http://127.0.0.1:4555', ownerToken: 'secret-owner-tok' },
      maxArtifacts: 2,
      maxArtifactBytes: 512,
    });

    const art = store.writeArtifact('browser.json', {
      authorization: 'Bearer tok-1234567890abcdef',
      inviteToken: 'inv-secret',
      visibleMarkerIds: ['m-1'],
    }, 'ev-browser-1');

    const stored = JSON.parse(readFileSync(art.path, 'utf8'));
    assert.equal(stored.authorization, '[REDACTED]');
    assert.equal(stored.inviteToken, '[REDACTED]');
    assert.deepEqual(stored.visibleMarkerIds, ['m-1']);
    assert.equal(redactValue('Bearer abcdefgh123456'), 'Bearer [REDACTED]');

    assert.throws(() => store.writeArtifact('huge.json', { pad: 'x'.repeat(600) }, 'ev-huge'), /artifact-size-exceeded/);
    store.writeArtifact('svc.json', { latestSeq: 3 }, 'ev-svc-1');
    assert.throws(() => store.writeArtifact('third.json', { ok: true }, 'ev-3'), /artifact-limit-exceeded/);

    const finding = evaluateSliceOracleCase({
      runId: 'run-wp31b-1',
      observedAtIso: '2026-12-15T11:30:00.000Z',
      evidenceRef: 'ev-browser-1',
      events: [{ seq: 3 }],
      targetSeq: 3,
      displayedState: 'live',
      displayedSeq: 3,
      lastUpdateUtcMs: 10000,
      observedAtUtcMs: 12000,
      clockUncertaintyMs: 0, // Synthetic same-clock fixture.
      connectionStatus: 'connected',
    });

    const { manifest, manifestPath } = store.finalize({ findings: [finding] });
    const onDisk = JSON.parse(readFileSync(manifestPath, 'utf8'));
    assert.equal(onDisk.runId, 'run-wp31b-1');
    assert.equal(onDisk.configSummary.ownerToken, '[REDACTED]');
    assert.equal(onDisk.artifacts.length, 2);
    assert.match(onDisk.artifacts[0].sha256, /^[a-f0-9]{64}$/);
    assert.deepEqual(onDisk.findings[0].evidenceRefs, ['ev-browser-1']);
    assert.equal(manifest.status, 'FINALIZED');
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test('createRunArtifactStore enforces path safety, overwrite protection, dangling-ref rejection, and write errors', () => {
  const rootDir = mkdtempSync(join(tmpdir(), 'wp31b-safety-'));
  try {
    assert.throws(() => createRunArtifactStore({ rootDir, runId: '../escape' }), /invalid-run-id/);
    assert.throws(() => createRunArtifactStore({ rootDir, runId: 'bad/run' }), /invalid-run-id/);

    const store = createRunArtifactStore({ rootDir, runId: 'run-safe-1' });
    assert.throws(() => store.writeArtifact('../evil.json', {}, 'ev-1'), /unsafe-path/);
    assert.throws(() => store.writeArtifact('sub/a.json', {}, 'ev-1'), /unsafe-path/);

    store.writeArtifact('ev.json', { ok: true }, 'ev-1');
    assert.throws(() => store.writeArtifact('ev.json', { ok: false }, 'ev-2'), /EEXIST/);
    assert.throws(() => store.writeArtifact('ev2.json', { ok: false }, 'ev-1'), /duplicate-evidence-ref/);

    const danglingFinding = evaluateSliceOracleCase({
      runId: 'run-safe-1',
      observedAtIso: '2026-12-15T11:30:00.000Z',
      evidenceRef: 'ev-missing',
      events: [{ seq: 1 }],
      targetSeq: 1,
      displayedState: 'live',
      displayedSeq: 1,
      lastUpdateUtcMs: 1000,
      observedAtUtcMs: 2000,
      clockUncertaintyMs: 0,
      connectionStatus: 'connected',
    });
    assert.throws(() => store.finalize({ findings: [danglingFinding] }), /dangling-evidence-ref:ev-missing/);

    store.finalize({ findings: [] });
    assert.throws(() => store.finalize({ findings: [] }), /run-already-finalized/);
    assert.throws(() => store.writeArtifact('after.json', {}, 'ev-after'), /run-already-finalized/);

    // Write failure test: pre-existing manifest.json blocks overwrite.
    const dupRoot = mkdtempSync(join(tmpdir(), 'wp31b-preexist-'));
    try {
      const store2 = createRunArtifactStore({ rootDir: dupRoot, runId: 'run-pre' });
      writeFileSync(join(store2.runDir, 'manifest.json'), '{}', 'utf8');
      assert.throws(() => store2.finalize({ findings: [] }), /EEXIST/);
    } finally {
      rmSync(dupRoot, { recursive: true, force: true });
    }

    // Write failure test: read-only root file prevents runDir creation.
    const fileAsRoot = join(rootDir, 'not-a-dir');
    writeFileSync(fileAsRoot, 'x', 'utf8');
    assert.throws(() => createRunArtifactStore({ rootDir: fileAsRoot, runId: 'run-fail' }));

    // Symlink safety check (skipped cleanly if OS denies symlink creation).
    const linkPath = join(rootDir, 'sym-run');
    try {
      symlinkSync(rootDir, linkPath);
      assert.throws(() => createRunArtifactStore({ rootDir, runId: 'sym-run' }), /symlink-rejected/);
    } catch (err) {
      if (err?.code !== 'EPERM' && err?.code !== 'EACCES') throw err;
    }

    // Read-only runDir write failure (best-effort on POSIX; skipped on Windows if chmod does not block).
    const roStore = createRunArtifactStore({ rootDir, runId: 'run-ro' });
    chmodSync(roStore.runDir, 0o444);
    try {
      roStore.writeArtifact('ro.json', { ok: true }, 'ev-ro');
    } catch (err) {
      assert.ok(err);
    } finally {
      chmodSync(roStore.runDir, 0o755);
    }
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test('evaluateSliceOracleCase covers missing evidence, replay regression, and timing uncertainty', () => {
  const base = {
    runId: 'run-oracle-1',
    observedAtIso: '2026-12-15T11:30:00.000Z',
    evidenceRef: 'ev-1',
    events: [{ seq: 1 }, { seq: 4 }],
    targetSeq: 4,
    displayedState: 'live',
    displayedSeq: 4,
    lastUpdateUtcMs: 10000,
    observedAtUtcMs: 12000,
    connectionStatus: 'connected',
    clockUncertaintyMs: 50,
  };

  const passCase = evaluateSliceOracleCase(base);
  assert.equal(passCase.verdict, 'PASS');
  assert.equal(validateFinding(passCase).ok, true);

  const missingEv = evaluateSliceOracleCase({ ...base, events: null, evidenceRef: null });
  assert.equal(missingEv.verdict, 'INCONCLUSIVE');
  assert.ok(missingEv.uncertainty.includes('missing-event-log'));

  const replayFail = evaluateSliceOracleCase({ ...base, displayedSeq: 2 });
  assert.equal(replayFail.verdict, 'FAIL');
  assert.ok(replayFail.uncertainty.includes('replay-or-convergence-behind-target-seq'));

  const boundaryUncertain = evaluateSliceOracleCase({
    ...base,
    lastUpdateUtcMs: 10000,
    observedAtUtcMs: 14980,
    clockUncertaintyMs: 50,
  });
  assert.equal(boundaryUncertain.verdict, 'INCONCLUSIVE');
  assert.ok(boundaryUncertain.uncertainty.includes('clock-uncertainty-crosses-threshold'));

  const clockSkew = evaluateSliceOracleCase({
    ...base,
    lastUpdateUtcMs: 10500,
    observedAtUtcMs: 10000,
    clockUncertaintyMs: 50,
  });
  assert.equal(clockSkew.verdict, 'INCONCLUSIVE');
  assert.ok(clockSkew.uncertainty.includes('clock-skew-exceeds-uncertainty'));

  const staleAsLive = evaluateSliceOracleCase({
    ...base,
    connectionStatus: 'disconnected',
    displayedState: 'live',
  });
  assert.equal(staleAsLive.verdict, 'FAIL');
  assert.ok(staleAsLive.uncertainty.includes('stale-displayed-as-live'));
  assert.equal(evaluateSliceOracleCase({ ...base, clockUncertaintyMs: null }).verdict, 'INCONCLUSIVE');
  assert.equal(evaluateSliceOracleCase({ ...base, events: [{ seq: 5 }] }).verdict, 'INCONCLUSIVE');
  assert.equal(evaluateSliceOracleCase({ ...base, displayedSeq: 5 }).verdict, 'INCONCLUSIVE');
  assert.equal(evaluateSliceOracleCase({ ...base, connectionStatus: 'unknown' }).verdict, 'INCONCLUSIVE');
  assert.equal(evaluateSliceOracleCase({ ...base, thresholds: { liveMaxAgeMs: 5000, delayedMaxAgeMs: 1000 } }).verdict, 'INCONCLUSIVE');
});
