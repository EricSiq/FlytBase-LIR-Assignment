# Isolated incident demo runbook

This is a local synthetic prototype. The fleet is shared across incidents in this demo and the video is prerecorded, not a live camera. Do not use real incident data or share the owner and invite tokens. The protected `flytbase-ahc-swe-qa-hackathon/` folder is not needed.

## Integrated Compose demo

Run `node testing-system/e2e/compose-demo.mjs --serve` with Docker Compose, installed Node dependencies, Python and Chromium available. The launcher creates a uniquely named disposable PostgreSQL and Kafka project on loopback ports, runs the four browser-generated findings, checks that the outbox drains to the durable consumer, and verifies comparison, evidence, ML abstention, toy explanation, narrow-screen comparison, audit and generated replay in Chromium. It then prints the URL and owner token. Press Ctrl+C to stop the service and remove this launcher's project and volumes. Omit `--serve` for one-shot verification and cleanup.

To exercise the experimental asynchronous PostgreSQL path, run `node testing-system/e2e/compose-demo.mjs --async-store --serve`. It is a single-manager demo implementation; it does not automatically import existing snapshot data. The default command continues to use the synchronous PostgreSQL bridge. Kafka delivery remains at-least-once, with duplicate handling by the durable consumer; this is not a global exactly-once guarantee.

The launcher requests graceful shutdown before removing its own Compose project. If the child does not exit within 30 seconds, it is forcibly terminated; in that exceptional case its temporary files may need manual cleanup. The lifecycle test exercises a normal interactive shutdown and checks the owned temporary directory is removed.

Only PostgreSQL and Kafka run in Compose; the incident service, browser and toy ML process run on the host. PostgreSQL stores a single demo snapshot, the synchronous adapter can block the service, and Kafka uses an unauthenticated local plaintext listener. Port selection has a small race before Docker binds: retry if a port collision occurs. The UI displays actual audit counts, not a guarantee of consumer health. Replay is generated data on a relative clock with unknown UTC; it is not a flight log. This is not a hardened deployment or blind evaluation. v5 remains unreviewed research and v4 remains unapproved for training.

The investigator's **Check audit stream** control also shows optional ML process and Kafka consumer lifecycle indicators. Consumer `joined-unverified` means the client reported joining its group; it does not establish continued delivery. Compare the incident's pending and consumed counts and use the toy example or evidence advisory to exercise inference. `/readyz` reports core readiness separately, so an optional component can be unavailable while the participant workflow remains ready.

The audit panel also reports published events still awaiting this consumer and their oldest publication time. Counts and timeline are separate database snapshots, so they can briefly disagree while messages are in flight; this is not Kafka partition-offset lag.

The audit panel lists up to 20 recently consumed redacted events and their locally generated W3C trace context. The same context is carried from the request into the outbox and Kafka audit record. OpenTelemetry request, persistence, relay and consumer spans are exported only to a bounded in-memory buffer; no external collector or durable span export is configured. Neither the trace context nor these spans establish independently authenticated provenance.

The default PostgreSQL demo adapter synchronously rewrites snapshots. The opt-in --async-store path uses pooled transactional domain records and a single-manager lease. Neither mode is approved for multi-user production deployment. A version-checked `incident-service` postinstall patch fixes a KafkaJS 2.2.4 empty-queue negative timer; warnings are not suppressed. Run `npm --prefix incident-service ci` with lifecycle scripts enabled (or `npm --prefix incident-service run postinstall` after an install with scripts disabled). The patch intentionally fails on unexpected dependency source or versions and must be reviewed when upgrading KafkaJS. The relay has a database idle-transaction timeout. Invalid or unrecognized broker messages are quarantined with a digest and transport metadata, then their offsets may advance; raw bytes are not retained for replay. At 1,000 quarantine records the consumer stops rather than silently discard evidence. Production retention, a replayable DLQ and complete observability remain open.

## Prerequisites

