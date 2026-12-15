# Implementation Tasks and Quality Gates

**Status:** Working execution plan; tasks and gates below are not claims of completed implementation.  
**Audience:** Human owner, orchestrator, coding agent, reviewers.  
**Primary references:** [requirements.md](requirements.md), [AIdecisions.md](AIdecisions.md), [DesignDoc.md](DesignDoc.md), [DecisionsPlanned.md](DecisionsPlanned.md), [DecisionModelAssessment.md](DecisionModelAssessment.md), [product requirements](<Assignment - Product Requirements.pdf>), and [software assignment](<FlytBase Software Assignment (2).pdf>). If a plan item conflicts with an assignment requirement, identify and resolve the conflict; do not silently reinterpret it.

## 1. Objective and operating boundaries

Build an isolated incident-response product and a product-aware testing system that can demonstrate a shared, honest live picture and produce evidence-backed findings. The primary demonstration is two participants observing a drone through a disconnect and reconnect, followed by a distinct shared-state defect, each compared with a healthy case. The complete assignment scope must still be traced and reported; a demonstration is not proof that every requirement has been delivered.

**Protected reference:** preserve `flytbase-ahc-swe-qa-hackathon/` exactly as it is. Do not edit, reset, install into, execute from, mount, or use it as an operational test target. Read-only inspection for requirements and interfaces is permitted. Build new product, harness, and deployment assets in root-level directories, separate from that folder. Use the standalone `generator/runtime/` only in an explicitly isolated test environment. Never reset or inject faults into a live user stack or real fleet.

**Safety and transparency:** this is an assignment prototype, not a certified emergency-response system. Keep incident access separate from relevance ranking; retain source, time and uncertainty; do not let an AI model suppress critical updates or block the live product path. A reported observation is not automatically verified. Compliance-first means traceable controls and review, not an unsupported legal-compliance claim.

## 2. Delivery priorities and current baseline

| Priority | Meaning | Examples |
| --- | --- | --- |
| **P0: essential** | Required for a credible, safe and reproducible core demonstration or an explicit assignment requirement | Isolation, incident-scoped access, shared state, honest freshness, deterministic checks, four verdicts, browser evidence, blind evaluation boundary and reproducible findings. |
| **P1: required when applicable** | Necessary to claim a specific capability or complete an assignment requirement outside the first vertical slice | Actual video verification, comprehensive history/review, accessibility and mobile coverage, broader scenario matrix, product-level security checks. Track incomplete assignment requirements explicitly. |
| **P2: optional** | Enhancement that must not delay P0/P1 or be represented as complete | Lightweight decision-model triage, automated multi-model routing, native apps, global deployment, advanced analytics, ML training, semantic search and rich presentation polish. |

**Historical baseline (superseded):** The following paragraph describes an earlier planning checkpoint, not the current implementation. Consult [HANDOFF_CONTEXT.md](HANDOFF_CONTEXT.md), current code and [ExecutionLog.md](ExecutionLog.md) for present scope and evidence.

Current evidence, checked 15 December 2026: `generator/` has a standalone instrumented runtime and research data; its v4 derivative remains **INCONCLUSIVE** for dataset certification. `testing-system/` exists in this workspace with draft schemas and fixture-level checks, not an implemented controller, enforced budgets, live browser integration or security sandbox. The incident application and independently verified product workflows are not established by those assets. Reinspect the workspace before implementing; these files may be absent in a different checkout. If so, create the contracts from the design instead of treating their absence as a product failure.

## 3. Responsibilities and working protocol

| Role | Responsibilities | Required handoff |
| --- | --- | --- |
| **Human owner/operator** | Decide open product and deployment choices, provide authorized credentials if needed, review data-sharing and safety boundaries, approve final claims and demonstration scope. | Record decisions, owner, date, restrictions and outstanding issues. Never put credentials in task files or logs. |
| **GPT 6.1 Terra: orchestrator, planner and high-level auditor** | Interpret requirements, sequence work, define interfaces and acceptance tests, assign bounded work, integrate and review changes, audit security/evidence and report actual results. Resolve routine choices within existing decisions; escalate only genuine decision or access blockers. | Give the coding agent exact scope, allowed paths, contract/version, prerequisites, commands and acceptance criteria; review diffs and independent evidence before marking a gate passed. |
| **Gemini 4 Hydrogen: coding agent** | Implement delegated, well-scoped tasks and focused tests within assigned paths and interfaces; document limitations and errors. Never weaken tests, broaden permissions, or alter protected data to pass a gate. | Return changed files, commands, actual outcomes, unresolved risks and contract deviations. Do not mark a task complete based solely on a self-report. |

