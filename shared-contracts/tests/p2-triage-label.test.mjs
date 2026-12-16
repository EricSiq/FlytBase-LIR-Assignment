import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  TRIAGE_LABEL_VERSION,
  validateInferenceFeaturesV1,
  validateTriageLabelV1,
} from '../src/triage-label.mjs';

test('triage-label.v1.schema.json is closed and versioned', () => {
  const schema = JSON.parse(readFileSync(new URL('../schemas/triage-label.v1.schema.json', import.meta.url)));
  assert.equal(schema.$id, 'urn:incident-testing:triage-label:v1');
  assert.equal(schema.additionalProperties, false);
  assert.equal(schema.properties.schemaVersion.const, TRIAGE_LABEL_VERSION);
});

test('validateTriageLabelV1 enforces evidenceRefs for positive/negative and unknownReason for unknown', () => {
  const base = {
    schemaVersion: 1,
    runAliasId: 'run-a1b2',
    participantAliasId: 'part-c3d4',
    deviceAliasId: 'dev-e5f6',
    topic: 'position',
    windowStartUtcMs: 1000,
    windowEndUtcMs: 31000,
    label: 'positive',
    unknownReason: null,
    evidenceRefs: ['ev-1'],
    reviewerId: 'rev-human-1',
    reviewStatus: 'independent-human',
    adjudicationNote: 'Suppressed marker confirmed in browser and service logs',
  };
  assert.equal(validateTriageLabelV1(base).ok, true);
  assert.equal(validateTriageLabelV1({ ...base, evidenceRefs: [] }).error, 'missing-evidence-for-decisive-label');
  assert.equal(validateTriageLabelV1({ ...base, label: 'unknown', unknownReason: null }).error, 'missing-unknown-reason');
  assert.equal(validateTriageLabelV1({ ...base, label: 'unknown', evidenceRefs: [], unknownReason: 'clock-unbounded' }).ok, true);
  assert.equal(validateTriageLabelV1({ ...base, windowEndUtcMs: 500 }).error, 'invalid-window-bounds');
  assert.equal(validateTriageLabelV1({ ...base, faultKind: 'socket-drop' }).error, 'invalid-triage-label-shape');
});

test('validateInferenceFeaturesV1 rejects unbounded age fabrication, invalid seq gaps, and extra fields', () => {
  const valid = {
    interArrivalMeanMs: 1000,
    interArrivalMaxMs: 2500,
    interArrivalP95Ms: 2200,
    observedSeqGapsCount: 1,
    seqContinuityValid: true,
    lastObservedAgeMs: 1500,
    clockBounded: true,
    clockUncertaintyMs: 20,
    reconnectCountWindow: 1,
    reconnectDurationMsWindow: 3000,
    topic: 'position',
    missingFieldCount: 0,
  };
  assert.equal(validateInferenceFeaturesV1(valid).ok, true);
  assert.equal(validateInferenceFeaturesV1({ ...valid, clockBounded: false }).error, 'age-requires-bounded-clock');
  assert.equal(validateInferenceFeaturesV1({ ...valid, clockBounded: false, lastObservedAgeMs: null, clockUncertaintyMs: null }).ok, true);
  assert.equal(validateInferenceFeaturesV1({ ...valid, seqContinuityValid: false }).error, 'seq-gap-requires-valid-continuity');
  assert.equal(validateInferenceFeaturesV1({ ...valid, injectorId: 'inj-1' }).error, 'invalid-feature-shape');
  assert.equal(validateInferenceFeaturesV1({ ...valid, reconnectCountWindow: 9007199254740992 }).ok, false);
});
