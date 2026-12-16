
# Prioritized Implementation Plan: Explainable ML, Streaming Audit, Frontend/Docker, and Real Data Engine

**Status:** Engineering blueprint with P0–P2 research and contract work underway. P1 isolation and P2 dataset release gates remain open; later phases are not complete. Small opt-in, offline P3/P5/P6/P7 primitives live in [foundation/README.md](foundation/README.md); they do not establish deployment, training, evaluation or gate approval. See [ExecutionLog.md](ExecutionLog.md) for dated verification and current limitations.
**References:** [Tasks.md](Tasks.md), [ExecutionLog.md](ExecutionLog.md), [DATASET_V4_REVISED_PLAN.md](generator/docs/DATASET_V4_REVISED_PLAN.md), [tools.v1.json](testing-system/contracts/tools.v1.json), [finding.schema.json](testing-system/contracts/finding.schema.json), [artifact-store.mjs](testing-system/src/artifact-store.mjs), [brokered-investigation.mjs](testing-system/src/brokered-investigation.mjs), and [app.mjs](incident-web/src/app.mjs).

---

## Outcomes, Guardrails & Non-Negotiable Boundaries

1. **Core Product & QA Mission:** Deliver an evidence-linked incident & testing workflow that:
   - Ranks suspect telemetry/recovery windows using a **lightweight Python ML classifier (tree + selective `TreeSHAP` or LogReg + linear contributions; calibrated only when supported)** exposed as a scoped broker tool (`rank_observation_windows`);
   - Persists and streams audited evidence via **PostgreSQL + Transactional Outbox + Kafka + OpenTelemetry**;
   - Renders an **accessible Investigator XAI View** (`uPlot`/`ECharts` synchronized timeline + semantic HTML `<table>` + SHAP attribution breakdown) alongside a fixed Participant View, all packaged in a **hardened root Docker Compose** stack;
   - Ingests **rights-cleared PX4 `.ulg` flight logs** via a sandboxed `pyulog` worker (`sourceType: "recorded"`), with an optional future read-only `MAVSDK-Python` + `MediaMTX` live pilot.
2. **Safety & Honesty Boundaries:**
   - **Protected Folder:** `flytbase-ahc-swe-qa-hackathon/` is strictly read-only/excluded (never edited, executed from, mounted, or targeted).
   - **Advisory AI Only:** ML scores and LLM investigations never suppress urgent messages, command aircraft, or convert missing/uncertain evidence into `PASS` or `FAIL` (`INCONCLUSIVE`/`BLOCKED` must be preserved).
   - **Dataset Gate (`DATASET_V4_REVISED_PLAN.md`):** `campaign-42-v4` has an `INCONCLUSIVE` quality gate. Until P2 closes provenance, scenario-family lineage, clock bounds, and independent human review, **no model may be trained or certified using `v4`**. Engineering work before P2 clearance uses only independently created synthetic toy fixtures; all documented lineage, clock, review and hidden-metadata separation gates must be resolved.
   - **OS-Enforced Blindness (`T5.3`):** Same-user Node `--permission` child processes ([brokered-investigation.mjs](testing-system/src/brokered-investigation.mjs)) do not constitute an OS-enforced blind boundary. `T5.3` remains `BLOCKED` until distinct OS/container identities, restricted storage, and network isolation are deployed and adversarially tested.

---

## Dependency Map & Delivery Order

```text
P0: Baseline, Contracts & Threat Model (T0.1–T0.3, T1.1–T1.5, T6.3)
 ├── P1: Evidence Envelope, Independent Oracle & OS Isolation (T1.2–T1.5, T3.1–T3.5, T5.1–T5.5)
 │    ├── P4: PostgreSQL + Transactional Outbox + Kafka + OTel (T1.4–T1.5, T2.2, T3.1–T3.2)
 │    ├── P5: Frontend Fixes, Investigator XAI UI & Hardened Compose (T1.1, T2.3–T2.5, T4.1–T4.5, T6.4)
 │    └── P6: Sandboxed PX4 ULog Replay & Security Hardening (T1.4–T1.5, T2.1–T2.4, T4.3)
 └── P2: Generator Lineage Audit & Human-Reviewed Triage Labels (T3.4, T6.1, T7.1, T7.3)
      └── P3: Python ML Engine (tree + TreeSHAP or LogReg + linear contributions) & Broker Tool (T5.1–T5.5, T6.1–T6.2a, T7.1)
           └── P7: Integrated Evaluation & Assignment Submission (T6.1–T6.4)
                └── P8: Optional Read-Only Live MAVSDK + MediaMTX Pilot (T2.6, T4.3, T4.4)
```

