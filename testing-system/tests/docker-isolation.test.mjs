import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { runDockerIsolatedInvestigator } from '../src/blind-boundary.mjs';
import { projectForReview } from '../src/review-projection.mjs';

const dockerReady = spawnSync('docker', ['image', 'inspect', 'node:22-alpine'], { stdio: 'ignore', windowsHide: true }).status === 0;

test('docker investigator rejects direct, nested, case-varied, encoded, cross-run, and evaluator-key leaks before spawn', async () => {
  const canary = 'Secret Fault Marker/42';
  const cases = [
    { name: 'direct', payload: { note: canary } },
    { name: 'case-varied', payload: { nested: { note: canary.toLowerCase() } } },
    { name: 'base64', payload: { nested: Buffer.from(canary, 'utf8').toString('base64') } },
    { name: 'hex', payload: { nested: Buffer.from(canary, 'utf8').toString('hex') } },
    { name: 'url-encoded', payload: { nested: encodeURIComponent(canary) } },
    { name: 'evaluator-map', payload: { evaluatorAliasMap: { run: 'x' } } },
    { name: 'cross-run', payload: { runId: 'other-run-id' } },
  ];
  for (const c of cases) {
    const res = await runDockerIsolatedInvestigator(c.payload, { canaries: [canary], expectedRunId: 'run-alpha' });
    assert.equal(res.blindEvaluationStatus, 'BLOCKED', c.name);
    assert.equal(res.containerProbe, null, `${c.name} should not spawn container`);
  }
});

test('docker probe rejects invalid and cyclic inputs before spawn', async () => {
  const cyclic = {}; cyclic.self = cyclic;
  for (const input of [undefined, null, [], cyclic, { data: 'x'.repeat(70000) }]) {
    const res = await runDockerIsolatedInvestigator(input);
    assert.equal(res.blindEvaluationStatus, 'BLOCKED');
    assert.equal(res.containerProbe, null);
    assert.match(res.reason, /invalid-investigator-input|input-too-large/);
  }
});

test('minimal Docker probe receives review records and reports selected configuration observations while T5.3 remains blocked', { skip: !dockerReady }, async () => {
  const projected = projectForReview({
    runId: 'source-run-alpha', participantId: 'source-participant-alpha', deviceId: 'source-device-alpha',
    windowStartUtcMs: 1000, windowEndUtcMs: 5000,
    records: [{ seq: 1, observedUtcMs: 1500, topic: 'marker', connectionStatus: 'connected', displayedState: 'live', clockUncertaintyMs: null }],
  });
  assert.equal(projected.ok, true);
  const res = await runDockerIsolatedInvestigator(projected.projection, { canaries: ['suppress-marker-for-part-3'] });
  assert.equal(res.blindEvaluationStatus, 'BLOCKED');
  assert.equal(res.reason, 'boundary-claims-not-independently-verified');
  assert.ok(res.containerProbe, 'expected container probe output');
  assert.ok(res.containerProbe.receivedKeys.includes('records'), 'projection reached the container');
  assert.equal(res.containerProbe.uid, 10001);
  assert.equal(res.containerProbe.gid, 10001);
  assert.equal(res.containerProbe.hasSecretEnv, false);
  assert.equal(res.containerProbe.rootfsWriteBlocked, true);
  assert.equal(res.containerProbe.hostWorkspaceVisible, false);
  assert.equal(res.containerProbe.networkBlocked, true);
});
