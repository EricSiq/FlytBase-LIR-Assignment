# V5 Evaluator-Side Human Review Package & Adjudication Checklist

**Status:** Prepared independent-review packet & rubric; **no human adjudication or independent review has occurred**.  
**Governance Roles & Required Access:**
- **Data Owner (synthetic pilot):** User (accepted 16 December 2026) — authorized the bounded synthetic pilot. A v5 dataset owner and release approval must be explicitly confirmed for any later dataset (`T7.3`).
- **Model Owner:** `UNASSIGNED` — required to approve model training/promotion and co-sign `T7.3` release.
- **Independent Reviewer 1 (`T5.3`/`T5.5` & Adjudication):** `UNASSIGNED` — needs read-only access to `reviewerPacket`, `testing-system/src/docker-brokered-investigation.mjs`, `v5-clock-protocol.mjs`, and `verifyV5SyntheticManifest()` outputs; **must NOT** receive `evaluatorPrivate` (`evaluatorAliasMap`, `faultKind`, `faultSchedule`, `injectorId`, `scenarioActions`, `split`).
- **Independent Reviewer 2 (Lineage, Clock & Adjudication):** `UNASSIGNED` — needs read-only access to `reviewerPacket`, `plan.json`/`integrity.json`, and raw clock-measurement logs; **must NOT** receive `evaluatorPrivate` or Reviewer 1's labels prior to `adjudicateDisagreement()`.

## 0. Caller Assertions vs. Independent Evidence Needed
| Input / Artifact | Current Status (Caller Assertion) | Independent Evidence Needed to Validate |
| --- | --- | --- |
| `sourceEvents`, `serviceEvents`, `browserObservations` | Caller-supplied arrays in `evaluateHealthyControlFixture()` | Signed/captured raw service & browser logs with independently verified capture provenance |
| `expectedParticipantAliasIds` | Caller-supplied participant list | Incident membership/join records from `incident-service` matching the run window |
| `observedSequenceScope`, `positionSequenceScope` | Caller-declared scope strings | Service/browser instrumentation trace confirming monotonic counter origin per scope |
| `clockMeasurement` (`reported-bounded`) | Caller-reported bound (`evaluateClockMeasurement()`) | Cross-clock offset/drift measurement logs covering full `[windowStart, windowEnd]` without clock steps |
| `verifyV5SyntheticManifest()` SHA-256 digests | Local integrity check (`unauthenticated-local-integrity-only`) | Independently stored/signed manifest (`plan.json` / `integrity.json`) outside mutable local workspace |
| Container `lir.invocation` label & `.lir-invocation` | Local ownership tokens (`cleanupActualWorkerResources()`) | Host-enforced container/namespace audit & independent side-channel review (`T5.3`/`T5.5`) |

## 1. Strict Evaluator / Reviewer Separation
- **Reviewer-Visible (`reviewerPacket` from `buildAdjudicationPacket`):** Contains only `projectForReview()` allowlisted records (`seq`, `relativeOffsetMs`, `topic`, `connectionStatus`, `displayedState`, `clockUncertaintyMs`, `missingFieldsCount`), opaque aliases (`runAliasId`, `participantAliasId`, `deviceAliasId`), `correlatedSummary`, and the `triage-label.v1` rubric.
- **Evaluator-Only (`evaluatorPrivate` — NEVER send to reviewers):** `evaluatorAliasMap`, `faultKind`, `faultSchedule`, `injectorId`, `scenarioActions`, and `split`.

## 2. Independent Two-Reviewer Adjudication Checklist
1. [ ] Verify `reviewerPacket.projection` passed `projectForReview()` and `hasForbiddenKeys` returned `false`.
2. [ ] Verify expected participants are specified and independently confirm that the expected source, service and browser observations are complete for this scope. Zero reported missing or incomplete counts alone do not establish completeness. Assess duplicate and out-of-order observations; unresolved ambiguity requires `unknown`.
3. [ ] For age-sensitive freshness claims, require a cross-clock bound with a documented method and independently reviewed evidence covering the relevant domains and interval. `reported-bounded` is an unverified caller assertion and is not sufficient by itself; otherwise record `unknown`. Never derive labels from provisional `5000 ms`/`15000 ms` thresholds alone.
4. [ ] Reviewer 1 (independent human, `reviewStatus: "independent-human"`) submits `triage-label.v1` record with `>= 1` observed `evidenceRefs` for `positive`/`negative`, or `unknownReason` for `unknown`.
5. [ ] Reviewer 2 (distinct `reviewerId`, independent human) submits `triage-label.v1` record over the exact same `(runAliasId, participantAliasId, deviceAliasId, topic, windowStartUtcMs, windowEndUtcMs)` scope.
6. [ ] Run `adjudicateDisagreement([rev1, rev2], { evidenceComplete, observedEvidenceRefs })`: any scope mismatch, repeated `reviewerId`, unobserved `evidenceRef`, missing evidence, or disagreement resolves to `unknown`.