These names describe **development-session roles**, not a selection of the runtime investigation agent's model or provider. The runtime choice and permitted data flow remain open under section 4. These are intended roles, not a guarantee that either named model or a delegation tool is available in a given session. The acting orchestrator must use an available authorized agent if delegation exists; otherwise record the limitation and execute or defer work transparently. Work concurrently only when file ownership and contracts do not conflict. The orchestrator owns shared contracts and integration; coding-agent changes remain subject to review. Protect user changes, existing datasets and unrelated files.

**Task record for each implementation unit:** ID and priority; requirement IDs and source; owner; dependencies; paths in scope; inputs/outputs and version; concrete changes; tests and commands; security/privacy and failure cases; artifacts; gate result; reviewer; known limitations. Status is `NOT STARTED`, `IN PROGRESS`, `PASS`, `FAIL`, `BLOCKED`, or `INCONCLUSIVE`. A check is `PASS` only with linked evidence, not an agent assertion. Keep review and execution results in a root-level, append-oriented work log or per-phase report; include date, commit or workspace digest, commands, exit status and artifact references. Never overwrite an earlier result without retaining its history.

## 4. Initial human setup and open decisions

1. **P0 — Confirm working boundary.** Identify the repository root, protected reference and any active services; select an isolated synthetic test environment. The operator confirms when an active stack or ownership is unclear. Do not ask for approval again where the session already authorizes isolated development.
2. **P0 — Inspect prerequisites.** Record available Node/package manager, container engine if used, browser dependencies, ports, disk space and OS; pin supported versions after compatibility checks. Identify any missing dependency and provide a reproducible install instruction. Do not assume Docker or browser availability.
3. **P0 — Confirm local demonstration settings.** Choose the incident owner/reviewer identity approach, invitation expiration and revocation, local persistence, and how an isolated test instance is identified. Record provisional choices in a short decision record, including trade-offs and migration limits. Do not expose unauthenticated control endpoints.
4. **P0 — Decide model data handling before any external call.** The human selects or authorizes a provider/model only when needed, along with permitted data classes, region, retention and costs. Start with synthetic or appropriately redacted evidence. No credential should be requested, stored or transmitted until the choice and allowed data flow are established. If unavailable, continue deterministic and product work and mark the LLM demonstration `BLOCKED`.
5. **P0 — Record domain thresholds awaiting review.** Select owners for freshness policy, location accuracy and video progress methodology; use provisional values only for controlled tests, with versioned policies and uncertainty. Do not imply assignment or operational approval.
6. **P1 — Define evidence ownership.** Decide who can view, export, correct and delete records, retention for local runs and whether any independently protected manifest is required. Production obligations depend on actual jurisdiction and use.

**Setup gate:** prerequisites and decisions have dated records; protected and test targets are unambiguous; no live credentials or services are affected. Missing human decisions block only dependent tasks, not unrelated contract, fixture or interface work.

## 5. Normalized contracts and integration rules

The orchestrator first inventories actual simulator/backend interfaces and assignment requirements by read-only inspection. The table defines the integration work to perform, not APIs already present or externally mandated standards. Prefer existing compatible interfaces; use versioned adapters where they differ. Implement runtime validation and contract tests in addition to TypeScript types. Fix the schema dialect/version and compatibility policy before sharing contracts. Treat arbitrary optional telemetry fields as data; reject malformed required fields without silently discarding safe extensions.

