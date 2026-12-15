# Isolated incident demo runbook

This is a local synthetic prototype. The fleet is shared across incidents in this demo and the video is prerecorded, not a live camera. Do not use real incident data or share the owner and invite tokens. The protected `flytbase-ahc-swe-qa-hackathon/` folder is not needed.

## Prerequisites

Use PowerShell, Node.js 25, npm, FFmpeg with `libx264`, and a browser. From the repository root, install the copied runtime once with `npm --prefix generator/runtime ci`; for automated Chromium checks also run `npm --prefix generator ci` and `npx --prefix generator playwright install chromium`. FFmpeg must be on PATH. A clean source copy was tested on Windows with Node 25.9.0. CI now targets Node 25 on Ubuntu; the updated workflow has not yet been run. Node 24.22.3 did not restrict network access under `--permission` in our reproduction, so the broker refuses to run there.

## Start and create an incident

From the repository root, run the following in terminal 1; leave it open. The service binds an OS-assigned loopback port and uses a fresh owned temporary directory.

```powershell
node --input-type=module -e "import {createIncidentServer} from './incident-service/src/server.mjs'; const s=createIncidentServer({INCIDENT_ENABLE_SYNTHETIC_DRONES:'true',INCIDENT_ENABLE_SYNTHETIC_VIDEO:'true'}); const a=await s.start(); console.log('http://'+a.host+':'+a.port); process.on('SIGINT',async()=>{await s.close();process.exit(0)});"
```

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
4. Stop terminal 1 with Ctrl+C. The owned temporary incident directory is cleaned on graceful shutdown. Start it again and create a new incident for a fresh demo; do not reuse old tokens. A forced process termination may leave temporary files behind.

## Automated repeatability check

From the root, `node --test testing-system/tests/demo-flow.test.mjs` starts and closes its own isolated service and two Chromium contexts. It uses the UI to create a marker, simulates a lost response and verifies safe retry, sends a targeted message through the API, and tests reconnect and synthetic feed recovery. A skipped test does not establish success. The browser UI can also send the targeted message.

## Demonstrate defects

From the root, run `node testing-system/e2e/defect-demo.mjs`. It creates four separate temporary loopback instances and prints each verdict, requirement, reason and path to retained synthetic browser evidence. Expected results are marker healthy `PASS`, missing-marker defect `FAIL` (FR-4.3), position healthy `PASS`, and older-position-after-reconnect defect `FAIL` (FR-2.2). It exits nonzero when a case is blocked, lacks evidence, cites the wrong requirement or disagrees with the expected verdict. The folder is in the operating system's temporary directory; save evidence elsewhere if needed before routine cleanup. These are controlled defects, not a production defect-rate measurement.

## Model investigation and offline fallback

For a reliable offline presentation, run `node testing-system/e2e/recorded-model-demo.mjs`. It verifies the historical synthetic GPT-OSS artifacts, shows model verdicts, tool names and evidence references, and runs the current deterministic position check. That real recording predates the broker and random case order; its manifests use an outdated requirement ID. It is neither blind nor evidence of general accuracy.

To make a new paid or free-quota API call after confirming applicable account terms, put `GROQ_API` or `GROQ_API_KEY` in the root `.env` and run `node testing-system/e2e/live-model-demo.mjs --live-synthetic-groq`. The command explicitly selects `openai/gpt-oss-120b`, submits only its built-in synthetic text fixtures, and prints the actual result, tool names, evidence references, usage and manifest location. There is no provider fallback; provider failure or abstention remains visible. It exits nonzero if either model call sequence fails or the deterministic cases fail their expected outcomes; a valid model abstention is a completed demonstration. Two cases can use up to five model calls each; account charges or rate limits may apply. The brokered child is not an OS-enforced blind boundary. No screenshots are sent by this command.
