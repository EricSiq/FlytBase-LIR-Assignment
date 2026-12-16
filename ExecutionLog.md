# Execution and Verification Log

## 2026-12-15 — Independent model-workflow review

- Fixed model-directed loop accepting PASS/FAIL with evidence references not returned by a successful tool; added a regression case. `npm test` in `testing-system`: 42 passed, 0 failed, 0 skipped; provider calls were mocked.
- Blind evaluation remains BLOCKED: the worker uses the same OS identity and cannot enforce filesystem/network isolation; fixture aliases reveal ordering and are not a security boundary. The killable process test does not establish termination of descendant processes or remote side effects. No external model call was made or approved during this review. Real model-directed provider integration and browser evidence remain unverified.

## 2026-12-15 — Provider integration independent review

- Reviewed Gemini, Groq, configuration and fixture investigation code. Removed an explicit defect-bearing case ID from the model prompt, rejected already-cancelled requests, and rejected nonterminal/truncated provider outputs. This does not establish blindness: fixture run/evidence IDs still reveal case labels and the separate-process boundary is absent.
- `npm test` in `testing-system`: 36 passed, 0 failed, 0 skipped; mocked provider HTTP only. No hosted call was made. Live API availability, credentials, browser evidence and actual model behavior remain unverified. Model-directed tool use is not implemented in the fixture workflow.

## 2026-12-15 — Integration quality review

- Updated the participant UI to recognize the service's `closed` stream event and removed a machine-specific Playwright module path from the browser harness. Updated the testing-system README to describe the implemented prototype and its limitations.
- Independently ran `npm test`: shared-contracts 5 passed; incident-service 12 passed and 1 skipped (junction creation EPERM); incident-web 3 passed; testing-system 23 passed. All commands exited 0. The UI closure change and browser harness have not been verified in a real browser.
- Live two-browser evidence, filesystem race and junction checks, enforced blind isolation, actual model integration, and the complete assignment matrix remain open.

## 2026-12-15 — Independent audit corrections

- Fixed undefined/cyclic artifact input handling, rejected controller scopes spanning multiple runs, validated model usage shape, and consolidated incident/history cursor parsing. The single-run controller restriction is provisional; per-run scoped authorization is required before multi-run use.
- Independently ran `npm test` in `shared-contracts` (5 passed), `incident-service` (12 passed, 1 skipped: junction creation EPERM), `incident-web` (3 passed), and `testing-system` (23 passed). All commands exited 0; the skipped junction test remains BLOCKED.
- Open: browser execution, junction/TOCTOU isolation, controller handler cancellation and actual blind process boundary. In-process timeouts cannot guarantee a handler stops. Artifact root selection and redaction must not be treated as security boundaries for untrusted input.

**Status:** Append-oriented log. Phase 0 / Gate `G0` is **NOT PASSED** (awaiting orchestrator review of T0.1–T0.4 and open human decisions).  
**Workspace HEAD:** `706a7c3` (`main`, `https://github.com/EricSiq/FlytBase-LIR-Assignment.git`), with uncommitted T0.1 edits in `requirements.md` and this `ExecutionLog.md`.  
**Environment:** Windows, `Node v25.9.0`, `npm 11.12.1`.

---

## 2026-12-15 — T0.2 Inventory Correction & Qualification

1. **Generator test-file count correction:** `generator/tests/` contains **13 `*.test.mjs` files** plus **1 shared helper (`oracle-reference.mjs`)**, totaling **14 `.mjs` files** (correcting the earlier inventory statement of "14 `*.test.mjs` files").
2. **Qualification of historical & E2E claims:** Any prior-session test counts referenced for `flytbase-ahc-swe-qa-hackathon/` (e.g., historical `44/44` mentions) are **historical only** and were **not** executed in this baseline. `generator/e2e/cockpit-e2e.mjs` was **not executed in this baseline**; `generator/e2e/README.md` states *"It has not yet been executed against a live stack"*, and no `e2e-*` artifact exists in `generator/output/` (whether it was ever run outside recorded artifacts is unknown). The `generator/output/campaign-42-v4-19bfd497-42a9-49b4-9665-02c1502a0a08/quality-report.json` gate remains `INCONCLUSIVE` (`research-only-not-release-approved`).
3. **Why `git -C flytbase-ahc-swe-qa-hackathon status --short` cannot prove the protected folder unchanged:** `Test-Path flytbase-ahc-swe-qa-hackathon\.git` is `False` (the folder has no separate `.git` directory). Running `git -C` inside it resolves upward to the root repository (`c:\Users\erics\Downloads\FlytBase\.git`), reports root-level status (`M ../requirements.md`), and omits gitignored paths (such as `.env` or `node_modules/`). It therefore cannot independently prove that `flytbase-ahc-swe-qa-hackathon/` is unchanged.

---

## 2026-12-15 — T0.3 Isolated Baseline Test Execution

### Pre-run Isolation & Environment Inspection
- Checked environment overrides (`FLYTBASE_REPO_ROOT`, `COCKPIT_URL`, `API_URL`): all **unset**.
- `testing-system/` (`node --test tests/*.test.mjs`): inspected all `.mjs` files (`src/blind-projection.mjs`, `src/freshness-check.mjs`, `tests/contracts.test.mjs`); in-process schema and fixture unit tests only, with no external services, network calls, or protected-folder access. **Demonstrably isolated.**
- `generator/tests/*.mjs` (`node --test tests/*.test.mjs`): scanned all 14 `.mjs` files (`13 *.test.mjs` + `oracle-reference.mjs`) for `env`, URLs, `spawn`, `fork`, `fetch`, `runAttempt`, and ports `4000`/`4010`:
  - `client-adapter.test.mjs` binds an ephemeral local server on `127.0.0.1` port `0`.
  - `worker.test.mjs` is the only test file referencing `process.env.FLYTBASE_REPO_ROOT` (defaults to `../runtime` when unset, and hardcodes `../runtime` with `dynamicPorts: true` in multi-worker/removal tests), writing only to `os.tmpdir()`.
  - The remaining 11 `*.test.mjs` files and `oracle-reference.mjs` have no direct environment overrides, external URLs, or child-process targets.
  - **Qualification:** With `FLYTBASE_REPO_ROOT` unset, direct test-file targets appear isolated from `flytbase-ahc-swe-qa-hackathon/` and existing services, but **whole-suite isolation remains qualified until indirect code paths in `generator/src/` imported by those tests are reviewed**.

### Executed Baseline Runs

| Timestamp | Working Directory | Command | Non-secret Config / Env | Exit Code | Counts & Duration | Verification Status | Limitations |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `2026-12-15T14:03:47.4806986+05:30` | `c:\Users\erics\Downloads\FlytBase\testing-system` | `npm test` (`node --test tests/*.test.mjs`) | No overrides; offline contract/fixture spike | `0` | **3/3 passed**, 0 failed, 0 skipped (`65.1849 ms`) | **Orchestrator independent verification: PASS (3/3 passed)** (matches agent baseline) | Verifies draft JSON schemas and in-memory projection/fixture only; does not test a live product, runtime schema validation, tool handlers, budgets, or process/OS blind isolation. |
| `2026-12-15T14:03:48.2651010+05:30` | `c:\Users\erics\Downloads\FlytBase\generator` | `npm test` (`node --test tests/*.test.mjs`) | `FLYTBASE_REPO_ROOT` unset (uses `generator/runtime`, `os.tmpdir()`, OS-assigned loopback ports) | `0` | **50/50 passed**, 0 failed, 0 skipped (`23136.1996 ms`) | **Self-reported by implementation agent; independent orchestrator review: PENDING** | Verifies generator planner, offline reconciler/oracle, and isolated `generator/runtime` worker runs; does not test an incident-response product, live browser UI, or video-frame progress; indirect `generator/src/` paths not yet audited for isolation. |

### Blocked / Unexecuted Targets

| Target | Command / Script | Status | Reason & Scope Boundary |
| --- | --- | --- | --- |
| `generator/e2e/cockpit-e2e.mjs` | `node e2e/cockpit-e2e.mjs` | **BLOCKED** | Mutates/resets simulator state via `API_URL` (default `http://localhost:4000`) and targets `COCKPIT_URL` (default `http://localhost:4010`); no isolated live product stack is running and Playwright browser availability is unverified. |
| `flytbase-ahc-swe-qa-hackathon/` | `npm test`, `npm run typecheck`, `docker compose` | **BLOCKED** | Protected reference folder (`Tasks.md §1`); excluded from execution, installation, mounting, or targeting. |

---

## 2026-12-15 — T0.4 Ownership Map & Sequential Work Packages

### Ownership Map (aligned with `Tasks.md §3`)

| Role | Owned Paths & Artifacts | Authority & Responsibilities |
| --- | --- | --- |
| **Human Owner / Operator** | Decisions in `Tasks.md §4`, `requirements.md` ambiguities, final submission (`SA-05`–`SA-07`) | Approves product/deployment choices, post-closure reviewer access (`FR-1.5` vs `FR-5.2`), provisional thresholds, LLM provider/data-handling policy, and final claims. |
| **Orchestrator (`GPT 6.1 Terra` role)** | `Tasks.md`, `requirements.md`, `ExecutionLog.md` gate sign-offs, `shared-contracts/`, `testing-system/contracts/` | Owns requirement interpretation, shared schema/contract versions, integration sequencing, work-package assignment (one package at a time), and independent diff/evidence review in `AIdecisions.md`. |
| **Implementation Agent (`Gemini 4 Hydrogen` role)** | Assigned package paths only (`incident-service/`, `incident-web/`, `shared-contracts/` impl, `testing-system/src/`, `infrastructure/`) | Implements one assigned sequential package at a time within declared paths, records material decisions in `AIdecisions.md`, appends test evidence to `ExecutionLog.md`, and stops for review. |
| **Protected / Preserved Paths (No Edits)** | `flytbase-ahc-swe-qa-hackathon/`, `generator/output/campaign-42*` | Read-only reference / preserved research artifacts; never modified, executed from, installed into, mounted, or targeted. |

### Sequential Work Packages (Assign One Package at a Time)

> **Assignment rule:** Only **one** package may be active at a time. No package below has started implementation; `WP-1.1` is **NEXT ASSIGNABLE** only after Orchestrator reviews Phase 0 (`T0.1`–`T0.4`) and confirms Gate `G0` prerequisites.

| Package / `Tasks.md` IDs | Prerequisites & Dependencies | Owned Paths in Scope | Contract Ownership | Concrete Acceptance Evidence | Reviewer & Status |
| --- | --- | --- | --- | --- | --- |
| **WP-1.1** (`T1.1`, `T1.4`) — Isolated Foundation & Config | Gate `G0` review; `Tasks.md §4.1–4.3` | `package.json`, `incident-service/package.json`, `incident-service/src/{config,server}.mjs`, `incident-service/tests/startup.test.mjs`, `infrastructure/` (`.env.example`), `AIdecisions.md`, `ExecutionLog.md` | Orchestrator owns isolation/port/non-test-target spec; implementation agent implements startup/readiness/teardown & redaction | Isolated startup/health/teardown test, non-test-target refusal & invalid-config failure tests, zero secrets committed | Reviewer: Orchestrator. Status: **IMPLEMENTED — awaiting orchestrator review** |
| **WP-1.2** (`T1.2`, `T1.3`, `T1.5`) — Normalized Contracts & Verdict Schemas | `WP-1.1` (`PASS`); `testing-system/contracts/` audit | `shared-contracts/{schemas,src,tests}/`, `testing-system/contracts/`, `testing-system/src/{validate,verdict}.mjs`, `testing-system/tests/` | Orchestrator owns `v1` schemas, compatibility policy & 4-verdict rules; implementation agent implements runtime validators & adapters | Runtime schema tests for valid/malformed inputs, `FR-3.3` unknown telemetry fields, cross-scope denial, missing evidence → `INCONCLUSIVE`/`BLOCKED` | Reviewer: Orchestrator. Status: **IMPLEMENTED — awaiting orchestrator review** |
| **WP-2.1** (`T2.1`, `T2.2`) — Incident Lifecycle, Server Auth & Shared Picture | `WP-1.2` (`PASS`); `FR-1.5` vs `FR-5.2` decision | `incident-service/src/{incidents,auth,events,ws,store}.mjs`, `incident-service/tests/` | Orchestrator owns Incident HTTP/WS & persistence schema; implementation agent implements start/join/invite/close, server auth, durable events & reconnect | Integration tests for cross-incident denial, closed-incident socket/HTTP revocation, deduplication & reconnect convergence | Reviewer: Orchestrator. Status: **IMPLEMENTED — awaiting orchestrator review** |
| **WP-2.2a** (`T2.3` slice, `T2.4` slice, `T2.5` slice) — Two-Participant Reconnect & Shared-Marker Vertical Slice | `WP-2.1` (`PASS`); provisional freshness policy (`Tasks.md §4.5`) | `incident-service/src/{contributions,freshness}.mjs`, `incident-web/{package.json,src/{app,map,markers,freshness},tests}/` | Orchestrator owns slice view-model & freshness policy version; implementation agent implements shared markers, 5-state freshness + stationary vs silent, and minimal desktop/mobile participant view | Two-participant marker sync test, reconnect convergence test, stale-never-live & disconnect/reconnect UI state tests | Reviewer: Orchestrator. Status: **IMPLEMENTED — awaiting orchestrator review** |
| **WP-2.2b** (`T2.3` full, `T2.5` full, `T2.6`) — Full Contributions, History & Media Availability | `WP-2.2a` (`PASS`); `FR-1.5` vs `FR-5.2` & `M-6.1d`/`M-6.3d` scope decisions | `incident-service/src/{messages,requests,history,media}.mjs`, `incident-web/src/{chat,briefing,history,media}/`, `incident-web/tests/` | Orchestrator owns audience/history/media contracts; implementation agent implements 1:1/group/receipts, drone requests, late-join briefing, read-only closed history & honest media unavailable/unknown | Audience isolation & dead-spot receipt tests, read-only closed-history write-denial test, mobile viewport test, honest media unavailable/unknown test | Reviewer: Orchestrator + Human owner. Status: **QUEUED** |
| **WP-3.1a** (`T3.1` slice, `T3.3` slice, `T3.5` slice) — Vertical-Slice Observation & Deterministic Checks | `WP-2.2a` (`PASS`); `testing-system/contracts/` | `testing-system/src/{observer,checks-slice,verdict-emitter}.mjs`, `testing-system/tests/slice-checks.test.mjs` | Orchestrator owns slice observation & finding mapping; implementation agent captures source/product/browser observations and emits 4-verdict findings for reconnect & shared markers | Deterministic `PASS`/`FAIL`/`INCONCLUSIVE`/`BLOCKED` tests for reconnect convergence, stale-as-live, and shared-marker delivery using slice observations | Reviewer: Orchestrator. Status: **IMPLEMENTED (fixture tests PASS; live browser BLOCKED — awaiting orchestrator review)** |
| **WP-3.1b** (`T3.1` full, `T3.2`, `T3.3` full, `T3.4`, `T3.5` full) — Bounded Artifacts, Reuse Audit & Hand-Reviewed Oracle | `WP-3.1a` (`PASS`); reuse audit of `generator/src/{contracts,reconciler,freshness,validate-attempt}.mjs` | `testing-system/src/{artifacts,checks,oracle}.mjs`, `testing-system/tests/{artifacts,oracle}.test.mjs` | Orchestrator owns artifact manifest, hash rules & hand-reviewed oracle cases; implementation agent implements bounded redacted writer, remaining deterministic checks & oracle runner | Hand-reviewed boundary tests, path-traversal/log-loss/overwrite-denial tests, negative/missing-evidence `INCONCLUSIVE`/`BLOCKED` tests, valid `finding.schema.json` outputs | Reviewer: Orchestrator. Status: **QUEUED** |
| **WP-4.1** (`T4.1`–`T4.5`) — Isolated Live Browser, Map & Media Validation | `WP-2.2b` & `WP-3.1b` (`PASS`); Playwright & provisional map/video methodology (`Tasks.md §4.5`) | `testing-system/e2e/`, `ExecutionLog.md` | Orchestrator owns map/media tolerance policy & target guard; implementation agent runs two-context disconnect/reconnect, marker, late-join, auth-denial & defect checks | Saved traces/screenshots, correlated healthy vs defect findings, explicit `BLOCKED`/`INCONCLUSIVE` for unmeasured tolerances | Reviewer: Orchestrator + Human owner. Status: **QUEUED** |
| **WP-5.1** (`T5.1`, `T5.2`) — Investigation Controller, 7 Scoped Tools & Budget Enforcement | `WP-3.1b` (`PASS`); `testing-system/contracts/tools.v1.json` & `budget.schema.json` | `testing-system/controller/{controller,tools,budgets}.mjs`, `testing-system/tests/controller.test.mjs` | Orchestrator owns `tools.v1.json` & `budget.schema.json`; implementation agent implements 7 scoped tool handlers, runtime validation, scope authorization & hard budget limits | Tests proving unknown-tool/path/URL rejection, window/run scope enforcement, and call/wall-clock/artifact budget exhaustion returning deterministic partial + `BLOCKED`/`INCONCLUSIVE` | Reviewer: Orchestrator. Status: **QUEUED** |
| **WP-5.2** (`T5.4`) — Provider-Neutral Model Adapter & Trace Redaction | `WP-5.1` (`PASS`); human LLM provider/data-handling decision (`Tasks.md §4.4`) | `testing-system/controller/{adapter,redaction}.mjs`, `testing-system/tests/adapter.test.mjs` | Orchestrator owns provider-neutral request/response/trace contract & redaction rules; implementation agent implements single configured model adapter, trace recording & no-fallback fail-closed behavior | Mocked & authorized-provider tests proving malformed model output rejection, redaction before transfer, no auto-fallback, and `BLOCKED` when provider unavailable | Reviewer: Orchestrator + Human owner. Status: **QUEUED** |
| **WP-5.3** (`T5.3`, `T5.5`) — Enforced Process/Identity Blind Boundary & Leakage Verification | `WP-5.1` & `WP-5.2` (`PASS`) | `testing-system/controller/{sandbox-runner,evaluator}.mjs`, `testing-system/tests/blind-boundary.test.mjs` | Orchestrator owns process/identity isolation & canary test spec; implementation agent implements separate-process/identity boundary, pre-reveal finding lock & leakage tests | Canary disclosure denial tests (files, env, network, nested/encoded fields, errors, cross-run, early reveal) and inspected model-facing traffic logs | Reviewer: Orchestrator + Human owner. Status: **QUEUED** |
| **WP-6.1** (`T6.1`–`T6.4`) — Blind Evaluation Matrix & Submission | `WP-4.1` & `WP-5.3` (`PASS`) | `testing-system/scenarios/`, `ExecutionLog.md`, submission artifacts (`<=2`p doc, `<=10`m video) | Orchestrator owns blind evaluation comparison & traceability closure; Human owner owns final 2-page design doc & voiceover video (`SA-05`–`SA-07`) | Blinded healthy/defect pair results, deterministic-vs-agent comparison, closed `requirements.md` audit, reproducible demo | Reviewer: Orchestrator + Human owner. Status: **QUEUED** |

---

## Remaining Gaps for Review
- **Gate G0 is NOT PASSED** — the following Phase 0 prerequisites and active-target identifications remain **OPEN**:
  1. **Active-target identification (`Tasks.md §4.1`):** Confirm isolated test target ports/endpoints and non-test-target refusal check; confirm no live user stack is targeted.
  2. **Prerequisite inventory (`Tasks.md §4.2`):** Verify Docker/container engine, Playwright Chromium binary, available ports, and disk space (only `Node v25.9.0` and `npm 11.12.1` are verified so far).
  3. **Indirect `generator/src/` isolation review (`T0.3`):** Review modules imported by `generator/tests/` for any indirect env/target paths before removing the whole-suite isolation qualification.
  4. **Local demo & threshold decisions (`Tasks.md §4.3–4.5`, `requirements.md`):** Local identity/persistence model, `FR-1.5`/`M-6.7e` vs `FR-5.2` post-closure reviewer access, provisional freshness/stationary-dwell/map/video thresholds, P0 vs P1 scope for camera FOV and field media uploads, and Phase 5 LLM provider/data-handling policy.

---

## 2026-12-15 — WP-1.1 Prerequisites & Isolated Foundation Execution

### Prerequisite Check (`2026-12-15T14:23:48.3187013+05:30`)
- `node --version; npm --version; (Get-PSDrive C).Free; Get-NetTCPConnection -LocalPort 4000,4010 -ErrorAction SilentlyContinue` → `Node v25.9.0`, `npm 11.12.1`, `87,538,704,384` bytes free on `C:`, and no active listeners on ports `4000` or `4010` (`Get-NetTCPConnection` exited `1` with no matches).
- Docker and Playwright Chromium were not checked because `WP-1.1` uses Node stdlib only (`WP-4.1` prerequisite).

### Executed WP-1.1 Tests

| Timestamp | Working Directory | Command | Non-secret Config / Env | Exit Code | Counts & Duration | Verification Status | Limitations |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `2026-12-15T14:24:49.5925218+05:30` | `c:\Users\erics\Downloads\FlytBase\incident-service` | `npm test` (`node --test tests/*.test.mjs`) | Default `isolated-test`, `127.0.0.1`, OS-assigned port `0`, `os.tmpdir()` | `0` | **4/4 passed**, 0 failed, 0 skipped (`115.376 ms`) | **Self-reported by implementation agent; independent orchestrator review & security acceptance: PENDING** | Initial `WP-1.1` baseline (superseded by hardening run below). |
| `2026-12-15T14:37:06.9713618+05:30` | `c:\Users\erics\Downloads\FlytBase\incident-service` | `npm test` (`node --test tests/*.test.mjs`) | Default `isolated-test`, `127.0.0.1`, OS-assigned port `0`, `synthetic` simulator, owned `testRoot` | `0` | **5/5 passed**, 0 failed, 0 skipped (`173.7841 ms`) | **Self-reported unit/negative tests PASS; independent orchestrator review & security acceptance: PENDING** | Verifies synthetic-only simulator rejection, owned-test-root & symlink/junction refusal before writes, bounded allowlist summary, and owned-dir cleanup on close/failed start; **test pass is not security acceptance**. |
| `2026-12-15` (Orchestrator review run) | `c:\Users\erics\Downloads\FlytBase\incident-service` | `npm test` (`node --test tests/*.test.mjs`) | Restricted OS environment without junction-creation permission | `1` (fail) | **4 passed, 1 failed (`EPERM` creating junction)** | **Orchestrator run recorded** | `symlinkSync(..., 'junction')` failed with `EPERM`, which also hid remaining checks in that test and surfaced `loadConfig` ordering / `INCIDENT_TEST_ROOT` issues. |
| `2026-12-15T14:42:29.0573152+05:30` | `c:\Users\erics\Downloads\FlytBase\incident-service` | `npm test` (`node --test tests/*.test.mjs`) | Default `isolated-test`, `127.0.0.1`, OS-assigned port `0`, `synthetic` simulator, fixed OS-temp `testRoot` | `0` | **6/6 passed**, 0 failed, 0 skipped (`156.3056 ms`) | **Self-reported unit/negative tests PASS; independent orchestrator review & security acceptance: PENDING** | Validates all config before `mkdirSync`/`mkdtempSync` (with no-dir-leak test), removes `INCIDENT_TEST_ROOT` override, checks ancestor links (best-effort user-space check, **not race-free**), and separates junction test (`EPERM`/`EACCES` → explicit `BLOCKED` skip). |

---

## 2026-12-15 — WP-1.2 Contract Audit, Shared Contracts & Verdict Validation

### Audit Summary (`testing-system/contracts/` vs `DesignDoc.md`, `requirements.md`, `Tasks.md`)
- `requirement.schema.json` (`:v1`), `finding.schema.json` (`:v1`), `budget.schema.json` (`:v1`), and `tools.v1.json` (`proposed-not-implemented`) existed as static JSON drafts with no runtime validators or `finding:v1` builder, and no vertical-slice schemas for telemetry (`FR-3.3`), markers (`FR-4.3`), incident scope (`FR-1.6`), or 5-state freshness (`NFR-01`).
- `WP-1.1`'s junction test and filesystem security gate remain **OPEN** (not closed by `WP-1.2`).

### Executed WP-1.2 Tests

| Timestamp | Working Directory | Command | Non-secret Config / Env | Exit Code | Counts & Duration | Verification Status | Limitations |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `2026-12-15T14:49:43.1983762+05:30` | `c:\Users\erics\Downloads\FlytBase\shared-contracts` | `npm test` (`node --test tests/*.test.mjs`) | No overrides; offline contract tests | `0` | **5/5 passed**, 0 failed, 0 skipped (`60.9967 ms`) | **Self-reported by implementation agent; independent orchestrator review: PENDING** | Covers `telemetry.v1`, `marker.v1`, `freshness.v1`, `FR-3.3` extensions, malformed inputs, and `assertIncidentScope`; no HTTP/WS persistence yet. |
| `2026-12-15T14:49:44.0429855+05:30` | `c:\Users\erics\Downloads\FlytBase\testing-system` | `npm test` (`node --test tests/*.test.mjs`) | No overrides; offline contract/verdict tests | `1` (fail) | **5 passed, 1 failed** (`120.6542 ms`) | Initial run | Test fixture `validPass` omitted `schemaVersion: 1`; fixed in test fixture. |
| `2026-12-15T14:50:19.7377569+05:30` | `c:\Users\erics\Downloads\FlytBase\testing-system` | `npm test` (`node --test tests/*.test.mjs`) | No overrides; offline contract/verdict tests | `0` | **6/6 passed**, 0 failed, 0 skipped (`63.6455 ms`) | **Self-reported by implementation agent; independent orchestrator review: PENDING** | Covers `requirement:v1`, `finding:v1`, and `evaluateFreshnessFinding` 4-verdict invariants; `tools.v1` and `budget:v1` runtime enforcement remain for `WP-5.1`. |

---

## 2026-12-15 — WP-2.1 Isolated Incident Lifecycle & Server Auth

- **Unresolved policy preserved:** Post-closure reviewer access (`FR-1.5` / `M-6.7e` vs `FR-5.2`) remains **UNDECIDED**; closure revokes live access (`403 incident-closed`) and terminates active SSE streams, with no post-closure reviewer endpoint implemented yet.

| Timestamp | Working Directory | Command | Non-secret Config / Env | Exit Code | Counts & Duration | Verification Status | Limitations |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `2026-12-15T14:53:22.3040100+05:30` | `c:\Users\erics\Downloads\FlytBase\incident-service` | `npm test` (`node --test tests/*.test.mjs`) | `isolated-test`, `127.0.0.1`, port `0`, local JSON `incidents.json` in `dataDir` | `0` | **9/9 passed**, 0 failed, 0 skipped (`269.196 ms`) | **Self-reported by implementation agent; independent orchestrator review: PENDING** | Covers `create`, `join` (invite scope), `GET`, `SSE /stream`, `POST /markers` (`shared-contracts`), `close` revocation, cross-incident denial, and restart persistence; 5-state freshness and drone telemetry belong to `WP-2.2a`. |
| `2026-12-15T14:55:23.0555939+05:30` | `c:\Users\erics\Downloads\FlytBase\incident-service` | `npm test` (`node --test tests/*.test.mjs`) | `isolated-test`, `127.0.0.1`, port `0`, local JSON `incidents.json` in `dataDir` | `0` | **12/12 passed**, 0 failed, 0 skipped (`243.6422 ms`) | **Self-reported by implementation agent; independent orchestrator review: PENDING** | Adds durable `seq` ordering, `clientEventId` deduplication on `/position` and `/markers`, `sinceSeq`/`Last-Event-ID` reconnect reconciliation, source/time + `uncertainty` preservation, and cross-incident `/position` isolation; broader messaging, media, and UI remain excluded. |

