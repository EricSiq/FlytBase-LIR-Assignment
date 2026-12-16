# P2 Dataset Lineage Audit, Triage-Label Contract (`triage-label.v1`), and `v5` Dataset Plan

**Status:** P2 in progress (16 December 2026). **Dataset promotion & model training remain BLOCKED / NOT APPROVED.**  
**Protected boundary:** `flytbase-ahc-swe-qa-hackathon/` was not modified, executed from, mounted, or targeted. Original campaigns and `v3`/`v4` derivatives were preserved read-only without overwriting or relabeling.

---

## 1. Inventory of Available Datasets & Evidence (`generator/output/`)

Inspected `generator/output/` and generator audit/gate scripts (`dataset-quality-gate.mjs`, `derive-v4.mjs`, `CAMPAIGN_42_AUDIT.md`, `DATASET_V4_REVISED_PLAN.md`):

| Dataset / Artifact | Status / Role | Verified Facts | Provenance / Unverified Gaps |
| --- | --- | --- | --- |
| `generator/output/campaign-42` | Original campaign (`labelPolicyVersion: 2`, `masterSeed: 42`) | `200` accepted runs (`120` train, `40` val, `20` `test-in-range`, `20` `test-stress`), `0` missing; `884,763` delivered, `6,643` confirmed dropped, `50,989` unknown. | Known `policy-v2` silence/unknown bug; no per-run immutable generator code digest; `plan.json` has multi-label `tags[]` (`late-subscription`, `extra-fields`, `freshness-boundary`) but **no `scenarioFamily` field**. |
| `generator/output/campaign-42-labels-v3-900ca90b-594b-4f96-ae57-98e95f72a9e4` | Policy-v3 research derivative | Replayed `200` runs with `policy-v3`; preserved `2,551` negative wall-clock differences as raw values; reclassified `9,111` of `9,123` unexplained missing events as pre-subscription backend emissions (`12` remain `unobserved-missing` in `train-110`). | Research-only; no browser/product evidence; same-host clock drift is an estimate, not a hard bound. |
| `campaign-42-stress-ext` (14), `campaign-42-stress-supplement` (1), `campaign-42-stress-supplement-2` (1) | Stress & device-removal extensions | Verified as inputs to `v4` (`14 + 1 + 1 = 16` runs; `4` include client-observed device removal). | Only `test-stress-ext-001..004` contain `unavailable` device-removal transitions. |
| `generator/output/campaign-42-v4-9326c59a-99af-42ce-a6c6-b7768067189c` | Superseded `v4` draft | Contains misclassified equal-time kick/refuse case (`DATASET_V4_REVISED_PLAN.md`). | **Do not use.** |
| `generator/output/campaign-42-v4-19bfd497-42a9-49b4-9665-02c1502a0a08` | Corrected `v4` research derivative (`labelPolicyVersion: 4`) | `216` runs (`120` train, `40` val, `20` `test-in-range`, `20` `test-stress-stronger`, `10` `test-stress-in-range`, `6` `test-stress-controls`). **Read-only checks passed:** SHA-256 integrity (`0` failures), `20` stronger stress runs, `4` unavailable runs. | **Gate verdict: `INCONCLUSIVE`** (`dataset-quality-gate.mjs` & `p2-lineage-audit.mjs`): `0/216` runs have `scenarioFamily`, `0` independent human reviews, clock drift is host estimate only, and `evaluation-private.json` lacks OS-enforced isolation. |
| `campaign-pilot-*`, `capacity-*`, `compare-*`, `evaluation-timeline-samples-*.json` | Pilot / capacity / timeline scratch outputs | Present in `generator/output/`. | Not audited as training datasets; excluded from promotion. |

---

## 2. Audit of `policy-v2` Defect & `v4` Reconstruction Limits

1. **Known `policy-v2` Defect:** Under nonzero clock uncertainty, silence handling could transition to `unknown` and fail to transition to `delayed`/`stale` when no further events arrived (affecting `7,362` unknown intervals > 3 s, max `31,493 ms`). Fixed in `policy-v3`/`v4`, **but** original `campaign-42` `v2` files were never overwritten (preserved read-only).
2. **What Can Be Reconstructed from `v4`:** All `216` per-run `.ndjson` label files, `source`/`backend`/`client` SHA-256 checksums, `clockUncertaintyMs` host-drift estimates, and `evaluation-private.json` (`seed`, `faultSchedule`, `scenarioActions`).
3. **What Cannot Be Reconstructed from `v4`:**
   - **Scenario-family lineage:** `0/216` runs record an explicit `scenarioFamily` identifier, so family-level split isolation cannot be proven retroactively.
   - **Cross-host clock bounds:** Shared-host drift (`4–8 ms` in sampled runs) is an empirical observation, not a guaranteed upper bound on real-world clock skew.
   - **Independent human & browser product evidence:** `v4` contains telemetry/reconciler transitions only—no DOM/UI observations, no video progress, and no human label adjudication.
   - **Hidden-fault separation:** `evaluation-private.json` sits in the same directory as `manifest.json`; file-mode `0o600` under the same OS user does not enforce blind separation.

