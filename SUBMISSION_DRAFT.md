# FlytBase LIR Assignment — Submission Draft (`2026-12-15`)

> **Presentation status:** The current integrated demo uses an opt-in asynchronous PostgreSQL store, Kafka outbox and consumer, a local toy ML advisory, and a Docker-backed synthetic replay worker. v4 is unapproved for training, v5 is research-only, and T5.3/T5.5 remain blocked. Real .ulg ingestion is disabled. Verify current test counts with the commands in DEMO_RUNBOOK.md before submission.

---

## Part 1: Accessible Design Document Draft (Updated rendered submission: [`DesignDoc_Submission.pdf`](DesignDoc_Submission.pdf))

### 1. Problem, Scope & Architectural Approach
Live Incident Response (LIR) requires multiple responders to share incident state, locations, messages, and freshness cues over unreliable networks while revoking closed or unauthorized access. We preserved the starter checkout (`flytbase-ahc-swe-qa-hackathon/`) untouched and built four isolated, contract-driven packages at the workspace root:

- **`shared-contracts/`**: Versioned JSON schemas (`telemetry`, `marker`, `message`, `freshness`), `MAP_CONTRACT_V1` (`WGS84`, `4` dp, provisional unapproved `0.0005 deg` tolerance), `isMessageVisibleTo()`, and shared `computeFreshnessState()` (`5000 ms` / `15000 ms` provisional thresholds) enforcing `live`, `delayed`, `stale`, `disconnected`, and `unavailable`.
- **`incident-service/`**: Loopback-only HTTP + SSE service with OS-assigned ports, incident-scoped Bearer authorization, `POST /join` idempotency, `POST /messages` with server-side audience filtering across live SSE/reconnect/`GET /history`, ordered `seq` catch-up, closure revocation (`403 incident-closed`), and three hidden `INCIDENT_TEST_DEFECT` switches (`suppress-marker-for-part-3`, `stale-as-live-after-reconnect`, `older-position-overwrites-newer`).
- **`incident-web/`**: Responsive desktop/mobile UI rendering join state, shared markers, participant positions, `#map-panel` (`WGS84` + unapproved tolerance disclosure), `#video-panel` (real feed unavailable) plus a separate opt-in prerecorded synthetic sample with decoder progress, explicitly labeled not live, accessible `#message-form`/`#message-list` (text-only), connection status, and freshness badges.
- **`testing-system/`**: Deterministic 4-verdict (`PASS`/`FAIL`/`INCONCLUSIVE`/`BLOCKED`) Playwright + Chromium (`160.0.8195.19`) two-browser harness, SHA-256 `manifest.json` artifact store with secret redaction, 7-tool scoped controller with process-tree cancellation, and explicit `Gemini` (`gemini-3.8-flash`) / `Groq` (`openai/gpt-oss-120b` default, `qwen/qwen3.8-27b` selectable) adapters.

### 2. Agent Direction & Intentional Simplifications
- **Vertical slice & strict non-fabrication:** We prioritized end-to-end two-participant marker, position, map coordinate, text messaging, disconnect/reconnect, and closure checks with real Chromium DOM evidence before unimplemented media/map-tile features. Missing browser/timing evidence yields `INCONCLUSIVE`; missing Chromium or OS sandboxing yields `BLOCKED` — never `PASS`.
- **Simplifications made:** Single-process local JSON store (atomic rename with bounded Windows `EPERM` retry, throwing on failure rather than non-atomic overwrite), synthetic `advanceClockMs` fixture for stale-age testing (not real-world wall-clock drift), text-only messaging with client-reported receipts and explicit participant acknowledgements, without verified human identity or E2EE, coordinate-panel map view without tiles/FOV, opt-in authenticated prerecorded synthetic video with decoder progress, not an upstream live feed, and three switchable defects rather than the full 6-bug matrix.

### 3. Testing Categories, Bugs Caught & Evidence Boundaries
- **Local browser runs (Chromium `160.0.8195.19`):** Two-browser join, marker convergence, offline/online reconnect (`data-snapshot-count` render proof), closure revocation, broadcast & 1:1 message isolation (including cross-sender `clientEventId` reuse and reconnect history), `WGS84` map coordinate attribution, and controlled healthy/defect comparisons:
  1. `suppress-marker-for-part-3` → `FAIL` (`marker-missing-in-browser-B`).
  2. `stale-as-live-after-reconnect`: browser observations differ, but the current timestamp oracle returns `INCONCLUSIVE` without a measured clock bound. Earlier FAIL claims predate this correction.
  3. `older-position-overwrites-newer` → `FAIL` (`older-position-overwrote-newer` on reconnect snapshot).
