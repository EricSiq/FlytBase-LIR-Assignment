import { test } from 'node:test';
import assert from 'node:assert/strict';
import { correlateSourceServiceBrowserEvidence } from '../src/v5-evidence-correlation.mjs';
import { adjudicateDisagreement, buildAdjudicationPacket } from '../src/v5-adjudication-packet.mjs';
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
  assert.equal(adjudicateDisagreement([review('a'), review('b')], { ...opts, observedEvidenceRefs: ['other'] }).label, 'unknown');
  assert.equal(adjudicateDisagreement([review('a'), review('b')], opts).label, 'negative');
  assert.equal(buildAdjudicationPacket({ projectionResult: { ...projectionResult, projection: { ...projectionResult.projection, hiddenMetadata: 'secret' } }, correlatedEvidence: correlated }).ok, false);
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
