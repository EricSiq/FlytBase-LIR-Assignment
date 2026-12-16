import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { createIncidentServer } from '../../incident-service/src/server.mjs';
import { createDemoStreaming } from '../../incident-service/src/outbox-stream.mjs';
import { getDemoSpans } from '../../incident-service/src/telemetry.mjs';
import { createPostgresDomainStore, migratePostgresDomainStore } from '../../incident-service/src/postgres-domain-store.mjs';

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 25000, stdio: ['pipe', 'pipe', 'pipe'] });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const { Kafka, logLevel } = createRequire(new URL('../../incident-service/package.json', import.meta.url))('kafkajs');
const { Pool } = createRequire(new URL('../../incident-service/package.json', import.meta.url))('pg');
async function freePort() { const s = createServer(); await new Promise((resolve) => s.listen(0, '127.0.0.1', resolve)); const port = s.address().port; await new Promise((resolve) => s.close(resolve)); return port; }

test('Kafka relay and durable consumer recover after restarts without duplicating audit rows', { timeout: 180000 }, async () => {
  const suffix = randomBytes(8).toString('hex');
  const pgName = `lir-kafka-pg-${suffix}`, kafkaName = `lir-kafka-broker-${suffix}`;
  let pgOwned = false, kafkaOwned = false, kafkaPaused = false, service, stream, domainPool;
  try {
    docker('run', '-d', '--rm', '--name', pgName, '-p', '127.0.0.1::5432', '-e', 'POSTGRES_PASSWORD=isolated-test-only', '-e', 'POSTGRES_DB=lir_test_kafka', 'postgis/postgis:16-3.4'); pgOwned = true;
    const kafkaPort = await freePort();
    docker('run', '-d', '--rm', '--name', kafkaName, '-p', `127.0.0.1:${kafkaPort}:9092`,
      '-e', 'KAFKA_NODE_ID=1', '-e', 'KAFKA_PROCESS_ROLES=broker,controller', '-e', 'KAFKA_LISTENERS=PLAINTEXT://:9092,CONTROLLER://:9093',
      '-e', `KAFKA_ADVERTISED_LISTENERS=PLAINTEXT://127.0.0.1:${kafkaPort}`, '-e', 'KAFKA_CONTROLLER_LISTENER_NAMES=CONTROLLER',
      '-e', 'KAFKA_LISTENER_SECURITY_PROTOCOL_MAP=CONTROLLER:PLAINTEXT,PLAINTEXT:PLAINTEXT', '-e', 'KAFKA_CONTROLLER_QUORUM_VOTERS=1@localhost:9093',
      '-e', 'KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR=1', '-e', 'KAFKA_TRANSACTION_STATE_LOG_REPLICATION_FACTOR=1', '-e', 'KAFKA_TRANSACTION_STATE_LOG_MIN_ISR=1', '-e', 'KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS=0',
      'apache/kafka:3.9.1'); kafkaOwned = true;
    let pgReady = false;
    for (let i=0; i<100; i++) { try { if (docker('logs', pgName).includes('PostgreSQL init process complete')) { pgReady = true; break; } } catch {} await sleep(250); }
    assert.equal(pgReady, true);
    const pgPort = Number(docker('port', pgName, '5432/tcp').trim().split(':').at(-1));
    const postgresUrl = `postgres://postgres:isolated-test-only@127.0.0.1:${pgPort}/lir_test_kafka`;
    service = createIncidentServer({ INCIDENT_STORE_MODE: 'postgres', INCIDENT_PG_ALLOW_ISOLATED: '1', INCIDENT_PG_URL: postgresUrl });
    const address = await service.start();
    const base = `http://${address.host}:${address.port}`;
    const created = await (await fetch(`${base}/v1/incidents`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Kafka demo', ownerName: 'Owner' }) })).json();
    assert.ok(created.incidentId);
    stream = createDemoStreaming({ postgresUrl, broker: `127.0.0.1:${kafkaPort}` });
    let connected = false;
    for (let i=0; i<30; i++) { try { await stream.connect(); connected = true; break; } catch { await sleep(1000); } }
    assert.equal(connected, true, 'Kafka did not become available');
    assert.ok(await stream.relayOnce());
    const backlog = await stream.backlog(created.incidentId);
    assert.equal(backlog.publishedAwaitingConsumer, 1);
    assert.ok(backlog.oldestPublishedAt instanceof Date);
    await stream.startConsumer();
    for (let i=0; i<40 && (await stream.status(created.incidentId)).consumed < 1; i++) await sleep(250);
    assert.deepEqual(await stream.status(created.incidentId), { total: 1, pending: 0, consumed: 1 });
    domainPool = new Pool({ connectionString: postgresUrl });
    await migratePostgresDomainStore({ pool: domainPool, connectionString: postgresUrl });
    const domain = createPostgresDomainStore({ pool: domainPool, connectionString: postgresUrl });
    await domain.createIncident('inc-domain-fixture', { title: 'private-domain-title' });
    await domain.appendEvent({ incidentId: 'inc-domain-fixture', expectedRevision: 0, eventId: 'evt-domain', event: { kind: 'marker' }, incident: { title: 'private-domain-title' } });
    assert.ok(await stream.relayOnce());
    assert.ok(await stream.relayOnce());
    for (let i=0; i<40 && (await stream.status('inc-domain-fixture')).consumed < 2; i++) await sleep(250);
    assert.deepEqual(await stream.status('inc-domain-fixture'), { total: 2, pending: 0, consumed: 2 });
    assert.doesNotMatch(JSON.stringify(await stream.recentAudit('inc-domain-fixture')), /private-domain-title/);
    const adversary = new Kafka({ brokers: [`127.0.0.1:${kafkaPort}`], logLevel: logLevel.NOTHING }).producer();
    await adversary.connect();
    try {
      await adversary.send({ topic: 'lir.demo.events.v1', messages: [{ key: created.incidentId, value: 'PRIVATE-POISON-NOT-JSON' }, { key: created.incidentId, value: JSON.stringify({ outboxId: '999999999', incidentId: created.incidentId }) }] });
    } finally { await adversary.disconnect(); }
    let quarantine = '';
    for (let i=0; i<40; i++) {
      quarantine = docker('exec', pgName, 'psql', '-U', 'postgres', '-d', 'lir_test_kafka', '-At', '-c', "SELECT reason || ':' || payload_sha256 FROM lir_demo_quarantine ORDER BY message_offset");
      if (quarantine.trim().split('\n').filter(Boolean).length === 2) break;
      await sleep(250);
    }
    assert.match(quarantine, /invalid-envelope:[a-f0-9]{64}/);
    assert.match(quarantine, /unrecognized-event:[a-f0-9]{64}/);
    assert.doesNotMatch(quarantine, /PRIVATE-POISON/);
    // Simulate a crash after Kafka accepts a message but before publication is recorded.
    docker('exec', pgName, 'psql', '-U', 'postgres', '-d', 'lir_test_kafka', '-v', 'ON_ERROR_STOP=1', '-c', 'UPDATE lir_demo_outbox SET published_at=NULL WHERE id=(SELECT min(id) FROM lir_demo_outbox)');
    assert.ok(await stream.relayOnce());
    docker('pause', kafkaName); kafkaPaused = true;
    const join = await fetch(`${base}/v1/incidents/${created.incidentId}/join`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ inviteToken: created.inviteToken, participantName: 'Crew' }) });
    assert.equal(join.status, 201);
    assert.equal((await stream.status(created.incidentId)).pending, 1);
    await assert.rejects(stream.relayOnce());
    assert.equal((await stream.status(created.incidentId)).pending, 1);
    docker('unpause', kafkaName); kafkaPaused = false;
    let relayed = false;
    for (let i = 0; i < 15; i++) { try { if (await stream.relayOnce()) { relayed = true; break; } } catch {} await sleep(1000); }
    assert.equal(relayed, true, 'committed outbox event did not recover');
    await stream.close(); stream = null;
    stream = createDemoStreaming({ postgresUrl, broker: `127.0.0.1:${kafkaPort}` });
    await stream.connect(); await stream.startConsumer();
    for (let i=0; i<40 && (await stream.status(created.incidentId)).consumed < 2; i++) await sleep(250);
    assert.deepEqual(await stream.status(created.incidentId), { total: 2, pending: 0, consumed: 2 });
    assert.equal(await stream.relayOnce(), null);
    await stream.close(); stream = null;
    await service.close();
    const managedStreams = [];
    service = createIncidentServer({ INCIDENT_STORE_MODE: 'postgres', INCIDENT_PG_ALLOW_ISOLATED: '1', INCIDENT_PG_URL: postgresUrl, INCIDENT_KAFKA_BROKER: `127.0.0.1:${kafkaPort}` }, { streamingFactory: (options) => { const instance = createDemoStreaming(options); managedStreams.push(instance); return instance; } });
    const restarted = await service.start();
    const restartedBase = `http://${restarted.host}:${restarted.port}`;
    const nextResponse = await fetch(`${restartedBase}/v1/incidents`, { method: 'POST', headers: { 'content-type': 'application/json', traceparent: 'attacker-controlled' }, body: JSON.stringify({ title: 'Service relay', ownerName: 'Owner' }) });
    const traceparent = nextResponse.headers.get('traceparent');
    assert.match(traceparent, /^00-[a-f0-9]{32}-[a-f0-9]{16}-01$/);
    const next = await nextResponse.json();
    const statusUrl = `${restartedBase}/v1/incidents/${next.incidentId}/audit-stream-status`;
    assert.equal((await fetch(statusUrl)).status, 401);
    let status;
    for (let i=0; i<80; i++) {
      const response = await fetch(statusUrl, { headers: { authorization: `Bearer ${next.ownerToken}` } });
      status = await response.json();
      if (status.counts?.consumed === 1) break;
      await sleep(250);
    }
    assert.equal(status.relayStatus, 'relay-operational');
    assert.equal(status.components.auditConsumer, 'joined-unverified');
    assert.deepEqual(status.counts, { total: 1, pending: 0, consumed: 1 });
    assert.deepEqual(status.backlog, { publishedAwaitingConsumer: 0, oldestPublishedAt: null });
    assert.equal(status.recentAudit.length, 1);
    assert.equal(status.recentAudit[0].category, 'incident_created');
    assert.equal(status.recentAudit[0].traceparent, traceparent);
    const traceId = traceparent.slice(3, 35);
    const traced = getDemoSpans().filter((span) => span.traceId === traceId);
    for (const name of ['incident.request', 'incident.persist', 'outbox.relay', 'audit.consume']) assert.ok(traced.some((span) => span.name === name), `missing ${name} span`);
    const relay = traced.find((span) => span.name === 'outbox.relay');
    assert.equal(traced.find((span) => span.name === 'audit.consume').parentSpanId, relay.spanId);
    assert.doesNotMatch(JSON.stringify(traced), /Owner|attacker-controlled|incidentId|token/i);
    assert.equal(Object.hasOwn(status.recentAudit[0], 'incidentId'), false);
    assert.equal(Object.hasOwn(status.recentAudit[0], 'objectKey'), false);
    assert.equal((await fetch(statusUrl, { headers: { authorization: `Bearer ${created.ownerToken}` } })).status, 403);
    const participant = await (await fetch(`${restartedBase}/v1/incidents/${next.incidentId}/join`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ inviteToken: next.inviteToken, participantName: 'Audit scope test' }) })).json();
    assert.ok(participant.participantToken);
    assert.equal((await fetch(statusUrl, { headers: { authorization: `Bearer ${participant.participantToken}` } })).status, 403);
    // Stop the actual managed consumer; the service must recreate it and consume new work.
    await managedStreams.at(-1).stopConsumer();
    const previousCount = managedStreams.length;
    for (let i=0; i<80 && managedStreams.length === previousCount; i++) await sleep(250);
    assert.ok(managedStreams.length > previousCount, 'stopped consumer was not recreated');
    const recoveryResponse = await fetch(`${restartedBase}/v1/incidents`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Stopped consumer recovery', ownerName: 'Owner' }) });
    const recoveryIncident = await recoveryResponse.json();
    let recovered;
    for (let i=0; i<100; i++) {
      recovered = await (await fetch(`${restartedBase}/v1/incidents/${recoveryIncident.incidentId}/audit-stream-status`, { headers: { authorization: `Bearer ${recoveryIncident.ownerToken}` } })).json();
      if (recovered.counts?.consumed === 1) break;
      await sleep(250);
    }
    assert.deepEqual(recovered.counts, { total: 1, pending: 0, consumed: 1 });
    // A full quarantine must be visible and must not advance past the poison record.
    docker('exec', pgName, 'psql', '-U', 'postgres', '-d', 'lir_test_kafka', '-v', 'ON_ERROR_STOP=1', '-c', "INSERT INTO lir_demo_quarantine (consumer_id,topic,partition_id,message_offset,reason,payload_sha256) SELECT 'cap-fixture','fixture',0,n,'invalid-envelope',repeat('a',64) FROM generate_series(1,998) n");
    const poison = new Kafka({ brokers: [`127.0.0.1:${kafkaPort}`], logLevel: logLevel.NOTHING }).producer();
    await poison.connect();
    try { await poison.send({ topic: 'lir.demo.events.v1', messages: [{ key: next.incidentId, value: 'CAP-POISON' }] }); }
    finally { await poison.disconnect(); }
    let blocked;
    for (let i=0; i<100; i++) {
      blocked = await (await fetch(statusUrl, { headers: { authorization: `Bearer ${next.ownerToken}` } })).json();
      if (blocked.relayStatus === 'quarantine-full') break;
      await sleep(250);
    }
    assert.equal(blocked.relayStatus, 'quarantine-full');
    assert.equal(docker('exec', pgName, 'psql', '-U', 'postgres', '-d', 'lir_test_kafka', '-At', '-c', 'SELECT count(*) FROM lir_demo_quarantine').trim(), '1000');
    docker('exec', pgName, 'psql', '-U', 'postgres', '-d', 'lir_test_kafka', '-v', 'ON_ERROR_STOP=1', '-c', "DELETE FROM lir_demo_quarantine WHERE consumer_id='cap-fixture'");
    let poisonRecorded = false;
    for (let i=0; i<120; i++) {
      poisonRecorded = docker('exec', pgName, 'psql', '-U', 'postgres', '-d', 'lir_test_kafka', '-At', '-c', 'SELECT count(*) FROM lir_demo_quarantine').trim() === '3';
      if (poisonRecorded) break;
      await sleep(250);
    }
    assert.equal(poisonRecorded, true, 'poison message did not recover after capacity was restored');
  } finally {
    if (kafkaPaused) docker('unpause', kafkaName);
    if (stream) await stream.close();
    if (service) await service.close();
    if (domainPool) await domainPool.end();
    if (kafkaOwned) docker('rm', '-f', kafkaName);
    if (pgOwned) docker('rm', '-f', pgName);
  }
});
