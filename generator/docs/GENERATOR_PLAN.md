# Telemetry dataset generator plan

Implementation status and current limitations are tracked in [IMPLEMENTATION_AUDIT.md](IMPLEMENTATION_AUDIT.md). This plan describes requirements, not evidence that every gate has passed.

## Purpose and scope

Generate reproducible synthetic telemetry scenarios and independent evidence for testing delivery and freshness in the incident-response product. This first version covers drone and dock telemetry; video playback, participants, incident history and security workflows require separate tests. The assignment does not require machine learning: a deterministic, timestamp-based oracle is the baseline. Define the model task and inference-time inputs before training a model; never expose injected fault settings, source logs or oracle labels as model inputs unless they will actually be available in production.

## Scenario design

- Generate 200 runs of 120 wall-clock seconds at simulator speed 1, with 1–8 drones and a recorded master seed. Roughly 30% of runs have no injected faults. Use explicit quotas for each fault, drone count and flight phase; random sampling alone does not guarantee coverage.
- Schedule takeoff and landing with valid state transitions, and leave some drones grounded. Vary heading across 0–359 degrees, speed across 0–10 m/s, hover, turns and starting battery across 10–100%. These behaviors and starting battery need simulator changes; record requested and actual commands and acknowledgements. Include battery warning and automatic landing cases.
- Fault families: none, socket-delay, socket-drop, socket-kick, socket-refuse and sim-offline. Sample delay bases from 200–5,000 ms and drop probabilities from 5–70%. Current delay adds up to 50% jitter, so a 5,000 ms base can actually delay a message by 7,500 ms. Log base and actual delay separately.
- Start timed faults 20–60 seconds into a run for 5–30 seconds. Kick is an instantaneous event, not a timed window. Schedule selected combinations with overlap; log actual activation and clearance as well as the requested schedule. Ensure the final fault ends at least 10 seconds before collection ends and drain pending deliveries before final reconciliation.
- Include boundary cases around freshness thresholds, short interruptions, reconnects, late subscriptions, and clean recovery. Random delay and drop represent application-level faults, not a complete model of mobile network behavior. Repeat representative runs to measure nondeterminism.
- Add explicit telemetry-schema variation scenarios for FR-3.3: extra nested or scalar fields and omitted optional fields, with the original payload preserved in evidence. Verify the product handles unfamiliar fields without breaking existing fields. Define expected behavior for missing required data separately. This is not yet implemented.

## Collection and identity

Assign every generated event a stable run ID and per-source, per-device, per-topic sequence number before attempting publication, including when disconnected. Propagate identity and source timestamp in the payload because the backend sends clients the payload. Preserve existing payload compatibility. Version the schema and record source epoch and sequence-reset behavior.

Collect append-only structured records at the simulator before publication, at backend receipt and delivery decisions, and at each subscribed client on receipt and connection or subscription changes. Record source generation versus actual publication, actual fault decisions and times, message identity, topic, payload, and client ID. Backend-originated video status needs separate instrumentation if included; it does not prove video frames are live. Record requested and actual fault schedules, commands, acknowledgements, and readiness. Instrument retained replays explicitly; the current backend stores a retained value before delayed emission and replays it on subscription. The simulator currently skips publication entirely when disconnected, so logging must occur before that check.

Use UTC timestamps for correlation and monotonic timestamps for durations within each process. Monotonic clocks from different processes cannot be subtracted unless their clock relationship is measured. For cross-process latency use synchronized wall clocks with measured uncertainty, or a shared clock mechanism; mark uncertain measurements rather than asserting a precise label. Keep event time, receive time and simulation time distinct.

## Labels and oracle

Delivery is per event and client: delivered, confirmed dropped, unobserved/unknown, with independent flags for duplicate, out of order and retained replay. A replay may be current or old; replay alone does not determine freshness. Compare sequence numbers only within the same source epoch and topic. Distinguish known injector drops from messages merely missing at the client. Finalize missing outcomes only after the configured maximum delay and a delivery grace period, and account for client subscription and connection intervals; otherwise label them unknown. Do not infer a dropped message from an event-driven topic's silence.

Freshness is a separate, mutually exclusive state per client and information item over time: live, delayed, stale, disconnected or unavailable. Establish and document precedence and recovery transitions before generating labels. As initial policy, unavailable applies when the source or field does not exist; disconnected when the relevant viewer or source link is known down; stale when the last trustworthy source update exceeds its topic threshold; delayed when updates continue but their age exceeds the live threshold; otherwise live. Define behavior before the first observation and during uncertainty explicitly. Store connection causes separately and do not claim a remote link is down unless the client can observe that fact.

