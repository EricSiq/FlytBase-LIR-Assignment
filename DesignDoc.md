# Live Incident Response — Full-Length Design

## Purpose and scope

This project demonstrates how a small response team can share incident context through unreliable connections and how an investigator can verify the resulting product behavior. Responders exchange audience-scoped messages, place shared markers, view simulated positions and recover authorized updates after reconnecting. An owner can compare healthy and defective runs, inspect evidence and record a review.

The system is a local synthetic demonstration. It does not command aircraft, provide a live camera feed, establish physical device identity or support emergency operations. Real flight-log ingestion is disabled. Map and freshness tolerances require responder validation.

## System design

The incident service owns membership, bearer-token authorization, incident state and ordered events. The browser submits actions over HTTP and receives authorized updates over server-sent events. A reconnect cursor supports catch-up; the UI distinguishes last-known data from a live connection. Source timestamps and service receipt times have different meanings. Unbounded clocks cannot establish cross-host freshness.

Versioned contracts cover messages, telemetry, findings, advisory inputs and chart data. Server-side checks enforce incident and audience scope independently of UI highlighting. The responder workspace and owner investigator view share an incident context while keeping owner credentials out of URLs.

The default JSON store supports a lightweight local demo. The opt-in asynchronous PostgreSQL adapter persists incident changes and redacted outbox entries in a transaction, with per-incident revision and sequence controls. It uses a single-manager lease and does not automatically migrate existing JSON snapshots. A legacy synchronous PostgreSQL bridge also exists and can block the event loop. The asynchronous adapter is still a single-manager demo architecture.

## Audit delivery and recovery

A polling relay publishes outbox records to local Kafka. A consumer persists deduplication and audit state before committing offsets. A crash between publish and marking a row can cause redelivery, so consumers must tolerate duplicates. Per-incident ordering is preserved by the relay's pending-row selection. Poison records and quarantine have bounded handling; operators must inspect degraded status and resolve failures. This is at-least-once delivery, not global exactly-once processing.

Request, persistence, relay and consumer spans carry locally generated W3C trace context. The in-process exporter retains bounded identifiers and span names without incident payloads. The owner view exposes streaming status when enabled. Local Kafka and the in-process exporter do not provide production transport security or a durable external tracing system.

## Evidence-driven product testing

The testing harness drives separate Chromium sessions and checks observed behavior against requirement-linked rules. PASS and FAIL require evidence; INCONCLUSIVE means evidence is insufficient or uncertain, and BLOCKED means a capability is unavailable. Healthy and defective marker and reconnect-position cases make the distinction visible.

The owner imports finding artifacts with a finalized manifest and bounded evidence. The service checks incident and run binding and SHA-256 digests, then rechecks retained bytes on read. The investigator can compare cases, inspect escaped JSON and append non-destructive review notes. Closure revokes active evidence access. Local hashes establish consistency with supplied bytes, not authenticated origin.

An optional model investigator uses a scoped tool broker and bounded execution. Its result remains evidence-dependent. Independent blind evaluation is not established; T5.3/T5.5 remain blocked pending review.

## Explainable advisory

The local Python service loads pinned toy JSON parameters after a digest check. A scoped broker accepts server-issued observation windows tied to an incident and session alias. Position receipts use a single process's monotonic clock; they do not prove device identity or continuous source observations. Unsupported evidence, missing scope or service failure produces abstention or an unavailable state.

The investigator sees the model version, features and signed raw-log-odds contributions in a chart and semantic table. The score is uncalibrated and is separate from the deterministic verdict. A fixed toy example illustrates the explanation independently of captured evidence. Grouped fixture evaluation exercises fitting and reporting logic without establishing real predictive performance.

## Replay and data governance

Generated replay runs through a bounded Python worker in a non-root Docker container with no network, a read-only filesystem and dropped capabilities. Points use WGS84 degrees and relative offsets; gaps are not interpolated. Playback is labeled synthetic. Real .ulg ingestion requires rights and privacy clearance and is unavailable.

The v4 dataset remains unapproved for training because lineage and review evidence are incomplete. v5 manifests and reviewer packets support offline research checks. Local digests and caller-provided scope do not prove provenance. v5 remains research-only; independent security review, human adjudication, ownership and release approval remain open.

## Verification and operation

The integrated launcher starts an isolated demo and prints a loopback URL and private access instructions. It supports responder activity, controlled findings, evidence inspection, advisory or abstention, audit status and generated replay. The lightweight launcher uses JSON storage and has no streaming status. See the [demo runbook](DEMO_RUNBOOK.md) for prerequisites, commands and cleanup.

Verification covers contracts, service and browser UI, Chromium end-to-end checks, Python helpers, Docker isolation and PostgreSQL/Kafka recovery. Report skipped tests separately. Production readiness would require enterprise identity, encrypted transport, authenticated artifact provenance, operational load and recovery testing, validated timing tolerances and independent review. See [security boundaries](SECURITY.md) and [technical decisions](DecisionsPlanned.md).
