# P0 Baseline, Contract Inventory, Compatibility Design, and Threat Model

**Status:** P0 in progress (16 December 2026). This document records the fresh host baseline, the audited contract/validator inventory, the compatibility and migration design, and the P0 threat model and role responsibilities. It is not a release or a claim of operational readiness.  
**Base commit:** `1c73d6560d686c2c210528e5e57c05f7a72741ba` (with preserved user changes to `README.md`, `Tasks.md`, `ExecutionLog.md`, `HANDOFF_CONTEXT.md`, `FOUR_ASPECT_AUDIT.md`, `FOUR_ASPECT_IMPLEMENTATION_PLAN.md`).  
**Protected reference:** `flytbase-ahc-swe-qa-hackathon/` was not modified, executed from, mounted, or targeted.

---

## 1. Fresh Host Baseline (Verified 16 December 2026)

Environment: Windows, Node `v25.9.0`, Python `3.11.15`, Docker `29.7.2` (client). All 5 package suites were executed fresh on the host; every command exited `0` with zero failures, cancellations, or skips. No hosted LLM calls were made.

| Package | Command | Passed / Total | Duration (runner) |
| --- | --- | ---: | ---: |
| `shared-contracts` | `cd shared-contracts; npm test` | 7 / 7 | 104.94 ms |
| `incident-service` | `cd incident-service; npm test` | 28 / 28 | 3653.96 ms |
| `incident-web` | `cd incident-web; npm test` | 19 / 19 | 230.66 ms |
| `testing-system` | `cd testing-system; npm test` | 90 / 90 | 22994.50 ms |
| `generator` | `cd generator; npm test` | 51 / 51 | 23993.20 ms |
| **Total** | | **195 / 195** | |

**Scope caveat:** Passing these suites confirms only the exercised unit, integration, and isolated local Chromium/fixture checks in this environment. It does **not** establish `T5.3` OS-enforced blind isolation (which remains `BLOCKED`), `T4.3` approved map tolerances, `v4` dataset certification (`INCONCLUSIVE`), or production readiness.

---

## 2. Contract Audit: Schemas vs. Runtime Validators & Consumers

| Contract / Boundary | Schema / Spec | Runtime Validator & Consumers | Concrete Gaps & Provenance Semantics |
| --- | --- | --- | --- |
| **Telemetry v1** | `shared-contracts/schemas/telemetry.v1.schema.json` (`additionalProperties: false`, `required: [schemaVersion, deviceId, sourceTimestampUtcMs, position, extensions]`) | `normalizeTelemetry()` in `shared-contracts/src/validate.mjs`; consumed by `incident-service/src/drone-source.mjs` | Schema requires `schemaVersion` & `extensions` and forbids extra top-level keys; `normalizeTelemetry()` accepts top-level dynamic fields (FR-3.3) and defaults `schemaVersion` to `1`. Missing `sourceType` (`synthetic`/`recorded`/`live`), `observedAtUtcMs`, `clockUncertaintyMs`, `clockDomain`, and `relativeTimeMs`. |
| **Simulator-to-Service** | Implicit in `drone-source.mjs` | `createTelemetryAccumulator()` emits `{ schemaVersion: 1, sourceId, sourceEpoch, status, rejected, devices }`; topic items have `sourceTsUtcMs`, `observedAtUtcMs`, `sequence`, `payload` | Uses `sourceTsUtcMs` (vs. `sourceTimestampUtcMs` in `telemetry.v1`). `sourceId` restricts to `/^[a-zA-Z0-9-]{1,80}$/`; `deviceId` restricts to `/^drone-[1-8]$/`. Sequence ordering is **per `(deviceId, topic)`**, not global. Service `observedAtUtcMs` is not browser receipt time. |
| **Incident Events** | `marker.v1.schema.json`, message contract in `validate.mjs` | `validateMarkerEvent()`, `validateMessageEvent()`, `incidents.mjs` (`resolveTimestampWithUncertainty()`) | `incidents.mjs` substitutes `nowUtcMs` when `rawSourceTs` is missing and records `'source-timestamp-missing'` in `uncertainty`. History uses per-incident `seq`. |
| **Freshness v1** | `shared-contracts/schemas/freshness.v1.schema.json` (`state` enum: `live`, `delayed`, `stale`, `disconnected`, `unavailable`) | `validateFreshnessView()`, `computeFreshnessState()`, `computeSourceFreshness()`, `computeParticipantFreshness()` | `computeFreshnessState()` returns `'unknown'` on negative/skewed/invalid timestamps, but `freshness.v1.schema.json` & `validateFreshnessView()` omit `'unknown'`, forcing `computeParticipantFreshness()` to collapse `'unknown'` into `'unavailable'`. No numeric `clockUncertaintyMs` bound is currently measured or enforced. |
| **Findings & Tools** | `testing-system/contracts/finding.schema.json`, `tools.v1.json`, `budget.schema.json`, `requirement.schema.json` | `validateFinding()`, `validateBudget()`, `validateRequirement()`, `controller.mjs` | `tools.v1.json` now reports `"status": "partially-implemented-v1"`; controller handlers exist, but this does not establish every listed controller requirement. `finding.schema.json` uses ISO `date-time` for `observedAt` (unlike integer `UtcMs` in `shared-contracts`). |
| **Cross-Component IDs** | `shared-contracts` & `tools.v1.json`: `^[A-Za-z0-9._-]{1,80}$`; `finding.schema.json` refs: `1..100` | `artifact-store.mjs` (`SAFE_ID_RE`: `1..64`), `drone-source.mjs` (`sourceId`: no `.`/`_`, `1..80`), `incidents.mjs` (`1..80`) | **80 chars is not a universal invariant:** `artifact-store.mjs` rejects `runId` > 64 chars. Regex alone does **not** make IDs opaque; opacity requires cryptographic random generation (`randomBytes`) and omitting fault/split names at creation. |