---

## Target Repository Layout (Proposed Additions)

```text
FlytBase/
├── shared-contracts/schemas/
│   ├── evidence-envelope.v1.schema.json     # P1: Versioned telemetry/event/audit envelope
│   ├── chart-spec.v1.schema.json            # P5: Server-validated deterministic chart spec
│   └── ml-triage.v1.schema.json             # P3: rank_observation_windows request/response
├── ml-engine/                               # P3 & P6: Isolated Python package (uv / pip pinned)
│   ├── pyproject.toml
│   ├── src/ml_engine/
│   │   ├── features.py                      # As-of-t participant-visible feature extractor
│   │   ├── train.py                         # Grouped-split LogReg + shallow XGBoost + calibration
│   │   ├── explain.py                       # Selective TreeSHAP / linear log-odds attribution
│   │   ├── manifest.py                      # Signed/hashed model manifest (no pickle)
│   │   ├── ulog_replay.py                   # P6: Sandboxed pyulog WGS84/NED normalizer
│   │   └── server.py                        # FastAPI internal-only HTTP inference service
│   └── tests/
├── infra/                                   # P4 & P5: Database, Debezium/Kafka, Docker
│   ├── postgres/init.sql                    # incidents, incident_events, outbox DDL
│   ├── debezium/outbox-connector.json       # EventRouter SMT config
│   ├── Dockerfile.node                      # Multi-stage non-root (UID 10001) Node 25 image
│   └── Dockerfile.python                    # Multi-stage non-root (UID 10001) Python 3.12 image
├── docker-compose.yml                       # P5: Profiles: core, ml, streaming
└── ... (existing incident-service/, incident-web/, testing-system/, generator/)
```

---

## P0 — Baseline, Contracts & Threat Model (`T0.1`–`T0.3`, `T1.1`–`T1.5`, `T6.3`)

### Concrete Deliverables
1. **Baseline & Inventory:** Run the applicable suites afresh and record command, environment, exit status, pass/fail/skip counts and evidence. The earlier `187/187` host result is historical, not a current baseline. Document open gaps (`T5.3` blocked, `T4.3` unapproved tolerances, `FR-1.5` vs `FR-5.2` post-closure policy).
2. **Clock & ID Semantics:** Standardize dual-timestamp fields across all boundaries:
   - `sourceUtcMs` (origin clock), `observedUtcMs` (receiver/UI clock), `clockUncertaintyMs` (nullable; `null` forces `unknown`/abstention rather than invented age), and monotonic `monotonicDurationMs` (process-local only; never subtracted across processes).
   - Opaque `runId` / `incidentId` / `evidenceId` formats (`^[A-Za-z0-9._-]{1,80}$`) that **never encode fault names or split labels**.
3. **Threat Model & Roles:** Define data owner, model owner, reviewer, and operator roles; classify all streams as `synthetic`, `recorded`, or `live`.

### Gate P0
- Baseline suites pass cleanly; contract compatibility rules and threat model are reviewed before schema edits.

---

## P1 — Trustworthy Evidence Envelope, Independent Oracle & OS Boundary (`T1.2`–`T1.5`, `T3.1`–`T3.5`, `T5.1`–`T5.5`)

