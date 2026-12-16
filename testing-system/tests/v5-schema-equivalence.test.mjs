import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  evaluateHealthyControlFixture,
  validateV5SyntheticManifestSchema,
  verifyV5SyntheticManifest,
} from '../src/v5-family-fixtures.mjs';
import {
  correlateSourceServiceBrowserEvidence,
  validateV5CorrelatedEvidence,
} from '../src/v5-evidence-correlation.mjs';
import { buildAdjudicationPacket } from '../src/v5-adjudication-packet.mjs';
import { projectForReview } from '../src/review-projection.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const MANIFEST_SCHEMA_PATH = join(HERE, '../contracts/v5-synthetic-manifest.v1.schema.json');
const CORRELATED_SCHEMA_PATH = join(HERE, '../contracts/v5-correlated-evidence.v1.schema.json');

function runDraft202012Batch(schemaPath, cases) {
  const script = `
import json, sys
from jsonschema import Draft202012Validator
schema = json.loads(open(sys.argv[1], encoding="utf-8").read())
validator = Draft202012Validator(schema)
cases = json.loads(sys.stdin.read())
print(json.dumps([validator.is_valid(c) for c in cases]))
`;
  const res = spawnSync('python', ['-X', 'utf8', '-c', script, schemaPath], {
    input: JSON.stringify(cases),
    encoding: 'utf8',
    windowsHide: true,
    timeout: 10000,
  });
  if (res.error?.code === 'ENOENT' || (res.status !== 0 && /ModuleNotFoundError: No module named ['"]jsonschema['"]/.test(res.stderr ?? ''))) {
    return { available: false, reason: 'python-jsonschema-unavailable' };
  }
  if (res.error || res.status !== 0) throw new Error('draft-2020-12-runner-failed');
  return { available: true, results: JSON.parse(res.stdout) };
}

test('Draft 2020-12 schema-vs-runtime equivalence for v5-synthetic-manifest.v1 and distinction from semantic/integrity checks', (t) => {
  const hashLower = 'a'.repeat(64);
  const hashUpper = 'A'.repeat(64);
  const base = () => ({
    schemaVersion: 1,
    campaignApproved: false,
    campaignFrozen: false,
    splits: {
      train: [{ scenarioFamily: 'marker-reconnect-healthy-v1', seed: 50001 }],
      validation: [{ scenarioFamily: 'healthy-stale-reconnect-control-v1', seed: 51001 }],
      'held-out-test': [{ scenarioFamily: 'healthy-position-reconnect-control-v1', seed: 52001 }],
    },
    lineageRecords: [
      { runId: 'run-tr-1', split: 'train', scenarioFamily: 'marker-reconnect-healthy-v1', seed: 50001, codeHash: hashLower, artifactPaths: ['fixtures/tr-1.json'] },
    ],
    artifacts: [
      { runId: 'run-tr-1', path: 'fixtures/tr-1.json', sha256: hashLower },
    ],
  });

  const withOpt = base();
  withOpt.splits.train[0].runId = 'run-tr-1';
  withOpt.splits.train[0].group = 'train-group';
  withOpt.lineageRecords.push({ runId: 'lir-v5-pilot-1', group: 'pilot-only-not-train-validation-or-test', split: 'pilot-only-not-train-validation-or-test' });
  withOpt.artifacts[0].sha256 = hashUpper;

  const unicodeOk = base();
  unicodeOk.splits.train[0].scenarioFamily = '😀'.repeat(80);
  unicodeOk.lineageRecords[0].runId = '😀'.repeat(120);
  unicodeOk.lineageRecords[0].artifactPaths = ['a'.repeat(240)];

  const unicodeFamilyTooLong = base();
  unicodeFamilyTooLong.splits.train[0].scenarioFamily = '😀'.repeat(81);

  const unicodeRunTooLong = base();
  unicodeRunTooLong.lineageRecords[0].runId = '😀'.repeat(121);

  const safeMaxSeed = base();
  safeMaxSeed.splits.train[0].seed = Number.MAX_SAFE_INTEGER;

  const unsafeSeed = base();
  unsafeSeed.splits.train[0].seed = Number.MAX_SAFE_INTEGER + 1;

  const floatSeed = base();
  floatSeed.splits.train[0].seed = 1.5;

  const extraTop = { ...base(), unexpected: true };
  const extraSplit = base();
  extraSplit.splits.extraSplit = [{ scenarioFamily: 'x', seed: 1 }];
  const extraEntry = base();
  extraEntry.splits.train[0].extraField = 1;
  const extraLineage = base();
  extraLineage.lineageRecords[0].extraField = 1;
  const extraArtifact = base();
  extraArtifact.artifacts[0].extraField = 1;
  const missingVersion = base();
  delete missingVersion.schemaVersion;
  const badDigestChar = base();
  badDigestChar.artifacts[0].sha256 = 'g'.repeat(64);
  const shortDigest = base();
  shortDigest.lineageRecords[0].codeHash = 'a'.repeat(63);
  const badArtifactPath = base();
  badArtifactPath.artifacts[0].path = 'fixtures/bad path.json';

  const cases = [
    { name: 'valid-minimal', value: base(), expected: true },
    { name: 'valid-optional-and-uppercase-hex', value: withOpt, expected: true },
    { name: 'valid-unicode-80-120-240-boundaries', value: unicodeOk, expected: true },
    { name: 'valid-max-safe-integer-seed', value: safeMaxSeed, expected: true },
    { name: 'invalid-unicode-81-scenarioFamily', value: unicodeFamilyTooLong, expected: false },
    { name: 'invalid-unicode-121-runId', value: unicodeRunTooLong, expected: false },
    { name: 'invalid-unsafe-integer-seed', value: unsafeSeed, expected: false },
    { name: 'invalid-float-seed', value: floatSeed, expected: false },
    { name: 'invalid-extra-top-key', value: extraTop, expected: false },
    { name: 'invalid-extra-split-key', value: extraSplit, expected: false },
    { name: 'invalid-extra-split-entry-key', value: extraEntry, expected: false },
    { name: 'invalid-extra-lineage-key', value: extraLineage, expected: false },
    { name: 'invalid-extra-artifact-key', value: extraArtifact, expected: false },
    { name: 'invalid-missing-schemaVersion', value: missingVersion, expected: false },
    { name: 'invalid-non-hex-digest', value: badDigestChar, expected: false },
    { name: 'invalid-short-codeHash', value: shortDigest, expected: false },
    { name: 'invalid-artifact-path-chars', value: badArtifactPath, expected: false },
  ];

  cases.forEach((c) => assert.equal(validateV5SyntheticManifestSchema(c.value).ok, c.expected, `JS validator mismatch for ${c.name}`));
  const py = runDraft202012Batch(MANIFEST_SCHEMA_PATH, cases.map((c) => c.value));
  if (!py.available) {
    t.skip(`Draft 2020-12 python jsonschema unavailable: ${py.reason}`);
    return;
  }
  cases.forEach((c, idx) => {
    const jsRes = validateV5SyntheticManifestSchema(c.value);
    assert.equal(jsRes.ok, c.expected, `JS validator mismatch for ${c.name}: ${jsRes.error ?? 'ok'}`);
    assert.equal(py.results[idx], c.expected, `Draft 2020-12 validator mismatch for ${c.name}`);
  });

  // Schema-valid manifest still fails semantic/integrity/provenance verification when path is a reserved alias or bytes are missing
  const schemaValidReservedAlias = base();
  schemaValidReservedAlias.lineageRecords[0].artifactPaths = ['fixtures/CON.json'];
  schemaValidReservedAlias.artifacts[0].path = 'fixtures/CON.json';
  assert.equal(validateV5SyntheticManifestSchema(schemaValidReservedAlias).ok, true);
  const integrityRes = verifyV5SyntheticManifest({
    manifest: schemaValidReservedAlias,
    fixtureContentsByPath: { 'fixtures/CON.json': Buffer.from('x', 'utf8') },
  });
  assert.equal(integrityRes.ok, false);
  assert.equal(integrityRes.datasetApproved, false);
  assert.equal(integrityRes.provenanceStatus, 'unauthenticated-local-integrity-only');
});

test('Draft 2020-12 schema-vs-runtime equivalence for v5-correlated-evidence.v1 and reviewer-packet/fixture boundaries', (t) => {
  const validBase = correlateSourceServiceBrowserEvidence({
    sourceEvents: [{ eventId: 'evt-1', sourceAttemptId: 'att-1', sourceSeq: 1, sourceMonotonicMs: 100 }],
    serviceEvents: [{ eventId: 'evt-1', incidentId: 'inc-1', incidentSeq: 1, receivedAtUtcMs: 1797409400100 }],
    browserObservations: [{ eventId: 'evt-1', participantAliasId: 'part-a', observedSeq: 1, browserMonotonicMs: 112 }],
    expectedParticipantAliasIds: ['part-a'],
  });
  const withAnomalies = correlateSourceServiceBrowserEvidence({
    sourceEvents: [
      { eventId: 'evt-1', sourceAttemptId: 'att-1', sourceSeq: 1, sourceMonotonicMs: 100 },
      { eventId: 'evt-1', sourceAttemptId: 'att-1', sourceSeq: 1, sourceMonotonicMs: 101 },
      { eventId: 'evt-bad', sourceAttemptId: 'att-1' },
    ],
    serviceEvents: [
      { eventId: 'evt-1', incidentId: 'inc-1', incidentSeq: 2, receivedAtUtcMs: 1797409400100 },
      { eventId: 'evt-2', incidentId: 'inc-1', incidentSeq: 1, receivedAtUtcMs: 1797409400200 },
    ],
    browserObservations: [{ eventId: 'evt-1', participantAliasId: 'part-a', observedSeq: 1, browserMonotonicMs: 112 }],
    clockMeasurement: { method: 'loopback-echo', boundMs: 5 },
  });

  const unicodeClockOk = { ...validBase, clockMethod: '😀'.repeat(120) };
  const unicodeClockTooLong = { ...validBase, clockMethod: '😀'.repeat(121) };
  const extraTop = { ...validBase, unexpected: 1 };
  const extraTimelineNested = structuredClone(validBase);
  extraTimelineNested.timeline[0].source.extra = 1;
  const extraIncompleteNested = structuredClone(withAnomalies);
  extraIncompleteNested.incompleteObservations[0].extra = 'x';
  const missingReq = structuredClone(validBase);
  delete missingReq.provenanceStatus;
  const tamperedClockAuth = { ...validBase, ageSensitiveLabelsAllowed: true };
  const tamperedProvenance = { ...validBase, provenanceStatus: 'verified' };
  const unsafeSeq = structuredClone(validBase);
  unsafeSeq.timeline[0].source.sourceSeq = Number.MAX_SAFE_INTEGER + 1;

  const cases = [
    { name: 'valid-base', value: validBase, expected: true },
    { name: 'valid-with-anomalies-and-optional-reason', value: withAnomalies, expected: true },
    { name: 'valid-unicode-120-clockMethod', value: unicodeClockOk, expected: true },
    { name: 'invalid-unicode-121-clockMethod', value: unicodeClockTooLong, expected: false },
    { name: 'invalid-extra-top-key', value: extraTop, expected: false },
    { name: 'invalid-extra-nested-timeline-source-key', value: extraTimelineNested, expected: false },
    { name: 'invalid-extra-nested-incomplete-key', value: extraIncompleteNested, expected: false },
    { name: 'invalid-missing-provenanceStatus', value: missingReq, expected: false },
    { name: 'invalid-tampered-ageSensitiveLabelsAllowed', value: tamperedClockAuth, expected: false },
    { name: 'invalid-tampered-provenanceStatus', value: tamperedProvenance, expected: false },
    { name: 'invalid-unsafe-sourceSeq', value: unsafeSeq, expected: false },
  ];

  cases.forEach((c) => assert.equal(validateV5CorrelatedEvidence(c.value).ok, c.expected, `JS validator mismatch for ${c.name}`));
  const py = runDraft202012Batch(CORRELATED_SCHEMA_PATH, cases.map((c) => c.value));
  if (!py.available) {
    t.skip(`Draft 2020-12 python jsonschema unavailable: ${py.reason}`);
    return;
  }
  cases.forEach((c, idx) => {
    const jsRes = validateV5CorrelatedEvidence(c.value);
    assert.equal(jsRes.ok, c.expected, `JS validator mismatch for ${c.name}: ${jsRes.error ?? 'ok'}`);
    assert.equal(py.results[idx], c.expected, `Draft 2020-12 validator mismatch for ${c.name}`);
  });

  // Audit how correlatedEvidence reaches reviewer packets: nested forbidden metadata & tampered assertions are blocked
  const projectionResult = projectForReview({
    runId: 'run-v5-eq',
    participantId: 'participant-equivalence-fixture',
    deviceId: 'drone-1',
    windowStartUtcMs: 1000,
    windowEndUtcMs: 5000,
    records: [{ seq: 1, observedUtcMs: 1500, topic: 'marker', connectionStatus: 'connected', displayedState: 'live', clockUncertaintyMs: null }],
  });
  assert.equal(projectionResult.ok, true);
  const nestedForbidden = structuredClone(validBase);
  nestedForbidden.timeline[0].source = { sourceAttemptId: 'att-1', sourceSeq: 1, sourceMonotonicMs: 100, faultKind: 'secret' };
  assert.equal(buildAdjudicationPacket({ projectionResult, correlatedEvidence: nestedForbidden }).ok, false);
  assert.equal(buildAdjudicationPacket({ projectionResult, correlatedEvidence: tamperedClockAuth }).ok, false);
  assert.equal(buildAdjudicationPacket({ projectionResult, correlatedEvidence: tamperedProvenance }).ok, false);
  const poisonedProjection = structuredClone(projectionResult);
  poisonedProjection.projection.records[0].topic = 'private-fault-name';
  assert.equal(buildAdjudicationPacket({ projectionResult: poisonedProjection, correlatedEvidence: validBase }).ok, false);
  const privateClockMethod = { ...validBase, clockMethod: 'private-fault-name' };
  const safePacket = buildAdjudicationPacket({ projectionResult, correlatedEvidence: privateClockMethod });
  assert.equal(safePacket.ok, true);
  assert.equal(safePacket.reviewerPacket.correlatedSummary.clockMethod, 'caller-reported');
  assert.equal(JSON.stringify(safePacket.reviewerPacket).includes('private-fault-name'), false);
  assert.equal(buildAdjudicationPacket({ projectionResult, correlatedEvidence: validBase, rubricVersion: { secret: 'x' } }).ok, false);

  // Fixture decision keeps missing evidence & unreviewed age-sensitive claims INCONCLUSIVE
  assert.equal(evaluateHealthyControlFixture('healthy-stale-reconnect-control-v1', {
    sourceEvents: [{ eventId: 'evt-1', sourceAttemptId: 'att-1', sourceSeq: 1, sourceMonotonicMs: 100 }],
    serviceEvents: [{ eventId: 'evt-1', incidentId: 'inc-1', incidentSeq: 1, receivedAtUtcMs: 1797409400100 }],
    browserObservations: [{ eventId: 'evt-1', participantAliasId: 'part-a', observedSeq: 1, browserMonotonicMs: 112, reconnectObserved: true, staleShownAsLive: false, postReconnectFreshness: 'live' }],
    expectedParticipantAliasIds: ['part-a'],
    claimsAgeSensitiveFreshness: true,
    clockMeasurement: { method: 'loopback-echo', boundMs: 5 },
  }).verdict, 'INCONCLUSIVE');
});