Use PowerShell, Node.js 25, npm, FFmpeg with `libx264`, and a browser. From the repository root, install the copied runtime once with `npm --prefix generator/runtime ci`; for automated Chromium checks also run `npm --prefix generator ci` and `npx --prefix generator playwright install chromium`. Schema-equivalence tests need the explicit Python dependency in `shared-contracts/tests/requirements.txt`. FFmpeg must be on PATH. A clean source copy was tested on Windows with Node 25.9.0. GitHub Actions passed for commit `17e4c6e` on Ubuntu/Node 25; later local changes need their own CI run. Node 24.22.3 did not restrict network access under `--permission` in our reproduction, so the broker refuses to run there.

## Start and create an incident

From the repository root, run the following in terminal 1; leave it open. The service binds an OS-assigned loopback port and uses a fresh owned temporary directory.

```powershell
node incident-service/src/demo.mjs
```

The printed URL is accessible only on this machine. This is a local demonstration setup, not a production or public deployment; missing simulator or video dependencies remain visible as unavailable rather than being treated as live.

For the quickest setup, open the responder intake URL and use the prefilled **Crew A** participant, then select **Join Incident**. Select **Fill participant details** to restore the selected preset after editing. In a second browser profile or private window, open the same URL, select **Crew B**, and join. The choices share one disposable synthetic incident; **Drone operator** is a third option. Select **Manual entry** to use other credentials. The presets are available only from an explicit loopback demo launcher and are reset when it stops. The preset endpoint exposes the synthetic invite token to local clients, so use this convenience mode only for disposable demo data.

In terminal 2, use the printed address. The commands below keep tokens in that terminal's memory; avoid sharing terminal output.

```powershell
$demoOrigin = 'http://127.0.0.1:REPLACE_PORT'
$demoIncident = Invoke-RestMethod -Method Post -Uri "$demoOrigin/v1/incidents" -ContentType 'application/json' -Body (@{title='Synthetic incident';ownerName='Demo owner'} | ConvertTo-Json)
$demoIncident.incidentId
$demoIncident.inviteToken
```

Open the printed address in two separate browser profiles or private windows. Join both with the incident ID and invite token, naming them Crew A and Crew B. Choose `drone-2` in both. The coordinate view should follow the selected drone; the sample video should identify itself as synthetic and prerecorded. Allow a few seconds for telemetry and video initialization.

## Demonstrate shared data and recovery

1. In browser B, use browser developer tools to switch the network offline; check the connection and telemetry show disconnected/reconnecting. Keep browser A online.
2. In browser A, enter `Demo staging area`, latitude `18.5613` and longitude `73.6944` under Shared Markers, then select Share marker. These manually entered WGS84 coordinates are synthetic; confirm the label and location before sharing.

3. In browser A, address a message to Crew B and send it. Confirm the marker is visible in A. Return B online; confirm the marker and targeted message appear, the connection recovers and the selected synthetic feed resumes. A targeted message is visible to its sender and recipient, not unrelated participants.
4. Stop terminal 1 with `quit` followed by Enter, or Ctrl+C. The owned temporary incident directory is cleaned on graceful shutdown. Start it again and create a new incident for a fresh demo; do not reuse old tokens. A forced process termination may leave temporary files behind.

## Automated repeatability check

From the repository root, run each suite independently (PowerShell):

```powershell
npm --prefix shared-contracts test
npm --prefix incident-service test
npm --prefix incident-web test
npm --prefix testing-system test
npm --prefix generator test
```

Record the pass, fail and skip counts for each suite. Chromium and FFmpeg must be available for the browser and video checks; a skipped or blocked check is not a pass. Some testing-system tests additionally require a local Docker daemon and an existing `node:22-alpine` image; they skip if unavailable. Docker is not required to run the participant demo. These suites use synthetic data and mocked model providers. The protected reference checkout is not required.