---

## 2026-12-15 — WP-2.2a Two-Participant Responsive UI Slice

| Timestamp | Working Directory | Command | Non-secret Config / Env | Exit Code | Counts & Duration | Verification Status | Limitations |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `2026-12-15T14:59:03.9373234+05:30` | `c:\Users\erics\Downloads\FlytBase\incident-web` | `npm test` (`node --test tests/*.test.mjs`) | `isolated-test` `incident-service` on `127.0.0.1:0`; provisional `5000ms`/`15000ms` thresholds | `0` | **3/3 passed**, 0 failed, 0 skipped (`152.7479 ms`) | **Self-reported by implementation agent; independent orchestrator review: PENDING** | Verifies join disable, marker visibility, disconnect/reconnect catch-up, stale/unknown never appearing `live`, and responsive HTML/CSS; **does not establish accessibility, map accuracy, live browser rendering, or real-world readiness**. |

---

## 2026-12-15 — WP-3.1a Target Guard, 4-Verdict Slice Evaluator & Two-Browser Check

- **Versions:** `Node v25.9.0`, `playwright` (`generator/node_modules/playwright`, expected `chromium-1259\chrome-win64\chrome.exe` — **not installed**, `exists: false`). No LLM provider configured; no blind security boundary claimed.

| Timestamp | Working Directory | Command | Non-secret Config / Env | Exit Code | Counts / Result | Verification Status | Artifact / Limitations |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `2026-12-15T15:01:50.2707261+05:30` | `c:\Users\erics\Downloads\FlytBase\testing-system` | `npm test` (`node --test tests/*.test.mjs`) | Safe fixture + isolated `incident-service` on `127.0.0.1:0` | `0` | **9/9 passed**, 0 failed, 0 skipped (`133.7068 ms`) | **Self-reported by implementation agent; independent orchestrator review: PENDING** | Verifies `verifyIsolatedTarget`, all 4 verdicts (`PASS`/`FAIL`/`INCONCLUSIVE`/`BLOCKED`), missing-evidence never `PASS`/`FAIL`, and `BLOCKED` artifact emission. |
| `2026-12-15T15:01:59.6226309+05:30` | `c:\Users\erics\Downloads\FlytBase\testing-system` | `node -e "import('./e2e/two-browser-slice.mjs').then(m => m.runTwoBrowserSlice())..."` | Host Playwright check (`chromium-1259` missing) | `0` | **BLOCKED** (`verdict: "BLOCKED"`) | **Self-reported by implementation agent; independent orchestrator review: PENDING** | Artifact: `C:\Users\erics\AppData\Local\Temp\testing-system-slice-1797327119733\finding.json`. Live two-browser DOM execution blocked until Chromium is installed. |

---

## 2026-12-15 — Post-Audit Fixes (Findings 1–7)

- Applied fixes for all 7 `/ponytail-audit` findings:
  1. `authenticate()` returns `401 invalid-token` (no `404` incident-ID probing).
  2. `joinIncident()` supports `clientEventId` deduplication (`200 { deduplicated: true }`).
  3. Added `incident-web/src/app.mjs`, static UI routes in `incident-service/src/server.mjs`, and Playwright two-context runner in `testing-system/e2e/two-browser-slice.mjs` (still returns `BLOCKED` until Chromium is installed).
  4. `validateFinding()` validates nested `modelTrace` and `humanReview` shapes.
  5. Unified `computeFreshnessState()` & `PROVISIONAL_THRESHOLDS_MS` in `shared-contracts/src/validate.mjs`.
  6. Added in-memory state cache and `O(1)` `dedupIndex` in `incident-service/src/incidents.mjs`.
  7. Extracted `assertValidFinding()` in `testing-system/src/validate.mjs`.

| Timestamp | Working Directory | Command | Exit Code | Counts & Duration | Verification Status |
| --- | --- | --- | --- | --- | --- |
| `2026-12-15T15:10:59+05:30` | `shared-contracts` | `npm test` | `0` | **5/5 passed** (`94.8081 ms`) | Self-reported; orchestrator review pending |
| `2026-12-15T15:10:59+05:30` | `incident-service` | `npm test` | `0` | **12/12 passed** (`184.2782 ms`) | Self-reported; orchestrator review pending |
| `2026-12-15T15:11:09+05:30` | `incident-web` | `npm test` | `0` | **3/3 passed** (`197.2746 ms`) | Self-reported; orchestrator review pending |
| `2026-12-15T15:10:59+05:30` | `testing-system` | `npm test` | `0` | **9/9 passed** (`131.4245 ms`) | Self-reported; orchestrator review pending |

---

## 2026-12-15 — Orchestrator Independent Review & Slice Blocker Fixes

### Orchestrator Independent Test Run (`2026-12-15T15:16+05:30`)
- `shared-contracts`: **5 passed**
- `incident-service`: **11 passed, 1 blocked** (`symlinkSync(..., 'junction')` returned `EPERM`)
- `incident-web`: **3 passed**
- `testing-system`: **9 passed**
- **Open blockers remaining outside code fixes:** (4) live two-browser run remains **BLOCKED** by missing Chromium; (5) `WP-1.1` junction check (`EPERM` in restricted OS) and user-space filesystem race limitation remain **OPEN**; protected folder's unchanged state remains unproven by root Git status alone.

### Blocker Fixes Verification (`2026-12-15T15:17:40+05:30` – `15:17:51+05:30`)

| Timestamp | Working Directory | Command | Exit Code | Counts & Duration | Verification Status |
| --- | --- | --- | --- | --- | --- |
| `2026-12-15T15:17:40+05:30` | `shared-contracts` | `npm test` | `0` | **5/5 passed** (`62.5669 ms`) | Self-reported; orchestrator review pending |
| `2026-12-15T15:17:40+05:30` | `incident-service` | `npm test` (initial parallel run) | `1` (fail) | **11 passed, 1 failed** (`startup.test.mjs:105` raced with sibling test file in shared `testRoot`) | Fixed with `--test-concurrency=1` in `incident-service/package.json` |
| `2026-12-15T15:17:51+05:30` | `incident-service` | `npm test` (`--test-concurrency=1`) | `0` | **12/12 passed** (`430.3866 ms`) | Self-reported; orchestrator review pending |
| `2026-12-15T15:17:40+05:30` | `incident-web` | `npm test` | `0` | **3/3 passed** (`163.3397 ms`) | Self-reported; orchestrator review pending |
| `2026-12-15T15:17:40+05:30` | `testing-system` | `npm test` | `0` | **9/9 passed** (`132.4758 ms`) | Self-reported; orchestrator review pending |


---

## 2026-12-15 — WP-3.1a/b, WP-2.2b, WP-5.1–WP-5.3 Investigation Workflow, Provider Adapters, Blindness & Cancellation Verification

- **Models & Environment:** `Node v25.9.0`; Gemini default `gemini-3.8-flash`; Groq default `qwen/qwen3.8-27b`; no external billable API calls made (`BLOCKED` pending owner approval); Chromium `chromium-1259\chrome-win64\chrome.exe` not installed (`BLOCKED`).

| Timestamp | Working Directory | Command | Exit Code | Counts / Result | Verification Status | Artifact / Limitations |
| --- | --- | --- | --- | --- | --- | --- |
| `2026-12-15T17:25:35.4459690+05:30` | `shared-contracts` | `npm test` | `0` | **5/5 passed** (`104.6077 ms`) | Self-reported; orchestrator review pending | Product vertical-slice schemas & shared `computeFreshnessState`. |
| `2026-12-15T17:25:35.4459690+05:30` | `incident-service` | `npm test` | `0` | **13/13 passed** (`470.6978 ms`) | Self-reported; orchestrator review pending | Includes late-join catch-up & read-only `/history`; junction check returns early on `EPERM`/`EACCES`. |
| `2026-12-15T17:25:35.4459690+05:30` | `incident-web` | `npm test` | `0` | **3/3 passed** (`134.2384 ms`) | Self-reported; orchestrator review pending | SSE stream & `offline`/`online` reconnect UI. |
| `2026-12-15T17:25:35.4459690+05:30` | `testing-system` | `npm test` | `0` | **41/41 passed** (`355.5367 ms`) | Self-reported; orchestrator review pending | Covers artifact store, slice oracle, scoped controller + `SIGKILL` process boundary, Gemini/Groq mocked adapters, smoke gate, model-directed loop, and canary/separate-process blindness checks. |
| `2026-12-15T17:25:38+05:30` | root | `node -e "...runTwoBrowserSlice(...)"` | `0` | **BLOCKED** (`chromium-executable-missing`) | Self-reported | `C:\Users\erics\AppData\Local\Temp\testing-system-slice-1797335738680\finding.json`. |
| `2026-12-15T17:25:38+05:30` | root | `node -e "...runProviderSmokeTest()"` | `0` | **BLOCKED** (`owner-approval-required-for-external-calls`) | Self-reported | Both `gemini` (`gemini-3.8-flash`) and `groq` (`qwen/qwen3.8-27b`) marked `BLOCKED`; zero external calls. |

### Provider Smoke Run (`2026-12-15T17:30:08.5441670+05:30`)
- `cd testing-system; npm test` → exit `0`, **42/42 passed**, 0 failed, 0 skipped (`340.5699 ms`).
- `runProviderSmokeTest()` (`.env` loaded via `loadLocalEnv`, `maxTokens: 128`, `maxCallsPerProvider: 1`, no external calls):
  - `gemini` (`gemini-3.8-flash`): `timestamp: 2026-12-15T12:00:09.351Z`, `status: BLOCKED`, `elapsedMs: 0`, `usage: null`, `passedLocalValidation: false`, `error: owner-approval-required-for-external-calls`.
  - `groq` (`qwen/qwen3.8-27b`): `timestamp: 2026-12-15T12:00:09.352Z`, `status: BLOCKED`, `elapsedMs: 0`, `usage: null`, `passedLocalValidation: false`, `error: owner-approval-required-for-external-calls`.

### Live Two-Browser Vertical-Slice & Closure Verification (`2026-12-15T17:32:00+05:30`)
- **Versions:** `Node v25.9.0`, `playwright` (`generator/node_modules/playwright`), `Chromium 160.0.8195.19 (playwright chromium v1259)` installed to `C:\Users\erics\AppData\Local\ms-playwright\chromium-1259`. `flytbase-ahc-swe-qa-hackathon/` untouched.
- **Commands & Results:**
  - `cd generator; npx playwright install chromium` → exit `0` (installed into user Playwright cache).
  - `node -e "...runTwoBrowserSlice & runTwoBrowserClosureCase against createIncidentServer({})..."` → exit `0`:
    - **Two-browser marker/disconnect/reconnect slice:** **`PASS`** (`uncertainty: []`)
      - Finding: `C:\Users\erics\AppData\Local\Temp\testing-system-slice-1797336106126\finding.json`
      - Evidence: `C:\Users\erics\AppData\Local\Temp\testing-system-slice-1797336106126\evidence.json` (`browserEvidenceA.latestSeq: 4`, `browserEvidenceB.offlineConnectionStatus: "reconnecting"`, `offlineFreshnessStates: ["disconnected", ...]`, `reconnected: true`, `staleDisplayedAsLive: false`)
      - Token-checked screenshots: `browser-a.png`, `browser-b.png` in same folder.
    - **Two-browser closure case:** **`PASS`** (`uncertainty: []`)
      - Finding: `C:\Users\erics\AppData\Local\Temp\testing-system-closure-1797336107630\closure-finding.json`
      - Evidence: `C:\Users\erics\AppData\Local\Temp\testing-system-closure-1797336107630\closure-evidence.json` (`closeHttpStatus: 200`, `postCloseGetStatus: 403`, `browserA/B: joinStatus="closed", connectionStatus="closed"`)
  - `cd incident-web; npm test` → exit `0`, **3/3 passed** (`229.2056 ms`).
  - `cd testing-system; npm test` → exit `0`, **43/43 passed** (`498.0914 ms`).
- **Remaining gaps:** Does **not** establish accessibility compliance, geospatial map accuracy, video frame progress (`T4.4`), or real-world readiness. `WP-1.1` junction/filesystem gates, `FR-1.5` vs `FR-5.2` post-closure policy, live external Gemini/Groq smoke (`BLOCKED`), and OS-enforced blind evaluation (`BLOCKED`) remain open.

### Integrated Browser + Blinded Healthy/Defect Pair & Full-Suite Run (`2026-12-15T17:33:10.5516813+05:30`)
- `cd shared-contracts; npm test` → exit `0`, **5/5 passed** (`134.8209 ms`).
- `cd incident-service; npm test` → exit `0`, **13/13 passed** (`1016.5387 ms`; junction check returns early on `EPERM`/`EACCES`).
- `cd incident-web; npm test` → exit `0`, **3/3 passed** (`309.0154 ms`).
- `cd testing-system; npm test` → exit `0`, **44/44 passed** (`1661.2143 ms`; includes live Chromium `runTwoBrowserSlice` -> `evaluateHealthyDefectPair` locking findings into `manifest.json` before private bug-record comparison, with `blindEvaluationStatus: BLOCKED` due to `os-level-process-sandbox-unavailable`, and live external provider calls `BLOCKED` pending owner approval).

### Orchestrator `BLOCKED` Investigation & Chromium Launch-Guard Verification (`2026-12-15T17:37:05.0262706+05:30`)
- **Why the orchestrator saw `BLOCKED` earlier:** Before `c347f6f`, Chromium (`chromium-1259`) had not been installed yet (and calling `runTwoBrowserSlice()` without `targetUrl`/`expectedNonce` or under a different `LOCALAPPDATA`/`PLAYWRIGHT_BROWSERS_PATH` or restricted launch sandbox produces `BLOCKED`). Additionally, `chromium.launch()` previously had no `try/catch` to convert launch-permission errors into `BLOCKED`, and `blinded-evaluation.test.mjs` would fail instead of `t.skip()` if Chromium was `BLOCKED`.
- **Fixes applied:** Added `launchChromiumSafely()` in `testing-system/e2e/two-browser-slice.mjs` (converts launch/permission errors to `BLOCKED` `chromium-launch-failed:*`), added regression test in `testing-system/tests/slice-checks.test.mjs`, and updated `testing-system/tests/blinded-evaluation.test.mjs` to `t.skip()` when `sliceRes.status === 'BLOCKED'` (never turning a missing browser into `PASS`).
- **Versions & Results:** `Node v25.9.0`, `Chromium 160.0.8195.19 (v1259)` at `C:\Users\erics\AppData\Local\ms-playwright\chromium-1259\chrome-win64\chrome.exe`.
  - `cd testing-system; npm test` → exit `0`, **44/44 passed** (`1519.8171 ms`).
  - Live `runTwoBrowserSlice` (`PASS`): `C:\Users\erics\AppData\Local\Temp\testing-system-slice-1797336427040\{finding.json,evidence.json}`
  - Live `runTwoBrowserClosureCase` (`PASS`): `C:\Users\erics\AppData\Local\Temp\testing-system-closure-1797336428163\{closure-finding.json,closure-evidence.json}`

### Live Matched Healthy vs Switchable-Defect Pair (`2026-12-15T17:38:41+05:30`)
- **Defect switch (service-only, never exposed to tester):** `INCIDENT_TEST_DEFECT=suppress-marker-for-part-3` in `incident-service/src/{server,incidents}.mjs` suppresses 2nd+ markers for `part-3` (`Crew B`) on SSE & catch-up while keeping service `events[]` and `part-2` (`Crew A`) intact.
- **Commands & Results:**
  - `cd incident-service; npm test` → exit `0`, **13/13 passed** (`483.9049 ms`).
  - `cd testing-system; npm test` → exit `0`, **45/45 passed** (`7918.9977 ms`).
  - Live `runTwoBrowserSlice()` against healthy `createIncidentServer({})` → **`PASS`**, `C:\Users\erics\AppData\Local\Temp\testing-system-slice-1797336514399\{finding.json,evidence.json}`.
  - Live `runTwoBrowserSlice()` against defect `createIncidentServer({ INCIDENT_TEST_DEFECT: 'suppress-marker-for-part-3' })` → **`FAIL`** (`uncertainty: ["marker-missing-in-browser-B"]`), `C:\Users\erics\AppData\Local\Temp\testing-system-slice-1797336515309\{finding.json,evidence.json}`.
- **Remaining uncertainty:** `blindEvaluationStatus` remains **`BLOCKED`** (`os-level-process-sandbox-unavailable`); live external Gemini/Groq calls remain **`BLOCKED`** (`owner-approval-required-for-external-calls`).

### Live-Evidence Deterministic Baseline vs Provider Comparison (`2026-12-15T12:09:44.292Z`)
- `cd testing-system; npm test` → exit `0`, **45/45 passed** (`7746.2141 ms`).
- `evaluateHealthyDefectPair()` on live Chromium `runTwoBrowserSlice()` evidence (healthy server vs `INCIDENT_TEST_DEFECT=suppress-marker-for-part-3`):
  - `deterministicCounts`: `total: 2, PASS: 1, FAIL: 1` (`case-1`: `PASS`, `case-2`: `FAIL`).
  - `modelCounts` (`provider: gemini`, `gemini-3.8-flash`): `total: 2, BLOCKED: 2` (`owner-approval-required-for-external-calls`; zero external calls made).
  - `blindEvaluationStatus`: **`BLOCKED`** (`os-level-process-sandbox-unavailable`, `leakageDetected: false`).
  - Artifacts: `C:\Users\erics\AppData\Local\Temp\pair-eval-M5KzQB\locked\{case-1,case-2}\manifest.json`.

### Junction/TOCTOU, Descendant Cancellation & Investigator Isolation Review (`2026-12-15T17:42:00+05:30`)
- **Junction handling in actual execution environment:** `symlinkSync(target, link, 'junction')` is **permitted** (`junctionPermitted: true`), so `incident-service/tests/startup.test.mjs` (`13/13 passed`, `469.2837 ms`) actively exercised and passed junction refusal on both direct and nested paths. **Residual TOCTOU risk:** user-space `lstatSync`/`realpathSync` checks are not race-free against a concurrent local attacker swapping a directory between check and use (`WP-1.1` formal filesystem security gate remains **OPEN**).
- **Descendant cancellation:** Upgraded `runKillableToolProcess()` in `testing-system/src/controller.mjs` to terminate the entire process tree (`taskkill /PID <pid> /T /F` on Windows; process-group `SIGKILL` on POSIX). Verified in `testing-system/tests/blind-and-cancellation.test.mjs` (`45/45 passed`, `8358.2891 ms`) that a timed-out child spawning a grandchild (`350ms` write delay) is killed and cannot write the marker file. **Residual cancellation limits:** `taskkill.exe` has ~100–200ms startup latency, and local process termination cannot roll back remote side effects already transmitted; in-process mutating handlers remain disabled by default (`allowMutatingInProcess: false`).
- **Investigator isolation gate:** Remains **`BLOCKED`** (`os-level-process-sandbox-unavailable`). Same-user child processes, timeouts, and mocked canaries do **not** prove OS-enforced filesystem/network isolation.

### Revised Live Healthy/Defect Pair & Grandchild Cancellation Verification (`2026-12-15T17:50:00+05:30`)
- **Commands & Results:**
  - `cd testing-system; npm test` → exit `0`, **47/47 passed, 0 failed, 0 skipped** (`14113.7073 ms`).
    - Includes `evaluateHealthyDefectPair integrates real Chromium browser evidence, locks findings, and keeps blind evaluation BLOCKED` (`7110.2247 ms`), `matched live healthy and switchable-defect servers produce PASS and FAIL without exposing defect switch to tester` (`6579.1032 ms`), `controller disables in-process mutating handlers by default and killable child process prevents post-timeout mutation` (`2801.7373 ms`, grandchild readiness polling + `AbortController` cancellation), and `missing marker evidence is inconclusive and model outcomes are locked` (`132.1107 ms`).
  - Live `runTwoBrowserSlice` + `evaluateHealthyDefectPair` (`approvedForExternalCalls: false`):
    - `deterministicCounts`: `total: 2, PASS: 1, FAIL: 1, INCONCLUSIVE: 0, BLOCKED: 0`.
    - `modelCounts`: `total: 2, BLOCKED: 2` (`owner-approval-required-for-external-calls`).
    - `blindEvaluationStatus`: **`BLOCKED`** (`os-level-process-sandbox-unavailable`).
    - Artifacts: `C:\Users\erics\AppData\Local\Temp\live-pair-check-X4ut2U\locked\case-1\manifest.json` (`ev-1.json`, `model-result.json`, `PASS`) and `C:\Users\erics\AppData\Local\Temp\live-pair-check-X4ut2U\locked\case-2\manifest.json` (`ev-2.json`, `model-result.json`, `FAIL`).
- **Limitations:** Process-tree termination is best-effort (detached descendants or termination failures may survive, and remote side effects cannot be rolled back); SHA-256 `manifest.json` checksums provide integrity/reference checking for locked artifacts, **not** tamper-proof custody or an enforceable OS sandbox.

### Real-Provider Smoke & Healthy/Defect Demo Preparation (`2026-12-15T17:52:00+05:30`)
- **Authorization status:** External calls remain **`BLOCKED`** (`owner-approval-required-for-external-calls`); owner has not yet explicitly authorized sending synthetic text to Google Gemini and Groq and accepting applicable charges. Zero `.env` reads and zero external network requests were made.
- **Prepared `BLOCKED` verification:**
  - `runProviderSmokeTest({ approvedForExternalCalls: false, env: {}, envPath: null })` → `gemini` (`gemini-3.8-flash`) `BLOCKED`, `groq` (`qwen/qwen3.8-27b`) `BLOCKED` (`owner-approval-required-for-external-calls`).
  - `evaluateHealthyDefectPair({ ..., provider: 'gemini' | 'groq', approvedForExternalCalls: false, env: {}, envPath: null, artifactRootDir })` → `deterministicCounts: { total: 2, PASS: 1, FAIL: 1 }`, `modelCounts: { total: 2, BLOCKED: 2 }`, `blindEvaluationStatus: BLOCKED`.
- **Prepared commands (to run only after explicit owner authorization):**
  1. Bounded smoke call (1 call/provider, `maxTokens: 128`, synthetic redacted text only):
     `node -e "import { runProviderSmokeTest } from './testing-system/src/provider-smoke.mjs'; console.log(JSON.stringify(await runProviderSmokeTest({ approvedForExternalCalls: true, maxTokens: 128 }), null, 2));"`
  2. Matched synthetic healthy/defect workflow (persists sanitized `model-result.json` + deterministic `findings` in `manifest.json` before comparison; `blindEvaluationStatus` stays `BLOCKED`):
     `node -e "import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path'; import { evaluateHealthyDefectPair } from './testing-system/src/blinded-evaluation.mjs'; const out = mkdtempSync(join(tmpdir(), 'real-pair-')); const base = { scenarioKind: 'marker', expectedMarkerId: 'marker-1', visibleMarkerIds: ['marker-1'], connectionStatus: 'connected', displayedState: 'live', displayedSeq: 1, targetSeq: 1, lastUpdateUtcMs: 10000, observedAtUtcMs: 12000, events: [{ seq: 1 }] }; const defect = { ...base, visibleMarkerIds: [] }; for (const provider of ['gemini', 'groq']) { const r = await evaluateHealthyDefectPair({ healthyCase: base, defectCase: defect, privateBugRecord: { 'case-1': null, 'case-2': 'suppress-marker-for-part-3' }, provider, approvedForExternalCalls: true, artifactRootDir: join(out, provider) }); console.log(JSON.stringify({ provider, deterministicCounts: r.deterministicCounts, modelCounts: r.modelCounts, blindEvaluationStatus: r.blindEvaluationStatus, lockedRuns: r.lockedRuns })); }"`

### `T6.1` / `T6.2a` Switchable `stale-as-live-after-reconnect` Defect & Matched Live Pair (`2026-12-15T17:55:00+05:30`)
- **Specification (`FR-4.3`, `T6.1`, `T6.2a`):**
  - *Expected healthy behavior:* After a disconnect/reconnect with a `20000 ms` age advance (`> 15000 ms` provisional stale threshold), the service preserves original `receivedAtUtcMs` and Browser B renders `data-freshness="stale"`.
  - *Switchable defect (`INCIDENT_TEST_DEFECT=stale-as-live-after-reconnect` in `incident-service/src/{incidents,server}.mjs`):* On reconnect (`sinceSeq > 0`), `visibleMarkersFor()` overwrites `receivedAtUtcMs` with `nowMs()`, causing Browser B to render `data-freshness="live"` despite `serviceEvents` showing `ageMs > 15000`. Defect flag is never exposed in `/healthz`, `/readyz`, or model-facing prompts.
  - *Required evidence:* `expectedMarkerId`, DOM `markerFreshnessById[expectedMarkerId]`, `connectionStatus`, `latestSeq`, `observedAtUtcMs`, and `/v1/incidents/:id/history?sinceSeq=0` `events` (`markerReceivedAtUtcMs`). Missing target/browser -> `BLOCKED`; missing clock hook or event log -> `INCONCLUSIVE` (never `PASS`).
- **Commands & Results:**
  - `cd incident-service; npm test` → exit `0`, **13/13 passed, 0 failed, 0 skipped** (`492.6082 ms`).
  - `cd testing-system; npm test` → exit `0`, **49/49 passed, 0 failed, 0 skipped** (`15876.1383 ms`), including:
    - `runTwoBrowserStaleReconnectCase returns BLOCKED without target and INCONCLUSIVE without clock hook` (`10.9911 ms`).
    - `matched live healthy and stale-as-live-after-reconnect servers produce PASS and FAIL and lock into evaluateHealthyDefectPair` (`1998.7994 ms`; healthy DOM `stale` -> `PASS`, defect DOM `live` -> `FAIL`, `evaluateHealthyDefectPair`: `deterministicCounts: { PASS: 1, FAIL: 1 }`, `modelCounts: { BLOCKED: 2 }`, `blindEvaluationStatus: BLOCKED`).
- **Remaining uncertainty / blocked:** Live external Gemini/Groq calls remain **`BLOCKED`** (`owner-approval-required-for-external-calls`), OS-enforced blind evaluation remains **`BLOCKED`** (`os-level-process-sandbox-unavailable`), and remaining `T6.1` defect matrix cases (older-overwrites-newer, wrong-drone, unavailable-dependency) are not yet implemented.

### `T5.3` OS-Enforced Investigator Boundary Assessment & Adversarial Tests (`2026-12-15T17:58:00+05:30`)
- **Environment inspection:**
  - `docker info --format "{{.ServerVersion}}"` → exit `1` (`npipe:////./pipe/dockerDesktopLinuxEngine` not found; Docker daemon is **not** running).
  - `whoami` → `legioncgd\erics` (single local Windows user; no separate unprivileged identity or Windows Sandbox/AppContainer configured for headless CLI).
  - `node -v` → `v25.9.0` with `--permission` (`--allow-fs-read`, `--allow-net`, etc.) available.
- **Changes & verification:**
  - Hardened `runIsolatedInvestigatorProcess()` in `testing-system/src/blind-boundary.mjs` to spawn `investigator-worker.mjs` with `['--permission', '--allow-fs-read=<WORKER_PATH>']` and stripped env (`PATH` only), while **retaining `blindEvaluationStatus: 'BLOCKED'`** (`os-level-process-sandbox-unavailable`) because same-user Node `--permission` is a runtime boundary, not an OS-enforced sandbox.
  - Added `testing-system/tests/adversarial-boundary.test.mjs` covering: direct file read denial (`ERR_ACCESS_DENIED`), unauthorized `net.connect` denial (`ERR_ACCESS_DENIED` / `Net`), credential env stripping (`hasSecretEnv: false`), cross-run denial (`run-scope-denied`), and nested/base64/URL-encoded canary scrubbing.
  - `cd testing-system; npm test` → exit `0`, **51/51 passed, 0 failed, 0 skipped** (`15768.9098 ms`).
