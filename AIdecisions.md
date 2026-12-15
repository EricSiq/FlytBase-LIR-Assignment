# AI Implementation Decision and Audit Log

**Purpose:** Record meaningful decisions made or proposed by coding agents during implementation, and the orchestrator's independent review. This log complements [DecisionsPlanned.md](DecisionsPlanned.md), [DesignDoc.md](DesignDoc.md), [Tasks.md](Tasks.md) and [requirements.md](requirements.md); it does not replace them or authorize changes to user decisions.  
**Initial status:** No implementation-agent decisions have been independently audited in this log yet. Existing project decisions are documented in the linked files; do not fabricate prior agent actions or reviews.

## When an entry is required

Record decisions that change architecture, contracts, dependencies, security or privacy, data access, evidence and verdict rules, test scope, requirements interpretation, persistence, deployment, protected paths, significant performance trade-offs, or a previously agreed design. Also record deviations, deferred work and rejected alternatives that affect acceptance. Routine local naming or formatting choices do not each need an entry; group related low-impact decisions in a task handoff.

The coding agent proposes and records its rationale and actual evidence. The orchestrator independently checks the diff, tests, requirements, safety and remaining uncertainty, then records the review. The human decides when the choice requires product ownership, externally shared data authorization or another genuinely unavailable decision; routine implementation choices within existing authority should proceed. Neither a self-reported passing test nor the presence of this file is approval.

## Review rules

1. Before implementing, check the PDFs, user instructions, design and existing relevant decisions. Identify explicit conflicts and open assumptions. The protected `flytbase-ahc-swe-qa-hackathon/` folder remains untouched.
2. Give each entry a unique `AID-YYYYMMDD-NNN` ID. Record task and requirement IDs, author/agent role, timestamp and affected files/contracts. Do not infer the actual model or provider from a role name.
3. Separate **proposed**, **implemented**, **independently reviewed** and **verified in execution**. A design can be accepted while its implementation remains unverified. Use statuses `PROPOSED`, `ACCEPTED`, `REJECTED`, `SUPERSEDED` or `BLOCKED`, and a separate verification outcome `NOT RUN`, `PASS`, `FAIL`, `BLOCKED` or `INCONCLUSIVE`.
4. Capture alternatives and reasons, operational/security/privacy impact, data exposure, compatibility, requirements and affected tests. Include actual commands, result and artifact references where available; do not include secrets, private incident content or hidden injection values.
5. The orchestrator records evidence inspected, any defects, unresolved risks, reviewer and review date. If independent review has not happened, explicitly say **pending**. Human approval is recorded only if actually granted.
6. Do not rewrite an earlier decision to conceal history. Append a correction or superseding entry, link both IDs and update the design/contracts/tasks as needed. Protect evaluation-private information: a decision log is not a channel for revealing active bugs to the investigator.
7. Revisit decisions at integration, failed gates and release. Note who owns follow-up and the specific condition for closure. Local hashes and append-oriented Markdown support review but do not alone provide tamper-proof custody or legal compliance.

## Decision entry template

```markdown
### AID-YYYYMMDD-NNN — Short decision title

- **Date / author / role:**
- **Task / requirements / design references:**
- **Status / implementation status / verification outcome:**
- **Context and problem:**
- **Decision and scope:**
- **Alternatives considered and reasons:**
- **Assumptions and constraints:**
- **Security, privacy, evidence and compatibility impact:**
- **Affected files, contracts and versions:**
- **Tests and evidence:** commands, actual result, artifact references; or NOT RUN and why.
- **Risks, limitations and follow-up owner:**
- **Independent orchestrator review:** reviewer, date, evidence examined, result; or PENDING.
- **Human decision, if required:** decision and date; or NOT REQUIRED / PENDING.
- **Supersedes / superseded by:**
```

## Implementation decisions

### AID-20261215-001 — Isolated zero-dependency Node foundation and non-test-target guard (`WP-1.1`)