Use a configurable 1-second live/delayed boundary and stale threshold of three expected intervals as provisional test policy, not FlytBase requirements. Position and attitude normally update every 0.5 s; heartbeat, battery, flight status and dock every 1 s at default speed. Alerts and video status are event-driven and need event-specific freshness rules, not periodic silence thresholds. Capture state transitions even when no message arrives. Add tests at exact boundaries, overlapping conditions, reconnect, stale retained replay and late delivery.

## Splits and quality

Assign runs to splits before generation using independent seed families and non-overlapping scenario templates where practical. Initial allocation: 120 training, 40 validation, 20 in-range test and 20 stronger or overlapping-fault test runs. Training and validation use delay bases up to 3,000 ms, drop up to 50%, and single faults; include fault-free runs in each set. Report the two test subsets separately. Hold test scenarios and labels out of tuning. Two batches of 100 are execution batches, not data splits. At real time, 200 runs take 6 hours 40 minutes plus setup, readiness and reconciliation; each batch needs at least 3 hours 20 minutes plus overhead.

Write a manifest, source/backend/client event streams, derived labels, and a validation summary per run. The manifest records schema and generator versions, commit and dirty-tree status, image/config versions, all seeds, scenario schedule, actual timing, topic intervals and clock uncertainty. Preserve raw observations separately from derived labels. Validate schema, identity uniqueness, sequence continuity, expected subscriptions, timestamp plausibility, fault activation, reconciliation and label distributions. Mark failed or incomplete runs invalid rather than silently adding them to a split. Report counts by split, topic, device, flight phase, fault and label; assess rare classes and false alarms on healthy runs. Avoid claiming exact replay from a seed: timers, scheduling and network behavior can still vary.

## Execution, security and efficiency

Use a scripted orchestrator and deterministic rules for generation, validation and labeling; no language model calls are needed per message or run. Store compact NDJSON records with a versioned schema, buffered writes and optional compression after finalization. Keep full telemetry and evidence for audit, and produce small aggregate summaries for review. Use bounded buffers and fail the run on logging loss; monitor disk space and retain error details. Checkpoint each completed run and resume only missing or invalid runs without overwriting valid outputs. Start with a small pilot across all fault types and validate labels and throughput before the 200-run campaign.

Run locally with isolated test data and least privilege. Bind control endpoints to the local environment, restrict network exposure, and do not expose the starter kit's unauthenticated control API to untrusted networks. Keep simulator secrets, tokens, credentials and environment dumps out of manifests and logs; use synthetic identifiers and avoid personal data. Validate configuration ranges and output paths, prevent path traversal, and use unique run directories with atomic finalization and checksums. A clean backend and simulator restart or an equivalently verified reset must clear faults, retained state, subscriptions and pending timers; check health and connectivity before the clock starts. Document what was reset and invalidate the run if isolation cannot be verified.

## Production execution specification

### Architecture and isolation

The controller creates an immutable campaign plan, assigns each planned run to one worker, and maintains a durable ledger of run and attempt states. Each worker owns a simulator, backend, collector and isolated network namespace or equivalent. Only that worker may reach its control endpoints. Use private container networks with unique Compose project names; where host ports are needed, allocate unique loopback-bound ports and verify collisions before startup. Never use a shared backend, retained store, fault controller, simulator or client across concurrent workers. Disable video autostart for telemetry-only runs and record that choice. Limit worker CPU, memory and disk use without throttling the workload enough to alter timing; establish limits from measurement.

A run progresses through PLANNED, STARTING, READY, RECORDING, DRAINING, VALIDATING and FINALIZED. A failed attempt becomes INVALID with a reason and is never published as a valid run. Only READY workers start a run clock. At completion, stop generating new events, observe the delivery drain, flush and close all logs, validate, and atomically finalize the output. Avoid stopping collection at the nominal end while delayed messages remain pending. Define the recording window and any additional drain separately in the manifest.

The scheduler uses a durable queue with exclusive claims and bounded retries. Each retry retains the planned scenario and seed but gets a unique attempt ID and fresh isolated environment. Keep failed attempts for diagnosis and choose at most one valid attempt per planned run by a recorded deterministic rule. Resume from the ledger after interruption; do not overwrite finalized artifacts. Lock or otherwise coordinate concurrent controllers to prevent duplicate claims.