### P1.1 Versioned Evidence Envelope & Extended Finding Schema
1. **Create `shared-contracts/schemas/evidence-envelope.v1.schema.json`:**
   - Required fields: `schemaVersion` (`1`), `eventId` (UUIDv7/UUIDv4), `incidentId`, `runId`, `producerId`, `sourceType` (`"synthetic" | "recorded" | "live"`), `eventType`, `sourceUtcMs`, `observedUtcMs`, `clockUncertaintyMs`, `sequence` (nullable), `epoch` (nullable), `classification` (`"public-incident" | "redacted-telemetry" | "restricted-audit"`), `retentionClass`, `traceId` (W3C 32-hex), `evidenceRefs[]`, and `payloadDigest` (SHA-256).
   - Sensitive payloads (e.g., raw message bodies, coordinates when redacted) stay in scoped tables/artifacts; broad audit events carry only minimal metadata and `evidenceRefs`.
2. **Extend [finding.schema.json](testing-system/contracts/finding.schema.json):**
   - Extend `modelTrace` (additive optional fields for backward compatibility, or bump to `finding:v2`) with:
     - `modelVersion`: string
     - `calibrationStatus`: `"calibrated" | "uncalibrated" | "not-applicable"`
     - `abstained`: boolean
     - `abstentionReason`: string | null
     - `baselineScore`: number | null (expected value $E[f(x)]$ for SHAP)
     - `featureContributions`: array of `{ feature, value, contribution, missing }`
3. **Upgrade [artifact-store.mjs](testing-system/src/artifact-store.mjs):**
   - Add deep recursive secret/PII pattern scanning for nested strings (JWTs, `sk_`/`gsk_`/`AIza` key prefixes, email/phone patterns if configured) in addition to `SECRET_KEY_RE`.
   - Maintain an append-only access/export audit log (`access-audit.ndjson`) and store expected verification digests in an independently protected directory/volume.

### P1.2 Independent Oracle & OS-Enforced Investigator Boundary (`T5.3`)
1. **Oracle Separation:** Author boundary and negative oracle cases (clock skew, replay, missing evidence, cross-incident denial) by a separate reviewer without inspecting hidden fault-injection outcomes.
2. **Containerized / Distinct-UID Investigator Isolation:**
   - Replace same-user Node `--permission` child execution in [brokered-investigation.mjs](testing-system/src/brokered-investigation.mjs) with an **isolated container or distinct OS user (`uid 10002`, separate from evaluator `uid 10001`)**:
     - Mount **no** workspace source, `.env`, or private fault-injection directories.
     - Use a narrowly scoped broker channel and explicitly enforced, tested network and storage restrictions. A distinct UID and `internal: true` network alone do not establish isolation; verify host, peer-container, socket and mount access under the deployed configuration.
     - Enforce finding lock (`finalize` + hash) **before** the evaluator reveals expected fault metadata.

### P1 Tests & Gate
- **Tests:** Schema validation (valid/malformed/oversized), nested secret redaction, path traversal/overwrite refusal, cross-incident `401`/`403` denial, and **adversarial canary tests** (file read, env dump, outbound DNS/HTTP, encoded/nested canaries in UI text, cross-run ID probing) executed against the **actual deployed investigator container/user**.
- **Gate:** `T5.3` remains `BLOCKED` until effective identity, storage, network and side-channel restrictions are independently reviewed and adversarially tested in the deployed configuration. Passing canary tests alone is not proof of complete isolation.

---

## P2 — Dataset Lineage Audit & Human-Reviewed Triage Labels (`T3.4`, `T6.1`, `T7.1`, `T7.3`)

### Concrete Steps
1. **Campaign Audit:** Inventory `generator/output/` and `campaign-42-v4` (`120` train / `40` val / held-out sets). Trace every run to its generator code commit, seed, and fault-injection log; repair `policy-v2` defects under a new versioned manifest (`v5`), preserving `campaign-42` and `v4` read-only.
2. **Freeze Prediction Unit & Rubric:**
   - Prediction unit: `(runId, participantId, deviceId, topic, windowEndUtcMs)` over a sliding window (e.g., `[t - 30s, t]`).
   - Target `y`: `1` = reviewer-confirmed participant-visible delivery/recovery anomaly (stale-as-live, dropped/suppressed marker, sequence regression/replay, wrong-device attribution); `0` = healthy delivery within bounds; `unknown` = insufficient observation coverage or unbounded clock skew (excluded from supervised loss and reported separately).