- **Date / author / role:** `2026-12-15T14:24:49+05:30` / Implementation Agent (`Gemini 4 Hydrogen` role)
- **Task / requirements / design references:** `WP-1.1` (`T1.1`, `T1.4`), `DesignDoc.md §4.4, §12.1–12.2`, `NFR-04`
- **Status / implementation status / verification outcome:** `ACCEPTED (provisional)` / `IMPLEMENTED` / `PASS` (4/4 self-reported unit tests; independent review pending)
- **Context and problem:** `WP-1.1` requires an isolated `incident-service` foundation with validated configuration, loopback-only binding, collision-safe ports, readiness, clean shutdown, and non-test-target refusal before any contracts or product logic are added.
- **Decision and scope:** Implemented `incident-service/` using Node standard library (`node:http`, `node:fs`, `node:os`, `node:path`) with zero external npm dependencies. Enforced `INCIDENT_ENV_MODE=isolated-test`, loopback-only `INCIDENT_HOST` and `INCIDENT_SIMULATOR_URL`, OS-assigned port `0` default, refusal of reserved starter ports (`4000`, `4010`) and protected paths (`flytbase-ahc-swe-qa-hackathon`, `generator/output`), bounded `INCIDENT_LOG_MAX_BYTES`, and `safeConfigSummary` key redaction.
- **Alternatives considered and reasons:** Adding Express/Fastify or `dotenv` now was rejected to avoid unrequested dependency bloat and keep startup deterministic on `Node v25.9.0`.
- **Assumptions and constraints:** Assumes local Node execution (`>=20` ESM/`fetch`); HTTP framework or persistence engine can be introduced in `WP-2.1` once `Tasks.md §4.3` persistence choices are confirmed.
- **Security, privacy, evidence and compatibility impact:** Refuses non-loopback hosts/URLs, non-test modes, reserved starter ports, and protected-folder paths at config load; redacts secret-like keys in `safeConfigSummary`. No secrets committed (`infrastructure/.env.example` contains synthetic defaults only).
- **Affected files, contracts and versions:** `incident-service/package.json`, `incident-service/src/config.mjs`, `incident-service/src/server.mjs`, `incident-service/tests/startup.test.mjs`, `infrastructure/.env.example`.
- **Tests and evidence:** `cd incident-service; npm test` (`2026-12-15T14:24:49.5925218+05:30`) → exit `0`, `4/4 passed` (`115.376 ms`).
- **Risks, limitations and follow-up owner:** Only `/healthz` and `/readyz` exist; incident APIs, auth, persistence, and normalized schemas belong to `WP-1.2`/`WP-2.1`. Follow-up owner: Orchestrator (`WP-1.1` review).
- **Independent orchestrator review:** PENDING.
- **Human decision, if required:** NOT REQUIRED (within `WP-1.1` scope; `Tasks.md §4.3` persistence/identity remains open for `WP-2.1`).
- **Supersedes / superseded by:** Superseded in part by `AID-20261215-002` (synthetic-only simulator target, owned test-root symlink/junction guard, bounded allowlist summary, and owned-dir cleanup).

### AID-20261215-002 — Hardened WP-1.1 target isolation, owned test root, allowlist summary, and cleanup

- **Date / author / role:** `2026-12-15T14:37:06+05:30` / Implementation Agent (`Gemini 4 Hydrogen` role)
- **Task / requirements / design references:** `WP-1.1` (`T1.1`, `T1.4`), `DesignDoc.md §4.4, §12.2`, `NFR-04`
- **Status / implementation status / verification outcome:** `ACCEPTED (provisional)` / `IMPLEMENTED` / `PASS` (5/5 self-reported unit tests; security acceptance and independent orchestrator review pending)
- **Context and problem:** `AID-20261215-001` permitted non-synthetic loopback `INCIDENT_SIMULATOR_URL` values without an authenticated isolated-target mechanism, lacked owned-test-root confinement and symlink/junction checks before writes, used a key-redaction filter instead of a strict allowlist in `safeConfigSummary`, and did not clean up service-owned temporary directories on shutdown or failed startup.
- **Decision and scope:** Updated `incident-service/src/config.mjs` and `incident-service/src/server.mjs` to: (1) reject any non-`synthetic` `INCIDENT_SIMULATOR_URL`; (2) confine `dataDir` strictly within `getOwnedTestRoot()` (`realpathSync` + `lstatSync` symlink/junction checks on every path component before `mkdirSync`/`accessSync`); (3) replace `safeConfigSummary` with a 7-field bounded allowlist (`envMode`, `host`, `port`, `simulatorTarget`, `logMaxBytes`, `syntheticOnly`, `ownedTempDir`); and (4) remove only `ownedTempDir` directories in `close()` and `start()` failure catch, preserving caller-supplied directories.
- **Alternatives considered and reasons:** Keeping loopback `INCIDENT_SIMULATOR_URL` support was rejected until an authenticated isolated-target handshake exists.
- **Assumptions and constraints:** Caller-supplied `INCIDENT_DATA_DIR` must reside inside `INCIDENT_TEST_ROOT` (or `tmpdir()/incident-service-runs`) with no symlink/junction components.
- **Security, privacy, evidence and compatibility impact:** **Distinction:** `5/5` focused unit/negative tests passed, but formal security acceptance and independent orchestrator review remain **PENDING** (unit tests do not establish full OS/process sandbox isolation).
- **Affected files, contracts and versions:** `incident-service/src/config.mjs`, `incident-service/src/server.mjs`, `incident-service/tests/startup.test.mjs`.
- **Tests and evidence:** `cd incident-service; npm test` (`2026-12-15T14:37:06.9713618+05:30`) → exit `0`, `5/5 passed` (`173.7841 ms`).
- **Risks, limitations and follow-up owner:** Non-synthetic simulator integration is blocked until an authenticated isolated-target mechanism is designed in `WP-1.2`/`WP-2.1`. Follow-up owner: Orchestrator.
- **Independent orchestrator review:** PENDING.
- **Human decision, if required:** NOT REQUIRED.
- **Supersedes / superseded by:** Supersedes `AID-20261215-001` simulator-URL, `dataDir`, summary, and cleanup behavior; superseded in part by `AID-20261215-003`.

### AID-20261215-003 — Validate config before directory creation, remove test-root override, and separate junction test (`WP-1.1`)

