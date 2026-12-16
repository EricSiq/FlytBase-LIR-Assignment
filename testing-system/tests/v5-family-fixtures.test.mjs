import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  V5_PILOT_ONLY_GROUP,
  V5_RESEARCH_FAMILY_FIXTURES,
  evaluateHealthyControlFixture,
  validateProposedV5Allocation,
  validateV5SyntheticManifestSchema,
  verifyV5SyntheticManifest,
} from '../src/v5-family-fixtures.mjs';

function makeStructuredEvidence({
  eventIds = ['ev-1', 'ev-2'],
  sourceAttemptId = 'attempt-1',
  incidentId = 'inc-1',
  expectedParticipantAliasIds = ['part-a', 'part-b'],
  browserExtras = () => ({}),
} = {}) {
  const sourceEvents = eventIds.map((eventId, idx) => ({
    eventId,
    sourceAttemptId,
    sourceSeq: 100 + idx,
    sourceMonotonicMs: 1000 + idx * 500,
  }));
  const serviceEvents = eventIds.map((eventId, idx) => ({
    eventId,
    incidentId,
    incidentSeq: 10 + idx,
    receivedAtUtcMs: 2000 + idx * 500,
  }));
  const browserObservations = [];
  for (const participantAliasId of expectedParticipantAliasIds) {
    const baseSeq = participantAliasId === 'part-a' ? 1 : 50;
    eventIds.forEach((eventId, idx) => {
      browserObservations.push({
        eventId,
        participantAliasId,
        observedSeq: baseSeq + idx,
        browserMonotonicMs: 3000 + idx * 500,
        observedSequenceScope: `browser-${participantAliasId}`,
        positionSequenceScope: `browser-${participantAliasId}`,
        reconnectObserved: idx === eventIds.length - 1,
        ...browserExtras(participantAliasId, idx, baseSeq + idx),
      });
    });
  }
  return { sourceEvents, serviceEvents, browserObservations, expectedParticipantAliasIds };
}

test('healthy-control fixtures correlate distinct sequence scopes by eventId without inferring human labels', () => {
  const staleEvidence = makeStructuredEvidence({
    browserExtras: () => ({ staleShownAsLive: false, postReconnectFreshness: 'live' }),
  });
  const staleRes = evaluateHealthyControlFixture('healthy-stale-reconnect-control-v1', staleEvidence);
  assert.equal(staleRes.verdict, 'PASS');
  assert.equal(staleRes.humanLabel, 'unknown');
  assert.equal(staleRes.requiresHumanAdjudication, true);
  assert.ok(staleRes.provenanceAndScopeAssertions.includes('caller-supplied-events'));
  assert.equal(staleRes.correlated.correlatedCount, 2);

  const posEvidence = makeStructuredEvidence({
    browserExtras: (_p, _idx, seq) => ({ olderOverwroteNewer: false, postReconnectPositionSeq: seq }),
  });
  const posRes = evaluateHealthyControlFixture('healthy-position-reconnect-control-v1', posEvidence);
  assert.equal(posRes.verdict, 'PASS');
  assert.equal(posRes.humanLabel, 'unknown');
  assert.equal(V5_RESEARCH_FAMILY_FIXTURES['healthy-stale-reconnect-control-v1'].fixtureStatus, 'research-fixture-unapproved');
});