- **Synthetic fixtures & offline checks:** Schema validation (`7/7`), service lifecycle/auth/restart/atomic-store/demo-launcher (27 passed; one junction test skipped in the latest sandbox run), UI render (`16/16`), `testing-system` (75 passed and 13 skipped in the latest sandbox run; 21/21 focused Chromium tests on the host, including Node `--permission` FS/network denial, `taskkill /T /F` cancellation, encoded canary scrubbing, `evaluateVideoFeedCase` `BLOCKED`/badge-only rejection, and mocked `Gemini`/`Groq` adapters), and `generator` (`50/50`).

### 4. Models, Cost, Flakiness & Next Two Weeks
- **Provider & GPT-OSS observations (authorized synthetic text-only calls):**
  - `gemini-3.8-flash` live smoke (`12:50:28Z`): `INCONCLUSIVE` (`model-timeout`, `15014 ms`, 1 request). `qwen/qwen3.8-27b` live smoke: `OK` (`378 ms`, `252` tokens, `FAIL`); pair run: `INCONCLUSIVE` (`malformed-model-response`).
  - `openai/gpt-oss-120b` live smoke: `OK` (`696 ms`, `325` tokens, `FAIL`). In the earlier **assisted** pair, GPT-OSS was instructed to call `run_deterministic_check` (`PASS`/`FAIL`, not independent detection). After removing `run_deterministic_check` from `allowedTools` (`usedDeterministicCheckCount: 0`) and adding `allowedObservationTypes`, tool descriptions, and step-budget guidance, GPT-OSS independently chose read-only tools on the marker/stale pair and matched deterministic verdicts: `PASS` (`case-1`, `3` calls, `2304 ms`, `2617` tokens) and `FAIL` (`case-2`, `4` calls, `2260 ms`, `3764` tokens); the fixed `older-position` synthetic pair subsequently returned `PASS`/`FAIL` without the deterministic tool (7 model calls, 5 tool calls). The two cases are not a blind evaluation or evidence of general model accuracy.
- **Next Two Weeks:** (1) Implement and verify the actual investigator inside an OS-enforced boundary (`T5.3`); Docker availability alone does not establish isolation; (2) Implement isolated media service + decoded-frame video checks (`T2.6`/`T4.4`), strong participant identity and full delivery guarantees (`M-6.4e`), group presets (`M-6.4c`), and `FR-1.5` vs `FR-5.2` policy; (3) Obtain owner sign-off on provisional freshness/map tolerances and expand `T6.1`/`T6.3` soak/a11y coverage.

---

## Part 2: Reproducible Demo Instructions

All commands run from `c:\Users\erics\Downloads\FlytBase` (PowerShell 5.1, Node `v25.9.0`, Chromium `160.0.8195.19` installed):

1. **Run all four package suites:**
   ```powershell
   cd shared-contracts; npm test
   cd ..\incident-service; npm test
   cd ..\incident-web; npm test
   cd ..\testing-system; npm test
   ```
   *(Report actual pass, fail and skip counts for the current environment; Chromium and junction checks may be skipped when unavailable.)*
2. **Run the two controlled defect comparisons:** From the repository root, `node testing-system/e2e/defect-demo.mjs` runs matched healthy/defect marker and participant-position cases and prints retained finding and evidence paths. These are controlled local scenarios.
3. **Show the investigation:** Use `node testing-system/e2e/recorded-model-demo.mjs` for the labeled historical offline recording and deterministic fallback. The explicitly authorized live Groq command, model limits, and applicable cost warning are in [DEMO_RUNBOOK.md](DEMO_RUNBOOK.md). Model abstentions and provider errors must be shown as they occur.

---

## Part 3: Video Script & Shot List (<= 10 Minutes, Owner's Voice, Demonstrated Behavior Only)

| Time | Shot / Screen | Talking points |
| --- | --- | --- |
| 0:00–1:00 | Problem and architecture | Explain the incident workflow and isolated synthetic scope. |
| 1:00–2:00 | Clean start | Run the isolated Compose launcher with --async-store --serve. Explain the printed credentials privately. |
| 2:00–4:00 | Participant and investigator | Show two participants, marker and position defects, evidence comparison, and non-destructive review. |
| 4:00–5:30 | Advisory | Show the deterministic verdict, honest abstention, toy contribution chart and server receipt advisory. |
| 5:30–7:00 | Audit and replay | Inspect outbox counts and play generated WGS84 replay with relative time. |
| 7:00–8:30 | Evaluation and limits | Show blocked evaluation, v4 unapproved, v5 research-only, blind review blocked and real logs disabled. |
| 8:30–9:30 | Architecture and close | Explain transaction boundaries, at-least-once delivery and remaining policy decisions. |
