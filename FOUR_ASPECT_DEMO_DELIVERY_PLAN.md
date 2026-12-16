# Four-aspect demo delivery plan

**Purpose:** Deliver an integrated, reproducible local demonstration of the incident product, testing system and all four proposed technical areas. This is an execution plan, not a claim that features or gates have passed. It complements [FOUR_ASPECT_IMPLEMENTATION_PLAN.md](FOUR_ASPECT_IMPLEMENTATION_PLAN.md), [requirements.md](requirements.md), [Tasks.md](Tasks.md) and [DEMO_RUNBOOK.md](DEMO_RUNBOOK.md). Where this plan is less explicit, the original requirements and established safeguards still apply.

**Planning baseline:** 16 December 2026; based on the current workspace and requirement register, not a fresh audit of the source PDFs or all tests. Refresh the baseline and check both PDFs before final submission. Preserve existing uncommitted work, the protected `flytbase-ahc-swe-qa-hackathon/` checkout, existing datasets and unrelated services; use isolated storage and OS-assigned loopback ports. Do not expose credentials or use hosted models without explicit data-handling authorization.

## 1. Outcome and honest release levels

The demo story should show: two participants share an incident; an isolated test runs a healthy and injected-defect scenario; the owner inspects the deterministic finding and actual captured evidence; an explicitly toy-trained advisory model ranks an eligible observation window and explains its output or abstains; an event is durably recorded and relayed; and, if an approved source is available, a recorded flight log replays with visible source and clock qualifications. The participant UI remains usable if ML, streaming or replay is unavailable.

| Level | What may be claimed | Required evidence |
| --- | --- | --- |
| **Local demo** | Integrated synthetic prototype; toy-trained, uncalibrated advisory where applicable; separately labeled recorded replay if licensed data exists. | The integration and failure-path checks below pass against the actual demo configuration; missing items are shown as unavailable. |
| **Blind evaluation** | Only after the deployed investigator/evaluator boundary and full traffic paths are independently reviewed and adversarially tested, with results locked before reveal. | Signed independent review and evidence for T5.3/T5.5; fixtures and container probes alone do not close these gates. |
| **Dataset/model release** | Only after dataset lineage, timing, independent adjudication and named ownership/approval gates pass, followed by a frozen held-out evaluation. | The P2/P3/P7 gates in the original plan, including approved split and model artifacts. |

Current constraints: v4 is unapproved for training; v5 is non-blind, unreviewed research. User accepted **synthetic-pilot Data Owner**, not automatically dataset release ownership. Model Owner and two Independent Reviewers remain unassigned. T5.3/T5.5 remain BLOCKED; clock bounds and map tolerances are not established. Owner review notes are not independent adjudication. Local SHA-256 hashes demonstrate byte integrity, not authenticated provenance. Do not imply a model accuracy, blind-evaluation or operational-safety claim from the demo.

## 2. Execution strategy and dependencies

```text
S0 baseline + contracts + isolated demo runner
 ├─ S1 evidence → scoped toy ML service/broker → investigator advisory
 ├─ S2 transactional store → outbox → Kafka consumer → observable audit
 ├─ S3 approved .ulg → sandbox replay → normalized evidence → UI
 └─ S4 investigator charts + demo UX (uses S0 and available S1/S2/S3 data)
              ↓
S5 full integration, fault tests, evaluation and submission rehearsal
              ↓
Independent review / dataset approval gates when people and data are available
```

Develop interfaces first; implement vertical slices behind opt-in flags and retain the working local demo throughout. With several agents, divide work by package ownership only after agreeing on the contracts below; one integrator owns schemas, deployment and cross-package integration. Changes to shared files are serialized. Each slice must deliver a running path and tests, not placeholder services. Optional/no-external-data fixtures may unblock engineering but never substitute for rights-cleared logs or release approval.