test('healthy-control fixtures return INCONCLUSIVE for scope ambiguity, mismatched eventIds, missing participants, duplicates, out-of-order, malformed booleans, clock claims, incomplete catch-up, and contradictory positions', () => {
  // Mismatched eventId
  const mismatched = makeStructuredEvidence({ browserExtras: () => ({ staleShownAsLive: false, postReconnectFreshness: 'live' }) });
  mismatched.browserObservations[0].eventId = 'ev-other';
  assert.equal(evaluateHealthyControlFixture('healthy-stale-reconnect-control-v1', mismatched).reason, 'missing-correlated-observations');

  // Ambiguous sequence scope (mixed sourceAttemptId)
  const mixedScope = makeStructuredEvidence({ browserExtras: () => ({ staleShownAsLive: false, postReconnectFreshness: 'live' }) });
  mixedScope.sourceEvents[1].sourceAttemptId = 'attempt-2';
  assert.equal(evaluateHealthyControlFixture('healthy-stale-reconnect-control-v1', mixedScope).reason, 'ambiguous-sequence-scope');

  // Missing expected participant
  const missingPart = makeStructuredEvidence({ browserExtras: () => ({ staleShownAsLive: false, postReconnectFreshness: 'live' }) });
  missingPart.expectedParticipantAliasIds = ['part-a', 'part-b', 'part-c'];
  assert.equal(evaluateHealthyControlFixture('healthy-stale-reconnect-control-v1', missingPart).reason, 'missing-correlated-observations');

  // Duplicate observation
  const dup = makeStructuredEvidence({ browserExtras: () => ({ staleShownAsLive: false, postReconnectFreshness: 'live' }) });
  dup.browserObservations.push({ ...dup.browserObservations[0] });
  assert.equal(evaluateHealthyControlFixture('healthy-stale-reconnect-control-v1', dup).reason, 'duplicate-observations');

  // Out-of-order observation
  const ooo = makeStructuredEvidence({ browserExtras: () => ({ staleShownAsLive: false, postReconnectFreshness: 'live' }) });
  ooo.browserObservations[1].observedSeq = 0;
  assert.equal(evaluateHealthyControlFixture('healthy-stale-reconnect-control-v1', ooo).reason, 'out-of-order-observations');

  // Malformed boolean
  const badBool = makeStructuredEvidence({ browserExtras: () => ({ staleShownAsLive: 'false', postReconnectFreshness: 'live' }) });
  assert.equal(evaluateHealthyControlFixture('healthy-stale-reconnect-control-v1', badBool).reason, 'malformed-boolean-observation');

  // Unsupported clock claim
  const clockClaim = {
    ...makeStructuredEvidence({ browserExtras: () => ({ staleShownAsLive: false, postReconnectFreshness: 'live' }) }),
    claimsAgeSensitiveFreshness: true,
    clockProtocolResult: { status: 'reported-bounded' },
  };
  assert.equal(evaluateHealthyControlFixture('healthy-stale-reconnect-control-v1', clockClaim).reason, 'unreviewed-or-unknown-clock-bound');

  // Incomplete catch-up
  const incompleteCatchup = makeStructuredEvidence({ browserExtras: () => ({ staleShownAsLive: false, postReconnectFreshness: 'delayed' }) });
  assert.equal(evaluateHealthyControlFixture('healthy-stale-reconnect-control-v1', incompleteCatchup).reason, 'post-reconnect-catchup-incomplete');

  // Contradictory position evidence
  const badPos = makeStructuredEvidence({
    browserExtras: (_p, _idx, seq) => ({ olderOverwroteNewer: false, postReconnectPositionSeq: seq - 1 }),
  });
  assert.equal(evaluateHealthyControlFixture('healthy-position-reconnect-control-v1', badPos).reason, 'contradictory-position-evidence');

  // Explicit defect behavior produces FAIL
  const defectStale = makeStructuredEvidence({ browserExtras: () => ({ staleShownAsLive: true, postReconnectFreshness: 'live' }) });
  assert.equal(evaluateHealthyControlFixture('healthy-stale-reconnect-control-v1', defectStale).verdict, 'FAIL');
});