| Boundary | Normalize and document | Validation and failure behavior |
| --- | --- | --- |
| **Simulator → ingest** | Transport/event names, topic/device identity, payload version, optional source identity/epoch/sequence, UTC timestamps, units, coordinates and extension fields. State which values the source actually provides. | Contract fixtures for missing optional and added fields, malformed data, reconnect and epoch change. Do not invent missing sequence or timestamps; preserve unknown provenance. |
| **Incident API and live updates** | Versioned HTTP endpoints and request/response/error shapes; event names, incident/device/participant IDs, event IDs and cursor/order semantics; authentication and audience checks for HTTP, subscriptions and history. Publish a machine-readable API specification after implementation choices. | Contract and authorization tests across incidents and audiences; duplicate/replay/reconnect/idempotency tests; schema validation; closed-incident revocation. A connected socket is not proof of delivery. |
| **Persistence → product** | Canonical event/history schema, transaction boundary, ordering, idempotency key, retention and cursor semantics. Document how committed writes and fan-out stay consistent. | Test restart, duplicate writes, concurrent edits, pagination/reconnect and partial failures; distinguish accepted, persisted and observed. |
| **Product → browser** | View-model fields, per-item freshness and uncertainty, source/time, selected device, message audience and accessible status text. Specify no-update, unavailable and disconnected semantics separately. | Multi-context tests verify visible user meaning, not only transport or DOM presence; test narrow screens, stale data and denied access. |
| **Media and map adapters** | Feed/device identity and media observation capability; coordinate reference system, units, geometry/version and documented transformation; versioned error budget and observation window. | Fixtures and actual isolated browser observations for wrong feed, static/moving/frozen video, position/identity and tolerance boundaries. Return unknown where evidence or approved tolerance is missing. |
| **Evidence and oracle** | Versioned requirement, observation, finding and artifact schemas; UTC timestamps plus process-local monotonic durations; evidence IDs, provenance, redaction and clock uncertainty. Define event- versus time-driven rules. | Schema and cross-reference validation; hand-reviewed independently computed cases; no cross-process monotonic subtraction; preserve unknowns and clock limits. |
| **Controller → tools/model** | Seven proposed tools and scoped argument/result schemas in `testing-system/contracts/`; provider-neutral request, structured response, tool call, error and usage shapes; model/configuration trace. | Validate all inputs and outputs at runtime, authorize run/participant scope, enforce deadlines, artifact and call budgets outside the model; reject unknown tools and injected instructions. |
| **Evaluator → investigator** | Private injection metadata stays evaluator-only; investigator receives a minimal authorized observation DTO and opaque references. Finalize verdict before evaluator reveals expected outcome. | Separate identity/process and restricted filesystem/network; test direct and indirect leaks including values, timing, errors, traces and tool outputs. An allowlist function alone is not a security boundary. |

For IDs, specify format, uniqueness and scope; do not encode secret fault information in identifiers. Use UTC wall-clock values with explicit uncertainty for cross-process comparisons; use monotonic time only for local durations. Define canonical units, coordinate reference, null versus absent behavior, error codes, versioning, limits, timeouts, retries and idempotency before integration. JSON/NDJSON, HTTP and WebSocket conventions are implementation choices; no standard or numeric latency threshold is deemed satisfied merely by naming it.

## 6. Phase plan

Phases are ordered by dependencies, not a requirement that every task be strictly serial. Each phase has a gate; record per-task and per-gate evidence. Failed or unavailable evidence is not a pass. The orchestrator delegates implementation in bounded slices and reviews integration and risk.

### First checkpoint — thin end-to-end slice

For a two-day timebox, prioritize a working isolated path over completing each phase in full before integrating. This is a scheduling target, not a guarantee that the full assignment can be delivered in two days. Trace all requirements early and do not silently downgrade required work.

1. Establish the minimum G0/G1 foundations: identified isolated target, safe controls, essential schemas, synthetic data, scoped server-side access and reproducible startup.
2. Implement only the incident lifecycle, shared drone state, essential freshness and participant/marker operations needed for two authorized browser sessions. Include minimum persistence/reconnect behavior needed to support the scenario; defer broader history and infrastructure to their respective tasks, not out of the assignment.
3. Exercise a healthy reconnect and shared-marker flow in the real isolated product, recording source, service and visible browser observations. Add one controlled defect when the test environment supports safe injection; label any missing observation or unrun case explicitly.
4. Produce a deterministic, evidence-linked finding and record what cannot yet be concluded. This checkpoint is a development milestone, **not** G2–G6 or proof of blind agent evaluation. The independent oracle, private evaluator boundary, configured model and remaining requirements retain their separate gates.

