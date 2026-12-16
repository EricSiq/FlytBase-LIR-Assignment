# Live Incident Response and Product-Aware Testing

This repository contains a local, synthetic multi-user incident-response prototype and a testing system that evaluates observable product behavior. Participants can share markers and scoped messages, inspect simulated drone telemetry, and recover their view after a disconnect. The tester combines deterministic checks, browser evidence, and a bounded model investigation.

The prototype is **not approved for emergency operations**. Its fleet is simulated and its video is prerecorded. Use synthetic data only.

## Reproduce the demo

The commands below use PowerShell from the repository root. The demo has been tested on Windows with Node.js 25.9.0. You need Node.js 25, npm, a browser, and FFmpeg with `libx264` on `PATH`. Automated browser checks also require Playwright Chromium. Map tiles require internet access; tile requests disclose the displayed map area to OpenStreetMap.

1. Install the isolated simulator runtime and browser-test dependencies:

   ```powershell
   npm --prefix generator/runtime ci
   npm --prefix generator ci
   npx --prefix generator playwright install chromium
   ```

2. Start the demo and leave the terminal open:

   ```powershell
   node incident-service/src/demo.mjs
   ```

   Open the printed `http://127.0.0.1:<port>` URL. The service uses an OS-assigned loopback port and disposable local storage. The synthetic quick-join credentials are available to local clients and must not be used with real incident data.

3. Join as the prefilled **Crew A**. Open the same URL in a separate browser profile or private window, select **Crew B**, and join. Select `drone-2` in both views. The map and telemetry follow the selected drone. Expand **Synthetic video sample (prerecorded)** to inspect the test footage.

4. In Crew A, share a marker with label `Demo staging area`, latitude `18.5613`, and longitude `73.6944`. Send a message addressed to Crew B and check that both views show their authorized information. To demonstrate recovery, take Crew B offline using browser developer tools, share another marker from Crew A, then bring Crew B online and check its connection and recovered view.

5. Enter `quit` in the demo terminal or press Ctrl+C. Graceful shutdown removes the demo's owned temporary data; starting again creates a fresh incident. A forced termination can leave temporary files behind.

See [DEMO_RUNBOOK.md](DEMO_RUNBOOK.md) for manual incident creation, troubleshooting, and detailed demonstrations.

### Investigator findings view (synthetic, owner-scoped)
- **Routes:** `POST /v1/incidents/:incidentId/findings` and `GET /v1/incidents/:incidentId/findings` require an active incident and the incident's `ownerToken` (`403 owner-role-required` for participant tokens, `403 cross-incident-access-denied` for other incidents).
- **UI (`#investigator-view` on `/`):** Displays synthetic `finding:v1` verdicts (`PASS`, `FAIL`, `INCONCLUSIVE`, `BLOCKED`), uncertainty, owner-submitted summaries, and inspectable imported JSON evidence. Run `node testing-system/e2e/defect-investigator-demo.mjs --serve` to import controlled demo findings into an isolated incident; select two imported findings for the same requirement to compare observations. The service stores bounded evidence bytes and rechecks local digests on read; summaries are not verified against their contents and hashes do not establish authenticated provenance. The launcher enables a separately labeled fixed toy example and an evidence-bound advisory: ordinary captured artifacts and synthetic windows without an independently supplied matching participant/device/topic scope abstain. The separate fixed toy example displays an uncalibrated score. See [DEMO_RUNBOOK.md](DEMO_RUNBOOK.md). No operational inference claim is made; `v5` remains non-blind and research-only.

## Verify and demonstrate defects

Run the package suites from the root:

```powershell
npm --prefix shared-contracts test
npm --prefix incident-service test
npm --prefix incident-web test
npm --prefix testing-system test
npm --prefix generator test
```

Browser and video checks need Chromium, loopback access, and FFmpeg. Record pass, fail, and skip counts for the environment used; a skipped or blocked check is not a pass. The suites use synthetic data and mocked model providers.

Some testing-system integration tests also use the local Docker daemon and an already available `node:22-alpine` image. They skip when that image or daemon is unavailable. Docker is optional for the participant demo; a passing container test does not establish a blind-evaluation boundary.

To reproduce the controlled browser defect demonstration:

```powershell
node testing-system/e2e/defect-demo.mjs
```

It starts four isolated instances and prints verdicts and evidence paths. The expected results are healthy marker `PASS`, missing-marker defect `FAIL` (FR-4.3), healthy position `PASS`, and older-position-after-reconnect defect `FAIL` (FR-2.2). Artifacts are written to an OS temporary directory. These controlled cases are not a production defect-rate measurement.

