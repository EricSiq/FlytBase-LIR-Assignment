import { test } from 'node:test';
import assert from 'node:assert/strict';
import { correlateSourceServiceBrowserEvidence, validateV5CorrelatedEvidence } from '../src/v5-evidence-correlation.mjs';
import { adjudicateDisagreement, buildAdjudicationPacket } from '../src/v5-adjudication-packet.mjs';
import { evaluateClockMeasurement } from '../src/v5-clock-protocol.mjs';
import { projectForReview } from '../src/review-projection.mjs';

test('correlateSourceServiceBrowserEvidence tracks source/service/browser domains and keeps unmeasured clocks unknown', () => {
  const correlated = correlateSourceServiceBrowserEvidence({
    sourceEvents: [{ eventId: 'evt-1', sourceAttemptId: 'att-1', sourceSeq: 1, sourceMonotonicMs: 100 }],
    serviceEvents: [{ eventId: 'evt-1', incidentId: 'inc-1', incidentSeq: 1, receivedAtUtcMs: 1797409400100 }],
    browserObservations: [{ eventId: 'evt-1', participantAliasId: 'part-a', observedSeq: 1, browserMonotonicMs: 112 }],
  });
  assert.equal(correlated.timingStatus, 'unknown');
  assert.equal(correlated.clockUncertaintyMs, null);
  assert.equal(correlated.clockMethod, 'unmeasured');
  assert.equal(correlated.correlatedCount, 1);
  assert.equal(correlated.missingObservations.length, 0);
  assert.equal(correlated.duplicateEvents.length, 0);
  assert.equal(correlated.outOfOrderEvents.length, 0);
  assert.equal(correlated.incompleteObservations.length, 0);
});

test('correlateSourceServiceBrowserEvidence detects missing, duplicate, out-of-order, and incomplete observations', () => {
  const correlated = correlateSourceServiceBrowserEvidence({
    sourceEvents: [
      { eventId: 'evt-1', sourceAttemptId: 'att-1', sourceSeq: 1, sourceMonotonicMs: 100 },
      { eventId: 'evt-2', sourceAttemptId: 'att-1', sourceSeq: 2, sourceMonotonicMs: 200 },
      { eventId: 'evt-2', sourceAttemptId: 'att-1', sourceSeq: 2, sourceMonotonicMs: 205 },
      { eventId: 'evt-bad', sourceAttemptId: 'att-1' },
    ],
    serviceEvents: [
      { eventId: 'evt-1', incidentId: 'inc-1', incidentSeq: 2, receivedAtUtcMs: 1797409400100 },
      { eventId: 'evt-2', incidentId: 'inc-1', incidentSeq: 1, receivedAtUtcMs: 1797409400200 },
    ],
    browserObservations: [
      { eventId: 'evt-1', participantAliasId: 'part-a', observedSeq: 1, browserMonotonicMs: 120 },
    ],
    clockMeasurement: { method: 'synthetic-single-host-test', boundMs: 5 },
  });
  assert.equal(correlated.timingStatus, 'reported-bounded');
  assert.equal(correlated.clockUncertaintyMs, 5);
  assert.equal(correlated.correlatedCount, 1);
  assert.deepEqual(correlated.missingObservations, [{ eventId: 'evt-2', missingDomains: ['browser'] }]);
  assert.equal(correlated.duplicateEvents.length, 1);
  assert.equal(correlated.outOfOrderEvents.length, 1);
  assert.equal(correlated.incompleteObservations.length, 1);
});

