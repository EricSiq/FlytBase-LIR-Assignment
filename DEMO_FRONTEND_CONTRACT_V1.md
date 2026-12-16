# Demo frontend contract v1

This document describes existing response shapes and additive fields planned for the synthetic demonstration. Samples are examples, not data or evidence. All incident-specific calls require an active incident owner bearer token. Participant tokens and tokens from another incident are denied. Frontend loading/error states are local UI state, not server assertions.

## Findings and evidence

`GET /v1/incidents/{incidentId}/findings` returns `{ incidentId, readOnly: true, syntheticOnly: true, findings: [{ finding, evidenceItems, sourceKind, integrityStatus, provenanceStatus, humanReviews? }] }`. `finding` includes `findingId`, `runId`, `requirementId`, `verdict`, `evidenceRefs` and `uncertainty`. Render the deterministic verdict independently of advisory output.

`GET /v1/incidents/{incidentId}/findings/{findingId}/evidence/{refId}` returns `{ incidentId, findingId, runId, refId, name, sha256, bytes, integrityStatus, provenanceStatus, rawJson, parsed }`. Digest verification is local byte integrity only. Missing evidence is 404, tampered bytes 409; unauthorized, wrong-scope and closed-incident responses do not return evidence.

## Advisory

`GET /v1/incidents/{incidentId}/findings/{findingId}/evidence/{refId}/advisory` returns a research-only score or abstention bound to `findingId`, `runId` and `evidenceRefs`. Scored results include `modelVersion`, `calibrationStatus: "uncalibrated"`, `score`, `baselineScore`, `rawMargin`, `explanationScale: "raw-log-odds"`, `featureValues` and `featureContributions: [{ feature, value, contribution }]`. Abstentions include `abstained: true`, `score: null` and `abstentionReason`; do not fabricate missing contributions. Caller-asserted clocks/provenance are unverified. The separate `toy-advisory` endpoint returns `{ fixtureOnly: true, result }` and is not a finding prediction.

## Audit and replay

`GET /v1/incidents/{incidentId}/audit-stream-status` returns `{ relayStatus, consumerStatus, counts: { total, pending, consumed } | null, backlog?, recentAudit?, components }`. `backlog` reports `publishedAwaitingConsumer` and `oldestPublishedAt`; these are database snapshots, not Kafka offset lag. `recentAudit` includes redacted category, outbox ID, optional sequence, trace context and consumed time. Connection/process states are unverified health indicators.

`GET` or `POST /v1/incidents/{incidentId}/synthetic-replay` returns `{ sourceType: "synthetic", clockDomain: "relative-replay", sourceUtcMs: null, clockUncertaintyMs: null, positionMs, playing, speed, sample, points }`. `sample` is null or `{ offsetMs, lat, lon }`, in WGS84 degrees. `points` contains generated samples reached by the current replay position, each `{ offsetMs, lat, lon, evidenceRef }`; references identify these fixture samples, not stored imported artifacts. Missing or unsupported points remain absent. This is generated data, not a flight log.

## Evaluation

`GET /v1/incidents/{incidentId}/evaluation-status` returns `{ schemaVersion: 1, status: "BLOCKED", reason: "approved-held-out-evaluation-unavailable", datasetStatus: "unapproved", blindEvaluationStatus: "BLOCKED", baselines: [] }`. Until independently approved data and labels exist, the frontend must display `BLOCKED` or an explicitly fabricated fixture-only report. Fixture results must state `datasetApproved: false`, `blindEvaluationStatus: "BLOCKED"` and `status: "fabricated-fixture-only-not-model-evaluation"`; they are not model performance.

## UI behavior

Show loading, empty, unavailable and error states; do not infer missing scores, clocks, source points or stream success. Clear stale asynchronous responses after incident/token changes. Use escaped text, accessible chart/table equivalents and non-color status labels. No direct browser access to the internal ML service.
# Owner-scoped local position receipt advisory (experimental)

`POST /v1/incidents/:incidentId/observation-windows` with an owner bearer token
and JSON `{ "participantId": "part-2", "topic": "position" }` creates a
process-local evidence window from at least two committed, authenticated
position receipts in the last 60 seconds. Timestamps are sampled after commits,
not at packet arrival. The server assigns the run, evidence,
session and receipt sequence; clients cannot submit a window. A typical `201`
response is:

```json
{"schemaVersion":1,"incidentId":"inc-example","evidenceId":"obs-example","window":{"schemaVersion":1,"kind":"toy-observation-window","runId":"run-example","participantId":"part-2","deviceId":"session-part-2","topic":"position","clockDomain":"single-process-monotonic-ms","windowStartMs":1000,"windowEndMs":1500,"observations":[{"offsetMs":1000,"sequence":1},{"offsetMs":1200,"sequence":2}]},"source":"server-recorded-position-receipts","observationTiming":"after-position-commit","deviceIdentity":"authenticated-session-alias-not-hardware","sequenceMeaning":"server-receipt-order-not-source-continuity","researchOnly":true,"durable":false}
```

`GET /v1/incidents/:incidentId/observation-windows/:evidenceId/advisory`
returns the existing toy advisory shape with `runId`, `evidenceId`, the same
source/identity/sequence disclosures and `evidenceRefs`. A score is uncalibrated,
fixture-model output, not a deterministic finding or real device assessment.
The model may abstain or be unavailable; preserve those states. Requests are
owner-only, return `409 insufficient-server-observations` when the capture is
incomplete, `404` for unavailable/evicted windows, and `403` for unauthorized
or closed incidents. The registry is bounded and process-local; restart loses
the window. Never label its sequence as the source's telemetry continuity.