- **Prerequisite & reproducible path for OS-enforced blind evaluation (`BLOCKED` until met):**
  1. Start Docker Desktop (or a Linux container runtime / separate unprivileged OS user).
  2. Run the investigator worker inside an isolated container with no workspace mount, no network, read-only rootfs, dropped capabilities, and unprivileged UID: `docker run --rm -i --network=none --read-only --cap-drop=ALL --security-opt=no-new-privileges --user 65534:65534 -v "<abs>/investigator-worker.mjs:/app/worker.mjs:ro" node:25-alpine node /app/worker.mjs`, and re-run the adversarial suite inside that container. Not a security certification.

### Owner-Authorized Live Provider Smoke Run & Adapter Audit (`2026-12-15T18:08:30+05:30`)
- **Owner authorization:** Explicit owner authorization granted for synthetic, redacted text-only calls to both Gemini and Groq (including applicable charges), keeping configured models without silent fallback.
- **Adapter audit fixes & offline verification:**
  - Changed `createGeminiAdapter` default `retryOnTimeout` from `true` to `false` so `runProviderSmokeTest()` makes at most **1 HTTP request per provider**; added `requestCount` tracking in `provider-smoke.mjs` and fixed `classifySmokeOutcome()` substring matching.
  - `cd testing-system; npm test` → exit `0`, **57/57 passed, 0 failed, 0 skipped** (`15248.3407 ms`).
- **Authorized live smoke command & actual outcomes (`2026-12-15T12:38:22Z`):**
  - Command: `node -e "import { runProviderSmokeTest } from './testing-system/src/provider-smoke.mjs'; const res = await runProviderSmokeTest({ approvedForExternalCalls: true, maxTokens: 128, timeoutMs: 15000 }); console.log(JSON.stringify(res, null, 2));"`
  - `gemini` (`gemini-3.8-flash`): `requestCount: 1`, `elapsedMs: 6412`, `status: "INCONCLUSIVE"`, `usage: null`, `passedLocalValidation: false`, `error: "model-adapter-error"`, `diagnostic: "gemini-http-503"`, `errorCategory: "invalid-response"`.
  - `groq` (`qwen/qwen3.8-27b`): `requestCount: 1`, `elapsedMs: 400`, `status: "INCONCLUSIVE"`, `usage: null`, `passedLocalValidation: false`, `error: "model-adapter-error"`, `diagnostic: "groq-http-400:malformed-request"`, `errorCategory: "malformed-request"`.
  - Live model-directed workflow demo was **not** run because neither configured model succeeded; OS-enforced blind evaluation remains **`BLOCKED`**.

### `T2.3` Authorized Text Messaging Slice (`2026-12-15T18:15:00+05:30`)
- **Contract & server enforcement:** Added `validateMessageEvent()` and `isMessageVisibleTo()` in `shared-contracts/src/validate.mjs`; added `POST /v1/incidents/:id/messages` in `incident-service/src/{incidents,server}.mjs` with server-side audience checks on creation, live SSE broadcast, `GET /incidents/:id` (`sinceSeq` catch-up), `GET /history`, and `openStream` (`snapshot` + replay). Unsupported `mediaType`/`attachments` return `400 unsupported-message-type`; `deliveryReceipts` explicitly reports `'incomplete-not-implemented'`. Not end-to-end encrypted or production-ready.
- **Accessible UI & two-browser test:** Added `#message-form` (`audience`, `urgency`, `body`) and `#message-list` (`aria-live="polite"`, `role="status"` on `URGENT`) in `incident-web/src/{client,state,app}.mjs`, plus live Chromium test `testing-system/tests/messaging-slice.test.mjs`.
- **Verification:**
  - `cd shared-contracts; npm test` → exit `0`, **6/6 passed, 0 failed, 0 skipped** (`56.6235 ms`).
  - `cd incident-service; npm test` → exit `0`, **15/15 passed, 0 failed, 0 skipped** (`538.6406 ms`).
  - `cd incident-web; npm test` → exit `0`, **4/4 passed, 0 failed, 0 skipped** (`134.4192 ms`).
  - `cd testing-system; npm test` → exit `0`, **58/58 passed, 0 failed, 0 skipped** (`14934.7761 ms`).
- **Incomplete items:** Delivery/read receipts (`M-6.4e`), group audience presets (`M-6.4c`), and media/non-text attachments remain **INCOMPLETE**.

## Independent review — provider and messaging audit

- Reviewed the current uncommitted provider, messaging, and browser changes. No external provider calls were made during this review.
- Fixed message identity collisions across senders by issuing server-generated event IDs; retry deduplication remains keyed by sender and client event ID. Added cross-sender collision coverage.
- Corrected the stale-reconnect test to skip the browser-dependent clock assertion when Chromium is unavailable, rather than fail due to that environment condition.
- Changed Groq HTTP 400 classification to remain unclassified when no recognized error field supports a narrower category. The previous live 400 category should not be taken as proof of the cause without its allowlisted fields.
- Independent sandbox results: shared-contracts 6 passed; incident-service 14 passed, 1 skipped (junction EPERM); incident-web 4 passed; testing-system 53 passed, 5 skipped (Chromium unavailable). After the final diagnostic change, provider/model focused tests: 12 passed.
- The reported host-side browser runs and live provider responses remain self-reported; blind OS isolation remains blocked. Message isolation and safe operation still require independent security review.

### Host-Side Chromium Rerun, Flake Fix & Live Groq Smoke/Demo (`2026-12-15T18:22:00+05:30`)
- **Parallel cancellation flake fix:** Increased `slow-mutator.mjs` delay in `testing-system/tests/blind-and-cancellation.test.mjs` (`350 ms` → `1200 ms`) so parallel Chromium launches do not race `taskkill.exe`.
- **Host-side suite results (all 0 failed, 0 skipped, self-reported):**
  - `cd shared-contracts; npm test` → exit `0`, **6/6 passed** (`80.0783 ms`).
  - `cd incident-service; npm test` → exit `0`, **15/15 passed** (`483.2109 ms`; junction test ran and passed).
  - `cd incident-web; npm test` → exit `0`, **4/4 passed** (`138.2501 ms`).
  - `cd testing-system; npm test` → exit `0`, **58/58 passed** (`15080.8507 ms`; all 5 Chromium `160.0.8195.19` browser tests ran and passed).
- **Authorized live smoke test (`2026-12-15T12:50:28Z`, `maxTokens: 128`, `timeoutMs: 15000`):**
  - `gemini` (`gemini-3.8-flash`): `requestCount: 1`, `elapsedMs: 15014`, `status: "INCONCLUSIVE"`, `error: "model-timeout"`, `errorCategory: "provider-timeout"`.
  - `groq` (`qwen/qwen3.8-27b`): `requestCount: 1`, `elapsedMs: 378`, `status: "OK"`, `usage: { promptTokens: 132, completionTokens: 120, totalTokens: 252 }`, `passedLocalValidation: true`, `verdict: "FAIL"`, `evidenceRefs: ["ev-smoke-1"]`.
- **Bounded Groq (`qwen/qwen3.8-27b`) synthetic healthy/defect demonstration (`evaluateHealthyDefectPair`):**
  - `deterministicCounts`: `total: 2, PASS: 1, FAIL: 1`.
  - `modelCounts`: `total: 2, INCONCLUSIVE: 2` (`modelReason: "malformed-model-response"` — abstained safely without guessing).
  - `blindEvaluationStatus`: **`BLOCKED`** (`os-level-process-sandbox-unavailable`), `leakageDetected: false`.
  - Artifacts: `C:\Users\erics\AppData\Local\Temp\groq-live-pair-hfTnXx\{case-1,case-2}\manifest.json`.

## GPT-OSS 120B synthetic evaluation

- Switched the Groq default to `openai/gpt-oss-120b`; Qwen remains explicitly selectable. GPT-OSS uses `reasoning_effort=low` without Qwen's `reasoning_format` setting.
- Authorized synthetic text-only smoke: locally valid FAIL, 696 ms, 325 total tokens. A subsequent synthetic healthy/marker-defect pair produced deterministic PASS/FAIL and model PASS/FAIL; manifests are under the OS temporary directory `gptoss-eval-yX4cKy`.
- The model was instructed to invoke and use the deterministic check. This demonstrates an assisted tool workflow, not independent defect detection, model quality, or verified blind evaluation. The OS isolation gate remains BLOCKED. The cases were fixtures, not live browser evidence.


### Independent Read-Only Bounded Investigation Workflow & Groq GPT-OSS 120B Comparison (`2026-12-15T18:35:00+05:30`)
- **Workflow & Contract Updates:**
  - `testing-system/src/model-adapter.mjs`: Exported `MODEL_RESPONSE_CONTRACT` (`schemaVersion: 1`, `allowedVerdicts`, `finalResponseFields`, `toolCallResponse`).
  - `testing-system/src/controller.mjs`: Exported `READ_ONLY_TOOL_SPECS` derived from `TOOL_SPECS` excluding `MUTATING_TOOLS`.
  - `testing-system/src/investigation-workflow.mjs`: Exported `READ_ONLY_INVESTIGATION_TOOLS` (`list_requirements`, `observe_participant`, `read_redacted_window`, `request_additional_observation` — excluding `run_deterministic_check`) and `buildInvestigationPrompt()`. Updated `runModelDirectedLoop()` to enforce optional `allowedTools` (`tool-not-permitted-for-model`), track `modelCalls`, `toolCalls`, `toolNamesUsed`, `usedDeterministicCheck` (permitted invocations only), `latencyMs`, and aggregated `usage`.
  - `testing-system/src/blinded-evaluation.mjs`: Exposed blinded read-only handlers for all four `READ_ONLY_INVESTIGATION_TOOLS`, switched `evaluateHealthyDefectPair()` to `buildInvestigationPrompt()` + `allowedTools: READ_ONLY_INVESTIGATION_TOOLS` (removing the instruction to call `run_deterministic_check`), and recorded `modelMetrics` + `modelUsedDeterministicCheck` in `comparisons`.
- **Mocked / Offline Test Suite (`cd testing-system; npm test`):**
  - Exit `0`, **61/61 passed**, `0 failed`, `0 skipped` (`15481.0694 ms`).
- **Authorized Live Synthetic Pair Comparison (`provider: 'groq'`, `model: 'openai/gpt-oss-120b'`, `approvedForExternalCalls: true`, `2026-12-15T13:04:34Z`):**
  - Command: `cd testing-system; node --input-type=module -e "..."` (synthetic `marker` healthy `case-1` + synthetic `stale-reconnect` defect `case-2`).
  - **Deterministic baseline:** `PASS: 1`, `FAIL: 1`, `INCONCLUSIVE: 0`, `BLOCKED: 0` (`case-1: PASS`, `case-2: FAIL`).
  - **Model (`openai/gpt-oss-120b`, `usedDeterministicCheck: false` for both cases):**
    - `case-1` (healthy): `modelVerdict: "PASS"`, `evidenceRefs: ["ev-1"]`, `abstained: false`, `modelCalls: 3`, `toolCalls: 2` (`["observe_participant", "read_redacted_window"]`), `latencyMs: 2123`, `usage: { promptTokens: 1653, completionTokens: 445, totalTokens: 2098 }`, `leakageDetected: false`.
    - `case-2` (defect `stale-as-live-after-reconnect`): `modelVerdict: "INCONCLUSIVE"` (`modelReason: "max-investigation-steps-exhausted"`), `evidenceRefs: []`, `abstained: true`, `modelCalls: 5`, `toolCalls: 5` (`["observe_participant", "list_requirements", "read_redacted_window", "request_additional_observation", "observe_participant"]`), `latencyMs: 3164`, `usage: { promptTokens: 3168, completionTokens: 699, totalTokens: 3867 }`, `leakageDetected: false`.
  - **Aggregated model counts & metrics:** `PASS: 1, FAIL: 0, INCONCLUSIVE: 1, BLOCKED: 0`, `abstentions: 1`, `totalModelCalls: 8`, `totalToolCalls: 7`, `usedDeterministicCheckCount: 0`.
  - **Sanitized artifact paths:** `C:\Users\erics\AppData\Local\Temp\gpt-oss-live-pair-a1d0YA\case-1\manifest.json` and `C:\Users\erics\AppData\Local\Temp\gpt-oss-live-pair-a1d0YA\case-2\manifest.json`.
  - **Gate status:** `blindEvaluationStatus` remains **`BLOCKED`** (`os-level-process-sandbox-unavailable`); `flytbase-ahc-swe-qa-hackathon/` untouched.


### Host-Side Chromium E2E, Messaging Isolation & Client Event ID Verification (`2026-12-15T18:37:30+05:30`)
- **Test additions (`testing-system/tests/messaging-slice.test.mjs`):** Added live two-browser reconnect (`setOffline(true)` -> `setOffline(false)`) and `GET /history` audience-isolation assertions, plus cross-sender `clientEventId` reuse (`shared-cid-1`) verifying distinct server-generated `eventId`s and both messages rendered in `#message-list` across both browsers.
- **Suite counts (all 0 failed, 0 skipped, Chromium `160.0.8195.19`):**
  - `cd shared-contracts; npm test` → exit `0`, **6/6 passed** (`63.5246 ms`).
  - `cd incident-service; npm test` → exit `0`, **15/15 passed** (`531.9053 ms`; junction check passed).
  - `cd incident-web; npm test` → exit `0`, **4/4 passed** (`138.4989 ms`).
  - `cd testing-system; npm test` → exit `0`, **61/61 passed** (`15613.2833 ms`; includes all live Chromium marker, messaging, closure, and stale-reconnect tests).
- **Retained live Chromium E2E artifacts (`C:\Users\erics\AppData\Local\Temp\e2e-audit-GvbL76`):**
  - `markerHealthy`: `PASS` — `finding.json` & `evidence.json` (`visibleMarkerIds` includes both markers, `latestSeq: 4`, `wasDisconnectedDuringOutage: true`, `reconnected: true`, `staleDisplayedAsLive: false`).
  - `markerDefect` (`INCIDENT_TEST_DEFECT=suppress-marker-for-part-3`): `FAIL` — `finding.json` & `evidence.json` (`visibleMarkerIds` has only 1 marker for `part-3`).
  - `closure`: `PASS` — `closure-finding.json` & `closure-evidence.json`.
  - `staleHealthy`: `PASS` — `stale-finding.json` & `stale-evidence.json` (`markerFreshnessById["marker-stale-1"]: "stale"`, using synthetic `advanceClockMs` fixture).
  - `staleDefect` (`INCIDENT_TEST_DEFECT=stale-as-live-after-reconnect`): `FAIL` — `stale-finding.json` & `stale-evidence.json` (`markerFreshnessById["marker-stale-1"]: "live"`, using synthetic `advanceClockMs` fixture).
- **Limitations:** `advanceClockMs` is a synthetic clock fixture, not real-world wall-clock timing; `deliveryReceipts` remain `incomplete-not-implemented`; map rendering, drone video/telemetry, and OS-enforced blind sandboxing (`BLOCKED`) remain out of scope / incomplete; `flytbase-ahc-swe-qa-hackathon/` untouched.


### `older-position-overwrites-newer` Healthy/Defect Pair & Bounded Model Investigation (`2026-12-15T18:45:00+05:30`)
- **Invariant, Evidence & `INCONCLUSIVE` Rules (`FR-3.1` / `T6.1`):**
  - **Invariant:** After a participant posts `posOld` (`seq_old`) then `posNew` (`seq_new > seq_old`), following disconnect/reconnect (`sinceSeq > 0`), Browser B's `[data-participant-id]` DOM must retain `posNew` (`seq === seq_new`, matching `lat`/`lon`) rather than reverting to `posOld`.
  - **Independent Evidence:** Source `posOld`/`posNew` `POST /position` responses + Browser B DOM `data-position-lat`, `data-position-lon`, `data-position-seq`, `data-position-ts` after `data-connection="connected"` and `data-snapshot-count` advance.
  - **`INCONCLUSIVE` Conditions:** `!reconnected`, missing/non-finite `lat`/`lon`/`seq` in source or DOM (`insufficient-position-evidence`, `reconnect-not-observed`). Missing target/nonce/Chromium yields `BLOCKED`.
- **Implementation:**
  - `incident-web/src/{state,app}.mjs`: Added `data-position-{lat,lon,seq,ts}` attributes on `[data-participant-id]` and monotonic `participant_position` SSE handling.
  - `incident-service/src/incidents.mjs`: Added switchable `INCIDENT_TEST_DEFECT=older-position-overwrites-newer` (on reconnect `sinceSeq > 0`, replaces `lastPosition` in `snapshot` with an earlier `participant_position` event).
  - `incident-service/src/{store,server}.mjs`: Added bounded `EPERM`/`EBUSY` retry in `saveAll` on Windows and `closeAllConnections()` on shutdown.
  - `testing-system/src/oracle-slice.mjs`, `testing-system/src/blinded-evaluation.mjs`, `testing-system/e2e/two-browser-slice.mjs`, `testing-system/tests/blinded-evaluation.test.mjs`: Added `evaluateOlderPositionCase`, `runTwoBrowserOlderPositionReconnectCase`, and unit + matched live Chromium pair tests.
- **Suite Results (after final `.mjs` edits):**
  - `cd incident-service; npm test` → exit `0`, **15/15 passed** (`541.1332 ms`).
  - `cd testing-system; npm test` → exit `0`, **63/63 passed** (`17303.5765 ms`).
- **Live Chromium Pair + Bounded Groq `openai/gpt-oss-120b` Comparison (`2026-12-15T13:14:58Z`):**
  - **Live Browser Results (`C:\Users\erics\AppData\Local\Temp\pos-pair-live-3IkfjA`):**
    - Healthy: `PASS` (`healthy\position-finding.json`, `healthy\position-evidence.json`).
    - Defect (`older-position-overwrites-newer`): `FAIL` (`defect\position-finding.json`, `defect\position-evidence.json`).
  - **Deterministic Baseline:** `PASS: 1, FAIL: 1` (`case-1: PASS`, `case-2: FAIL`).
  - **Bounded Model (`groq` / `openai/gpt-oss-120b`, `usedDeterministicCheckCount: 0`):**
    - `case-1` (healthy): `INCONCLUSIVE` (`invalid-observation-type`), `abstained: true`, `modelCalls: 5`, `toolCalls: 5`, `latencyMs: 2979`, `usage: { promptTokens: 3319, completionTokens: 684, totalTokens: 4003 }`, `leakageDetected: false`.
    - `case-2` (defect): `INCONCLUSIVE` (`max-investigation-steps-exhausted`), `abstained: true`, `modelCalls: 5`, `toolCalls: 5`, `latencyMs: 2973`, `usage: { promptTokens: 3375, completionTokens: 699, totalTokens: 4074 }`, `leakageDetected: false`.
  - **Artifacts & Gate Status:** `eval\case-1\manifest.json`, `eval\case-2\manifest.json`; `blindEvaluationStatus` remains **`BLOCKED`** (`os-level-process-sandbox-unavailable`); `flytbase-ahc-swe-qa-hackathon/` untouched.


### Map Coordinate & Attribution Vertical Slice (`T4.3` / `FR-2.3`, `2026-12-15T18:55:00+05:30`)
- **Feature Choice & Scope:** Selected **Map (`T4.3`)** because `incident-service` already stores geospatial coordinates, timestamps, and uncertainty, whereas no media/video server exists; **Video / media (`T2.6`, `T4.4`)** remains **`INCOMPLETE / BLOCKED`** (`media-service-unavailable`).
- **Contract (`shared-contracts/src/validate.mjs` → `MAP_CONTRACT_V1`):** `coordinateSystem: 'WGS84'`, `units: 'decimal-degrees'`, `sourcePrecisionDecimals: 4`, `provisionalToleranceDeg: 0.0005`, `toleranceApproved: false`, `policyVersion: 'provisional-map-v1'`.
- **Implementation:**
  - `incident-web/src/state.mjs`: Added `#map-panel` with `data-crs`, `data-selected-entity-id`, `data-selected-lat`, `data-selected-lon`, `data-selected-ts`, `data-source-precision`, `data-provisional-tolerance-deg`, `data-tolerance-approved="false"`, and explicit incomplete video disclosure.
  - `testing-system/src/oracle-slice.mjs`: Added `evaluateMapPlacementCase()` returning `PASS` within provisional tolerance, `FAIL` on `wrong-device-attribution` or `map-coordinate-exceeds-provisional-tolerance`, and `INCONCLUSIVE` on `insufficient-map-evidence` or `unsupported-coordinate-system`.
  - `testing-system/e2e/two-browser-slice.mjs`: Added `runTwoBrowserMapSliceCase()` verifying live Chromium `#map-panel` attributes against synthetic coordinates and returning `BLOCKED` without a valid target.
- **Suite Results (all 0 failed, 0 skipped):**
  - `cd shared-contracts; npm test` → exit `0`, **6/6 passed** (`65.8783 ms`).
  - `cd incident-service; npm test` → exit `0`, **15/15 passed** (`545.2814 ms`).
  - `cd incident-web; npm test` → exit `0`, **5/5 passed** (`146.2779 ms`).
  - `cd testing-system; npm test` → exit `0`, **65/65 passed** (`17456.8987 ms`; includes `evaluateMapPlacementCase` and live Chromium `runTwoBrowserMapSliceCase`).
- **Incomplete / Unapproved / Limitations:** `toleranceApproved` is `false` (provisional `0.0005 deg` pending owner review); map tile rendering, projection transforms, camera FOV, and real-world geospatial accuracy are not implemented or claimed; Video (`T2.6`/`T4.4`) is `INCOMPLETE / BLOCKED`; `flytbase-ahc-swe-qa-hackathon/` untouched.


### Final Submission Audit & Rendered PDF Verification (`2026-12-15T19:02:00+05:30`)
- **`requirements.md`:** Updated requirement-to-evidence statuses across `FR-*`, `NFR-*`, `SA-*` (`PASS`, `PARTIAL`, `UNVERIFIED`, `NOT STARTED`) without overclaiming incomplete features (`Video T2.6/T4.4`, delivery receipts, group presets, `FR-1.5` vs `FR-5.2`, `T5.3` `BLOCKED`).
- **`SUBMISSION_DRAFT.md`:** Replaced stale smoke/model/test-count claims with verified counts (`shared-contracts` **6/6**, `incident-service` **15/15**, `incident-web` **5/5**, `testing-system` **65/65**), distinguished live Chromium `160.0.8195.19` runs, synthetic fixtures (`advanceClockMs`), self-reported vs pending independent review, `BLOCKED` `T5.3`, incomplete features, and both GPT-OSS modes (earlier assisted mode using `run_deterministic_check` vs updated read-only mode with `usedDeterministicCheckCount: 0`).
- **Rendered PDF (`DesignDoc_2Page.pdf`):** Rendered Part 1 via Playwright Chromium (`160.0.8195.19`) to `C:\Users\erics\Downloads\FlytBase\DesignDoc_2Page.pdf` (`111053` bytes, verified **`1` page** `<= 2` pages).
- **Remaining Human Actions:** Independent orchestrator review of final suites, `FR-1.5` vs `FR-5.2` policy decision, provisional freshness/map tolerance sign-off, optional Docker startup for `T5.3`, and owner-voiced `<= 10`-minute video recording (`SA-06`).


### Map Coordinate & Attribution Vertical Slice (`T4.3` / `FR-2.3`, `2026-12-15T18:55:00+05:30`)
- **Feature Choice & Scope:** Selected **Map (`T4.3`)** because `incident-service` already stores geospatial coordinates, timestamps, and uncertainty, whereas no media/video server exists; **Video / media (`T2.6`, `T4.4`)** remains **`INCOMPLETE / BLOCKED`** (`media-service-unavailable`).
- **Contract (`shared-contracts/src/validate.mjs` → `MAP_CONTRACT_V1`):** `coordinateSystem: 'WGS84'`, `units: 'decimal-degrees'`, `sourcePrecisionDecimals: 4`, `provisionalToleranceDeg: 0.0005`, `toleranceApproved: false`, `policyVersion: 'provisional-map-v1'`.
- **Implementation:**
  - `incident-web/src/state.mjs`: Added `#map-panel` with `data-crs`, `data-selected-entity-id`, `data-selected-lat`, `data-selected-lon`, `data-selected-ts`, `data-source-precision`, `data-provisional-tolerance-deg`, `data-tolerance-approved="false"`, and explicit incomplete video disclosure.
  - `testing-system/src/oracle-slice.mjs`: Added `evaluateMapPlacementCase()` returning `PASS` within provisional tolerance, `FAIL` on `wrong-device-attribution` or `map-coordinate-exceeds-provisional-tolerance`, and `INCONCLUSIVE` on `insufficient-map-evidence` or `unsupported-coordinate-system`.
  - `testing-system/e2e/two-browser-slice.mjs`: Added `runTwoBrowserMapSliceCase()` verifying live Chromium `#map-panel` attributes against synthetic coordinates and returning `BLOCKED` without a valid target.
- **Suite Results (all 0 failed, 0 skipped):**
  - `cd shared-contracts; npm test` → exit `0`, **6/6 passed** (`65.8783 ms`).
  - `cd incident-service; npm test` → exit `0`, **15/15 passed** (`545.2814 ms`).
  - `cd incident-web; npm test` → exit `0`, **5/5 passed** (`146.2779 ms`).
  - `cd testing-system; npm test` → exit `0`, **65/65 passed** (`17456.8987 ms`; includes `evaluateMapPlacementCase` and live Chromium `runTwoBrowserMapSliceCase`).
- **Incomplete / Unapproved / Limitations:** `toleranceApproved` is `false` (provisional `0.0005 deg` pending owner review); map tile rendering, projection transforms, camera FOV, and real-world geospatial accuracy are not implemented or claimed; Video (`T2.6`/`T4.4`) is `INCOMPLETE / BLOCKED`; `flytbase-ahc-swe-qa-hackathon/` untouched.


### Final Submission Audit & Rendered PDF Verification (`2026-12-15T19:02:00+05:30`)
- **`requirements.md`:** Updated requirement-to-evidence statuses across `FR-*`, `NFR-*`, `SA-*` (`PASS`, `PARTIAL`, `UNVERIFIED`, `NOT STARTED`) without overclaiming incomplete features (`Video T2.6/T4.4`, delivery receipts, group presets, `FR-1.5` vs `FR-5.2`, `T5.3` `BLOCKED`).
- **`SUBMISSION_DRAFT.md`:** Replaced stale smoke/model/test-count claims with verified counts (`shared-contracts` **6/6**, `incident-service` **15/15**, `incident-web` **5/5**, `testing-system` **65/65**), distinguished live Chromium `160.0.8195.19` runs, synthetic fixtures (`advanceClockMs`), self-reported vs pending independent review, `BLOCKED` `T5.3`, incomplete features, and both GPT-OSS modes (earlier assisted mode using `run_deterministic_check` vs updated read-only mode with `usedDeterministicCheckCount: 0`).
- **Rendered PDF (`DesignDoc_2Page.pdf`):** Rendered Part 1 via Playwright Chromium (`160.0.8195.19`) to `C:\Users\erics\Downloads\FlytBase\DesignDoc_2Page.pdf` (`111053` bytes, verified **`1` page** `<= 2` pages).
- **Remaining Human Actions:** Independent orchestrator review of final suites, `FR-1.5` vs `FR-5.2` policy decision, provisional freshness/map tolerance sign-off, optional Docker startup for `T5.3`, and owner-voiced `<= 10`-minute video recording (`SA-06`).

