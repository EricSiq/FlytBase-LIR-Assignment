# Live Incident Response — Design Overview

## Goal and boundaries

The local prototype helps authorized responders share a consistent incident picture and inspect how the product behaves when updates arrive late or connections break. It supports scoped messages, shared point markers, simulated positions and reconnect catch-up. It does not control aircraft or provide a live camera feed. All demonstration data is synthetic.

## Architecture

The incident service owns membership, token checks, ordered events and authorized SSE delivery. The browser retains last-known observations and shows freshness and connection state. A sequence cursor supports recovery. Source time and receipt time have separate meanings; thresholds and map tolerances remain provisional.

Versioned contracts validate messages, telemetry and findings. The default JSON store supports a local demo. An opt-in asynchronous PostgreSQL store writes domain changes and redacted outbox events in one transaction, allocating sequence numbers under an incident lock. A polling Kafka relay delivers at least once. The consumer records deduplication and audit rows before committing offsets. A single-manager lease limits the asynchronous demo to one manager. Existing snapshots are not automatically migrated.

## Investigator workflow

The testing harness drives isolated Chromium sessions and compares observations against requirement-linked deterministic checks. PASS and FAIL need evidence. INCONCLUSIVE indicates missing or uncertain evidence, and BLOCKED indicates an unavailable capability. The owner view imports findings and bounded evidence, verifies local SHA-256 digests on read, compares healthy and defective cases, and appends non-destructive review notes.

The optional model investigator uses a scoped tool broker. Its conclusions are not independently blind. Local hashes detect byte changes relative to supplied digests and do not authenticate provenance. T5.3 and T5.5 remain blocked pending independent review.

## Advisory and replay

The local Python advisory loads pinned toy JSON parameters and reports uncalibrated raw-log-odds contributions. The UI displays a chart and table separately from the deterministic verdict. Unsupported windows abstain. Server-recorded position receipts describe session aliases and receipt order, not hardware identity or source continuity.

Generated replay runs in a restricted non-root Docker worker with network disabled and resource limits. Points use WGS84 degrees and relative time; gaps are not interpolated. Real .ulg ingestion is disabled. V4 is unapproved for training and v5 remains unreviewed research.

## Verification and trade-offs

The runbook covers contract, service, web, Chromium, Python and PostgreSQL/Kafka checks and the isolated Compose launcher. Skips must be reported separately. The demo uses a loopback bearer-token model, local storage and plaintext local Kafka. Production work includes enterprise identity, encrypted transport, independently authenticated provenance, retention and recovery policies, operational load tests and responder validation.

See [DEMO_RUNBOOK.md](DEMO_RUNBOOK.md) for reproduction and [SECURITY.md](SECURITY.md) for defense-in-depth controls and limits.