Suggested checkpoints: first day for inventory, minimum contracts and a running two-user slice; second day for reconnect/marker evidence, bounded investigation and the highest-risk remaining requirements. Adjust to actual availability, test results and blockers. The orchestrator maintains a short dependency and risk list and escalates time trade-offs; access controls, protected-folder isolation and truthful evidence are never waived for speed.

### Phase 0 — Inventory and traceability (P0)

- [ ] **T0.1** Review both PDFs against the initial [requirements register](requirements.md), verify its completeness and expand §6 moments and all testing levels into individual scenarios and evidence. Identify all required product and assignment deliverables, including items beyond the core demo. Flag ambiguity for human decision; do not invent assignment-mandated thresholds.
- [ ] **T0.2** Inventory root-level code, existing contracts, runtime capabilities, scripts and test targets; record what is implemented, verified, proposed or blocked. Identify any existing user changes without modifying them.
- [ ] **T0.3** Establish baseline commands and results for applicable existing tests, using only permitted isolated assets; document prerequisites, failures and timestamps. Do not run fault/reset scripts against an unidentified service.
- [ ] **T0.4** Produce an ownership map and parallel work packages with paths and contract versions; keep integration ownership with the orchestrator.

**Gate G0:** traceability covers both PDFs; protected path and running targets are identified; baseline and omissions are recorded. Missing tool access or uncertainty is visible as `BLOCKED`/`INCONCLUSIVE`.

### Phase 1 — Shared contracts and secure local foundation (P0)

- [ ] **T1.1** Decide root-level package boundaries and pinned tooling; establish reproducible local startup, shutdown and readiness with isolated configuration, distinct storage and collision-safe endpoint allocation. Document how to identify and refuse non-test targets.
- [ ] **T1.2** Implement and version normalized contract schemas and adapters from section 5; define compatible change rules and a small set of golden valid/invalid examples. Audit and reconcile the existing draft `testing-system/` schemas with actual interfaces instead of assuming they are complete. If absent in the active checkout, create them using the design's sections 4.3 and 8.4–8.6.
- [ ] **T1.3** Define requirement-to-check mapping and four-verdict finding contract; include evidence sufficiency, independently derived expectation, timing and unknown reasons. Tests must prove missing evidence cannot produce `PASS` or unsupported `FAIL`.
- [ ] **T1.4** Implement least-privilege configuration, secrets outside source control, synthetic-data defaults, request validation, bounded logs and redaction; ensure control APIs are accessible only within the isolated test environment.
- [ ] **T1.5** Add contract compatibility, malformed-input, cross-scope access, configuration and startup-failure tests. Test actual runtime validation, not schema file presence alone.

**Gate G1:** clean isolated startup and teardown, exercised contract tests and documented security boundaries. No secrets or protected-folder writes; environment failures are visible and do not result in a pass.

### Phase 2 — Incident product core and first vertical slice (P0; P1 where assignment requires broader scope)

- [ ] **T2.1** Implement incident creation, join/invite and closure using the approved identity model; enforce incident and audience authorization server-side for reads, writes, live subscriptions, history and media. Test unauthorized access, token scope and revocation, including already connected sessions.
- [ ] **T2.2** Implement durable incident events and a shared picture for at least two isolated participants: participants, simulated drones, selected device and authorized shared updates. Establish ordering, deduplication, persistence and reconnect reconciliation.
- [ ] **T2.3** Implement participant contributions and shared markers/messages with source, timestamps, uncertainty and audience. Make urgency and report qualification explicit; apply relevance after access checks and retain access to the complete authorized feed.
- [ ] **T2.4** Implement per-item five-state freshness with versioned provisional rules, unknown handling and separate source/client disconnect semantics. Test stale replays, delays, absence, boundaries and recovery; never infer current location from an old event.
- [ ] **T2.5** Build usable desktop and mobile participant views with visible connection/item state, keyboard-accessible essential actions and honest loading/error states. Implement late-join briefing and authorized read-only history to the extent required by the traced requirements.
- [ ] **T2.6** Implement media availability and selection only against an isolated available media service; verify frame progress separately under Phase 4. If not observable, show honest unavailable/unknown and track the assignment requirement as incomplete.