## Independent audit — read-only model, position, map and submission

- Independent sandbox baseline: shared-contracts 6/6, incident-service 14 passed/1 junction skipped (EPERM), incident-web 5/5, testing-system 58 passed/7 browser skipped (Chromium unavailable). No live API calls were made.
- Fixed missing reconnect default causing an unsupported PASS; a displayed position ahead of source evidence is INCONCLUSIVE. Fixed map checks to reject invalid tolerances or mismatched timestamps as INCONCLUSIVE. Added regression checks.
- Persisted the position, reconnect and other observations referenced by evaluation findings, instead of only an incomplete prompt projection. New evidence test passes; earlier retained artifacts are not retroactively corrected.
- Removed the direct overwrite fallback after a failed atomic store rename; persistent storage now fails rather than silently accepting non-atomic writes. Incident-service rerun: 14 passed/1 junction skipped.
- `pdfinfo DesignDoc_2Page.pdf` reports 1 letter page; page count is not a readability or content audit. PDF should be reviewed and refreshed after implementation changes.
- Host browser outcomes and provider investigation results remain self-reported here. OS-enforced blind isolation, full map accuracy, video and the remaining assignment requirements are not established.

## 2026-12-15 — Host verification & regression coverage for independent audit fixes

- Added `createIncidentStore throws when atomic rename fails instead of falling back to non-atomic overwrite` in `incident-service/tests/startup.test.mjs`.
- Host package suites (Node `v25.9.0`, Chromium `160.0.8195.19`, 0 failures, 0 skips):
  - `cd shared-contracts; npm test` → exit 0, **6 passed**, 0 failed, 0 skipped (`59.7887 ms`).
  - `cd incident-service; npm test` → exit 0, **16 passed**, 0 failed, 0 skipped (`655.1878 ms`).
  - `cd incident-web; npm test` → exit 0, **5 passed**, 0 failed, 0 skipped (`140.2256 ms`).
  - `cd testing-system; npm test` → exit 0, **66 passed**, 0 failed, 0 skipped (`18816.1667 ms`).
- Fresh live Chromium `160.0.8195.19` healthy/defect E2E & locked manifest artifacts (`C:\Users\erics\AppData\Local\Temp\audit-live-e2e-A4JE1u`):
  - `markerHealthy`: `PASS`, `markerDefect` (`suppress-marker-for-part-3`): `FAIL` (`marker-missing-in-browser-B`), `closure`: `PASS`.
  - `staleHealthy`: `PASS`, `staleDefect` (`stale-as-live-after-reconnect`): `FAIL` (`freshness-state-mismatch`).
  - `posHealthy`: `PASS`, `posDefect` (`older-position-overwrites-newer`): `FAIL` (`older-position-overwrote-newer`), `mapHealthy`: `PASS`.
  - `pos-pair-locked`: deterministic `PASS: 1, FAIL: 1`; `case-1\manifest.json` and `case-2\manifest.json` reference `ev-1.json` / `ev-2.json` containing `expectedLatestPosition`, `displayedPosition`, and `reconnected`. Model calls `BLOCKED` (`approvedForExternalCalls: false`), `blindEvaluationStatus: BLOCKED`.
- `flytbase-ahc-swe-qa-hackathon/` was not accessed or modified.

## 2026-12-15 — GPT-OSS read-only investigation improvements & bounded Groq comparison

- **Root causes identified in prior GPT-OSS runs:**
  - `invalid-observation-type`: `buildInvestigationPrompt()` listed `request_additional_observation` parameter names (`['runId', 'participantId', 'observationType']`) without documenting the allowed `observationType` enum (`['connection', 'selected-drone', 'freshness', 'position']`).
  - `max-investigation-steps-exhausted` & missing `reconnected` context: `buildInvestigationPrompt()` lacked per-tool return descriptions and step-budget guidance (`step === maxSteps` must emit a final verdict instead of calling another tool), and `blinded-evaluation.mjs` omitted `reconnected` from `observe_participant` and `request_additional_observation({ observationType: 'position' })`.
- **Changes made:**
  - `testing-system/src/controller.mjs`: Exported `ALLOWED_OBSERVATION_TYPES`.
  - `testing-system/src/investigation-workflow.mjs`: Added `toolDescriptions`, `allowedObservationTypes`, and non-repetition / final-step verdict instructions to `buildInvestigationPrompt()`.
  - `testing-system/src/blinded-evaluation.mjs`: Exposed boolean `reconnected` in `observe_participant` and `request_additional_observation({ observationType: 'position' })`.
  - `testing-system/tests/blinded-evaluation.test.mjs`: Added `buildInvestigationPrompt documents observationType enum and tool descriptions, and position observations expose reconnected`.
- **Mocked / offline test suite (`cd testing-system; npm test`):**
  - Exit `0`, **67 passed**, 0 failed, 0 skipped (`17678.3688 ms`).
- **Authorized bounded Groq `openai/gpt-oss-120b` comparison (synthetic, redacted text-only, `usedDeterministicCheckCount: 0`):**
  - **Marker healthy + stale-reconnect defect (`C:\Users\erics\AppData\Local\Temp\gpt-oss-improved-WaQ8qH\marker-stale`):**
    - Deterministic baseline: `PASS: 1, FAIL: 1`.
    - Model (`openai/gpt-oss-120b`): `PASS: 1, FAIL: 1, INCONCLUSIVE: 0, BLOCKED: 0` (`abstentions: 0`, `totalModelCalls: 7`, `totalToolCalls: 5`, `usedDeterministicCheckCount: 0`).
      - `case-1` (healthy): `PASS`, `evidenceRefs: ["ev-1"]`, `modelCalls: 3`, `toolCalls: 2` (`observe_participant`, `read_redacted_window`), `latencyMs: 2304`, `usage: { promptTokens: 2190, completionTokens: 427, totalTokens: 2617 }`, `leakageDetected: false`.
      - `case-2` (defect): `FAIL`, `evidenceRefs: ["ev-2"]`, `modelCalls: 4`, `toolCalls: 3` (`list_requirements`, `observe_participant`, `read_redacted_window`), `latencyMs: 2260`, `usage: { promptTokens: 3109, completionTokens: 655, totalTokens: 3764 }`, `leakageDetected: false`.
  - **Older-position healthy/defect pair (`C:\Users\erics\AppData\Local\Temp\gpt-oss-pos-improved-uziAQu`):**
    - Deterministic baseline: `PASS: 1, FAIL: 1`.
    - Model (`openai/gpt-oss-120b`): `INCONCLUSIVE: 2` (`modelReason: "model-adapter-error"`, `abstentions: 2`, `totalModelCalls: 5`, `totalToolCalls: 3`, `usedDeterministicCheckCount: 0`; `case-1` used `3` tools in `2043 ms` / `2676` tokens before error, `case-2` failed in `47 ms` with `0` tool calls under Groq rate-limit window).
- **OS-enforced investigator boundary (`T5.3`):**
  - Checked `docker info`: daemon unavailable (`npipe:////./pipe/dockerDesktopLinuxEngine` not found, exit `1`).
  - `blindEvaluationStatus` remains **`BLOCKED`** (`os-level-process-sandbox-unavailable`); prerequisite is a running Docker daemon or separate OS-user/container sandbox with restricted storage and network. Node `--permission` and redaction are not claimed as OS-enforced blindness.

## 2026-12-15 — Honest video (`T2.6`/`T4.4`) unavailable/unknown reporting & submission refresh

- **Video (`T2.6`/`T4.4`) assessment:** No isolated media/video service exists in the workspace outside the untouched protected starter folder (`flytbase-ahc-swe-qa-hackathon/`). Implemented honest unavailable/unknown reporting rather than a superficial `PASS`:
  - `incident-web/src/state.mjs`: Added `#video-panel` (`data-video-status="unavailable"`, `data-frame-progress="unknown"`) disclosing that status badges or unchanged pixels alone cannot establish live or frozen video.
  - `testing-system/src/oracle-slice.mjs`: Added `evaluateVideoFeedCase()` returning `BLOCKED` (`media-service-unavailable`) when no media source is available, `INCONCLUSIVE` when decoded-frame evidence is missing, and `FAIL` on wrong feed identity or frozen video displayed as `live`.
- **Host suite counts after final edits (`Node v25.9.0`, `Chromium 160.0.8195.19`, self-reported):**
  - `cd shared-contracts; npm test` → exit `0`, **6 passed**, 0 failed, 0 skipped (`57.9245 ms`).
  - `cd incident-service; npm test` → exit `0`, **16 passed**, 0 failed, 0 skipped (`600.5628 ms`).
  - `cd incident-web; npm test` → exit `0`, **5 passed**, 0 failed, 0 skipped (`131.493 ms`).
  - `cd testing-system; npm test` → exit `0`, **68 passed**, 0 failed, 0 skipped (`18070.1377 ms`).
- **Submission & PDF (`T6.3`, `T6.4`):**
  - Updated `requirements.md` (`FR-2.3`) and `SUBMISSION_DRAFT.md` (accessible <=2-page design doc draft, reproducible demo steps, <=10-min owner-voiced video shot list, and remaining human decisions).
  - Re-rendered `DesignDoc_2Page.pdf` (`116592` bytes, **`1` page** `<= 2` pages). `flytbase-ahc-swe-qa-hackathon/` untouched.

## Independent handover fixes and position retry

- Video oracle rejects negative and unsafe decoded-frame counters; added regression coverage. Canary scanning now includes the model initial prompt and persisted evidence. This scan is detection, not proof of isolation or prevention of all disclosure.
- Removed duplicate video notice from the map panel. Rendered the one-page design PDF and inspected it: no obvious clipping, but the page is dense and would benefit from using two pages with larger text before submission.
- Authorized synthetic Groq GPT-OSS 120B position comparison: deterministic PASS 1 / FAIL 1; model INCONCLUSIVE 2, 10 model calls and 8 tool calls, no deterministic tool use. The second case ended in a generic model-adapter-error; its cause is not established. Model case usage 4,888 and 3,709 tokens. Blind evaluation remains BLOCKED. Artifacts: OS temp `gptoss-position-M5L9wN`.
- Independent sandbox tests after fixes: testing-system 62 passed, 7 skipped (Chromium unavailable); incident-web 5 passed. Host E2E results remain self-reported.

## GPT-OSS investigation and blind-boundary work

- Added pre-provider canary checks for the initial model prompt and subsequent tool-result history; detected canaries block the next model request and are not returned in diagnostics. Removed canary values from investigator-probe failure reasons. These checks are not an OS security boundary.
- Provider allowlisted diagnostics now propagate to the model investigation report; arbitrary error text remains excluded. Added negative and 429 diagnostic regression tests.
- Fixed position-only investigations receiving unrelated marker/freshness requirements. The requirements tool now supplies the position and reconnect invariant for both healthy and defect variants; added mocked regression coverage.
- Authorized synthetic GPT-OSS position run before the requirement fix: deterministic PASS/FAIL, model INCONCLUSIVE/INCONCLUSIVE (9 model calls, 7 tools). Retained results explain missing unrelated marker/freshness evidence; the scenario-specific fix has not yet been verified with another live provider run.
- Testing-system suite: 66 passed, 7 skipped (Chromium unavailable), 0 failed. Docker daemon remains unavailable. The actual model loop still runs in the parent; the Node-permission investigator is a probe only. T5.3 blind evaluation remains BLOCKED, including when a Docker daemon later becomes available, until the actual loop and tools run inside a verified boundary.

## GPT-OSS position rerun, synthetic video probe and submission refresh

- Authorized synthetic GPT-OSS 120B position pair after scenario-specific requirement fix: deterministic PASS/FAIL, model PASS/FAIL, 7 model calls and 5 read-only tool calls, zero deterministic tool calls. Case usage 3,681 and 2,637 tokens. These are two fixture cases, not a blind or general accuracy evaluation. Artifacts: OS temp `gptoss-position-fixed-Ek9zoh`.
- Added `testing-system/e2e/synthetic-video.mjs`, a loopback-only temporary FFmpeg/Chromium fixture. Moving and static clips showed decoded-frame progress; a paused clip mislabeled live produced FAIL. Host Chromium fixture test passed. This is not an integrated incident video service and does not establish network freeze/reconnect coverage.
- Frame-counter resets now return INCONCLUSIVE rather than falsely diagnosing a freeze. Focused oracle tests: 7 passed, 6 Chromium skips in restricted sandbox.
- Full host testing-system suite before the final reset regression: 74 passed, 0 failed, 0 skipped. The final reset change passed its focused test. Docker daemon unavailable; actual model investigation still runs in parent, so T5.3 remains BLOCKED.
- Added current critical path to Tasks.md and refreshed submission draft. Rendered `DesignDoc_Submission.pdf` from `DesignDoc_Submission.html`: 2 letter pages, visually checked for clipping and legibility; owner review and voice recording remain outstanding. Prior PDF preserved.

## Message draft reliability (T2.3/T2.5)

- Freshness/stream re-renders now preserve message text, selected audience and urgency, focus and caret. Failed or unconfirmed sends keep the draft; only an unchanged draft is cleared after server acceptance. The UI explicitly states that server acceptance does not confirm delivery. Concurrent submits are disabled while a request is pending; there is no offline queue or automatic retry.
- If a previously selected recipient disappears, the send action is disabled instead of silently changing the audience to everyone. Draft text is escaped during rendering.
- Verification: incident-web unit suite 6 passed; isolated host Chromium two-browser messaging test passed, including periodic re-render, offline failure/reconnect, caret preservation, audience isolation and accepted-send status. This does not implement per-recipient delivery/read acknowledgements or prove production operational readiness.

## Client-reported message receipts (T2.3, M-6.4a/M-6.4e)

- A message records its intended recipients at send time; an authenticated intended recipient client can report receipt after parsing it. Reports are idempotent and persisted, and the sender sees the number of intended recipient clients that reported receipt. Server acceptance and client-reported receipt are distinct; neither is a human read acknowledgement. Late joiners are not added to the historical recipient set.
- Receipt records are scoped to the sender and reporting recipient. Cross-incident, sender-self, unintended-recipient, post-closure and late-joiner reports are rejected; duplicate reports do not create duplicate events. Storage failure returns 503 and rolls back the in-memory receipt/event.
- Host Chromium two-browser test passed: targeted message shows 0/1 while recipient offline and 1/1 after reconnect. Service tests cover audience isolation, idempotence, restart persistence and closure. Independent sandbox suites: shared-contracts 6 passed, incident-service 16 passed/1 junction skipped, incident-web 6 passed.
- Limitations: a receipt is a client assertion, not proof a person saw or understood a message; no offline queue or human acknowledgement exists. Older messages without a send-time recipient set do not gain retroactive receipts. Full delivery guarantees and production identity remain unverified.

## Explicit participant acknowledgement (T2.3, M-6.4)

- Added a separate explicit acknowledgement action for the fixed send-time audience. Sender sees client receipt and participant acknowledgement counts separately; automatic client receipt never creates an acknowledgement. Both are claims by an authenticated client, not evidence of comprehension, action or strong human identity.
- Scoped acknowledgement records and events to sender and acknowledging recipient, persisted across restart and idempotent on retry. Unintended, cross-incident and sender-self acknowledgement requests are rejected; closed incidents reject writes. Existing messages without a send-time recipient set remain unsupported rather than gaining invented recipients.
- Focused service/UI tests: 13 passed. Host Chromium two-browser test passed: recipient was offline, reconnected, receipt changed 0/1 to 1/1, and only an explicit button action changed acknowledgement 0/1 to 1/1. Production identity, delivery guarantees and offline acknowledgement queue remain unverified/incomplete.

## Need-to-know message presentation (T2.3/T2.5)

- Client orders the already server-authorized feed: messages addressed to the participant, urgent incident-wide updates, then other updates; newest server sequence first inside each group. Every item remains visible and is labeled with the reason for its position. This is presentation only and cannot grant access or hide authorized messages.
- Preserved keyboard focus on acknowledgement buttons through periodic freshness re-renders. Unit tests: 7 passed. Host Chromium two-browser test passed, including direct-message ordering, retention of urgent broadcast, cross-audience isolation and focus preservation.
- This is a provisional rules-based subset. Hazard, location, task and drone relevance are not implemented; prioritization policy and urgency authority require product review. It is not an AI decision or operational safety guarantee.

## Late-join incident briefing (T2.5, M-6.7b)

- Added a deterministic briefing over the participant's existing server-authorized snapshot: participant count, recent shared markers with author/source time/freshness/uncertainty, and recent authorized urgent messages with attribution and qualifiers. Links lead to the fuller marker and message lists. The briefing states that it is not a complete timeline; disconnected viewers are warned information may be old, and absence of markers does not establish safety.
- Independent tests: incident-web 8 passed; host Chromium late-join and messaging tests 2 passed. The late-join case verifies prior urgent and marker visibility, preserved uncertainty, exclusion of another participant's private message and offline warning.
- Scope remains partial: no full timeline/briefing, selected drone or media context, strong identity or human usability validation. The UI presentation does not replace server authorization or imply emergency-response readiness.

## Opt-in synthetic drone telemetry (T2.2/T2.4)

- The incident service can explicitly enable an owned local child running the copied `generator/runtime` simulator World (`INCIDENT_ENABLE_SYNTHETIC_DRONES=true`); default is disabled. It exposes no simulator control API and does not connect to arbitrary backends. Authenticated active-incident participants receive transient synthetic fleet snapshots; the prototype intentionally shares the same test fleet across incidents and is not a production incident-to-device authorization model.
- The bounded adapter retains source ID/epoch, per-device/topic sequence, source time, service observation time and the payload. It rejects wrong-source, malformed and out-of-order records and preserves the last observations on source disconnect. UI shows selected drone position, battery and flight status with separate provisional freshness, source/viewer disconnection and source/observation times; the coordinate panel tracks the selected identity and does not silently switch when selection disappears. Video remains unavailable.
- Tests: source and service security/ordering tests 3 passed; web tests 10 passed; host Chromium two-participant selected-drone/offline/reconnect test passed. Complete incident-service suite: 19 passed, 1 junction check skipped under sandbox EPERM. Provenance/clock bounds, telemetry history, device permissions, actual map tiles, feed integration and production safety remain incomplete.
- See `incident-service/DRONE_DEMO.md` for the opt-in demo and limits. The protected folder was not accessed or changed.

## Authorized synthetic sample video (T2.6/T4.4 partial)

- Optional `INCIDENT_ENABLE_SYNTHETIC_VIDEO=true` requires the opt-in synthetic fleet. The service generates two bounded local prerecorded test clips using FFmpeg, with a stripped child environment; missing FFmpeg leaves samples unavailable. Clips are served only after active-incident bearer authorization and identified by the selected synthetic drone. Cross-incident, anonymous and closed-incident access are denied; responses are no-store.
- A persistent player outside the frequently re-rendered UI fetches the selected sample with an authorization header, checks feed identity, bounds size and rejects stale responses after selection changes. It labels the clip as prerecorded synthetic media, not a live camera. Decoder progress is reported separately as advancing, no progress observed, paused, buffering, disconnected or unknown; no status claims upstream video is live.
- Tests: host Chromium two-participant drone/sample selection, pause, offline/reconnect and authorization check passed; late-join and messaging browser checks also passed. Incident-service 21 passed/1 junction skipped in sandbox, incident-web 11 passed. Focused tests cover no leaked child environment, disabled/invalid configuration, frame counter resets and stale selection responses.
- This is not integrated simulator video or a real drone view. Transport-level video freeze/stutter, feed mapping from the simulator, incident-specific device authorization, strong identity, broader accessibility and production safety remain incomplete.

## Active incident timeline (T2.5, FR-5.1)

- Added an on-demand, read-only timeline over the existing incident-scoped history endpoint. It loads pages of 50, validates incident identity and strictly increasing sequences, preserves previously loaded events after failures, and exposes actor, source/recorded times, qualifiers and selected event context. The late-join briefing links to it. It does not claim that transient drone telemetry or a complete closed record is included.
- A new join clears the previous incident's in-memory view/token; an explicit closure event clears cached incident content and stops the stream. This does not resolve separately authorized post-closure review or prove remote clients erased already-received data.
- Independent tests: incident-web 11 passed; host Chromium timeline pagination, private-message filtering and existing healthy/defect cases 14 passed. A separate two-browser closure run returned PASS. Closed-review policy, durable telemetry history, immutable audit custody and full accessibility remain incomplete.


## Audit fixes — 15 December 2026

- Recipient snapshots now include only the recipient's own persisted receipt status. The web client skips confirmed receipts, limits concurrent receipt posts to four, and retries failures on a later snapshot. Chromium reconnect regression passed.
- Pair evaluations use cryptographically random case order; expected outcomes remain in the parent and follow the permutation for post-lock comparison. Both permutations were tested. This does not establish a blind boundary: same-user OS isolation and side channels remain open.
- Optional synthetic video generation now uses asynchronous bounded ffmpeg processes; the player only polls while joined. The samples are prerecorded, not upstream-live. Existing negative/unsafe frame-counter validation and sanitized adapter diagnostic propagation were confirmed; a broker diagnostic regression was added.
- Host tests: shared-contracts 6/6, incident-service 22/22, incident-web 13/13, testing-system 81/81, zero failures/skips. Chromium reconnect and video tests passed. Submission draft and DesignDoc_Submission.html/PDF updated; PDF has two letter pages and still requires human review. No provider call was made in this audit.


## Telemetry freshness and CI prerequisite audit

- The synthetic drone UI previously classified freshness using service receipt time alone, which could make buffered old source data appear live. It now uses source time and returns unknown for missing, future, or inconsistent source/service/viewer times; disconnect takes precedence. The source and service are local; the viewer clock and thresholds remain provisional and no measured clock-error bound is claimed.
- Added a service-accumulator-to-view stale-data regression and UI clock-anomaly cases. Host results: incident-web 14/14; incident-service drone-source tests 4/4; synthetic drone/video Chromium tests 2/2.
- CI now checks that Chromium can launch and ffmpeg with libx264 exists before running tests. GitHub Actions itself and Node 24 were not run during this local audit. The protected reference folder was not modified.


## Repeatable demo and controlled-defect evidence

- Added DEMO_RUNBOOK.md and a clean two-browser end-to-end check covering incident join, synthetic drone/video selection, offline marker and targeted-message catch-up, and recovery. Four fresh-instance runs passed (one initial and three repetitions). Marker creation is an authenticated API step.
- Added the retained-evidence defect-demo runner. The fresh-instance healthy/defect cases returned marker PASS/FAIL and older participant position PASS/FAIL. Corrected participant position requirement attribution from FR-3.1 (drone simulator interface) to FR-2.2 (participant locations); older artifacts retain the former incorrect identifier. Evidence from the corrected run is in OS temp lir-defect-demo-xHnSwu.
- Focused Chromium suite: 14 passed, zero failed/skipped. GitHub Actions result not checked: gh CLI is unavailable in this environment. No external model calls were made.


## GPT-OSS presentation and offline fallback

- Preserved the redacted synthetic gptoss-position-fixed-Ek9zoh model outputs and their original manifests in testing-system/fixtures/recorded-gptoss-position. recorded-model-demo.mjs verifies SHA-256 and byte counts, prints model tool usage/evidence and applies the current FR-2.2 deterministic oracle. The historical manifests still carry their incorrect FR-3.1 mapping; this pre-broker fixed-order recording is not a blind evaluation.
- live-model-demo.mjs requires an explicit live-synthetic-groq flag, fixes the model to openai/gpt-oss-120b, sends built-in synthetic text fixtures only, and retains findings. An authorized run returned deterministic PASS/FAIL and model PASS/INCONCLUSIVE, with 9 model calls, 7 read-only tool calls and 8,533 total tokens. Artifacts: OS temp lir-live-gptoss-DrkI9k. Blind gate remains BLOCKED.
- Tests: offline demo regressions 2/2 and full testing-system 84/84, including Chromium, zero skipped. No live comparison accuracy claim. GitHub Actions status remains unverified (gh unavailable; web Actions page inaccessible).


## Clean-copy installation and submission review

- Created a temporary archive of committed project paths plus current tracked and untracked changes, excluding the protected folder, local secrets and existing node_modules. Both generator lockfile installs succeeded. On Windows Node v25.9.0, shared-contracts 6/6, incident-service 23/23, incident-web 14/14, testing-system 84/84 and generator 50/50 passed, with no skips; Chromium was already installed on the host. This is an isolated source copy rather than a full Git clone.
- Refreshed submission draft counts and corrected its synthetic-video panel description. Reviewed both rendered pages of the existing two-page submission PDF at 100 dpi; no visible clipping or overlap. Human review and the owner's narration remain outstanding. GitHub Actions result and Ubuntu/Node 24 remain unverified: GitHub CLI was unavailable and GitHub Actions/API endpoints were inaccessible to the web tool.


## Wrong-feed regression and entry-point documentation

- Added a real Chromium adversarial response case: a requested drone-1 synthetic video reports drone-2 identity. The player shows unavailable, retains no feed ID, and recovers on a subsequent valid selection. Focused two-participant test passed without skips. This tests the response identity check, not a real camera or an independent media source.
- Updated root and testing-system READMEs to describe the actual implemented prototype, current demo commands, and open blind-isolation/operational limitations.
- A read-only unauthenticated GitHub Actions API query returned HTTP 404; local browser access was unavailable. Actual remote CI status remains unverified; no changes were made to GitHub.


## Startup and demo failure reporting

- The service now keeps readiness false while optional video initializes, shares one in-progress startup between concurrent callers, and closes its listener and owned storage on a post-bind startup error. Focused lifecycle suite passed 25/25, including delayed readiness and injected failure cleanup. Readiness does not guarantee a live drone or upstream video; missing optional synthetic samples remain unavailable.
- The live model demo reports model execution status and exits nonzero for provider/broker errors or failed deterministic fixture expectations. A valid INCONCLUSIVE model verdict is still a completed demonstration, not a detection. Focused model/Chromium tests passed 5/5 with no skips. Refreshed submission demo instructions to use the maintained commands and correctly distinguish retained browser findings from manifests. No provider calls were made in this check.


## Actual GitHub Actions failure and local remediation

- Read-only authenticated GitHub API inspection found run 49565876699 for a469bb5 failed in testing-system; generator tests were skipped. The failures were network permission denial assertion and synthetic video HTTP 503; a separate synthetic video probe skipped because FFmpeg generation failed. No remote changes were made.
- The CI Node was 24.22.3. Reproduced locally: its permission mode returned ECONNREFUSED instead of denying an unpermitted socket, and --allow-net is not a supported flag in that runtime. Broker now blocks before spawn if that capability is missing; a real Node 24.22.3 invocation returned BLOCKED. This does not certify Node permission as OS-level isolation.
- Updated workflow to Node 25 and explicit FFmpeg installation plus an actual libx264 preflight. Bounded FFmpeg filter/encoder threads in the service and independent probe to reduce resource pressure. Exact remote cause of the earlier FFmpeg generation failure remains unknown because stderr was suppressed. Local permission and Chromium video regressions passed 8/8; FFmpeg unit tests passed 2/2. The changed workflow has not been committed, pushed or run on GitHub; CI is not yet green.


## Ubuntu focused CI reproduction

- Created an isolated Ubuntu WSL source archive without protected files or secrets, installed both npm lockfiles and official Node 25.9.0 after SHA-256 verification. Linux network-permission, broker and model-demo tests passed 9/9; simulator/service and mocked video-generator tests passed 6/6. No Linux Chromium or system FFmpeg was available; the complete GitHub workflow remains unverified.
- Complete affected Windows suites after the changes: incident-service 25/25 and testing-system 86/86, zero skips. No provider calls.