**Critical path:** S0 → S1 evidence contract + broker → S4 advisory UI → S5. In parallel, S2 delivers durable event processing and S3 obtains and validates a source log. A demo without an approved real log must explicitly say recorded replay is unavailable; a toy fixture is not a real-flight demonstration. A demo without working Kafka must identify the actual fallback and must not claim streaming succeeded.

**Working estimate, not a promise:** approximately 10–20 focused engineer-days for the local integrated slices and stabilization, assuming dependencies, Docker, a permitted log and an existing suitable browser are available; serial work and integration failures can take longer. Independent review, reviewer recruitment, rights clearance and dataset adjudication are external dependencies with no defensible fixed duration. Timebox individual spikes and replan on evidence rather than silently dropping a requirement.

## 3. S0 — Baseline, contracts and isolated execution

**Dependencies:** none. **Deliverables:** verified baseline, contract decisions, owned temporary storage and a reproducible demo setup.

1. Inspect `git status`, applicable local instructions, [HANDOFF_CONTEXT.md](HANDOFF_CONTEXT.md), both source PDFs and the current demo scripts. Record Node/Python/Docker/browser versions and availability without printing secrets. Run the existing relevant suites and log actual pass/fail/skip counts; a skipped check is not a pass.
2. Freeze compatibility for IDs, JSON schemas, clock domain and uncertainty, sequence scopes, units, evidence references, cancellation, errors and size/window bounds. Reconcile existing `evidence-envelope.v1`, `finding:v1/v2`, `tools.v1.json` and toy engine feature names before adding `ml-triage.v1` and `chart-spec.v1`. Prefer additive versioned contracts; schema/runtime equivalence tests must use an explicitly declared test dependency.
3. Define one integrated demo incident and a per-run manifest identifying source type, artifact references, component versions and dataset/model status. Never place fault identity, labels, train/test splits or evaluator secrets in investigator inputs. Preserve the existing owner/participant and incident-scope authorization.
4. Specify service boundaries: incident service authorizes before evidence/model access; the scoped testing controller validates every run/participant/device/topic/ref; ML and replay have no public port; browser sees only authorized responses. Distinguish a broker tool call from an owner-facing API and specify how each is authenticated.

**Checks / exit:** baseline report with failures and skips; schema golden/invalid cases and compatibility tests; cross-incident denial; startup/readiness/teardown using only owned resources; old participant and findings paths still work. No existing dataset is mutated.

## 4. S1 — Explainable ML: evidence to UI

**Dependencies:** S0 contracts; no dataset-release approval needed for explicitly toy-only engineering. **Primary files:** `ml-engine/`, `shared-contracts/schemas/`, `testing-system/contracts/tools.v1.json`, `testing-system/src/controller.mjs`, scoped broker/worker code, `incident-service/src/`, `incident-web/src/investigator-view.mjs` and tests.

1. **Evidence adapter.** Define the exact supported participant-visible observations and translate real captured demo artifacts into bounded, scoped windows. Retain run, participant, device, topic, evidence reference, timestamp domain, sequence scope and missingness. Do not derive freshness by subtracting unbounded cross-clock timestamps. If demo artifacts do not contain enough observations or a defensible bound, return an explicit abstention; do not manufacture sequences or clock bounds to make a score appear.
2. **Service and model.** Package the existing toy logistic engine behind an internal bounded inference endpoint with a versioned request/response, timeouts, bounded concurrency and no external model calls. Freeze a safe, non-executable JSON model artifact with feature order, preprocessing parameters, label provenance, version and digest; reject malformed/tampered/unsupported artifacts. Only independently created toy data may train the demo model. Never deserialize untrusted pickle/joblib. Identify the model as `toy-trained`, `uncalibrated` and `research-only`.
3. **Broker and API.** Add `rank_observation_windows` to the actual controller and tool contract, with scope, evidence-reference and time-window checks on the server, not caller assertions; cap windows and bytes. Do not accept arbitrary URLs or paths. Service unavailable, timeout, invalid evidence, missing clocks, unsupported topic and out-of-domain inputs return typed abstention without changing the deterministic finding. Expose owner-scoped results to the investigator UI with evidence binding; don't expose the internal ML endpoint directly.
4. **Explain.** Return raw-log-odds baseline, per-feature observed value, missingness and signed contribution; state the score/calibration scale. Display the deterministic verdict separately. Provide a clear abstained state and reasons; a score is advisory and must never suppress urgent information or convert missing evidence into a definitive verdict. No unsupported model comparison claims.
5. **Evaluation harness.** Build fixture-level engineering checks now. Separately implement a reproducible grouped train/validation/held-out evaluator with locked threshold, train-only preprocessing, per-family raw counts, precision/recall, false alarms, abstention, calibration only when justified, and latency distributions. Run it only on an independently approved, adjudicated dataset; otherwise report `BLOCKED`, not a substitute metric.

