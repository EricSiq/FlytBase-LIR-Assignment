import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoRunManifest } from '../src/demo-run-manifest.mjs';

test('demo manifest binds unique runs and redacts non-allowlisted metadata', () => {
  const artifact = { refId: 'ev-1', sha256: 'a'.repeat(64), bytes: 10, hiddenLabel: 'CANARY' };
  const entry = { findingId: 'f-1', runId: 'run-1', artifacts: [artifact], fault: 'CANARY' };
  const result = createDemoRunManifest({ incidentId: 'inc-1', findings: [entry], secret: 'CANARY' });
  assert.equal(result.blindEvaluationStatus, 'BLOCKED');
  assert.equal(result.replaySource, 'synthetic');
  assert.equal(result.replayWorkerImage, 'lir-replay-worker:local');
  assert.equal(result.replayWorkerVersion, 'replay-worker-v1');
  assert.match(result.codeHashes.replayWorker, /^[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify(result), /CANARY/);
  assert.equal(result.findings[0].artifacts[0].sha256, 'a'.repeat(64));
  assert.throws(() => createDemoRunManifest({ incidentId: 'inc-1', findings: [entry, { ...entry, findingId: 'f-2' }] }), /invalid-demo-manifest-entry/);
  assert.throws(() => createDemoRunManifest({ incidentId: 'inc-1', findings: [{ ...entry, artifacts: [{ ...artifact, refId: '../bad' }] }] }), /invalid-demo-manifest-artifact/);
});
