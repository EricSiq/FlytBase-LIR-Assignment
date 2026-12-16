# Frontend Decisions, Issues & Stronger-Agent Handoff

## Scope & File Ownership
All edits were strictly confined to the frontend-owned files in `AGENT_TASKS_AND_FILE_OWNERSHIP.md`:
- `incident-web/src/index.html`
- `incident-web/src/investigator-view.mjs`
- `incident-web/tests/investigator-visuals.test.mjs`
- `testing-system/tests/investigator-view-e2e.test.mjs`
- `DEMO_RUNBOOK.md`
- `FRONTEND_HANDOFF_AND_DECISIONS.md` (this log)

## Decisions Made
1. **Stage-structured Investigator Journey (`1. Finding → 2. Evidence & Integrity → 3. Deterministic Verdict → 4. ML Advisory / Abstention → 5. Human Review`)**: Added an explicit `.journey-stages` indicator and per-row stage labels inside `#investigator-table` while preserving all existing table headers, IDs, and selectors so backward compatibility and keyboard navigation remain intact.
2. **Signed Raw-Log-Odds Contribution Chart + Synchronized Table (`renderContributionChartAndTable`)**: Built a zero-dependency SVG horizontal bar chart centered at `0 (baseline)` (negative contributions extend left in `#e07a5f`, positive extend right in `#52b788`) paired with a synchronized semantic `<table>`. Missing feature values (`null`, `undefined`, non-finite) render explicitly as `Missing` rather than `0`. Used for both **Toy ML demonstration** and per-finding **Check ML eligibility** advisories, visually separated from deterministic verdict badges.
3. **Audit Pipeline & Non-Interpolated Replay Visualizations**:
   - **Audit stream**: Added `.audit-pipeline` summary tiles (`Persisted (outbox)`, `Pending`, `Consumed`, `Awaiting consumer`) alongside actual API counts and `Unavailable` fallback when `counts === null`.
   - **Synthetic replay**: Accumulated authorized server-returned samples in `state.replayHistory` (cleared on `restart` or credential/incident change) and rendered a discrete SVG scatter plot (`<circle>` markers only; **no `<polyline>` or gap interpolation**) paired with a synchronized table and explicit `relative-replay` / `UTC unknown` / `not a flight log` disclosures.
4. **Evaluation Comparison (`BLOCKED` default + Explicit Fixture Preview)**: Added `#evaluation-heading` defaulting to `Evaluation: BLOCKED` with no invented metrics. Added an opt-in **Preview engineering fixture** toggle clearly labeled `FIXTURE ONLY — NOT HELD-OUT PERFORMANCE` comparing `no-model (majority)`, `deterministic-rule`, and `toy-ml-uncalibrated` across scenario families and abstentions.

## Issues Faced & Resolved
- **Exact text matching in existing Chromium E2E test**: Initial capitalization (`Uncalibrated toy score:` and `Abstained Reason:`) broke two existing case-sensitive regex assertions in `testing-system/tests/investigator-view-e2e.test.mjs` (`/uncalibrated toy score/` and `/abstained \(clock-and-observation-window-unverified\)/`). Aligned the copy in `renderContributionChartAndTable` so both existing and new assertions pass.

## API Assumptions & Unresolved Items for Stronger Agent
1. **Evaluation Endpoint (`GET /v1/incidents/:id/evaluation` or global report)**: No backend evaluation report endpoint exists on `incident-service` yet; `investigator-view.mjs` currently renders `BLOCKED` by default and supports an explicit static engineering fixture preview (`sourceKind: 'engineering-fixture'`). If a server endpoint is added later, pass `evaluationReport: { sourceKind: 'server', baselines: [...] }` into state.
2. **Chart-Spec v1 (`shared-contracts/schemas/chart-spec.v1.schema.json`)**: `incident-service` `/synthetic-replay` currently returns single-point snapshots (`{ offsetMs, lat, lon }`) rather than `chart-spec.v1` arrays (`positionAgeMs` / `sequenceGapCount`). Frontend accumulates authorized snapshots client-side without interpolation; if `/synthetic-replay` or a new endpoint returns `chart-spec.v1`, a direct renderer can be wired without changing the chart principles.
3. **Human & Release Gates**: `v4` remains unapproved, `v5` remains non-blind research, and `T5.3/T5.5` OS-enforced isolation remains `BLOCKED`.

## Post-Integration `/ponytail-audit` Findings & Validated Fixes

1. **Must fix — Replay `points` vs `sample` fallback & dead `replayHistory` (`incident-web/src/investigator-view.mjs`)**:
   - **Issue**: `renderInvestigatorHtml` only checked `replay.data.points` (ignoring `replay.data.sample` when `points` is absent), while `replayHistory` in `createInitialInvestigatorState` / `mountInvestigatorView` was dead/unused state.
   - **Fix & Validation**: Added fallback to `replay.data.sample` (with `evidenceRef ?? 'synthetic-sample'`) when `points` is absent, and removed dead `replayHistory` state. Covered by `investigator-visuals.test.mjs`.
2. **Must fix — Replacement character (`\uFFFD`) mojibake in `renderEvaluationSection` (`incident-web/src/investigator-view.mjs`)**:
   - **Issue**: Server `Evaluation: BLOCKED` status line rendered `\uFFFD` replacement characters between `reason`, `datasetStatus`, and `blindEvaluationStatus`.
   - **Fix & Validation**: Replaced with `&middot;` and added optional `baselines` table rendering when server returns `baselines`. Verified no `\uFFFD` appears in unit or Chromium DOM tests.
3. **Should fix — SVG contribution label overlap (`incident-web/src/investigator-view.mjs`)**:
   - **Issue**: Long feature names (e.g., `observedSeqGapsCount`) with negative bars could overlap negative numeric labels when `zeroX = 240, maxBarWidth = 140`.
   - **Fix & Validation**: Adjusted chart geometry to `viewBox="0 0 540 ..."`, `zeroX = 290`, `maxBarWidth = 100`. Verified SVG + table sync in unit and Chromium tests.
4. **Should fix — Lost keyboard focus on async action buttons (`incident-web/src/investigator-view.mjs`)**:
   - **Issue**: Activating `.audit-status-btn`, `.synthetic-replay-btn`, `.eval-status-btn`, or `.toy-advisory-btn` re-rendered `container.innerHTML` without restoring focus.
   - **Fix & Validation**: Extended `render(focusTarget)` to accept CSS selector strings and restore focus to the triggering button. Verified in Chromium (`document.activeElement.className === 'eval-status-btn'`).

### Latest Validated Test Results
- `npm --prefix incident-web test`: **24/24 passed** (`0` failed, `0` skipped)
- `node --test testing-system/tests/investigator-view-e2e.test.mjs`: **1/1 passed** (`0` failed, `0` skipped, Chromium)
