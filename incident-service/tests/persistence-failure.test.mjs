import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createIncidentManager } from '../src/incidents.mjs';

test('failed writes do not leave visible, deduplicated or closed in-memory state', () => {
  let durable = { incidents: {} };
  let fail = false;
  const store = { loadAll: () => structuredClone(durable), saveAll: (state) => {
    if (fail) throw new Error('simulated disk failure');
    durable = structuredClone(state);
  } };
  const manager = createIncidentManager(store, { nowMs: () => 10000 });
  const created = manager.createIncident({ title: 'Synthetic incident', ownerName: 'Owner' }).body;
  const marker = { label: 'Staging', lat: 10, lon: 20, clientEventId: 'marker-retry', sourceTimestampUtcMs: 10000 };
  fail = true;
  assert.equal(manager.addMarker(created.incidentId, created.ownerToken, marker).status, 503);
  assert.equal(manager.getIncident(created.incidentId, created.ownerToken).body.markers.length, 0);
  assert.equal(manager.closeIncident(created.incidentId, created.ownerToken).status, 503);
  assert.equal(manager.getIncident(created.incidentId, created.ownerToken).body.status, 'active');
  const joinInput = { inviteToken: created.inviteToken, participantName: 'Crew', clientEventId: 'join-retry' };
  assert.equal(manager.joinIncident(created.incidentId, joinInput).status, 503);
  fail = false;
  const joined = manager.joinIncident(created.incidentId, joinInput);
  assert.equal(joined.status, 201);
  assert.equal(joined.body.participantId, 'part-2');
  assert.equal(manager.joinIncident(created.incidentId, joinInput).body.participantToken, joined.body.participantToken);
  const restarted = createIncidentManager(store, { nowMs: () => 10000 });
  assert.deepEqual(restarted.joinIncident(created.incidentId, joinInput), { status: 409, body: { error: 'join-retry-token-unavailable' } });
  const accepted = manager.addMarker(created.incidentId, created.ownerToken, marker);
  assert.equal(accepted.status, 201);
  assert.equal(manager.addMarker(created.incidentId, created.ownerToken, marker).body.deduplicated, true);
  assert.equal(manager.getIncident(created.incidentId, created.ownerToken).body.markers.length, 1);
});

test('participant freshness does not treat delayed or inconsistent source time as live', () => {
  let durable = { incidents: {} };
  const store = { loadAll: () => structuredClone(durable), saveAll: (state) => { durable = structuredClone(state); } };
  const manager = createIncidentManager(store, { nowMs: () => 20000 });
  const created = manager.createIncident({ title: 'Synthetic incident', ownerName: 'Owner' }).body;
  assert.equal(manager.updatePosition(created.incidentId, created.ownerToken, { lat: 10, lon: 20, sourceTimestampUtcMs: 1000 }).status, 201);
  assert.equal(manager.getIncident(created.incidentId, created.ownerToken).body.participants[0].freshness.state, 'stale');
  assert.equal(manager.updatePosition(created.incidentId, created.ownerToken, { lat: 10, lon: 20, sourceTimestampUtcMs: 21000 }).status, 201);
  const freshness = manager.getIncident(created.incidentId, created.ownerToken).body.participants[0].freshness;
  assert.equal(freshness.state, 'unavailable');
  assert.equal(freshness.uncertainty, 'clock-or-timestamp-uncertain');
});
