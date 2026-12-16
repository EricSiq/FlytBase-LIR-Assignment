import test from 'node:test';
import assert from 'node:assert/strict';
import { createPostgresDomainStore } from '../src/postgres-domain-store.mjs';

const url = 'postgres://demo:demo@127.0.0.1:5432/lir_test_domain';

// This verifies transaction orchestration, not PostgreSQL SQL semantics or concurrency.
function fakePool({ failOn = '', row = { revision: '0', next_event_seq: '1' }, review = null } = {}) {
  const calls = [];
  return { calls, async connect() { return {
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (failOn && sql.includes(failOn)) throw new Error('injected-failure');
      if (sql.startsWith('SELECT revision')) return { rows: row ? [row] : [] };
      if (sql.startsWith('SELECT finding_id')) return { rows: review ? [review] : [] };
      return { rows: [], rowCount: 1 };
    },
    release() { calls.push({ sql: 'RELEASE' }); },
  }; } };
}

test('domain event and redacted outbox event are committed in one transaction', async () => {
  const pool = fakePool();
  const store = createPostgresDomainStore({ pool, connectionString: url });
  assert.deepEqual(await store.appendEvent({ incidentId: 'inc-1', expectedRevision: 0, eventId: 'evt-1', event: { secret: 'private' }, incident: { ownerToken: 'secret' } }), { revision: 1, seq: 1 });
  assert.deepEqual(pool.calls.map((item) => item.sql.split(' ')[0]), ['BEGIN', 'SELECT', 'INSERT', 'UPDATE', 'INSERT', 'COMMIT', 'RELEASE']);
  const outbox = pool.calls.find((item) => item.sql.includes('lir_demo_outbox'));
  assert.deepEqual(JSON.parse(outbox.params[3]), { schemaVersion: 1, incidentId: 'inc-1', category: 'incident_event', objectKey: '1', incidentSeq: 1 });
  assert.doesNotMatch(outbox.params[3], /private|secret|ownerToken/);
});

test('failed outbox insertion and stale revisions roll back', async () => {
  const pool = fakePool({ failOn: 'lir_demo_outbox' });
  const store = createPostgresDomainStore({ pool, connectionString: url });
  await assert.rejects(store.createIncident('inc-1', { title: 'demo' }), /injected-failure/);
  assert.deepEqual(pool.calls.map((item) => item.sql.split(' ')[0]), ['BEGIN', 'INSERT', 'INSERT', 'ROLLBACK', 'RELEASE']);
  const stale = fakePool({ row: { revision: '2', next_event_seq: '3' } });
  const other = createPostgresDomainStore({ pool: stale, connectionString: url });
  await assert.rejects(other.appendEvent({ incidentId: 'inc-1', expectedRevision: 1, eventId: 'evt-1', event: {}, incident: {} }), /revision-conflict/);
  assert.ok(stale.calls.some(({ sql }) => sql === 'ROLLBACK'));
  assert.ok(!stale.calls.some(({ sql }) => sql.startsWith('INSERT')));
});

test('identical review retries do not write another event after revision changes', async () => {
  const pool = fakePool({ row: { revision: '4', next_event_seq: '2' }, review: { finding_id: 'f-1', same: true } });
  const store = createPostgresDomainStore({ pool, connectionString: url });
  assert.deepEqual(await store.recordReview({ incidentId: 'inc-1', expectedRevision: 1, findingId: 'f-1', reviewId: 'r-1', review: { note: 'checked' } }), { revision: 4, duplicate: true });
  assert.ok(!pool.calls.some(({ sql }) => sql.startsWith('INSERT')));
  const conflictPool = fakePool({ review: { finding_id: 'f-1', same: false } });
  const conflict = createPostgresDomainStore({ pool: conflictPool, connectionString: url });
  await assert.rejects(conflict.recordReview({ incidentId: 'inc-1', expectedRevision: 0, findingId: 'f-1', reviewId: 'r-1', review: {} }), /review-id-conflict/);
  assert.ok(conflictPool.calls.some(({ sql }) => sql === 'ROLLBACK'));
});

test('rejects invalid identifiers, unsafe revisions and non-isolated databases', async () => {
  assert.throws(() => createPostgresDomainStore({ pool: fakePool(), connectionString: 'postgres://remote.example/db' }), /invalid-isolated/);
  const pool = fakePool();
  const store = createPostgresDomainStore({ pool, connectionString: url });
  await assert.rejects(store.createIncident('../bad', {}), /invalid-domain-id/);
  await assert.rejects(store.recordFinding({ incidentId: 'i', expectedRevision: Number.MAX_SAFE_INTEGER, findingId: 'f', finding: {} }), /invalid-domain-revision/);
  assert.equal(pool.calls.length, 0);
});
