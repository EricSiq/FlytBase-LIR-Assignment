# Live Incident Response and Product-Aware Testing

A local synthetic incident workspace and evidence-driven testing harness. Responders share markers and scoped messages, inspect simulated positions and recover authorized updates after reconnecting. An owner can inspect findings, compare healthy and defective cases, review evidence and record notes.

**Demo only.** No flight control, live camera, real flight-log ingestion or emergency deployment is supported. V4 is unapproved for training; v5 is research-only. Independent blind evaluation remains blocked.

## Start the integrated demo

Install Node.js 25, Python 3.11, npm, Docker with Compose, FFmpeg with libx264 and Playwright Chromium. From the repository root in PowerShell

```powershell
npm --prefix incident-service ci
npm --prefix generator ci
npm --prefix generator/runtime ci
npx --prefix generator playwright install chromium
python -m pip install -r shared-contracts/tests/requirements.txt
docker build -f foundation/Dockerfile.replay-worker -t lir-replay-worker:local foundation
node testing-system/e2e/compose-demo.mjs --async-store --serve --with-drones
```

Open the printed loopback URL. Use the private cheat sheet to join the incident and open the owner investigator view. Inspect findings, compare evidence, run the separately labeled toy advisory, inspect audit status and play generated replay. Ctrl+C stops the launcher and removes its owned resources. See [DEMO_RUNBOOK.md](DEMO_RUNBOOK.md) for the walkthrough and troubleshooting.

For a lighter JSON-only demo, run `node testing-system/e2e/defect-investigator-demo.mjs --serve`. Streaming is unavailable in that mode. For a one-shot controlled comparison, omit `--serve`.

## Architecture

- `shared-contracts/` defines versioned payloads and provisional freshness rules.
- `incident-service/` owns scoped HTTP/SSE access, incident state, findings, reviews and optional PostgreSQL/Kafka audit integration.
- `incident-web/` provides participant and owner views, evidence inspection, charts and replay controls.
- `testing-system/` runs deterministic Chromium checks and a bounded optional model investigator. Findings distinguish PASS, FAIL, INCONCLUSIVE and BLOCKED.
- `ml-engine/` provides a pinned, uncalibrated toy advisory with raw-log-odds contributions and abstention.
- `foundation/` provides synthetic replay and offline helpers. `generator/` contains the separate synthetic campaign tooling.

PostgreSQL transactions and the outbox support the opt-in async demo. Kafka delivery is at least once, with consumer deduplication. Replay uses a restricted Docker worker and relative time. Local SHA-256 checks establish byte integrity only. See [SECURITY.md](SECURITY.md) for the trust boundaries.

## Verify

```powershell
npm --prefix shared-contracts test
npm --prefix incident-service test
npm --prefix incident-web test
npm --prefix testing-system test
npm --prefix generator test
python -B -m unittest discover -s foundation/tests -v
Push-Location ml-engine
python -B -m unittest discover -s tests -v
Pop-Location
node --test --test-concurrency=1 infrastructure/tests/*.test.mjs
```

Docker, the replay image, browser and FFmpeg are required for full coverage. Check skips explicitly. Tests use synthetic data; hosted model calls are opt-in and may cost money. The offline historical model recording can be inspected with `node testing-system/e2e/recorded-model-demo.mjs`.

## Further reading

[Full-length design](DesignDoc.md), [technical decisions](DecisionsPlanned.md), [requirements register](requirements.md), [security boundaries](SECURITY.md), [PostgreSQL notes](infrastructure/postgres/README.md), [ML advisory](ml-engine/README.md) and [submission summary](SUBMISSION_DRAFT.md).
