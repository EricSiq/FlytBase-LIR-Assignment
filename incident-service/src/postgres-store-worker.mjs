import pg from 'pg';
import { isDeepStrictEqual } from 'node:util';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

// Synchronous manager adapter runs this short-lived worker with data on stdin.
// Database URL is passed in the environment, never in command arguments or logs.
let input = '';
for await (const chunk of process.stdin) { input += chunk; if (input.length > 20_000_000) process.exit(1); }
const request = JSON.parse(input);
const client = new pg.Client({ connectionString: process.env.LIR_PG_URL, connectionTimeoutMillis: 4000, statement_timeout: 4000 });
await client.connect();
try {
  if (request.op === 'init') {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(710825113)');
    await client.query('CREATE TABLE IF NOT EXISTS lir_demo_migrations (version integer PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())');
    for (const [version, filename] of [[1, '001_demo_store.sql'], [2, '002_quarantine.sql']]) {
      const migration = readFileSync(new URL(`../migrations/${filename}`, import.meta.url));
      const digest = createHash('sha256').update(migration).digest('hex');
      const existing = (await client.query('SELECT sha256 FROM lir_demo_migrations WHERE version=$1', [version])).rows[0];
      if (existing && existing.sha256 !== digest) throw new Error('migration-checksum-mismatch');
      if (!existing) {
        // Existing unversioned tables may be adopted; required shape is checked below.
        await client.query(migration.toString('utf8'));
        await client.query('INSERT INTO lir_demo_migrations (version, sha256) VALUES ($1,$2)', [version, digest]);
      }
    }
    await assertDemoSchema(client);
    await client.query('COMMIT');
    const row = (await client.query('SELECT revision, state FROM lir_demo_state WHERE id=1')).rows[0];
    console.log(JSON.stringify({ revision: Number(row.revision), state: row.state }));
  } else if (request.op === 'save') {
    await client.query('BEGIN');
    const old = (await client.query('SELECT revision, state FROM lir_demo_state WHERE id=1 FOR UPDATE')).rows[0];
    if (Number(old.revision) !== request.revision) throw new Error('revision-conflict');
    const before = old.state.incidents ?? {};
    const after = request.state.incidents ?? {};
    for (const [id, inc] of Object.entries(after)) {
      const prior = before[id];
      if (!prior) await insert(id, 'incident_created', id);
      const events = inc.events ?? [], previous = prior?.events ?? [];
      if (events.length < previous.length || previous.some((item, i) => !isDeepStrictEqual(item, events[i]))) throw new Error('event-history-changed');
      for (const event of events.slice(previous.length)) await insert(id, 'incident_event', String(event.seq), { eventType: event.kind, incidentSeq: event.seq });
      const prevFindings = prior?.findings ?? [];
      for (const record of inc.findings ?? []) {
        const previousFinding = prevFindings.find((item) => item.finding?.findingId === record.finding?.findingId);
        if (!previousFinding) await insert(id, 'finding_recorded', record.finding.findingId);
        const priorReviews = new Set((previousFinding?.humanReviews ?? []).map((review) => review.reviewId));
        for (const review of record.humanReviews ?? []) if (!priorReviews.has(review.reviewId)) await insert(id, 'review_recorded', review.reviewId);
      }
    }
    await client.query('UPDATE lir_demo_state SET revision=revision+1, state=$1::jsonb WHERE id=1', [JSON.stringify(request.state)]);
    await client.query('COMMIT');
    console.log(JSON.stringify({ revision: request.revision + 1 }));
  } else throw new Error('invalid-operation');
} catch (error) {
  try { await client.query('ROLLBACK'); } catch { /* connection may have failed */ }
  process.exitCode = 1;
} finally { await client.end(); }

async function insert(incidentId, category, objectKey, fields = {}) {
  const traceparent = typeof request.traceparent === 'string' && /^00-(?!0{32})[a-f0-9]{32}-(?!0{16})[a-f0-9]{16}-01$/.test(request.traceparent) ? request.traceparent : null;
  const payload = { schemaVersion: 1, incidentId, category, objectKey, ...fields, ...(traceparent ? { traceparent } : {}) };
  await client.query('INSERT INTO lir_demo_outbox (incident_id, category, object_key, payload) VALUES ($1,$2,$3,$4::jsonb)', [incidentId, category, objectKey, JSON.stringify(payload)]);
}

// Check required columns and keys even when adopting pre-existing tables or reopening
// a database whose migration record still matches. Extra columns are tolerated.
async function assertDemoSchema(db) {
  const required = {
    lir_demo_state: { id: ['integer', true], revision: ['bigint', true], state: ['jsonb', true] },
    lir_demo_outbox: { id: ['bigint', true], incident_id: ['text', true], category: ['text', true], object_key: ['text', true], payload: ['jsonb', true], published_at: ['timestamp with time zone', false] },
    lir_demo_consumed: { consumer_id: ['text', true], outbox_id: ['bigint', true], processed_at: ['timestamp with time zone', true] },
    lir_demo_audit: { consumer_id: ['text', true], outbox_id: ['bigint', true], incident_id: ['text', true], payload: ['jsonb', true] },
    lir_demo_quarantine: { consumer_id: ['text', true], topic: ['text', true], partition_id: ['integer', true], message_offset: ['bigint', true], reason: ['text', true], payload_sha256: ['text', true], recorded_at: ['timestamp with time zone', true] },
  };
  const columns = (await db.query(`SELECT table_name, column_name, data_type, is_nullable, is_identity, column_default FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = ANY($1::text[])`, [Object.keys(required)])).rows;
  for (const [table, fields] of Object.entries(required)) {
    for (const [name, [type, notNull]] of Object.entries(fields)) {
      const actual = columns.find((column) => column.table_name === table && column.column_name === name);
      if (!actual || actual.data_type !== type || actual.is_nullable !== (notNull ? 'NO' : 'YES')) throw new Error('demo-schema-incompatible');
    }
  }
  const outboxId = columns.find((column) => column.table_name === 'lir_demo_outbox' && column.column_name === 'id');
  const processedAt = columns.find((column) => column.table_name === 'lir_demo_consumed' && column.column_name === 'processed_at');
  const quarantinedAt = columns.find((column) => column.table_name === 'lir_demo_quarantine' && column.column_name === 'recorded_at');
  if (outboxId.is_identity !== 'YES' || !processedAt.column_default || !quarantinedAt.column_default) throw new Error('demo-schema-incompatible');
  const constraints = (await db.query(`SELECT t.relname AS table_name, c.contype AS kind,
      array_agg(a.attname::text ORDER BY k.ordinality) AS columns
    FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace
    CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ordinality)
    JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=k.attnum
    WHERE n.nspname=current_schema() AND c.contype IN ('p','u') AND t.relname = ANY($1::text[])
    GROUP BY t.relname,c.oid,c.contype`, [Object.keys(required)])).rows;
  const keys = [
    ['lir_demo_state', 'p', ['id']], ['lir_demo_outbox', 'p', ['id']],
    ['lir_demo_outbox', 'u', ['incident_id', 'category', 'object_key']],
    ['lir_demo_consumed', 'p', ['consumer_id', 'outbox_id']], ['lir_demo_audit', 'p', ['consumer_id', 'outbox_id']],
    ['lir_demo_quarantine', 'p', ['consumer_id', 'topic', 'partition_id', 'message_offset']],
  ];
  if (keys.some(([table, kind, names]) => !constraints.some((item) => item.table_name === table && item.kind === kind && isDeepStrictEqual(item.columns, names)))) throw new Error('demo-schema-incompatible');
}
