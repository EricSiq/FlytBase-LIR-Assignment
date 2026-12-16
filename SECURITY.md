# Security and safety boundaries

This is a loopback-only synthetic demonstration. Do not use it for emergency operations, flight control, real incident records or credentials. It has not undergone an independent security assessment.

## Defense in depth

- **Access:** Incident bearer tokens distinguish owners and participants. The service checks incident scope and role for investigator APIs, filters messages by audience and revokes active access on closure. Keep tokens private. This local token model does not provide enterprise identity, MFA or verified human identity.
- **Evidence:** Imports bind findings and artifacts to incident and run IDs. The service checks SHA-256 and byte lengths and rechecks retained bytes on read. Local hashes detect changes relative to the supplied digest; they do not authenticate the source or protect against an attacker who can rewrite both data and hashes.
- **Isolation:** The synthetic replay worker runs in a disposable non-root Docker container with no network, a read-only filesystem, dropped capabilities and resource limits. The launcher bounds input, output, runtime and concurrency. Container isolation depends on the host and Docker daemon.
- **Audit:** The opt-in PostgreSQL path commits domain changes and redacted outbox events together. Kafka delivery is at least once; the consumer deduplicates before committing offsets. Local OpenTelemetry spans use bounded, allowlisted data. The demo has no authenticated external trace collector.
- **ML:** The local advisory uses pinned JSON model bytes and bounded requests. It reports uncalibrated raw-log-odds contributions or abstains when evidence or scope is insufficient. Deterministic findings remain separate. The optional model investigator uses scoped tools; independent blind isolation remains blocked.
- **Data:** Generated replay is labeled synthetic and uses relative time without inventing UTC. V4 is unapproved for training; v5 is unreviewed research only. T5.3/T5.5 remain blocked. Real flight-log ingestion is disabled.

## Operational limits

The JSON and PostgreSQL stores, local plaintext Kafka, process-local observation windows and demo credentials are intended for a single-host demonstration. The asynchronous store uses a single-manager lease; the legacy PostgreSQL bridge can block the service. Neither mode is a production security boundary. Map and freshness thresholds are provisional. External map tiles, when used, disclose the viewed area to the tile provider.

For a production deployment, establish enterprise identity and authorization, encrypted transport, secret management, signed provenance, independent security review, retention and recovery policies, load testing and operational monitoring. Validate timing and map tolerances with responders.

## Reporting an issue

Do not post tokens, raw incident data or exploit details publicly. Report a minimal synthetic reproduction through the repository owner's private security contact or GitHub private vulnerability reporting if enabled. Include the affected version, impact and steps to reproduce.