test('buildAdjudicationPacket strips evaluatorAliasMap from reviewerPacket, rejects forbidden metadata, and keeps disagreements unknown', () => {
  const projectionResult = projectForReview({
    runId: 'run-v5-1',
    participantId: 'participant-alpha-2',
    deviceId: 'drone-alpha-1',
    windowStartUtcMs: 1000,
    windowEndUtcMs: 5000,
    records: [{ seq: 1, observedUtcMs: 1500, topic: 'marker', connectionStatus: 'connected', displayedState: 'live', clockUncertaintyMs: null }],
  });
  const correlated = correlateSourceServiceBrowserEvidence({
    sourceEvents: [{ eventId: 'evt-1', sourceAttemptId: 'att-1', sourceSeq: 1, sourceMonotonicMs: 100 }],
    serviceEvents: [{ eventId: 'evt-1', incidentId: 'inc-1', incidentSeq: 1, receivedAtUtcMs: 1797409400100 }],
    browserObservations: [{ eventId: 'evt-1', participantAliasId: 'part-a', observedSeq: 1, browserMonotonicMs: 112 }],
  });

  const packet = buildAdjudicationPacket({ projectionResult, correlatedEvidence: correlated });
  assert.equal(packet.ok, true);
  assert.equal(Object.hasOwn(packet.reviewerPacket, 'evaluatorAliasMap'), false);
  assert.equal(Object.hasOwn(packet.reviewerPacket.projection, 'evaluatorAliasMap'), false);
  assert.equal(packet.reviewerPacket.adjudicationStatus, 'unadjudicated');
  assert.equal(packet.reviewerPacket.correlatedSummary.browserCoverageStatus, 'unknown');
  assert.equal(packet.evaluatorPrivate.status, 'evaluator-only-never-send-to-reviewer');

  const poisoned = buildAdjudicationPacket({
    projectionResult: { ...projectionResult, projection: { ...projectionResult.projection, faultKind: 'suppress-marker' } },
    correlatedEvidence: correlated,
  });
  assert.equal(poisoned.ok, false);
  assert.equal(poisoned.error, 'forbidden-evaluator-metadata-in-reviewer-input');

  const review = (reviewerId, label = 'negative') => ({ schemaVersion: 1, runAliasId: 'run-1', participantAliasId: 'part-1', deviceAliasId: 'dev-1', topic: 'marker', windowStartUtcMs: 1000, windowEndUtcMs: 5000, label, unknownReason: null, evidenceRefs: ['ev-1'], reviewerId, reviewStatus: 'independent-human', adjudicationNote: '' });
  const opts = { evidenceComplete: true, observedEvidenceRefs: ['ev-1'] };
  assert.equal(adjudicateDisagreement([review('a', 'positive'), review('b')], opts).label, 'unknown');
  assert.equal(adjudicateDisagreement([review('a')]).label, 'unknown');
  assert.equal(adjudicateDisagreement([review('a'), review('a')], opts).label, 'unknown');
  assert.equal(adjudicateDisagreement([review('a'), review('b')]).label, 'unknown');
  assert.equal(adjudicateDisagreement([review('a'), review('b')], { ...opts, evidenceComplete: 'yes' }).label, 'unknown');
  assert.equal(adjudicateDisagreement([review('a'), review('b')], { ...opts, observedEvidenceRefs: ['other'] }).label, 'unknown');
  assert.equal(adjudicateDisagreement([review('a'), review('b')], opts).label, 'negative');
  assert.equal(buildAdjudicationPacket({ projectionResult: { ...projectionResult, projection: { ...projectionResult.projection, hiddenMetadata: 'secret' } }, correlatedEvidence: correlated }).ok, false);
  assert.equal(buildAdjudicationPacket({ projectionResult, correlatedEvidence: { ...correlated, clockMethod: { secret: 'private' } } }).ok, false);
});

test('correlation distinguishes browser participants and requires a declared measurement method', () => {
  const result = correlateSourceServiceBrowserEvidence({
    sourceEvents: [{ eventId: 'e', sourceAttemptId: 'a', sourceSeq: 1, sourceMonotonicMs: 1 }],
    serviceEvents: [{ eventId: 'e', incidentId: 'i', incidentSeq: 1, receivedAtUtcMs: 2 }],
    browserObservations: [{ eventId: 'e', participantAliasId: 'p1', observedSeq: 1, browserMonotonicMs: 3 }, { eventId: 'e', participantAliasId: 'p2', observedSeq: 1, browserMonotonicMs: 4 }],
    expectedParticipantAliasIds: ['p1', 'p2', 'p3'], clockMeasurement: { boundMs: 1 },
  });
  assert.equal(result.timingStatus, 'unknown');
  assert.equal(result.duplicateEvents.length, 0);
  assert.equal(result.timeline[0].browsers.length, 2);
  assert.deepEqual(result.missingObservations[0].missingDomains, ['browser:p3']);
});