test('proposed v5 allocation and synthetic manifest verification enforce split exclusivity, pilot exclusion, and SHA-256 digests without approving dataset', () => {
  const payloadBytes = Buffer.from('{"fixture":"healthy-stale-reconnect-control-v1"}\n', 'utf8');
  const payloadHash = createHash('sha256').update(payloadBytes).digest('hex');

  const manifest = {
    campaignApproved: false,
    campaignFrozen: false,
    splits: {
      train: [
        { scenarioFamily: 'marker-reconnect-healthy-v1', seed: 50001 },
        { scenarioFamily: 'marker-reconnect-suppression-v1', seed: 50002 },
      ],
      validation: [
        { scenarioFamily: 'healthy-stale-reconnect-control-v1', seed: 51001 },
        { scenarioFamily: 'stale-reconnect-v1', seed: 51002 },
      ],
      'held-out-test': [
        { scenarioFamily: 'healthy-position-reconnect-control-v1', seed: 52001 },
        { scenarioFamily: 'older-position-reconnect-v1', seed: 52002 },
      ],
    },
    lineageRecords: [
      { runId: 'lir-v5-pilot-1', group: V5_PILOT_ONLY_GROUP, split: V5_PILOT_ONLY_GROUP },
      { runId: 'run-tr-1', split: 'train', scenarioFamily: 'marker-reconnect-healthy-v1', seed: 50001, codeHash: 'a'.repeat(64), artifactPaths: ['fixtures/tr-1.json'] },
      { runId: 'run-tr-2', split: 'train', scenarioFamily: 'marker-reconnect-suppression-v1', seed: 50002, codeHash: 'a'.repeat(64), artifactPaths: ['fixtures/tr-2.json'] },
      { runId: 'run-val-1', split: 'validation', scenarioFamily: 'healthy-stale-reconnect-control-v1', seed: 51001, codeHash: 'a'.repeat(64), artifactPaths: ['fixtures/val-1.json'] },
      { runId: 'run-val-2', split: 'validation', scenarioFamily: 'stale-reconnect-v1', seed: 51002, codeHash: 'a'.repeat(64), artifactPaths: ['fixtures/val-2.json'] },
      { runId: 'run-test-1', split: 'held-out-test', scenarioFamily: 'healthy-position-reconnect-control-v1', seed: 52001, codeHash: 'a'.repeat(64), artifactPaths: ['fixtures/test-1.json'] },
      { runId: 'run-test-2', split: 'held-out-test', scenarioFamily: 'older-position-reconnect-v1', seed: 52002, codeHash: 'a'.repeat(64), artifactPaths: ['fixtures/test-2.json'] },
    ],
    artifacts: [
      { runId: 'run-tr-1', path: 'fixtures/tr-1.json', sha256: payloadHash },
      { runId: 'run-tr-2', path: 'fixtures/tr-2.json', sha256: payloadHash },
      { runId: 'run-val-1', path: 'fixtures/val-1.json', sha256: payloadHash },
      { runId: 'run-val-2', path: 'fixtures/val-2.json', sha256: payloadHash },
      { runId: 'run-test-1', path: 'fixtures/test-1.json', sha256: payloadHash },
      { runId: 'run-test-2', path: 'fixtures/test-2.json', sha256: payloadHash },
    ],
  };
  const allFixtureBytes = {
    'fixtures/tr-1.json': payloadBytes,
    'fixtures/tr-2.json': payloadBytes,
    'fixtures/val-1.json': payloadBytes,
    'fixtures/val-2.json': payloadBytes,
    'fixtures/test-1.json': payloadBytes,
    'fixtures/test-2.json': payloadBytes,
  };

  const verified = verifyV5SyntheticManifest({
    manifest,
    fixtureContentsByPath: allFixtureBytes,
  });
  assert.equal(verified.ok, true);
  assert.equal(verified.datasetApproved, false);
  assert.equal(verified.provenanceStatus, 'unauthenticated-local-integrity-only');
  assert.equal(verified.campaignApproved, false);
  assert.equal(verified.verifiedArtifacts, 6);

  const doubleLineage = validateProposedV5Allocation({ splits: manifest.splits, lineageRecords: [...manifest.lineageRecords, { ...manifest.lineageRecords[1], runId: 'another-run' }] });
  assert.equal(doubleLineage.ok, false);
  assert.ok(doubleLineage.errors.some((e) => e.startsWith('duplicate-lineage-for-planned:')));
  const duplicatePaths = verifyV5SyntheticManifest({ manifest: { ...manifest, lineageRecords: manifest.lineageRecords.map((r) => r.runId === 'run-tr-1' ? { ...r, artifactPaths: [...r.artifactPaths, ...r.artifactPaths] } : r) }, fixtureContentsByPath: allFixtureBytes });
  assert.ok(duplicatePaths.errors.includes('duplicate-lineage-artifact:run-tr-1'));
  const extraBytes = verifyV5SyntheticManifest({ manifest, fixtureContentsByPath: { ...allFixtureBytes, 'extra.json': payloadBytes } });
  assert.ok(extraBytes.errors.includes('unreferenced-artifact-bytes:extra.json'));

  const tampered = verifyV5SyntheticManifest({
    manifest,
    fixtureContentsByPath: { ...allFixtureBytes, 'fixtures/val-1.json': Buffer.from('tampered', 'utf8') },
  });
  assert.equal(tampered.ok, false);
  assert.equal(tampered.verifiedArtifacts, 5);
  assert.ok(tampered.errors.includes('artifact-digest-mismatch:fixtures/val-1.json'));

  const missingBytes = verifyV5SyntheticManifest({ manifest, fixtureContentsByPath: {} });
  assert.equal(missingBytes.ok, false);
  assert.equal(missingBytes.verifiedArtifacts, 0);
  assert.ok(missingBytes.errors.includes('missing-artifact-bytes:fixtures/val-1.json'));

  const unreferenced = verifyV5SyntheticManifest({
    manifest: {
      ...manifest,
      artifacts: [...manifest.artifacts, { runId: 'run-val-1', path: 'fixtures/extra.json', sha256: payloadHash }],
    },
    fixtureContentsByPath: { ...allFixtureBytes, 'fixtures/extra.json': payloadBytes },
  });
  assert.equal(unreferenced.ok, false);
  assert.ok(unreferenced.errors.includes('unreferenced-artifact:fixtures/extra.json'));

  const crossRun = verifyV5SyntheticManifest({
    manifest: {
      ...manifest,
      artifacts: [...manifest.artifacts, { runId: 'run-val-2', path: 'fixtures/val-1.json', sha256: payloadHash }],
    },
    fixtureContentsByPath: allFixtureBytes,
  });
  assert.equal(crossRun.ok, false);
  assert.ok(crossRun.errors.includes('cross-run-artifact-sharing:fixtures/val-1.json'));

  const missingLineage = validateProposedV5Allocation({
    splits: manifest.splits,
    lineageRecords: manifest.lineageRecords.slice(0, 2),
  });
  assert.equal(missingLineage.ok, false);
  assert.ok(missingLineage.errors.some((e) => e.startsWith('missing-lineage-for-planned:')));

  const wrongSplit = validateProposedV5Allocation({
    splits: {
      train: [{ scenarioFamily: 'healthy-stale-reconnect-control-v1', seed: 50001 }],
    },
  });
  assert.equal(wrongSplit.ok, false);
  assert.ok(wrongSplit.errors.some((e) => e.startsWith('family-wrong-proposed-split:')));
  const badPair = validateProposedV5Allocation({ splits: manifest.splits, lineageRecords: [{ runId: 'lir-v5-pilot-2', split: 'train', scenarioFamily: 'marker-reconnect-healthy-v1', seed: 50002, codeHash: 'a'.repeat(64) }] });
  assert.ok(badPair.errors.some((e) => e.startsWith('pilot-lineage-in-split:')));
  assert.ok(badPair.errors.some((e) => e.startsWith('lineage-seed-split-mismatch:')));
  const duplicate = verifyV5SyntheticManifest({ manifest: { ...manifest, artifacts: [...manifest.artifacts, manifest.artifacts[0]] }, fixtureContentsByPath: allFixtureBytes });
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.verifiedArtifacts, 6);
});