**Gate G2:** repeatable isolated two-participant walk-through with actual server authorization checks, shared state, visible freshness, disconnect/reconnect and evidence of persistence. Each traced requirement has a test or an explicit remaining gap; no implication of operational readiness.

### Phase 3 — Deterministic evidence, observation and oracle (P0)

**Reuse audit before implementation:** inspect `generator/src/contracts.mjs`, `reconciler.mjs`, `freshness.mjs` and `validate-attempt.mjs`, `generator/tests/oracle-reference.mjs`, and `generator/e2e/cockpit-e2e.mjs` as existing starting points. Record applicable contracts, tests, limitations and the adaptation decision; reuse through a versioned interface where suitable, and do not duplicate or rewrite them without a reason. These assets do not establish product behavior, independent human oracle review, or a blind boundary. The existing browser script can mutate simulator state; never run it before confirming an isolated target and safe controls. Preserve the generator's source and research outputs unless a separate scoped task authorizes changes.

- [ ] **T3.1** Capture source, product and independent browser observations with run IDs, context, event identities, timestamps, uncertainty and loss indicators. Capture screenshots/traces when relevant; avoid secrets and redact before storage/export. Verify target identity before browser-driven mutations.
- [ ] **T3.2** Implement a bounded artifact writer and per-run manifest with code/config/policy versions, artifact hashes, retained invalid attempts and diagnostic reasons. Prevent path traversal, silent log loss and overwriting finalized artifacts. Independently protect expected hashes if claiming tamper evidence.
- [ ] **T3.3** Build deterministic checks for freshness, ordering/replay, identity, connection/recovery, shared state and access. Validate schema and cross-references; derive expectations independently from the observation under test.
- [ ] **T3.4** Establish separately authored, hand-reviewed oracle cases for boundary timing, unknown clocks, late subscriptions, replay, missing evidence and access denial. Do not use held-out bug outcomes to tune the oracle.
- [ ] **T3.5** Produce versioned `PASS`/`FAIL`/`INCONCLUSIVE`/`BLOCKED` findings with requirement, rule, evidence and reproduction; record uncertainty and missing evidence. Verify explanations remain faithful to recorded facts.

**Gate G3:** hand-reviewed oracle cases and automated negative cases pass; run artifacts reconstruct a finding; intentionally missing/ambiguous observations produce the appropriate non-pass verdict. Known clock limitations and collection loss remain explicit.

### Phase 4 — Live browser, map and media validation (P0 for core browser; P1 for media/map coverage)

- [ ] **T4.1** Start an identified, isolated product stack and two independent browser contexts. Run healthy disconnect/reconnect, including movement while disconnected and latest-state convergence. Verify visible selected device, age and status against correlated evidence.
- [ ] **T4.2** Run a distinct marker-sharing case, late join and authorization/closure cases. Exercise a switchable defect only in the isolated stack and preserve healthy and defect observations.
- [ ] **T4.3** Define map reference system, transformation, source precision, time uncertainty and error budget; test known coordinates, stale positions, wrong-device attribution and tolerance boundaries. Obtain owner review before treating a tolerance as approved.
- [ ] **T4.4** If video is in scope, define feed identity and decoded-frame progress observation; test controlled moving and static scenes, frozen/stalled playback, wrong feed and reconnect. Unchanged pixels or a status badge alone cannot prove a freeze or live video.
- [ ] **T4.5** Review actual screenshots/traces for visual meaning, accessibility of essential controls, redaction and reproducibility; record environment/browser versions and failures.

**Gate G4:** actual isolated product execution produces reviewable healthy and defect evidence. Map/media checks are passed only with approved, measured tolerances and sufficient observations; otherwise report their independent status as `BLOCKED` or `INCONCLUSIVE`.