### Proposed Time & Ordering Semantics (P0 Design)
1. **Separate Clocks:** Record `sourceTimestampUtcMs` (nullable if unanchored), `observedAtUtcMs` (per receiving component), `clockDomain` (`'utc-wall' | 'relative-replay' | 'unknown'`), and `clockUncertaintyMs` (`number >= 0 | null`).
2. **Never Fabricate Precision:** If a recorded flight log lacks a UTC anchor, set `sourceTimestampUtcMs: null`, `clockDomain: 'relative-replay'`, and preserve `relativeTimeMs`. Never invent a UTC timestamp or a numeric `clockUncertaintyMs` bound.
3. **Cross-Clock Age Rule (Opt-In P0 Helper):** In `computeCrossClockFreshness()`, `clockUncertaintyMs === null` yields `state: 'unknown'` (`unbounded-clock-uncertainty`). When bounded, if `[ageMs - clockUncertaintyMs, ageMs + clockUncertaintyMs]` straddles `5000 ms` or `15000 ms`, return `state: 'unknown'` (`clock-uncertainty-straddles-threshold`).
4. **Monotonic Duration:** `monotonicDurationMs` is process-local only; never subtract monotonic values across processes.

---

## 3. Compatibility & Migration Design

1. **Preserve v1 Unchanged:** `telemetry.v1.schema.json`, `marker.v1.schema.json`, `freshness.v1.schema.json`, `finding.schema.json`, `normalizeTelemetry()`, `validateMarkerEvent()`, `validateMessageEvent()`, and `validateFreshnessView()` remain intact with zero in-place field renames or breaking changes.
2. **Opt-In Versioned Envelope (`telemetry-envelope.v2.schema.json`):**
   - `adaptTelemetryV1ToEnvelopeV2(v1Record, { producerId, sourceType, observedAtUtcMs, clockDomain, clockUncertaintyMs, sequenceScope, monotonicDurationMs })` maps validated `v1` records into `schemaVersion: 2` without altering or fabricating source timestamps.
   - `validateTelemetryEnvelopeV2(raw)` enforces closed schema (`additionalProperties: false`), `sourceType` in `['synthetic', 'recorded', 'live']`, `clockDomain` in `['utc-wall', 'relative-replay', 'unknown']`, and requires `relativeTimeMs >= 0` when `clockDomain === 'relative-replay'`.
3. **Rollback / Downgrade (`downgradeEnvelopeV2ToTelemetryV1`):**
   - Maps `v2` back to `v1` **only** when the clock domain is `utc-wall`, `sourceTimestampUtcMs !== null`, and `position` (`lat`, `lon`) is present. Refuses (`cannot-downgrade-without-utc-anchor`) for relative-only recorded logs rather than fabricating UTC.
4. **Cross-Component Opaque IDs:**
   - Standardize new cross-component IDs on the **intersection** of all component constraints: `^[A-Za-z0-9._-]{1,64}$` (`CROSS_COMPONENT_ID_MAX_LEN = 64`), generated via `generateOpaqueId(prefix)` using `crypto.randomBytes(12).toString('hex')` and a fixed prefix allowlist (at most 64 characters; callers cannot encode fault/split metadata in the prefix).