3. **Independent Adjudication & Anti-Circularity Check:** Have human reviewers label representative windows from **source + service + browser** evidence. Verify that labels are not merely re-encoding the existing `5000 ms` / `15000 ms` freshness thresholds.
4. **Strict Grouped Splitting:** Partition by **entire scenario family and run** (`train` / `validation` / `held-out-test`), plus temporal and seed holdouts. Run automated overlap/duplicate-window checks.

### P2 Tests & Gate
- **Tests:** Deterministic re-export hash check, zero scenario-family overlap across splits, future-timestamp perturbation check (mutating $t + 1$ must produce identical features at $t$), and inter-reviewer agreement report.
- **Gate:** Data-release approval signed off; if `v4` lineage remains incomplete, construct a new clean `v5` dataset from verified isolated runs rather than certifying `v4`.

---

## P3 — Python ML Engine (tree + `TreeSHAP` or LogReg + linear contributions) & Scoped Broker Tool (`T5.1`–`T5.5`, `T6.1`–`T6.2a`, `T7.1`)

### P3.1 Feature Contract & Python Training Pipeline (`ml-engine/`)
1. **As-Of-Time Features (`features.py`):** Compute strictly from participant-visible `evidence-envelope.v1` events $\le t$:
   - `inter_arrival_mean_ms`, `inter_arrival_max_ms`, `inter_arrival_p95_ms`
   - `observed_seq_gaps_count` (only when `sequence` continuity is valid; else `NaN` + `seq_continuity_valid = 0`)
   - `last_observed_age_ms` (computed only when `clockUncertaintyMs != null` and bounded; else `NaN` + `clock_bounded = 0`)
   - `reconnect_count_window`, `reconnect_duration_ms_window`
   - `topic_encoded` (`position`, `marker`, `message`, `video-progress`), `missing_field_count`
   - **Forbidden-field guard:** Assert absence of `injectorId`, `defectMode`, `faultName`, `split`, and any event with `observedUtcMs > windowEndUtcMs`.
2. **Model Training & Calibration (`train.py`):**
   - Pin dependencies in `ml-engine/pyproject.toml` (`scikit-learn`, `xgboost` or `lightgbm`, `shap`, `numpy`, `fastapi`, `uvicorn`, `pydantic`).
   - Fit `SimpleImputer` + `StandardScaler` on `train` split only.
   - Train **Baseline 1:** Class-weighted `LogisticRegression`; **Candidate 2:** Shallow `XGBClassifier(max_depth=3, n_estimators=50, learning_rate=0.1)`.
   - Calibrate probabilities (`CalibratedClassifierCV` / Platt scaling) on disjoint `validation` split only if calibration data supports it; otherwise mark `calibrationStatus: "uncalibrated"`.
   - Freeze decision threshold $\tau$ on `validation` **before** touching `held-out-test`.
3. **Selective Tree and Linear Explainability (`explain.py`) & Safe Serialization (`manifest.py`):**
   - Run `shap.TreeExplainer(model)` (or exact linear $w_i (x_i - \mu_i)$ for LogReg) **selectively** when $P(\text{anomaly}) \ge \tau$ or when `includeContributions: true` is requested, then measure scoring and explanation latency on the intended deployment; no sub-millisecond performance is assumed.
   - Label the contribution output scale and baseline (such as raw log-odds); explain calibration separately. Raw-margin contributions must not be presented as adding to calibrated probability. Verify the selected background and preprocessing used for linear contributions.
   - Export models as **XGBoost JSON / ONNX + `manifest.json` with SHA-256 digest**—**never** load untrusted `.pkl`/`.joblib` files.
   - Return `abstained: true` with explicit `abstentionReason` when required inputs are missing, `clock_bounded == 0`, or feature values fall outside training domain bounds (OOD).

