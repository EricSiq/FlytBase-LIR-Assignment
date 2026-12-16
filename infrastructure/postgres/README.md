# Isolated PostgreSQL outbox prototype

`001_demo_outbox.sql` is an independent prototype, not an incident-service persistence adapter or Kafka relay. It serializes per-incident sequence allocation with a row lock and commits a minimal allowlisted event and outbox record in the same transaction. `demo_relay_one` transfers one event transactionally to a local database queue in incident order; it is not a Kafka broker. `demo_claim_event` is an idempotency primitive; the consumer must commit its side effect in the same transaction. This does not establish broker delivery, end-to-end exactly-once semantics, authenticated audit provenance or production security.

The separate incident-service demo uses `incident-service/migrations/001_demo_store.sql`, applied under a transaction and advisory lock with a stored checksum. It can adopt the earlier unversioned demo tables using `IF NOT EXISTS`. Startup checks required column types, nullability and primary/unique keys, the outbox identity and presence of a consumer timestamp default; it does not verify every constraint, default expression, index or existing row. A checksum mismatch or failed required-shape check blocks startup. The legacy adapter writes a synchronous full-state snapshot; the experimental asynchronous mode stores domain records separately. Neither is multi-user production storage.

Run `node --test infrastructure/tests/postgres-outbox.test.mjs` from the root with Docker and a local `postgis/postgis:16-3.4` image. The test starts a uniquely named network-disabled container, tests rollback, duplicates, concurrent writes and consumer claim rollback, and removes only that container. Existing application data is not migrated. Image tag is not pinned by digest, so this test does not establish a reproducible production deployment.

## Opt-in incident-service integration

The separate incident-service PostgreSQL mode uses `lir_demo_state` and `lir_demo_outbox`, not the prototype tables above. Select it only for a disposable loopback database named `lir_test_*` with `INCIDENT_STORE_MODE=postgres`, `INCIDENT_PG_ALLOW_ISOLATED=1` and `INCIDENT_PG_URL`. The default remains the existing JSON store. The database stores incident state, including token hashes and retained evidence, so use synthetic data only. Each change and its minimal outbox records commit together; optimistic revision checks reject concurrent stale writers. A stale instance must be restarted to reload state; an interrupted response after a successful commit can likewise require restart and verification. The synchronous bridge starts a local Node worker per save, so this is a demo implementation, not a production storage architecture.

Optionally set `INCIDENT_KAFKA_BROKER=127.0.0.1:<port>` for the local `lir.demo.events.v1` relay and audit consumer. Kafka publishing is at least once: a crash after publish and before database commit may redeliver. The consumer checks payloads against the outbox and commits deduplication and audit rows before Kafka offsets. `GET /v1/incidents/:id/audit-stream-status` is owner scoped and reports persisted counts, not independent proof of consumer health. Topic access control, replayable DLQ, retention, TLS, and external observability export/production deployment are not implemented; bounded in-process OpenTelemetry `traceparent` spans are recorded only for local demonstration.

`node --test infrastructure/tests/incident-postgres.test.mjs` tests the incident store, while `node --test infrastructure/tests/kafka-recovery.test.mjs` starts isolated PostgreSQL and Kafka containers and exercises relay outage and consumer restart. Both tests require Docker and the local `postgis/postgis:16-3.4` image; Kafka also requires `apache/kafka:3.9.1`. They create and remove only uniquely named test containers.
# Async domain-store migration foundation

`incident-service/src/postgres-domain-store.mjs` provides an **experimental**
pooled PostgreSQL repository with explicit, checksum-checked migration
`003_domain_store.sql`. The migration does not import or alter the existing JSON
snapshot. It stores incidents, events, findings and reviews separately and
commits redacted outbox entries in the same transaction; the incident row is
locked before allocating event sequence numbers. Identical review retries are
idempotent, including after the incident revision advances.

The incident manager can opt into asynchronous transactions with
`INCIDENT_STORE_MODE=postgres-async` and `INCIDENT_PG_ALLOW_ISOLATED=1`.
`--async-store` selects this mode in the isolated Compose demo. Mutations are
serialized in the process, visible state and broadcasts follow a successful
commit, and a database advisory lease prevents a second async manager from using
the same database. Losing that lease makes the service unready. This is a
single-manager demo mode, not multi-instance deployment. A migration and rollback
procedure for existing snapshot data remains to be designed. JSON and the legacy
synchronous PostgreSQL adapter remain available; there is no automatic import.
The Compose demo and isolated tests exercise PostgreSQL outbox records through
Kafka with at-least-once delivery.

## Quarantine retention, snapshot migration, and relay semantics

- **Polling relay and delivery:** The demo uses a polling outbox relay (`outbox-stream.mjs`) with at-least-once Kafka delivery (`lir.demo.events.v1`), not Debezium CDC and not global exactly-once semantics. Consumer deduplication (`lir_demo_consumed`) and audit insertion commit in PostgreSQL before Kafka offsets are committed.
- **Quarantine retention and operator workflow:** Poison/unmatched envelopes are recorded in `lir_demo_quarantine` (digest-only `payload_sha256`, bounded to 1,000 rows; the consumer stops at capacity until an operator resolves the backlog). Because raw payloads are not stored in quarantine, `lir_demo_quarantine` is an audit/alerting ledger rather than a replayable DLQ; operators inspect `consumer_id`, `topic`, `partition_id`, `message_offset`, `reason`, and `payload_sha256`, correlate with source outbox rows by incident/sequence if needed, and delete resolved rows explicitly.
- **Snapshot migration and rollback:** Existing JSON snapshot files and `001_demo_store.sql` (`lir_demo_state`) are never automatically imported into `003_domain_store.sql`. To switch to `postgres-async`, start against a clean `lir_test_*` database; to roll back, stop the service, retain the PostgreSQL volume for inspection, and restart with the prior `INCIDENT_STORE_MODE` (`json` or `postgres`) against its untouched snapshot/table.