From the root, `node --test testing-system/tests/demo-flow.test.mjs` starts and closes its own isolated service and two Chromium contexts. It uses the UI to create a marker, simulates a lost response and verifies safe retry, sends a targeted message through the API, and tests reconnect and synthetic feed recovery. A skipped test does not establish success. The browser UI can also send the targeted message.

## Demonstrate defects

### Dataset-inspired demo presets

In the joined incident view, open **Prefill a synthetic demo**, choose a story, and select **Fill drafts**. Review the marker and message before sending. This fills drafts only and does not inject a fault into the incident service.

To inject a corresponding fault into a **separate isolated generator runtime**, run one of the following from the repository root (after installing generator and runtime dependencies):

```powershell
node generator/src/demo-preset.mjs delay
node generator/src/demo-preset.mjs drop
node generator/src/demo-preset.mjs kick
node generator/src/demo-preset.mjs refuse
node generator/src/demo-preset.mjs offline
node generator/src/demo-preset.mjs combined
```

The first five exercise telemetry delay, packet loss, viewer disconnect, refused reconnect and simulator outage; the sixth overlaps delay and loss. Their device settings and fault values come from the seed-42 campaign plan; timing is shortened for the demo, so these are not replays of recorded dataset runs. The command reports applied-fault evidence and validation artifacts in a temporary directory. `FINALIZED` means its implemented attempt checks passed, not that the incident UI handled the fault or that the system is robust. These runs do not control the incident demo. See the two browser defect demonstrations below for product-specific PASS/FAIL evidence. The campaign's existing policy-v2 labels contain a known defect and the v4 derivative has an inconclusive quality gate; do not use them as a correctness oracle.

From the root, run `node testing-system/e2e/defect-demo.mjs`. It creates four separate temporary loopback instances and prints each verdict, requirement, reason and path to retained synthetic browser evidence. Expected results are marker healthy `PASS`, missing-marker defect `FAIL` (FR-4.3), position healthy `PASS`, and older-position-after-reconnect defect `FAIL` (FR-2.2). It exits nonzero when a case is blocked, lacks evidence, cites the wrong requirement or disagrees with the expected verdict. The folder is in the operating system's temporary directory; save evidence elsewhere if needed before routine cleanup. These are controlled defects, not a production defect-rate measurement.

### Inspect imported defect findings in the Investigator View

To run those same four controlled healthy/defect cases and import their manifest-verified `finding:v1` results into an isolated loopback `incident-service` for inspection in `#investigator-view`:

```powershell
node testing-system/e2e/defect-investigator-demo.mjs --serve
```

The command creates a fresh isolated incident on an OS-assigned loopback port, packages each case for that destination incident, verifies each case's `finding:v1` and evidence SHA-256 digests against the locally created `FINALIZED` `manifest.json`, imports them using the incident's `ownerToken`, and prints the local URL, `Incident ID`, and `Owner token` (synthetic demo only; do not share or reuse). Open the printed URL, scroll to **Investigator findings (synthetic, owner-scoped)**, paste the `Incident ID` and `Owner token`, and select **Load synthetic findings**. Imported artifacts display local byte-integrity metadata, not independently authenticated provenance, and displayed owner summaries are not checked against artifact contents. Select **Inspect evidence: `<refId>`** on any imported healthy or defect row to expand the owner-authorized, SHA-256-reverified source/service/browser observations and escaped JSON payload (`GET /v1/incidents/:incidentId/findings/:findingId/evidence/:refId`). Use **Compare findings** to place two imported findings for the same requirement side-by-side, and open **Record human review** on any row to attach a non-destructive owner review note (`POST /v1/incidents/:incidentId/findings/:findingId/review`; not independent two-reviewer adjudication). Reviewer names are owner-supplied, and timestamps use the server clock. Failed submissions preserve the draft for retry. Press `Ctrl+C` to stop the isolated server and clean up all temporary data; omit `--serve` for a non-interactive check that exits immediately after cleanup.