test('regressions reject unverified clocks, mismatched scoped sequences, and missing allocation; accept sequence-ordered latest', () => {
  const tied = makeStructuredEvidence({ browserExtras: () => ({ staleShownAsLive: false, postReconnectFreshness: 'live' }) });
  tied.sourceEvents[0].sourceSeq = tied.sourceEvents[1].sourceSeq;
  assert.equal(evaluateHealthyControlFixture('healthy-stale-reconnect-control-v1', tied).reason, 'ambiguous-latest-source-sequence');
  const badAllocation = validateProposedV5Allocation({ splits: null, campaignApproved: true, campaignFrozen: true });
  assert.equal(badAllocation.provenanceStatus, 'unauthenticated-local-metadata');
  assert.equal(badAllocation.campaignApproved, false);
  assert.equal(badAllocation.campaignFrozen, false);
  const stale = makeStructuredEvidence({ browserExtras: () => ({ staleShownAsLive: false, postReconnectFreshness: 'live' }) });
  assert.equal(evaluateHealthyControlFixture('healthy-stale-reconnect-control-v1', { ...stale, claimsAgeSensitiveFreshness: true, clockProtocolResult: { status: 'reviewed-bounded' } }).verdict, 'INCONCLUSIVE');
  const pos = makeStructuredEvidence({ browserExtras: (_p, _i, seq) => ({ olderOverwroteNewer: false, postReconnectPositionSeq: seq, positionSequenceScope: 'different' }) });
  assert.equal(evaluateHealthyControlFixture('healthy-position-reconnect-control-v1', pos).reason, 'contradictory-position-evidence');
  assert.equal(validateProposedV5Allocation().ok, false);

  // Interleaved browserObservations array order still identifies latest by observedSeq/sourceSeq
  const interleaved = makeStructuredEvidence({ browserExtras: () => ({ staleShownAsLive: false, postReconnectFreshness: 'live' }) });
  interleaved.browserObservations = [
    interleaved.browserObservations[0],
    interleaved.browserObservations[2],
    interleaved.browserObservations[1],
    interleaved.browserObservations[3],
  ];
  assert.equal(evaluateHealthyControlFixture('healthy-stale-reconnect-control-v1', interleaved).verdict, 'PASS');
});

