import { test } from 'node:test';
import assert from 'node:assert/strict';
import { projectObservation } from '../src/blind-projection.mjs';
import { validateFinding, validateRequirement } from '../src/validate.mjs';
import { evaluateFreshnessFinding } from '../src/verdict.mjs';

const baseMeta = {
  findingId: 'f-1',
  requirementId: 'NFR-01',
  requirementVersion: 'v1',
  scenarioId: 'sc-reconnect-1',
  runId: 'run-001',
  ruleId: 'freshness-match-v1',
  policyVersion: 'policy-v1',
  observedAtIso: '2026-12-15T09:00:00.000Z',
  reproduction: 'isolated two-context reconnect check',
};

test('validateRequirement accepts valid requirement:v1 and rejects malformed or extra fields', () => {
  const req = {
    id: 'NFR-01',
    version: 'v1',
    userIntent: 'Show honest freshness state',
    invariant: 'Stale data never looks live',
    checkId: 'freshness-match-v1',
    requiredEvidence: ['browser-state', 'source-timestamp'],
    unknownConditions: ['missing-evidence', 'clock-uncertainty'],
    policyVersion: 'policy-v1',
  };
  assert.equal(validateRequirement(req).ok, true);
  assert.equal(validateRequirement({ ...req, extra: true }).ok, false);
  assert.equal(validateRequirement({ ...req, requiredEvidence: [] }).ok, false);
});

test('validateFinding rejects PASS/FAIL without evidenceRefs and INCONCLUSIVE/BLOCKED without uncertainty', () => {
  const validPass = {
    schemaVersion: 1,
    ...baseMeta,
    observedAt: baseMeta.observedAtIso,
    verdict: 'PASS',
    evidenceRefs: ['e-1'],
    uncertainty: [],
  };
  delete validPass.observedAtIso;

  assert.equal(validateFinding(validPass).ok, true);
  assert.equal(validateFinding({ ...validPass, evidenceRefs: [] }).ok, false);
  assert.equal(validateFinding({ ...validPass, verdict: 'FAIL', evidenceRefs: [] }).ok, false);
  assert.equal(validateFinding({ ...validPass, verdict: 'INCONCLUSIVE', evidenceRefs: [], uncertainty: [] }).ok, false);
  assert.equal(validateFinding({ ...validPass, verdict: 'BLOCKED', evidenceRefs: [], uncertainty: [] }).ok, false);
  assert.equal(validateFinding({ ...validPass, extra: 1 }).ok, false);
  assert.equal(validateFinding({ ...validPass, modelTrace: { bad: true } }).ok, false);
  assert.equal(validateFinding({ ...validPass, humanReview: { reviewStatus: 'invalid', reviewEvidenceRef: null } }).ok, false);
});

test('evaluateFreshnessFinding produces schema-valid 4 verdicts and never turns missing evidence into PASS', () => {
  const obs = projectObservation({ evidenceId: 'ev-1', deviceId: 'drone-1', observedAtUtcMs: 5000, displayedState: 'live' });

  const failFinding = evaluateFreshnessFinding({
    ...baseMeta,
    observation: obs,
    expectedState: 'stale',
    evidenceSufficient: true,
    environmentAvailable: true,
  });
  assert.equal(failFinding.verdict, 'FAIL');
  assert.deepEqual(failFinding.evidenceRefs, ['ev-1']);

  const passFinding = evaluateFreshnessFinding({
    ...baseMeta,
    observation: obs,
    expectedState: 'live',
    evidenceSufficient: true,
    environmentAvailable: true,
  });
  assert.equal(passFinding.verdict, 'PASS');

  const missingObs = evaluateFreshnessFinding({
    ...baseMeta,
    observation: null,
    expectedState: 'stale',
    evidenceSufficient: true,
    environmentAvailable: true,
  });
  assert.equal(missingObs.verdict, 'INCONCLUSIVE');
  assert.ok(missingObs.uncertainty.length >= 1);

  const blocked = evaluateFreshnessFinding({
    ...baseMeta,
    observation: obs,
    expectedState: 'live',
    evidenceSufficient: true,
    environmentAvailable: false,
  });
  assert.equal(blocked.verdict, 'BLOCKED');
  assert.ok(blocked.uncertainty.length >= 1);
});
