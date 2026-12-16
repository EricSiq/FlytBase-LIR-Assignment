import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createIncidentServer } from '../src/server.mjs';
import { buildImportPayloadFromCase } from '../../testing-system/src/defect-import.mjs';

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('S1 HTTP advisory API rejects tampered evidence, wrong scope/topic, and degrades honestly on ML outage', { timeout: 15000 }, async () => {
  let mlMode = 'ok';
  const srv = createIncidentServer(
    { INCIDENT_DATA_DIR: undefined, INCIDENT_TEST_ROOT: undefined, INCIDENT_TOY_ML_ENABLED: '1' },
    {
      mlServiceFactory: async () => ({
        infer: async (_req, { signal } = {}) => {
          if (mlMode === 'outage') throw new Error('ml-process-down');
          if (mlMode === 'timeout') {
            return new Promise((_resolve, reject) => {
              signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
            });
          }
          return {
            inferenceContractVersion: 1,
            researchOnly: true,
            modelVersion: 'toy-logistic-v1',
            calibrationStatus: 'uncalibrated',
            evidenceProvenance: 'caller-asserted-unverified',
            clockBasis: 'unknown',
            abstained: true,
            abstentionReason: 'clock-and-observation-window-unverified',
            featureContributions: [],
            score: null,
          };
        },
        close: async () => {},
      }),
    },
  );
  const { host, port } = await srv.start();
  const base = `http://${host}:${port}`;
  const tmp = mkdtempSync(join(tmpdir(), 'lir-s1-api-'));
  try {
    const inc = await (await fetch(`${base}/v1/incidents`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'S1 API', ownerName: 'Owner' }),
    })).json();
    const joined = await (await fetch(`${base}/v1/incidents/${inc.incidentId}/join`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ inviteToken: inc.inviteToken, participantName: 'Crew' }),
    })).json();
    const ownerHeaders = { authorization: `Bearer ${inc.ownerToken}`, 'content-type': 'application/json' };

    // Wrong topic on observation-windows is rejected
    const badTopic = await fetch(`${base}/v1/incidents/${inc.incidentId}/observation-windows`, {
      method: 'POST', headers: ownerHeaders,
      body: JSON.stringify({ participantId: joined.participantId, topic: 'marker' }),
    });
    assert.equal(badTopic.status, 400);

    // Import an evidence artifact and verify missing/wrong ref returns 404
    const evPath = join(tmp, 'ev-s1-1.json');
    writeFileSync(evPath, JSON.stringify({ kind: 'synthetic', note: 'unverified window' }), 'utf8');
    const payload = buildImportPayloadFromCase({
      rootDir: join(tmp, 'manifests'),
      incidentId: inc.incidentId,
      evidencePath: evPath,
      finding: {
        schemaVersion: 1,
        findingId: 'f-s1-1',
        requirementId: 'FR-4.3',
        requirementVersion: '1.0',
        ruleId: 'marker-visible',
        scenarioId: 'sc-s1',
        runId: 'run-s1-1',
        policyVersion: 'policy-v1',
        observedAt: '2026-01-01T00:00:00.000Z',
        verdict: 'PASS',
        evidenceRefs: ['ev-s1-1'],
        uncertainty: [],
        reproduction: 'synthetic',
      },
    });
    const importRes = await fetch(`${base}/v1/incidents/${inc.incidentId}/findings`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify(payload),
    });
    assert.equal(importRes.status, 201);

    assert.equal((await fetch(`${base}/v1/incidents/${inc.incidentId}/findings/f-s1-1/evidence/missing-ref/advisory`, {
      headers: { authorization: `Bearer ${inc.ownerToken}` },
    })).status, 404);

    // Imported artifact without verified observation scope abstains honestly
    const abstainRes = await fetch(`${base}/v1/incidents/${inc.incidentId}/findings/f-s1-1/evidence/ev-s1-1/advisory`, {
      headers: { authorization: `Bearer ${inc.ownerToken}` },
    });
    assert.equal(abstainRes.status, 200);
    const abstainBody = await abstainRes.json();
    assert.equal(abstainBody.abstained, true);

    // ML service outage degrades to ml-service-unavailable abstention
    mlMode = 'outage';
    const outageRes = await fetch(`${base}/v1/incidents/${inc.incidentId}/findings/f-s1-1/evidence/ev-s1-1/advisory`, {
      headers: { authorization: `Bearer ${inc.ownerToken}` },
    });
    assert.equal(outageRes.status, 200);
    const outageBody = await outageRes.json();
    assert.equal(outageBody.abstained, true);
    assert.equal(outageBody.abstentionReason, 'ml-service-unavailable');

    // ML timeout returns 503 advisory-unavailable without altering the finding
    mlMode = 'timeout';
    const timeoutRes = await fetch(`${base}/v1/incidents/${inc.incidentId}/findings/f-s1-1/evidence/ev-s1-1/advisory`, {
      headers: { authorization: `Bearer ${inc.ownerToken}` },
    });
    assert.equal(timeoutRes.status, 503);
    const timeoutBody = await timeoutRes.json();
    assert.equal(timeoutBody.error, 'advisory-unavailable');

    // Tampered manifest digest on import is rejected with 400
    const tamperedPayload = structuredClone(payload);
    tamperedPayload.finding.findingId = 'f-s1-tampered';
    tamperedPayload.finding.runId = 'run-s1-tampered';
    tamperedPayload.importArtifact.artifacts[0].rawJson = '{"tampered":true}';
    const tamperedRes = await fetch(`${base}/v1/incidents/${inc.incidentId}/findings`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify(tamperedPayload),
    });
    assert.equal(tamperedRes.status, 400);
  } finally {
    await srv.close();
    rmSync(tmp, { recursive: true, force: true });
    await pause(10);
  }
});