The participant UI can prefill six synthetic demo stories. To inject a dataset-inspired fault in the **separate generator runtime**, for example, run:

```powershell
node generator/src/demo-preset.mjs delay
```

Other choices are `drop`, `kick`, `refuse`, `offline`, and `combined`. The generator command does not inject a fault into the incident dashboard; a `FINALIZED` attempt means its implemented checks passed, not that the product recovered. For the offline model presentation, run `node testing-system/e2e/recorded-model-demo.mjs`; it is a historical recording, not a blind evaluation or accuracy estimate. Hosted model calls are optional and described in the runbook.

## Architecture

```text
Synthetic simulator ──► incident service ── HTTP / scoped event stream ──► participant UI
                              │                                           │
                        incident store                          markers, messages, map,
                                                               telemetry and sample video

Isolated scenarios ──► browser / source evidence ──► deterministic checks ──► findings
                                                   └─► bounded model investigation
```

The service owns incident membership, scoped reads and writes, ordered events, and reconnect snapshots. The incident briefing shows last-reported status and an elapsed-time estimate from the server snapshot plus the browser's local monotonic duration; during a disconnect it shows the elapsed time at the last snapshot. This is not a synchronized clock measurement. The browser retains last-known information and reports freshness per item rather than treating a connected stream as proof that all data is current. The map is a fixed-zoom view with a coordinate fallback; selected drone identity is shared with telemetry and the synthetic sample. Client receipt and participant acknowledgement are reported separately.

JSON remains the default store. An opt-in isolated PostgreSQL mode commits demo incident state and a minimal outbox together; an optional Kafka relay and idempotent audit consumer expose owner-scoped counts. This local integration is at-least-once and is not production infrastructure. See [PostgreSQL integration notes](infrastructure/postgres/README.md). The investigator demo also includes a generated synthetic replay, explicitly distinct from recorded flight data.

The testing system compares source, service, and browser observations and returns `PASS`, `FAIL`, `INCONCLUSIVE`, or `BLOCKED` according to available evidence. A permission-restricted Node child accesses scoped tools and model providers through a broker. Research tests also run the actual investigator worker and loop in a restricted Docker container with a mocked model and host-side broker. These tests are not a production deployment or an independent isolation review. Artifact manifests contain local integrity hashes, not independently authenticated provenance.

## Repository structure

| Path | Purpose |
| --- | --- |
| [`shared-contracts/`](shared-contracts/) | Versioned validation and provisional freshness rules. |
| [`incident-service/`](incident-service/) | Loopback-only incident API, persistence, scoped event stream, and synthetic sources. |
| [`incident-web/`](incident-web/) | Participant interface, map and coordinate view, messaging, telemetry, and synthetic video. |
| [`testing-system/`](testing-system/) | Isolated scenarios, browser evidence, deterministic checks, model adapters, and findings. |
| [`generator/`](generator/) | Synthetic telemetry campaign planner, workers, reconciliation, and a copied simulator runtime. |
| [`foundation/`](foundation/README.md) | Offline research primitives for scoped windows, evidence-backed chart points, relative replay timing, and unverified readiness reporting. |
| [`ml-engine/`](ml-engine/README.md) | Offline, toy-data-only explainable logistic triage prototype; not an evaluated or deployed model. |
| [`flytbase-ahc-swe-qa-hackathon/`](flytbase-ahc-swe-qa-hackathon/) | Protected reference cockpit; new components must not modify it. |

[DesignDoc.md](DesignDoc.md) describes the intended architecture and decisions; [requirements.md](requirements.md) tracks requirements and verification; [Tasks.md](Tasks.md) records remaining work. The [submission draft](SUBMISSION_DRAFT.md) summarizes the current results.

## Current limits

OS-enforced blind evaluation remains **blocked** pending independent review of the deployed investigator/evaluator boundary and its side channels. The normal brokered Node child shares an OS user with the evaluator; the separate Docker fixture exercises additional controls but does not close that gate.

The v5 three-case synthetic pilot is non-blind, unreviewed research, with no measured cross-clock bound; its pilot-only cases are excluded from training, validation and test splits. The proposed v5 campaign and human-review process are not approved or complete. The model owner and independent reviewers remain unassigned. The generator's original policy-v2 labels have a known defect, and its v4 research derivative is `INCONCLUSIVE` and unapproved for training. Local hashes are not authenticated provenance. Map tolerance and freshness thresholds remain provisional; operational identity, real feeds, field validation, accessibility and load testing remain incomplete.