---

## 3. Versioned Prediction & Labeling Contract (`triage-label.v1`)

- **Prediction Unit:** `(runId, participantId, deviceId, topic, windowEndUtcMs)` over sliding window `[windowEndUtcMs - 30000, windowEndUtcMs]`.
- **Permitted Inputs (strictly $\le \text{windowEndUtcMs}$):** Participant-visible `evidence-envelope.v1` / `telemetry-envelope.v2` observations (inter-arrival gaps, sequence continuity where established, age only when `clockUncertaintyMs` is bounded, reconnect counts/durations, missingness flags). **Strictly forbidden:** `faultKind`, `faultSchedule`, `injectorId`, `split`, `scenarioActions`, or any event with `tsUtcMs > windowEndUtcMs`.
- **Label Outcomes (Non-Circular):**
  - `positive` (`1`): Reviewer-confirmed participant-visible delivery/recovery anomaly in the window (e.g., suppressed shared marker, stale-as-live after reconnect, older position overwriting newer sequence, wrong-device attribution) verified against correlated source + service + client/browser evidence.
  - `negative` (`0`): Healthy delivery/recovery within documented behavior across source + service + client/browser evidence.
  - `unknown` (`null`): Missing source/service/client evidence, unbounded clock uncertainty (`clockUncertaintyMs === null`), or reviewer disagreement unresolved at adjudication. **Never treat missing observations as confirmed drops, and never derive ground-truth labels solely from the `5000 ms`/`15000 ms` freshness thresholds.**
- **Reviewer & Adjudication Procedure:**
  1. Two independent human reviewers inspect blinded `(source, service, browser)` timelines (with `faultSchedule`/`seed` stripped).
  2. Reviewers record `positive`, `negative`, or `unknown` plus cited `evidenceRefs`.
  3. Disagreements escalate to a third adjudicator; unresolved cases remain `unknown` and are reported separately (excluded from supervised training loss).

---

## 4. Read-Only Audit Tool & Review-Sample Gate

- **Tool:** [generator/src/p2-lineage-audit.mjs](generator/src/p2-lineage-audit.mjs) (100% read-only; never modifies dataset files).
- **Live Run on `campaign-42-v4-19bfd497-42a9-49b4-9665-02c1502a0a08`:**
  - `dataset-quality-gate.mjs` → exit `2`, `verdict: "INCONCLUSIVE"` (`3` integrity/stress/unavailable `PASS`, `4` lineage/clock/review/isolation `INCONCLUSIVE`).
  - `p2-lineage-audit.mjs` → exit `2`, `verdict: "INCONCLUSIVE"`, `totalRuns: 216`, `runsWithScenarioFamily: 0/216`, `sourceChecks: { verified: 4, mismatched: [], missing: [] }`, `evaluationMetadataCheck: "verified"` (216 evaluation seed records covered; no cross-split reuse detected in those records), `codeHashChecks: { verified: 5, drifted: [], missing: [] }`, `failures: []`, `inconclusives: ["missing-scenario-family-lineage:0/216", "independent-human-review-not-verified", "blind-evaluation-boundary-not-verified", "clock-uncertainty-is-observed-host-drift-not-hard-bound"]`. The earlier 12-run sample was removed: its original run IDs and ordering could disclose split or scenario information. The current tool returns `reviewSampleStatus: "BLOCKED-unverified-blind-boundary"`; no blinded review sample has been established.
- **Executable `triage-label.v1` & Inference Feature Contract:**
  - [shared-contracts/schemas/triage-label.v1.schema.json](shared-contracts/schemas/triage-label.v1.schema.json) and [shared-contracts/src/triage-label.mjs](shared-contracts/src/triage-label.mjs) (`validateTriageLabelV1`, `validateInferenceFeaturesV1`) enforce closed schemas, `evidenceRefs >= 1` for `positive`/`negative`, `unknownReason` for `unknown`, and reject `lastObservedAgeMs` when `clockBounded === false` or `observedSeqGapsCount` when `seqContinuityValid === false`.
- **Allowlisted Review Projection ([testing-system/src/review-projection.mjs](testing-system/src/review-projection.mjs)):**
  - `projectForReview()` uses a strict field allowlist (`seq`, `relativeOffsetMs`, `topic`, `connectionStatus`, `displayedState`, `clockUncertaintyMs`, `missingFieldsCount`), generates opaque random aliases (`runAliasId`, `participantAliasId`, `deviceAliasId`), returns `evaluatorAliasMap` in the same result object for evaluator-only handling (never forward the whole result to a reviewer), orders by `relativeOffsetMs` while preserving same-time arrival order, runs case-varied + encoded canary checks (`scanCaseVariedCanaries`), and labels every output `status: "unverified-research-fixture"` with `boundaryStatus: "BLOCKED"` (`os-level-process-sandbox-unavailable`).