## 3. Independent Security, Lineage & Release Approval Checklists (`T5.3`/`T5.5`/`T7.3`)
- **Independent Security Review (`T5.3`/`T5.5` — currently `BLOCKED`; Reviewer: `UNASSIGNED`):**
  - [ ] Verify deployed investigator container (`--user 10001:10001`, `--read-only`, `--cap-drop=ALL`, `--network=none`, `--label lir.invocation=<id>`, minimal `/app:ro` mount) and host IPC/NDJSON broker (`testing-system/src/docker-brokered-investigation.mjs`).
  - [ ] Review invocation-scoped cleanup ownership (`cleanupActualWorkerResources()`): verify `--cidfile` immutable container ID (non-symlink regular file check; directory substitution not unlinked) + `lir.invocation` label & `.lir-invocation` regular-file token checks (`ownership-mismatch`), container rename handling (immutable ID lookup), `id=`-filtered `already-removed` races, `uncertain-daemon-error`, simultaneous `container-and-staging-cleanup-failed`, and concurrent run isolation. Note residual TOCTOU races (between container start and `--cidfile` flush, between `inspect` and `rm -f`, and between `.lir-invocation` `lstatSync`/`readFileSync` and `rmSync`) and that local labels/tokens/passing tests do **not** prove isolation.
  - [ ] Assess residual side channels (timing, container runtime/host kernel, host-side `ACTUAL_WORKER_IPC_BRIDGE`) and sign off before removing `BLOCKED`.
- **Lineage & Clock Review (`INCONCLUSIVE`; Independent Reviewers: `UNASSIGNED`):**
  - [ ] `100%` `scenarioFamily` and `split` lineage independently verified using checks shown to support `testing-system/contracts/v5-synthetic-manifest.v1.schema.json` (`validateV5SyntheticManifestSchema()`, `validateProposedV5Allocation()`, and `verifyV5SyntheticManifest()` verify local SHA-256 digests and split/seed/pilot rules on synthetic fixtures, but local hashes do not authenticate provenance or approve a dataset).
  - [ ] Confirm `pilot-only-not-train-validation-or-test` exclusion and verify that research-fixture names/outcomes (`testing-system/src/v5-family-fixtures.mjs`, `testing-system/contracts/v5-correlated-evidence.v1.schema.json`) are never treated as human labels (`provenanceStatus: "caller-asserted-unverified"` until independently reviewed).
  - [ ] Human adjudication (`triage-label.v1`) and relevant clock bounds (`evaluateClockMeasurement()` in `testing-system/src/v5-clock-protocol.mjs`) independently reviewed, or affected age-sensitive labels kept `unknown`.
- **Release Approval (`T7.3` — currently `OPEN`):**
  - [ ] Named **Model Owner** (`UNASSIGNED`) and two **Independent Reviewers** (`UNASSIGNED`) assigned and signed off.
  - [ ] **Data Owner** (user, accepted for synthetic pilot) and **Model Owner** (`UNASSIGNED`) approve `v5` dataset release.

## 4. Smallest Next Independent Increment & Decisions Needed Before Release/Promotion
- **Smallest Next Increment (completed as offline research scaffold):** `testing-system/contracts/v5-research-bundle.v1.schema.json` + `verifyAndExportV5ResearchBundle()` (`testing-system/src/v5-research-bundle.mjs`) validates manifest + bytes + correlated evidence + review projection and exports only `reviewerPacket` (`researchOnly: true`, `provenanceStatus: "unauthenticated-local-integrity-only"`, `datasetApproved: false`, `blindEvaluationStatus: "BLOCKED"`), without executing a campaign or training a model.
- **Decisions Required Before Dataset Release or Model Promotion (Human-Gated):**
  1. Explicitly confirm **dataset ownership** (User accepted Data Owner for the synthetic pilot; dataset-level ownership and release approval require explicit confirmation) and assign **Model Owner** + two **Independent Reviewers**.
  2. Data Owner freezes exact `V5_CAMPAIGN_SPEC.md` case counts, seeds, and any budget beyond the 3-case/1-worker/5-minute pilot.
  3. Independent Reviewer 1 completes `T5.3`/`T5.5` security review of the deployed container boundary and residual TOCTOU/side-channel risks (`BLOCKED` until signed off).
  4. Independent Reviewers complete lineage, clock (`v5-clock-protocol.mjs`), and two-person `triage-label.v1` adjudication before `T7.3` dataset release or P3 model training/promotion.