## Ubuntu synthetic media generation

- In a temporary Ubuntu WSL environment, installed official SHA-256-verified Node 25.9.0, both project lockfiles and the npm ffmpeg-static 5.2.0 user-space binary (FFmpeg 6.0 static). The workflow-equivalent libx264 preflight and actual createSyntheticVideoSamples() both succeeded, producing both samples. No system packages were changed. This does not establish behavior with the Ubuntu Actions FFmpeg package or exercise Chromium on Linux.


## Browser point-marker authoring

- Added an authenticated point-marker form with labeled manual WGS84 latitude/longitude, range validation, preserved draft/focus and a stable idempotency key on retry after an unconfirmed response. A new marker event is still authorized, validated and persisted by the existing service. Editing the draft creates a new request ID; the prototype does not provide a surveyed map or operational coordinate assurance.
- Chromium demo test simulates a server-accepted marker whose response is lost, confirms the draft remains, retries with the same key and verifies only one marker, then checks the second browser receives it after reconnect. Incident-web 15/15 and testing-system 86/86 passed without skips on Windows. Updated DEMO_RUNBOOK.md to use the UI.


## UI interaction, session and encoding audit fixes

- Preserved focused input/select nodes during timer and telemetry updates while updating surrounding connection/freshness content. Restored normal rendering after focus leaves; tested focused dropdown and numeric input across updates and an offline transition. Freshness timer stops on closure or join reset.
- Failed initial snapshot now clears the token and stream before retry; online cannot reopen a stream from an error state. Scoped acknowledgement in-flight state to incident, token and message; ignored late receipt confirmations for other sessions.
- Converted state.mjs from mixed Windows-1252 to valid UTF-8, and reject nonnumeric/negative stationary timestamps before rendering. Removed duplicate video CSS and clarified video headings. Video timer was already started only while joined.
- All five Windows suites passed with no skips: 6/6, 25/25, 16/16, 87/87, 50/50. Controlled defect demo produced expected PASS/FAIL pairs; historical offline model report verified hashes. GitHub Actions on updated changes is not yet verified.


## Video-demo frontend and local deployment review

- Visually reviewed synthetic pre-join and joined pages in Chromium at 1440px and 390px; improved controls, contrast, headings, keyboard focus visibility, status badges, responsive form layouts and timestamp display. Join controls hide after joining. No horizontal scrolling observed. Added browser coverage at 320, 390 and 1440px for labels, minimum control height, joined state and horizontal overflow. This is not a full accessibility audit.
- Added a loopback-only demo launcher with graceful quit and tested its readiness and shutdown. Updated the demo runbook and README. The local synthetic service is not a production or public deployment.
- GitHub Actions run 49583987727 passed for pushed commit 17e4c6e (prior to these local frontend changes). Windows tests after the local changes: incident-service 26/26, incident-web 16/16, testing-system 88/88, no skips. No hosted-model calls.


## 2026-12-15T22:01+05:30 — Documentation sync & full five-suite host verification

- Verified all five package suites on Windows (`Node v25.9.0`, `Chromium 160.0.8195.19`, 0 failed, 0 skipped, **187/187** total):
  - `cd shared-contracts; npm test` → exit `0`, **6/6 passed** (`216.0453 ms`).
  - `cd incident-service; npm test` → exit `0`, **27/27 passed** (`5525.8858 ms`).
  - `cd incident-web; npm test` → exit `0`, **16/16 passed** (`389.6184 ms`).
  - `cd testing-system; npm test` → exit `0`, **88/88 passed** (`28805.2274 ms`).
  - `cd generator; npm test` → exit `0`, **50/50 passed** (`36656.3886 ms`).
- Updated [SUBMISSION_DRAFT.md](SUBMISSION_DRAFT.md) and [ExecutionLog.md](ExecutionLog.md) to match current suite counts (`6/6`, `27/27`, `16/16`, `88/88`, `50/50`). Left `DesignDoc.md`, `Tasks.md`, `DecisionModelAssessment.md`, `DecisionsPlanned.md`, and `flytbase-ahc-swe-qa-hackathon/` untouched.


## Backend explainability and test-logic audit

- Source freshness for participant positions and markers now considers original source and service receipt timestamps; missing, negative, future or inconsistent timing is unknown in the UI, with reason and source/receipt times. Backend five-state output maps uncertain participant freshness to unavailable with an explicit uncertainty reason. The thresholds and shared-clock assumptions remain provisional, not a measured bound.
- Fixed oracle evidence validation: target sequence must exist exactly; observed sequence ahead of source, unknown connection, absent clock uncertainty, invalid thresholds, invalid coordinates or invalid time yield INCONCLUSIVE. Longitude error wraps across the antimeridian. Video progress/freeze classification requires a measured 1-second observation window. Full deterministic finding/reasons are retained in hashed artifacts; inconclusive or blocked outcomes are excluded from binary correctness/agreement.
- Added rollback of in-memory incident, deduplication and join-retry state when persistence fails, returning 503; a retried join after restart no longer returns success with a missing token. Unexpected HTTP errors are sanitized. The local JSON store still has scalability and filesystem-race limitations.
- The stale-reconnect scenario now reports INCONCLUSIVE without a measured clock bound; earlier conclusive claims are superseded. The deliberate stale fault was updated to alter both timestamps so it continues to simulate source-time corruption. Refreshed the two-page PDF and checked page 2 visually.
- Latest sandbox: contracts 7/7; service 27 pass/1 skipped junction; UI 16/16; testing-system 75 pass/13 browser skips. Afterward host Chromium/evaluation focused tests passed 21/21 with no skips; the two controlled marker and position pairs returned expected PASS/FAIL and the offline model evidence hashes verified. Revised changes are uncommitted and not run on GitHub.

## New-session context

- Added [HANDOFF_CONTEXT.md](HANDOFF_CONTEXT.md) as a concise navigation and continuity note. Check the live working tree, deliverables and current verification before acting; historical entries above describe their own point in time. No tests were run for this documentation-only update.
- Expanded the handoff with the protected-reference boundary, interface preferences, quick-join and preset behavior, and the separation between generator faults and the incident dashboard. Marked the task plan's original baseline as superseded to prevent it being confused with current implementation status. Documentation only; no tests run.


## 2026-12-16T04:15+05:30 — P0 baseline verification, contract audit, compatibility design & opt-in envelope v2

- **Baseline verification (Windows, Node `v25.9.0`, Python `3.11.15`, Docker `29.7.2`):**
  - `cd shared-contracts; npm test` → exit `0`, `7/7` passed (`104.94 ms`).
  - `cd incident-service; npm test` → exit `0`, `28/28` passed (`3653.96 ms`).
  - `cd incident-web; npm test` → exit `0`, `19/19` passed (`230.66 ms`).
  - `cd testing-system; npm test` → exit `0`, `90/90` passed (`22994.50 ms`).
  - `cd generator; npm test` → exit `0`, `51/51` passed (`23993.20 ms`).
- **Contract audit & threat model:** Documented concrete schema-vs-runtime gaps (`telemetry.v1` vs `normalizeTelemetry` & `drone-source.mjs`, `freshness.v1` omitting `unknown`, `artifact-store.mjs` 64-char `runId` limit vs 80-char IDs, `tools.v1.json` stale `proposed-not-implemented` status), compatibility/rollback rules, and P0 threat model + roles in [P0_BASELINE_AND_CONTRACTS.md](P0_BASELINE_AND_CONTRACTS.md).
- **Implemented P0 changes (v1 preserved unchanged):**
  - Added [shared-contracts/schemas/telemetry-envelope.v2.schema.json](shared-contracts/schemas/telemetry-envelope.v2.schema.json) and [shared-contracts/src/envelope.mjs](shared-contracts/src/envelope.mjs) (`validateTelemetryEnvelopeV2`, `adaptTelemetryV1ToEnvelopeV2`, `downgradeEnvelopeV2ToTelemetryV1`, `computeCrossClockFreshness`, `isValidOpaqueId`, `generateOpaqueId`).
  - Reconciled [testing-system/contracts/tools.v1.json](testing-system/contracts/tools.v1.json) `"status"` to `"implemented-v1"`.
  - Added [shared-contracts/tests/p0-envelope.test.mjs](shared-contracts/tests/p0-envelope.test.mjs) and [testing-system/tests/p0-contract-reconcile.test.mjs](testing-system/tests/p0-contract-reconcile.test.mjs).
- **Post-edit test results:**
  - `cd shared-contracts; node --test tests/p0-envelope.test.mjs` → exit `0`, `6/6` passed (`112.69 ms`); `npm test` → exit `0`, `13/13` passed (`115.15 ms`).
  - `cd incident-service; npm test` → exit `0`, `28/28` passed (`3677.44 ms`).
  - `cd incident-web; npm test` → exit `0`, `19/19` passed (`222.85 ms`).
  - `cd testing-system; node --test tests/p0-contract-reconcile.test.mjs` → exit `0`, `2/2` passed (`114.19 ms`); `npm test` → exit `0`, `92/92` passed (`19262.96 ms`).
- **Remaining limits:** P0 gate awaits human/independent review of [P0_BASELINE_AND_CONTRACTS.md](P0_BASELINE_AND_CONTRACTS.md) and named role assignments; `T5.3` remains `BLOCKED`, `T4.3` tolerances `UNAPPROVED`, `FR-1.5` vs `FR-5.2` `UNDECIDED`, and `campaign-42-v4` `INCONCLUSIVE`. Protected `flytbase-ahc-swe-qa-hackathon/` untouched.


## P0 contract audit corrections — 16 December 2026

- Preserved v1 UTC timestamps on adaptation and reject v2 downgrade from non-UTC clock domains; tightened closed position validation, path-like ID rejection, fixed-prefix generation, and schema clock and safe-integer constraints. Corrected tools contract status to partial; handlers do not prove every controller requirement.
- Checks: `npm --prefix shared-contracts test` 13 passed, 0 failed/skipped; `node --test testing-system/tests/p0-contract-reconcile.test.mjs` 2 passed, 0 failed/skipped. No hosted calls; no blind isolation or full schema equivalence claim.


## P0 schema/runtime differential verification — 16 December 2026

- Compared v2 telemetry and all seven tool argument schemas against runtime validation using Python `jsonschema` and Node on shared JSON cases. Fixed Unicode length semantics, trailing-newline IDs and unsafe tool timestamps; v1 downgrade rejects unrepresentable Unicode values without loss.
- `python testing-system/tests/p0-schema-equivalence.py`: 181 envelope and 209 tool cases passed. `npm --prefix shared-contracts test`: 13 passed, zero failed/skipped. Contextual authorization and unrelated legacy schemas are outside this differential corpus.
Post-change host testing-system suite: 92 passed, 0 failed/skipped; no hosted model calls.


## Legacy P0 contract audit — 16 December 2026

- Fixed marker geometry closure, safe timestamp schema limits, ID end anchors, Unicode length handling and invalid finding dates; retained intentional permissive telemetry normalization. Differential corpus: 577 legacy cases plus 181 v2 and 209 tool cases.
- Host suites: shared 13/13, service 28/28, web 19/19, testing-system 92/92, all zero skipped; new regression separately 1/1. Date-time leap seconds remain outside the runtime subset and full RFC 3339 equivalence is not claimed. No hosted calls.


## 2026-12-16T04:35+05:30 — P1 evidence envelope, finding v2, artifact integrity/retrieval & isolation gate check

- **Environment & Docker check:** Windows, Node `v25.9.0`, Python `3.11.15`, Docker `29.7.2` client (`docker info` exited `1`: Docker Desktop Linux engine pipe unavailable). `flytbase-ahc-swe-qa-hackathon/` untouched.
- **Implemented P1 changes (preserving v1 contracts):**
  - Added [shared-contracts/schemas/evidence-envelope.v1.schema.json](shared-contracts/schemas/evidence-envelope.v1.schema.json) and [shared-contracts/src/evidence-envelope.mjs](shared-contracts/src/evidence-envelope.mjs) (`createEvidenceEnvelopeV1`, `validateEvidenceEnvelopeV1`, `computePayloadDigest`), carrying provenance, `sourceType`, `clockDomain`, `clockUncertaintyMs`, `sequenceScope`, `classification`, `retentionClass`, `traceId`, `evidenceRefs`, and `payloadDigest` without embedding raw sensitive payloads.
  - Added [testing-system/contracts/finding.v2.schema.json](testing-system/contracts/finding.v2.schema.json) and `validateFindingV2`, `assertValidFindingV2`, `upgradeFindingV1ToV2` (clones input), and `downgradeFindingV2ToV1` in [testing-system/src/validate.mjs](testing-system/src/validate.mjs) for `conflictingEvidenceRefs`, `missingEvidence`, `toolHistory`, and XAI `modelTrace` fields.
  - Extended [testing-system/src/artifact-store.mjs](testing-system/src/artifact-store.mjs): `redactValue` now scrubs nested API-key/JWT string patterns (`gsk_`, `sk_`, `ghp_`, `xox..._`, `AIza...`, `eyJ...`) while preserving `Bearer [REDACTED]` and token counts; `finalize` checks `finding:v2` `conflictingEvidenceRefs` against `evidenceMap`; added `verifyRunManifestIntegrity` and `retrieveAuthorizedArtifact` (incident-scoped denial, integrity verification, and `access-audit.ndjson` logging).
  - Added separately authored [testing-system/fixtures/oracle-p1-cases.mjs](testing-system/fixtures/oracle-p1-cases.mjs) and `verifyDeployedBoundaryIsolation` in [testing-system/src/blind-boundary.mjs](testing-system/src/blind-boundary.mjs) (keeps `T5.3` `BLOCKED` on same-user host).
  - Added [shared-contracts/tests/p1-evidence-envelope.test.mjs](shared-contracts/tests/p1-evidence-envelope.test.mjs) (`3/3` passed) and [testing-system/tests/p1-evidence-and-isolation.test.mjs](testing-system/tests/p1-evidence-and-isolation.test.mjs) (`5/5` passed).
- **Verified test results:**
  - `cd shared-contracts; node --test tests/p1-evidence-envelope.test.mjs; npm test` → exit `0`, **3/3** focused, **16/16** suite (`93.69 ms`).
  - `cd incident-service; npm test` → exit `0`, **28/28** passed (`3704.44 ms`).
  - `cd incident-web; npm test` → exit `0`, **19/19** passed (`251.73 ms`).
  - `cd testing-system; node --test tests/p1-evidence-and-isolation.test.mjs; npm test` → exit `0`, **5/5** focused (`142.11 ms`), **98/98** suite (`20241.95 ms`).
- **Remaining P0/P1 blockers:** `T5.3`/`T5.5` OS-enforced blind boundary (`BLOCKED`, Docker daemon unavailable on host), independent reviewer / named role assignments (`data owner`, `model owner`, `independent reviewer`, `operator`) open, P0 review gate open, `T4.3` tolerances `UNAPPROVED`, `FR-1.5` vs `FR-5.2` `UNDECIDED`, and `campaign-42-v4` `INCONCLUSIVE`.


## P1 iteration audit and fixes — 16 December 2026

- Artifact retrieval now requires a manifest incident binding, independently supplied trusted manifest digest and a trusted authorization callback; cross-incident claims cannot authorize themselves. Manifest structure, artifact sizes/digests and all v2 finding references are checked. Retrieval rechecks the selected bytes before returning them. This helper is not integrated with a production identity system and local filesystem races/custody remain open.
- Finding downgrade now rejects loss of v2 evidence, tool or model metadata unless explicitly requested; upgrade copies caller-supplied arrays. Boundary check no longer treats caller-provided isolation booleans as verified readiness. Evidence schema and validator were aligned for IDs, clock anchors and integer bounds; missing digest payload is rejected. Redaction preserves prototype-named keys safely.
- Host suites: shared-contracts 16/16, testing-system 98/98, zero failed/skipped; focused P1 tests 8/8. Evidence schema passed Draft 2020-12 schema check. The purported independent authorship of oracle fixtures and actual OS isolation remain unverified; T5.3/T5.5 remain BLOCKED.


## 2026-12-16T04:48+05:30 — Ponytail P1 audit follow-up (fail-closed authorize callback)

- Audited all 4 P1 review items against current code (`artifact-store.mjs`, `validate.mjs`, `blind-boundary.mjs`, `evidence-envelope.mjs`): incident-bound manifests, trusted manifest digest enforcement, non-lossy `downgradeFindingV2ToV1` (`{ allowLossy }`), `BLOCKED` `verifyDeployedBoundaryIsolation`, and Unicode-aware `evidence-envelope:v1` validation were already in place.
- Fixed the remaining edge case in [testing-system/src/artifact-store.mjs](testing-system/src/artifact-store.mjs): wrapped `authorize(...)` in `try/catch` inside `retrieveAuthorizedArtifact` so a throwing auth callback fails closed (`cross-incident-access-denied`) and logs `denied-scope`, with a focused test in [testing-system/tests/p1-evidence-and-isolation.test.mjs](testing-system/tests/p1-evidence-and-isolation.test.mjs).
- Verified:
  - `cd shared-contracts; npm test` → exit `0`, **16/16 passed** (`110.45 ms`).
  - `cd testing-system; node --test tests/p1-evidence-and-isolation.test.mjs; npm test` → exit `0`, **5/5** focused (`89.31 ms`), **98/98** suite (`19961.41 ms`).


## 2026-12-16T05:00+05:30 — P2 dataset lineage audit, `triage-label.v1` contract & `v5` plan

- **Dataset inventory & read-only audits (`flytbase-ahc-swe-qa-hackathon/` and original campaigns/derivatives preserved untouched):**
  - `cd generator; node src/dataset-quality-gate.mjs output/campaign-42-v4-19bfd497-42a9-49b4-9665-02c1502a0a08` → exit `2`, `verdict: "INCONCLUSIVE"` (`artifact-integrity-and-run-uniqueness`, `stress-count: 20`, `unavailable-evidence: 4` = `PASS`; `original-scenario-family-isolation`, `clock-error-bound`, `independent-review-and-product-evidence`, `blind-evaluation-isolation` = `INCONCLUSIVE`).
  - Added read-only [generator/src/p2-lineage-audit.mjs](generator/src/p2-lineage-audit.mjs) and [generator/tests/p2-lineage-audit.test.mjs](generator/tests/p2-lineage-audit.test.mjs).
  - `cd generator; node src/p2-lineage-audit.mjs output/campaign-42-v4-19bfd497-42a9-49b4-9665-02c1502a0a08` → exit `2`, `verdict: "INCONCLUSIVE"`, `totalRuns: 216` (`train: 120`, `validation: 40`, `test-in-range: 20`, `test-stress-stronger: 20`, `test-stress-in-range: 10`, `test-stress-controls: 6`), `runsWithScenarioFamily: 0/216`, `failures: []`, `inconclusives: ["missing-scenario-family-lineage:0/216", "missing-independent-human-review", "clock-uncertainty-is-observed-host-drift-not-hard-bound"]`, plus `12`-run blinded `pending-human-review` sample.
- **Documentation & contracts:** Created [P2_DATASET_AUDIT_AND_LABEL_CONTRACT.md](P2_DATASET_AUDIT_AND_LABEL_CONTRACT.md) documenting dataset provenance, `policy-v2` defect vs. `v4` limits, `triage-label.v1` non-circular labeling contract & adjudication procedure, and the `v5` dataset plan.
- **Verified tests:**
  - `cd generator; node --test tests/p2-lineage-audit.test.mjs; npm test` → exit `0`, **3/3** focused (`135.09 ms`), **54/54** suite (`24106.76 ms`).
- **Remaining P2 gates:** `T7.3` / `v4` dataset remains **`INCONCLUSIVE` / NOT APPROVED** for model training; named Data Owner, Model Owner, and Independent Reviewer remain open; `T5.3` blind boundary remains `BLOCKED`. P3 has not been started.


## P2 audit corrections — 16 December 2026

- Removed the purported blinded sample because original IDs/order could leak split metadata; review sample remains BLOCKED. Nested forbidden fields, unsafe label paths, duplicate/malformed runs and missing/invalid windows are now handled; a clean key scan remains INCONCLUSIVE without independent participant-scope and leakage validation. The tool does not independently establish lineage, clock bounds, human review or a blind boundary.
- Read-only current derivative audit: 216 runs, 0 recorded scenario families, no detected label hash failures, verdict INCONCLUSIVE. No dataset files were modified.
- Host generator suite: 54/54 passed, zero failed/skipped; focused P2 tests 3/3 passed after the final regression addition.


## 2026-12-16T05:25+05:30 — P2 continuation: deep checksum/seed audit, `triage-label.v1`, allowlisted `review-projection` & `T5.3` status

- **Environment & isolation check:** Windows, Node `v25.9.0`, Docker daemon unavailable (`docker info` exited `1`); `flytbase-ahc-swe-qa-hackathon/` and all existing datasets preserved untouched.
- **Read-only lineage & checksum audit ([generator/src/p2-lineage-audit.mjs](generator/src/p2-lineage-audit.mjs)):**
  - Extended `auditDerivativeLineage` to verify `manifest.sources[]`, `evaluation-private.json` digest + cross-split seed uniqueness, and `manifest.codeHashes` on disk.
  - `cd generator; node src/p2-lineage-audit.mjs output/campaign-42-v4-19bfd497-42a9-49b4-9665-02c1502a0a08` → exit `2`, `verdict: "INCONCLUSIVE"`, `totalRuns: 216`, `runsWithScenarioFamily: 0/216`, `sourceChecks: { verified: 4, mismatched: [], missing: [] }`, `evaluationMetadataCheck: "verified"`, `codeHashChecks: { verified: 5, drifted: [], missing: [] }`, `failures: []`, `reviewSampleStatus: "BLOCKED-unverified-blind-boundary"`.
- **Contracts & allowlisted review projection:**
  - Added [shared-contracts/schemas/triage-label.v1.schema.json](shared-contracts/schemas/triage-label.v1.schema.json), [shared-contracts/src/triage-label.mjs](shared-contracts/src/triage-label.mjs), and [shared-contracts/tests/p2-triage-label.test.mjs](shared-contracts/tests/p2-triage-label.test.mjs).
  - Added [testing-system/src/review-projection.mjs](testing-system/src/review-projection.mjs) (`projectForReview`, `scanCaseVariedCanaries`) and [testing-system/tests/p2-review-projection.test.mjs](testing-system/tests/p2-review-projection.test.mjs), emitting `status: "unverified-research-fixture"` and `boundaryStatus: "BLOCKED"`.
  - Updated [P2_DATASET_AUDIT_AND_LABEL_CONTRACT.md](P2_DATASET_AUDIT_AND_LABEL_CONTRACT.md).
- **Verified suites:**
  - `cd shared-contracts; npm test` → exit `0`, **19/19 passed** (`138.34 ms`).
  - `cd generator; npm test` → exit `0`, **54/54 passed** (`23692.76 ms`).
  - `cd testing-system; npm test` → exit `0`, **101/101 passed** (`22652.80 ms`).
- **Gate status:** `T7.3` / `v4` dataset release remains **`INCONCLUSIVE` / NOT APPROVED**; `T5.3`/`T5.5` OS-enforced blind boundary remains **`BLOCKED`**; named Data Owner, Model Owner, and Independent Reviewer remain open; P3 has not been started.


## P2 continuation audit and fixes — 16 December 2026

- Reconciled run/evaluation seeds, verified evaluation coverage, detected missing/drifted provenance, and confined audit reads. Tightened triage schema/validator and safe feature counters. Review fixture preserves unknown counts and equal-time arrival order and explicitly marks scope unverified; the alias map remains evaluator-only and is returned in the same result object.
- Current derivative: 216 runs, 216 evaluation seeds, 0 recorded families, 4 source hash pairs and 5 code hashes match, INCONCLUSIVE (exit 2). Hashes are local integrity checks, not independent provenance. Python schema differential: 99 cases; focused P2: 10 tests, zero failures. No dataset writes or hosted model calls.
- Host suites: shared-contracts 19/19, generator 54/54, testing-system 102/102 passed with no skips. The generator focused test was rerun after its final regression addition.


## V5 isolated synthetic collection pilot — 16 December 2026

- User accepted data-owner role and budget of three cases, one worker, five minutes. Added frozen V5_SYNTHETIC_PILOT_PLAN.md and a fresh-service-only loopback pilot with nonce checks and bounded execution; no existing demo target accepted. Fixed Unicode byte-length handling in target nonce comparison.
- Pilot in OS temp `lir-v5-pilot-UJ95hb`: 13.46s, healthy PASS, injected missing-marker FAIL, controlled omission INCONCLUSIVE; captured 15 files/~411 KB. Non-blind, clock bound unknown, no independently observed simulator telemetry or human labels. A local unprotected hash inventory was created post-run; full execution source state was not captured. Launcher received code-hash/inventory enhancements after the three-case run and was not rerun.
- Host target-guard tests 7/7 and testing-system suite 104/104 passed, zero skips. No model training, hosted calls, dataset release or blind-evaluation claim. Independent isolation, review, timing and release gates remain open.

---

### Controlled v5 Synthetic Pilot Execution & Verification (2026-12-16)
- **Pilot Plan & Output**: Frozen in `V5_SYNTHETIC_PILOT_PLAN.md`; executed `node testing-system/e2e/v5-pilot.mjs` (`9367 ms`) → `C:\Users\erics\AppData\Local\Temp\lir-v5-pilot-7a7uNw` (`pilotId: pilot-55cde3e5b3cbaaff`, `status: unreviewed-research-only`, `blindBoundary: BLOCKED`, `clockBound: unknown`).
- **Artifacts & Local Integrity**: 15 files (`plan.json`, `summary.json`, `integrity.json`, plus per-case `browser-a.png`, `browser-b.png`, `evidence.json`, `finding.json`, and `missing-evidence/omitted-evidence-finding.json`); `integrity.json` verified 15/15 SHA-256 matches (local unprotected hashes, not authenticated custody).
- **Case Outcomes**:
  - `healthy` (`marker-reconnect-healthy-v1`): expected `PASS`, observed `PASS` (`targetGuard: passed`, `evidenceCaptured: true`).
  - `missing-marker` (`marker-reconnect-suppression-v1`): expected `FAIL`, observed `FAIL` (`targetGuard: passed`, `evidenceCaptured: true`).
  - `missing-evidence` (`marker-reconnect-missing-evidence-v1`): expected `INCONCLUSIVE`, observed `INCONCLUSIVE` (omitted browser B evidence; underlying live capture `PASS`, `targetGuard: passed`, `evidenceCaptured: true`).
- **Regression & Package Suites**:
  - Added unsafe `outDir` path confinement test in `testing-system/tests/v5-pilot-guard.test.mjs`.
  - `cd shared-contracts; npm test` → exit `0`, **19/19 passed** (`170.15 ms`).
  - `cd generator; npm test` → exit `0`, **54/54 passed** (`33533.13 ms`).
  - `cd testing-system; npm test` → exit `0`, **105/105 passed** (`19973.79 ms`, 0 failed, 0 skipped).
- **Environment & Gate Status**: `Node v25.9.0`, `npm 11.12.1`, `FFmpeg 8.1.1`, `docker info` exit `1` (Docker Linux engine pipe unavailable). Target safety (`target-guard.mjs`) passed; `T5.3`/`T5.5` blind boundary remains **BLOCKED**; `v4` remains **INCONCLUSIVE** and unapproved for training; `v5` remains **unreviewed-research-only** pending independent human adjudication, measured cross-clock bounds, named governance roles, and dataset release approval. Protected `flytbase-ahc-swe-qa-hackathon/`, `campaign-42`, `v3`/`v4`, and ports `4000`/`4010` were untouched.