- **Date / author / role:** `2026-12-15T14:42:29+05:30` / Implementation Agent (`Gemini 4 Hydrogen` role)
- **Task / requirements / design references:** `WP-1.1` (`T1.1`, `T1.4`), `DesignDoc.md §4.4, §12.2`
- **Status / implementation status / verification outcome:** `ACCEPTED (provisional)` / `IMPLEMENTED` / `PASS` (6/6 self-reported unit tests; independent orchestrator review & security acceptance pending)
- **Context and problem:** Orchestrator review of `AID-20261215-002` found: (1) `getOwnedTestRoot()`/`mkdtempSync()` ran before `logMaxBytes` validation; (2) `INCIDENT_TEST_ROOT` allowed an arbitrary test-root override; (3) the junction test failed (`EPERM`) in a restricted environment when bundled with other negative checks.
- **Decision and scope:** Removed `INCIDENT_TEST_ROOT` override so `loadConfig()` uses only the fixed `realpathSync(tmpdir())/incident-service-runs` root; reordered `loadConfig()` to validate all scalar/path rules (including ancestor symlink/junction and protected-segment checks) before calling `mkdirSync` or `mkdtempSync`; separated the junction test so `EPERM`/`EACCES` reports `BLOCKED` (skipped) rather than a passing security claim.
- **Alternatives considered and reasons:** Constraining `INCIDENT_TEST_ROOT` via an env allowlist was unnecessary for `WP-1.1`; a fixed OS-temp root is simpler and eliminates arbitrary root injection.
- **Assumptions and constraints:** User-space `lstatSync`/`realpathSync` checks reduce accidental symlink/junction redirection before writes, **but do not provide race-free TOCTOU or kernel-enforced filesystem isolation**.
- **Security, privacy, evidence and compatibility impact:** `6/6` tests passed on this host (`156.3056 ms`); security acceptance and independent orchestrator review remain **PENDING**.
- **Affected files, contracts and versions:** `incident-service/src/config.mjs`, `incident-service/tests/startup.test.mjs`.
- **Tests and evidence:** `cd incident-service; npm test` (`2026-12-15T14:42:29.0573152+05:30`) → exit `0`, `6/6 passed` (`156.3056 ms`).
- **Risks, limitations and follow-up owner:** User-space path checks are not race-free; process/OS sandbox isolation is deferred to `WP-5.3`. Follow-up owner: Orchestrator.
- **Independent orchestrator review:** PENDING.
- **Human decision, if required:** NOT REQUIRED.
- **Supersedes / superseded by:** Supersedes `AID-20261215-002` test-root override and validation ordering.

### AID-20261215-004 — Vertical-slice shared-contracts (`v1`) and testing-system runtime validators (`WP-1.2`)

- **Date / author / role:** `2026-12-15T14:50:19+05:30` / Implementation Agent (`Gemini 4 Hydrogen` role)
- **Task / requirements / design references:** `WP-1.2` (`T1.2`, `T1.3`, `T1.5`), `DesignDoc.md §5`, `requirements.md` (`FR-1.6`, `FR-3.1`–`FR-3.3`, `FR-4.3`, `NFR-01`)
- **Status / implementation status / verification outcome:** `ACCEPTED (provisional)` / `IMPLEMENTED` / `PASS` (5/5 `shared-contracts`, 6/6 `testing-system` self-reported; independent orchestrator review pending)
- **Context and problem:** Auditing `testing-system/contracts/` showed `requirement:v1`, `finding:v1`, `budget:v1`, and `tools.v1` existed only as static JSON drafts with no runtime validators, no `finding:v1` builder, and no product-boundary schemas for telemetry (`FR-3.3`), incident-scoped markers (`FR-1.6`, `FR-4.3`), or 5-state freshness (`NFR-01`).
- **Decision and scope:** Created `shared-contracts/` (`telemetry.v1`, `marker.v1`, `freshness.v1` JSON Schemas + `src/validate.mjs` with `normalizeTelemetry` preserving `FR-3.3` dynamic fields and `null` missing `sequence`, `validateMarkerEvent`, `assertIncidentScope`, `validateFreshnessView`). Added `testing-system/src/validate.mjs` (`validateRequirement`, `validateFinding`) and `testing-system/src/verdict.mjs` (`evaluateFreshnessFinding` enforcing `evidenceRefs >= 1` for `PASS`/`FAIL` and `uncertainty >= 1` for `INCONCLUSIVE`/`BLOCKED`).
- **Alternatives considered and reasons:** Adding `ajv` was deferred to avoid unrequested dependency bloat (`ponytail`); lightweight pure-JS validators enforce the exact closed-object rules in `v1` schemas.
- **Assumptions and constraints:** `tools.v1.json` remains `proposed-not-implemented` until `WP-5.1`. Prototype-pollution keys (`__proto__`, `constructor`, `prototype`) and non-finite numbers are rejected in telemetry extensions.
- **Security, privacy, evidence and compatibility impact:** Enforces incident-scope checks and prevents missing evidence from producing `PASS`/`FAIL`. `WP-1.1`'s junction test and filesystem security gate remain **OPEN**; formal security acceptance is **PENDING**.
- **Affected files, contracts and versions:** `shared-contracts/{package.json,schemas/*.schema.json,src/validate.mjs,tests/contracts.test.mjs}`, `testing-system/src/{validate,verdict}.mjs`, `testing-system/tests/verdict-validation.test.mjs`.
- **Tests and evidence:** `cd shared-contracts; npm test` → exit `0`, `5/5 passed` (`60.9967 ms`); `cd testing-system; npm test` → exit `0`, `6/6 passed` (`63.6455 ms`).
- **Risks, limitations and follow-up owner:** Pure-JS validators cover `v1` schemas; full `modelTrace`/`humanReview` nested sub-schema validation and Phase 5 `budget`/`tools.v1` runtime validation are deferred to `WP-5.1`/`WP-5.2`. Follow-up owner: Orchestrator.
- **Independent orchestrator review:** PENDING.
- **Human decision, if required:** NOT REQUIRED.
- **Supersedes / superseded by:** None.

