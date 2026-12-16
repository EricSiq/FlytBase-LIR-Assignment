import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createPostgresDomainStore, migratePostgresDomainStore } from '../../incident-service/src/postgres-domain-store.mjs';

const { Pool } = createRequire(new URL('../../incident-service/package.json', import.meta.url))('pg');
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 25000, stdio: ['ignore', 'pipe', 'pipe'] });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('normalized domain transactions isolate revisions, roll back and persist', { timeout: 90000 }, async () => {
  const name = `lir-domain-pg-${randomBytes(8).toString('hex')}`;
  let owned = false, pool;
  try {
    docker('run', '-d', '--rm', '--name', name, '-p', '127.0.0.1::5432', '-e', 'POSTGRES_PASSWORD=isolated-test-only', '-e', 'POSTGRES_DB=lir_test_domain', 'postgis/postgis:16-3.4');
    owned = true;
    let ready = false;
    for (let i = 0; i < 100; i++) {
      try { if (docker('logs', name).includes('PostgreSQL init process complete')) { ready = true; break; } } catch {}
      await sleep(250);
    }
    assert.equal(ready, true, 'Postgres did not become ready');
    const port = Number(docker('port', name, '5432/tcp').trim().split(':').at(-1));
    const connectionString = `postgres://postgres:isolated-test-only@127.0.0.1:${port}/lir_test_domain`;
    pool = new Pool({ connectionString });
    for (const migration of ['001_demo_store.sql']) {
      await pool.query(await readFile(new URL(`../../incident-service/migrations/${migration}`, import.meta.url), 'utf8'));
    }
    assert.deepEqual(await migratePostgresDomainStore({ pool, connectionString }), { version: 3, applied: true });
    assert.deepEqual(await migratePostgresDomainStore({ pool, connectionString }), { version: 3, applied: false });
    const store = createPostgresDomainStore({ pool, connectionString });
    await store.createIncident('inc-1', { title: 'private title' });
    const append = (id) => store.appendEvent({ incidentId: 'inc-1', expectedRevision: 0, eventId: id, event: { kind: 'marker' }, incident: { title: 'private title' } });
    const simultaneous = await Promise.allSettled([append('evt-1'), append('evt-2')]);
    assert.equal(simultaneous.filter((r) => r.status === 'fulfilled').length, 1);
    assert.match(simultaneous.find((r) => r.status === 'rejected').reason.message, /revision-conflict/);
    assert.deepEqual((await pool.query('SELECT seq::int FROM lir_domain_events')).rows, [{ seq: 1 }]);
    const storedEvent = (await pool.query('SELECT document FROM lir_domain_events')).rows[0].document;
    assert.equal(storedEvent.incidentId, 'inc-1');
    assert.equal(storedEvent.seq, 1);
    assert.match(storedEvent.eventId, /^evt-[12]$/);
    await store.recordFinding({ incidentId: 'inc-1', expectedRevision: 1, findingId: 'f-1', finding: { verdict: 'FAIL' } });
    const review = { incidentId: 'inc-1', expectedRevision: 2, findingId: 'f-1', reviewId: 'r-1', review: { note: 'private note' } };
    assert.deepEqual(await store.recordReview(review), { revision: 3, duplicate: false });
    assert.deepEqual(await store.recordReview(review), { revision: 3, duplicate: true });
    await assert.rejects(store.recordReview({ ...review, review: { note: 'different' } }), /review-id-conflict/);
    // An outbox uniqueness error must roll back the newly inserted domain event.
    await pool.query("INSERT INTO lir_demo_outbox (incident_id,category,object_key,payload) VALUES ('inc-1','incident_event','2','{}')");
    await assert.rejects(store.appendEvent({ incidentId: 'inc-1', expectedRevision: 3, eventId: 'evt-3', event: {}, incident: {} }));
    assert.deepEqual((await pool.query('SELECT revision::int, next_event_seq::int FROM lir_domain_incidents WHERE incident_id=$1', ['inc-1'])).rows[0], { revision: 3, next_event_seq: 2 });
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM lir_domain_events')).rows[0].n, 1);
    assert.doesNotMatch(JSON.stringify((await pool.query('SELECT payload FROM lir_demo_outbox')).rows), /private title|private note/);
    await pool.end(); pool = new Pool({ connectionString });
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM lir_domain_reviews')).rows[0].n, 1);
    const reopened = createPostgresDomainStore({ pool, connectionString });
    const restored = await reopened.readIncident('inc-1');
    assert.equal(restored.revision, 3);
    assert.equal(restored.events.length, 1);
    assert.equal(restored.findings.length, 1);
    assert.equal(restored.reviews.length, 1);
    assert.equal(await reopened.readIncident('absent'), null);
    await pool.query("UPDATE lir_demo_migrations SET sha256='tampered' WHERE version=3");
    await assert.rejects(migratePostgresDomainStore({ pool, connectionString }), /migration-checksum-mismatch/);
  } finally {
    if (pool) await pool.end();
    if (owned) docker('rm', '-f', name);
  }
});
