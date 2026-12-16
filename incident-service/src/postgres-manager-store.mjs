import pg from 'pg';
import { isDeepStrictEqual } from 'node:util';
import { validateIsolatedPostgresUrl } from './postgres-store.mjs';
import { migratePostgresDomainStore } from './postgres-domain-store.mjs';
import { currentRequestTrace } from './request-trace.mjs';
import { startDemoSpan } from './telemetry.mjs';

// Single-manager adapter. All writes use per-incident revision checks; concurrent
// managers fail closed on conflicts and must reload before further mutations.
export function createPostgresManagerStore(connectionString) {
  validateIsolatedPostgresUrl(connectionString);
  const pool = new pg.Pool({ connectionString, max: 4, connectionTimeoutMillis: 4000, statement_timeout: 5000 });
  const revisions = new Map();
  let lease = null, leaseValid = false, closeTask = null;
  const json = (value) => {
    const raw = JSON.stringify(value);
    if (typeof raw !== 'string' || Buffer.byteLength(raw) > 2 * 1024 * 1024) throw new Error('domain-document-too-large');
    return raw;
  };
  const incidentDocument = ({ events, findings, ...rest }) => rest;
  const findingDocument = ({ humanReviews, ...rest }) => rest;
  // Structured cloning normalizes null-prototype dictionaries. Compare the JSON
  // representation stored by PostgreSQL rather than in-memory prototypes.
  const equalJson = (left, right) => isDeepStrictEqual(JSON.parse(JSON.stringify(left)), JSON.parse(JSON.stringify(right)));
  async function emit(client, incidentId, category, objectKey, extra = {}) {
    const traceparent = currentRequestTrace();
    const payload = { schemaVersion: 1, incidentId, category, objectKey, ...extra,
      ...(typeof traceparent === 'string' && /^00-(?!0{32})[a-f0-9]{32}-(?!0{16})[a-f0-9]{16}-01$/.test(traceparent) ? { traceparent } : {}) };
    await client.query('INSERT INTO lir_demo_outbox (incident_id,category,object_key,payload) VALUES ($1,$2,$3,$4::jsonb)', [incidentId, category, objectKey, JSON.stringify(payload)]);
  }
  async function loadAll() {
    // Cached authorization and subscriptions require a single live manager.
    lease = await pool.connect();
    lease.on('error', () => { leaseValid = false; });
    lease.on('end', () => { leaseValid = false; });
    if (!(await lease.query('SELECT pg_try_advisory_lock(710825115) AS acquired')).rows[0]?.acquired) {
      lease.release(); lease = null;
      throw new Error('async-store-already-in-use');
    }
    leaseValid = true;
    await migratePostgresDomainStore({ pool, connectionString });
    const client = await pool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const rows = (await client.query('SELECT incident_id,revision,next_event_seq,document FROM lir_domain_incidents ORDER BY incident_id LIMIT 10001')).rows;
      if (rows.length > 10000) throw new Error('domain-read-limit-exceeded');
      const state = { incidents: {} }, loadedRevisions = new Map();
      for (const row of rows) {
        const rev = Number(row.revision), next = Number(row.next_event_seq);
        if (!Number.isSafeInteger(rev) || !Number.isSafeInteger(next)) throw new Error('domain-sequence-overflow');
        const events = (await client.query('SELECT document FROM lir_domain_events WHERE incident_id=$1 ORDER BY seq LIMIT 10001', [row.incident_id])).rows;
        const findings = (await client.query('SELECT finding_id,document FROM lir_domain_findings WHERE incident_id=$1 ORDER BY position LIMIT 10001', [row.incident_id])).rows;
        const reviews = (await client.query('SELECT finding_id,document FROM lir_domain_reviews WHERE incident_id=$1 ORDER BY position LIMIT 10001', [row.incident_id])).rows;
        if ([events, findings, reviews].some((items) => items.length > 10000)) throw new Error('domain-read-limit-exceeded');
        const records = findings.map(({ finding_id: id, document }) => {
          const attached = reviews.filter((r) => r.finding_id === id).map((r) => r.document);
          return attached.length ? { ...document, humanReviews: attached } : document;
        });
        state.incidents[row.incident_id] = { ...row.document, events: events.map((r) => r.document), ...(records.length ? { findings: records } : {}) };
        if (state.incidents[row.incident_id].nextSeq !== next - 1) throw new Error('domain-sequence-mismatch');
        loadedRevisions.set(row.incident_id, rev);
      }
      await client.query('COMMIT');
      revisions.clear(); for (const [key, value] of loadedRevisions) revisions.set(key, value);
      return state;
    } catch (error) { try { await client.query('ROLLBACK'); } catch {} throw error; }
    finally { client.release(); }
  }
  async function saveTransition(before, after) {
    const oldIncidents = before.incidents ?? {}, nextIncidents = after.incidents ?? {};
    if (Object.keys(oldIncidents).some((id) => !Object.hasOwn(nextIncidents, id))) throw new Error('incident-deletion-not-supported');
    const changed = Object.keys(nextIncidents).filter((id) => !Object.hasOwn(oldIncidents, id) || !equalJson(oldIncidents[id], nextIncidents[id]));
    if (changed.length !== 1) throw new Error('expected-single-incident-mutation');
    const incidentId = changed[0], previous = oldIncidents[incidentId], next = nextIncidents[incidentId];
    if (next.incidentId !== incidentId) throw new Error('incident-scope-mismatch');
    const oldEvents = previous?.events ?? [], events = next.events ?? [];
    if (events.length < oldEvents.length || oldEvents.some((event, i) => !equalJson(event, events[i]))) throw new Error('event-history-changed');
    const oldFindings = previous?.findings ?? [], findings = next.findings ?? [];
    if (oldFindings.some((record) => !findings.some((item) => item.finding.findingId === record.finding.findingId))) throw new Error('finding-deletion-not-supported');
    const client = await pool.connect();
    const span = startDemoSpan('incident.persist', currentRequestTrace());
    try {
      await client.query('BEGIN');
      let nextRevision;
      if (!previous) {
        if (events.length || findings.length || next.nextSeq !== 0) throw new Error('invalid-new-incident');
        await client.query('INSERT INTO lir_domain_incidents (incident_id,document) VALUES ($1,$2::jsonb)', [incidentId, json(incidentDocument(next))]);
        await emit(client, incidentId, 'incident_created', incidentId);
        nextRevision = 0;
      } else {
        const row = (await client.query('SELECT revision,next_event_seq FROM lir_domain_incidents WHERE incident_id=$1 FOR UPDATE', [incidentId])).rows[0];
        const expected = revisions.get(incidentId);
        if (!row || !Number.isSafeInteger(expected) || String(row.revision) !== String(expected)) throw new Error('revision-conflict');
        let seq = Number(row.next_event_seq);
        if (!Number.isSafeInteger(seq) || seq !== oldEvents.length + 1 || previous.nextSeq !== seq - 1) throw new Error('domain-sequence-mismatch');
        for (const event of events.slice(oldEvents.length)) {
          if (event.seq !== seq || event.incidentId !== incidentId) throw new Error('domain-sequence-mismatch');
          await client.query('INSERT INTO lir_domain_events (incident_id,seq,event_id,document) VALUES ($1,$2,$3,$4::jsonb)', [incidentId, seq, event.eventId, json(event)]);
          await emit(client, incidentId, 'incident_event', String(seq), { eventType: event.kind, incidentSeq: seq });
          seq += 1;
        }
        if (next.nextSeq !== seq - 1) throw new Error('domain-sequence-mismatch');
        for (const record of findings) {
          const findingId = record.finding.findingId;
          const old = oldFindings.find((entry) => entry.finding.findingId === findingId);
          if (!old) {
            await client.query('INSERT INTO lir_domain_findings (incident_id,finding_id,document) VALUES ($1,$2,$3::jsonb)', [incidentId, findingId, json(findingDocument(record))]);
            await emit(client, incidentId, 'finding_recorded', findingId);
          } else if (!equalJson(findingDocument(old), findingDocument(record))) throw new Error('finding-history-changed');
          const oldReviews = old?.humanReviews ?? [], reviews = record.humanReviews ?? [];
          if (reviews.length < oldReviews.length || oldReviews.some((item, i) => !equalJson(item, reviews[i]))) throw new Error('review-history-changed');
          for (const review of reviews.slice(oldReviews.length)) {
            await client.query('INSERT INTO lir_domain_reviews (incident_id,finding_id,review_id,document) VALUES ($1,$2,$3,$4::jsonb)', [incidentId, findingId, review.reviewId, json(review)]);
            await emit(client, incidentId, 'review_recorded', review.reviewId);
          }
        }
        await client.query('UPDATE lir_domain_incidents SET revision=revision+1,next_event_seq=$2,document=$3::jsonb WHERE incident_id=$1', [incidentId, seq, json(incidentDocument(next))]);
        nextRevision = expected + 1;
      }
      await client.query('COMMIT');
      revisions.set(incidentId, nextRevision);
    } catch (error) { try { await client.query('ROLLBACK'); } catch {} throw error; }
    finally { client.release(); span.end(); }
  }
  function close() {
    if (closeTask) return closeTask;
    closeTask = (async () => {
      if (lease) {
        try { if (leaseValid) await lease.query('SELECT pg_advisory_unlock(710825115)'); }
        finally { leaseValid = false; lease.release(); lease = null; }
      }
      await pool.end();
    })();
    return closeTask;
  }
  return { asyncTransactions: true, loadAll, saveTransition, close, isLeaseValid: () => leaseValid };
}