**Checks / exit:** as-of boundary and future-mutation invariance; forbidden hidden fields; cross-run/incident/device/ref denial; duplicate/out-of-order/missing sequences and unknown clocks; OOD and unavailable-service abstention; digest/tamper rejection; contribution additivity on the documented raw scale; timeout/cancellation; browser shows true source/ref, score or abstention and never alters the rule verdict. Demonstrate both a genuine score using a separately disclosed eligible toy fixture and an abstention for insufficient actual evidence, if real captured demo evidence cannot support scoring.

## 5. S2 — Durable streaming and audit

**Dependencies:** S0 envelope and event ownership. **Primary files:** `incident-service/src/store.mjs`, incident mutation paths, new `infrastructure/` DB migrations/relay/consumer and root Compose, plus integration tests. Preserve JSON mode as a documented local fallback during rollout.

1. Introduce a storage interface compatible with current incident authorization, history, findings, evidence and review retry semantics. Create versioned migrations for incidents, scoped data, events, findings/reviews and outbox. Define rollback, migration checks and a safe disposable demo reset; never automatically import or overwrite existing user data.
2. In PostgreSQL mode commit the domain write and outbox entry in one transaction. Allocate incident sequence under a per-incident row lock so commit order and event order agree. Define review request idempotency and evidence blob bounds. Do not claim a broker event exists before the transaction commits.
3. Configure Kafka plus Debezium outbox (or implement the explicitly reviewed equivalent and document the deviation), per-incident partition keys and minimal redacted events. Implement consumer idempotency in durable storage, committing offsets only after the consumer transaction. Define retry, poison-message/DLQ, bounded retention and lag visibility. Avoid exposing database, broker or connector ports to the host by default.
4. Add OpenTelemetry correlation across service, outbox, broker and consumer using W3C trace context. Audit spans and events for tokens, hidden fault details, raw messages, coordinates and personal data. Provide an owner-scoped status view with actual persisted/relayed/consumed states; unknown and delayed states must be visible.

**Checks / exit:** rollback before commit creates neither domain change nor outbox event; committed event survives relay/broker outage and is eventually delivered; duplicate delivery has one durable effect; offsets don't advance on failed processing; concurrent per-incident writes preserve ordering, including rollback; restart/reconnect and schema migration tests; cross-incident/topic authorization and redaction; compare DB/outbox/consumer records and exposed UI trace on the actual Compose setup. Measure observed delays and report counts; don't imply global exactly-once delivery. If the relay is down, show pending rather than delivered.

## 6. S3 — Rights-cleared recorded flight-log replay

**Dependencies:** S0 source/clock contracts; actual `.ulg` demo requires a specifically licensed and privacy-cleared log. **Primary files:** `ml-engine/` or a separate replay package, `shared-contracts/`, isolated worker/container, `incident-service/` adapter, UI and tests.

