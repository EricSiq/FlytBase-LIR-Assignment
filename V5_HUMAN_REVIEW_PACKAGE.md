# V5 Evaluator-Side Human Review Package & Adjudication Checklist

**Status:** Prepared template/rubric; **no human adjudication has occurred**.  
**Governance Roles:**
- **Data Owner (synthetic pilot):** User (accepted 16 December 2026)
- **Model Owner:** UNASSIGNED
- **Independent Reviewers (2 required):** UNASSIGNED

## 1. Strict Evaluator / Reviewer Separation
- **Reviewer-Visible (`reviewerPacket` from `buildAdjudicationPacket`):** Contains only `projectForReview()` allowlisted records (`seq`, `relativeOffsetMs`, `topic`, `connectionStatus`, `displayedState`, `clockUncertaintyMs`, `missingFieldsCount`), opaque aliases (`runAliasId`, `participantAliasId`, `deviceAliasId`), `correlatedSummary`, and the `triage-label.v1` rubric.
- **Evaluator-Only (`evaluatorPrivate` — NEVER send to reviewers):** `evaluatorAliasMap`, `faultKind`, `faultSchedule`, `injectorId`, `scenarioActions`, and `split`.

## 2. Independent Two-Reviewer Adjudication Checklist
1. [ ] Verify `reviewerPacket.projection` passed `projectForReview()` and `hasForbiddenKeys` returned `false`.
2. [ ] Verify `correlatedSummary.missingObservationsCount === 0` and `incompleteObservationsCount === 0` before allowing a `positive` or `negative` label (otherwise record `unknown`).
3. [ ] Verify `timingStatus` is not `unknown` for any age-sensitive freshness claim (never derive labels from provisional `5000 ms`/`15000 ms` thresholds alone).
4. [ ] Reviewer 1 (independent human, `reviewStatus: "independent-human"`) submits `triage-label.v1` record with `>= 1` observed `evidenceRefs` for `positive`/`negative`, or `unknownReason` for `unknown`.
5. [ ] Reviewer 2 (distinct `reviewerId`, independent human) submits `triage-label.v1` record over the exact same `(runAliasId, participantAliasId, deviceAliasId, topic, windowStartUtcMs, windowEndUtcMs)` scope.
6. [ ] Run `adjudicateDisagreement([rev1, rev2], { evidenceComplete, observedEvidenceRefs })`: any scope mismatch, repeated `reviewerId`, unobserved `evidenceRef`, missing evidence, or disagreement resolves to `unknown`.

## 3. Release Approval Gate (`T7.3`)
- [ ] `T5.3`/`T5.5` investigator/evaluator boundary independently reviewed (`BLOCKED` → `PASS`).
- [ ] `100%` `scenarioFamily` and `split` lineage verified (`p2-lineage-audit.mjs`).
- [ ] Named **Model Owner** and two **Independent Reviewers** assigned and signed off.
- [ ] **Data Owner** approves `v5` dataset release.