### P3.2 Scoped Broker Tool `rank_observation_windows` (`testing-system/`)
1. Add `rank_observation_windows` to [tools.v1.json](testing-system/contracts/tools.v1.json):
   - **Input:** `{ runId, participantId, deviceId, topic, fromUtcMs, toUtcMs, includeContributions }`.
   - **Broker Enforcement:** Validate run/participant scope, cap window duration and max windows per call, enforce HTTP timeout (e.g., `2000 ms`) to `ml-engine`, and fail safely to `{ abstained: true, abstentionReason: "ml-service-unavailable" }` if the Python container is down.
   - **Output:** `{ score, calibrationStatus, abstained, abstentionReason, baselineScore, featureValues, featureContributions[], modelVersion, evidenceRefs[] }`.
2. **Matched Evaluation (`T6.2a`):** Run No-Model Queue, Deterministic Rules, Frozen Python Model, and Brokered LLM+Model on the exact same held-out families; report per-family precision, recall, false alarms, abstention rate, calibration error (ECE/Brier), and latency.

### P3 Tests & Gate
- **Tests:** Boundary-time perturbation, forbidden-field rejection, train-only preprocessing check, SHAP additivity check ($\text{baseline} + \sum \text{SHAP}_i \approx \text{raw margin}$), untrusted/corrupt model artifact rejection, OOD/missing-input abstention, broker timeout/unavailable fallback.
- **Gate:** Model beats or adds measurable triage precision over the deterministic queue on held-out families without leakage; otherwise retain as clearly labeled `research-only`.

---

## P4 — PostgreSQL + Transactional Outbox + Kafka + OpenTelemetry (`T1.4`–`T1.5`, `T2.2`, `T3.1`–`T3.2`, `T6.3`)

### Concrete Steps
1. **Transactional Persistence (`infra/postgres/init.sql`):**
   - Replace JSON file rewrites in [store.mjs](incident-service/src/store.mjs) with PostgreSQL (`wal_level=logical` enabled):
     - `incidents (incident_id PK, status, created_at, closed_at, ...)`
     - `incident_events (event_id PK, incident_id FK, incident_seq BIGINT, envelope JSONB, created_at, UNIQUE(incident_id, incident_seq))`
     - `outbox (id UUID PK, aggregate_type TEXT, aggregate_id TEXT, event_type TEXT, payload JSONB, created_at TIMESTAMPTZ DEFAULT NOW())`
   - Wrap every incident/marker/message/finding write and its corresponding `INSERT INTO outbox` inside a **single `BEGIN ... COMMIT` transaction**. Serialize sequence allocation and commit per incident, for example by locking its row while incrementing a transactional counter, and preserve that ordering in the relay. A standalone database sequence or `BIGSERIAL` does not guarantee commit order.
2. **Kafka Streaming via Debezium Outbox:**
   - Configure Debezium `EventRouter` SMT (`transforms.outbox.route.by.field: aggregate_type`, `transforms.outbox.table.field.event.key: aggregate_id`).
   - Separate versioned topics keyed by `incidentId` (for per-incident ordering):
     - `lir.incidents.events.v1` (scoped incident/marker/message metadata)
     - `lir.model.triage.v1` (redacted ML triage scores & `evidenceRefs`)
     - `lir.audit.access.v1` (access, export, and human review decisions)
   - Implement **idempotent consumers** (`INSERT INTO processed_events(event_id) ... ON CONFLICT DO NOTHING`), committing Kafka offsets **only after** durable DB writes. Configure Dead-Letter Topics (`*.dlq`), retention policies, and consumer lag monitoring.
3. **OpenTelemetry Correlation:** Instrument `incident-service`, `ml-engine`, and Kafka headers with W3C `traceparent`; redact all tokens/PII from span attributes.

### P4 Tests & Gate
- **Tests:** Crash before DB commit (no outbox row), crash after commit before Kafka publish (Debezium catches up from WAL), duplicate Kafka delivery (consumer idempotency), broker outage + recovery, concurrent same-incident writers with rollback and commit-order checks, relay ordering and partition ordering per `incidentId`, unauthorized topic access denial, and outbox pruning.
- **Gate:** Zero lost committed events and 100% idempotent consumer recovery across injected broker/consumer restarts.

---