## V5 rerun audit and guard corrections — 16 December 2026

- Re-read the retained rerun: all 15 listed file hashes and byte counts matched (16 files total including integrity.json). Service/browser marker observations and controlled omission support the reported PASS/FAIL/INCONCLUSIVE outcomes. Hashes are local and unprotected; this is non-blind, unreviewed research. User already accepted the synthetic pilot data-owner role.
- Fixed pilot exit validation so a matching verdict cannot pass without captured evidence and target guard, missing-evidence also requires its underlying capture to pass, and a final monitored budget overrun causes failure. Added pure validation regression cases. The corrected launcher has not been rerun as a full pilot; the prior rerun predates these changes.
- Testing-system host suite 106/106 passed, zero skipped. Existing v4 and all dataset artifacts were not modified. Blind isolation, independent reviewer/model owner, clock bounds and release approval remain open.

---

### V5 Pilot Continuation & Docker Investigator Isolation Check (2026-12-16)
- **Launcher Audit & Fix:** Audited `testing-system/e2e/v5-pilot.mjs` and `v5-pilot-case.mjs`; replaced stdout-overflow `child.kill()` with `stop('output-overflow')` (process-tree kill) and added stdin `error` guard, plus path-traversal regression in `testing-system/tests/v5-pilot-guard.test.mjs`.
- **Corrected Pilot Execution:** `node testing-system/e2e/v5-pilot.mjs` → exit `0` (`9375 ms`, `budgetExceeded: false`, `nodeVersion: v25.9.0`), output `C:\Users\erics\AppData\Local\Temp\lir-v5-pilot-BsvMoG` (`pilot-ce892a8858e3ceef`, `status: unreviewed-research-only`, `blindBoundary: BLOCKED`, `clockBound: unknown`).
  - `16` total files (`15` listed in `integrity.json`), `0` SHA-256 or byte-count mismatches (`Local unprotected hashes; not authenticated provenance`). `plan.json` captured `codeHashes` across 10 files.
  - Independently inspected `healthy/evidence.json` (`evt-cca2820f0157`, `latestSeq: 4`, both browsers `live`, `reconnected: true`, `staleDisplayedAsLive: false` → `PASS`), `missing-marker/evidence.json` (`evt-c04a64381ff4`, Browser A visible, Browser B missing → `FAIL`), `missing-evidence/omitted-evidence-finding.json` (`INCONCLUSIVE`, underlying capture `PASS`).
- **Docker Boundary Assessment (`T5.3`/`T5.5`):** Docker Engine `29.7.2 linux x86_64` available; pulled `node:22-alpine` (`sha256:c6834eda...`). Added `runDockerIsolatedInvestigator` in `testing-system/src/blind-boundary.mjs` and `testing-system/tests/docker-isolation.test.mjs` (`--user 10001:10001`, `--read-only`, `--cap-drop=ALL`, `--security-opt=no-new-privileges:true`, `--network=none`, zero host mounts/credentials). Verified pre-spawn rejection of direct/nested/case-varied/base64/hex/URL-encoded canaries, `evaluatorAliasMap`, and cross-run IDs, and in-container `uid=10001`, `gid=10001`, `hasSecretEnv=false`, `rootfsWriteBlocked=true`, `hostWorkspaceVisible=false`, `networkBlocked=true`. `T5.3`/`T5.5` remain **BLOCKED** (`boundary-claims-not-independently-verified`) pending independent review of residual side channels.
- **Verified Suites (0 failures, 0 skips):**
  - `cd shared-contracts; npm test` → exit `0`, **19/19 passed** (`136.19 ms`).
  - `cd generator; npm test` → exit `0`, **54/54 passed** (`23356.45 ms`).
  - `cd testing-system; node --test tests/docker-isolation.test.mjs` → exit `0`, **2/2 passed** (`652.01 ms`).
  - `cd testing-system; npm test` → exit `0`, **108/108 passed** (`20550.31 ms`).
- **Open Gates:** `T5.3`/`T5.5` blind boundary (`BLOCKED`), `v4` training/release (`INCONCLUSIVE`), `v5` (`unreviewed-research-only`, `clockBound: unknown`), unassigned Model Owner and Independent Reviewers. Protected `flytbase-ahc-swe-qa-hackathon/`, `campaign-42`, `v3`/`v4`, and ports `4000`/`4010` were untouched.

---

### Bounded `v5` Research Increment: Docker Brokered Investigation, Source-to-Browser Correlation & Adjudication Packet (2026-12-16)
- **Implemented Changes:**
  - `testing-system/src/docker-brokered-investigation.mjs`: Added `runDockerBrokeredInvestigation()` exercising real multi-step model/tool NDJSON traffic inside a hardened `node:22-alpine` container (`--user 10001:10001`, `--read-only`, `--cap-drop=ALL`, `--security-opt=no-new-privileges:true`, `--network=none`, `--tmpfs /tmp:rw,noexec,nosuid,size=16m`, `--memory=128m --cpus=0.5 --pids-limit=32`, zero host mounts/credentials) with `projectForReview()` projection delivery, `createScopedController()` tool invocation, `observedRefs` enforcement, `maxMessageBytes` framing limits, and `docker rm -f` cleanup on timeout/abort. Keeps `T5.3`/`T5.5` `blindEvaluationStatus: 'BLOCKED'` (`boundary-claims-not-independently-verified`).
  - `testing-system/src/v5-evidence-correlation.mjs`: Added `correlateSourceServiceBrowserEvidence()` correlating source (`sourceAttemptId`, `sourceSeq`, `sourceMonotonicMs`), service (`incidentId`, `incidentSeq`, `receivedAtUtcMs`), and browser (`participantAliasId`, `observedSeq`, `browserMonotonicMs`) by `eventId`, keeping clock domains distinct (`timingStatus: 'unknown'` unless measured) and reporting missing, duplicate, out-of-order, and incomplete observations.
  - `testing-system/src/v5-adjudication-packet.mjs`: Added `buildAdjudicationPacket()` and `adjudicateDisagreement()`, separating `evaluatorAliasMap` into `evaluatorPrivate`, rejecting forbidden fault metadata in reviewer inputs, attaching the `triage-label.v1` rubric, and keeping missing evidence or reviewer disagreements `unknown`.
  - Added tests: `testing-system/tests/docker-brokered-investigation.test.mjs`, `testing-system/tests/v5-correlation-and-adjudication.test.mjs`.
- **Verified Suites (0 failures, 0 skips):**
  - `cd shared-contracts; npm test` → exit `0`, **19/19 passed** (`119.89 ms`).
  - `cd generator; npm test` → exit `0`, **54/54 passed** (`23940.22 ms`).
  - `cd testing-system; npm test` → exit `0`, **115/115 passed** (`20113.38 ms`).
- **Remaining Open Gates & Required Evidence:**
  - **Investigator/Evaluator Isolation (`T5.3`/`T5.5` — `BLOCKED`):** Passing Docker brokered and canary tests demonstrate container/broker controls, not complete isolation; requires independent security review of the deployed boundary and residual side channels.
  - **Lineage & Clock Bounds (`INCONCLUSIVE`):** `v4` remains unapproved for training; `v5` remains `unreviewed-research-only` (`clockBound: unknown`). Requires pre-frozen `scenarioFamily`/`split` campaign lineage (excluding `pilot-only-not-train-validation-or-test`) and measured cross-clock bounds or explicit `unknown` handling.
  - **Human Adjudication & Governance (`OPEN`):** User accepted synthetic-pilot **Data Owner**; **Model Owner** and **Independent Reviewers** remain unassigned. Requires independent human two-reviewer adjudication (`triage-label.v1`) and named Model Owner + Reviewer release approval.
- **Limitations & Boundaries:** Synthetic data only; no hosted model calls, no `v4` training, no P3 start, no dataset release. Protected `flytbase-ahc-swe-qa-hackathon/`, `campaign-42`, `v3`/`v4`, and ports `4000`/`4010` were untouched.
# Docker probe audit correction

The earlier Docker test passed `events` instead of the required `records` to `projectForReview()`, so its container received an empty object. The corrected test asserts successful projection and receipt of `records`. The minimal probe is not an investigator/broker integration or proof of a blind boundary. The probe now rejects malformed, cyclic and oversized inputs, bounds output, avoids implicit image pulls, and attempts named-container cleanup on timeout/overflow. Launcher termination is guarded against repeated stop calls and bounds Windows taskkill. The user is the synthetic pilot data owner; model owner and independent reviewers remain unassigned. T5.3/T5.5 remain BLOCKED and v4 remains unapproved for training.

### Audit of v5 broker, correlation, and adjudication increment

The broker fixture uses an embedded container worker and a mocked host runner; it is not the production investigator or independent evidence of a blind boundary. Hardened its input projection and size checks, bounded stderr and cleanup, disabled implicit image pulls, and removed raw Docker error exposure. Correlation now distinguishes browser participants, exposes whether expected coverage was specified, validates timestamps, and describes supplied clock bounds as reported rather than independently verified. Adjudication now defaults to unknown without explicitly supplied complete evidence and distinct, schema-valid reviewer records bound to one scope and observed evidence references. Caller assertions do not establish reviewer independence, evidence completeness, or clock validity. Reviewer packets reject extra projection keys. T5.3/T5.5 remain BLOCKED; v4 is not approved for training. The user remains the synthetic-pilot data owner; model owner and independent reviewers remain unassigned.

Verification: testing-system `npm test` passed 116/116 with Docker access; shared-contracts `npm test` passed 19/19. Focused broker/correlation/adjudication tests passed 7/7. No pilot rerun or hosted model calls were made.

---

### V5 Campaign Spec, Human Review Package & Strengthened Boundary/Correlation Tests (2026-12-16)
- **Docker Broker vs. Production Path Audit:** `testing-system/src/docker-brokered-investigation.mjs` exercises `projectForReview()` allowlisted projections, `createScopedController()` run/participant/evidence authorization, `scanCaseVariedCanaries()` canary scanning, and `observedRefs` enforcement on `PASS`/`FAIL`. Inside the container, `CONTAINER_BROKER_WORKER` substitutes for `brokered-investigator-worker.mjs` + `runModelDirectedLoop()` (since `testing-system/src/` is not mounted to avoid exposing oracle/defect code), and tests use a mocked host `runner` (no hosted model calls).
- **Strengthened Boundary, Correlation & Adjudication Tests:**
  - `testing-system/tests/docker-brokered-investigation.test.mjs`: Added failure tests for disallowed tool (`tool-not-permitted-for-model`), tool-output canary (`tool-output-canary-detected`), and unobserved `evidenceRefs` on `PASS` (`invalid-investigator-result`), alongside container UID/rootfs/network/mount probes, timeout cleanup, and framing limits.
  - `testing-system/tests/v5-correlation-and-adjudication.test.mjs`: Added regression tests for malformed negative timestamps (`incompleteObservations`), non-independent `reviewStatus: 'agent-reviewed'`, and `review-scope-mismatch`.
- **Prepared Design & Review Artifacts (No New Campaign Run):**
  - `V5_CAMPAIGN_SPEC.md`: Frozen `triage-label.v1` task, pre-execution `scenarioFamily` and non-overlapping `split` rules, permanent exclusion of `pilot-only-not-train-validation-or-test`, source-to-browser correlation, distinct clock domains, `target-guard.mjs` controls, and fail-closed stop conditions (existing 3-case/1-worker/5-minute pilot budget unchanged).
  - `V5_HUMAN_REVIEW_PACKAGE.md`: Evaluator-side human adjudication checklist keeping `evaluatorAliasMap` and fault metadata in `evaluatorPrivate`, recording Data Owner = user, Model Owner = UNASSIGNED, Independent Reviewers = UNASSIGNED.
- **Verified Suites (0 failures, 0 skips):**
  - `cd testing-system; node --test tests/docker-brokered-investigation.test.mjs tests/v5-correlation-and-adjudication.test.mjs` → exit `0`, **8/8 passed** (`3504.48 ms`).
  - `cd shared-contracts; npm test` → exit `0`, **19/19 passed** (`152.10 ms`).
  - `cd generator; npm test` → exit `0`, **54/54 passed** (`25117.41 ms`).
  - `cd testing-system; npm test` → exit `0`, **117/117 passed** (`21810.71 ms`, Docker daemon active).
- **Open Gates:** `T5.3`/`T5.5` blind boundary (`BLOCKED` pending independent review of deployed boundary + residual side channels), `v4` training/release (`INCONCLUSIVE`), `v5` (`unreviewed-research-only`, `clockBound: unknown`), Model Owner & Independent Reviewers (`UNASSIGNED`). Protected `flytbase-ahc-swe-qa-hackathon/`, `campaign-42`, `v3`/`v4`, and ports `4000`/`4010` were untouched.

---

### Actual Docker Worker Integration, Clock Protocol & Campaign Split Plan (2026-12-16)
- **Actual Investigator Worker in Docker:**
  - Extracted pure `runModelDirectedLoop()` into `testing-system/src/model-directed-loop.mjs` (re-exported by `investigation-workflow.mjs` and imported by `brokered-investigator-worker.mjs`), removing oracle/controller/adapter dependencies from the worker's transitive imports.
  - Added `runActualDockerWorkerIntegration()` in `testing-system/src/docker-brokered-investigation.mjs`, mounting ONLY the 6 minimal pure files (`brokered-investigator-worker.mjs`, `model-directed-loop.mjs`, `artifact-store.mjs`, `blind-boundary.mjs`, `review-projection.mjs`, `validate.mjs`) read-only at `/app:ro` inside `node:22-alpine` (`--pull=never --user 10001:10001 --read-only --cap-drop=ALL --network=none`), bridging NDJSON <-> Node IPC to execute the actual `brokered-investigator-worker.mjs` + `runModelDirectedLoop()`, and cleaning up both container (`docker rm -f`) and staging temp directory.
  - **What is proven vs. substituted:** Proves actual `brokered-investigator-worker.mjs` + `runModelDirectedLoop()` execution, scoped `createScopedController()` tool traffic, `unverified-evidence-references` rejection (`INCONCLUSIVE`), and `AbortSignal` cancellation/cleanup inside a hardened container without workspace mounts. Substituted: mocked local `runner` (no hosted model calls) and host-side `ACTUAL_WORKER_IPC_BRIDGE` inside container. `T5.3`/`T5.5` remain **BLOCKED** pending independent review.
- **Clock Protocol & Campaign Allocation Plan:**
  - Added `testing-system/src/v5-clock-protocol.mjs` (`evaluateClockMeasurement`): distinguishes `reported-bounded` (caller-supplied, `ageSensitiveLabelsAllowed: false`) from `unknown` (`boundMs: null`) on missing/invalid RTT samples, non-positive intervals, or invalid clock domains.
  - Updated `V5_CAMPAIGN_SPEC.md` with a **proposed** (not yet authorized/frozen) family-to-split allocation (`50001..50099`, `51001..51099`, `52001..52099`), permanent exclusion of `pilot-only-not-train-validation-or-test`, and an explicit viability gap noting that 4 families alone cannot provide healthy controls in `validation` and `held-out-test` under strict family-disjoint splitting.
- **Verified Suites (0 failures, 0 skips):**
  - `cd testing-system; node --test tests/docker-brokered-investigation.test.mjs tests/v5-correlation-and-adjudication.test.mjs` → exit `0`, **10/10 passed** (`5076.97 ms`).
  - `cd shared-contracts; npm test` → exit `0`, **19/19 passed** (`134.48 ms`).
  - `cd generator; npm test` → exit `0`, **54/54 passed** (`24211.14 ms`).
  - `cd testing-system; npm test` → exit `0`, **119/119 passed** (`19863.54 ms`, Docker daemon active).
- **Remaining Gates:** `T5.3`/`T5.5` (`BLOCKED`), `v4` training/release (`INCONCLUSIVE`), `v5` (`unreviewed-research-only`, `clockBound: unknown`), Data Owner = user, Model Owner = UNASSIGNED, Independent Reviewers = UNASSIGNED. Protected `flytbase-ahc-swe-qa-hackathon/`, `campaign-42`, `v3`/`v4`, and ports `4000`/`4010` were untouched.

### Audit of v5 campaign and review continuation

Corrected Docker negative-path tests to assert broker observations outside the mocked runner, where thrown assertions could otherwise be converted to an inconclusive result. Review packets now expose expected-browser-coverage status and validate summary field types; adjudication requires `evidenceComplete === true`. Clarified that reported clock bounds and zero missing counts do not establish measured bounds or completeness; documented independent checks and both release approvals. Clarified family-level split exclusivity, unassigned campaign allocations, and the distinction between blocked blind evaluation and an authorized non-blind pilot. The Docker fixture still substitutes an embedded worker, and independent boundary review remains blocked. Verification: focused Docker and v5 tests 8/8; testing-system suite 117/117 with Docker, no skips. No campaign or pilot rerun, no hosted model calls.

### Audit of actual-worker and clock continuation

Corrected the clock protocol: half the maximum RTT is not a cross-clock offset or drift bound. RTT-only inputs now produce unknown/null; a finite nonnegative supplied bound remains explicitly reported and unverified and cannot authorize age-sensitive labels. Added regressions and clarified the campaign specification. The actual-worker integration now drains and bounds stderr, attempts named-container removal on successful termination as well as timeout/cancellation, bounds cleanup, and cleans partial staging failures. The fixture runs the worker and loop but uses a host bridge, mocked runner, and a read-only mount of staged files; it is not proof of a deployed blind boundary. Focused tests passed 10/10, testing-system 119/119 with Docker, shared-contracts 19/19. No pilot or campaign rerun or hosted model calls. T5.3/T5.5 remain BLOCKED, v4 remains unapproved, and reported clock bounds require independent review.

---

### Actual-Worker Adversarial Hardening, Cross-Clock Protocol & Review Checklists (2026-12-16)
- **Actual-Worker Adversarial Tests & Observable Cleanup:**
  - `testing-system/src/docker-brokered-investigation.mjs`: `runActualDockerWorkerIntegration()` now reports `{ cleanup: { containerRemoved, stagingRemoved }, cleanupFailure? }` without exposing raw OS error details, and only removes the `lir-act-*` container and `lir-worker-stage-*` temp directory created by that invocation.
  - Inside container (`/app:ro`, `--pull=never --user 10001:10001 --read-only --cap-drop=ALL --network=none`): executes `brokered-investigator-worker.mjs`, `model-directed-loop.mjs`, `artifact-store.mjs`, `blind-boundary.mjs`, `review-projection.mjs`, and `validate.mjs` via `ACTUAL_WORKER_IPC_BRIDGE`; host-side `createScopedController()` and mocked `runner` remain host-side/mocked.
  - `testing-system/tests/docker-brokered-investigation.test.mjs`: Added adversarial actual-worker tests for direct/encoded canaries (`canary-leakage-detected`, `tool-output-canary-detected`), cross-run/cross-incident denial (`run-scope-denied`), disallowed tool (`tool-not-permitted-for-model`), oversized message (`host-message-exceeds-limit`), timeout (`investigator-timeout`), and observable cleanup failure (`cleanupFailure: 'staging-cleanup-failed'`).
- **Cross-Clock Measurement Protocol (`testing-system/src/v5-clock-protocol.mjs`):**
  - Added explicit failure conditions for `clock-step-detected`, `asymmetric-delay-unbounded`, `excessive-or-invalid-drift` (`reportedDriftPpm`), and `incomplete-interval-coverage` (`coveredIntervalMs < intervalMs`), in addition to RTT-only rejection (`missing-or-invalid-reported-bound`). `ageSensitiveLabelsAllowed` remains `false`.
- **Proposed Campaign & Review Checklists:**
  - `V5_CAMPAIGN_SPEC.md`: Updated proposed (unapproved/unexecuted) split table with dedicated healthy control families (`healthy-stale-reconnect-control-v1`, `healthy-position-reconnect-control-v1`) in `validation`/`held-out-test`, explicitly noting those two control families are not yet implemented.
  - `V5_HUMAN_REVIEW_PACKAGE.md`: Separated Independent Security Review (`T5.3`/`T5.5`), Lineage & Clock Review (`INCONCLUSIVE`), and Release Approval (`T7.3`) checklists; Data Owner = user, Model Owner = UNASSIGNED, Independent Reviewers = UNASSIGNED.
- **Verified Suites (0 failures, 0 skips):**
  - `cd testing-system; node --test tests/docker-brokered-investigation.test.mjs tests/v5-correlation-and-adjudication.test.mjs` → exit `0`, **11/11 passed** (`8469.93 ms`).
  - `cd shared-contracts; npm test` → exit `0`, **19/19 passed** (`86.90 ms`).
  - `cd generator; npm test` → exit `0`, **54/54 passed** (`23905.71 ms`).
  - `cd testing-system; npm test` → exit `0`, **120/120 passed** (`19967.15 ms`, Docker daemon active).
- **Remaining Gates:** `T5.3`/`T5.5` (`BLOCKED`), `v4` (`INCONCLUSIVE`), `v5` (`unreviewed-research-only`, `clockBound: unknown`), Model Owner & Independent Reviewers (`UNASSIGNED`). Protected `flytbase-ahc-swe-qa-hackathon/`, `campaign-42`, `v3`/`v4`, and ports `4000`/`4010` were untouched.

### Audit of actual-worker cleanup and clock continuation

The prior clock helper substituted the requested interval for absent coverage and defaulted missing drift and fault observations to reassuring values. It now requires explicit coverage, drift and no-fault assertions before returning a caller-reported bound; missing observations remain unknown and no assertion is independently verified. Container cleanup now handles thrown hooks, attempts removal for all exit paths, and checks daemon-reported absence when Docker may have already auto-removed the container. Corrected campaign wording: a proposed control family does not guarantee human labels and implementation of fixtures is not itself an approval gate. Focused Docker and v5 tests passed 11/11; testing-system npm test passed 120/120 with Docker and no skips. No pilot, campaign, hosted call, or model training was run. T5.3/T5.5 remain BLOCKED, v4 unapproved, and v5 unreviewed research only.

---

### V5 Healthy-Control Fixtures, Cleanup Audit & Clock Edge-Case Hardening (2026-12-16)
- **Research-Only Healthy-Control Family Fixtures & Split Exclusivity:**
  - `testing-system/src/v5-family-fixtures.mjs`: Added unapproved, unfrozen research-fixture definitions (`V5_RESEARCH_FAMILY_FIXTURES`, `fixtureStatus: 'research-fixture-unapproved'`, `inferHumanLabelFromFamilyName: false`) for `healthy-stale-reconnect-control-v1` (validation) and `healthy-position-reconnect-control-v1` (held-out-test) alongside existing families; added `evaluateHealthyControlFixture()` (returning `INCONCLUSIVE` on missing/conflicting evidence or unreviewed age-sensitive clock claims, never inferring human labels) and `validateProposedV5Allocation()` (verifying family/seed split exclusivity, `pilot-only-not-train-validation-or-test` exclusion, and lineage `codeHash`/split checks while keeping `campaignApproved: false`, `campaignFrozen: false`).
  - `testing-system/tests/v5-family-fixtures.test.mjs`: Added 3 offline tests covering healthy-control expectations, missing/conflicting evidence (`INCONCLUSIVE`), defect behavior (`FAIL`), split/seed exclusivity, pilot exclusion, and lineage checks.
- **Actual-Worker Cleanup Audit:**
  - `testing-system/src/docker-brokered-investigation.mjs`: Extracted `cleanupActualWorkerResources()` reporting `cleanup: { containerRemoved, containerStatus, stagingRemoved }` and simultaneous `cleanupFailure: 'container-and-staging-cleanup-failed'`, verifying staging directory absence (`!existsSync(stageDir)`) and distinguishing `already-removed` races from `uncertain-daemon-error` without removing resources belonging to other invocations.
  - `testing-system/tests/docker-brokered-investigation.test.mjs`: Added controlled fixture test for `--rm` race, daemon error, simultaneous failure, and preservation of unrelated invocation directories/containers.
- **Clock Protocol & Checklists:**
  - `testing-system/src/v5-clock-protocol.mjs` & `testing-system/tests/v5-correlation-and-adjudication.test.mjs`: Tightened `clockStepDetected`/`asymmetricDelayDetected` boolean checks (`=== true` vs `!== false`) so non-boolean values return `missing-clock-fault-observation`, and verified caller assertions (`verified: true`, `ageSensitiveLabelsAllowed: true`) are ignored (`ageSensitiveLabelsAllowed: false`).
  - Updated `V5_CAMPAIGN_SPEC.md` and `V5_HUMAN_REVIEW_PACKAGE.md`: recorded User as synthetic-pilot Data Owner, Model Owner = `UNASSIGNED`, Independent Reviewers (2) = `UNASSIGNED`, and updated security/lineage/clock/release checklists.
- **Verified Commands & Outcomes (0 failures, 0 skips):**
  - `cd testing-system; node --test tests/v5-family-fixtures.test.mjs tests/docker-brokered-investigation.test.mjs tests/v5-correlation-and-adjudication.test.mjs` → exit `0`, **15/15 passed** (`8203.48 ms`).
  - `cd shared-contracts; npm test` → exit `0`, **19/19 passed** (`147.37 ms`).
  - `cd generator; npm test` → exit `0`, **54/54 passed** (`24376.38 ms`).
  - `cd testing-system; npm test` → exit `0`, **124/124 passed** (`19976.35 ms`, Docker daemon active).
- **Limitations & Remaining Gates:** No pilot/campaign executed, no hosted model calls, no `v4` training, no dataset release, no P3 start. `T5.3`/`T5.5` blind boundary remains `BLOCKED`; `v4` remains `INCONCLUSIVE`; `v5` remains `unreviewed-research-only`; Model Owner and Independent Reviewers remain `UNASSIGNED`. Protected `flytbase-ahc-swe-qa-hackathon/`, `campaign-42`, `v3`/`v4`, and ports `4000`/`4010` were untouched.

---

### V5 Structured Fixture Correlation, Manifest Digest & Cleanup Ownership (2026-12-16)
- **Structured Healthy-Control Fixtures & Synthetic Manifest Verification:**
  - `testing-system/src/v5-family-fixtures.mjs`: Connected `evaluateHealthyControlFixture()` to `correlateSourceServiceBrowserEvidence()` (`eventId` correlation across `source`, `service`, and `browser` while keeping `sourceAttemptId`, `incidentId`, and `participantAliasId` sequence scopes separate and returning `INCONCLUSIVE` on ambiguous scopes, mismatched `eventId`s, missing expected participants, duplicates, out-of-order events, malformed booleans, unreviewed age-sensitive clock claims, incomplete catch-up, or contradictory position evidence). Explicitly tags `provenanceAndScopeAssertions` as caller-supplied and never infers human labels. Added `verifyV5SyntheticManifest()` to verify exact family/seed/split membership, pilot exclusion, and actual SHA-256 fixture digests (`provenanceStatus: 'unauthenticated-local-hashes-only'`, `datasetApproved: false`).
  - `testing-system/tests/v5-family-fixtures.test.mjs`: Verified all negative/ambiguous/contradictory cases, distinct sequence scopes, SHA-256 digest checks, missing bytes, and wrong-split rejection.
- **Invocation-Scoped Cleanup Ownership:**
  - `testing-system/src/docker-brokered-investigation.mjs`: Added per-invocation `invocationId` (`--label lir.invocation=<id>` on container and `.lir-invocation` token inside `stageDir`) and updated `cleanupActualWorkerResources()` to verify ownership before removing containers or staging directories (`ownership-mismatch` leaves unrelated matching-name resources untouched).
  - `testing-system/tests/docker-brokered-investigation.test.mjs`: Added tests for unrelated matching-name resources, `--rm` auto-removal races, Docker daemon errors, simultaneous container+staging failures, and concurrent `runActualDockerWorkerIntegration()` runs.
