# Telemetry Dataset Generator

Self-contained synthetic telemetry campaign planner, isolated worker orchestrator, stream reconciler, and freshness oracle for the FlytBase Live Incident Response cockpit.

## Structure

- `src/`: Implementation modules and CLIs
  - `contracts.mjs` — Versioned schemas, identity keys, path-traversal guard, `BoundedNdjsonWriter`
  - `planner.mjs` / `create-plan.mjs` — Seeded 200-run quota planner and `validatePlan()`
  - `client-adapter.mjs` — Non-intrusive Socket.IO client observation adapter
  - `freshness.mjs` / `reconciler.mjs` — Offline stream reconciler and stateful freshness labeler
  - `worker.mjs` — Isolated worker (`STARTING` → `READY` → `RECORDING` → `DRAINING` → `VALIDATING` → `FINALIZED`)
  - `ledger.mjs` / `scheduler.mjs` — Append-only durable ledger, bounded retries, parallel worker pool
  - `finalize-campaign.mjs` / `pilot.mjs` — Checksum verifier, `dataset-manifest.json` builder, pilot CLI
- `tests/`: Focused unit and isolated E2E tests (`*.test.mjs`)
- `docs/`: [GENERATOR_PLAN.md](docs/GENERATOR_PLAN.md), [GENERATOR_HANDOFF.md](docs/GENERATOR_HANDOFF.md), [DataGeneratorTask.md](docs/DataGeneratorTask.md)

## Commands

```bash
# Install standalone generator dependencies (socket.io-client, socket.io)
npm install

# Run all generator unit + isolated worker E2E tests
npm test

# Generate an immutable 200-run plan
node src/create-plan.mjs 42 plan.json

# Run a 2-worker pilot (15s runs); optionally set FLYTBASE_REPO_ROOT if moved
node src/pilot.mjs pilot 42 2 15

# Run a full-duration high-load pilot (8 concurrent workers)
node src/pilot.mjs capacity 46 8
```

Outputs are written under `generator/output`, not the starter repository. The default runtime is the separate `runtime/` snapshot, containing the instrumented source and its own dependency lockfile; see `runtime/ORIGIN.json`. Install runtime dependencies with `npm install --omit=dev --ignore-scripts` in that directory. The runtime snapshot does not update automatically when the starter repository changes. The optional `FLYTBASE_REPO_ROOT` must reference a compatible instrumented runtime supporting dynamic port reporting. Services and a local forwarding proxy bind to loopback and use OS-assigned ports, kept bound throughout use. The per-campaign lock is exclusive and deliberately does not remove stale locks automatically: after an unclean shutdown, verify the owning controller is no longer running before removing its lock.

Each attempt records a runtime source and lockfile digest before and after execution. The clock check compares each process's wall-clock progress against its own monotonic clock; the resulting observed drift plus 2 ms is a provisional same-host uncertainty estimate, not a measured bound on absolute UTC accuracy or arbitrary timestamping delays. Runs with insufficient samples or estimates over 50 ms are rejected. Validation checks identities, sequences, subscriptions, command acknowledgements, fault activation and end-of-run reconnection. It does not yet prove every flight trajectory, per-client freshness label, fault-free tail, or complete cross-process log integrity.

Dataset status: `campaign` mode is enabled, and the existing `output/campaign-42` has 200 accepted runs. The corrected `output/campaign-42-v4-19bfd497-42a9-49b4-9665-02c1502a0a08` research derivative includes 16 added holdouts; its quality gate remains `INCONCLUSIVE` and it is **not approved for training**. An earlier v4 draft miscounted an equal-time kick and must not be used as a 20-run stress set. The original policy-v2 labels contain a confirmed defect. See the [revised plan and verification status](docs/DATASET_V4_REVISED_PLAN.md) and [campaign data audit](docs/CAMPAIGN_42_AUDIT.md). `FINALIZED` means implemented attempt checks passed, not that every release gate is satisfied. The `compare` mode has been exercised with 30-second scenarios, not a controlled full-duration benchmark.

The separate v5 work currently consists of a small non-blind, unreviewed synthetic pilot and research fixtures, not a released or approved training dataset. A proposed future campaign requires defensible lineage, timing and human adjudication, with independent review of any claimed blind boundary. Existing campaign and derivative directories should be preserved; do not modify them to make a gate appear to pass. Whether Docker-specific tests run depends on the local daemon and image availability.
