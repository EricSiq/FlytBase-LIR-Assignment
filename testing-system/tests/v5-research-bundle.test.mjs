import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { correlateSourceServiceBrowserEvidence } from '../src/v5-evidence-correlation.mjs';
import {
  validateV5ResearchBundleSchema,
  verifyAndExportV5ResearchBundle,
} from '../src/v5-research-bundle.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const BUNDLE_SCHEMA_PATH = join(HERE, '../contracts/v5-research-bundle.v1.schema.json');

function makeFixtureBundle() {
  const payloadBytes = Buffer.from('{"fixture":"v5-bundle-fixture"}\n', 'utf8');
  const payloadHash = createHash('sha256').update(payloadBytes).digest('hex');

  const manifest = {
    schemaVersion: 1,
    campaignApproved: false,
    campaignFrozen: false,
    splits: {
      train: [{ scenarioFamily: 'marker-reconnect-healthy-v1', seed: 50001 }],
      validation: [{ scenarioFamily: 'healthy-stale-reconnect-control-v1', seed: 51001 }],
      'held-out-test': [{ scenarioFamily: 'healthy-position-reconnect-control-v1', seed: 52001 }],
    },
    lineageRecords: [
      { runId: 'run-tr-1', split: 'train', scenarioFamily: 'marker-reconnect-healthy-v1', seed: 50001, codeHash: 'a'.repeat(64), artifactPaths: ['fixtures/tr-1.json'] },
      { runId: 'run-val-1', split: 'validation', scenarioFamily: 'healthy-stale-reconnect-control-v1', seed: 51001, codeHash: 'a'.repeat(64), artifactPaths: ['fixtures/val-1.json'] },
      { runId: 'run-test-1', split: 'held-out-test', scenarioFamily: 'healthy-position-reconnect-control-v1', seed: 52001, codeHash: 'a'.repeat(64), artifactPaths: ['fixtures/test-1.json'] },
    ],
    artifacts: [
      { runId: 'run-tr-1', path: 'fixtures/tr-1.json', sha256: payloadHash },
      { runId: 'run-val-1', path: 'fixtures/val-1.json', sha256: payloadHash },
      { runId: 'run-test-1', path: 'fixtures/test-1.json', sha256: payloadHash },
    ],
  };

  const correlatedEvidence = correlateSourceServiceBrowserEvidence({
    sourceEvents: [{ eventId: 'evt-1', sourceAttemptId: 'att-1', sourceSeq: 1, sourceMonotonicMs: 100 }],
    serviceEvents: [{ eventId: 'evt-1', incidentId: 'inc-1', incidentSeq: 1, receivedAtUtcMs: 1797409400100 }],
    browserObservations: [{ eventId: 'evt-1', participantAliasId: 'part-real-1', observedSeq: 1, browserMonotonicMs: 112 }],
    expectedParticipantAliasIds: ['part-real-1'],
  });

  const bundle = {
    schemaVersion: 1,
    scope: {
      runId: 'run-val-1',
      participantId: 'participant-real-secret-id',
      deviceId: 'drone-real-secret-id',
      expectedEvidenceIds: ['evt-1'],
    },
    manifest,
    correlatedEvidence,
    projectionInput: {
      runId: 'run-val-1',
      participantId: 'participant-real-secret-id',
      deviceId: 'drone-real-secret-id',
      windowStartUtcMs: 1000,
      windowEndUtcMs: 5000,
      records: [
        { seq: 1, observedUtcMs: 1500, topic: 'marker', connectionStatus: 'connected', displayedState: 'live', clockUncertaintyMs: null },
      ],
    },
  };

  const fixtureContentsByPath = {
    'fixtures/tr-1.json': payloadBytes,
    'fixtures/val-1.json': payloadBytes,
    'fixtures/test-1.json': payloadBytes,
  };

  return { bundle, fixtureContentsByPath };
}

