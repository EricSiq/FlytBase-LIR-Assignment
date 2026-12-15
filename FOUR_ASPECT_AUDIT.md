# Four-Aspect Research, Architecture Audit, and Pivot Analysis

**Date:** 16 December 2026  
**Scope:** Research, architecture audit, and implementation planning only. No product code was modified and no new runtime validation is claimed by this document.  
**Protected Boundary:** `flytbase-ahc-swe-qa-hackathon/` is strictly read-only/excluded (never modified, executed from, mounted, or targeted).  
**References:** [Tasks.md](Tasks.md), [ExecutionLog.md](ExecutionLog.md), [AIdecisions.md](AIdecisions.md), [DATASET_V4_REVISED_PLAN.md](generator/docs/DATASET_V4_REVISED_PLAN.md), [tools.v1.json](testing-system/contracts/tools.v1.json), [finding.schema.json](testing-system/contracts/finding.schema.json), [artifact-store.mjs](testing-system/src/artifact-store.mjs), [brokered-investigation.mjs](testing-system/src/brokered-investigation.mjs), [drone-source.mjs](incident-service/src/drone-source.mjs), and [app.mjs](incident-web/src/app.mjs).

---

## Executive Decision & Strategic Pivot

The current prototype successfully proves a **two-participant isolated incident vertical slice** and a **deterministic four-verdict (`PASS` / `FAIL` / `INCONCLUSIVE` / `BLOCKED`) testing harness** (a historical `187/187` host result across 5 packages is recorded in [ExecutionLog.md](ExecutionLog.md); current results require a fresh run). However, it is still a **single-process JSON-backed prototype** with an LLM-only investigation loop, transient telemetry snapshots, no root Docker Compose stack, and synthetic-only drone/video fixtures.

To elevate this into a technically rigorous, industry-aligned incident-response and product-aware QA platform without breaking its core safety guarantees, we pivot toward an **evidence-linked, explainable triage architecture**:

1. **AI & ML Pivot:** Keep deterministic rules for **authorization, ordering, known invariants, and uncertainty (`INCONCLUSIVE`/`BLOCKED`)**. Introduce a **lightweight Python ML engine** (e.g., class-weighted Logistic Regression with linear contributions / shallow XGBoost or LightGBM with `TreeSHAP` attributions) exposed via a **scoped, read-only broker tool** (`rank_observation_windows`) to rank suspect telemetry/recovery windows for investigator triage. AI remains **strictly advisory**: it never suppresses urgent updates, commands a drone, or converts missing evidence into `PASS`/`FAIL`.
2. **Explainability, Auditability & Streaming:** Replace transient snapshots and single-file JSON rewrites with a **versioned evidence envelope**, a **transactional outbox** (PostgreSQL `outbox` table + Debezium CDC / outbox publisher -> Kafka), and **OpenTelemetry** correlation IDs. Surface model score, calibration status, abstention reasons, and per-feature SHAP contributions directly in a dedicated **Investigator Workspace** linked to exact authorized evidence IDs.
3. **Frontend & Containerization:** Upgrade [incident-web](incident-web/src/app.mjs) from a participant-only screen into a dual-workflow UI (Participant View + Scoped Investigator View) featuring **synchronized time-series charts** (`uPlot` or `ECharts`) paired with a **WCAG-compliant semantic HTML data table** and `aria-live` alerts. Package the stack in a hardened, root-level **Docker Compose** setup (`non-root`, `read_only`, `cap_drop: ALL`, `no-new-privileges`, `127.0.0.1` host port binding).
4. **Real Data Engine & Security Hardening:** Progress in two strict stages: first, **locally ingested, rights-cleared PX4 ULog replay** via a sandboxed Python `pyulog` worker (`sourceType: "recorded"` badge, explicit coordinate/clock normalization); second, an optional, separately authorized **read-only MAVSDK-Python + MediaMTX (RTSP->WebRTC)** live adapter in an isolated process with zero flight-control commands.

---

## Industry Research & Comparable Architectures