test('manifest contract rejects traversal, path aliases, malformed digests, duplicate run IDs, and partial manifests', () => {
  const payloadBytes = Buffer.from('{"fixture":"v5-edge"}\n', 'utf8');
  const payloadHash = createHash('sha256').update(payloadBytes).digest('hex');
  const baseManifest = {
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
  const bytesMap = {
    'fixtures/tr-1.json': payloadBytes,
    'fixtures/val-1.json': payloadBytes,
    'fixtures/test-1.json': payloadBytes,
  };

  // Traversal, dot-segment, absolute, and backslash paths are rejected
  for (const badPath of ['../secret.json', './fixtures/tr-1.json', '/fixtures/tr-1.json', 'fixtures\\tr-1.json']) {
    const res = verifyV5SyntheticManifest({
      manifest: { ...baseManifest, artifacts: [...baseManifest.artifacts, { runId: 'run-tr-1', path: badPath, sha256: payloadHash }] },
      fixtureContentsByPath: bytesMap,
    });
    assert.equal(res.ok, false);
    assert.ok(res.errors.includes(`invalid-artifact-digest-record:${badPath}`));
  }

  // Case-insensitive path alias collision is rejected
  const aliasRes = verifyV5SyntheticManifest({
    manifest: { ...baseManifest, artifacts: [...baseManifest.artifacts, { runId: 'run-val-1', path: 'fixtures/TR-1.json', sha256: payloadHash }] },
    fixtureContentsByPath: bytesMap,
  });
  assert.equal(aliasRes.ok, false);
  assert.ok(aliasRes.errors.includes('path-alias-collision:fixtures/TR-1.json'));

  for (const badPath of ['fixtures/file.', 'fixtures/NUL.txt', 'fixtures/COM1/log.json']) {
    const result = verifyV5SyntheticManifest({ manifest: { ...baseManifest, artifacts: [{ ...baseManifest.artifacts[0], path: badPath }] }, fixtureContentsByPath: {} });
    assert.ok(result.errors.includes(`invalid-artifact-digest-record:${badPath}`));
  }
  const withPlannedRun = { ...baseManifest.splits, train: baseManifest.splits.train.map((entry, i) => i === 0 ? { ...entry, runId: 'expected-run' } : entry) };
  const runMismatch = validateProposedV5Allocation({ splits: withPlannedRun, lineageRecords: baseManifest.lineageRecords });
  assert.ok(runMismatch.errors.some((error) => error.startsWith('lineage-planned-run-mismatch:')));

  // Malformed digests and duplicate run IDs are rejected
  const badDigest = verifyV5SyntheticManifest({
    manifest: { ...baseManifest, artifacts: [{ runId: 'run-tr-1', path: 'fixtures/tr-1.json', sha256: 'not-hex' }, ...baseManifest.artifacts.slice(1)] },
    fixtureContentsByPath: bytesMap,
  });
  assert.equal(badDigest.ok, false);
  assert.ok(badDigest.errors.includes('invalid-artifact-digest-record:fixtures/tr-1.json'));

  const dupRun = verifyV5SyntheticManifest({
    manifest: { ...baseManifest, lineageRecords: [...baseManifest.lineageRecords, { ...baseManifest.lineageRecords[0] }] },
    fixtureContentsByPath: bytesMap,
  });
  assert.equal(dupRun.ok, false);
  assert.ok(dupRun.errors.includes('duplicate-lineage-run:run-tr-1'));

  // Partial / array manifests are rejected
  assert.equal(verifyV5SyntheticManifest({ manifest: [], fixtureContentsByPath: bytesMap }).ok, false);
  const missingArtifacts = verifyV5SyntheticManifest({ manifest: { ...baseManifest, artifacts: [] }, fixtureContentsByPath: bytesMap });
  assert.equal(missingArtifacts.ok, false);
  assert.ok(missingArtifacts.errors.includes('missing-manifest-artifacts'));
  const missingPaths = verifyV5SyntheticManifest({
    manifest: { ...baseManifest, lineageRecords: [{ ...baseManifest.lineageRecords[0], artifactPaths: [] }, ...baseManifest.lineageRecords.slice(1)] },
    fixtureContentsByPath: bytesMap,
  });
  assert.equal(missingPaths.ok, false);
  assert.ok(missingPaths.errors.includes('lineage-missing-artifact-paths:run-tr-1'));
});

test('evidence correlation enforces tied browser sequences, reconnect flag, and distinct service scopes', () => {
  // Tied observedSeq on latest browser observation yields INCONCLUSIVE
  const tiedBrowser = makeStructuredEvidence({ browserExtras: () => ({ staleShownAsLive: false, postReconnectFreshness: 'live' }) });
  tiedBrowser.browserObservations[0].observedSeq = tiedBrowser.browserObservations[1].observedSeq;
  assert.equal(evaluateHealthyControlFixture('healthy-stale-reconnect-control-v1', tiedBrowser).reason, 'reconnect-not-observed');

  // Latest correlated observation without reconnectObserved: true yields INCONCLUSIVE
  const noReconnect = makeStructuredEvidence({ browserExtras: () => ({ staleShownAsLive: false, postReconnectFreshness: 'live' }) });
  noReconnect.browserObservations[1].reconnectObserved = false;
  assert.equal(evaluateHealthyControlFixture('healthy-stale-reconnect-control-v1', noReconnect).reason, 'reconnect-not-observed');

  // Mixed incidentId in serviceEvents yields ambiguous-sequence-scope
  const mixedServiceScope = makeStructuredEvidence({ browserExtras: () => ({ staleShownAsLive: false, postReconnectFreshness: 'live' }) });
  mixedServiceScope.serviceEvents[1].incidentId = 'inc-2';
  assert.equal(evaluateHealthyControlFixture('healthy-stale-reconnect-control-v1', mixedServiceScope).reason, 'ambiguous-sequence-scope');

  // Identical observedSeq numbers across two distinct participantAliasId scopes succeed
  const samePerParticipantSeq = makeStructuredEvidence({ browserExtras: () => ({ staleShownAsLive: false, postReconnectFreshness: 'live' }) });
  samePerParticipantSeq.browserObservations.forEach((obs, idx) => {
    obs.observedSeq = (idx % 2) + 1;
  });
  assert.equal(evaluateHealthyControlFixture('healthy-stale-reconnect-control-v1', samePerParticipantSeq).verdict, 'PASS');
});

test('v5 synthetic manifest schema validator enforces closed v1 shape and rejects cross-platform aliases', () => {
  const payloadBytes = Buffer.from('{"fixture":"v5-schema"}\n', 'utf8');
  const payloadHash = createHash('sha256').update(payloadBytes).digest('hex');
  const versionedManifest = {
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
  assert.equal(validateV5SyntheticManifestSchema(versionedManifest).ok, true);
  assert.equal(validateV5SyntheticManifestSchema({ ...versionedManifest, schemaVersion: 2 }).ok, false);
  assert.equal(validateV5SyntheticManifestSchema({ ...versionedManifest, extra: true }).ok, false);
  assert.equal(validateV5SyntheticManifestSchema({ ...versionedManifest, artifacts: [{ ...versionedManifest.artifacts[0], sha256: 'bad' }] }).ok, false);
  assert.equal(validateV5SyntheticManifestSchema({ ...versionedManifest, lineageRecords: [{ ...versionedManifest.lineageRecords[0], seed: 'bad' }] }).ok, false);
  assert.equal(validateV5SyntheticManifestSchema({ ...versionedManifest, splits: { ...versionedManifest.splits, train: [{ ...versionedManifest.splits.train[0], group: 4 }] } }).ok, false);
  assert.equal(verifyV5SyntheticManifest({ manifest: { ...versionedManifest, extra: true } }).ok, false);

  const bytesMap = {
    'fixtures/tr-1.json': payloadBytes,
    'fixtures/val-1.json': payloadBytes,
    'fixtures/test-1.json': payloadBytes,
  };
  for (const aliasPath of ['fixtures/CON.json', 'fixtures/tr-1.json.']) {
    const aliasCheck = verifyV5SyntheticManifest({
      manifest: { ...versionedManifest, artifacts: [...versionedManifest.artifacts, { runId: 'run-tr-1', path: aliasPath, sha256: payloadHash }] },
      fixtureContentsByPath: bytesMap,
    });
    assert.equal(aliasCheck.ok, false);
    assert.ok(aliasCheck.errors.includes(`invalid-artifact-digest-record:${aliasPath}`));
  }
});