### Phase 5 — Controller, provider adapter and enforced blindness (P0 for claimed agent evaluation)

- [ ] **T5.1** Implement the controller and the seven scoped tool interfaces specified in the design; validate arguments/results, authorize scenario/run/participant scope and implement errors without leaking private configuration. No arbitrary shell, file, URL or fault-selection tool.
- [ ] **T5.2** Enforce configured call, model, elapsed-time and artifact-size budgets outside the model. Test limits, cancellation, timeouts, partial outputs, malformed structured responses and exhausted budgets. Preserve independently supported deterministic results.
- [ ] **T5.3** Implement separate evaluator and investigator identities/processes with restricted storage, environment, credentials, network and tool access. Use strictly validated observations and minimize side channels in IDs, paths, errors, timing and traces. Do not claim isolation based on the current projection function.
- [ ] **T5.4** Implement a provider-neutral adapter with one explicitly configured approved general-purpose model. Record provider/model/version where available, prompt and tool versions, redaction, usage and errors. No automatic cloud fallback; do not transmit unapproved data. Keep lightweight models and multi-model routing optional.
- [ ] **T5.5** Verify canary-based direct and indirect disclosure attempts, cross-run access, adversarial UI/log text, encoded/nested values and early verdict disclosure. Inspect actual model-facing traffic and tool access; document residual side-channel risk. Finalize findings before private evaluation comparison.

**Gate G5:** independent review confirms access boundaries, enforced budgets and leakage tests on the actual deployed test configuration. A provider test uses explicitly authorized data; absent credentials or provider access block that demonstration without erasing deterministic results. Security tests provide evidence, not a proof of absence of all leaks.

### Phase 6 — Evaluate the tester and deliver the assignment (P0/P1)

- [ ] **T6.1** Define a versioned hidden bug matrix and independently switchable cases: healthy, stale-as-live, older position overwrites newer after reconnect, wrong drone, missing shared marker and unavailable dependency. State expected observable behavior and evidence before execution.
- [ ] **T6.2** Run blinded healthy/defect pairs against isolated instances; lock findings before evaluation. Record detection and false alarms by case, blocked/inconclusive cases, elapsed time and model/tool cost. Report raw counts with small samples.
- [ ] **T6.2a** Compare the deterministic no-model baseline with the configured investigation agent on the same frozen cases where both can run, retaining separate results and evidence. Do not claim an agent improvement from unmatched scenarios or a small sample. Lightweight-model comparison remains optional T7.1.
- [ ] **T6.3** Trace every assignment requirement to implementation, evidence and outcome. Identify unmet, untested or blocked items, media/geospatial limitations, security and privacy assumptions, and the protected-folder boundary. Do not claim an unrun script or fixture as live product verification.
- [ ] **T6.4** Deliver reproducible setup and demo instructions, evidence references and versioned configuration. Prepare both required submission items: an accessible design document of at most two pages and an accessible video of at most ten minutes with approximately one minute showing one or two bugs caught by the tester; the submitter explains the work in their own voice. Cover the assignment's required design topics, and human-review final claims, handoff and applicable legal/security considerations. See SA-05–SA-07 in the requirements register.

**Gate G6:** reviewer can reproduce the healthy and injected runs, follow findings to requirements and evidence, verify blindness controls and understand all incomplete requirements. No unsupported product, dataset, security, compliance or real-world deployment claims.

### Phase 7 — Optional expansion, only after essential gates

- [ ] **T7.1** Evaluate optional lightweight decision-model triage only if it solves a measured problem; use task-specific blind evaluation, abstention and privacy review. It cannot override deterministic evidence.
- [ ] **T7.2** Consider model routing, advanced observability, analytics, semantic retrieval, 3D enhancements or global deployment only against a documented need and budget.
- [ ] **T7.3** Promote or train from a dataset only after task/feature definition, independent label review, scenario-family split isolation, defensible timing bounds, provenance and release approval. Preserve original and derived datasets; the existing v4 remains research-only until its gates close.

## 7. Cross-cutting quality and compliance gates