5. **Tool Spec Reconciliation:** Update `testing-system/contracts/tools.v1.json` `"status"` to `"partially-implemented-v1"`: named handlers exist, but the full controller requirements need independent validation.

---

## 4. P0 Threat Model & Accountable Roles

### Role Responsibilities (Proposed — Pending Named Human Assignment)
- **Data Owner:** Authorizes data sources (`synthetic`, `recorded`, `live`), permitted uses, retention/deletion schedules, and privacy/redaction rules.
- **Model Owner:** Approves feature contracts, label rubrics, model/calibration manifests, and offline/held-out evaluation criteria.
- **Independent Reviewer:** Authors boundary/negative oracle cases without inspecting hidden fault outcomes; adjudicates labels; verifies isolation and findings.
- **Operator:** Launches an identified, isolated local stack with synthetic/authorized data and reports environment failures (`BLOCKED`/`INCONCLUSIVE`) without bypassing gates.

### Trust Boundaries, Controls & Unresolved Decisions

| Threat / Boundary | Implemented Controls (Current) | Proposed Controls (P1+) | Status / Unresolved |
| --- | --- | --- | --- |
| **Incident & Audience Access** | Server-side token auth, `assertIncidentScope()`, `isMessageVisibleTo()`, closure revocation (`403 incident-closed`), idempotent join deduplication | Short-lived signed sessions, persistent join-retry store, TLS | `FR-1.5`/`M-6.7e` vs. `FR-5.2` post-closure reviewer access policy remains **UNDECIDED**. |
| **Hidden-Fault / Blind Evaluation** | Brokered Node `--permission` child (`brokered-investigation.mjs`), randomized case aliases, `scanForLeakage()` canary checks | Distinct OS/container UID (`10002` vs `10001`), `internal: true` network, no workspace/env mounts | `T5.3`/`T5.5` OS-enforced blind boundary remains **BLOCKED**. |
| **Untrusted Inputs & Parsers** | Strict closed schemas, `normalizeTelemetry` prototype-pollution guard (`UNSAFE_KEYS`), bounded `MAX_LINE_BYTES` | Sandboxed `pyulog` worker (`read_only`, `cap_drop: ALL`, memory/CPU/file limits) | Real `.ulg` parser not yet implemented (P6). |
| **Evidence Provenance & Redaction** | Bounded `artifact-store.mjs` (`wx` overwrite guard, symlink check, `SECRET_KEY_RE` + `Bearer` redaction, local SHA-256 `manifest.json`) | Deep string PII/secret scrubbing, PostgreSQL + Transactional Outbox + Kafka, separate manifest digest custody | Local hashes are integrity metadata, not tamper-proof custody. |
| **Clock & Source Provenance** | `computeFreshnessState` returns `unknown` on future/negative timestamps; `drone-source.mjs` isolates `synthetic-world.ts` | `telemetry-envelope.v2` (`sourceType`, `clockDomain`, `clockUncertaintyMs`), `T4.3` approved map tolerances | `T4.3` map tolerances and clock bounds remain **UNAPPROVED**. |
| **Dataset & Hosted Models** | `provider-config.mjs` explicit selection (no fallback), bounded budgets in `controller.mjs` | `T7.3` grouped-split lineage & human label review before any training | `campaign-42-v4` quality gate remains **INCONCLUSIVE**; do not train/certify from it. |

---

## 5. P0 Contract Implementation & Verification Record (16 December 2026)

### Implemented P0 Contract Additions (Backward-Compatible / Opt-In)
- [shared-contracts/schemas/telemetry-envelope.v2.schema.json](shared-contracts/schemas/telemetry-envelope.v2.schema.json): Closed v2 envelope schema (`additionalProperties: false`) separating `sourceTimestampUtcMs` (nullable for relative-replay logs), `relativeTimeMs`, `observedAtUtcMs`, `clockDomain` (`utc-wall` / `relative-replay` / `unknown`), `clockUncertaintyMs` (nullable, non-negative), `monotonicDurationMs` (process-local only), `sourceType` (`synthetic` / `recorded` / `live`), and `sequenceScope`.
- [shared-contracts/src/envelope.mjs](shared-contracts/src/envelope.mjs): Opt-in `validateTelemetryEnvelopeV2()`, `adaptTelemetryV1ToEnvelopeV2()`, rollback `downgradeEnvelopeV2ToTelemetryV1()` (refuses UTC fabrication when `sourceTimestampUtcMs === null`), `computeCrossClockFreshness()` (returns `unknown` when `clockUncertaintyMs === null` or straddles `5000 ms`/`15000 ms`), `isValidOpaqueId()` (`^[A-Za-z0-9._-]{1,64}$`), and `generateOpaqueId()` (`crypto.randomBytes(12)`).
- [testing-system/contracts/tools.v1.json](testing-system/contracts/tools.v1.json): Reconciled `"status"` to `"partially-implemented-v1"`: named handlers exist, but the full controller requirements need independent validation.
- Golden valid/invalid and cross-component tests: [shared-contracts/tests/p0-envelope.test.mjs](shared-contracts/tests/p0-envelope.test.mjs) (`6/6` passed) and [testing-system/tests/p0-contract-reconcile.test.mjs](testing-system/tests/p0-contract-reconcile.test.mjs) (`2/2` passed).

