# Technical Decisions Made

This record explains the choices behind the local Live Incident Response demo. Decisions describe the current implementation and its limits. They are not production security or safety approvals.

## 1. Keep incident coordination separate from flight control

**Status:** Implemented for the demo.

The service manages messages, markers, simulated positions and incident lifecycle. It has no aircraft command or live video interface. This keeps the demonstration focused on responder coordination and observable product behavior. Operational flight integration would require separate safety, identity and system validation.

## 2. Enforce scope at the service

**Status:** Implemented for local bearer tokens.

Incident membership and role checks protect HTTP and event delivery. Message audiences are filtered server-side. The UI highlights relevant items for usability and does not grant access. Owner credentials remain out of URLs. Local bearer tokens lack enterprise identity and MFA; production needs an identity provider and audited authorization policies.

## 3. Use ordered events and explicit time domains

**Status:** Implemented with provisional freshness rules.

The browser resumes authorized events from a sequence cursor and marks last-known observations during disconnection. Source time and service receipt time are separate. Cross-host freshness and map tolerances need measured bounds and responder approval. Relative replay time does not imply UTC.

## 4. Keep deterministic verdicts evidence-based

**Status:** Implemented for controlled browser cases.

The harness checks requirement-linked observations across browser sessions. PASS and FAIL require evidence. INCONCLUSIVE and BLOCKED preserve missing evidence and unavailable capabilities. The owner view supports comparison, evidence inspection and non-destructive review notes. Owner notes do not constitute independent adjudication.

## 5. Verify artifact bytes at import and read

**Status:** Implemented with local integrity limits.

Finalized manifests bind imported findings to incident and run IDs. The service bounds retained evidence and checks SHA-256 and byte lengths again on read. This detects changes relative to supplied digests. It cannot authenticate an origin or protect against an attacker who can replace both bytes and hashes. Production needs authenticated provenance and protected storage.

## 6. Separate advisory scores from test verdicts

**Status:** Implemented for toy examples and supported server-captured windows.

The Python service loads pinned JSON parameters and returns signed feature contributions in raw log-odds. The UI presents a chart and table with the model version and uncalibrated status. Scope checks and input validation can cause abstention. A process-local position window identifies a session alias and receipt order, not a physical device or source continuity. The fixed toy example is labeled separately. No predictive performance claim follows from fixture tests.

## 7. Commit domain changes and audit events together

**Status:** Implemented in the opt-in asynchronous PostgreSQL demo path.

The transaction writes domain changes and redacted outbox entries with per-incident ordering and revision checks. A single-manager lease limits concurrent ownership. JSON remains the lightweight fallback, and the legacy synchronous PostgreSQL bridge can block the event loop. Existing data is not automatically migrated. Multi-manager operation and production load require further design and testing.

## 8. Recover from at-least-once delivery

**Status:** Implemented for local PostgreSQL and Kafka.

The relay can publish again after a failure between sending and marking a row. The consumer records deduplication and audit state before committing offsets. Quarantine and bounded recovery handle invalid records. Local OpenTelemetry spans propagate trace context with limited metadata. Kafka transport is local and plaintext, and the trace exporter is bounded and in-process. Production requires secure transport, durable telemetry and operational policies.

## 9. Isolate generated replay

**Status:** Implemented for synthetic data.

The Python worker runs with a read-only filesystem, no network, a non-root user, dropped capabilities and resource limits. The launcher bounds input and output. WGS84 points use relative offsets and missing samples are not interpolated. Real .ulg ingestion remains unavailable until a specific file has rights and privacy clearance and the ingestion path is validated.

## 10. Preserve data and evaluation gates

**Status:** Open for independent review and release.

V4 remains unapproved for training because lineage and review evidence are incomplete. V5 manifests, schema checks and reviewer packets are research-only. Local hashes and caller assertions do not establish independent provenance. T5.3/T5.5 blind evaluation remains blocked. A larger campaign needs an approved allocation and budget, independent labeling, model ownership and release approval.

## 11. Prefer reproducible local demonstrations

**Status:** Implemented for the documented local environment.

The isolated launcher gives the presenter a loopback URL and private access instructions. The lightweight launcher uses JSON; the integrated path adds PostgreSQL and Kafka. Browser, contract, Python and infrastructure suites exercise the supported paths. See the [demo runbook](DEMO_RUNBOOK.md) for prerequisites and exact commands. Rehearse cleanup and degraded-service behavior before presenting.

## Further reading

- [Full-length design](DesignDoc.md)
- [Security boundaries](SECURITY.md)
- [Requirements register](requirements.md)