### AID-20261215-005 — Isolated two-participant incident lifecycle, scoped tokens, and closure revocation (`WP-2.1`)

- **Date / author / role:** `2026-12-15T14:53:22+05:30` / Implementation Agent (`Gemini 4 Hydrogen` role)
- **Task / requirements / design references:** `WP-2.1` (`T2.1`, `T2.2`), `FR-1.1`–`FR-1.6`, `FR-4.3`, `NFR-04`
- **Status / implementation status / verification outcome:** `ACCEPTED (provisional)` / `IMPLEMENTED` / `PASS` (9/9 self-reported `incident-service` tests; independent orchestrator review pending)
- **Context and problem:** Needed the smallest isolated incident lifecycle (`create`, `invite/join`, `GET`, live `SSE` stream, shared marker via `shared-contracts`, `close`) with server-side incident-scoped authorization and immediate closure revocation.
- **Decision and scope:** Added `incident-service/src/store.mjs` (atomic JSON persistence confined to `config.dataDir`), `incident-service/src/incidents.mjs` (SHA-256 hashed scoped `ownerToken`, `inviteToken`, and `participantToken` verified with `timingSafeEqual`; `validateMarkerEvent` and `assertIncidentScope` from `shared-contracts`; SSE stream fan-out and immediate termination on closure), and wired `/v1/incidents*` routes in `server.mjs`.
- **Alternatives considered and reasons:** Adding WebSocket/SQLite libraries was deferred to avoid unrequested dependency bloat (`ponytail`); Node `http` + SSE + local JSON suffices for the isolated two-participant vertical slice.
- **Assumptions and constraints:** **Unresolved reviewer-history policy:** `FR-1.5` / `M-6.7e` (*no outsider sees anything after closure*) vs `FR-5.2` (*post-closure reviewer inspection*) remains **UNDECIDED**; no approval is invented. Closure currently returns `403 incident-closed` on live endpoints/streams for all tokens, and post-closure read-only history is deferred to `WP-2.2b` pending human/orchestrator decision.
- **Security, privacy, evidence and compatibility impact:** Enforces server-side token scope (`401` missing/invalid, `403` cross-incident/non-owner/closed) and revokes active SSE streams on closure. Does not close `WP-1.1`'s pending filesystem security gate.
- **Affected files, contracts and versions:** `incident-service/src/{store,incidents,server}.mjs`, `incident-service/tests/incidents.test.mjs`, consuming `@incident/shared-contracts` `v1`.
- **Tests and evidence:** `cd incident-service; npm test` (`2026-12-15T14:53:22.3040100+05:30`) → exit `0`, `9/9 passed` (`269.196 ms`).
- **Risks, limitations and follow-up owner:** Single-process local JSON store assumes no multi-process concurrent writes; 5-state freshness and drone telemetry ingestion belong to `WP-2.2a`. Follow-up owner: Orchestrator & Human owner (`FR-1.5` vs `FR-5.2`).
- **Independent orchestrator review:** PENDING.
- **Human decision, if required:** PENDING for post-closure reviewer access (`FR-1.5` vs `FR-5.2`).
- **Supersedes / superseded by:** None.

### AID-20261215-006 — Durable event ordering, clientEventId deduplication, and reconnect reconciliation (`WP-2.1`)

- **Date / author / role:** `2026-12-15T14:55:23+05:30` / Implementation Agent (`Gemini 4 Hydrogen` role)
- **Task / requirements / design references:** `WP-2.1` (`T2.2`), `FR-2.2`, `FR-4.3`, `FR-4.4`, `NFR-01`, `NFR-05`
- **Status / implementation status / verification outcome:** `ACCEPTED (provisional)` / `IMPLEMENTED` / `PASS` (12/12 self-reported `incident-service` tests; independent orchestrator review pending)
- **Context and problem:** Two-participant shared state requires durable monotonic ordering (`seq`), idempotent deduplication across retries, source/time + uncertainty preservation, and reconnect catch-up without dropping or duplicating updates.
- **Decision and scope:** Extended `incident-service/src/incidents.mjs` and `server.mjs` with: (1) monotonic `nextSeq` and durable `events[]` in `incidents.json`; (2) `POST /v1/incidents/:id/position` updating `lastPosition` + provisional 5-state freshness (`validateFreshnessView`); (3) `dedupKey` (`actorId:kind:clientEventId`) returning `200 { deduplicated: true }` on replay; (4) `sourceTimestampUtcMs` + `receivedAtUtcMs` + explicit `uncertainty` (`source-timestamp-missing`, `source-clock-ahead-by-*ms`); and (5) `sinceSeq` / `Last-Event-ID` catch-up on `GET` and `SSE /stream`.
- **Alternatives considered and reasons:** External message brokers or CRDTs were omitted (`ponytail`) in favor of single-writer monotonic `seq` + idempotency key.
- **Assumptions and constraints:** Provisional participant freshness thresholds (`<=5s live`, `<=15s delayed`, `>15s stale`) are placeholders pending `Tasks.md §4.5` owner review. Broader messaging, media, and LLM features remain excluded.
- **Security, privacy, evidence and compatibility impact:** Enforces incident scope on `/position` and `sinceSeq` (`403` cross-incident, `400` negative `sinceSeq`).
- **Affected files, contracts and versions:** `incident-service/src/{incidents,server}.mjs`, `incident-service/tests/reconcile.test.mjs`, consuming `@incident/shared-contracts` `v1`.
- **Tests and evidence:** `cd incident-service; npm test` (`2026-12-15T14:55:23.0555939+05:30`) → exit `0`, `12/12 passed` (`243.6422 ms`).
- **Risks, limitations and follow-up owner:** Provisional freshness thresholds need owner review; `incident-web` UI and drone telemetry ingestion belong to `WP-2.2a`. Follow-up owner: Orchestrator.
- **Independent orchestrator review:** PENDING.
- **Human decision, if required:** PENDING for provisional freshness thresholds (`Tasks.md §4.5`).
- **Supersedes / superseded by:** None.