Under **Compare findings**, choose the PASS and FAIL results for the same requirement and select **Compare evidence**. The view reads the first imported evidence artifact for each selected finding and shows the recorded observations side by side. The two cases are separate synthetic runs; matching requirement IDs alone do not prove a matched or independently reviewed evaluation.

Open **Finding context and reproduction** on a row to inspect its recorded scenario, run, rule, policy, observation time and reproduction text. This text comes from the submitted finding and may describe the scenario rather than provide executable reproduction steps.

The isolated defect investigator launcher also enables **Run toy example**. It runs a fixed hand-created Python fixture and shows an uncalibrated score and raw-log-odds contributions. This example is not derived from the incident or its findings; its clock bound is assumed, and finding-specific inference remains unavailable. Python must be available as `python` on PATH. If it is unavailable the findings still work.

In an expanded imported artifact, **Check ML eligibility** separately calls the scoped research advisory for that finding and evidence reference. Current browser-captured artifacts do not establish the required clock bound and participant/device observation window, so this path abstains. Even a syntactically valid `toy-observation-window` abstains in the incident service until an independent participant/device/topic scope binding is available. The controller restricts the run and evidence ID, and the service rechecks artifact integrity and authorization; local hashes do not authenticate provenance. The separate fixed toy example still shows an uncalibrated score. The demo starts a token-protected loopback Python service; it is not a container or an independently verified blind-evaluation boundary. If startup or inference fails, the advisory abstains and findings remain available.

The **Position receipt advisory** panel can capture an as-of window for an incident participant with at least two recent committed position receipts, or check an existing receipt evidence ID printed by the integrated demo. Its device ID is a local authenticated-session alias, not hardware identity; timestamps are measured after the position write commits, not at raw packet arrival, and its server-assigned sequence represents receipt order, not source continuity. Windows are process-local and non-durable. Scores are toy-trained, uncalibrated research output and can abstain; they are not deterministic findings or device assessments.

The launcher also enables **Generated synthetic replay**. Play, pause, restart and refresh invoke the isolated `lir-replay-worker:local` Python container (`docker build -f foundation/Dockerfile.replay-worker -t lir-replay-worker:local foundation`) with `--network none`, `--read-only`, `--cap-drop ALL`, `--security-opt no-new-privileges`, `--pids-limit 32`, `--memory 128m`, `--cpus 0.5`, and `--user 10001:10001` to compute generated coordinates (`WGS84` `degrees`) and relative elapsed time; this is not a flight log or live drone, and no UTC timestamp is invented. Fixture identifiers (`synthetic-replay-sample-*`) are not stored evidence artifacts. If the worker container is unavailable or times out, the endpoint returns `503 replay-worker-unavailable`. Replay state is owner-scoped, in memory and cleared when the service stops. **Check audit stream** displays persisted outbox/audit counts when the separate PostgreSQL/Kafka mode is configured; the default JSON demo reports the relay as disabled. See [PostgreSQL integration notes](infrastructure/postgres/README.md) for the opt-in setup, container settings (`no-new-privileges:true`, `mem_limit`, loopback-only ports; `incident-service`, `ml-engine`, and Chromium run on the host), and limitations.

Expanded evidence also shows a table of up to 50 recorded service events in the artifact's original order, including recorded sequence and timestamps. Missing event data is disclosed, and the raw JSON contains any additional events. This is not a synchronized cross-source timeline; clock bounds remain unverified. A review retry with an unchanged draft uses the same request ID, preventing duplicate notes if the first response was lost. Editing the draft or reloading the page creates a new request; check the saved review list before resubmitting in those cases.

## Model investigation and offline fallback

For a reliable offline presentation, run `node testing-system/e2e/recorded-model-demo.mjs`. It verifies the historical synthetic GPT-OSS artifacts, shows model verdicts, tool names and evidence references, and runs the current deterministic position check. That real recording predates the broker and random case order; its manifests use an outdated requirement ID. It is neither blind nor evidence of general accuracy.

