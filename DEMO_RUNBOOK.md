# Isolated incident demo runbook

This is a local synthetic prototype. The fleet is shared across incidents in this demo and the video is prerecorded, not a live camera. Do not use real incident data or share the owner and invite tokens. The protected `flytbase-ahc-swe-qa-hackathon/` folder is not needed.

## Prerequisites

Use PowerShell, Node.js 25, npm, FFmpeg with `libx264`, and a browser. From the repository root, install the copied runtime once with `npm --prefix generator/runtime ci`; for automated Chromium checks also run `npm --prefix generator ci` and `npx --prefix generator playwright install chromium`. FFmpeg must be on PATH. A clean source copy was tested on Windows with Node 25.9.0. GitHub Actions passed for commit `17e4c6e` on Ubuntu/Node 25; later local changes need their own CI run. Node 24.22.3 did not restrict network access under `--permission` in our reproduction, so the broker refuses to run there.

## Start and create an incident

From the repository root, run the following in terminal 1; leave it open. The service binds an OS-assigned loopback port and uses a fresh owned temporary directory.

```powershell
node incident-service/src/demo.mjs
```

The printed URL is accessible only on this machine. This is a local demonstration setup, not a production or public deployment; missing simulator or video dependencies remain visible as unavailable rather than being treated as live.

For the quickest setup, open the printed URL and use the prefilled **Crew A** participant, then select **Join Incident**. In a second browser profile or private window, open the same URL, select **Crew B**, and join. The choices share one disposable synthetic incident; **Drone operator** is a third option. Select **Manual entry** to use other credentials. The presets are available only from this explicit loopback demo launcher and are reset when it stops. The preset endpoint exposes the synthetic invite token to local clients, so use this convenience mode only for disposable demo data.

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

The command creates a fresh isolated incident on an OS-assigned loopback port, packages each case for that destination incident, verifies each case's `finding:v1` and evidence SHA-256 digests against the locally created `FINALIZED` `manifest.json`, imports them using the incident's `ownerToken`, and prints the local URL, `Incident ID`, and `Owner token` (synthetic demo only; do not share or reuse). Open the printed URL, scroll to **Investigator findings (synthetic, owner-scoped)**, paste the `Incident ID` and `Owner token`, and select **Load synthetic findings**. Imported artifacts display local byte-integrity metadata, not independently authenticated provenance, and displayed owner summaries are not checked against artifact contents. Select **Inspect evidence: `<refId>`** on any imported healthy or defect row to expand the owner-authorized, SHA-256-reverified source/service/browser observations and escaped JSON payload (`GET /v1/incidents/:incidentId/findings/:findingId/evidence/:refId`). Press `Ctrl+C` to stop the isolated server and clean up all temporary data; omit `--serve` for a non-interactive check that exits immediately after cleanup.

Under **Compare findings**, choose the PASS and FAIL results for the same requirement and select **Compare evidence**. The view reads the first imported evidence artifact for each selected finding and shows the recorded observations side by side. The two cases are separate synthetic runs; matching requirement IDs alone do not prove a matched or independently reviewed evaluation.

## Model investigation and offline fallback

For a reliable offline presentation, run `node testing-system/e2e/recorded-model-demo.mjs`. It verifies the historical synthetic GPT-OSS artifacts, shows model verdicts, tool names and evidence references, and runs the current deterministic position check. That real recording predates the broker and random case order; its manifests use an outdated requirement ID. It is neither blind nor evidence of general accuracy.

To make a new paid or free-quota API call after confirming applicable account terms, put `GROQ_API` or `GROQ_API_KEY` in the root `.env` and run `node testing-system/e2e/live-model-demo.mjs --live-synthetic-groq`. The command explicitly selects `openai/gpt-oss-120b`, submits only its built-in synthetic text fixtures, and prints the actual result, tool names, evidence references, usage and manifest location. There is no provider fallback; provider failure or abstention remains visible. It exits nonzero if either model call sequence fails or the deterministic cases fail their expected outcomes; a valid model abstention is a completed demonstration. Two cases can use up to five model calls each; account charges or rate limits may apply. The brokered child is not an OS-enforced blind boundary. No screenshots are sent by this command.
