import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTelemetryAccumulator, createSyntheticDroneSource } from '../src/drone-source.mjs';
import { createInitialViewState, renderParticipantView } from '../../incident-web/src/state.mjs';

const event = { schemaVersion: 1, sourceId: 'source-1', sourceEpoch: 0, deviceId: 'drone-1', attribute: 'global_position', sequence: 2, sourceTsUtcMs: 1000, payload: { position: { latitude: 18, longitude: 73, height: 5 }, custom: 'preserved' } };

test('telemetry accumulator bounds input, isolates source and rejects stale replays', () => {
  const state = createTelemetryAccumulator({ sourceId: 'source-1', nowMs: () => 2000 });
  assert.equal(state.snapshot().status, 'starting');
  assert.equal(state.ingest(event), true);
  assert.equal(state.ingest({ ...event, sequence: 1 }), false);
  assert.equal(state.ingest({ ...event, sequence: 3, sourceId: 'other' }), false);
  assert.equal(state.ingest({ ...event, sequence: 3, payload: { position: { latitude: 999, longitude: 0 } } }), false);
  const got = state.snapshot();
  assert.equal(got.devices[0].topics.global_position.sequence, 2);
  assert.equal(got.devices[0].topics.global_position.payload.custom, 'preserved');
  got.devices[0].topics.global_position.payload.custom = 'modified';
  assert.equal(state.snapshot().devices[0].topics.global_position.payload.custom, 'preserved');
  state.disconnect();
  assert.equal(state.snapshot().status, 'disconnected');
  assert.equal(state.snapshot().devices[0].topics.global_position.observedAtUtcMs, 2000);
});

test('old source data remains stale across the service-to-view projection', () => {
  const accumulator = createTelemetryAccumulator({ sourceId: 'source-1', nowMs: () => 20000 });
  assert.equal(accumulator.ingest(event), true);
  const view = { ...createInitialViewState(), joinStatus: 'joined', connectionStatus: 'connected', droneTelemetry: accumulator.snapshot() };
  const html = renderParticipantView(view, 20100);
  assert.match(html, /Selected: <strong>drone-1<\/strong>/);
  assert.match(html, /Position: 18.00000, 73.00000; state stale/);
});

test('owned synthetic simulator emits identifiable local telemetry and stops cleanly', async () => {
  let resolveFirst;
  const first = new Promise((resolve) => { resolveFirst = resolve; });
  const source = createSyntheticDroneSource({ onUpdate: (snapshot) => { if (snapshot.devices.length >= 2) resolveFirst(snapshot); } });
  try {
    source.start();
    const timer = setTimeout(() => resolveFirst(null), 6000);
    const snapshot = await first;
    clearTimeout(timer);
    assert.ok(snapshot, 'owned simulator failed to publish');
    assert.equal(snapshot.status, 'connected');
    assert.deepEqual(snapshot.devices.map((d) => d.deviceId).sort(), ['drone-1', 'drone-2']);
    assert.ok(snapshot.devices.every((d) => d.topics.global_position?.sourceId === snapshot.sourceId));
  } finally { await source.close(); }
  assert.equal(source.snapshot().status, 'disconnected');
});

test('synthetic drone snapshot is opt-in and requires incident membership', async () => {
  const { createIncidentServer } = await import('../src/server.mjs');
  const server = createIncidentServer({ INCIDENT_ENABLE_SYNTHETIC_DRONES: 'true' });
  try {
    const { host, port } = await server.start();
    const origin = `http://${host}:${port}`;
    const created = await (await fetch(`${origin}/v1/incidents`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Synthetic Fleet', ownerName: 'Owner' }) })).json();
    const path = `${origin}/v1/incidents/${created.incidentId}`;
    assert.equal((await fetch(path)).status, 401);
    let state;
    const deadline = Date.now() + 6000;
    do {
      const res = await fetch(path, { headers: { authorization: `Bearer ${created.ownerToken}` } });
      assert.equal(res.status, 200);
      state = await res.json();
      if (state.droneTelemetry?.devices?.length >= 2) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    } while (Date.now() < deadline);
    assert.equal(state.droneTelemetry.status, 'connected');
    assert.equal(state.droneTelemetry.devices.length, 2);
    const sample = state.droneTelemetry.devices[0].topics.global_position;
    assert.equal(sample.sourceId, state.droneTelemetry.sourceId);
    assert.ok(Number.isSafeInteger(sample.sequence));
    const firstSeq = sample.sequence;
    const sourceId = state.droneTelemetry.sourceId;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      state = await (await fetch(path, { headers: { authorization: `Bearer ${created.ownerToken}` } })).json();
      if (state.droneTelemetry.devices[0].topics.global_position.sequence > firstSeq) break;
    }
    assert.equal(state.droneTelemetry.sourceId, sourceId);
    assert.ok(state.droneTelemetry.devices[0].topics.global_position.sequence > firstSeq);
    await fetch(`${path}/close`, { method: 'POST', headers: { authorization: `Bearer ${created.ownerToken}`, 'content-type': 'application/json' }, body: '{}' });
    assert.equal((await fetch(path, { headers: { authorization: `Bearer ${created.ownerToken}` } })).status, 403);
  } finally { await server.close(); }
});