test('verifyAndExportV5ResearchBundle exports only reviewerPacket with research-only, unauthenticated-provenance, and BLOCKED status', () => {
  const { bundle, fixtureContentsByPath } = makeFixtureBundle();
  const exported = verifyAndExportV5ResearchBundle({ bundle, fixtureContentsByPath });

  assert.equal(exported.ok, true);
  assert.equal(exported.researchOnly, true);
  assert.equal(exported.provenanceStatus, 'unauthenticated-local-integrity-only');
  assert.equal(exported.digestIntegrityStatus, 'local-sha256-verified-bytes-only');
  assert.equal(exported.datasetApproved, false);
  assert.equal(exported.blindEvaluationStatus, 'BLOCKED');
  assert.equal(exported.humanLabel, 'unknown');
  assert.equal(exported.evidenceBindingStatus, 'caller-asserted-not-bound-to-artifact-or-projection');
  assert.equal(exported.timingStatus, 'unknown');
  assert.equal(exported.ageSensitiveLabelsAllowed, false);
  assert.equal(exported.verifiedArtifacts, 3);
  assert.equal(Object.hasOwn(exported, 'evaluatorAliasMap'), false);
  assert.equal(Object.hasOwn(exported, 'evaluatorPrivate'), false);
  assert.equal(Object.hasOwn(exported, 'manifest'), false);

  const serialized = JSON.stringify(exported);
  assert.equal(serialized.includes('evaluatorAliasMap'), false);
  assert.equal(serialized.includes('evaluatorPrivate'), false);
  assert.equal(serialized.includes('run-val-1'), false);
  assert.equal(serialized.includes('participant-real-secret-id'), false);
  assert.equal(serialized.includes('drone-real-secret-id'), false);
  assert.equal(exported.reviewerPacket.adjudicationStatus, 'unadjudicated');
});

test('verifyAndExportV5ResearchBundle rejects scope mismatches, pilot runs, missing/cross-run manifest records, encoded canaries, and malformed projections', () => {
  // Scope mismatch
  const mismatch = makeFixtureBundle();
  mismatch.bundle.projectionInput.participantId = 'other-participant';
  assert.equal(verifyAndExportV5ResearchBundle(mismatch).error, 'scope-projection-identity-mismatch');

  // Unreferenced runId
  const unrefRun = makeFixtureBundle();
  unrefRun.bundle.scope.runId = 'run-unknown';
  unrefRun.bundle.projectionInput.runId = 'run-unknown';
  assert.equal(verifyAndExportV5ResearchBundle(unrefRun).error, 'unreferenced-or-pilot-run-scope');

  // Pilot run excluded
  const pilotRun = makeFixtureBundle();
  pilotRun.bundle.scope.runId = 'lir-v5-pilot-1';
  pilotRun.bundle.projectionInput.runId = 'lir-v5-pilot-1';
  assert.equal(verifyAndExportV5ResearchBundle(pilotRun).error, 'pilot-run-excluded-from-bundle');

  // Duplicate expectedEvidenceIds
  const dupEv = makeFixtureBundle();
  dupEv.bundle.scope.expectedEvidenceIds = ['evt-1', 'evt-1'];
  assert.equal(verifyAndExportV5ResearchBundle(dupEv).error, 'duplicate-expected-evidence-ids');

  // Missing scoped evidence binding
  const missingEv = makeFixtureBundle();
  missingEv.bundle.scope.expectedEvidenceIds = ['evt-missing'];
  assert.equal(verifyAndExportV5ResearchBundle(missingEv).error, 'missing-scoped-evidence-binding');

  // Missing fixture bytes
  const missingBytes = makeFixtureBundle();
  delete missingBytes.fixtureContentsByPath['fixtures/val-1.json'];
  assert.equal(verifyAndExportV5ResearchBundle(missingBytes).error, 'manifest-integrity-failed');

  // Encoded canary in otherwise allowed clockMethod field
  const canary = 'TOP_SECRET_FAULT_CANARY';
  const b64Canary = makeFixtureBundle();
  b64Canary.bundle.correlatedEvidence.clockMethod = `method-${Buffer.from(canary, 'utf8').toString('base64')}`;
  assert.equal(verifyAndExportV5ResearchBundle({ ...b64Canary, canaries: [canary] }).error, 'canary-leakage-detected');

  // Arbitrary invalid enum in projectionInput.records
  const badEnum = makeFixtureBundle();
  badEnum.bundle.projectionInput.records[0].topic = 'arbitrary-unlisted-topic';
  assert.equal(verifyAndExportV5ResearchBundle(badEnum).error, 'invalid-allowlisted-enum');

  // Missing observations keep evidenceCompleteness inconclusive and humanLabel unknown
  const incomplete = makeFixtureBundle();
  incomplete.bundle.correlatedEvidence = correlateSourceServiceBrowserEvidence({
    sourceEvents: [{ eventId: 'evt-1', sourceAttemptId: 'att-1', sourceSeq: 1, sourceMonotonicMs: 100 }],
    serviceEvents: [{ eventId: 'evt-1', incidentId: 'inc-1', incidentSeq: 1, receivedAtUtcMs: 1797409400100 }],
    browserObservations: [],
    expectedParticipantAliasIds: ['part-real-1'],
  });
  const incRes = verifyAndExportV5ResearchBundle(incomplete);
  assert.equal(incRes.ok, true);
  assert.equal(incRes.evidenceCompleteness, 'inconclusive-incomplete-evidence');
  assert.equal(incRes.humanLabel, 'unknown');

  const forgedComplete = makeFixtureBundle();
  forgedComplete.bundle.correlatedEvidence.timeline[0].source = null;
  assert.equal(verifyAndExportV5ResearchBundle(forgedComplete).evidenceCompleteness, 'inconclusive-incomplete-evidence');
  const noCoverage = makeFixtureBundle();
  noCoverage.bundle.correlatedEvidence.browserCoverageStatus = 'unknown';
  assert.equal(verifyAndExportV5ResearchBundle(noCoverage).evidenceCompleteness, 'inconclusive-incomplete-evidence');
  const duplicateTimeline = makeFixtureBundle();
  duplicateTimeline.bundle.correlatedEvidence.timeline.push(structuredClone(duplicateTimeline.bundle.correlatedEvidence.timeline[0]));
  assert.equal(verifyAndExportV5ResearchBundle(duplicateTimeline).error, 'duplicate-timeline-event-ids');
});

