import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createIncidentServer } from '../../incident-service/src/server.mjs';

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 20000, stdio: ['pipe', 'pipe', 'pipe'] });

test('incident service commits state and redacted outbox to isolated PostgreSQL and survives restart', { timeout: 90000 }, async () => {
  const name = `lir-incident-${randomBytes(8).toString('hex')}`;
  let owned = false, service, competingService;
  try {
    docker('run', '-d', '--rm', '--name', name, '-p', '127.0.0.1::5432', '-e', 'POSTGRES_PASSWORD=isolated-test-only', '-e', 'POSTGRES_DB=lir_test_integrated', 'postgis/postgis:16-3.4');
    owned = true;
    let ready = false;
    for (let i = 0; i < 60; i++) {
      try { if (docker('logs', name).includes('PostgreSQL init process complete')) { docker('exec', name, 'pg_isready', '-U', 'postgres'); ready = true; break; } } catch { /* still starting */ }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    assert.equal(ready, true);
    const port = Number(docker('port', name, '5432/tcp').trim().split(':').at(-1));
    const env = { INCIDENT_STORE_MODE: 'postgres', INCIDENT_PG_ALLOW_ISOLATED: '1', INCIDENT_PG_URL: `postgres://postgres:isolated-test-only@127.0.0.1:${port}/lir_test_integrated` };
    service = createIncidentServer(env);
    let address = await service.start();
    let base = `http://${address.host}:${address.port}`;
    const created = await (await fetch(`${base}/v1/incidents`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'DB test', ownerName: 'Owner' }) })).json();
    assert.ok(created.ownerToken);
    competingService = createIncidentServer(env);
    const competingAddress = await competingService.start();
    const competingBase = `http://${competingAddress.host}:${competingAddress.port}`;
    assert.equal((await fetch(`${competingBase}/v1/incidents/${created.incidentId}`, { headers: { authorization: `Bearer ${created.ownerToken}` } })).status, 200);
    const joinedResponse = await fetch(`${base}/v1/incidents/${created.incidentId}/join`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ inviteToken: created.inviteToken, participantName: 'Crew' }) });
    assert.equal(joinedResponse.status, 201);
    const conflicting = await fetch(`${competingBase}/v1/incidents`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Stale writer', ownerName: 'Owner' }) });
    assert.equal(conflicting.status, 503);
    await competingService.close(); competingService = null;
    const joined = await joinedResponse.json();
    const marker = await fetch(`${base}/v1/incidents/${created.incidentId}/markers`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${joined.participantToken}` }, body: JSON.stringify({ incidentId: created.incidentId, label: 'Synthetic marker', lat: 12, lon: 77, sourceTimestampUtcMs: Date.now() }) });
    assert.equal(marker.status, 201);
    await service.close();
    service = createIncidentServer(env);
    address = await service.start();
    base = `http://${address.host}:${address.port}`;
    const restored = await fetch(`${base}/v1/incidents/${created.incidentId}`, { headers: { authorization: `Bearer ${joined.participantToken}` } });
    assert.equal(restored.status, 200);
    assert.match(JSON.stringify(await restored.json()), /Synthetic marker/);
    const outbox = docker('exec', name, 'psql', '-U', 'postgres', '-d', 'lir_test_integrated', '-At', '-c', 'SELECT payload::text FROM lir_demo_outbox ORDER BY id');
    assert.match(outbox, /marker_added/);
    assert.doesNotMatch(outbox, /Synthetic marker|isolated-test-only/);
    assert.equal(outbox.includes(created.ownerToken), false);
    assert.equal(outbox.includes(created.inviteToken), false);
    assert.match(docker('exec', name, 'psql', '-U', 'postgres', '-d', 'lir_test_integrated', '-At', '-c', 'SELECT version FROM lir_demo_migrations ORDER BY version'), /^1\s+2\s*$/);
    await service.close(); service = null;
    docker('exec', name, 'psql', '-U', 'postgres', '-d', 'lir_test_integrated', '-c', 'ALTER TABLE lir_demo_outbox ALTER COLUMN incident_id DROP NOT NULL');
    service = createIncidentServer(env);
    await assert.rejects(service.start(), /postgres-store-failed/);
    await service.close(); service = null;
    docker('exec', name, 'psql', '-U', 'postgres', '-d', 'lir_test_integrated', '-c', 'ALTER TABLE lir_demo_outbox ALTER COLUMN incident_id SET NOT NULL');
    docker('exec', name, 'psql', '-U', 'postgres', '-d', 'lir_test_integrated', '-c', 'ALTER TABLE lir_demo_outbox DROP CONSTRAINT lir_demo_outbox_incident_id_category_object_key_key');
    service = createIncidentServer(env);
    await assert.rejects(service.start(), /postgres-store-failed/);
    await service.close(); service = null;
    docker('exec', name, 'psql', '-U', 'postgres', '-d', 'lir_test_integrated', '-c', 'ALTER TABLE lir_demo_outbox ADD UNIQUE (incident_id, category, object_key)');
    docker('exec', name, 'psql', '-U', 'postgres', '-d', 'lir_test_integrated', '-c', 'ALTER TABLE lir_demo_consumed ALTER COLUMN processed_at DROP DEFAULT');
    service = createIncidentServer(env);
    await assert.rejects(service.start(), /postgres-store-failed/);
    await service.close(); service = null;
    docker('exec', name, 'psql', '-U', 'postgres', '-d', 'lir_test_integrated', '-c', 'ALTER TABLE lir_demo_consumed ALTER COLUMN processed_at SET DEFAULT now()');
    docker('exec', name, 'psql', '-U', 'postgres', '-d', 'lir_test_integrated', '-c', 'ALTER TABLE lir_demo_outbox ALTER COLUMN id DROP IDENTITY');
    service = createIncidentServer(env);
    await assert.rejects(service.start(), /postgres-store-failed/);
    await service.close(); service = null;
    docker('exec', name, 'psql', '-U', 'postgres', '-d', 'lir_test_integrated', '-c', 'ALTER TABLE lir_demo_outbox ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY');
    docker('exec', name, 'psql', '-U', 'postgres', '-d', 'lir_test_integrated', '-c', "UPDATE lir_demo_migrations SET sha256='tampered' WHERE version=1");
    service = createIncidentServer(env);
    await assert.rejects(service.start(), /postgres-store-failed/);
  } finally {
    if (competingService) await competingService.close();
    if (service) await service.close();
    if (owned) docker('rm', '-f', name);
  }
});
