# Toy ML integration foundations

Status: early S0/S1 work for [the demo delivery plan](../FOUR_ASPECT_DEMO_DELIVERY_PLAN.md). An opt-in, separate loopback inference service scores a narrow caller-asserted single-clock toy window and abstains on ordinary captured artifacts. The full feature adapter, container deployment and model release remain incomplete.

## Current interfaces

- `ml_engine.engine.extract_features()` accepts a caller-provided list of scoped records and an as-of window. It expects `runId`, `participantId`, `deviceId`, `topic`, `observedUtcMs`, `sequence` and `sequenceScope`; it supports `position`, `marker`, `message` and `video-progress`. Its clock bound and scope are caller assertions, not independently verified evidence.
- `score_window()` accepts a toy model and extracted features and returns a research-only, uncalibrated score or an abstention. Explanations use raw log-odds. The deterministic finding is separate.
- `describe_toy_model()` exposes a static offline description; it is not a persisted, signed or verified model artifact. The engine currently trains the fixed hand-created examples when the offline demo runs.
- The evidence envelope carries opaque IDs, `clockDomain`, nullable clock uncertainty, sequence scope and evidence references. It does not itself authorize access to the underlying observations. `validateInferenceFeaturesV1` supports more fields and a `connection` topic than the toy engine. The toy engine currently emits only `interArrivalP95Ms`, `observedSeqGapsCount`, `lastObservedAgeMs` and their clock/sequence indicators; its shape is not the full shared feature contract.
- Existing ID limits differ: the evidence-envelope opaque ID rules are stricter than some service/tool routes, which allow up to 80 characters. Future integration must validate against every relevant boundary, not silently truncate identifiers. Toy `rank_windows()` has a 64-character window ID limit.

## Boundary and remaining work

1. The opt-in owner-facing incident endpoint authorizes and re-hashes a finding's stored evidence, and the browser sends no arbitrary paths, raw source records or model URL. It rechecks authorization and digest after the local process returns.
2. The testing controller enforces the specific run and evidence ID. The toy adapter validates participant, device, topic and window in a closed single-clock synthetic artifact, but cannot authenticate their assertions or independently authorize each participant or device. Ordinary captured evidence still abstains.
3. A separately versioned request/response contract will define bounded windows, evidence references, missing data, cancellation, typed errors and a score-or-abstention result. Unverified clocks, missing observations or inaccessible evidence must not be turned into fabricated features. Relative replay clocks must not be passed as UTC.
4. The UI will present deterministic verdict and model advisory separately, with version, research-only and uncalibrated disclosures, evidence references and raw-log-odds contribution scale. It must not imply independent provenance or modify a finding.

The versioned toy-window and internal request schemas describe this limited fixture protocol. Full scoring integration still requires reconciling the envelope, triage-label feature contract and engine inputs; independently authorizing participant/device scope; measuring clocks where needed; and completing schema/runtime equivalence tests. The local inference service is not containerized; no persistent model artifact or approved dataset training exists. Relative fixture offsets are mapped to the engine's internal `observedUtcMs` variable only for subtraction within the asserted single clock; they are never represented as UTC outside the process.

## Baseline, 16 December 2026

Read-only environment checks: Node `v25.9.0`, npm `11.12.1`, Python `3.11.15`, Docker CLI `29.7.2`; Docker daemon access returned permission denied in the sandbox. No container isolation test was run.

Pre-edit checks: `npm --prefix shared-contracts test` 19 passed; `npm --prefix incident-web test` 21 passed; `npm --prefix incident-service test` 31 passed, 1 skipped (Windows junction creation denied); `python -B -m unittest discover -s foundation/tests -v` 4 passed. An initial `python -B -m unittest discover -s ml-engine/tests -v` from the repository root failed to import `ml_engine`; the documented command from the `ml-engine` directory passed 4 tests. These checks do not establish the complete S0 gate. Testing-system, generator, source PDFs, browser and full integration were not freshly checked for this small initialization.

The v4 dataset remains unapproved, v5 remains unreviewed research, and the independent blind-evaluation gate remains blocked. No dataset or hosted model was used by this initialization.

Post-edit: from `ml-engine/`, `python -B -m unittest discover -s tests -v` passed 5 tests; from the repository root, `python -B ml-engine/demo.py` exited 0 and displayed the toy description, extracted fixture features and advisory result.
