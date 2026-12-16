# Two-agent delivery: tasks and file ownership

This is the coordination source of truth for parallel work on S0–S5. The requirements, technical scope and release gates remain in [FOUR_ASPECT_DEMO_DELIVERY_PLAN.md](FOUR_ASPECT_DEMO_DELIVERY_PLAN.md). This document assigns work; it does not imply any phase is complete or authorize a campaign or release.

## Working rules

- Both agents first read `HANDOFF_CONTEXT.md`, this file and the delivery plan, then inspect `git status` and relevant current code. Preserve all existing uncommitted changes and avoid the protected `flytbase-ahc-swe-qa-hackathon/`, existing campaign/v3/v4/v5 datasets, and ports 4000/4010.
- The **stronger agent is integration lead** and owns contracts, backend, ML, storage, infrastructure and final integration. The **weaker agent owns frontend presentation, UI tests and the demo runbook**.
- One owner edits a file at a time. An agent needing a change in another owner's file sends the owner the desired change and expected behavior; the owner implements it. Do not revert, overwrite or reformat the other agent's changes. Do not concurrently run commands that mutate shared dependencies or generated files.
- Agree on versioned API examples, error/abstention states, clock semantics and evidence references before frontend integration. The weaker agent may use clearly identified mock data while awaiting real endpoints; mocks must not be presented as real results.
- Each handoff states changed files, behavior, exact tests and results, skips, open risks and any requested changes to the other owner's files. The stronger agent serializes shared-file edits and runs the final integrated checks.
- Keep v5 non-blind and unreviewed research, v4 unapproved for training, and T5.3/T5.5 BLOCKED. No hosted model calls or dataset/model release without the relevant authorization. The user is Data Owner for the synthetic pilot only; Model Owner and independent reviewers remain unassigned unless the user states otherwise.

## File ownership

| Owner | Files and areas |
| --- | --- |
| Stronger agent | `shared-contracts/**`, `incident-service/**`, `ml-engine/**`, `generator/**`, `foundation/**`, `infrastructure/**`, `testing-system/src/**`, `testing-system/contracts/**`, `testing-system/e2e/**`, backend/integration tests and dependency files. |
| Weaker agent | `incident-web/src/**`, `incident-web/tests/**`, frontend-focused browser tests in `testing-system/tests/` assigned below, and `DEMO_RUNBOOK.md`. |
| Shared, serialized by stronger agent | `FOUR_ASPECT_DEMO_DELIVERY_PLAN.md`, `README.md`, `ExecutionLog.md`, this document, root configuration and final integration scripts. Weaker agent supplies proposed text or requested changes to the stronger agent. |

The weaker agent owns `testing-system/tests/investigator-view-e2e.test.mjs` and new explicitly frontend-focused browser tests. The stronger agent owns all other `testing-system/tests/**`; if either needs a change to a test owned by the other, hand it off. The stronger agent owns backend fixtures; frontend-only mocks belong under `incident-web/tests/**`.

## Stronger agent: staged tasks

1. **S0 baseline and handoff:** Reconcile current contracts, assignment PDFs, runtime availability and demo setup. Define owner-authorized API and chart/advisory/evaluation contracts; provide representative responses to the weaker agent. Gate: relevant baseline and contract checks recorded, backward compatibility and authorization preserved.
2. **S1 evidence and ML:** Implement independently sourced incident/run/evidence/participant/device/topic/window scope where supported; otherwise abstain. Complete safe model loading, bounded inference, explanations and failure handling. Gate: cross-scope, tamper, missing-clock, unavailable-service, timeout and contribution-additivity tests pass; deterministic findings remain unchanged.
3. **S1/S5 evaluation:** Prepare a reviewable campaign proposal and independent labeling process; build family-disjoint fitting, validation-only threshold selection and matched no-model/rule/ML evaluation. Gate: leakage and split checks pass. Do not run a larger campaign or present performance as validated until allocation/budget, labels and release decisions are approved; fixture outputs must be labeled as fixtures.
4. **S2 storage and streaming:** Advance from the synchronous snapshot bridge to asynchronous transactional persistence and versioned migrations; complete outbox ordering, idempotent consumer, recovery, poison handling, retention and OpenTelemetry. Gate: actual PostgreSQL/Kafka rollback, ordering, duplicate, outage/restart, poison, authorization and redaction tests pass. No global exactly-once claim.
5. **S3 interfaces and deployment:** Provide bounded generated-fixture replay with source/time/units/ref disclosures and degraded states. Prepare real-log ingestion without claiming a real flight until a specific `.ulg` is rights- and privacy-cleared. Integrate isolated startup/readiness/cleanup. Gate: scoped replay, malformed input, service failure and ownership-safe cleanup pass.
6. **S5 integration:** Integrate the weaker agent's UI using actual endpoints, run the full Compose and two-context Chromium flow, reconcile requirements and report actual results and limitations. Gate: full end-to-end checks pass; remaining human and external-data gates stay explicitly open.

## Weaker agent: staged tasks

1. **Contract-ready frontend:** Consume the agreed API examples and preserve participant/owner workflows. Gate: loading, empty, unavailable and error states; mocks are clearly labeled.
2. **Investigator journey:** Present finding → evidence → deterministic verdict → advisory/abstention → non-destructive owner review. Preserve comparison and artifact disclosures. Gate: scope changes clear stale data; content is escaped; keyboard and accessible labels work.
3. **ML visuals:** Render backend-returned feature values and signed raw-log-odds contributions as an accessible chart with an equivalent table. Show model version, evidence ref, uncalibrated status and abstention separately from the verdict. Gate: chart/table values agree, missing values remain missing and no operational confidence claim is implied.
4. **Streaming and replay visuals:** Show actual persisted/pending/consumed audit state and source-qualified relative-time replay with an equivalent accessible table. Gate: only authorized server-returned points appear; no fabricated interpolation or flight/source claims; unavailable and delayed states remain visible.
5. **Evaluation and handoff:** Build the matched-baseline comparison view using the agreed report contract; show BLOCKED when approved results are absent and clearly label engineering fixtures. Update `DEMO_RUNBOOK.md` and frontend tests. Gate: desktop/mobile and keyboard Chromium checks pass against real integrated endpoints before final handoff.

## Human decisions and release gates

- An actual v5 campaign needs a frozen allocation, case counts and budget approved before execution. Dataset release/model promotion requires named ownership, independent review, two-reviewer adjudication and release approval. Engineering fixtures cannot substitute for those gates.
- T5.3/T5.5 require independent review of the deployed investigator/evaluator boundary before a blind-evaluation claim. Synthetic demo activity remains non-blind.
- A real `.ulg` demo requires a specific rights-cleared source and privacy/location review. Otherwise show generated replay as synthetic.
- Closed-incident access and map tolerances remain undecided/unapproved; preserve current restrictions and avoid accuracy claims until resolved.

## Current worktree caution

The workspace contains extensive existing uncommitted changes and untracked files. Recent work includes a research-fixture evaluation module, local run manifest, PostgreSQL quarantine migration and newly installed pinned OpenTelemetry dependencies. Their presence alone is not evidence that integration is complete; inspect and verify them before building on them. Do not remove them as cleanup.