To make a new paid or free-quota API call after confirming applicable account terms, put `GROQ_API` or `GROQ_API_KEY` in the root `.env` and run `node testing-system/e2e/live-model-demo.mjs --live-synthetic-groq`. The command explicitly selects `openai/gpt-oss-120b`, submits only its built-in synthetic text fixtures, and prints the actual result, tool names, evidence references, usage and manifest location. There is no provider fallback; provider failure or abstention remains visible. It exits nonzero if either model call sequence fails or the deterministic cases fail their expected outcomes; a valid model abstention is a completed demonstration. Two cases can use up to five model calls each; account charges or rate limits may apply. The brokered child is not an OS-enforced blind boundary. No screenshots are sent by this command.

## Presenter Flow (Investigator UI Walkthrough)

1. **Start isolated demo**: Run `node testing-system/e2e/compose-demo.mjs --serve` (with Docker/Postgres/Kafka) or `node testing-system/e2e/defect-investigator-demo.mjs --serve` (lightweight JSON store). Open the printed URL and paste the printed `Incident ID` and `Owner token` into **Investigator findings (synthetic, owner-scoped)**.
2. **Stage 1–3 (Finding → Evidence → Deterministic Verdict)**: Show the four imported synthetic findings (`PASS` vs `FAIL`) with explicit local SHA-256 integrity qualifiers (`Source: Imported test artifact` vs `Manual owner summary`). Expand **Inspect evidence** to show source/service/browser observations, escaped JSON, and **Compare findings** side-by-side.
3. **Stage 4 (ML Advisory & Contribution Chart)**: Click **Check ML eligibility** on an imported artifact to show honest abstention (`clock-and-observation-window-unverified` / `observation-scope-unverified`). Then click **Run toy example** to display the signed raw-log-odds contribution bar chart and synchronized table, explicitly noting it is an uncalibrated hand-created fixture separate from the deterministic verdict.
4. **Audit & Relative-Time Replay**: Click **Check audit stream** to show persisted/pending/consumed outbox counts (noting consumer health is not end-to-end delivery proof). Use **Generated synthetic replay** (`Play`/`Refresh`) to show server-returned discrete relative-time points and evidence references without gap interpolation (`UTC unknown`, not a flight log).
5. **Stage 5 & Evaluation Gate**: Record a non-destructive owner note under **Record human review**, then show **Evaluation & baseline comparison**: explain why held-out evaluation remains `BLOCKED` (`v4` unapproved, `v5` non-blind research, `T5.3/T5.5` isolation blocked) and select **Check evaluation status** to display the owner-scoped blocked status; no fabricated performance figures are shown.

### Single-server presentation

Run `node testing-system/e2e/compose-demo.mjs --async-store --serve --with-drones` to enable synthetic participant drone telemetry and prerecorded synthetic video alongside investigator tools. FFmpeg must be available on PATH for video generation. The terminal prints a private cheat sheet with the incident, participant invite token, owner token, participant and receipt evidence ID. Use the invite token to join the same incident in the participant form. Keep tokens out of recordings and URLs. Stop with Ctrl+C to clean up the demo resources. The lightweight `defect-investigator-demo.mjs --serve` uses JSON storage and reports streaming as disabled.

### Full local verification

Install service and generator dependencies with lifecycle scripts enabled, install the Python schema dependency, and build the replay image before testing.

```powershell
npm --prefix incident-service ci
npm --prefix generator ci
npm --prefix generator/runtime ci
npx --prefix generator playwright install chromium
python -m pip install -r shared-contracts/tests/requirements.txt
docker build -f foundation/Dockerfile.replay-worker -t lir-replay-worker:local foundation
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
node testing-system/e2e/defect-investigator-demo.mjs
node testing-system/e2e/compose-demo.mjs --async-store --with-drones
```

Docker must be running for the replay and infrastructure checks. Review skips and failures before presenting the result.
