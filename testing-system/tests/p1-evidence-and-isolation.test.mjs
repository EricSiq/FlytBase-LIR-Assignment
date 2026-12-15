import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createRunArtifactStore,
  redactValue,
  retrieveAuthorizedArtifact,
  verifyRunManifestIntegrity,
} from '../src/artifact-store.mjs';
import { verifyDeployedBoundaryIsolation } from '../src/blind-boundary.mjs';
import { evaluateSliceOracleCase } from '../src/oracle-slice.mjs';
import {
  downgradeFindingV2ToV1,
  upgradeFindingV1ToV2,
  validateFindingV2,
} from '../src/validate.mjs';
import { ORACLE_P1_CASES } from '../fixtures/oracle-p1-cases.mjs';

test('finding.v2.schema.json and runtime upgrade/downgrade preserve v1 compatibility', () => {
  const schema = JSON.parse(readFileSync(new URL('../contracts/finding.v2.schema.json', import.meta.url)));
  assert.equal(schema.$id, 'urn:incident-testing:finding:v2');
  assert.equal(schema.additionalProperties, false);

  const v1 = {
    schemaVersion: 1,
    findingId: 'f-p1-1',
    requirementId: 'FR-2.1',
    requirementVersion: '1',
    scenarioId: 'scen-1',
    runId: 'run-p1-1',
    verdict: 'FAIL',
    evidenceRefs: ['ev-1'],
    ruleId: 'rule-1',
    policyVersion: 'provisional-v1',
    observedAt: '2026-12-16T00:00:00.000Z',
    uncertainty: [],
    reproduction: 'repro',
    modelTrace: {
      provider: 'python-ml',
      model: 'logreg-v1',
      promptTemplateVersion: 'none',
      traceRefs: ['tr-1'],
      redaction: 'scrubber-v1',
    },
    humanReview: { reviewStatus: 'unreviewed', reviewEvidenceRef: null },
  };

  const upgraded = upgradeFindingV1ToV2(v1, {
    conflictingEvidenceRefs: ['ev-conflict-1'],
    missingEvidence: ['source-clock-bound'],
    toolHistory: [{ toolName: 'observe_participant', status: 'OK', evidenceRefs: ['ev-1'] }],
  });
  assert.equal(upgraded.ok, true);
  upgraded.value.modelTrace.calibrationStatus = 'uncalibrated';
  upgraded.value.modelTrace.abstained = false;
  upgraded.value.modelTrace.baselineScore = 0.25;
  upgraded.value.modelTrace.featureContributions = [
    { feature: 'inter_arrival_max_ms', value: 18000, contribution: 0.42, missing: false },
  ];
  assert.equal(validateFindingV2(upgraded.value).ok, true);

  assert.equal(downgradeFindingV2ToV1(upgraded.value).error, 'lossy-finding-downgrade');
  const downgraded = downgradeFindingV2ToV1(upgraded.value, { allowLossy: true });
  assert.equal(downgraded.ok, true);
  assert.deepEqual(downgraded.value, v1);
});

test('redactValue scrubs nested API keys and JWTs while preserving token counts', () => {
  const redacted = redactValue({
    note: 'leaked gsk_1234567890abcdef and AIzaSyDummyKey1234567890123 and eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig1234567890',
    usage: { promptTokens: 42, totalTokens: 90 },
  });
  assert.equal(redacted.note.includes('gsk_'), false);
  assert.equal(redacted.note.includes('AIza'), false);
  assert.equal(redacted.note.includes('eyJhbGci'), false);
  assert.equal(redacted.usage.promptTokens, 42);
});

