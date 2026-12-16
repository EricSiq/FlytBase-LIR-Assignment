import test from 'node:test';
import assert from 'node:assert/strict';
import { createScopedController } from '../src/controller.mjs';
import { createEvidenceAdvisoryHandler } from '../src/ml-evidence-broker.mjs';
import { adaptToyObservationWindow } from '../src/toy-evidence-adapter.mjs';
import { startToyMlService } from '../src/ml-service.mjs';

const windowFixture = { schemaVersion: 1, kind: 'toy-observation-window', runId: 'run-1', participantId: 'person', deviceId: 'drone', topic: 'marker', clockDomain: 'single-process-monotonic-ms', windowStartMs: 0, windowEndMs: 1600, observations: [{ offsetMs: 1000, sequence: 1 }, { offsetMs: 1200, sequence: 2 }, { offsetMs: 1400, sequence: 3 }] };

function makeController(infer) {
  return createScopedController({
    budget: { maxToolCalls: 5, maxModelCalls: 0, maxWallClockMs: 5000, maxArtifactBytes: 8192 },
    scope: { runIds: ['run-1'], evidenceIds: ['ev-1'] },
    handlers: { rank_observation_windows: createEvidenceAdvisoryHandler({ runId: 'run-1', evidenceId: 'ev-1', artifact: { ignoredSecret: 'never-sent' }, infer }) },
  });
}

test('evidence advisory denies cross-run and cross-evidence and abstains without measured clocks', async () => {
  const service = await startToyMlService();
  try {
  const controller = makeController(service.infer);
  assert.equal((await controller.invoke('rank_observation_windows', { runId: 'other', evidenceId: 'ev-1' })).error, 'run-scope-denied');
  assert.equal((await controller.invoke('rank_observation_windows', { runId: 'run-1', evidenceId: 'other' })).error, 'evidence-scope-denied');
  const result = await controller.invoke('rank_observation_windows', { runId: 'run-1', evidenceId: 'ev-1' });
  assert.equal(result.ok, true);
  assert.equal(result.data.abstained, true);
  assert.equal(result.data.score, null);
  assert.equal(result.data.abstentionReason, 'clock-and-observation-window-unverified');
  assert.deepEqual(result.data.evidenceRefs, ['ev-1']);
  assert.doesNotMatch(JSON.stringify(result), /never-sent/);
  } finally { await service.close(); }
});

test('unavailable Python fails to a typed abstention', async () => {
  const controller = makeController();
  const result = await controller.invoke('rank_observation_windows', { runId: 'run-1', evidenceId: 'ev-1' });
  assert.equal(result.ok, true);
  assert.equal(result.data.abstentionReason, 'ml-service-unavailable');
  assert.equal(result.data.score, null);
});

test('stopped service produces a typed abstention', async () => {
  const service = await startToyMlService();
  await service.close();
  const controller = makeController(service.infer);
  const result = await controller.invoke('rank_observation_windows', { runId: 'run-1', evidenceId: 'ev-1' });
  assert.equal(result.ok, true);
  assert.equal(result.data.abstentionReason, 'ml-service-unavailable');
  assert.equal(result.data.score, null);
});

test('malformed service output fails closed', async () => {
  const service = await startToyMlService();
  try {
    const valid = await service.infer({ schemaVersion: 1, window: windowFixture });
    for (const result of [{ ...valid, modelVersion: 'other' }, { ...valid, rawMargin: valid.rawMargin + 1 }, { ...valid, score: 0.99 }, { ...valid, featureContributions: [] }, { ...valid, hidden: 'unexpected' }, { ...valid, featureValues: { ...valid.featureValues, hidden: 1 } }, { ...valid, featureContributions: valid.featureContributions.map((x) => ({ ...x, hidden: true })) }]) {
      const handler = createEvidenceAdvisoryHandler({ runId: 'run-1', evidenceId: 'ev-1', artifact: windowFixture, authorizedObservationScope: { participantId: 'person', deviceId: 'drone', topic: 'marker' }, infer: async () => result });
      const output = await handler({ runId: 'run-1', evidenceId: 'ev-1' });
      assert.equal(output.abstained, true);
      assert.equal(output.abstentionReason, 'ml-service-unavailable');
    }
    // A mathematically consistent response for a different window must not pass.
    const different = await service.infer({ schemaVersion: 1, window: { ...windowFixture, windowEndMs: 1700 } });
    const wrongWindow = createEvidenceAdvisoryHandler({ runId: 'run-1', evidenceId: 'ev-1', artifact: windowFixture, authorizedObservationScope: { participantId: 'person', deviceId: 'drone', topic: 'marker' }, infer: async () => different });
    assert.equal((await wrongWindow({ runId: 'run-1', evidenceId: 'ev-1' })).abstentionReason, 'ml-service-unavailable');
  } finally { await service.close(); }
});

test('malformed inference request does not terminate service', async () => {
  const service = await startToyMlService();
  try {
    await assert.rejects(service.infer({ schemaVersion: 1, window: { bad: true } }));
    const result = await service.infer({ schemaVersion: 1, window: null });
    assert.equal(result.abstained, true);
  } finally { await service.close(); }
});

test('scoped toy observation window scores with explicit unverified provenance', async () => {
  const service = await startToyMlService();
  try {
  const handler = createEvidenceAdvisoryHandler({ runId: 'run-1', evidenceId: 'ev-1', artifact: windowFixture, authorizedObservationScope: { participantId: 'person', deviceId: 'drone', topic: 'marker' }, infer: service.infer });
  const result = await handler({ runId: 'run-1', evidenceId: 'ev-1' });
  assert.equal(result.abstained, false);
  assert.equal(result.calibrationStatus, 'uncalibrated');
  assert.equal(result.evidenceProvenance, 'caller-asserted-unverified');
  assert.equal(result.clockBasis, 'single-process-monotonic-asserted');
  assert.ok(Math.abs(result.baselineScore + result.featureContributions.reduce((sum, x) => sum + x.contribution, 0) - result.rawMargin) < 1e-9);
  assert.equal(adaptToyObservationWindow({ ...windowFixture, runId: 'other' }, { runId: 'run-1' }).ok, false);
  assert.equal(adaptToyObservationWindow({ ...windowFixture, clockDomain: 'utc-wall' }, { runId: 'run-1' }).ok, false);
  assert.equal(adaptToyObservationWindow({ ...windowFixture, observations: [{ offsetMs: 1000, sequence: 2 }, { offsetMs: 1200, sequence: 2 }] }, { runId: 'run-1' }).ok, false);
  assert.equal(adaptToyObservationWindow({ ...windowFixture, faultName: 'hidden' }, { runId: 'run-1' }).ok, false);
  } finally { await service.close(); }
});

test('a window is not scored without an independently supplied matching observation scope', async () => {
  let calls = 0;
  for (const authorizedObservationScope of [undefined, { participantId: 'other', deviceId: 'drone', topic: 'marker' }, { participantId: 'person', deviceId: 'other', topic: 'marker' }, { participantId: 'person', deviceId: 'drone', topic: 'position' }]) {
    const handler = createEvidenceAdvisoryHandler({ runId: 'run-1', evidenceId: 'ev-1', artifact: windowFixture, authorizedObservationScope, infer: async () => { calls++; } });
    const result = await handler({ runId: 'run-1', evidenceId: 'ev-1' });
    assert.equal(result.abstentionReason, 'observation-scope-unverified');
  }
  assert.equal(calls, 0);
});