Apply these to every phase as relevant, with concrete test records rather than blanket checkmarks:

1. **Requirement and contract traceability:** every feature/check maps to an assignment requirement or explicitly labeled design enhancement; version changes and compatibility are reviewed.
2. **Security and privacy:** least privilege, authorized data flow, safe secrets, isolated targets, server-side access enforcement, bounded input/output and untrusted-content handling. Review logs, traces and screenshots for sensitive data.
3. **Evidence quality:** independently derived expectations, sufficient observation windows, explicit unknowns and uncertainty, raw/derived separation, clock limitations, provenance and artifact integrity. Local hashes alone are not legal immutability.
4. **Correct failure behavior:** test disconnection, timeouts, replay, resource exhaustion, unavailable dependencies, missing data, malformed input and logging loss. A harness fault is not automatically a product fault.
5. **Integration and usability:** independently test boundaries, a running multi-participant vertical slice, essential mobile/accessibility paths and user-visible semantics. Unit tests alone do not establish end-to-end behavior.
6. **Review and reproducibility:** orchestrator reviews the coding agent's diff and test outcomes, verifies no protected paths changed, documents remaining risk and records exact versions/commands. Human review is required where explicitly identified above.

## 8. Handoff template

```text
Task ID / priority / owner:
Requirement(s) and design references:
Dependencies and current gate:
Allowed files and protected paths:
Inputs, outputs, contract and version:
Concrete steps and explicitly excluded scope:
Security, privacy and failure cases:
Commands and acceptance evidence:
Changed files and actual results:
Open risks / follow-up / gate status:
Orchestrator review and date:
```

## 9. Immediate next actions

1. Complete Phase 0 requirements traceability and environment inventory; reconcile any conflicting requirements and preserve the reference folder.
2. Decide the smallest incident lifecycle and evidence contract that supports the two-participant vertical slice; assign non-overlapping Phase 1 tasks to the coding agent where available.
3. Develop the isolated product slice and independent deterministic evidence in parallel only after shared interfaces are agreed. Keep model choice and optional triage out of the critical path until an authorized provider decision is needed.
4. Reassess remaining assignment coverage and gates after the first actual end-to-end isolated run; adjust priority without hiding incomplete requirements.


## 10. Current critical path (15 December 2026)

These entries supplement the phase gates above; they do not mark full requirements complete.

1. **T5.3/T5.5 � Enforce the actual investigator boundary.** The model loop now runs in a Node-permission child with brokered access; healthy/defect aliases are randomized. Same-user isolation is insufficient. Implement restricted OS identity/storage/network, side-channel controls and real adversarial tests on the deployed investigator. Docker availability alone does not pass the gate.
2. **T2.2/T2.6/T4.3/T4.4 � Connect product telemetry, map and media.** An opt-in owned local simulator child now supplies a two-drone position/battery/status view to authenticated participants; the coordinate panel now has an opt-in, incident-authenticated prerecorded synthetic video sample tied to selection, with decoder progress and disconnect handling. It is not a real or upstream-live drone feed. Integrate an isolated simulator video source, verify identity, network/freeze/recovery and keep unsupported observations inconclusive.
3. **T2.3/T2.5 � Close user workflow gaps.** Draft preservation across freshness updates and offline send failures is implemented and browser-tested; client-reported receipts and explicit participant acknowledgements cover send-time recipients and reconnect; message presentation orders direct and urgent updates while retaining the authorized feed; a scoped late-join snapshot briefing is browser-tested. Prioritize identity assurance, richer relevance signals, complete timeline/history and accessible mobile actions. Retain the unresolved reviewer policy as a decision.
4. **T3.3/T3.4/T6.1/T6.2 � Validate tester independently.** Hand-review oracle cases, complete wrong-device/unavailable-dependency and network scenarios, protect expected outcomes, run controlled healthy/defect matrix and report false alarms, unknowns and budgets.
5. **T6.3/T6.4 � Deliver evidence.** Reconcile each requirement to actual runs, refresh the concise design PDF, reproduce the demo, verify page count/readability and record the owner-voiced video. Keep dataset training optional until its separate quality gates pass.
