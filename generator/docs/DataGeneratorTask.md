# Data generator implementation tasks and gates

This checklist records the original work breakdown. Consult [IMPLEMENTATION_AUDIT.md](IMPLEMENTATION_AUDIT.md) for current implementation and remaining release gates.

Scope: telemetry-only synthetic campaigns described in GENERATOR_PLAN.md. Preserve existing cockpit behavior. Do not publish a dataset or claim the one-hour target until all applicable gates pass.

## High-level work

- [x] Define complete versioned campaign, event, label and provenance contracts and explicit unknown states (`generator/contracts.mjs`, `protocol/src/index.ts`).
- [x] Implement complete seeded scenario planning, split assignment and quotas (`generator/planner.mjs`).
- [x] Implement isolated worker orchestration, durable attempts, recovery and bounded parallelism (`generator/worker.mjs`, `generator/ledger.mjs`, `generator/scheduler.mjs`).
- [x] Instrument source, backend and client; reconcile and label observations independently (`simulator/src/publisher.ts`, `backend/src/socket/server.ts`, `generator/client-adapter.mjs`, `generator/reconciler.mjs`).
- [x] Add readiness, intermittent health, drain, integrity and campaign acceptance gates (`generator/worker.mjs`, `generator/finalize-campaign.mjs`).
- [ ] Pilot serial and concurrent operation, measure throughput and publish only validated artifacts (`generator/pilot.mjs` implemented; full 200-run campaign & target-host pilot remain to be executed).

## Delegated implementation units

- [x] Allow injection of backend fault RNG while preserving defaults; wire `FAULT_RNG_SEED` and fault lifecycle events (`backend/src/control/faults.ts`, `backend/src/app.ts`).
- [x] Provide deterministic flight configuration and behavior with compatibility tests (`simulator/src/drone.ts`, `simulator/src/world.ts`).
- [x] Implement collection adapters and stateful labeling based on the contracts (`generator/client-adapter.mjs`, `generator/reconciler.mjs`).
- [x] Add documentation, operational scripts and integration tests (`generator/*.test.mjs`, `generator/pilot.mjs`, `generator/finalize-campaign.mjs`).

## Compliance gates

- Security: private per-worker endpoints, no secrets in artifacts, validated paths, no unsafe overwrites, and synthetic data only.
- Integrity: append-only source evidence, log-loss detection, hashes, atomic finalization and explicit invalid attempts.
- Provenance: immutable plan, code and configuration identity, seed and RNG versions, attempt history, clock uncertainty and label-policy version.
- Quality: whole-run split isolation, expected quotas, independently checked fault execution, unknown labels for insufficient evidence, and recovery checks.
- Operations: health checks observe rather than alter fault state; retries are bounded, isolated and traceable. Capacity and one-hour target require measured serial-versus-parallel evidence.
- Release: no dataset is considered complete until 200 valid runs, split coverage, integrity and isolation checks pass. This is an implementation gate, not a claim that generation has already run.