### AID-20261215-007 — Zero-dependency responsive participant view for two-participant slice (`WP-2.2a`)

- **Date / author / role:** `2026-12-15T14:59:03+05:30` / Implementation Agent (`Gemini 4 Hydrogen` role)
- **Task / requirements / design references:** `WP-2.2a` (`T2.3`–`T2.5` slice), `FR-1.3`, `FR-4.3`, `NFR-01`, `NFR-02`, `M-6.1c`, `M-6.6d`
- **Status / implementation status / verification outcome:** `ACCEPTED (provisional)` / `IMPLEMENTED` / `PASS` (3/3 self-reported `incident-web` tests; independent orchestrator review pending)
- **Context and problem:** Needed the smallest usable desktop/mobile participant view for the two-participant slice (join, shared markers, connection status, and honest 5-state freshness + `unknown`).
- **Decision and scope:** Created `incident-web/` (`src/state.mjs`, `src/client.mjs`, `src/index.html`) using pure ES modules and mobile-first responsive CSS (`@media (min-width: 768px)`). `computeItemFreshness` uses documented provisional thresholds (`<=5000 ms` `live`, `<=15000 ms` `delayed`, `>15000 ms` `stale`), maps `disconnected`/`reconnecting`/`closed` viewer state to `disconnected`, missing timestamps to `unavailable`, and negative/clock-skew ages to `unknown`, while distinguishing stationary-live (`M-6.1c`) from stale (`M-6.6d`).
- **Alternatives considered and reasons:** Adding React/Vite or Playwright before `WP-4.1` was deferred (`ponytail`); pure HTML/JS rendering + live `incident-service` fetch tests verify state and markup cleanly without bundler overhead.
- **Assumptions and constraints:** Does **not** establish accessibility compliance, geospatial map accuracy, live browser rendering, or real-world readiness.
- **Security, privacy, evidence and compatibility impact:** Escapes all rendered HTML fields (`escapeHtml`) and disables Join while `joining`/`joined`.
- **Affected files, contracts and versions:** `incident-web/{package.json,src/{state,client}.mjs,src/index.html,tests/ui.test.mjs}`.
- **Tests and evidence:** `cd incident-web; npm test` (`2026-12-15T14:59:03.9373234+05:30`) → exit `0`, `3/3 passed` (`152.7479 ms`).
- **Risks, limitations and follow-up owner:** No live Chromium DOM execution yet (`WP-4.1`); broader messaging, media, and late-join history belong to `WP-2.2b`. Follow-up owner: Orchestrator.
- **Independent orchestrator review:** PENDING.
- **Human decision, if required:** PENDING for provisional thresholds (`Tasks.md §4.5`).
- **Supersedes / superseded by:** None.

### AID-20261215-008 — Target-identity guard, 4-verdict slice evaluator, and BLOCKED live-browser check (`WP-3.1a`)