test('correlation flags malformed negative timestamps and adjudication rejects non-independent or scope-mismatched reviews', () => {
  const badTs = correlateSourceServiceBrowserEvidence({
    browserObservations: [{ eventId: 'e-bad', participantAliasId: 'p1', observedSeq: 1, browserMonotonicMs: -1 }],
  });
  assert.equal(badTs.incompleteObservations.length, 1);

  const review = (overrides = {}) => ({
    schemaVersion: 1, runAliasId: 'run-1', participantAliasId: 'part-1', deviceAliasId: 'dev-1',
    topic: 'marker', windowStartUtcMs: 1000, windowEndUtcMs: 5000, label: 'negative',
    unknownReason: null, evidenceRefs: ['ev-1'], reviewerId: 'rev-1', reviewStatus: 'independent-human',
    adjudicationNote: '', ...overrides,
  });
  const opts = { evidenceComplete: true, observedEvidenceRefs: ['ev-1'] };
  assert.equal(adjudicateDisagreement([review(), review({ reviewerId: 'rev-2', reviewStatus: 'agent-reviewed' })], opts).unknownReason, 'invalid-or-non-independent-reviews');
  assert.equal(adjudicateDisagreement([review(), review({ reviewerId: 'rev-2', participantAliasId: 'part-other' })], opts).unknownReason, 'review-scope-mismatch');
});

