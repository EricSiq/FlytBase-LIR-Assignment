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
- **Split Isolation:** Partition whole `(scenarioFamily, seed)` groups into `train`, `validation`, and `held-out-test` before execution with zero family/seed overlap across splits.
- **Pilot Exclusion:** All `pilot-only-not-train-validation-or-test` runs (`lir-v5-pilot-*`) are permanently excluded from `train`, `validation`, and `held-out-test`.

## 2. Source-to-Browser Evidence & Clock Semantics
- **Correlation:** `correlateSourceServiceBrowserEvidence()` (`testing-system/src/v5-evidence-correlation.mjs`) joins `source` (`sourceAttemptId`, `sourceSeq`, `sourceMonotonicMs`), `service` (`incidentId`, `incidentSeq`, `receivedAtUtcMs`), and `browser` (`participantAliasId`, `observedSeq`, `browserMonotonicMs`) via `eventId`.
- **Clock Domains:** Keep monotonic and wall-clock domains separate. Record `clockMethod` and `clockUncertaintyMs`. Caller-supplied bounds are labeled `reported-bounded` (not independently verified); unmeasured clocks remain `timingStatus: "unknown"` (`clockUncertaintyMs: null`), and age-sensitive labels remain `unknown`.

## 3. Safe Fault Controls, Lineage, Budgets & Stop Conditions
- **Target Guard:** Fresh per-case loopback service on OS-assigned port (`target-guard.mjs`: loopback-only, reserved ports `4000`/`4010` blocked, `timingSafeEqual` on `targetNonce`, `mode === "isolated-test"`, `syntheticOnly === true`). Wrong-nonce refusal must pass before any fault or browser action.
- **Lineage & Custody:** Record pre-run `plan.json` (`codeHashes`, `nodeVersion`, `cases`, `split`) and post-run `integrity.json` (`sha256`). Store `evaluation-private.json` and `evaluatorAliasMap` outside investigator/reviewer-readable paths. Local hashes do not provide independently authenticated provenance.
- **Stop Conditions (Fail Closed):** Target-ownership mismatch, unexpected network destination, symlink/traversal in output path, missing source/service/browser evidence (`INCONCLUSIVE`/`unknown`), resource/budget exhaustion, or unsupported isolation (`T5.3`/`T5.5` `BLOCKED`).