- **Date / author / role:** `2026-12-15T15:01:59+05:30` / Implementation Agent (`Gemini 4 Hydrogen` role)
- **Task / requirements / design references:** `WP-3.1a` (`T3.1`, `T3.3`, `T3.5` slice), `SA-01`, `FR-4.3`, `NFR-01`
- **Status / implementation status / verification outcome:** `ACCEPTED (provisional)` / `IMPLEMENTED` / `PASS` (9/9 fixture/guard tests) & `BLOCKED` (live two-browser execution; Chromium binary missing)
- **Context and problem:** Needed deterministic 4-verdict correlation of service and two-browser evidence for shared-marker delivery and disconnect/reconnect convergence, plus pre-mutation target verification (`verifyIsolatedTarget`).
- **Decision and scope:** Added `testing-system/src/target-guard.mjs` (`verifyIsolatedTarget` checking loopback host, non-reserved port, and `/healthz` `mode=isolated-test` + `syntheticOnly=true`), `testing-system/src/checks-slice.mjs` (`evaluateTwoParticipantSlice` emitting schema-valid `finding:v1`), and `testing-system/e2e/two-browser-slice.mjs` (`runTwoBrowserSlice`). Did **not** add any LLM provider or claim a blind security boundary (`WP-5.3`).
- **Alternatives considered and reasons:** Installing Chromium automatically or faking browser DOM via `fetch` was rejected; missing browser dependency must be reported honestly as `BLOCKED`.
- **Assumptions and constraints:** Live browser execution requires `npx playwright install chromium` in an authorized environment.
- **Security, privacy, evidence and compatibility impact:** Refuses mutations on unconfirmed or non-isolated targets; missing evidence produces `INCONCLUSIVE`, never `PASS` or unsupported `FAIL`. No blind evaluation boundary is claimed.
- **Affected files, contracts and versions:** `testing-system/src/{target-guard,checks-slice}.mjs`, `testing-system/e2e/two-browser-slice.mjs`, `testing-system/tests/slice-checks.test.mjs`, consuming `finding:v1`.
- **Tests and evidence:** `cd testing-system; npm test` (`2026-12-15T15:01:50.2707261+05:30`) → exit `0`, `9/9 passed` (`133.7068 ms`); `runTwoBrowserSlice()` (`2026-12-15T15:01:59.6226309+05:30`) → `BLOCKED` (`chromium-executable-missing`), artifact `C:\Users\erics\AppData\Local\Temp\testing-system-slice-1797327119733\finding.json`.
- **Risks, limitations and follow-up owner:** Live Chromium two-context execution remains `BLOCKED` until Chromium is installed (`WP-4.1`). Follow-up owner: Orchestrator.
- **Independent orchestrator review:** PENDING.
- **Human decision, if required:** NOT REQUIRED.
- **Supersedes / superseded by:** None.

### AID-20261215-007 — Zero-dependency responsive participant view for two-participant slice (`WP-2.2a`)

- **Date / author / role:** `2026-12-15T14:59:03+05:30` / Implementation Agent (`Gemini 4 Hydrogen` role)
- **Task / requirements / design references:** `WP-2.2a` (`T2.3`–`T2.5` slice), `FR-1.3`, `FR-4.3`, `NFR-01`, `NFR-02`, `M-6.1c`, `M-6.6d`
- **Status / implementation status / verification outcome:** `ACCEPTED (provisional)` / `IMPLEMENTED` / `PASS` (3/3 self-reported `incident-web` tests; independent orchestrator review pending)
- **Context and problem:** Needed the smallest usable desktop/mobile participant view for the two-participant slice (join, shared markers, connection status, and honest 5-state freshness + `unknown`).
- **Decision and scope:** Created `incident-web/` (`src/state.mjs`, `src/client.mjs`, `src/index.html`) using pure ES modules and mobile-first responsive CSS (`@media (min-width: 768px)`). `computeItemFreshness` uses documented provisional thresholds (`<=5000 ms` `live`, `<=15000 ms` `delayed`, `>15000 ms` `stale`), maps `disconnected`/`reconnecting`/`closed` viewer state to `disconnected`, missing timestamps to `unavailable`, and negative/clock-skew ages to `unknown`, while distinguishing stationary-live (`M-6.1c`) from stale (`M-6.6d`).
- **Alternatives considered and reasons:** Adding React/Vite or Playwright before `WP-4.1` was deferred (`ponytail`); pure HTML/JS rendering + live `incident-service` fetch tests verify state and markup cleanly without bundler overhead.
- **Assumptions and constraints:** Does **not** establish accessibility compliance, geospatial map accuracy, live browser rendering, or real-world readiness.
- **Security, privacy, evidence and compatibility impact:** Escapes all rendered HTML fields (`escapeHtml`) and disables Join while `joining`/`joined`.
- **Affected files, contracts and versions:** `incident-web/{package.json,src/{state,client}.mjs,src/index.html,tests/ui.test.mjs}`.
- **Tests and evidence:** `cd incident-web; npm test` (`2026-12-15T14:59:03.9373234+05:30`) → exit `0`, `3/3 passed` (`152.7479 ms`).
- **Risks, limitations and follow-up owner:** No live Chromium DOM execution yet (`WP-4.1`); broader messaging, media, and late-join history belong to `WP-2.2b`. Follow-up owner: Orchestrator.
- **Independent orchestrator review:** PENDING.
- **Human decision, if required:** PENDING for provisional thresholds (`Tasks.md §4.5`).
- **Supersedes / superseded by:** None.

### AID-20261215-008 — Target-identity guard, 4-verdict slice evaluator, and BLOCKED live-browser check (`WP-3.1a`)