| Domain | Comparable Systems / Standards | Key Pattern Adopted | Explicit Caveat / Boundary |
| --- | --- | --- | --- |
| **Lightweight ML & XAI on Drone Telemetry** | Edge UAV anomaly pipelines using `XGBoost`/`LightGBM` or `Isolation Forest` + `shap.TreeExplainer` | Run fast tree inference continuously; **trigger `TreeSHAP` selectively** when anomaly probability crosses a triage threshold (e.g., $P > 0.85$) or on investigator request, saving CPU and generating crisp waterfall/bar attributions. | Standard flight-log anomaly detectors flag physical sensor faults (vibration, voltage sag). Our problem statement targets **participant-visible delivery/recovery anomalies**; labels cannot be guessed from raw flight logs alone. |
| **Incident Operating Picture** | [Sahana SAFIRE](https://eden-legacy.sahanafoundation.org/wiki/BluePrint/SAFIRE) | Common operating picture uniting incident reports, role-scoped messaging, resources, and drill-down context. | Blueprint reference only; we adopt scoped incident workflows and traceable context, not full emergency-management scope. |
| **Flight Log Analysis** | [PX4 Flight Review](https://docs.px4.io/main/en/log/flight_log_analysis) & `pyulog` | Parse `.ulg` uORB topics (`vehicle_gps_position`, `vehicle_local_position`), normalize microsecond timestamps and WGS84/NED frames, and render synchronized multi-track plots. | Flight logs show what the vehicle recorded, **not** whether the ground UI or participant WebSocket/SSE stream dropped or misordered an update. |
| **Event Streaming & Auditability** | [Kafka Documentation](https://kafka.apache.org/documentation/) + Transactional Outbox (PostgreSQL WAL + Debezium `EventRouter`) + [OpenTelemetry](https://opentelemetry.io/docs/concepts/signals/) | Eliminate dual-write gaps by committing incident mutations and `outbox` rows in one DB transaction; key Kafka topics by `incidentId` for per-incident partition ordering; correlate traces/metrics/logs. | Kafka guarantees ordering **within a single partition**, not globally across topics. Neither Kafka nor NIST AI RMF grants legal compliance or tamper-proof custody by itself. |
| **Accessible Telemetry Charts** | `uPlot` / `Apache ECharts` + Dual-Layer WCAG Pattern | High-frequency canvas rendering (`uPlot` for speed, or `ECharts` with `aria` decals) paired with a **visually accessible/toggleable HTML `<table>`** and `aria-live="polite"` threshold announcements. | Neither `uPlot` nor `ECharts` is fully WCAG 2.1/2.2 AA compliant out of the box for keyboard node traversal; the dual-layer HTML table is mandatory for accessibility. |
| **Real Telemetry & Video** | `MAVSDK-Python` + `MediaMTX` (RTSP -> WebRTC WHEP) | Python companion/adapter reads allowlisted MAVLink telemetry over authenticated/encrypted links; MediaMTX converts RTSP H.264 to sub-second browser WebRTC. | [MAVLink FAQ](https://mavlink.io/en/about/faq.html): MAVLink signing authenticates packets but **does not encrypt** them; TLS/VPN transport is still required. |
| **AI Risk Governance** | [NIST AI RMF 1.0](https://www.nist.gov/publications/artificial-intelligence-risk-management-framework-ai-rmf-10) | Separate **transparency** (system/data provenance), **explainability** (how a score was derived), and **interpretability** (what the user can verify against raw observations). | Voluntary risk framework, not a certification. |

---

## Aspect 1: Trained Lightweight ML & Tool-Calling Architecture

### 1.1 Current State in Repo
- [testing-system/src/investigation-workflow.mjs](testing-system/src/investigation-workflow.mjs) and [brokered-investigation.mjs](testing-system/src/brokered-investigation.mjs) run an **LLM-directed investigation loop** (`openai/gpt-oss-120b` via Groq or Gemini) over the 7 scoped tools in [tools.v1.json](testing-system/contracts/tools.v1.json) (`list_requirements`, `start_isolated_scenario`, `observe_participant`, `read_redacted_window`, `run_deterministic_check`, `save_evidence`, `request_additional_observation`).
- The LLM itself is a general-purpose reasoning model, **not** a project-trained ML classifier. On small synthetic position pairs, it has exhibited variance (`PASS/FAIL` in one run, `PASS/INCONCLUSIVE` in another).
- [generator/docs/DATASET_V4_REVISED_PLAN.md](generator/docs/DATASET_V4_REVISED_PLAN.md) documents `campaign-42-v4` (`120` train, `40` validation, multiple held-out stress/control groups), but its own quality gate returned **`INCONCLUSIVE`** due to:
  1. Incomplete original scenario-family lineage.
  2. Unverified wall-clock error bounds.
  3. Lack of independent human/product review.
  4. Non-enforced separation of hidden fault-injection metadata.
  5. Known `policy-v2` label defect in the earlier draft.

### 1.2 Biggest Glaring Weaknesses
1. **No Project-Specific Predictive Model:** All automated classification is either hardcoded deterministic rules (`checks-slice.mjs`, `oracle-slice.mjs`) or uncalibrated general-purpose LLM prompting.
2. **Dataset Quality & Circularity Risk:** Training directly on `campaign-42-v4` as-is would train a model on `INCONCLUSIVE` labels, potentially learning the generator's threshold rules (circularity) or leaking fault-injection fields (`injectorId`, future timestamps) into features.
3. **Same-User Process Boundary (`T5.3` Blocked):** [brokered-investigation.mjs](testing-system/src/brokered-investigation.mjs) uses Node `--permission` in a child process under the **same OS user** as the evaluator, so true OS-enforced blind evaluation remains `BLOCKED`.
4. **Tool-Calling Confusion Risk:** Asking a small classifier to "be an agent" conflates two roles. A tabular classifier scores windows; an orchestrator/agent chooses scoped read-only tools.

### 1.3 `Tasks.md` Iterations & Feature Improvements to Focus On
- **P0 Foundations:** `T1.2` / `T1.3` (versioned feature & finding contracts), `T3.1`–`T3.5` (bounded evidence capture & independent oracle), `T5.1`–`T5.5` (controller budgets, scoped tools, OS-enforced blind boundary), `T6.1` / `T6.2` / `T6.2a` (matched healthy/defect evaluation comparing deterministic baseline vs. model).
- **ML Pivot Tasks (currently P2 in `Tasks.md`, elevated by user pivot):** `T7.1` (lightweight decision-model triage with task-specific blind evaluation, abstention, and privacy review) and `T7.3` (dataset lineage, independent label review, grouped split isolation, and release approval before training).

### 1.4 Prioritized Improvement Order
1. **Close `T7.3` Data & Label Gate First:** Audit `generator/` campaign manifests, freeze a strict prediction unit `(runId, participantId, deviceId, topic, windowEndUtcMs)`, define a positive/negative/unknown rubric reviewed by humans, and enforce **group-based splits by scenario family and run** (zero family leakage across train/val/test). Until `T7.3` passes, restrict ML development to synthetic toy fixtures.
2. **Freeze As-Of-Time Feature Contract (`T1.2`):** Compute features **strictly from participant-visible observations at $\le t$**:
   - Observed inter-arrival gaps (mean, max, p95),
   - Observed sequence gaps (only where sequence continuity is established),
   - Last observed age + explicit `clockUncertaintyMs` (missing clock bounds $\rightarrow$ `unknown`/abstain, never invented age),
   - Reconnect count & reconnect duration in window,
   - Topic & missingness indicators.
   - **Strictly forbidden:** `injectorId`, fault names, split tags, post-$t$ events, hidden source-only ground truth.
3. **Build Isolated Python ML Engine (`ml-engine/`):** Start with **class-weighted Logistic Regression** and **shallow Gradient Boosted Trees (`XGBoost`/`LightGBM`, `max_depth <= 3`)**. Fit scalers/imputers on `train` only; calibrate probabilities (Platt/isotonic) on disjoint `validation` only if sample size supports it; compute **tree `TreeSHAP` or linear-model contributions** only when requested or above triage threshold. Label the explained output scale (for example raw log-odds), baseline and any separate calibration step; do not imply raw-margin contributions add to calibrated probability. Package as a **signed/hashed JSON/ONNX/safetensors artifact** (no untrusted `pickle` loads).
4. **Expose Scoped Tool `rank_observation_windows` (`T5.1`/`T7.1`):** Register `rank_observation_windows` in [tools.v1.json](testing-system/contracts/tools.v1.json) behind the existing broker. The controller enforces run/participant authorization, window bounds, timeouts, and schema validation. Output includes `score`, `calibrationStatus`, `abstained`, `abstentionReason`, `featureValues`, `featureContributions`, `modelVersion`, and `evidenceRefs`.
5. **Matched Held-Out Evaluation (`T6.2a`):** Compare No-Model Queue vs. Deterministic Rules vs. Frozen Python Model vs. Brokered LLM+Model on the exact same held-out families, reporting per-family confusion matrices, false alarms, abstention coverage, and latency.

---

## Aspect 2: Explainable AI (XAI), Auditability, Kafka & Data Governance

### 2.1 Current State in Repo
- [artifact-store.mjs](testing-system/src/artifact-store.mjs) implements bounded writes (`maxArtifacts = 32`, `maxArtifactBytes = 65536`), `flag: 'wx'` overwrite protection, path/symlink checks, SHA-256 hashes in `manifest.json`, and regex redaction (`SECRET_KEY_RE`, `Bearer` strings).
- [finding.schema.json](testing-system/contracts/finding.schema.json) captures `verdict`, `evidenceRefs`, `ruleId`, `policyVersion`, `uncertainty`, `modelTrace`, and `humanReview`.
- [incident-service/src/store.mjs](incident-service/src/store.mjs) persists incidents and events by rewriting a local JSON file with atomic rename, while telemetry snapshots remain transient.

### 2.2 Biggest Glaring Weaknesses
1. **No Transactional Persistence or Event Streaming:** Rewriting a single JSON file on disk scales poorly (`O(n^2)` total bytes written) and provides no durable event stream, replayable audit log, or decoupled consumer architecture (Kafka).
2. **Shallow XAI & Auditability:** `finding.schema.json` records `provider`/`model`/`traceRefs`, but **lacks fields for feature values, SHAP/linear feature contributions, baseline/expected value, calibration status, abstention reason, or conflicting evidence**. Furthermore, **none of this is rendered in the frontend**.
3. **Incomplete Redaction & Custody:** `SECRET_KEY_RE` only redacts known key names and `Bearer` tokens; arbitrary free-text PII/secrets in nested logs can slip through. Local SHA-256 hashes without separate key/manifest custody do not prevent same-user tampering.
4. **Unresolved Post-Closure Policy:** `FR-1.5`/`M-6.7e` vs. `FR-5.2` (reviewer access to closed incident history) remains undecided.

### 2.3 `Tasks.md` Iterations & Feature Improvements to Focus On
- `T1.4` / `T1.5`: Least-privilege config, bounded redacted logs, cross-scope access tests.
- `T2.5`: Authorized read-only history & late-join briefing.
- `T3.1` / `T3.2` / `T3.5`: Provenance, bounded artifact writer, manifest integrity, faithful explanations.
- `T5.3` / `T5.5`: Enforced investigator boundary and leakage tests.
- `T6.3`: End-to-end requirement-to-evidence traceability.

### 2.4 Prioritized Improvement Order
1. **Versioned Evidence Envelope & Extended Finding Schema:** Define `evidence-envelope.v1.schema.json` (`eventId`, `incidentId`, `runId`, `producerId`, `sourceType` [`synthetic`/`recorded`/`live`], `schemaVersion`, `sourceUtcMs`, `observedUtcMs`, `clockUncertaintyMs`, `sequence`, `epoch`, `classification`, `retentionClass`, `traceId`, `digest`). Extend `modelTrace` in `finding.schema.json` to carry `modelVersion`, `calibrationStatus`, `abstained`, `abstentionReason`, `baselineScore`, and `featureContributions[]`.
2. **PostgreSQL + Transactional Outbox + Kafka:**
   - Replace `store.mjs` JSON file rewrites with PostgreSQL (`incidents`, `incident_events`, `outbox`).
   - Commit the state mutation and the `outbox` row in **one atomic SQL transaction** (eliminating that database/outbox dual-write gap). Serialize per-incident sequence allocation and commit ordering, then test concurrent writers and relay behavior; a database sequence alone does not guarantee commit order.
   - Stream `outbox` rows via **Debezium `EventRouter` SMT** (or a dedicated transactional outbox relay) into versioned Kafka topics keyed by `incidentId` (`lir.incidents.events.v1`, `lir.model.triage.v1`, `lir.audit.access.v1`).
   - Implement **idempotent consumers** (deduplicate by `eventId` via `INSERT ... ON CONFLICT DO NOTHING` and commit offsets only after durable effects).
3. **OpenTelemetry Correlation & Governance Controls:** Propagate W3C `traceparent` / `traceId` across Node, Python ML, and Kafka headers (scrubbing tokens/PII from span attributes). Maintain a separate manifest-signing/digest verification store, explicit retention/deletion schedules, and access/export audit logs.
4. **Expose XAI in the Investigator UI:** Render the finding, rule vs. model advisory, feature contribution waterfall/bar chart, baseline score, calibration/abstention badge, and clickable `evidenceRefs` timeline.

---

## Aspect 3: Frontend Polish, Docker Hardening & Presentation UX

### 3.1 Current State in Repo
- [incident-web/src/app.mjs](incident-web/src/app.mjs), [state.mjs](incident-web/src/state.mjs), [client.mjs](incident-web/src/client.mjs), and [index.html](incident-web/src/index.html) provide a working participant UI (join, shared marker, scoped/urgent messaging with drafts/acks, simulated 2-drone selection, prerecorded synthetic video player, freshness badges).
- **Frontend concerns to reproduce and verify:**
  - `patchAroundActive` in `app.mjs` skips updating controlled `<input>`/`<select>` elements when `current === active`, leaving submitted inputs un-cleared and `<select>` options stale; index-only matching can throw `active-control-path-changed` if `.error-banner` or `#drone-selection` shifts DOM indices.
  - A closure banner already exists in `state.mjs`; verify its behavior and any remaining revocation issue before proposing a fix.
  - Pre-join screen renders all 7 disabled panels at once.
- **Docker:** No root `Dockerfile` or `docker-compose.yml` exists yet (only `flytbase-ahc-swe-qa-hackathon/` contains starter Docker assets, which are excluded).

### 3.2 Biggest Glaring Weaknesses
1. **No Investigator / XAI Screen:** Reviewers and operators have no UI to inspect findings, synchronized telemetry timelines, outage bands, or ML feature contributions—everything must be inspected in raw JSON artifacts.
2. **No Time-Series Visuals:** Freshness and reconnect behavior are shown only as point-in-time text badges, not synchronized time-series charts showing age spikes, sequence gaps, and disconnect bands.
3. **No Reproducible Container Stack:** Running the full system requires manual local Node/FFmpeg/Playwright orchestration; there is no isolated Docker Compose profile for service + Python ML + Postgres + Kafka.
4. **Frontend UX Rough Edges:** `patchAroundActive` DOM-patching edge cases, pre-join visual clutter, and lack of verified WCAG 2.1 AA keyboard/screen-reader testing on charts.

### 3.3 `Tasks.md` Iterations & Feature Improvements to Focus On
- `T1.1`: Reproducible startup, shutdown, readiness, collision-safe port allocation.
- `T2.3` / `T2.5`: Polished participant workflow, accessible mobile/desktop actions, late-join briefing, authorized history.
- `T4.5`: Actual screenshot/trace review for visual meaning, accessibility, and redaction.
- `T6.4`: Reproducible one-command demo + concise 2-page design doc + <=10-min narrated video.
- `T7.2`: Optional analytics/presentation polish (only after P0/P1 gates).

### 3.4 Prioritized Improvement Order
1. **Investigate Participant UI Concerns First:** Reproduce the reported `patchAroundActive` behavior before selecting a fix, verify the existing `closed` banner and fix any reproduced revocation issue, and assess whether inactive panels need hiding before joining.
2. **Build the Scoped Investigator View & Synchronized Charts:**
   - Add a separate authorized route/mode (`#investigator-view`) showing: Case List, 4-State Verdict Banner, Rule vs. Advisory Model Score, Calibration/Abstention Badge, and Human Review Annotation controls (dismiss/confirm without deleting audit history).
   - Add a **synchronized time-series chart (`uPlot` or `ECharts`)** plotting `positionAgeMs`, `reconnect` outage bands, and `sequenceGap` markers.
   - **ML Tool-Driven Chart Specs:** Allow the brokered model/controller to request a bounded window + deterministic **chart specification JSON** (`chartSpec.v1`, validated server-side); the UI renders **only actual server-returned data points** (never model-invented points) and explicitly leaves no-data gaps blank rather than interpolating across outages.
   - **Dual-Layer Accessibility:** Pair every canvas chart with a semantic HTML `<table>` (`<caption>`, `<th scope="col">`) and `aria-live="polite"` status announcements, plus non-color-only state indicators (icons/text labels).
3. **Create Hardened Root `docker-compose.yml` Profiles:**
   - Profile `core` (`incident-service` + `incident-web`), Profile `ml` (`python-ml-engine`), Profile `streaming` (`postgres` + `debezium`/`kafka`).
   - Bind host ports **exclusively to `127.0.0.1`** while configuring internal container interfaces on an isolated bridge network (`internal: true` for data/ML services).
   - Enforce `user: "10001:10001"`, `read_only: true`, `cap_drop: ["ALL"]`, `security_opt: ["no-new-privileges:true"]`, `tmpfs` (`noexec,nosuid`), memory/CPU limits, and distinct healthchecks (process readiness vs. telemetry source health).

---

## Aspect 4: Real Data Engine, Live Adapters & Security Hardening

### 4.1 Current State in Repo
- [incident-service/src/drone-source.mjs](incident-service/src/drone-source.mjs) spawns a local Node simulator (`synthetic-world.ts`), checking source identity, topic, payload, and sequence.
- [synthetic-video.mjs](incident-service/src/synthetic-video.mjs) serves a prerecorded FFmpeg-generated MP4 sample bound to incident auth, and [synthetic-video-player.mjs](incident-web/src/synthetic-video-player.mjs) checks decoded-frame progress.
- **Limitations:** Shared demo fleet across incidents, local JSON persistence, disposable invite tokens, no real flight-log parser, no real MAVLink/RTSP adapter, and unverified geospatial tolerances (`T4.3`).

### 4.2 Biggest Glaring Weaknesses
1. **100% Synthetic Telemetry & Media:** There is no ingestion path for real recorded flight data (e.g., PX4 `.ulg`), leaving domain shift, real clock jitter, and real sensor dropouts untested.
2. **Prototype Identity & Storage:** In-memory join-retry tokens and local JSON files are unsuitable for multi-user or multi-process durability; `/healthz` `targetNonce` is an accidental-target guard, not strong authentication.
3. **Unvalidated Coordinate & Clock Semantics (`T4.3`):** No formal coordinate-frame transformation (WGS84 vs. local NED/ENU) or owner-approved geospatial error budget exists.
4. **No Live Read-Only Adapter Boundary:** Future live MAVLink/RTSP ingestion has no isolated adapter process, packet allowlist, or transport encryption boundary yet.

### 4.3 `Tasks.md` Iterations & Feature Improvements to Focus On
- `T1.4` / `T1.5`: Security hardening, secrets outside source control, request validation.
- `T2.1` / `T2.2` / `T2.4`: Server-side incident/device authorization, durable events, 5-state freshness.
- `T2.6` / `T4.4`: Media feed identity, source timestamps, decoded-frame progress (distinguishing live vs. recorded vs. frozen).
- `T4.3`: Coordinate reference system, transformation, source precision, and error budget.

### 4.4 Prioritized Improvement Order
1. **Stage 1 — Rights-Cleared Real Flight-Log Replay (`pyulog`):**
   - Acquire a specifically licensed, privacy-cleared PX4 `.ulg` file; store read-only with SHA-256 hash and provenance metadata.
   - Build a sandboxed Python `pyulog` parser worker (bounded file size, CPU, and memory) extracting `vehicle_gps_position` / `vehicle_global_position` (WGS84), `vehicle_local_position` (NED), and `battery_status`.
   - Normalize boot-relative timestamps to UTC only with a reliable documented anchor and explicit `clockUncertaintyMs`; otherwise preserve relative time and mark UTC unknown, map fields into `telemetry.v1`, and replay through an isolated source tagged **`sourceType: "recorded"`** (never `live`).
2. **Coordinate & Clock Validation (`T4.3`):** Document WGS84/NED transformations, test truncation/corrupt logs/clock resets/duplicate timestamps, and redact/offset sensitive home coordinates if required (recording any analytic impact).
3. **Security Hardening (`T1.4`/`T2.1`):** Move to short-lived signed session tokens, strict incident-to-device binding, SSRF/path-traversal guards on log/media inputs, and full revocation on incident close across HTTP, SSE/WebSocket, and media endpoints.
4. **Stage 2 — Optional Read-Only Live Adapter (`MAVSDK-Python` + `MediaMTX`):** Only under separate stakeholder authorization, run `MAVSDK-Python` in a restricted container/process with an **explicit telemetry allowlist** (`position`, `battery`, `attitude`, `connection_state`) and **zero command/arm/mission endpoints**, over authenticated + encrypted transport (TLS/VPN, since MAVLink signing alone does not encrypt). Bridge RTSP camera feeds to browser WebRTC via `MediaMTX` WHEP while retaining independent decoded-frame progress checks (`T4.4`).

---

## Integrated Execution Order & Stop Gates

| Phase | Deliverable | Primary `Tasks.md` IDs | Stop / Acceptance Gate |
| --- | --- | --- | --- |
| **P0** | Baseline inventory, contracts & threat model | `T0.1`–`T0.3`, `T1.1`–`T1.5`, `T6.3` | Contracts versioned; fresh baseline results, skips and boundaries documented; `187/187` is historical. |
| **P1** | Evidence envelope, independent oracle & OS-enforced investigator boundary | `T1.2`–`T1.5`, `T3.1`–`T3.5`, `T5.1`–`T5.5` | Cross-scope denials & canary tests pass on deployed boundary; `T5.3` remains `BLOCKED` until distinct identity, effective storage/network restrictions, adversarial tests and independent review establish the boundary. Container UID and an internal network alone are insufficient. |
| **P2** | Dataset lineage audit & human-reviewed triage labels | `T3.4`, `T6.1`, `T7.1`, `T7.3` | Zero family/run leakage; `clockUncertaintyMs` bounds & unknown rubric frozen; `v4` gate resolved before training or certification using that derivative; only independent toy fixtures may be used beforehand. |
| **P3** | Python ML engine (tree + `TreeSHAP` or LogReg + linear contributions) & `rank_observation_windows` tool | `T5.1`–`T5.5`, `T6.1`–`T6.2a`, `T7.1` | Frozen artifact (no `pickle`), abstention on missing/OOD inputs, matched held-out comparison vs. deterministic baseline. |
| **P4** | PostgreSQL + Transactional Outbox + Kafka + OpenTelemetry | `T1.4`–`T1.5`, `T2.2`, `T3.1`–`T3.2`, `T6.3` | Crash/retry/replay/outage tests pass with zero lost committed events and idempotent consumers. |
| **P5** | Frontend fixes, Investigator XAI view (`uPlot`/`ECharts` + WCAG table) & hardened Docker Compose | `T1.1`, `T2.3`–`T2.5`, `T4.1`–`T4.5`, `T6.4` | Two-browser E2E + keyboard/screen-reader table checks pass; `non-root` / `read_only` / `cap_drop: ALL` Compose verified. |
| **P6** | Rights-cleared PX4 `.ulg` replay engine & coordinate/security hardening | `T1.4`–`T1.5`, `T2.1`–`T2.4`, `T3.1`, `T4.3` | Provenance, parser edge-case/fuzz tests, visible `recorded` badge, zero command capability. |
| **P7** | Integrated evaluation & assignment submission | `T6.1`–`T6.4` | Reproducible healthy/defect demo, 2-page PDF verified, <=10-min owner-narrated video. |
| **P8** | Optional live `MAVSDK-Python` + `MediaMTX` WebRTC pilot | `T2.6`, `T4.3`, `T4.4` | Separate operator authorization, encrypted transport, `T4.4` freeze/wrong-feed checks. |
