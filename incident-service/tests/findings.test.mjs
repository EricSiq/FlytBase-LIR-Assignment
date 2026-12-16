import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createIncidentServer } from '../src/server.mjs';
import { getOwnedTestRoot } from '../src/config.mjs';

function makeFinding(overrides = {}) {
  return {
    schemaVersion: 1,
    findingId: 'find-1',
    requirementId: 'T4.1',
    requirementVersion: '1.0.0',
    scenarioId: 'sc-1',
    runId: 'run-1',
    verdict: 'PASS',
    evidenceRefs: ['ev-1'],
    ruleId: 'rule-1',
    policyVersion: 'policy-v1',
    observedAt: '2026-12-16T09:00:00Z',
    uncertainty: [],
    reproduction: 'step 1',
    ...overrides,
  };
}

test('review retries remain idempotent after service restart', async () => {
  const dataDir = mkdtempSync(join(getOwnedTestRoot(), 'review-retry-'));
  let srv = createIncidentServer({ INCIDENT_DATA_DIR: dataDir });
  try {
    let address = await srv.start();
    let base = `http://${address.host}:${address.port}`;
    const incident = await (await fetch(`${base}/v1/incidents`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Retry', ownerName: 'Owner' }) })).json();
    const headers = { 'content-type': 'application/json', authorization: `Bearer ${incident.ownerToken}` };
    const path = `/v1/incidents/${incident.incidentId}/findings`;
    assert.equal((await fetch(base + path, { method: 'POST', headers, body: JSON.stringify({ finding: makeFinding() }) })).status, 201);
    const body = JSON.stringify({ disposition: 'confirmed', note: 'Checked', clientReviewId: 'retry-after-restart' });
    const first = await fetch(`${base}${path}/find-1/review`, { method: 'POST', headers, body });
    assert.equal(first.status, 201);
    const reviewId = (await first.json()).review.reviewId;
    await srv.close();
    srv = createIncidentServer({ INCIDENT_DATA_DIR: dataDir });
    address = await srv.start();
    base = `http://${address.host}:${address.port}`;
    const retry = await fetch(`${base}${path}/find-1/review`, { method: 'POST', headers, body });
    assert.equal(retry.status, 200);
    const result = await retry.json();
    assert.equal(result.review.reviewId, reviewId);
    assert.equal(result.humanReviews.length, 1);
  } finally {
    await srv.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('owner-scoped findings endpoints enforce authorization, cross-incident isolation, and finding validation', async () => {
  const srv = createIncidentServer({ INCIDENT_DATA_DIR: undefined, INCIDENT_TEST_ROOT: undefined });
  const { host, port } = await srv.start();
  const base = `http://${host}:${port}`;
  try {
    const inc1 = await (await fetch(`${base}/v1/incidents`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Inc 1', ownerName: 'Owner 1' }),
    })).json();
    const inc2 = await (await fetch(`${base}/v1/incidents`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Inc 2', ownerName: 'Owner 2' }),
    })).json();
    const joined = await (await fetch(`${base}/v1/incidents/${inc1.incidentId}/join`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ inviteToken: inc1.inviteToken, participantName: 'Crew A' }),
    })).json();

    // Missing/invalid token -> 401
    assert.equal((await fetch(`${base}/v1/incidents/${inc1.incidentId}/findings`)).status, 401);
    assert.equal((await fetch(`${base}/v1/incidents/${inc1.incidentId}/findings`, { headers: { authorization: 'Bearer invalid-token-1234567890' } })).status, 401);

    // Participant token -> 403 owner-role-required
    const partGet = await fetch(`${base}/v1/incidents/${inc1.incidentId}/findings`, {
      headers: { authorization: `Bearer ${joined.participantToken}` },
    });
    assert.equal(partGet.status, 403);
    assert.equal((await partGet.json()).error, 'owner-role-required');

    // Cross-incident owner token -> 403 cross-incident-access-denied
    const crossGet = await fetch(`${base}/v1/incidents/${inc1.incidentId}/findings`, {
      headers: { authorization: `Bearer ${inc2.ownerToken}` },
    });
    assert.equal(crossGet.status, 403);
    assert.equal((await crossGet.json()).error, 'cross-incident-access-denied');

    // Empty findings initially
    const emptyRes = await fetch(`${base}/v1/incidents/${inc1.incidentId}/findings`, {
      headers: { authorization: `Bearer ${inc1.ownerToken}` },
    });
    assert.equal(emptyRes.status, 200);
    assert.deepEqual((await emptyRes.json()).findings, []);

    // Invalid finding (PASS without evidenceRefs) -> 400
    const badPost = await fetch(`${base}/v1/incidents/${inc1.incidentId}/findings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${inc1.ownerToken}` },
      body: JSON.stringify({ finding: makeFinding({ verdict: 'PASS', evidenceRefs: [] }) }),
    });
    assert.equal(badPost.status, 400);

    // Valid findings for all 4 verdicts
    const cases = [
      { finding: makeFinding({ findingId: 'f-pass', verdict: 'PASS', evidenceRefs: ['ev-pass'] }), evidenceItems: [{ refId: 'ev-pass', summary: 'DOM marker observed after reconnect.' }] },
      { finding: makeFinding({ findingId: 'f-fail', verdict: 'FAIL', evidenceRefs: ['ev-fail'] }), evidenceItems: [{ refId: 'ev-fail', summary: 'Marker missing for Crew B.' }] },
      { finding: makeFinding({ findingId: 'f-inc', verdict: 'INCONCLUSIVE', evidenceRefs: [], uncertainty: ['Missing browser reconnect observation.'] }), evidenceItems: [] },
      { finding: makeFinding({ findingId: 'f-blk', verdict: 'BLOCKED', evidenceRefs: [], uncertainty: ['T5.3 boundary unverified.'] }), evidenceItems: [] },
    ];
    for (const c of cases) {
      const postRes = await fetch(`${base}/v1/incidents/${inc1.incidentId}/findings`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${inc1.ownerToken}` },
        body: JSON.stringify(c),
      });
      assert.equal(postRes.status, 201);
    }

    const listRes = await fetch(`${base}/v1/incidents/${inc1.incidentId}/findings`, {
      headers: { authorization: `Bearer ${inc1.ownerToken}` },
    });
    assert.equal(listRes.status, 200);
    const body = await listRes.json();
    assert.equal(body.readOnly, true);
    assert.equal(body.syntheticOnly, true);
    assert.equal(body.findings.length, 4);

    // Closed incident revokes findings access
    await fetch(`${base}/v1/incidents/${inc1.incidentId}/close`, {
      method: 'POST',
      headers: { authorization: `Bearer ${inc1.ownerToken}` },
    });
    assert.equal((await fetch(`${base}/v1/incidents/${inc1.incidentId}/findings`, {
      headers: { authorization: `Bearer ${inc1.ownerToken}` },
    })).status, 403);
  } finally {
    await srv.close();
  }
});

function sha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function makeImportedPayload({ incidentId, runId = 'run-import-1', findingId = 'f-import-1', evidenceRef = 'ev-import-1', rawJson = '{"ok":true}' } = {}) {
  const finding = makeFinding({ findingId, runId, verdict: 'FAIL', evidenceRefs: [evidenceRef] });
  const manifest = {
    schemaVersion: 1,
    runId,
    incidentId,
    status: 'FINALIZED',
    invalidReasons: [],
    codeVersion: 'slice-v1',
    policyVersion: 'policy-v1',
    configSummary: {},
    createdAt: '2026-12-16T09:00:00Z',
    finalizedAt: '2026-12-16T09:00:01Z',
    artifacts: [{ name: `${evidenceRef}.json`, evidenceRef, sha256: sha256(rawJson), bytes: Buffer.byteLength(rawJson, 'utf8') }],
    findings: [{ findingId, verdict: finding.verdict, requirementId: finding.requirementId, evidenceRefs: [evidenceRef], findingSha256: sha256(JSON.stringify(finding)) }],
  };
  const manifestRaw = JSON.stringify(manifest);
  return {
    finding,
    sourceKind: 'imported-test-artifact',
    evidenceItems: [{ refId: evidenceRef, summary: 'Imported defect evidence.' }],
    importArtifact: {
      manifestRaw,
      expectedManifestSha256: sha256(manifestRaw),
      artifacts: [{ evidenceRef, name: `${evidenceRef}.json`, rawJson }],
    },
  };
}

test('owner-authorized artifact import verifies manifest/digest/scope and rejects tampered, missing, cross-run, or cross-incident artifacts', async () => {
  const srv = createIncidentServer({ INCIDENT_DATA_DIR: undefined, INCIDENT_TEST_ROOT: undefined });
  const { host, port } = await srv.start();
  const base = `http://${host}:${port}`;
  try {
    const inc1 = await (await fetch(`${base}/v1/incidents`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Import Target', ownerName: 'Owner 1' }),
    })).json();
    const inc2 = await (await fetch(`${base}/v1/incidents`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Other Incident', ownerName: 'Owner 2' }),
    })).json();
    const joined = await (await fetch(`${base}/v1/incidents/${inc1.incidentId}/join`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ inviteToken: inc1.inviteToken, participantName: 'Crew A' }),
    })).json();

    const validPayload = makeImportedPayload({ incidentId: inc1.incidentId });
    const postValid = async (payload, token = inc1.ownerToken) => fetch(`${base}/v1/incidents/${inc1.incidentId}/findings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(payload),
    });

    // Participant and cross-incident owner denied
    assert.equal((await postValid(validPayload, joined.participantToken)).status, 403);
    assert.equal((await postValid(validPayload, inc2.ownerToken)).status, 403);

    // Tampered artifact bytes -> 400 artifact-digest-mismatch
    const tamperedArtifact = structuredClone(validPayload);
    tamperedArtifact.importArtifact.artifacts[0].rawJson = '{"ok":false}';
    const tamperedRes = await postValid(tamperedArtifact);
    assert.equal(tamperedRes.status, 400);
    assert.equal((await tamperedRes.json()).error, 'artifact-digest-mismatch');

    // Tampered manifest digest -> 400 manifest-digest-mismatch
    const tamperedManifest = structuredClone(validPayload);
    tamperedManifest.importArtifact.expectedManifestSha256 = '0'.repeat(64);
    assert.equal((await (await postValid(tamperedManifest)).json()).error, 'manifest-digest-mismatch');

    // Missing artifact -> 400 missing-imported-artifact
    const missingArtifact = structuredClone(validPayload);
    missingArtifact.importArtifact.artifacts = [];
    assert.equal((await (await postValid(missingArtifact)).json()).error, 'missing-imported-artifact');

    // Cross-incident manifest -> 403 cross-incident-artifact-rejected
    const crossIncident = makeImportedPayload({ incidentId: inc2.incidentId, findingId: 'f-cross-inc' });
    const crossRes = await postValid(crossIncident);
    assert.equal(crossRes.status, 403);
    assert.equal((await crossRes.json()).error, 'cross-incident-artifact-rejected');

    // Cross-run mismatch -> 400 cross-run-artifact-rejected
    const crossRun = structuredClone(validPayload);
    crossRun.finding.runId = 'run-other';
    assert.equal((await (await postValid(crossRun)).json()).error, 'cross-run-artifact-rejected');

    for (const field of ['artifacts', 'findings']) {
      const ambiguous = structuredClone(validPayload);
      const manifest = JSON.parse(ambiguous.importArtifact.manifestRaw);
      manifest[field].push(structuredClone(manifest[field][0]));
      ambiguous.importArtifact.manifestRaw = JSON.stringify(manifest);
      ambiguous.importArtifact.expectedManifestSha256 = sha256(ambiguous.importArtifact.manifestRaw);
      assert.equal((await (await postValid(ambiguous)).json()).error, 'ambiguous-import-manifest');
    }

    // Valid import succeeds and records local integrity vs unauthenticated provenance
    const okRes = await postValid(validPayload);
    assert.equal(okRes.status, 201);
    const okBody = await okRes.json();
    assert.equal(okBody.sourceKind, 'imported-test-artifact');
    assert.equal(okBody.integrityStatus, 'local-sha256-verified-bytes-only');
    assert.equal(okBody.provenanceStatus, 'unauthenticated-local-integrity-only');
    assert.equal(okBody.importMetadata.verifiedArtifacts.length, 1);
    assert.equal(okBody.importedEvidenceBlobs, undefined);

    // Owner reads verified evidence drill-down
    const evUrl = `${base}/v1/incidents/${inc1.incidentId}/findings/f-import-1/evidence/ev-import-1`;
    const evRes = await fetch(evUrl, { headers: { authorization: `Bearer ${inc1.ownerToken}` } });
    assert.equal(evRes.status, 200);
    const evBody = await evRes.json();
    assert.equal(evBody.rawJson, '{"ok":true}');
    assert.deepEqual(evBody.parsed, { ok: true });
    assert.equal(evBody.integrityStatus, 'local-sha256-verified-bytes-only');
    assert.equal(evBody.provenanceStatus, 'unauthenticated-local-integrity-only');

    const specialRef = makeImportedPayload({ incidentId: inc1.incidentId, findingId: 'f-special', evidenceRef: '__proto__' });
    assert.equal((await postValid(specialRef)).status, 201);
    const specialRead = await fetch(`${base}/v1/incidents/${inc1.incidentId}/findings/f-special/evidence/__proto__`, { headers: { authorization: `Bearer ${inc1.ownerToken}` } });
    assert.equal(specialRead.status, 200);
    assert.equal((await specialRead.json()).rawJson, '{"ok":true}');

    // Participant, cross-incident owner, missing ref, and unsafe path denied
    assert.equal((await fetch(evUrl, { headers: { authorization: `Bearer ${joined.participantToken}` } })).status, 403);
    assert.equal((await fetch(evUrl, { headers: { authorization: `Bearer ${inc2.ownerToken}` } })).status, 403);
    assert.equal((await fetch(`${base}/v1/incidents/${inc1.incidentId}/findings/f-import-1/evidence/ev-missing`, { headers: { authorization: `Bearer ${inc1.ownerToken}` } })).status, 404);
    assert.equal((await fetch(`${base}/v1/incidents/${inc1.incidentId}/findings/f-import-1/evidence/..%2Fetc%2Fpasswd`, { headers: { authorization: `Bearer ${inc1.ownerToken}` } })).status, 404);

    // Non-destructive owner-authorized human review annotation
    const reviewUrl = `${base}/v1/incidents/${inc1.incidentId}/findings/f-import-1/review`;
    assert.equal((await fetch(reviewUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${joined.participantToken}` },
      body: JSON.stringify({ disposition: 'confirmed', note: 'Participant cannot review.' }),
    })).status, 403);
    assert.equal((await fetch(reviewUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${inc1.ownerToken}` },
      body: JSON.stringify({ disposition: 'invalid', note: 'Bad disposition.' }),
    })).status, 400);
    const revRes = await fetch(reviewUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${inc1.ownerToken}` },
      body: JSON.stringify({ disposition: 'disputed', note: 'Confirmed defect reproduction on Browser B.', reviewerLabel: 'Lead Reviewer', clientReviewId: 'review-retry-1' }),
    });
    assert.equal(revRes.status, 201);
    const revBody = await revRes.json();
    assert.equal(revBody.finding.verdict, 'FAIL');
    assert.equal(revBody.humanReviews.length, 1);
    assert.equal(revBody.humanReviews[0].disposition, 'disputed');
    assert.equal(revBody.importedEvidenceBlobs, undefined);
    const retryReview = (note, clientReviewId = 'review-retry-1') => fetch(reviewUrl, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${inc1.ownerToken}` },
      body: JSON.stringify({ disposition: 'disputed', note, reviewerLabel: 'Lead Reviewer', clientReviewId }),
    });
    const retried = await retryReview('Confirmed defect reproduction on Browser B.');
    assert.equal(retried.status, 200);
    assert.equal((await retried.json()).review.reviewId, revBody.review.reviewId);
    assert.equal((await retryReview('Different note.')).status, 409);
    assert.equal((await retryReview('Valid note.', '../bad')).status, 400);
    assert.equal((await fetch(reviewUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${inc2.ownerToken}` },
      body: JSON.stringify({ disposition: 'confirmed', note: 'Wrong incident.' }),
    })).status, 403);
    const reloaded = await (await fetch(`${base}/v1/incidents/${inc1.incidentId}/findings`, { headers: { authorization: `Bearer ${inc1.ownerToken}` } })).json();
    const reviewed = reloaded.findings.find((entry) => entry.finding.findingId === 'f-import-1');
    assert.deepEqual(reviewed.humanReviews, revBody.humanReviews);
    assert.deepEqual(reviewed.finding, revBody.finding);

    // Closed incident denies evidence read and review
    await fetch(`${base}/v1/incidents/${inc1.incidentId}/close`, {
      method: 'POST',
      headers: { authorization: `Bearer ${inc1.ownerToken}` },
    });
    assert.equal((await fetch(evUrl, { headers: { authorization: `Bearer ${inc1.ownerToken}` } })).status, 403);
    assert.equal((await fetch(reviewUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${inc1.ownerToken}` },
      body: JSON.stringify({ disposition: 'confirmed', note: 'After close.' }),
    })).status, 403);
  } finally {
    await srv.close();
  }
});

test('owner evidence read rejects tampered persisted bytes on disk with 409 evidence-digest-mismatch', async () => {
  const dataDir = mkdtempSync(join(getOwnedTestRoot(), 'ev-tamper-'));
  const srv1 = createIncidentServer({ INCIDENT_DATA_DIR: dataDir });
  try {
    const { host, port } = await srv1.start();
    const base1 = `http://${host}:${port}`;
    const inc = await (await fetch(`${base1}/v1/incidents`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Tamper Check', ownerName: 'Owner' }),
    })).json();
    const payload = makeImportedPayload({ incidentId: inc.incidentId });
    const postRes = await fetch(`${base1}/v1/incidents/${inc.incidentId}/findings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${inc.ownerToken}` },
      body: JSON.stringify(payload),
    });
    assert.equal(postRes.status, 201);
    await srv1.close();

    // Tamper stored rawJson on disk without updating sha256
    const storePath = join(dataDir, 'incidents.json');
    const persisted = JSON.parse(readFileSync(storePath, 'utf8'));
    persisted.incidents[inc.incidentId].findings[0].importedEvidenceBlobs['ev-import-1'].rawJson = '{"ok":false}';
    writeFileSync(storePath, JSON.stringify(persisted, null, 2), 'utf8');

    const srv2 = createIncidentServer({ INCIDENT_DATA_DIR: dataDir });
    try {
      const addr2 = await srv2.start();
      const res = await fetch(`http://${addr2.host}:${addr2.port}/v1/incidents/${inc.incidentId}/findings/f-import-1/evidence/ev-import-1`, {
        headers: { authorization: `Bearer ${inc.ownerToken}` },
      });
      assert.equal(res.status, 409);
      assert.equal((await res.json()).error, 'evidence-digest-mismatch');
    } finally {
      await srv2.close();
    }
  } finally {
    await srv1.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