## P5 — Frontend Polish, Investigator XAI UI & Hardened Docker Compose (`T1.1`, `T2.3`–`T2.5`, `T4.1`–`T4.5`, `T6.4`)

### P5.1 Frontend Fixes & Investigator XAI Workspace (`incident-web/`)
1. **Investigate Participant UI Concerns ([app.mjs](incident-web/src/app.mjs), [state.mjs](incident-web/src/state.mjs)):**
   - Reproduce the reported `patchAroundActive` and focused-input issues first; if confirmed, fix the demonstrated behavior with stable matching and regression tests while preserving drafts.
   - The `closed` banner already exists in `state.mjs`; verify it appears on revocation and write controls are disabled, and fix only reproduced gaps.
   - Inspect the actual pre-join view and hide inactive panels only if a reproducible usability issue remains.
2. **Build Scoped Investigator XAI View (`#investigator-view`):**
   - **Verdict & Comparison Card:** Displays `PASS`/`FAIL`/`INCONCLUSIVE`/`BLOCKED`, deterministic rule outcome vs. advisory ML score, `modelVersion`, `calibrationStatus`, and `abstentionReason`.
   - **ML Feature Contribution Chart:** Horizontal bar/waterfall chart showing `baselineScore` and each feature's signed SHAP contribution alongside its actual observed value and missingness flag.
   - **Synchronized Time-Series Chart (`uPlot` or `ECharts`):** Plots `positionAgeMs`, `reconnect` outage bands, and `sequenceGap` markers over the selected window.
     - **Tool-Driven Chart Spec:** When the broker/agent calls `request_chart_spec`, the server validates `chart-spec.v1.schema.json` (bounds, series, authorized `evidenceRefs`) and returns **only actual observed points**—no interpolation across missing-data gaps, explicit units/timezone, and downsampling disclosure.
   - **Dual-Layer WCAG Accessibility:** Hide raw `<canvas>` from screen readers (`aria-hidden="true"`) and render a synchronized, sortable semantic HTML `<table>` (`<caption>`, `<th scope="col">`) + `aria-live="polite"` status region + non-color-only state badges.
   - **Human Review Controls:** Allow an authorized reviewer to confirm/override/annotate a finding without deleting the underlying model or deterministic record.

### P5.2 Hardened Root `docker-compose.yml`
1. Bind `incident-service` internally (`0.0.0.0:3000` inside container) while publishing **only to `127.0.0.1:3000:3000`** on the host; keep `ml-engine`, `postgres`, and `kafka` on an `internal: true` network with **zero host port exposure** in default mode.
2. Enforce across all services:
   - `user: "10001:10001"` (non-root numeric UID/GID)
   - `read_only: true` + `tmpfs: ["/tmp:rw,noexec,nosuid,size=64m"]`
   - `cap_drop: ["ALL"]` + `security_opt: ["no-new-privileges:true"]`
   - Explicit `mem_limit` / `cpus`, pinned image digests/tags, no `flytbase-ahc-swe-qa-hackathon/` mounts, and secrets via `.env`/Docker secrets outside images.
3. Provide Compose profiles: `core` (`incident-service`), `ml` (`ml-engine`), `streaming` (`postgres`, `kafka`, `debezium`).

### P5 Tests & Gate
- **Tests:** Clean `docker compose --profile core --profile ml up --build`, two-browser Playwright E2E (join, marker, message, disconnect/reconnect, closure), chart-to-evidence traceability test, `320px` mobile & desktop visual check, keyboard/screen-reader table verification, container security audit (`id` = `10001`, read-only rootfs write failure check, host port check).

---

## P6 — Sandboxed Real Flight-Log Replay & Security Hardening (`T1.4`–`T1.5`, `T2.1`–`T2.4`, `T3.1`, `T4.3`)