- **Date / author / role:** `2026-12-15T15:01:59+05:30` / Implementation Agent (`Gemini 4 Hydrogen` role)
- **Task / requirements / design references:** `WP-3.1a` (`T3.1`, `T3.3`, `T3.5` slice), `SA-01`, `FR-4.3`, `NFR-01`
- **Status / implementation status / verification outcome:** `ACCEPTED (provisional)` / `IMPLEMENTED` / `PASS` (9/9 fixture/guard tests) & `BLOCKED` (live two-browser execution; Chromium binary missing)
- **Context and problem:** Needed deterministic 4-verdict correlation of service and two-browser evidence for shared-marker delivery and disconnect/reconnect convergence, plus pre-mutation target verification (`verifyIsolatedTarget`).
- **Decision and scope:** Added `testing-system/src/target-guard.mjs` (`verifyIsolatedTarget` checking loopback host, non-reserved port, and `/healthz` `mode=isolated-test` + `syntheticOnly=true`), `testing-system/src/checks-slice.mjs` (`evaluateTwoParticipantSlice` emitting schema-valid `finding:v1`), and `testing-system/e2e/two-browser-slice.mjs` (`runTwoBrowserSlice`). Did **not** add any LLM provider or claim a blind security boundary (`WP-5.3`).
- **Alternatives considered and reasons:** Installing Chromium automatically or faking browser DOM via `fetch` was rejected; missing browser dependency must be reported honestly as `BLOCKED`.
- **Assumptions and constraints:** Live browser execution requires `npx playwright install chromium` in an authorized environment.
- **Security, privacy, evidence and compatibility impact:** Refuses mutations on unconfirmed or non-isolated targets; missing evidence produces `INCONCLUSIVE`, never `PASS` or unsupported `FAIL`. No blind evaluation boundary is claimed.
- **Affected files, contracts and versions:** `testing-system/src/{target-guard,checks-slice}.mjs`, `testing-system/e2e/two-browser-slice.mjs`, `testing-system/tests/slice-checks.test.mjs`, consuming `finding:v1`.
- **Tests and evidence:** `cd testing-system; npm test` (`2026-12-15T15:01:50.2707261+05:30`) → exit `0`, `9/9 passed` (`133.7068 ms`); `runTwoBrowserSlice()` (`2026-12-15T15:01:59.6226309+05:30`) → `BLOCKED` (`chromium-executable-missing`), artifact `C:\Users\erics\AppData\Local\Temp\testing-system-slice-1797327119733\finding.json`.
- **Risks, limitations and follow-up owner:** Live Chromium two-context execution remains `BLOCKED` until Chromium is installed (`WP-4.1`). Follow-up owner: Orchestrator.
- **Independent orchestrator review:** PENDING.
- **Human decision, if required:** NOT REQUIRED.
- **Supersedes / superseded by:** None.


### AID-20261215-010 — Late-join state catch-up, read-only history endpoint, and incomplete messaging/media scope (`WP-2.2b`)

- **Date / author / role:** `2026-12-15T16:57:00+05:30` / Implementation Agent (`Gemini 4 Hydrogen` role)
- **Task / requirements / design references:** `T2.2`, `T2.3`, `T2.5`, `T2.6`, `FR-1.5`, `FR-2.3`–`FR-2.6`, `FR-3.4`, `FR-5.2`
- **Status / implementation status / verification outcome:** `ACCEPTED (provisional)` / `IMPLEMENTED` / `PASS` (13/13 `incident-service`, 3/3 `incident-web`; independent orchestrator review pending)
- **Context and problem:** Late joiners needed an explicit read-only history endpoint (`GET /v1/incidents/:id/history`) alongside snapshot catch-up, with strict server-side incident authorization, write rejection, and no premature outsider or post-closure reviewer access.
- **Decision and scope:** Added `GET /v1/incidents/:id/history` (`sinceSeq`, bounded `limit` 1..500, `readOnly: true`) in `incident-service` and `fetchIncidentHistory()` in `incident-web/src/client.mjs`. Non-`GET` requests to `/history` return `405 read-only-history`. Closed incidents continue to return `403 incident-closed` on `/history` so post-closure reviewer access remains **UNDECIDED** (`FR-1.5`/`M-6.7e` vs `FR-5.2`).
- **Incomplete messaging & media requirements (explicitly unimplemented):**
  - **Messaging (`FR-2.3`–`FR-2.6`, `T2.3`):** Urgency/priority tagging, audience-filtered text/report threads, report qualification, and relevance filtering after access checks remain **INCOMPLETE**.
  - **Media (`FR-3.4`, `T2.6`, `T4.4`):** Isolated media-service integration, feed selection, and decoded-frame progress verification remain **INCOMPLETE / BLOCKED** (no isolated media service is available in this slice).
- **Affected files, contracts and versions:** `incident-service/src/{incidents,server}.mjs`, `incident-service/tests/incidents.test.mjs`, `incident-web/src/client.mjs`.
- **Tests and evidence:** `cd incident-service; npm test` → exit `0`, `13/13 passed`; `cd incident-web; npm test` → exit `0`, `3/3 passed`.
- **Independent orchestrator review:** PENDING.
- **Human decision, if required:** PENDING for post-closure reviewer access (`FR-1.5` vs `FR-5.2`).
- **Supersedes / superseded by:** None.


### AID-20261215-011 — Scoped investigation workflow, explicit Gemini/Groq adapters, blindness scrubbing, and killable cancellation boundary (`WP-3.1b`, `WP-5.1`–`WP-5.3`)