test('evaluateClockMeasurement distinguishes reported-bounded from unknown and blocks age-sensitive labels without review', () => {
  const validInput = {
    domainA: 'sourceMonotonicMs',
    domainB: 'browserMonotonicMs',
    method: 'loopback-rtt-echo',
    intervalMs: 1000,
    coveredIntervalMs: 1000,
    reportedDriftPpm: 2,
    clockStepDetected: false,
    asymmetricDelayDetected: false,
    rttSamplesMs: [2, 4, 6],
    reportedBoundMs: 7,
  };
  const reported = evaluateClockMeasurement(validInput);
  assert.equal(reported.status, 'reported-bounded');
  assert.equal(reported.boundMs, 7);
  assert.equal(reported.ageSensitiveLabelsAllowed, false);
  const partial = { method: 'x', intervalMs: 1000, rttSamplesMs: [2], reportedBoundMs: 5 };
  assert.equal(evaluateClockMeasurement(partial).reason, 'incomplete-interval-coverage');
  assert.equal(evaluateClockMeasurement({ ...partial, coveredIntervalMs: 1000 }).reason, 'missing-drift-observation');
  assert.equal(evaluateClockMeasurement({ ...partial, coveredIntervalMs: 1000, reportedDriftPpm: 0 }).reason, 'missing-clock-fault-observation');
  const rttOnly = evaluateClockMeasurement({ method: 'loopback-rtt-echo', intervalMs: 1000, rttSamplesMs: [2, 4, 6] });
  assert.equal(rttOnly.status, 'unknown');
  assert.equal(rttOnly.boundMs, null);
  assert.equal(evaluateClockMeasurement({ method: 'x', intervalMs: 1000, rttSamplesMs: [2], reportedBoundMs: -1 }).status, 'unknown');

  assert.equal(evaluateClockMeasurement({ domainA: 'sourceMonotonicMs', domainB: 'sourceMonotonicMs', method: 'x', intervalMs: 1000, rttSamplesMs: [2] }).status, 'unknown');
  assert.equal(evaluateClockMeasurement({ method: '', intervalMs: 1000, rttSamplesMs: [2] }).status, 'unknown');
  assert.equal(evaluateClockMeasurement({ method: 'x', intervalMs: 0, rttSamplesMs: [2] }).status, 'unknown');
  assert.equal(evaluateClockMeasurement({ method: 'x', intervalMs: 1000, rttSamplesMs: [] }).status, 'unknown');
  assert.equal(evaluateClockMeasurement({ method: 'x', intervalMs: 1000, rttSamplesMs: [2, -1] }).status, 'unknown');
  assert.equal(evaluateClockMeasurement({ method: 'x', intervalMs: 1000, rttSamplesMs: [2], reportedBoundMs: 5, clockStepDetected: true }).reason, 'clock-step-detected');
  assert.equal(evaluateClockMeasurement({ method: 'x', intervalMs: 1000, rttSamplesMs: [2], reportedBoundMs: 5, asymmetricDelayDetected: true }).reason, 'asymmetric-delay-unbounded');
  assert.equal(evaluateClockMeasurement({ method: 'x', intervalMs: 1000, rttSamplesMs: [2], reportedBoundMs: 5, reportedDriftPpm: 900 }).reason, 'excessive-or-invalid-drift');
  assert.equal(evaluateClockMeasurement({ method: 'x', intervalMs: 1000, coveredIntervalMs: 500, rttSamplesMs: [2], reportedBoundMs: 5 }).reason, 'incomplete-interval-coverage');
  assert.equal(evaluateClockMeasurement({ method: 'x', intervalMs: 1000, coveredIntervalMs: 500, rttSamplesMs: [] }).reason, 'incomplete-interval-coverage');
  assert.equal(evaluateClockMeasurement({ method: 'x', intervalMs: 1000, rttSamplesMs: [] }).reason, 'missing-or-invalid-rtt-samples');
  assert.equal(evaluateClockMeasurement({ ...validInput, clockStepDetected: 'false' }).reason, 'missing-clock-fault-observation');
  assert.equal(evaluateClockMeasurement({ ...validInput, asymmetricDelayDetected: 1 }).reason, 'missing-clock-fault-observation');
  const callerAsserted = evaluateClockMeasurement({
    domainA: 'sourceMonotonicMs',
    domainB: 'browserMonotonicMs',
    method: 'loopback-rtt-echo',
    intervalMs: 1000,
    coveredIntervalMs: 1000,
    reportedDriftPpm: 2,
    clockStepDetected: false,
    asymmetricDelayDetected: false,
    rttSamplesMs: [2, 4, 6],
    reportedBoundMs: 7,
    verified: true,
    ageSensitiveLabelsAllowed: true,
  });
  assert.equal(callerAsserted.status, 'reported-bounded');
  assert.equal(callerAsserted.ageSensitiveLabelsAllowed, false);

  const validCorrelated = correlateSourceServiceBrowserEvidence({
    sourceEvents: [{ eventId: 'evt-1', sourceAttemptId: 'att-1', sourceSeq: 1, sourceMonotonicMs: 100 }],
    serviceEvents: [{ eventId: 'evt-1', incidentId: 'inc-1', incidentSeq: 1, receivedAtUtcMs: 1797409400100 }],
    browserObservations: [{ eventId: 'evt-1', participantAliasId: 'part-a', observedSeq: 1, browserMonotonicMs: 112 }],
  });
  assert.equal(validateV5CorrelatedEvidence(validCorrelated).ok, true);
  assert.equal(validCorrelated.provenanceStatus, 'caller-asserted-unverified');
  assert.equal(validCorrelated.ageSensitiveLabelsAllowed, false);
  assert.equal(validateV5CorrelatedEvidence({ ...validCorrelated, ageSensitiveLabelsAllowed: true }).ok, false);
  assert.equal(validateV5CorrelatedEvidence({ ...validCorrelated, extraField: 1 }).ok, false);
  assert.equal(validateV5CorrelatedEvidence({ ...validCorrelated, missingObservations: [{}] }).ok, false);
  assert.equal(validateV5CorrelatedEvidence({ ...validCorrelated, timeline: [{ ...validCorrelated.timeline[0], source: { ...validCorrelated.timeline[0].source, evaluatorSecret: 'x' } }] }).ok, false);
  assert.equal(validateV5CorrelatedEvidence(correlateSourceServiceBrowserEvidence({ sourceEvents: [{ eventId: 42 }] })).ok, true);
});