test('Draft 2020-12 schema-vs-runtime equivalence for v5-research-bundle.v1', (t) => {
  const valid = makeFixtureBundle().bundle;
  const unicodeScopeOk = structuredClone(valid);
  unicodeScopeOk.scope.participantId = '😀'.repeat(120);
  const unicodeScopeTooLong = structuredClone(valid);
  unicodeScopeTooLong.scope.participantId = '😀'.repeat(121);
  const extraTop = { ...valid, extra: true };
  const extraScope = structuredClone(valid);
  extraScope.scope.extra = true;
  const unsafeWindow = structuredClone(valid);
  unsafeWindow.projectionInput.windowEndUtcMs = Number.MAX_SAFE_INTEGER + 1;
  const emptyRecords = structuredClone(valid);
  emptyRecords.projectionInput.records = [];

  const cases = [
    { name: 'valid-bundle', value: valid, expected: true },
    { name: 'valid-unicode-120-participantId', value: unicodeScopeOk, expected: true },
    { name: 'invalid-unicode-121-participantId', value: unicodeScopeTooLong, expected: false },
    { name: 'invalid-extra-top-key', value: extraTop, expected: false },
    { name: 'invalid-extra-scope-key', value: extraScope, expected: false },
    { name: 'invalid-unsafe-windowEndUtcMs', value: unsafeWindow, expected: false },
    { name: 'invalid-empty-records', value: emptyRecords, expected: false },
  ];

  const script = `
import json, sys
from jsonschema import Draft202012Validator
schema = json.loads(open(sys.argv[1], encoding="utf-8").read())
validator = Draft202012Validator(schema)
cases = json.loads(sys.stdin.read())
print(json.dumps([validator.is_valid(c) for c in cases]))
`;
  cases.forEach((c) => assert.equal(validateV5ResearchBundleSchema(c.value).ok, c.expected, `JS mismatch for ${c.name}`));
  const pyRes = spawnSync('python', ['-X', 'utf8', '-c', script, BUNDLE_SCHEMA_PATH], {
    input: JSON.stringify(cases.map((c) => c.value)),
    encoding: 'utf8',
    windowsHide: true,
    timeout: 10000,
  });
  if (pyRes.error?.code === 'ENOENT' || /ModuleNotFoundError: No module named 'jsonschema'/.test(pyRes.stderr ?? '')) {
    t.skip('Draft 2020-12 python jsonschema unavailable');
    return;
  }
  assert.ifError(pyRes.error);
  assert.equal(pyRes.status, 0, pyRes.stderr);
  const pyResults = JSON.parse(pyRes.stdout);
  cases.forEach((c, idx) => {
    const jsRes = validateV5ResearchBundleSchema(c.value);
    assert.equal(jsRes.ok, c.expected, `JS mismatch for ${c.name}: ${jsRes.error ?? 'ok'}`);
    assert.equal(pyResults[idx], c.expected, `Draft 2020-12 mismatch for ${c.name}`);
  });
});