- **Date / author / role:** `2026-12-15T17:26:00+05:30` / Implementation Agent (`Gemini 4 Hydrogen` role)
- **Task / requirements / design references:** `T3.2`, `T3.4`, `T3.5`, `T5.1`–`T5.5`, `DesignDoc.md §7–§8`
- **Status / implementation status / verification outcome:** `ACCEPTED (provisional)` / `IMPLEMENTED` / `PASS` (62/62 offline tests across 4 packages; live providers & Chromium remain `BLOCKED`; blind evaluation remains `BLOCKED`)
- **Decision and scope:** (1) Added `loadLocalEnv()` and `resolveProviderConfig()` for explicit `gemini` (`gemini-3.8-flash`, `GEMINI_API_KEY`) and `groq` (`qwen/qwen3.8-27b`, `GROQ_API` / `GROQ_API_KEY` alias with conflict rejection) with zero automatic fallback; (2) Added `createGeminiAdapter`, `createGroqAdapter`, `runProviderSmokeTest()`, `runScopedInvestigationWorkflow()`, and `runModelDirectedLoop()` behind `createModelRunner()` and `createScopedController()`; (3) Added `blindForInvestigator()`, `scanForLeakage()`, and `runIsolatedInvestigatorProcess()` (stripped-env `node` child process, still marked `blindEvaluationStatus: 'BLOCKED'` because same-user OS processes lack filesystem/network ACL isolation); (4) Disabled in-process mutating handlers by default in `createScopedController()` (`allowMutatingInProcess: false`) and added `runKillableToolProcess()` (`SIGKILL` on timeout/abort).
- **Risks, limitations and follow-up owner:** Live external provider smoke tests require explicit owner approval; live two-browser DOM verification requires Chromium; true blind evaluation requires OS-level sandbox/user isolation (`T5.3`); `WP-1.1` junction/filesystem security gates and `FR-1.5` vs `FR-5.2` post-closure policy remain open.
- **Independent orchestrator review:** PENDING.
- **Supersedes / superseded by:** None.


### AID-20261215-012 — Integrated browser + blinded healthy/defect pair evaluation (`WP-5.3`, `T6.2`)

- **Date / author / role:** `2026-12-15T17:33:30+05:30` / Implementation Agent (`Gemini 4 Hydrogen` role)
- **Task / requirements / design references:** `T5.3`, `T5.5`, `T6.2`, `T6.2a`
- **Status / implementation status / verification outcome:** `ACCEPTED (provisional)` / `IMPLEMENTED` / `PASS` (65/65 tests across 4 packages; blind evaluation & live external providers remain `BLOCKED`)
- **Decision and scope:** Added `evaluateHealthyDefectPair()` in `testing-system/src/blinded-evaluation.mjs` integrating real Chromium `runTwoBrowserSlice()` evidence with `evaluateSliceOracleCase()`, `blindForInvestigator()`, `runIsolatedInvestigatorProcess()`, `runModelDirectedLoop()`, and `createRunArtifactStore().finalize()` so findings are locked into `manifest.json` before comparison with `privateBugRecord`. Mutating handlers remain disabled in-process (`allowMutatingInProcess: false`), and `blindEvaluationStatus` stays `BLOCKED` (`os-level-process-sandbox-unavailable`).
- **Independent orchestrator review:** PENDING.
- **Supersedes / superseded by:** None.


### AID-20261215-013 — Independently switchable synthetic defect (`suppress-marker-for-part-3`) (`T6.1`)

- **Date / author / role:** `2026-12-15T17:39:00+05:30` / Implementation Agent (`Gemini 4 Hydrogen` role)
- **Task / requirements / design references:** `T6.1`, `T6.2`, `FR-4.3`
- **Status / implementation status / verification outcome:** `ACCEPTED (provisional)` / `IMPLEMENTED` / `PASS` (13/13 `incident-service`, 45/45 `testing-system`; live Chromium pair `PASS` vs `FAIL`)
- **Decision and scope:** Added `INCIDENT_TEST_DEFECT=suppress-marker-for-part-3` inside `incident-service/src/{server,incidents}.mjs` only (isolated-test mode; never exposed on `/healthz`, `/readyz`, `safeConfigSummary`, or API responses). `runTwoBrowserSlice()` runs unmodified against both servers and detects the missing marker in Browser B (`FAIL`, `marker-missing-in-browser-B`).
- **Independent orchestrator review:** PENDING.
- **Supersedes / superseded by:** None.


### AID-20261215-014 — Process-tree cancellation boundary and residual TOCTOU / OS-isolation gates (`WP-1.1`, `T5.2`, `T5.3`)

- **Date / author / role:** `2026-12-15T17:42:00+05:30` / Implementation Agent (`Gemini 4 Hydrogen` role)
- **Task / requirements / design references:** `T5.2`, `T5.3`, `WP-1.1`
- **Status / implementation status / verification outcome:** `ACCEPTED (provisional)` / `IMPLEMENTED` / `PASS` (13/13 `incident-service`, 45/45 `testing-system`; TOCTOU & OS-isolation gates remain `OPEN` / `BLOCKED`)
- **Decision and scope:** Updated `runKillableToolProcess()` to kill the process tree (`taskkill /T /F` on Windows, `-pid` `SIGKILL` on POSIX) so local descendants cannot continue mutating state after timeout/cancel. Kept `allowMutatingInProcess: false` by default and kept blind evaluation `BLOCKED` (`os-level-process-sandbox-unavailable`).
- **Residual risks:** (1) User-space `lstatSync`/`realpathSync` junction checks are not TOCTOU-race-free; (2) `taskkill.exe` has ~100–200ms startup latency and cannot undo remote side effects; (3) same-user child processes lack OS ACL/network sandboxing.
- **Independent orchestrator review:** PENDING.
- **Supersedes / superseded by:** None.