1. Select a redistributable `.ulg` with an explicit license, provenance URL, digest, permitted use, sensor/topic inventory and privacy/coordinate review. Record access date and exact source. Do not download or publish a log with ambiguous rights. If none is cleared, complete fixture parser engineering and mark the real replay demo BLOCKED.
2. Implement a pinned `pyulog` worker with a bounded input file, memory/CPU/process limits, deadline, no network and no arbitrary user-supplied host path. Parse available global/local position and battery fields; record actual units and coordinate frames. Missing topics are unavailable, never synthesized.
3. Map valid samples to a recorded-source envelope with a stable dataset/file digest, sample offset and evidence reference. Keep boot-relative time relative unless a documented, measured UTC anchor and uncertainty exist. Handle duplicates, resets and corrupt or truncated input explicitly; preserve source order and provenance.
4. Add deterministic play/pause/speed/restart with a read-only source and clear `Recorded`, source/digest, replay position and time-domain labels in the UI. Route replay to an isolated demo incident and bind the device and source to the authorized scope. No flight-control command or real aircraft endpoint is permitted.

**Checks / exit:** known tiny licensed or generated fixture; malformed/truncated/oversize input; worker timeout and isolation; compare sampled parser output with independently executed `ulog2csv` or an independently verified reference; units/WGS84/NED boundaries; clock reset/relative-time unknown UTC; deterministic same-file replay and scoped access; browser visibly distinguishes recorded from live/synthetic. Record source rights and exact command output.

## 7. S4 — Frontend, accessibility and deployment

**Dependencies:** S0 contracts; integrate S1–S3 as their real endpoints become available. **Primary files:** `incident-web/src/`, styles, service APIs, `testing-system/tests/`, `infrastructure/`, root Compose and demo scripts.

1. Preserve participant workflow and current owner findings, evidence drill-down, comparison and non-destructive reviews. Create a coherent investigator panel linking selected finding → evidence → advisory → recorded events/trace. Show independently sourced status per component; disable unavailable actions with an explanation.
2. Render only authorized server-returned observed chart points with explicit unit, time basis and evidence references. Leave missing intervals/gaps blank; do not infer time alignment or clock bounds. Provide an accessible synchronized semantic table and keyboard controls; canvas, if used, is hidden from screen readers. State any downsampling. Do not label local hashes as authenticated provenance or research scores as calibrated.
3. Add a separate ML card with `toy-trained`, version, `uncalibrated`, score or abstention, feature values/missingness and raw-log-odds contributions. Distinguish rule result from advisory and unreviewed owner notes. Provide an accessible text/table equivalent for every graphical explanation.
4. Build Compose profiles `core`, `ml`, `streaming` and, if needed, `replay`, with pinned dependencies/images, health checks and service readiness. Host publishing is loopback-only, on an explicitly selected available port; no mount of the protected checkout or secrets into investigator/worker containers. Apply non-root/read-only/capability drop/no-new-privileges/resource limits where supported, test actual runtime behavior, and document exceptions. Internal networking alone does not establish the blind boundary.
5. Create a single demo launcher and runbook with dependency checks, isolated project/data names, readiness, scoped cleanup, URLs and safe credentials presentation. Avoid clearing user volumes or touching existing services. Offer a verified no-Docker fallback only for capabilities it actually supports; the demo must expose degraded states.

**Checks / exit:** targeted DOM and schema tests; two-context Chromium end to end; keyboard focus, labels, announcements, non-color verdicts, mobile at 320/375px and desktop; chart/table point-and-ref equivalence including gaps and unknown clock; stale responses cannot cross credentials; services restart/degrade without corrupting participant state; effective `id`, mount/network/read-only/port checks on the actual containers. Record observed results, not blanket WCAG or security certification.

## 8. S5 — Integrated test, evaluation and submission

**Dependencies:** implemented slices and actual deployment. Run on a clean isolated demo environment; capture versions, commands, durations, artifact locations, results and all skips.