### Throughput target and capacity gate

The target is 200 valid 120-second runs within one hour, subject to hardware and measured overhead. Eight workers require 25 waves and at least 50 minutes of recording; ten require 20 waves and at least 40 minutes. Startup, readiness, drain, validation and retries add time unless safely overlapped. With a maximum configured delay of 7.5 seconds, an additional drain per wave can materially affect the deadline. Measure complete wave time rather than assuming 120 seconds; estimate elapsed time as ceiling(200 / workers) times measured wave duration, plus campaign setup and final aggregation. Reserve time for retries. The target is not a guarantee.

Run a representative pilot at one worker and at the intended eight-to-ten-worker concurrency, including the highest drone count and delay, drops, reconnects and logging load. Compare publish cadence, actual fault timing, end-to-end latency distributions, dropped or unknown records, clock uncertainty and logging failures. Monitor host CPU, memory, disk throughput, free space and throttling. Agree numerical tolerances and capacity limits before the pilot based on measured baseline and product requirements; do not invent a universal threshold. Reduce concurrency or provision capacity if resource contention exceeds those limits. Do not accelerate simulator time as a substitute for wall-clock network tests without a separate validation of timing semantics.

### Intermittent health checks

Check prerequisites before every run: unique worker endpoints and output path, isolated network, available disk and memory, process versions, healthy backend and simulator, client connection and subscriptions, synchronized clocks within the campaign's configured uncertainty limit, writable logs and successful reset of retained state, faults and pending timers. Confirm that the configured scenario and seed match the immutable plan. Check readiness via bounded polling with a timeout; never silently start after a timeout.

During recording, sample process liveness, simulator-to-backend and client connectivity, collector and writer status, queue depth, disk space, clock uncertainty, resource pressure and expected periodic topic cadence at a configurable interval, initially every 5 seconds. Log health observations with run and attempt IDs and timestamps. A health check must observe the system without clearing faults, reconnecting clients, consuming messages or otherwise changing the scenario. Expected disconnects and telemetry gaps during injected faults are scenario outcomes, not automatic infrastructure failures; evaluate them against the scheduled fault window and actual fault events. A failed logger, missing process, full disk or worker isolation breach invalidates the attempt. Define campaign-specific tolerances for timing drift, clock uncertainty and unexpected connection failures before execution. Record violations and decisions in the ledger.

After each run, verify log flush and checksums, event counts, subscription coverage, fault activation and recovery, pending-delivery drain, state transitions and required clean tail. Mark incomplete, contaminated or insufficiently observed attempts invalid. At campaign end, check worker isolation, all planned runs, split quotas, output hashes and aggregate class coverage before publication.

### Provenance and artifact contract

Use a campaign manifest, immutable scenario plan and per-attempt manifest with versioned schemas. Include campaign, planned run, attempt and worker IDs; UTC timestamps; simulator, backend, generator, collector and labeler versions; Git commit, dirty-tree indicator and, when dirty, a patch or content digest stored securely; container image digests and dependency lockfile hashes; effective non-secret configuration; master and derived seeds and RNG algorithm versions; schedule and actual actions; clock method and uncertainty; health violations; and final validation status. A seed supports investigation, but real-time scheduling and OS behavior prevent a guarantee of bit-for-bit reproduction.

Suggested structure, with one directory per attempt:

```text
campaign/plan.json
campaign/ledger.ndjson
campaign/runs/<run-id>/<attempt-id>/manifest.json
campaign/runs/<run-id>/<attempt-id>/{source,backend,client,health}.ndjson
campaign/runs/<run-id>/<attempt-id>/labels.ndjson
campaign/runs/<run-id>/<attempt-id>/validation.json
campaign/runs/<run-id>/<attempt-id>/checksums.sha256
campaign/dataset-manifest.json
```

Every evidence record needs an explicit record type, schema version, run and attempt identity, UTC timestamp and process-local monotonic timestamp. The event identity is `(runId, sourceEpoch, sourceId, deviceId, topic, sequence)`; persist a new source epoch across process restarts using the worker or another durable authority, rather than assuming an in-memory counter can increment after restart. Sequence numbers are scoped by source epoch and topic. If metadata must reach a client, place it in the forwarded payload or change both ends compatibly: metadata attached only to `PublishMessage` is not currently forwarded.

