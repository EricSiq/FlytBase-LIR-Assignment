import { validateIsolatedPostgresUrl } from './postgres-store.mjs';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { currentRequestTrace } from './request-trace.mjs';
import { startDemoSpan } from './telemetry.mjs';

// This repository is a migration building block, not yet the incident manager's store.
// The caller owns the pool and applies the versioned migration explicitly.
const ID = /^[A-Za-z0-9._-]{1,80}$/;
const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024;

function identifier(value) {
  if (typeof value !== 'string' || !ID.test(value)) throw new Error('invalid-domain-id');
  return value;
}

function document(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid-domain-document');
  const text = JSON.stringify(value);
  if (Buffer.byteLength(text) > MAX_DOCUMENT_BYTES) throw new Error('domain-document-too-large');
  return text;
}

function revision(value) {
  if (!Number.isSafeInteger(value) || value < 0 || value === Number.MAX_SAFE_INTEGER) throw new Error('invalid-domain-revision');
  return value;
}

// Explicit invocation only: no snapshot data is copied or changed.
export async function migratePostgresDomainStore({ pool, connectionString }) {
  validateIsolatedPostgresUrl(connectionString);
  const migration = await readFile(new URL('../migrations/003_domain_store.sql', import.meta.url));
  const digest = createHash('sha256').update(migration).digest('hex');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(710825113)');
    await client.query('CREATE TABLE IF NOT EXISTS lir_demo_migrations (version integer PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())');
    if (!(await client.query("SELECT to_regclass('lir_demo_outbox') AS name")).rows[0]?.name) throw new Error('demo-outbox-migration-required');
    const existing = (await client.query('SELECT sha256 FROM lir_demo_migrations WHERE version=$1', [3])).rows[0];
    if (existing && existing.sha256 !== digest) throw new Error('migration-checksum-mismatch');
    if (!existing) {
      await client.query(migration.toString('utf8'));
      await client.query('INSERT INTO lir_demo_migrations (version,sha256) VALUES ($1,$2)', [3, digest]);
    }
    await client.query('COMMIT');
    return { version: 3, applied: !existing };
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  } finally { client.release(); }
}