### Concrete Steps
1. **Source Selection & Provenance Gate:** Select a specifically licensed, privacy-cleared PX4 `.ulg` file; store read-only with SHA-256 hash, aircraft/sensor metadata, units, and license record.
2. **Sandboxed `pyulog` Replay Worker (`ml-engine/src/ml_engine/ulog_replay.py`):**
   - Run in a resource-bounded, network-isolated container/worker (`maxFileBytes`, `maxMemoryMb`, `timeoutMs`).
   - Extract `vehicle_gps_position` / `vehicle_global_position` (WGS84 `lat`, `lon`, `alt`) and `vehicle_local_position` (NED `x`, `y`, `z`) + `battery_status`.
   - Convert microsecond boot timestamps to UTC only if a reliable documented anchor and uncertainty are available; otherwise retain relative replay time and set UTC/clock uncertainty to unknown. Emit `evidence-envelope.v1` events tagged **`sourceType: "recorded"`** (never `live`).
   - Support deterministic replay controls (`play`, `pause`, `speed`, `restart`) with **zero flight-control commands**.
3. **Coordinate & Security Hardening (`T4.3`, `T1.4`/`T2.1`):**
   - Document WGS84/NED coordinate frames and owner-reviewed error tolerances; redact/offset sensitive coordinates if required.
   - Upgrade invite/session auth to short-lived signed tokens, enforce strict device-to-incident binding, and revoke HTTP/SSE/media streams immediately on closure.

### P6 Tests & Gate
- **Tests:** Independent `ulog2csv` cross-check against `pyulog` parser output, truncated/corrupt `.ulg` fuzz tests, clock-reset & out-of-order handling, coordinate tolerance boundary checks, and cross-incident/revocation tests.

---

## P7 — Integrated Evaluation & Assignment Submission (`T6.1`–`T6.4`)

1. Run the full reproducible story on the hardened Compose stack: two participants + simulated drone + healthy/defect pairs + `rank_observation_windows` XAI triage + `recorded` `.ulg` replay + investigator drill-down.
2. Lock findings before revealing hidden defect metadata; report deterministic baseline vs. Python ML vs. LLM+Model side-by-side with exact raw counts and limitations.
3. Reconcile every requirement in [requirements.md](requirements.md), verify the 2-page rendered `DesignDoc_Submission.pdf` (`pdfinfo`), and record the `<= 10`-minute owner-narrated demo video (`SA-06`) explicitly distinguishing synthetic, recorded, and fixture outputs.

---

## P8 — Optional Read-Only Live Telemetry & Media Pilot (`T2.6`, `T4.3`, `T4.4`)

- **Prerequisite:** Explicit operator authorization, named device-to-incident scope, and encrypted/authenticated transport (TLS/VPN; MAVLink signing alone does not encrypt).
- **Architecture:** Isolated `MAVSDK-Python` read-only adapter (allowlisting `position`, `battery`, `attitude`, `connection_state`; no command/arm APIs) + `MediaMTX` RTSP-to-WebRTC WHEP gateway, verified with independent decoded-frame progress tests (`T4.4`) for moving, static, frozen, and wrong-feed cases.

---

## First Actionable Implementation Tranche (Next 5 Concrete Steps)

1. **P0/P5 Quick Win:** Reproduce `patchAroundActive`, closure and pre-join concerns, verify the existing closure banner, and fix confirmed issues in [incident-web/src/app.mjs](incident-web/src/app.mjs) and [state.mjs](incident-web/src/state.mjs) with regression tests in `incident-web/tests/ui.test.mjs`.
2. **P1 Contracts:** Author `evidence-envelope.v1.schema.json` and extend `finding.schema.json` `modelTrace` with contribution/calibration/abstention fields.
3. **P1 Isolation (`T5.3`):** Build the minimal hardened `Dockerfile.node` + `docker-compose.yml` (`core` profile) and test running the investigator worker as `uid 10002` with `internal: true` network + adversarial canary suite.
4. **P2 Data Gate (`T7.3`):** Audit `generator/` campaign lineage, freeze the `(runId, participantId, deviceId, topic, windowEndUtcMs)` rubric, and produce a clean grouped-split manifest before any model training.
5. **P3/P5 Vertical Prototype:** Stand up `ml-engine/` with toy-fixture LogReg with linear contributions (or a tree with `TreeSHAP`) + `rank_observation_windows` tool, and wire the Investigator XAI card + synchronized `uPlot`/HTML-table view in `incident-web/`.