The dataset manifest identifies exactly one accepted attempt per run, its split, artifact hashes and label-policy version. Compute checksums after closing files, verify them before aggregation and on later use, and keep finalized raw evidence immutable. Hashes detect changes only if the reference manifest is trusted; protect it with access controls and, where required, a signature or trusted immutable storage. Record transformations, tool versions, input and output hashes and timestamps when deriving or relabeling data. Label corrections create a new dataset version and retain the previous version and lineage. Document retention, access ownership and deletion policy before production use.

### Security controls

Use synthetic payloads and identifiers. Classify the generated dataset and logs before sharing; even synthetic logs can expose topology, paths or configuration. Inject secrets through the runtime's secret mechanism, use per-worker credentials where feasible, and never commit credentials or record full environment variables, authorization headers or connection URLs containing secrets. Restrict filesystem permissions and use encryption at rest and in transit when artifacts leave the trusted local environment. Limit access to raw logs and manifests; review exports for secrets. Validate configuration and paths, use allowlisted output roots and avoid shell interpolation of scenario input. Use pinned image digests and dependency versions, and scan dependencies and images as appropriate for the deployment environment. Do not make the starter kit's unauthenticated API reachable from untrusted networks.

### Delivery gates and implementation order

1. Freeze the label policy, state precedence, unknown cases, clock uncertainty limits, quotas and schema versions; map each required behavior to an automated check.
2. Add source, backend and client instrumentation, seeded fault decisions, flight controls and event identity. Verify compatibility and test fault, replay and boundary behavior.
3. Implement one isolated worker and durable artifacts; verify restart/reset, health gates, validation, checksums and retry behavior with a small serial pilot.
4. Add scheduler and isolated parallel workers; perform the serial-versus-concurrent capacity pilot. Set concurrency and the time budget from observed results.
5. Generate the preassigned campaign, investigate invalid attempts and retry within the budget. Publish only after provenance, integrity, split and coverage checks pass.

Acceptance requires 200 valid uniquely assigned runs, the planned split and recorded quotas, no cross-worker contamination, no unreported log loss, validated fault and recovery evidence, explicit unknown labels where evidence is insufficient, and verifiable provenance for every accepted artifact. The one-hour objective is accepted only if measured from campaign start through validation and finalization on the target host. Report elapsed time, retries, exclusions and any unmet coverage alongside the dataset.

### Audit decisions and implementation checks

- A source event generated while the simulator link is disconnected is a known failure to publish, not necessarily an injector-confirmed backend drop. A backend drop is a stage-specific decision and does not alone prove the final outcome for every client, including retained replay and subscription effects. Record stage-specific causes; classify each client outcome using the complete observed delivery history and use unknown when evidence is insufficient.
- Alerts and video-status changes are event-driven: silence alone cannot establish a missed event. Video status is not proof of live video frames; video freeze, stutter, degradation and multi-user workflows need a separate phase and their own observable media and browser tests. Define freshness of an unchanged status separately from frame freshness rather than assuming all video silence is stale or never stale.
- `VIDEO_AUTOSTART=false` disables automatic stream startup; it does not imply `/api/health` must report video down. Readiness checks should match the chosen service configuration, not assert a false relationship. Likewise, require a verified baseline, not necessarily `tick === 0` unless reset semantics guarantee it; check requested flight setup separately.
- Clock uncertainty and capacity thresholds must be measured and configured; values such as 50 ms clock uncertainty or 2 GB free space are examples, not verified guarantees. A socket disconnect is not evidence that the simulated drone stopped or that a client was subscribed throughout.
- Fault-free runs mean no injected faults, not a guarantee of fault-free infrastructure. Schedule boundary cases using actual delay including jitter: a base in 950–1050 ms does not guarantee an actual delay in that range.
- Split by whole run and keep related repeat families within one split where necessary to prevent leakage. Independent split seeds do not prove scenario-template independence; define and validate template-family IDs and holdout policy explicitly. Detect and resolve any 32-bit derived seed collision before accepting a plan.
- Publish thresholds and schema policy as versioned, tested contracts. Validate event identity, topic-specific periodic intervals, threshold edges, replay, missing evidence, late subscriptions, process failure, log-loss, readiness timeout, drain, path safety, concurrent claims and crash recovery. The initial point classifier does not implement a stateful timeline or a delivery reconciler.