| Layer | Required checks |
| --- | --- |
| Contracts/unit | JSON schema vs runtime agreement, backward compatibility, extraction boundary, adversarial inputs, contributions and abstentions, replay parsing and idempotency. |
| API/security | Owner/participant/cross-incident authorization; evidence/model/ref scopes; closure revocation; input/body limits; redaction; unauthorized internal-service access. |
| Integration/recovery | Transaction/outbox atomicity; broker and consumer restarts; duplicate events; review lost-response retry; ML timeout/down; worker crash; replay restart; actual source-to-UI evidence trace. |
| Browser/product | Two participants, marker/message/location, disconnect/reconnect, four verdicts, evidence comparison/timeline, review, advisory/abstention, replay labels, narrow viewport and keyboard. Test actual visible behavior. |
| Demo defect matrix | Healthy and independently switchable synthetic defects plus environment fault and missing-evidence case; record expected/actual verdict, requirement, evidence refs and exact run. Keep fault controls outside the investigator. No blind claim while boundary is blocked. |
| Performance/usability | Record bounded-case startup, operation and inference latency, payload size and resource usage on the demo machine; repeat key flows and note failures. No invented SLOs or broad production capacity claim. |
| Evaluation | Run the matched no-model/deterministic/ML/LLM+ML comparison only when a frozen, independently labeled, family-disjoint dataset and authorized model path exist. Otherwise report it as BLOCKED. Report numerators/denominators and abstentions; never extrapolate four demo cases into accuracy. |

**Submission:** reconcile the source PDFs and [requirements.md](requirements.md), including incomplete media, accessibility, history and blind-testing obligations. Validate the final design PDF is at most two pages. Prepare a presenter-owned video of at most ten minutes, including approximately one minute showing one or two injected bugs caught by the tester. Rehearse the entire script at least twice from a fresh isolated start; verify cleanup, captions/accessibility, artifact integrity and truthful limitations. User reviews and can explain all claims and their own work.

## 9. Human-dependent decisions and work that can proceed meanwhile

| Decision / gate | Next concrete action | Work that can proceed without it |
| --- | --- | --- |
| Dataset-level ownership and release | Confirm accountable Data Owner, assign Model Owner and two independent reviewers; decide campaign allocation/budget and approve release only after lineage, timing and adjudication review. | Toy-only ML integration, fixture evaluator, UI, streaming and non-blind demo. |
| T5.3/T5.5 boundary | Commission independent security review of the actual deployed worker, broker, mounts, network, identities and side channels; retain evidence and record the verdict. | Container hardening and adversarial tests, reported as engineering evidence rather than independent approval. |
| Real log rights | Identify a permitted source and review its license, privacy and coordinate handling before use or distribution. | Generated fixtures and bounded parser/replay engineering, labeled synthetic. |
| Cross-clock and map tolerances | Measure and review an appropriate clock protocol and coordinate error budget; preserve unknown until supported. | Sequence-scoped analysis, relative replay, explicit missingness and abstention. |
| Closed-incident review | Resolve FR-1.5/FR-5.2 access and revocation policy with the owner before implementing closed-history access. | Active-incident review and other independent work. |
| Hosted models | Agree provider, allowed data, terms, costs and retention before any call. | Offline deterministic/test fixture paths. |

## 10. Immediate implementation queue

1. **S0:** Baseline and reconcile actual evidence, clock and identifier contracts; specify precise owner-facing API and broker boundary.
2. **S1 vertical slice:** Implement toy-only internal inference, scoped evidence adapter and owner-authorized advisory UI with score/abstention, including real browser and failure tests.
3. **S2 vertical slice:** PostgreSQL incident + outbox transaction, relay/consumer and observable local audit status, with crash/restart and duplicate tests.
4. **S3 vertical slice:** Secure replay worker and UI using generated fixtures, then onboard a rights-cleared `.ulg` when available.
5. **S4/S5:** Compose, chart/table integration, isolation checks, full demo matrix and video rehearsal; log exact gaps and do not promote unreviewed gates.

Each handoff must state changed files, scope, actual commands and results, skipped checks, open risks and which claims are supported. Do not mark a phase complete merely because scaffolding exists.