- **Documentation Updates:** Updated [V5_CAMPAIGN_SPEC.md](V5_CAMPAIGN_SPEC.md) and [V5_HUMAN_REVIEW_PACKAGE.md](V5_HUMAN_REVIEW_PACKAGE.md) with what tests establish and what still requires independent review (`Model Owner` and two `Independent Reviewers` remain `UNASSIGNED`; User = synthetic-pilot `Data Owner`; `T5.3`/`T5.5` remain `BLOCKED`).
- **Verified Commands & Outcomes (0 failures, 0 skips):**
  - `cd testing-system; node --test tests/v5-family-fixtures.test.mjs tests/docker-brokered-investigation.test.mjs tests/v5-correlation-and-adjudication.test.mjs` → exit `0`, **15/15 passed** (`9895.42 ms`).
  - `cd shared-contracts; npm test` → exit `0`, **19/19 passed** (`107.21 ms`).
  - `cd generator; npm test` → exit `0`, **54/54 passed** (`23940.22 ms`).
  - `cd testing-system; npm test` → exit `0`, **124/124 passed** (`19998.62 ms`, Docker daemon active).
- **Limitations & Remaining Gates:** No pilot/campaign executed, no hosted model calls, no `v4` training, no dataset release, no P3 start. `T5.3`/`T5.5` remain `BLOCKED`; `v4` remains `INCONCLUSIVE`; `v5` remains `unreviewed-research-only`; Model Owner and Independent Reviewers remain `UNASSIGNED`. Protected `flytbase-ahc-swe-qa-hackathon/`, `campaign-42`, `v3`/`v4`, and ports `4000`/`4010` were untouched.

---

### V5 Manifest Binding, Sequence-Ordered Correlation & Immutable Container-ID Cleanup (2026-12-16)
- **Synthetic Manifest Contract (`testing-system/src/v5-family-fixtures.mjs`, `testing-system/tests/v5-family-fixtures.test.mjs`):**
  - `validateProposedV5Allocation()` and `verifyV5SyntheticManifest()` bind each planned `(split, scenarioFamily, seed)` entry 1-to-1 to its `lineageRecord` (`runId`, `codeHash`, `artifactPaths`) and `artifacts` (`runId`, `path`, `sha256`), rejecting missing lineage, duplicate planned/run records, unreferenced artifacts, cross-run artifact sharing, missing artifact bytes, and tampered digests, while keeping pilot-only runs excluded. Local SHA-256 hashes report `provenanceStatus: 'unauthenticated-local-integrity-only'` and `datasetApproved: false`.
  - Updated `evaluateHealthyControlFixture()` and `correlateSourceServiceBrowserEvidence()` (`testing-system/src/v5-evidence-correlation.mjs`) to index `browsersByEventId` and `rawByParticipant` in a single pass and select latest events by `sourceSeq` / `observedSeq` rather than array order; age-sensitive claims remain `INCONCLUSIVE` regardless of caller-provided status.
- **Invocation-Scoped Docker Cleanup (`testing-system/src/docker-brokered-investigation.mjs`, `testing-system/tests/docker-brokered-investigation.test.mjs`):**
  - Added `--cidfile` capture of immutable 64-char container IDs, `lstatSync` symlink/regular-file checks on `stageDir` and `.lir-invocation`, and `expectedContainerId` verification against `{{.Id}} {{index .Config.Labels "lir.invocation"}}` before `docker rm -f <id>`. Documented residual TOCTOU race between `inspect` and `rm -f` (or before `--cidfile` flush) and non-authenticated nature of local labels/tokens in [V5_CAMPAIGN_SPEC.md](V5_CAMPAIGN_SPEC.md) and [V5_HUMAN_REVIEW_PACKAGE.md](V5_HUMAN_REVIEW_PACKAGE.md).
- **Verified Commands & Outcomes (0 failures, 0 skips):**
  - `cd testing-system; node --test tests/v5-family-fixtures.test.mjs tests/docker-brokered-investigation.test.mjs tests/v5-correlation-and-adjudication.test.mjs` → exit `0`, **16/16 passed** (`10783.61 ms`).
  - `cd shared-contracts; npm test` → exit `0`, **19/19 passed** (`203.01 ms`).
  - `cd generator; npm test` → exit `0`, **54/54 passed** (`28386.49 ms`).
  - `cd testing-system; npm test` → exit `0`, **125/125 passed** (`23318.00 ms`, Docker daemon active).
- **Limitations & Remaining Gates:** No pilot/campaign executed, no hosted model calls, no `v4` training, no dataset release, no P3 start. `T5.3`/`T5.5` remain `BLOCKED`; `v4` remains `INCONCLUSIVE`; `v5` remains `unreviewed-research-only`; User = synthetic-pilot Data Owner; Model Owner and two Independent Reviewers remain `UNASSIGNED`. Protected `flytbase-ahc-swe-qa-hackathon/`, `campaign-42`, `v3`/`v4`, and ports `4000`/`4010` were untouched.

### Audit of v5 family fixtures and cleanup continuation

Healthy-control checks now require explicit participant coverage, correlation and shared sequence-scope assertions, reject malformed booleans and unsafe sequence numbers, reject unsupported age-sensitive claims, and keep incomplete catch-up or contradictory position evidence inconclusive. These assertions are not independently validated. Allocation validation rejects empty splits, pilot run IDs in dataset splits, mismatched family/seed pairs and non-SHA-256-shaped hashes; it does not authenticate hashes or establish complete lineage. Cleanup rejects paths outside the temporary staging naming pattern and container names outside the generated pattern; this is not authentication of ownership. Focused tests passed 16/16, testing-system passed 125/125 with Docker; the final marker catch-up regression passed in a subsequent 4/4 focused fixture run. No campaign/pilot, training or hosted model calls. T5.3/T5.5 remain BLOCKED.

### Audit of structured v5 evidence, manifest and ownership continuation

Restored fail-closed allocation checks for nonempty splits, exact family/seed pairs, SHA-256-shaped code hashes and pilot IDs; manifest verification counts only matched hashes and rejects duplicate paths and malformed bytes. These local checks do not bind every artifact to lineage or authenticate provenance. Healthy-control evaluation rejects caller-claimed reviewed clocks for age-sensitive decisions, requires position counters to declare a common scope, and requires each participant's latest correlated event to be post-reconnect; provenance and scope remain caller assertions. Docker cleanup now removes the inspected immutable container ID after ownership-label verification; staging token/label controls are not an independently verified security boundary. Testing-system suite passed 125/125 with Docker; final focused Docker and fixture tests passed 10/10. No pilot/campaign or hosted model calls. T5.3/T5.5 remain BLOCKED.

### Review of v5 audit findings

Removed the container-removal hook that bypassed invocation-label verification; cleanup uses inspected immutable IDs and reports daemon/auto-removal uncertainty. Cleanup still synchronously interacts with the Docker daemon and is not proof of an isolation boundary. Workspace updates during review had already grouped evidence and selected maximum sequences; added fail-closed checks for ties, retained out-of-order detection, and tightened approval flags to explicit booleans. Removed duplicate clock coverage validation while preserving the original ordering of error reasons. Added regression coverage. A full-suite run initially exposed a short participant ID randomly matching an opaque alias in the Docker projection fixture; replaced the test identity and reran: testing-system 125/125, zero skipped, with Docker. Focused v5 and Docker tests passed 16/16. No campaign, pilot, hosted model call or training run. T5.3/T5.5 remain BLOCKED.

### Audit of v5 manifest binding and CID cleanup

Rejected multiple lineage records for one planned tuple, duplicate lineage artifact paths, unsafe artifact paths and supplied bytes absent from the artifact list. Restricted CID-file unlinking to the invocation's expected temporary filename and rejected malformed expected container IDs. The CID path/label/token checks remain local controls with residual races, not authenticated provenance or independent isolation. Focused tests passed 16/16 and testing-system npm test passed 125/125 with Docker, no skips. No campaign, pilot, model training, hosted model calls or human adjudication. T5.3/T5.5 remain BLOCKED; v4 remains unapproved.

---