---

## 5. Plan for Clean `v5` Dataset (Required Before P3 Model Promotion)

Because `v4` lacks `scenarioFamily` lineage, browser/UI observations, and human adjudication, promoting a model requires either closing those gates or generating a new **`v5` dataset**:
1. **Isolated Target & Sources:** Run only against an identified isolated loopback stack (`targetNonce` verified) using synthetic telemetry + live Chromium browser evidence (`two-browser-slice.mjs` / `incidents.mjs`), keeping `flytbase-ahc-swe-qa-hackathon/` untouched.
2. **Lineage & Split Rules:** Assign every scenario an explicit immutable `scenarioFamily` and `codeDigest` before execution. Partition **entire `scenarioFamily` + `seed` + time-window groups** strictly into `train` / `validation` / `held-out-test` (zero family overlap).
3. **Evidence Capture & Storage:** Persist `evidence-envelope.v1` + browser DOM captures into bounded, redacted run directories; store `evaluation-private.json` outside the investigator/model-readable root.
4. **Acceptance Gates:** Zero `auditDerivativeLineage` failures, `100%` `scenarioFamily` coverage, bounded `clockUncertaintyMs` checks, independent two-reviewer `triage-label.v1` sign-off, and Data Owner + Model Owner release approval.

---

## 6. Unresolved Gates & Ownership Required

- **Data Owner:** the user accepted this role for the synthetic pilot. **Model Owner / Independent Reviewer:** named assignments remain **OPEN**.
- **Dataset Promotion (`T7.3`):** **`INCONCLUSIVE` / NOT APPROVED** — do not train or certify from `v4` until `scenarioFamily` lineage, clock bounds, human review, and `T5.3` blind isolation are closed.

### Audit correction — 16 December 2026
The P2 tool now rejects malformed or duplicate run metadata and unsafe label paths, checks nested forbidden keys, and treats absent windows as insufficient evidence. A clean forbidden-key scan cannot establish participant scope or absence of hidden metadata, so it returns INCONCLUSIVE rather than PASS. Review and isolation are not verified by manifest flags. The tool audits label hashes and recorded family/split fields; it does not independently verify original lineage, source provenance, review, clocks or all possible metadata leakage. No review sample is produced until a safe projection and boundary are established.

### P2 continuation audit corrections
- Seed checks now bind evaluation records to known runs, reconcile repeated run/evaluation seeds, report coverage and flag cross-split reuse. Missing or malformed metadata and missing/drifted code are not treated as verified. Confined reads reject symlinked path components; source hashes still do not independently authenticate manifests.
- Triage schema now enforces decisive evidence, unknown reasons, safe integer times and identifier restrictions; ordering of the two times remains a runtime-only rule. The feature validator rejects unsafe counters. Schema/runtime differential fixtures are finite and require Python jsonschema.
- The review fixture preserves unknown missingness and same-time arrival order; its asserted scope is unverified. Its evaluator alias map is returned alongside the projection and must not be sent to the reviewer. No real identity binding, blinded boundary, independent review or model-ready dataset has been established.
- Before a v5 pilot, freeze task and family/split/evidence contracts, a source-to-browser capture plan, deterministic isolated target identification and safe fault controls, clock methodology, data ownership and resource budget. Before claiming blind evaluation or promoting data, independently validate identity/storage/network separation, independent adjudication, lineage and measured timing, and obtain release approval. A synthetic isolated pilot can be evaluated separately without claiming those later gates are complete.
- **Controlled v5 pilot executed (2026-12-16, non-blind research fixture)**: `V5_SYNTHETIC_PILOT_PLAN.md` was frozen and executed, and the updated launcher (`stop('output-overflow')` + `v5-pilot-validation.mjs`) was rerun via `node testing-system/e2e/v5-pilot.mjs` into `C:\Users\erics\AppData\Local\Temp\lir-v5-pilot-BsvMoG` (`pilot-ce892a8858e3ceef`, `9375 ms`, `budgetExceeded: false`), producing 16 files total (`15` listed in `integrity.json`, `0` SHA-256/byte mismatches). Observed verdicts: `healthy` -> `PASS`, `missing-marker` -> `FAIL`, `missing-evidence` -> `INCONCLUSIVE` (omitted browser B evidence, underlying capture `PASS`). `v5` remains **unreviewed-research-only** (`blindBoundary: BLOCKED`, `clockBound: unknown`), not a training dataset or release-ready campaign; `v4` remains `INCONCLUSIVE` and unapproved for training.
