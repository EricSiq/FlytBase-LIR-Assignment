import test from 'node:test';
import assert from 'node:assert/strict';
import { createIncidentServer } from '../src/server.mjs';
import { createObservationRegistry } from '../src/observation-registry.mjs';

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('server observations are bounded, incident scoped and invalidated on restart', () => {
  let clock = 1000;
  const registry = createObservationRegistry({ now: () => clock });
  registry.record('inc-1', 'part-1'); clock += 150; registry.record('inc-1', 'part-1'); clock += 150;
  const issued = registry.issue('inc-1', 'part-1');
  assert.equal(issued.window.topic, 'position');
  assert.deepEqual(issued.window.observations.map((item) => item.sequence), [1, 2]);
  assert.equal(registry.get('inc-2', issued.evidenceId), null);
  issued.window.observations[0].sequence = 999;
  assert.equal(registry.get('inc-1', issued.evidenceId).window.observations[0].sequence, 1);
  assert.equal(createObservationRegistry().get('inc-1', issued.evidenceId), null);
  clock += 60001;
  assert.equal(registry.issue('inc-1', 'part-1'), null);
  clock -= 1;
  assert.equal(registry.issue('inc-1', 'part-1'), null);
  clock += 2;
  assert.equal(registry.issue('inc-1', 'part-1'), null);
});

test('owner can score only a server-captured session window with the local toy service', { timeout: 20000 }, async () => {
  const service = createIncidentServer({ INCIDENT_TOY_ML_ENABLED: '1' });
  try {
    const address = await service.start(), base = `http://${address.host}:${address.port}`;
    const post = (path, body, token) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    const create = () => post('/v1/incidents', { title: 'Fixture', ownerName: 'Owner' });
    const incident = await (await create()).json(), other = await (await create()).json();
    const path = `/v1/incidents/${incident.incidentId}`;
    const joined = await (await post(`${path}/join`, { inviteToken: incident.inviteToken, participantName: 'Crew' })).json();
    const windowPath = `${path}/observation-windows`;
    assert.equal((await post(windowPath, { participantId: joined.participantId, topic: 'position' }, joined.participantToken)).status, 403);
    assert.equal((await post(windowPath, { participantId: joined.participantId, topic: 'position' }, other.ownerToken)).status, 403);
    assert.equal((await post(windowPath, { participantId: joined.participantId, topic: 'position' }, incident.ownerToken)).status, 409);
    for (let i = 0; i < 2; i++) {
      assert.equal((await post(`${path}/position`, { lat: 12, lon: 77 }, joined.participantToken)).status, 201);
      await pause(160);
    }
    const issuedResponse = await post(windowPath, { participantId: joined.participantId, topic: 'position' }, incident.ownerToken);
    assert.equal(issuedResponse.status, 201);
    const issued = await issuedResponse.json();
    assert.equal(issued.deviceIdentity, 'authenticated-session-alias-not-hardware');
    assert.equal(issued.observationTiming, 'after-position-commit');
    assert.equal(issued.sequenceMeaning, 'server-receipt-order-not-source-continuity');
    assert.equal(issued.window.participantId, joined.participantId);
    const advisoryPath = `${windowPath}/${issued.evidenceId}/advisory`;
    assert.equal((await fetch(base + advisoryPath, { headers: { authorization: `Bearer ${joined.participantToken}` } })).status, 403);
    assert.equal((await fetch(base + `/v1/incidents/${other.incidentId}/observation-windows/${issued.evidenceId}/advisory`, { headers: { authorization: `Bearer ${other.ownerToken}` } })).status, 404);
    const response = await fetch(base + advisoryPath, { headers: { authorization: `Bearer ${incident.ownerToken}` } });
    assert.equal(response.status, 200);
    const advisory = await response.json();
    assert.equal(advisory.abstained, false);
    assert.equal(advisory.runId, issued.window.runId);
    assert.deepEqual(advisory.evidenceRefs, [issued.evidenceId]);
    assert.equal(advisory.calibrationStatus, 'uncalibrated');
    assert.ok(Math.abs(advisory.baselineScore + advisory.featureContributions.reduce((sum, item) => sum + item.contribution, 0) - advisory.rawMargin) < 1e-8);
    assert.equal((await post(windowPath, { participantId: joined.participantId, topic: 'position', window: issued.window }, incident.ownerToken)).status, 400);
    assert.equal((await post(`${path}/close`, {}, incident.ownerToken)).status, 200);
    assert.equal((await fetch(base + advisoryPath, { headers: { authorization: `Bearer ${incident.ownerToken}` } })).status, 403);
  } finally { await service.close(); }
});