### Post-Edit Verification Commands & Outcomes
- `cd shared-contracts; node --test tests/p0-envelope.test.mjs` → exit `0`, **6/6 passed** (`112.69 ms`).
- `cd shared-contracts; npm test` → exit `0`, **13/13 passed** (`115.15 ms`).
- `cd incident-service; npm test` → exit `0`, **28/28 passed** (`3677.44 ms`).
- `cd incident-web; npm test` → exit `0`, **19/19 passed** (`222.85 ms`).
- `cd testing-system; node --test tests/p0-contract-reconcile.test.mjs` → exit `0`, **2/2 passed** (`114.19 ms`).
- `cd testing-system; npm test` → exit `0`, **92/92 passed** (`19262.96 ms`).
- `cd generator; npm test` → exit `0`, **51/51 passed** (`23993.20 ms`, baseline run; no generator files modified).

### P0 Gate Status & Remaining Open Items
- **P0 Gate:** **OPEN pending human/independent review** of the compatibility design, threat model, and named role assignments (`data owner`, `model owner`, `independent reviewer`, `operator`).
- **Carried-forward blockers/open decisions:** `T5.3`/`T5.5` OS-enforced blind boundary (`BLOCKED`), `T4.3` map tolerances (`UNAPPROVED`), `FR-1.5` vs `FR-5.2` closed-incident review policy (`UNDECIDED`), and `campaign-42-v4` dataset gate (`INCONCLUSIVE`). P1 has not been started.

### Follow-up audit corrections
- Preserved existing v1 UTC values during adaptation; downgrade now refuses non-UTC clock domains even when a timestamp is present. V2 rejects extra position fields and path-like IDs; ID generation uses fixed prefixes. Schema constraints now describe clock-domain requirements and safe integer limits. The tools status is partial rather than claiming every controller requirement is implemented.
- `npm --prefix shared-contracts test`: 13 passed, 0 failed/skipped; `node --test testing-system/tests/p0-contract-reconcile.test.mjs`: 2 passed, 0 failed/skipped. These focused checks do not establish full schema/runtime equivalence or the blind boundary.

### Schema/runtime differential verification
- `python testing-system/tests/p0-schema-equivalence.py` (Python `jsonschema` Draft 2020-12 required) compares the new v2 envelope and all seven tool argument schemas against runtime validators over shared JSON inputs. The current corpus includes missing/extra fields, type and boundary variants, Unicode, nested fields, clock domains and tool arguments. Authorization, time-window ordering and other context-sensitive controller checks are intentionally separate from argument-schema validation.
- V2 now counts Unicode code points as JSON Schema does; legacy v1 normalization still counts UTF-16 code units, so some valid v2 extension strings cannot be downgraded and are rejected rather than truncated. IDs reject trailing newlines; tool window timestamps are safe integers in both schema and runtime. A finite differential corpus is regression evidence, not a mathematical proof for all JSON inputs or verification of unrelated legacy contracts.

### Legacy schema audit follow-up
- Compared marker, freshness, requirement, finding and budget schemas against their validators, and checked telemetry v1 normalized outputs against its schema. Corrected extra marker geometry acceptance, safe integer timestamp schema bounds, trailing-newline IDs, Unicode lengths and strict calendar/date-time validation. Telemetry input intentionally remains more permissive than its normalized output schema.
- `python testing-system/tests/legacy-schema-audit.py`: 577 cases; `python testing-system/tests/p0-schema-equivalence.py`: 181 envelope and 209 tool cases. Host suites: shared 13/13, service 28/28, web 19/19, testing-system 92/92; newly added regression separately 1/1. All zero failed/skipped. Differential scripts require Python jsonschema; the legacy script uses an explicit Python datetime checker because the installed jsonschema lacks a date-time format checker. The runtime date-time subset rejects leap-second values; complete RFC 3339 format equivalence is not established. Finite cases do not prove all-input equivalence.