test('artifact store rejects dangling conflictingEvidenceRefs, detects tampering, and enforces incident-scoped retrieval', () => {
  const dir = mkdtempSync(join(tmpdir(), 'p1-artifact-auth-'));
  const auditLogPath = join(dir, 'access-audit.ndjson');
  try {
    const store = createRunArtifactStore({ rootDir: dir, runId: 'run-p1-auth', incidentId: 'inc-owner' });
    store.writeArtifact('obs.json', { ok: true }, 'ev-obs-1');
    assert.throws(() => store.finalize({ findings: [{ schemaVersion: 2, findingId: 'f', requirementId: 'r', requirementVersion: '1', scenarioId: 's', runId: 'other-run', verdict: 'PASS', evidenceRefs: ['ev-obs-1'], conflictingEvidenceRefs: [], missingEvidence: [], ruleId: 'r', policyVersion: '1', observedAt: '2026-12-16T00:00:00Z', uncertainty: [], reproduction: '', toolHistory: [] }] }), /finding-run-scope-mismatch/);
    assert.throws(() => store.finalize({
      findings: [{
        schemaVersion: 2,
        findingId: 'f-1',
        requirementId: 'FR-1',
        requirementVersion: '1',
        scenarioId: 's-1',
        runId: 'run-p1-auth',
        verdict: 'FAIL',
        evidenceRefs: ['ev-obs-1'],
        conflictingEvidenceRefs: ['ev-dangling'],
        missingEvidence: [],
        ruleId: 'r-1',
        policyVersion: 'v1',
        observedAt: '2026-12-16T00:00:00.000Z',
        uncertainty: [],
        reproduction: '',
        toolHistory: [],
      }],
    }), /dangling-evidence-ref:ev-dangling/);

    const finalized = store.finalize({
      findings: [{
        schemaVersion: 2,
        findingId: 'f-1',
        requirementId: 'FR-1',
        requirementVersion: '1',
        scenarioId: 's-1',
        runId: 'run-p1-auth',
        verdict: 'FAIL',
        evidenceRefs: ['ev-obs-1'],
        conflictingEvidenceRefs: [],
        missingEvidence: [],
        ruleId: 'r-1',
        policyVersion: 'v1',
        observedAt: '2026-12-16T00:00:00.000Z',
        uncertainty: [],
        reproduction: '',
        toolHistory: [],
      }],
    });

    const integrity = verifyRunManifestIntegrity({ runDir: store.runDir });
    assert.equal(integrity.ok, true);
    assert.equal(retrieveAuthorizedArtifact({ runDir: store.runDir, callerIncidentId: 'inc-attacker', expectedIncidentId: 'inc-attacker', evidenceRef: 'ev-obs-1', expectedManifestSha256: integrity.manifestSha256, authorize: () => true }).ok, false);
    assert.equal(retrieveAuthorizedArtifact({ runDir: store.runDir, callerIncidentId: 'inc-owner', expectedIncidentId: 'inc-owner', evidenceRef: 'ev-obs-1' }).ok, false);
    assert.equal(retrieveAuthorizedArtifact({ runDir: store.runDir, callerIncidentId: 'inc-owner', expectedIncidentId: 'inc-owner', evidenceRef: 'ev-obs-1', expectedManifestSha256: integrity.manifestSha256, authorize: () => false }).ok, false);
    assert.equal(retrieveAuthorizedArtifact({ runDir: store.runDir, callerIncidentId: 'inc-owner', expectedIncidentId: 'inc-owner', evidenceRef: 'ev-obs-1', expectedManifestSha256: integrity.manifestSha256, auditLogPath, authorize: () => { throw new Error('auth-down'); } }).error, 'cross-incident-access-denied');
    assert.equal(
      verifyRunManifestIntegrity({ runDir: store.runDir, expectedManifestSha256: '0'.repeat(64) }).manifestDigestMismatch,
      true,
    );

    const denied = retrieveAuthorizedArtifact({
      runDir: store.runDir,
      callerIncidentId: 'inc-other',
      expectedIncidentId: 'inc-owner',
      evidenceRef: 'ev-obs-1',
      auditLogPath,
      authorize: ({ incidentId }) => incidentId === 'inc-owner',
    });
    assert.equal(denied.ok, false);
    assert.equal(denied.error, 'cross-incident-access-denied');

    const badRef = retrieveAuthorizedArtifact({
      runDir: store.runDir,
      callerIncidentId: 'inc-owner',
      expectedIncidentId: 'inc-owner',
      evidenceRef: 'ev-missing',
      expectedManifestSha256: integrity.manifestSha256,
      auditLogPath,
      authorize: ({ incidentId }) => incidentId === 'inc-owner',
    });
    assert.equal(badRef.ok, false);
    assert.equal(badRef.error, 'unauthorized-evidence-ref');

    const allowed = retrieveAuthorizedArtifact({
      runDir: store.runDir,
      callerIncidentId: 'inc-owner',
      expectedIncidentId: 'inc-owner',
      evidenceRef: 'ev-obs-1',
      expectedManifestSha256: integrity.manifestSha256,
      auditLogPath,
      authorize: ({ incidentId }) => incidentId === 'inc-owner',
    });
    assert.equal(allowed.ok, true);
    assert.deepEqual(allowed.data, { ok: true });

    // Tamper artifact on disk and verify retrieval fails closed.
    writeFileSync(join(store.runDir, 'obs.json'), JSON.stringify({ ok: false }), 'utf8');
    const tampered = retrieveAuthorizedArtifact({
      expectedManifestSha256: integrity.manifestSha256,
      runDir: store.runDir,
      callerIncidentId: 'inc-owner',
      expectedIncidentId: 'inc-owner',
      evidenceRef: 'ev-obs-1',
      auditLogPath,
      authorize: ({ incidentId }) => incidentId === 'inc-owner',
    });
    assert.equal(tampered.ok, false);
    assert.equal(tampered.error, 'artifact-integrity-failed');
    assert.deepEqual(tampered.details.tamperedArtifacts, ['obs.json']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('separately authored P1 oracle cases enforce uncertainty, missing evidence, and replay failures', () => {
  for (const c of ORACLE_P1_CASES) {
    const out = evaluateSliceOracleCase(c.input);
    assert.equal(out.verdict, c.expectedVerdict, c.name);
  }
});

test('deployed boundary check keeps T5.3 BLOCKED without distinct OS/container isolation', () => {
  const status = verifyDeployedBoundaryIsolation();
  assert.equal(status.blindEvaluationStatus, 'BLOCKED');
  assert.equal(status.reason, 'os-level-process-sandbox-unavailable');
  assert.equal(verifyDeployedBoundaryIsolation({ flags: new Set(['--allow-net']), distinctOsUid: true, containerIsolated: true }).blindEvaluationStatus, 'BLOCKED');
});