export function createPostgresDomainStore({ pool, connectionString }) {
  validateIsolatedPostgresUrl(connectionString);
  if (!pool || typeof pool.connect !== 'function') throw new Error('invalid-domain-pool');

  async function transaction(fn) {
    const client = await pool.connect();
    const span = startDemoSpan('incident.persist', currentRequestTrace());
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch { /* preserve the original error */ }
      throw error;
    } finally { client.release(); span.end(); }
  }

  async function emit(client, incidentId, category, objectKey, fields = {}) {
    // Never propagate domain documents, evidence, user-provided text, or credentials.
    const traceparent = currentRequestTrace();
    const payload = { schemaVersion: 1, incidentId, category, objectKey, ...fields,
      ...(typeof traceparent === 'string' && /^00-(?!0{32})[a-f0-9]{32}-(?!0{16})[a-f0-9]{16}-01$/.test(traceparent) ? { traceparent } : {}) };
    await client.query('INSERT INTO lir_demo_outbox (incident_id,category,object_key,payload) VALUES ($1,$2,$3,$4::jsonb)',
      [incidentId, category, objectKey, JSON.stringify(payload)]);
  }

  async function lock(client, incidentId, expectedRevision, allowStale = false) {
    const row = (await client.query('SELECT revision, next_event_seq FROM lir_domain_incidents WHERE incident_id=$1 FOR UPDATE', [incidentId])).rows[0];
    if (!row) throw new Error('incident-not-found');
    if (!allowStale && String(row.revision) !== String(expectedRevision)) throw new Error('revision-conflict');
    return row;
  }

  async function createIncident(incidentId, data) {
    identifier(incidentId); const raw = document(data);
    return transaction(async (client) => {
      await client.query('INSERT INTO lir_domain_incidents (incident_id,document) VALUES ($1,$2::jsonb)', [incidentId, raw]);
      await emit(client, incidentId, 'incident_created', incidentId);
      return { revision: 0 };
    });
  }

  async function appendEvent({ incidentId, expectedRevision, eventId, event, incident }) {
    identifier(incidentId); identifier(eventId); revision(expectedRevision);
    document(event); const incidentRaw = document(incident);
    return transaction(async (client) => {
      const row = await lock(client, incidentId, expectedRevision);
      const seq = Number(row.next_event_seq);
      if (!Number.isSafeInteger(seq) || seq < 1) throw new Error('domain-sequence-overflow');
      const eventRaw = document({ ...event, incidentId, eventId, seq });
      await client.query('INSERT INTO lir_domain_events (incident_id,seq,event_id,document) VALUES ($1,$2,$3,$4::jsonb)', [incidentId, seq, eventId, eventRaw]);
      await client.query('UPDATE lir_domain_incidents SET revision=revision+1,next_event_seq=next_event_seq+1,document=$2::jsonb WHERE incident_id=$1', [incidentId, incidentRaw]);
      await emit(client, incidentId, 'incident_event', String(seq), { incidentSeq: seq });
      return { revision: expectedRevision + 1, seq };
    });
  }

  async function recordFinding({ incidentId, expectedRevision, findingId, finding }) {
    identifier(incidentId); identifier(findingId); revision(expectedRevision); const raw = document(finding);
    return transaction(async (client) => {
      await lock(client, incidentId, expectedRevision);
      await client.query('INSERT INTO lir_domain_findings (incident_id,finding_id,document) VALUES ($1,$2,$3::jsonb)', [incidentId, findingId, raw]);
      await client.query('UPDATE lir_domain_incidents SET revision=revision+1 WHERE incident_id=$1', [incidentId]);
      await emit(client, incidentId, 'finding_recorded', findingId);
      return { revision: expectedRevision + 1 };
    });
  }

  async function recordReview({ incidentId, expectedRevision, findingId, reviewId, review }) {
    identifier(incidentId); identifier(findingId); identifier(reviewId); revision(expectedRevision); const raw = document(review);
    return transaction(async (client) => {
      const row = await lock(client, incidentId, expectedRevision, true);
      // A retry remains idempotent even when another mutation advanced the revision.
      const existing = (await client.query('SELECT finding_id, document=$3::jsonb AS same FROM lir_domain_reviews WHERE incident_id=$1 AND review_id=$2', [incidentId, reviewId, raw])).rows[0];
      if (existing) {
        if (existing.finding_id !== findingId || !existing.same) throw new Error('review-id-conflict');
        return { revision: Number(row.revision), duplicate: true };
      }
      if (String(row.revision) !== String(expectedRevision)) throw new Error('revision-conflict');
      await client.query('INSERT INTO lir_domain_reviews (incident_id,finding_id,review_id,document) VALUES ($1,$2,$3,$4::jsonb)', [incidentId, findingId, reviewId, raw]);
      await client.query('UPDATE lir_domain_incidents SET revision=revision+1 WHERE incident_id=$1', [incidentId]);
      await emit(client, incidentId, 'review_recorded', reviewId);
      return { revision: expectedRevision + 1, duplicate: false };
    });
  }

  // Internal repository read; HTTP callers must authorize the incident separately.
  async function readIncident(incidentId) {
    identifier(incidentId);
    const client = await pool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const incident = (await client.query('SELECT revision,next_event_seq,document FROM lir_domain_incidents WHERE incident_id=$1', [incidentId])).rows[0];
      if (!incident) { await client.query('COMMIT'); return null; }
      const events = (await client.query('SELECT seq,event_id,document FROM lir_domain_events WHERE incident_id=$1 ORDER BY seq LIMIT 10001', [incidentId])).rows;
      const findings = (await client.query('SELECT finding_id,document FROM lir_domain_findings WHERE incident_id=$1 ORDER BY finding_id LIMIT 10001', [incidentId])).rows;
      const reviews = (await client.query('SELECT finding_id,review_id,document FROM lir_domain_reviews WHERE incident_id=$1 ORDER BY finding_id,review_id LIMIT 10001', [incidentId])).rows;
      if ([events, findings, reviews].some((rows) => rows.length > 10000)) throw new Error('domain-read-limit-exceeded');
      const value = { revision: Number(incident.revision), nextEventSeq: Number(incident.next_event_seq), document: incident.document, events, findings, reviews };
      if (!Number.isSafeInteger(value.revision) || !Number.isSafeInteger(value.nextEventSeq)) throw new Error('domain-sequence-overflow');
      await client.query('COMMIT');
      return value;
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch {}
      throw error;
    } finally { client.release(); }
  }
  return { createIncident, appendEvent, recordFinding, recordReview, readIncident };
}
