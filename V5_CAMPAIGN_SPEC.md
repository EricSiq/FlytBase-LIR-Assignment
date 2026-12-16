# V5 Synthetic Dataset Campaign Specification (Proposed — Not Yet Executed)

**Status:** Design specification for future `v5` collection. **Not yet executed.**  
**Existing Pilot Budget:** Unchanged (`<= 3` cases, `1` worker, `<= 5 minutes` total, `90 s`/case, `100 MiB` monitored artifacts). Any larger campaign requires separate Data Owner authorization.  
**Protected Boundary:** `flytbase-ahc-swe-qa-hackathon/`, `campaign-42`, `v3`/`v4` derivatives, and ports `4000`/`4010` must never be modified, mounted, or targeted.

## 1. Frozen Task, Scenario Families & Split Rules
- **Task (`triage-label.v1`):** Classify whether a 30-second participant-visible window `[windowEndUtcMs - 30000, windowEndUtcMs]` exhibits a delivery/recovery anomaly (`positive`, `negative`, or `unknown`), using only observations at `<= windowEndUtcMs`.
- **Scenario Families (assigned before execution):**
  - `marker-reconnect-healthy-v1` (healthy control)
  - `marker-reconnect-suppression-v1` (suppressed marker for one participant after reconnect)
  - `stale-reconnect-v1` (stale data displayed as live after reconnect)
  - `older-position-reconnect-v1` (older position overwrites newer sequence after reconnect)
- **Split Isolation:** Assign each whole `scenarioFamily` to exactly one of `train`, `validation`, and `held-out-test` before execution; each seed must also occur in only one split. A `(scenarioFamily, seed)` grouping alone does not enforce family isolation.
- **Proposed Pre-Run Allocation (NOT YET AUTHORIZED OR FROZEN):**
  | Proposed Split | Proposed `scenarioFamily` | Proposed Unique Seed Range | Role |
  | --- | --- | --- | --- |
  | `train` | `marker-reconnect-healthy-v1`, `marker-reconnect-suppression-v1` | `50001..50099` | Healthy control + marker suppression |
  | `validation` | `healthy-stale-reconnect-control-v1`, `stale-reconnect-v1` | `51001..51099` | Healthy control + stale-as-live after reconnect |
  | `held-out-test` | `healthy-position-reconnect-control-v1`, `older-position-reconnect-v1` | `52001..52099` | Healthy control + older position overwrites newer |
  - **Viability Assessment:** The proposed allocation intends a healthy control and defect family per split; actual positive/negative label coverage requires successful capture and independent adjudication. Synthetic research-fixture definitions in `testing-system/src/v5-family-fixtures.mjs` (`fixtureStatus: "research-fixture-unapproved"`, `inferHumanLabelFromFamilyName: false`) now correlate structured synthetic `source`/`service`/`browser` evidence via `correlateSourceServiceBrowserEvidence()` (`eventId` join, distinct `sourceAttemptId`/`incidentId`/`participantAliasId` scopes, caller assertions explicitly tagged) and `verifyV5SyntheticManifest()` checks SHA-256 fixture digests (`provenanceStatus: "unauthenticated-local-hashes-only"`, `datasetApproved: false`). They are **not** a dataset, do not authenticate provenance, and do not imply human-adjudicated labels. Each split still covers only one defect family—so held-out evaluation tests generalization to a specific unseen defect family rather than broad real-world robustness. Exact run counts and seeds remain unapproved and unfrozen; any budget beyond the approved 3-case/1-worker/5-minute pilot requires Data Owner authorization.
- **Pilot Exclusion:** All `pilot-only-not-train-validation-or-test` runs (`lir-v5-pilot-*`) are permanently excluded from `train`, `validation`, and `held-out-test`.

## 2. Source-to-Browser Evidence & Clock Semantics
- **Correlation:** `correlateSourceServiceBrowserEvidence()` (`testing-system/src/v5-evidence-correlation.mjs`) joins `source` (`sourceAttemptId`, `sourceSeq`, `sourceMonotonicMs`), `service` (`incidentId`, `incidentSeq`, `receivedAtUtcMs`), and `browser` (`participantAliasId`, `observedSeq`, `browserMonotonicMs`) via `eventId`.
- **Fixture limitations:** Healthy-control checks require caller-supplied shared sequence scope and event correlation before comparing counters; these assertions are not independently verified. Age-sensitive freshness remains inconclusive in the fixture. Allocation validation checks a SHA-256-shaped lineage value, not the contents or authenticity of files, and does not establish dataset completeness or release approval.
- **Clock Domains:** Keep monotonic and wall-clock domains separate. Record `clockMethod` and `clockUncertaintyMs`. RTT samples alone cannot establish cross-clock offset or drift and must not be converted into a clock bound. Caller-supplied bounds are labeled `reported-bounded` (not independently verified); unmeasured clocks remain `timingStatus: "unknown"` (`clockUncertaintyMs: null`), and age-sensitive labels remain `unknown`.

## 3. Safe Fault Controls, Lineage, Budgets & Stop Conditions
- **Target Guard:** Fresh per-case loopback service on OS-assigned port (`target-guard.mjs`: loopback-only, reserved ports `4000`/`4010` blocked, `timingSafeEqual` on `targetNonce`, `mode === "isolated-test"`, `syntheticOnly === true`). Wrong-nonce refusal must pass before any fault or browser action.
- **Lineage & Custody:** Record pre-run `plan.json` (`codeHashes`, `nodeVersion`, `cases`, `split`) and post-run `integrity.json` (`sha256`). `verifyV5SyntheticManifest()` binds each planned `(split, scenarioFamily, seed)` entry 1-to-1 to its `lineageRecord` (`runId`, `codeHash`, `artifactPaths`) and `artifacts` (`runId`, `path`, `sha256`), rejecting missing, duplicate, unreferenced, cross-run-shared, or tampered records while keeping pilot-only runs excluded. Store `evaluation-private.json` and `evaluatorAliasMap` outside investigator/reviewer-readable paths. Local hashes check integrity only and do not provide independently authenticated custody or dataset approval (`provenanceStatus: "unauthenticated-local-integrity-only"`, `datasetApproved: false`).
- **Stop Conditions (Fail Closed):** Target-ownership mismatch, unexpected network destination, symlink/traversal in output path, missing source/service/browser evidence (`INCONCLUSIVE`/`unknown`), or resource/budget exhaustion. A campaign that requires a blind-evaluation claim must also stop while `T5.3`/`T5.5` remain `BLOCKED`; a separately authorized non-blind research pilot may be evaluated without claiming blindness.