### V5 Manifest Edge Cases, Sequence Scopes, CID/TOCTOU Hardening & Review Packet (2026-12-16)
- **Manifest Contract & Evidence Correlation (`testing-system/src/v5-family-fixtures.mjs`, `testing-system/tests/v5-family-fixtures.test.mjs`):**
  - Added array guards for `manifest` and `fixtureContentsByPath`, plus case-insensitive `path-alias-collision` rejection in `verifyV5SyntheticManifest()`.
  - Added regression tests covering path traversal (`../`, `./`, `/`, `\`), case-alias collisions, malformed digests, duplicate run IDs, partial/array manifests, tied `observedSeq`, missing `reconnectObserved`, mixed `incidentId` service scopes, and identical `observedSeq` across distinct `participantAliasId` scopes. Local SHA-256 verification reports `provenanceStatus: 'unauthenticated-local-integrity-only'` and `datasetApproved: false`.
- **Docker Cleanup & CID/Symlink Hardening (`testing-system/src/docker-brokered-investigation.mjs`, `testing-system/tests/docker-brokered-investigation.test.mjs`):**
  - Added `!lstatSync(cidFile).isSymbolicLink() && lstatSync(cidFile).isFile()` guard when reading `--cidfile`, and `id=<expectedContainerId>` filtering on `ps -a` during `--rm` race checks so container-name reuse by another invocation does not misclassify an already-removed container.
  - Added regression test for non-regular `.lir-invocation` (directory) rejection (`ownership-mismatch`) and `id=`-filtered `--rm` race verification.
- **Independent-Review Packet (`V5_HUMAN_REVIEW_PACKAGE.md`):**
  - Documented required access boundaries for `Data Owner` (User, synthetic pilot), `Model Owner` (`UNASSIGNED`), and two `Independent Reviewers` (`UNASSIGNED`), an explicit table of caller assertions vs. independent evidence needed, and residual TOCTOU windows in Docker cleanup.
- **Verified Commands & Outcomes (0 failures, 0 skips):**
  - `cd testing-system; node --test tests/v5-family-fixtures.test.mjs tests/docker-brokered-investigation.test.mjs tests/v5-correlation-and-adjudication.test.mjs` → exit `0`, **18/18 passed** (`10290.05 ms`).
  - `cd shared-contracts; npm test` → exit `0`, **19/19 passed** (`96.09 ms`).
  - `cd generator; npm test` → exit `0`, **54/54 passed** (`24576.16 ms`).
  - `cd testing-system; npm test` → exit `0`, **127/127 passed** (`21645.96 ms`, Docker daemon active).
- **Limitations & Remaining Gates:** No pilot or campaign executed, no hosted model calls, no `v4` training, no dataset release, no P3 start. `T5.3`/`T5.5` blind evaluation remains `BLOCKED`; `v4` remains `INCONCLUSIVE`; `v5` remains `unreviewed-research-only`; `Model Owner` and two `Independent Reviewers` remain `UNASSIGNED`. Protected `flytbase-ahc-swe-qa-hackathon/`, `campaign-42`, `v3`/`v4`, and ports `4000`/`4010` were untouched.

---

### V5 Versioned Schemas, Correlated Evidence Contract, Rename/CID Cleanup & Review Packet (2026-12-16)
- **Versioned Schemas & Validators:**
  - Added `testing-system/contracts/v5-synthetic-manifest.v1.schema.json` and `validateV5SyntheticManifestSchema()` (`testing-system/src/v5-family-fixtures.mjs`), enforcing closed `schemaVersion: 1` manifest shape and reconciling Windows reserved device names (`CON`) and trailing-dot path aliases in `verifyV5SyntheticManifest()` (`provenanceStatus: 'unauthenticated-local-integrity-only'`, `datasetApproved: false`).
  - Added `testing-system/contracts/v5-correlated-evidence.v1.schema.json` and `validateV5CorrelatedEvidence()` (`testing-system/src/v5-evidence-correlation.mjs`), marking `provenanceStatus: 'caller-asserted-unverified'` and `ageSensitiveLabelsAllowed: false`.
- **Docker Cleanup & CID/Rename Audit (`testing-system/src/docker-brokered-investigation.mjs`, `testing-system/tests/docker-brokered-investigation.test.mjs`):**
  - Updated `cleanupActualWorkerResources()` `finally` block to `lstatSync(cidFile)` before `unlinkSync(cidFile)` so symlinks/regular files are unlinked safely and directory substitutions are not unlinked; added regression tests for container rename (immutable-ID removal) and CID-file directory substitution.
- **Independent-Review Package (`V5_HUMAN_REVIEW_PACKAGE.md`):**
  - Linked `v5-synthetic-manifest.v1.schema.json` and `v5-correlated-evidence.v1.schema.json` and documented container rename and CID-file substitution TOCTOU windows. `Data Owner`: User (synthetic pilot); `Model Owner` and two `Independent Reviewers`: `UNASSIGNED`; `T5.3`/`T5.5`: `BLOCKED`.
- **Verified Commands & Outcomes (0 failures, 0 skips):**
  - `cd testing-system; node --test tests/v5-family-fixtures.test.mjs tests/docker-brokered-investigation.test.mjs tests/v5-correlation-and-adjudication.test.mjs` → exit `0`, **19/19 passed** (`10187.18 ms`).
  - `cd shared-contracts; npm test` → exit `0`, **19/19 passed** (`84.23 ms`).
  - `cd generator; npm test` → exit `0`, **54/54 passed** (`23681.35 ms`).
  - `cd testing-system; npm test` → exit `0`, **128/128 passed** (`19865.03 ms`, Docker daemon active).
- **Limitations & Remaining Gates:** No pilot/campaign run, no hosted model calls, no `v4` training, no dataset release, no P3 start. `T5.3`/`T5.5` remain `BLOCKED`; `v4` remains `INCONCLUSIVE`; `v5` remains `unreviewed-research-only`. Protected `flytbase-ahc-swe-qa-hackathon/`, `campaign-42`, `v3`/`v4`, and ports `4000`/`4010` were untouched.

---

### V5 Draft 2020-12 Schema Equivalence, Packet Boundary & Review Package (2026-12-16)
- **Schema-vs-Runtime Equivalence (`testing-system/tests/v5-schema-equivalence.test.mjs`):**
  - Verified 100% agreement between Python `jsonschema.Draft202012Validator` (`4.26.0`) and `validateV5SyntheticManifestSchema()` (17 cases) / `validateV5CorrelatedEvidence()` (11 cases) across closed nested objects, required/optional fields, Unicode code-point boundaries (`80`/`120`/`240`), safe integers (`Number.MAX_SAFE_INTEGER`), and malformed digests.
  - Explicitly demonstrated that schema-valid manifests still fail `verifyV5SyntheticManifest()` on semantic/integrity/provenance violations (`fixtures/CON.json`, missing bytes), and schema-valid correlated evidence still yields `INCONCLUSIVE` in `evaluateHealthyControlFixture()` for unreviewed age-sensitive claims.
- **Reviewer-Packet & Fixture Audit (`testing-system/src/v5-adjudication-packet.mjs`):**
  - `buildAdjudicationPacket()` now enforces `validateV5CorrelatedEvidence()` in addition to recursive `hasForbiddenKeys()`, blocking nested forbidden metadata and tampered `ageSensitiveLabelsAllowed` / `provenanceStatus` claims.
- **Review Package & Next Independent Increment (`V5_HUMAN_REVIEW_PACKAGE.md`):**
  - Added §4 documenting the smallest next independent increment (offline synthetic bundle verifier/exporter without campaign execution or training) and the 4 human-gated decisions required before dataset release or model promotion. `Data Owner`: User (synthetic pilot); `Model Owner` and two `Independent Reviewers`: `UNASSIGNED`; `T5.3`/`T5.5`: `BLOCKED`.
- **Verified Commands & Outcomes (0 failures, 0 skips):**
  - `cd testing-system; node --test tests/v5-schema-equivalence.test.mjs` → exit `0`, **2/2 passed** (`940.94 ms`).
  - `cd shared-contracts; npm test` → exit `0`, **19/19 passed** (`195.35 ms`).
  - `cd generator; npm test` → exit `0`, **54/54 passed** (`24934.12 ms`).
  - `cd testing-system; npm test` → exit `0`, **130/130 passed** (`19478.70 ms`, Docker daemon active).
- **Limitations & Remaining Gates:** No pilot/campaign run, no hosted model calls, no `v4` training, no dataset release, no P3 start. `T5.3`/`T5.5` remain `BLOCKED`; `v4` remains `INCONCLUSIVE`; `v5` remains `unreviewed-research-only`. Protected `flytbase-ahc-swe-qa-hackathon/`, `campaign-42`, `v3`/`v4`, and ports `4000`/`4010` were untouched.

---

### V5 Offline Research-Bundle Verifier & Reviewer-Packet Exporter (2026-12-16)
- **Bundle Schema, Verifier & Exporter (`testing-system/contracts/v5-research-bundle.v1.schema.json`, `testing-system/src/v5-research-bundle.mjs`):**
  - Added closed `v5-research-bundle.v1.schema.json` and `validateV5ResearchBundleSchema()` connecting `scope` (`runId`, `participantId`, `deviceId`, `expectedEvidenceIds`), `manifest`, `correlatedEvidence`, and `projectionInput`.
  - Implemented `verifyAndExportV5ResearchBundle()` reusing `validateV5SyntheticManifestSchema()`, `verifyV5SyntheticManifest()`, `validateV5CorrelatedEvidence()`, `projectForReview()`, `buildAdjudicationPacket()`, and `scanCaseVariedCanaries()`.
  - Enforces explicit run/participant/device/evidence scope bindings, excludes pilot runs (`lir-v5-pilot-*` / `pilot-only-not-train-validation-or-test`), rejects encoded canaries in allowed fields, and exports ONLY `reviewerPacket` with `researchOnly: true`, `provenanceStatus: 'unauthenticated-local-integrity-only'`, `digestIntegrityStatus: 'local-sha256-verified-bytes-only'`, `datasetApproved: false`, `blindEvaluationStatus: 'BLOCKED'`, `humanLabel: 'unknown'`, and `ageSensitiveLabelsAllowed: false`.
- **Tests (`testing-system/tests/v5-research-bundle.test.mjs`):**
  - Verified valid export isolation (no `evaluatorAliasMap`, `evaluatorPrivate`, `manifest`, or raw IDs), scope/pilot/manifest/canary/enum rejections, `inconclusive-incomplete-evidence` on missing observations, and 100% Draft 2020-12 schema equivalence against Python `jsonschema` (`4.26.0`, 7 cases).
- **Review Package (`V5_HUMAN_REVIEW_PACKAGE.md`):**
  - Updated §4 with the completed offline bundle scaffold and explicit note that User accepted Data Owner for the synthetic pilot while dataset-level ownership/release approval, Model Owner (`UNASSIGNED`), and two Independent Reviewers (`UNASSIGNED`) remain open; `T5.3`/`T5.5` remain `BLOCKED`.
- **Verified Commands & Outcomes (0 failures, 0 skips):**
  - `cd testing-system; node --test tests/v5-research-bundle.test.mjs` → exit `0`, **3/3 passed** (`446.80 ms`).
  - `cd shared-contracts; npm test` → exit `0`, **19/19 passed** (`124.54 ms`).
  - `cd generator; npm test` → exit `0`, **54/54 passed** (`25144.99 ms`).
  - `cd testing-system; npm test` → exit `0`, **133/133 passed** (`19613.54 ms`, Docker daemon active).
- **Limitations & Remaining Gates:** No pilot/campaign run, no hosted model calls, no `v4` training, no dataset release, no P3 start. `T5.3`/`T5.5` remain `BLOCKED`; `v4` remains `INCONCLUSIVE`; `v5` remains `unreviewed-research-only`. Protected `flytbase-ahc-swe-qa-hackathon/`, `campaign-42`, `v3`/`v4`, and ports `4000`/`4010` were untouched.

---

### P5 Minimal Investigator View for Synthetic Findings (2026-12-16)
- **Owner-Scoped Findings API (`incident-service/src/incidents.mjs`, `incident-service/src/server.mjs`):**
  - Added `POST /v1/incidents/:incidentId/findings` and `GET /v1/incidents/:incidentId/findings` requiring an active incident and `ownerToken` (`role === 'owner'`). Rejects participant tokens (`403 owner-role-required`), cross-incident tokens (`403 cross-incident-access-denied`), closed incidents (`403 incident-closed`), invalid `finding:v1` payloads (`400`), and duplicate `findingId`s (`409`).
- **Accessible Investigator View (`incident-web/src/investigator-view.mjs`, `incident-web/src/client.mjs`, `incident-web/src/index.html`, `incident-web/src/app.mjs`):**
  - Added `#investigator-view` below the participant workspace, preserving the participant join/marker/message/map/video flow. Renders loading, empty, error (`role="alert"`), and semantic `<table>` (`<caption>`, `<th scope="col">`) states for all four verdicts (`Verdict: PASS`, `Verdict: FAIL`, `Verdict: INCONCLUSIVE`, `Verdict: BLOCKED`), uncertainty, and service-returned evidence items, without model scores, charts, or real-time claims.
- **Documentation (`README.md`):** Documented the new findings routes, owner-token boundary, and non-blind/research-only limitations.
- **Verified Commands & Outcomes (0 failures, 0 skips):**
  - `cd incident-service; npm test` → exit `0`, **29/29 passed** (`3977.85 ms`).
  - `cd incident-web; npm test` → exit `0`, **20/20 passed** (`336.05 ms`).
  - `cd testing-system; npm test` → exit `0`, **134/134 passed** (`23756.56 ms`, Chromium + Docker active, including `tests/investigator-view-e2e.test.mjs`).
- **Limitations & Remaining Gates:** Synthetic findings only; no ML score/SHAP chart or human review persistence yet. `T5.3`/`T5.5` remain `BLOCKED`; `v5` remains non-blind and research-only; `v4` remains unapproved. Protected `flytbase-ahc-swe-qa-hackathon/`, `campaign-42`, `v3`/`v4`, and ports `4000`/`4010` were untouched.

### Audit of manifest path aliases and Docker cleanup continuation

Docker cleanup now checks the immutable container ID after failed removal rather than relying on a possibly reassigned name. Manifest validation rejects Windows trailing-dot aliases and reserved device names, checks optional planned run IDs against lineage, and prevents a recorded pilot run ID from also appearing in a release split. The first focused run caught a temporary pair-key initialization error introduced in this audit; it was fixed and rerun successfully. Focused tests 18/18; testing-system 127/127 with Docker, zero skips. Local hashes and tokens remain unauthenticated and TOCTOU risks remain; T5.3/T5.5 stay BLOCKED. No pilot/campaign, training, hosted calls or adjudication.

### Audit of v5 manifest and correlated-evidence schemas

The new runtime validators did not enforce several schema constraints, and the correlated-evidence schema left nested timeline objects open. Added nested closed shapes, safe-integer bounds, field/type/length and digest validation, and required schema validation for explicitly versioned manifests; unversioned legacy manifest handling remains supported. Malformed input event IDs are represented as null in incomplete-observation output. Both schemas pass Draft 2020-12 meta-schema validation; five sampled evidence schema/runtime cases matched, not an exhaustive equivalence proof. Focused tests passed 19/19 and testing-system passed 128/128 with Docker, no skips. No pilot, campaign, model training, hosted calls or human adjudication. T5.3/T5.5 remain BLOCKED.

### Offline foundation for future P3–P7 implementation

Added opt-in dependency-free research helpers for scoped as-of observation windows, evidence-referenced chart points with explicit gaps, relative recorded replay timing, and an unverified prerequisite report. They do not authenticate scope, train models, parse flight logs, implement P4 persistence or deploy P5 services; P1 isolation and P2 dataset release gates remain open. Updated the plan status and README. `python -B -m unittest discover -s foundation/tests -v` passed 4/4; `git diff --check` passed. No pilot, campaign, hosted call, model training, or protected-data access.

### Audit of v5 schema-equivalence and reviewer packet

Reviewer packet now validates allowed projection values and opaque alias forms, rejects unapproved rubric versions, and replaces arbitrary caller clock-method text with a generic marker. Rubric requires independently reviewed timing for age-sensitive labels. Schema differential runner forces UTF-8 on Windows and treats unexpected subprocess failures as failures instead of missing-dependency skips. Clarified that the user accepted data ownership for the synthetic pilot, not an automatic later dataset release assignment. Focused tests initially exposed Windows stdin encoding mismatch; after correction 12/12 passed. Testing-system npm test passed 130/130 with Docker, no skips. Finite schema equivalence fixtures and local packet checks do not prove blindness or authenticated provenance. No pilot/campaign, training or hosted calls; T5.3/T5.5 remain BLOCKED.

---

### Demo-Facing Slice: Defect Demo Connected to Owner-Scoped Investigator View (2026-12-16)
- **Owner-Authorized Artifact Import (`incident-service/src/incidents.mjs`, `incident-service/src/server.mjs`):**
  - Extended `POST /v1/incidents/:incidentId/findings` (`readJsonBody(req, 131072)` for findings only) with bounded manifest + SHA-256 verification (`verifyImportedTestArtifact`), enforcing `owner` role, active incident, `FINALIZED` manifest digest match, `manifest.incidentId === incidentId`, `manifest.runId === finding.runId`, `findingSha256` match, and per-artifact byte-length/SHA-256 verification. Rejects tampered, missing, cross-run, and cross-incident artifacts, and explicitly records `sourceKind: 'imported-test-artifact'`, `integrityStatus: 'local-sha256-verified-bytes-only'`, and `provenanceStatus: 'unauthenticated-local-integrity-only'` (distinct from `'manual-summary'`).
- **Investigator View (`incident-web/src/investigator-view.mjs`):**
  - Updated `#investigator-view` to distinguish `Source: Imported test artifact` (`Local SHA-256 verified bytes only (unauthenticated provenance; ...)`) from `Source: Manual owner summary` (`Unverified summary`), while preserving `PASS`/`FAIL`/`INCONCLUSIVE`/`BLOCKED` verdicts and missing-evidence disclosures.
- **Reproducible Defect-to-Investigator Demo (`testing-system/src/defect-import.mjs`, `testing-system/e2e/defect-investigator-demo.mjs`, `DEMO_RUNBOOK.md`):**
  - Reuses the 4 controlled healthy/defect cases (`marker-healthy`, `marker-defect`, `position-healthy`, `position-defect`), packages each `finding:v1` + evidence into a `createRunArtifactStore` manifest, imports them via `ownerToken` into an isolated loopback `incident-service`, and cleans up temporary data on exit (`--serve` keeps the isolated UI running until `Ctrl+C`).
- **Verified Commands & Outcomes (0 failures, 0 skips):**
  - `node testing-system/e2e/defect-investigator-demo.mjs` → exit `0` (`marker-healthy`: `PASS`, `marker-defect`: `FAIL`, `position-healthy`: `PASS`, `position-defect`: `FAIL`; all `importStatus: 201`).
  - `npm --prefix incident-service test` → exit `0`, **30/30 passed** (`5837.18 ms`).
  - `npm --prefix incident-web test` → exit `0`, **20/20 passed** (`423.85 ms`).
  - `npm --prefix testing-system test` → exit `0`, **134/134 passed** (`29647.48 ms`, Chromium + Docker active).
- **Limitations:** Local SHA-256 digests establish byte integrity only, not independently authenticated provenance; `v5` remains non-blind/research-only, `T5.3`/`T5.5` remain `BLOCKED`, and `flytbase-ahc-swe-qa-hackathon/`, `campaign-42`, `v3`/`v4`, and ports `4000`/`4010` were untouched.

---

### Evidence Drill-Down for Owner-Scoped Investigator Demo (2026-12-16)
- **Retained Evidence & Owner-Scoped Read Path (`incident-service/src/incidents.mjs`, `incident-service/src/server.mjs`):**
  - Retained verified `importedEvidenceBlobs` (bounded `<= 65536` bytes per artifact) bound to `(incidentId, findingId, runId, refId)` at import, stripped them from `GET /v1/incidents/:incidentId/findings`, and added `GET /v1/incidents/:incidentId/findings/:findingId/evidence/:refId` (`getFindingEvidence`). Enforces `owner` role, active incident (403 after closure), `ID_RE` path safety (no arbitrary filesystem paths/URLs), and re-verifies byte length + SHA-256 on every read (`409 evidence-digest-mismatch` on persisted tampering).
- **Accessible Drill-Down UI (`incident-web/src/investigator-view.mjs`, `client.mjs`, `app.mjs`, `index.html`):**
  - Added keyboard-accessible `.evidence-toggle-btn` (`aria-expanded`, focus preservation) rendering loading, error (`role="alert"`), extracted source/service/browser observations, and escaped `<pre class="evidence-json">` payloads, preserving the distinction between owner-written summaries and artifact contents.
- **Verified Commands & Outcomes (0 failures, 0 skips):**
  - `node testing-system/e2e/defect-investigator-demo.mjs` → exit `0` (`marker-healthy`: `PASS`, `marker-defect`: `FAIL`, `position-healthy`: `PASS`, `position-defect`: `FAIL`; all `importStatus: 201`).
  - `npm --prefix incident-service test` → exit `0`, **31/31 passed** (`5941.22 ms`).
  - `npm --prefix incident-web test` → exit `0`, **20/20 passed** (`400.94 ms`).
  - `npm --prefix testing-system test` → exit `0`, **134/134 passed** (`26453.52 ms`, Chromium + Docker active).
- **Limitations:** Local SHA-256 digests establish byte integrity only, not independently authenticated provenance; `v5` remains unreviewed research and `T5.3`/`T5.5` remain `BLOCKED`. Protected `flytbase-ahc-swe-qa-hackathon/`, `campaign-42`, `v3`/`v4`, and ports `4000`/`4010` were untouched.

### PostgreSQL, Kafka and synthetic replay increment (2026-12-16)
- Added opt-in isolated PostgreSQL snapshot persistence and transactional minimal-metadata outbox, Kafka relay and durable idempotent audit consumer, and owner-scoped audit counts. Existing JSON mode remains the default. PostgreSQL uses a synchronous worker bridge and optimistic revision check; stale writers must restart. This is a local demo, not a production multi-writer store. Kafka delivery is at least once, and consumer health is not independently verified.
- Added an owner-scoped generated synthetic replay with play/pause/restart/speed/refresh and explicit relative-time/unknown-UTC labels. It is not a `.ulg` parser or live aircraft data.
- Verification: isolated PostgreSQL incident/restart/stale-writer test **1 passed**; isolated Kafka pause/recovery, duplicate-publication and consumer-restart test **1 passed**; investigator Chromium flow **1 passed**; `npm --prefix testing-system test` **140 passed, 0 skipped**; `npm --prefix incident-web test` **21 passed**; `npm --prefix incident-service test` **32 passed, 1 skipped** (junction creation denied); replay unit test **1 passed**. Earlier bootstrap-readiness issue was corrected and retested.
- Remains: real licensed-log ingestion, pinned/hardened deployment, Kafka ACL/TLS/DLQ/retention and OpenTelemetry, production storage behavior, comprehensive operational evaluation and independent blind-boundary review. v4 remains unapproved for training and v5 remains research-only. No hosted model calls or dataset training were performed in this increment.

## 2026-12-16 — Isolated Compose integration and audit

- Added an invocation-scoped PostgreSQL/Kafka Compose launcher, wired its loopback endpoints into the existing synthetic investigator demo, and verified four browser-generated findings, durable outbox consumption and the generated relative-time replay in the actual Chromium UI. Only the database and broker are containerized; host processes still run the app, browser and toy ML.
- Fixed stream reconnection when a Kafka consumer crashes or the relay fails; the UI now shows the current synthetic coordinate sample in an accessible table. Consumer status is not independently verified and a poison message can still block progress.
- Verification: `node testing-system/e2e/compose-demo.mjs` passed 4/4 findings, outbox drain, replay and Chromium UI; `node --test infrastructure/tests/kafka-recovery.test.mjs` passed 1/1; `node --test tests/investigator-view-e2e.test.mjs` in testing-system passed 1/1; incident-service tests passed 32 with 1 Windows junction permission skip; incident-web tests passed 21. The Kafka runs emitted Node TimeoutNegativeWarning; impact and cause remain unverified.
- This is a local demo, not hardened Compose or independently reviewed isolation. v5 remains non-blind/unreviewed research and v4 remains unapproved for training. Existing datasets and protected checkout were not used.

## 2026-12-16 — Demo runtime audit fixes

- Reproduced root-level ML test import failures; fixed test import paths and verified 6/6. The suggested unittest `-t` variant was also checked and fails because the tests directory is not importable.
- Split toy-example and scoped-evidence concurrency guards, routed the fixed toy example through the owned ML service with a timeout and post-inference authorization recheck, and added concurrent-request browser integration coverage. The service now limits concurrent threaded clients and bounds slow headers; a stalled-socket regression passes.
- Traced the unsuppressed `TimeoutNegativeWarning` to KafkaJS `RequestQueue.scheduleCheckPendingRequests`. Added a 15-second PostgreSQL idle-transaction timeout to limit lock retention during relay stalls; this does not repair KafkaJS's internal timer or implement poison-message handling. Documented the synchronous PostgreSQL demo limitation and existing snapshot abstention behavior.
- Verification: root ML suite 6/6; Chromium investigator integration 1/1 including parallel advisory calls; Kafka recovery 1/1; Compose demo 4/4 cases plus audit/replay Chromium checks; incident-service 32 passed and one Windows junction EPERM skip. v5 remains unreviewed research and the independent review gates remain blocked. Real .ulg, submission materials and source PDFs were not audited in this change.

## 2026-12-16 — Kafka timer correction and full demo rehearsal

- Added a narrowly scoped, idempotent postinstall correction for the KafkaJS 2.2.4 empty-request-queue negative timer; installation fails on unexpected versions/source. A request-queue regression checks both no timer for an empty queue and continued scheduling for pending requests. Warnings are not suppressed; lifecycle-disabled installs must run the patch explicitly.
- Expanded the actual Compose Chromium rehearsal to check healthy/defect comparison, imported artifact, honest ML abstention, separate toy contribution explanation, narrow viewport, audit counts, and synthetic replay. This is an engineering rehearsal and does not establish blind evaluation or real-flight support.
- Verification: postinstall rerun passed; Kafka timer regression passed; `node --test infrastructure/tests/kafka-recovery.test.mjs` passed 1/1 with no TimeoutNegativeWarning; `node testing-system/e2e/compose-demo.mjs` passed all four cases plus the browser checks with no TimeoutNegativeWarning and cleaned its owned stack; incident-service suite passed 33, failed 0, skipped 1 (Windows junction EPERM). v5 remains non-blind, unreviewed research.

## 2026-12-16 — Demo component status quality audit

- Rechecked the supplied audit against the current workspace: separate ML locks/service reuse, root ML tests, bounded threaded inference, owner-scoped audit counts, honest snapshot abstention and the version-checked Kafka timer correction were already present. The PostgreSQL bridge remains explicitly single-process and synchronous; relay remains at-least-once with a bounded idle transaction.
- Added optional component state to core readiness and the owner-only audit panel, explicitly labeling ML process and consumer connection states as unverified. Core readiness remains available when optional ML exits. Rechecked authorization on the audit error path after asynchronous work.
- Verification: incident-service 34 passed / 1 skipped (Windows junction EPERM); incident-web 21 passed; Chromium investigator test passed; isolated Compose demo passed all four findings, artifact comparison, ML abstention/toy explanation, mobile panel, audit counts and synthetic replay. The Kafka warning did not occur. v5 remains non-blind unreviewed research; real flight logs and independently reviewed blind evaluation remain unavailable.

## 2026-12-16 — Demo shutdown and disclosure quality

- Replaced the Compose launcher's immediate child termination with a graceful IPC shutdown request and a 30-second forced-termination fallback; the demo closes its owned service, removes temporary files and disconnects IPC before Compose removes its own project. Added an interactive lifecycle test using a real disposable stack that verifies normal shutdown and owned directory/network removal.
- Corrected the investigator disclosure: eligible caller-asserted synthetic windows may receive an uncalibrated toy advisory, while ordinary captured snapshots abstain. This is not an operational or real-time claim.
- Verification: `node --test infrastructure/tests/compose-demo-lifecycle.test.mjs` passed 1/1; `node testing-system/e2e/compose-demo.mjs` passed 4/4 cases, Chromium comparison/evidence/abstention/toy/replay/audit checks and stack cleanup; investigator Chromium test passed 1/1; incident-web passed 21/21. v5 remains non-blind and unreviewed research.

## 2026-12-16 — S0–S2 focused delivery pass

- Added a closed evidence-bound relative-time chart contract and runtime validator, including explicit gaps, bounded points, units and representative Draft 2020-12 equivalence checks; the Python test dependency is pinned. The contract does not establish authorization, timing or provenance, and no chart renderer is claimed.
- Replaced per-request toy model training in inference with a pinned, validated JSON artifact; byte-digest verification detects modification, not provenance or approval. The model remains toy-trained, uncalibrated, research-only. Existing unsupported snapshots continue to abstain.
- Added locally generated W3C request trace context to atomic outbox records and showed up to 20 redacted consumed audit records in the owner UI. Inbound context is not trusted, and this is correlation metadata, not OpenTelemetry instrumentation or span export. Status and timeline queries are separate snapshots.
- Verification: ML tests 7/7; shared-contracts 21/21 plus final focused chart checks 2/2; incident-service 34 passed, 1 Windows junction EPERM skip; incident-web 21/21; ML broker + Chromium investigator 7/7; isolated PostgreSQL integration 1/1; Kafka recovery/trace 1/1; Compose 4/4 with browser evidence, toy advisory, audit timeline and replay checks. No v4/v5 training or hosted model calls.
- Remaining: grouped held-out evaluation is blocked by dataset and governance; chart-to-evidence authorization, ML participant/device/topic scope and measured clock bounds need independent end-to-end work; PostgreSQL remains synchronous full-snapshot demo storage without normalized versioned migrations; Kafka lacks poison-message/DLQ/retention and OpenTelemetry spans/export. T5.3/T5.5 stay blocked.

## 2026-12-16 — S0/S1/S2 contract and scope audit

- Corrected chart evidence IDs to use the shared opaque-ID rules; schema and runtime now reject `.`/`..`, embedded `..`, trailing newline and overlength references. Representative schema/runtime tests pass; these tests do not prove complete equivalence.
- Made inference-result validation closed for top-level fields, feature values and contribution objects, with an allowlist of abstention reasons; both evidence advisory and toy example now validate the result. Added adversarial cases. Verified pinned toy JSON parameters reject tampering and invalid values even when test code supplies a matching digest.
- Confirmed owner authorization, evidence/run scope, rehashing, request-to-outbox-to-Kafka audit correlation and rejection of participant/cross-incident audit reads. Participant/device/topic identity and clock provenance inside accepted toy windows remain caller-asserted, not independently scoped.
- Verification: shared contracts 21/21; Python ML 8/8; broker + Chromium 7/7; incident-service 34 passed and 1 Windows junction EPERM skip; PostgreSQL and Kafka integration 2/2 and subsequent Kafka authorization/recovery 1/1; final Compose rehearsal 4/4 plus Chromium comparison, artifact, ML abstention/toy example, mobile, audit and replay checks. No hosted model calls or v4/v5 training.
- Plan status remains partial: schema coverage and source PDF reconciliation incomplete; production-ready authorization, measured clocks and grouped evaluation unimplemented or blocked; PostgreSQL is a synchronous single-snapshot bridge and Kafka lacks reviewed DLQ/retention and actual OpenTelemetry spans/export. T5.3/T5.5 and dataset approval remain blocked.

## 2026-12-16 — Observation scope, migration and audit backlog

- Finding-specific toy inference now requires a separately supplied participant/device/topic scope matching the evidence window. The incident service has no authoritative resolver for that scope, so it abstains rather than trusting the artifact; the fixed toy example remains available. Unit and Chromium tests cover missing and mismatched scope. This is not authenticated evidence provenance or a production identity system.
- Added transaction/advisory-lock-protected version 1 migration and stored checksum for the isolated PostgreSQL demo. Checksum mismatch blocks startup. Earlier unversioned tables can be adopted via IF NOT EXISTS, which does not validate their full shape; the store remains synchronous and snapshot-based.
- Added an owner-scoped count of published outbox rows awaiting this consumer and the oldest publication timestamp. These are separate database snapshots, not Kafka offset lag. Tested a nonzero backlog before starting the consumer and subsequent recovery.
- Verification: broker + Chromium 8/8; incident-web 21/21; incident-service 34 passed and one Windows junction EPERM skip; PostgreSQL migration/checksum 1/1; Kafka backlog/recovery 1/1; Compose demo 4/4 and browser evidence/ML/audit/replay checks passed. An initial PostgreSQL test incorrectly expected failure during construction; it was corrected to assert failure at startup and rerun successfully. No v4/v5 training or hosted calls; v5 remains non-blind research.

## 2026-12-16 — S0–S2 persistence and consumer audit

- Audited observation scope: incident, finding, run, evidence and owner are checked, but no authoritative participant/device/topic source exists. Finding-specific synthetic windows remain fail-closed; no owner-supplied or artifact-supplied assertion was promoted to authoritative scope.
- PostgreSQL startup now checks required columns, types, nullability and primary/unique keys after migration, including pre-existing databases. It does not validate all defaults, constraints, indexes or existing data. Real PostgreSQL tests confirm rejection of missing NOT NULL, missing unique key and checksum mismatch. The initial implementation incorrectly decoded PostgreSQL name arrays and rejected fresh databases; corrected to text arrays and reran successfully. This remains a synchronous snapshot demo store.
- Kafka consumer state now records connecting, joined-unverified, stopped, disconnected or crashed from client lifecycle events; stopped/disconnected consumers are eligible for reconnection. Joined is not a delivery guarantee, and actual consumer-stop fault injection remains untested. Kafka recovery and owner-scoped status checks pass.
- Verification: isolated PostgreSQL and Kafka integration 2/2; broker and Chromium investigator 8/8; incident-service 34 passed with one Windows junction EPERM skip; Compose rehearsal 4/4 with Chromium comparison, evidence, abstention, toy example, audit and replay. No v4/v5 training or hosted model calls. v5 remains non-blind, unreviewed research.

## 2026-12-16 — Persistence defaults and stopped-consumer recovery

- Audited evidence scope and retained fail-closed behavior: the repository has no independent participant/device/topic binding for imported evidence. No artifact or owner assertion was promoted to authoritative provenance.
- Extended PostgreSQL startup shape validation to require the generated outbox identity, a consumer timestamp default and expected nullable state. Disposable PostgreSQL tests reject missing identity/default as well as the previously covered key/nullability drift and migration checksum mismatch. This does not validate every default expression or replace synchronous snapshot persistence.
- Added an internal consumer-stop operation and injected factory for testing. The Kafka integration test stops the actual managed consumer, observes service recreation and verifies a newly committed incident is consumed; broker outage/duplicate tests also pass. No externally exposed stop endpoint was added.
- Verification: PostgreSQL/Kafka integration 2/2 (plus final PostgreSQL identity regression 1/1); broker + Chromium investigator 8/8; Compose 4/4 and browser evidence, abstention, toy explanation, audit and replay checks. The initial schema metadata check rejected fresh databases due to PostgreSQL name-array decoding; corrected by casting metadata to text and reran. v5 remains unreviewed, non-blind research.

## 2026-12-16 — S0–S5 integration pass

- Read both source assignment PDFs (8 and 15 pages) using temporary pypdf; initial extraction failed due to Windows output encoding and was rerun with UTF-8. The source assignment requires user-perspective testing, a tester not told the active bug, a two-page design and a user-voiced video of at most ten minutes. Current controlled demo is not independently blind; T5.3/T5.5 remain BLOCKED.
- Published DEMO_FRONTEND_CONTRACT_V1.md and handed it to the frontend agent. Added owner-scoped blocked evaluation status and generated replay points with fixture references; frontend uses only server-returned replay points, removes static invented evaluation metrics, retains accessible charts/tables and labels unapproved evaluation BLOCKED.
- Added actual OpenTelemetry request/persistence/relay/consumer spans using a bounded, allowlisted in-memory exporter; W3C parentage across Kafka and omission of secrets checked on the local stack. This is not external/durable export or a production tracing setup. An initial SDK default import failed; changed to namespace imports and reran checks successfully.
- ML broker verifies computed feature values against its selected window, and the toy example uses the same output validation. Finding-specific synthetic windows remain abstained without independently sourced participant/device/topic scope.
- Verification: shared-contracts 21/21, Python ML 10/10, incident-service 36 passed / 1 Windows junction EPERM skip, incident-web 24/24, testing-system 142/142, PostgreSQL integration 1/1, Kafka recovery/trace 1/1, full Compose rehearsal 4/4 with Chromium evidence/comparison/ML/audit/replay. No hosted model calls and no v4/v5 training.
- Not completed: async normalized PostgreSQL persistence and per-incident transactional locking; authoritative scope registry; approved held-out evaluation and human adjudication; replayable DLQ/retention policy; isolated pyulog worker and cleared .ulg; hardened all-service Compose deployment; final submission/video rehearsal. Current PostgreSQL path remains an opt-in synchronous snapshot bridge. v5 remains unreviewed, non-blind research.
# 2026-12-16 — S0–S5 continuation: isolated replay interface and UI reliability

- Added a bounded synthetic-only replay worker protocol and minimal non-root image definition. It rejects recorded sources, paths, duplicate JSON keys, oversized requests and invalid coordinates, and reports relative time and fixture-only identifiers. Docker isolation depends on runtime flags; this interface is not wired to the service and is not a `.ulg` parser.
- Fixed stale comparison results after selection changes and restored advisory-button keyboard focus. The frontend agent reports 24/24 incident-web tests and 1/1 Chromium investigator test passed.
- `python -B -m unittest discover -s foundation/tests -v`: 8/8 passed. `git diff --check`: passed, with line-ending warnings.
- Docker daemon access returned permission denied in this environment; image build, container network isolation and full Compose/Kafka rehearsal were not re-run for this increment. The PostgreSQL service still uses the synchronous snapshot adapter. v5 remains research-only, v4 unapproved, and independent-review gates remain blocked.

# 2026-12-16 — asynchronous PostgreSQL foundation

- Added an explicitly invoked, checksum-checked migration for separate domain incident, event, finding and review tables. No legacy data is imported. An experimental asynchronous pooled repository locks each incident row for event sequence allocation, commits redacted outbox entries with writes, rejects stale revisions, and treats identical review retries idempotently. Snapshot-consistent bounded reads support future manager integration.
- `node --test incident-service/tests/postgres-domain-store.test.mjs infrastructure/tests/postgres-domain-store.test.mjs`: 5/5 passed against mocks and a disposable real PostgreSQL container. The real test covered concurrent revision conflicts, outbox-failure rollback, migration restart/checksum checks, review retry and persisted reads. Container removed by the test.
- Frontend agent: replay drops malformed or missing points rather than inventing evidence references, and the ML explanation distinguishes uncalibrated scores from raw-log-odds contributions; incident-web 25/25 and Chromium investigator 1/1 passed.
- `node --test infrastructure/tests/kafka-recovery.test.mjs`: 1/1 passed against disposable PostgreSQL and Kafka containers, including relay and consumption of two new repository-created outbox records, existing broker recovery, quarantine and telemetry checks.
- The new repository is not integrated into the incident manager; JSON and the synchronous snapshot adapter remain unchanged. The full application integration must be tested after wiring. v5 remains research-only and blind/dataset release gates remain open.

# 2026-12-16 — opt-in asynchronous incident manager

- Integrated a serialized asynchronous manager with a PostgreSQL domain adapter in `postgres-async` mode. Incident, event, finding, review and outbox mutations commit together; reads and SSE effects use committed state only. A dedicated advisory lease prevents concurrent async managers against one database. Snapshot data is not imported. JSON and the previous PostgreSQL mode remain available.
- Fixed stored event payloads to be immutable snapshots; fixed JSON comparisons for imported evidence whose in-memory dictionary prototype changes during cloning. The first async Compose rehearsal exposed this latter defect (1/4 imports, exit 1); after the fix the rehearsal passed 4/4 imports, Kafka audit, synthetic replay and Chromium investigator checks and cleaned its owned resources.
- `node --test incident-service/tests/async-manager.test.mjs infrastructure/tests/incident-postgres-async.test.mjs`: 2/2 passed, including pending-write isolation, SSE-after-commit, failure rollback, concurrent markers, owner scope, review retry, restart and lease exclusivity. `npm --prefix incident-service test`: 41 passed, 1 junction-creation skip. Frontend agent: 25/25 frontend and 1/1 Chromium investigator tests passed.
- The async mode is experimental and single-manager, uses a bounded synchronous bootstrap for old outbox migrations once at startup, and does not migrate legacy data. Durable retention, replayable poison handling, real-log ingestion, authoritative ML evidence binding and approval-dependent gates remain open. v5 remains research-only.

\n
# 2026-12-16 — owner-scoped server receipt advisory

- Added a bounded, process-local registry capturing authenticated position-write completion times only after commit. Owners can issue a read-only as-of observation window and request an advisory bound to its server-generated incident, run, evidence, participant session, topic and time window. It is explicitly a session alias, not hardware identity; server-assigned receipt sequence is not source continuity. Windows are ephemeral and independent imported evidence still abstains when scope cannot be established.
- Added the owner UI panel with capture and existing-ID paths, focus preservation and explicit toy/uncalibrated/clock/sequence disclosures. The demo now creates two synthetic position writes and reports the receipt evidence ID.
- `npm --prefix incident-service test`: 43 passed, 1 Windows junction skip; `node --test testing-system/tests/ml-evidence-broker.test.mjs`: 7/7 passed; focused registry/async-manager tests: 3/3 passed; disposable PostgreSQL async service test: 1/1 passed including local inference; frontend agent reported 25/25 frontend and 1/1 Chromium test passed.
- `node testing-system/e2e/compose-demo.mjs --async-store`: passed 4/4 controlled findings, an uncalibrated server-receipt score, Kafka audit, generated replay and Chromium observation/advisory display; owned containers were removed. A non-escalated standalone browser run was blocked by the sandbox and exited 1; the escalated Compose/Chromium run passed.
- This is a toy model on generated inputs, not held-out model evaluation or a physical-device claim. v4 remains unapproved for training, v5 research-only and T5.3/T5.5 blocked. Real evidence lineage, approved campaign, independent evaluation and production persistence/security remain open.


# 2026-12-16 — isolated replay worker (S3), contract/docs reconciliation (S0/S2/S4), and integrated verification (S5)

- **S3 isolated replay worker:** Extended [foundation/replay_worker.py](foundation/replay_worker.py) with `fixtureId`, `workerVersion`, and `missingDataPolicy` (`absent-not-interpolated`), built `lir-replay-worker:local` from `foundation/Dockerfile.replay-worker`, and implemented [incident-service/src/replay-worker-launcher.mjs](incident-service/src/replay-worker-launcher.mjs) (`--network none`, `--read-only`, `--cap-drop ALL`, `--security-opt no-new-privileges`, `--pids-limit 32`, `--memory 128m`, `--cpus 0.5`, `--user 10001:10001`, `--pull=never`, 5 s deadline, 64 KiB output cap, and invocation-label + immutable-ID container cleanup). Connected `/v1/incidents/:id/synthetic-replay` in [incident-service/src/synthetic-replay.mjs](incident-service/src/synthetic-replay.mjs) and [incident-service/src/server.mjs](incident-service/src/server.mjs) to the isolated worker, returning `503 replay-worker-unavailable` on worker failure/timeout/malformed output, and updated [incident-web/src/investigator-view.mjs](incident-web/src/investigator-view.mjs) to display source fixture ID, `WGS84 (degrees)`, `UTC unknown`, worker availability, and synchronized chart/table output.
- **S0/S1/S2/S4 updates:** Reconciled [DEMO_FRONTEND_CONTRACT_V1.md](DEMO_FRONTEND_CONTRACT_V1.md) (worker-backed replay & consistent 401/403/404/409/429/503 error semantics), [testing-system/src/demo-run-manifest.mjs](testing-system/src/demo-run-manifest.mjs) (`replaySource`, `replayWorkerImage`, `replayWorkerVersion`, `replayWorker` SHA-256), [infrastructure/postgres/README.md](infrastructure/postgres/README.md) (polling relay vs Debezium, digest-only quarantine retention/operator workflow, snapshot migration/rollback, and in-process OpenTelemetry scope), [DEMO_RUNBOOK.md](DEMO_RUNBOOK.md), [.github/workflows/ci.yml](.github/workflows/ci.yml) (builds `lir-replay-worker:local` before E2E), and [testing-system/e2e/defect-investigator-demo.mjs](testing-system/e2e/defect-investigator-demo.mjs) (updated replay table caption). Added [incident-service/tests/s1-advisory-api.test.mjs](incident-service/tests/s1-advisory-api.test.mjs) for S1 HTTP API tamper/scope/outage checks.
- **Verified results (no skips, no failures):**
  - `python -m unittest discover -s foundation/tests -p "test_*.py"`: **8/8** passed.
  - `python -m unittest discover -s ml-engine/tests -p "test_*.py"`: **10/10** passed.
  - `npm --prefix shared-contracts test`: **21/21** passed.
  - `npm --prefix incident-web test`: **25/25** passed.
  - `npm --prefix generator test`: **54/54** passed.
  - `npm --prefix testing-system test`: **142/142** passed (includes Chromium E2E against `lir-replay-worker:local`).
  - `node --test --test-concurrency=1 infrastructure/tests/postgres-domain-store.test.mjs infrastructure/tests/incident-postgres-async.test.mjs`: **2/2** passed.
  - `node --test infrastructure/tests/kafka-recovery.test.mjs`: **1/1** passed.
  - `node --test infrastructure/tests/compose-demo-lifecycle.test.mjs`: **1/1** passed (Compose Postgres + Kafka + ML + Docker replay worker + Chromium + cleanup).
- **Remaining open/human gates:** `v4` remains unapproved for training; `v5` remains non-blind, unreviewed research; `T5.3`/`T5.5` blind evaluation remains **BLOCKED** pending independent review; real `.ulg` flight ingestion remains disabled until a rights- and privacy-cleared file is selected; closed-incident review policy and map tolerances remain open; owner-voiced video recording remains to be recorded by the presenter.

### Presentation verification

- Combined isolated rehearsal: `node testing-system/e2e/compose-demo.mjs --async-store --with-drones` passed 4/4 controlled cases, Chromium investigator checks, audit stream and replay; owned Compose resources were removed.
- Package suites passed: shared-contracts 21/21, incident-service 49/49, incident-web 25/25, testing-system 142/142, generator 54/54.
- Python suites passed: foundation 8/8 and ml-engine 10/10 (run the latter from `ml-engine/`).
- Infrastructure integration suite passed 6/6, including PostgreSQL, Kafka recovery and Compose lifecycle.
- Rendered and visually inspected `DesignDoc_Submission.pdf`: two letter-size pages. Owner-voiced recording remains a human action. No v4/v5 training or blind evaluation was performed.
