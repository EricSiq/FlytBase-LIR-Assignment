import pg from 'pg';
import kafkaModule from 'kafkajs';
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import { validateIsolatedPostgresUrl } from './postgres-store.mjs';
import { startDemoSpan, spanTraceparent } from './telemetry.mjs';

const { Kafka, logLevel } = kafkaModule;
const TOPIC = 'lir.demo.events.v1';

export function createDemoStreaming({ postgresUrl, broker, consumerId = 'demo-audit-v1' }) {
  validateIsolatedPostgresUrl(postgresUrl);
  if (typeof broker !== 'string' || !/^(127\.0\.0\.1|localhost):[0-9]{1,5}$/.test(broker) || Number(broker.split(':')[1]) < 1 || Number(broker.split(':')[1]) > 65535 || ['4000', '4010'].includes(broker.split(':')[1])) throw new Error('invalid-isolated-kafka-broker');
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(consumerId)) throw new Error('invalid-consumer-id');
  const pool = new pg.Pool({ connectionString: postgresUrl, connectionTimeoutMillis: 4000, statement_timeout: 5000, max: 3 });
  const kafka = new Kafka({ clientId: 'lir-isolated-demo', brokers: [broker], logLevel: logLevel.NOTHING, connectionTimeout: 3000, requestTimeout: 5000, retry: { retries: 1 } });
  const producer = kafka.producer({ allowAutoTopicCreation: true });
  let consumer = null;
  let connected = false;
  let consumerCrashed = false;
  let quarantineFull = false;
  let consumerLifecycle = 'not-started';

  async function connect() {
    const admin = kafka.admin();
    await admin.connect();
    try { await admin.createTopics({ topics: [{ topic: TOPIC, numPartitions: 1, replicationFactor: 1 }], waitForLeaders: true }); }
    finally { await admin.disconnect(); }
    await producer.connect(); connected = true;
  }
  async function relayOnce() {
    if (!connected) throw new Error('producer-not-connected');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Bound idle lock duration if Kafka or the relay stalls after taking the row lock.
      await client.query("SET LOCAL idle_in_transaction_session_timeout = '15s'");
      const row = (await client.query(`SELECT o.id, o.incident_id, o.payload FROM lir_demo_outbox o
        WHERE o.published_at IS NULL AND NOT EXISTS (SELECT 1 FROM lir_demo_outbox p WHERE p.incident_id=o.incident_id AND p.published_at IS NULL AND p.id<o.id)
        ORDER BY o.id FOR UPDATE SKIP LOCKED LIMIT 1`)).rows[0];
      if (!row) { await client.query('COMMIT'); return null; }
      const span = startDemoSpan('outbox.relay', row.payload.traceparent);
      try { await producer.send({ topic: TOPIC, acks: -1, messages: [{ key: row.incident_id, value: JSON.stringify({ outboxId: row.id, ...row.payload }), headers: { traceparent: spanTraceparent(span) } }] }); }
      finally { span.end(); }
      await client.query('UPDATE lir_demo_outbox SET published_at=now() WHERE id=$1', [row.id]);
      await client.query('COMMIT');
      return row.id;
    } catch (error) { try { await client.query('ROLLBACK'); } catch {} throw error; }
    finally { client.release(); }
  }
  async function startConsumer() {
    if (consumer) throw new Error('consumer-already-started');
    consumer = kafka.consumer({ groupId: consumerId, allowAutoTopicCreation: true, maxBytesPerPartition: 131072, maxBytes: 1048576 });
    consumerLifecycle = 'connecting';
    consumer.on(consumer.events.GROUP_JOIN, () => { consumerLifecycle = 'joined-unverified'; });
    consumer.on(consumer.events.STOP, () => { if (!quarantineFull) consumerLifecycle = 'stopped'; });
    consumer.on(consumer.events.DISCONNECT, () => { if (!quarantineFull) consumerLifecycle = 'disconnected'; });
    consumer.on(consumer.events.CRASH, () => { consumerCrashed = true; if (!quarantineFull) consumerLifecycle = 'crashed'; });
    await consumer.connect();
    await consumer.subscribe({ topic: TOPIC, fromBeginning: true });
    await consumer.run({ autoCommit: false, eachMessage: async ({ topic, partition, message }) => {
      const bytes = message.value ?? Buffer.alloc(0);
      let item = null, reason = null;
      if (bytes.length > 65536) reason = 'invalid-envelope';
      else { try { item = JSON.parse(bytes.toString('utf8')); } catch { reason = 'invalid-envelope'; } }
      if (!reason && (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.outboxId !== 'string' || !/^[0-9]{1,19}$/.test(item.outboxId) || BigInt(item.outboxId) > 9223372036854775807n || typeof item.incidentId !== 'string' || message.key?.toString('utf8') !== item.incidentId)) reason = 'invalid-envelope';
      const header = message.headers?.traceparent;
      const traceHeader = Buffer.isBuffer(header) ? header.toString('utf8') : null;
      const expectedTrace = typeof item?.traceparent === 'string' ? item.traceparent.slice(3, 35) : null;
      const validParent = expectedTrace && traceHeader?.slice(3, 35) === expectedTrace ? traceHeader : item?.traceparent ?? null;
      const span = startDemoSpan('audit.consume', validParent);
      const client = await pool.connect().catch((error) => { span.end(); throw error; });
      try {
        await client.query('BEGIN');
        if (!reason) {
          const original = (await client.query('SELECT incident_id, payload FROM lir_demo_outbox WHERE id=$1', [item.outboxId])).rows[0];
          const { outboxId: _id, ...payload } = item;
          if (!original || original.incident_id !== item.incidentId || !isDeepStrictEqual(original.payload, payload)) reason = 'unrecognized-event';
        }
        if (reason) {
          // Bound retained poison metadata. Never skip a message when persistence fails.
          await client.query('SELECT pg_advisory_xact_lock(710825114)');
          const exists = (await client.query('SELECT 1 FROM lir_demo_quarantine WHERE consumer_id=$1 AND topic=$2 AND partition_id=$3 AND message_offset=$4', [consumerId, topic, partition, message.offset])).rowCount > 0;
          if (!exists) {
            const count = Number((await client.query('SELECT count(*) FROM lir_demo_quarantine')).rows[0].count);
            if (count >= 1000) { quarantineFull = true; consumerLifecycle = 'quarantine-full'; throw new Error('quarantine-cap-reached'); }
            await client.query('INSERT INTO lir_demo_quarantine (consumer_id,topic,partition_id,message_offset,reason,payload_sha256) VALUES ($1,$2,$3,$4,$5,$6)', [consumerId, topic, partition, message.offset, reason, createHash('sha256').update(bytes).digest('hex')]);
          }
        } else {
          const inserted = await client.query('INSERT INTO lir_demo_consumed (consumer_id, outbox_id) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING outbox_id', [consumerId, item.outboxId]);
          if (inserted.rowCount) await client.query('INSERT INTO lir_demo_audit (consumer_id,outbox_id,incident_id,payload) VALUES ($1,$2,$3,$4::jsonb)', [consumerId, item.outboxId, item.incidentId, JSON.stringify(item)]);
        }
        await client.query('COMMIT');
      } catch (error) { try { await client.query('ROLLBACK'); } catch {} throw error; }
      finally { client.release(); span.end(); }
      await consumer.commitOffsets([{ topic, partition, offset: (BigInt(message.offset) + 1n).toString() }]);
    } });
  }
  async function close() { try { if (consumer) await consumer.disconnect(); } finally { try { if (connected) await producer.disconnect(); } finally { await pool.end(); } } }
  async function stopConsumer() {
    if (!consumer) throw new Error('consumer-not-started');
    await consumer.stop();
    consumerLifecycle = 'stopped';
  }
  async function status(incidentId) {
    const result = await pool.query(`SELECT count(*)::int AS total, count(*) FILTER (WHERE published_at IS NULL)::int AS pending,
      (SELECT count(*)::int FROM lir_demo_audit a WHERE a.incident_id=$1 AND a.consumer_id=$2) AS consumed
      FROM lir_demo_outbox WHERE incident_id=$1`, [incidentId, consumerId]);
    return result.rows[0];
  }
  async function recentAudit(incidentId) {
    const result = await pool.query(`SELECT a.outbox_id::text AS "outboxId", a.payload->>'category' AS category,
      a.payload->'incidentSeq' AS "incidentSeq", a.payload->>'traceparent' AS traceparent, c.processed_at AS "processedAt"
      FROM lir_demo_audit a JOIN lir_demo_consumed c ON c.consumer_id=a.consumer_id AND c.outbox_id=a.outbox_id
      WHERE a.incident_id=$1 AND a.consumer_id=$2 ORDER BY a.outbox_id DESC LIMIT 20`, [incidentId, consumerId]);
    return result.rows;
  }
  async function backlog(incidentId) {
    const result = await pool.query(`SELECT count(*)::int AS "publishedAwaitingConsumer", min(o.published_at) AS "oldestPublishedAt"
      FROM lir_demo_outbox o LEFT JOIN lir_demo_consumed c ON c.outbox_id=o.id AND c.consumer_id=$2
      WHERE o.incident_id=$1 AND o.published_at IS NOT NULL AND c.outbox_id IS NULL`, [incidentId, consumerId]);
    return result.rows[0];
  }
  async function hasQuarantineCapacity() { return Number((await pool.query('SELECT count(*) FROM lir_demo_quarantine')).rows[0].count) < 1000; }
  return { connect, relayOnce, startConsumer, stopConsumer, status, recentAudit, backlog, close, hasQuarantineCapacity, quarantineFull: () => quarantineFull, consumerHealthy: () => Boolean(consumer) && !consumerCrashed && !quarantineFull && !['stopped', 'disconnected'].includes(consumerLifecycle), consumerLifecycle: () => consumerLifecycle };
}
