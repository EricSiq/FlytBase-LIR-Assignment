import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createIncidentServer } from '../../incident-service/src/server.mjs';

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const finding = { schemaVersion: 1, findingId: 'find-1', requirementId: 'T4.1', requirementVersion: '1.0.0', scenarioId: 'sc-1', runId: 'run-1', verdict: 'PASS', evidenceRefs: ['ev-1'], ruleId: 'rule-1', policyVersion: 'policy-v1', observedAt: '2026-12-16T09:00:00Z', uncertainty: [], reproduction: 'step 1' };

test('async PostgreSQL manager commits scoped lifecycle and reviews, recovers after failure and restart', { timeout: 90000 }, async () => {
  const name = `lir-async-${randomBytes(8).toString('hex')}`;
  let owned = false, service, competing;
  try {
    docker('run', '-d', '--rm', '--name', name, '-p', '127.0.0.1::5432', '-e', 'POSTGRES_PASSWORD=isolated-test-only', '-e', 'POSTGRES_DB=lir_test_async', 'postgis/postgis:16-3.4'); owned = true;
    let ready = false;
    for (let i=0; i<100; i++) { try { if (docker('logs', name).includes('PostgreSQL init process complete')) { ready = true; break; } } catch {} await sleep(250); }
    assert.equal(ready, true);
    const port = Number(docker('port', name, '5432/tcp').trim().split(':').at(-1));
    const env = { INCIDENT_STORE_MODE: 'postgres-async', INCIDENT_PG_ALLOW_ISOLATED: '1', INCIDENT_TOY_ML_ENABLED: '1', INCIDENT_PG_URL: `postgres://postgres:isolated-test-only@127.0.0.1:${port}/lir_test_async` };
    service = createIncidentServer(env);
    let address = await service.start(), base = `http://${address.host}:${address.port}`;
    competing = createIncidentServer(env);
    await assert.rejects(competing.start(), /async-store-already-in-use/);
    await competing.close(); competing = null;
    const post = (path, body, token) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    const createdResponse = await post('/v1/incidents', { title: 'Async', ownerName: 'Owner' });
    assert.equal(createdResponse.status, 201);
    const created = await createdResponse.json(), path = `/v1/incidents/${created.incidentId}`;
    const joinedResponse = await post(`${path}/join`, { inviteToken: created.inviteToken, participantName: 'Crew' });
    assert.equal(joinedResponse.status, 201);
    const joined = await joinedResponse.json();
    assert.equal((await post(`${path}/position`, { lat: 12, lon: 77, sourceTimestampUtcMs: Date.now() }, joined.participantToken)).status, 201);
    await sleep(160);
    assert.equal((await post(`${path}/position`, { lat: 12, lon: 77, sourceTimestampUtcMs: Date.now() }, joined.participantToken)).status, 201);
    await sleep(160);
    const observed = await post(`${path}/observation-windows`, { participantId: joined.participantId, topic: 'position' }, created.ownerToken);
    assert.equal(observed.status, 201);
    const window = await observed.json();
    const advisory = await fetch(`${base}${path}/observation-windows/${window.evidenceId}/advisory`, { headers: { authorization: `Bearer ${created.ownerToken}` } });
    assert.equal(advisory.status, 200);
    assert.equal((await advisory.json()).abstained, false);
    const markers = await Promise.all(['A', 'B'].map((label) => post(`${path}/markers`, { incidentId: created.incidentId, label, lat: 12, lon: 77, sourceTimestampUtcMs: Date.now() }, joined.participantToken)));
    assert.deepEqual(markers.map((r) => r.status), [201, 201]);
    assert.equal((await post(`${path}/findings`, { finding }, created.ownerToken)).status, 201);
    assert.equal((await fetch(`${base}${path}/findings`, { headers: { authorization: `Bearer ${joined.participantToken}` } })).status, 403);
    const review = { disposition: 'confirmed', note: 'Checked', clientReviewId: 'retry-1' };
    assert.equal((await post(`${path}/findings/find-1/review`, review, created.ownerToken)).status, 201);
    // A conflicting outbox row forces rollback without changing the live state.
    const nextSeq = Number(docker('exec', name, 'psql', '-U', 'postgres', '-d', 'lir_test_async', '-At', '-c', `SELECT next_event_seq FROM lir_domain_incidents WHERE incident_id='${created.incidentId}'`).trim());
    docker('exec', name, 'psql', '-U', 'postgres', '-d', 'lir_test_async', '-c', `INSERT INTO lir_demo_outbox (incident_id,category,object_key,payload) VALUES ('${created.incidentId}','incident_event','${nextSeq}','{}')`);
    assert.equal((await post(`${path}/markers`, { incidentId: created.incidentId, label: 'rollback-marker', lat: 12, lon: 77 }, joined.participantToken)).status, 503);
    const before = await (await fetch(base + path, { headers: { authorization: `Bearer ${created.ownerToken}` } })).json();
    assert.doesNotMatch(JSON.stringify(before), /rollback-marker/);
    docker('exec', name, 'psql', '-U', 'postgres', '-d', 'lir_test_async', '-c', `DELETE FROM lir_demo_outbox WHERE incident_id='${created.incidentId}' AND category='incident_event' AND object_key='${nextSeq}'`);
    assert.equal((await post(`${path}/markers`, { incidentId: created.incidentId, label: 'recovered-marker', lat: 12, lon: 77 }, joined.participantToken)).status, 201);
    await service.close();
    service = createIncidentServer(env); address = await service.start(); base = `http://${address.host}:${address.port}`;
    const restored = await (await fetch(base + path, { headers: { authorization: `Bearer ${created.ownerToken}` } })).json();
    assert.match(JSON.stringify(restored), /recovered-marker/);
    assert.equal((await post(`${path}/findings/find-1/review`, review, created.ownerToken)).status, 200);
    const outbox = docker('exec', name, 'psql', '-U', 'postgres', '-d', 'lir_test_async', '-At', '-c', 'SELECT payload::text FROM lir_demo_outbox ORDER BY id');
    assert.doesNotMatch(outbox, /recovered-marker|Checked|isolated-test-only/);
    assert.ok(!outbox.includes(created.ownerToken));
    assert.equal((await post(`${path}/close`, {}, created.ownerToken)).status, 200);
    assert.equal((await fetch(base + path, { headers: { authorization: `Bearer ${joined.participantToken}` } })).status, 403);
    // A lost advisory-lock connection must not leave cached authorizations usable.
    docker('exec', name, 'psql', '-U', 'postgres', '-d', 'lir_test_async', '-c', 'SELECT pg_terminate_backend(pid) FROM pg_locks WHERE locktype=\'advisory\' AND objid=710825115');
    let health;
    for (let i=0; i<40; i++) { health = await fetch(`${base}/readyz`); if (health.status === 503) break; await sleep(100); }
    assert.equal(health.status, 503);
    assert.equal((await fetch(base + path, { headers: { authorization: `Bearer ${created.ownerToken}` } })).status, 503);
  } finally {
    if (competing) await competing.close();
    if (service) await service.close();
    if (owned) docker('rm', '-f', name);
  }
});
