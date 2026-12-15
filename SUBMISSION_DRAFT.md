# FlytBase LIR Assignment — Submission Draft (`2026-12-15`)

> **Verification notice (15 December 2026):** Latest audit: contracts 7/7; service 27 passed with one junction check skipped; web 16/16; testing system 75 passed with 13 browser checks skipped in the sandbox, followed by 21/21 focused host Chromium checks. Generator 50/50 is from the preceding audit. The submission still needs human review. OS-enforced blind evaluation remains **BLOCKED**. Drone data and video are synthetic; the prerecorded video sample is not an upstream live camera. Map accuracy, approved tolerances, identity assurance, post-closure reviewer policy, broad accessibility and load coverage remain open.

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

| Time | Shot / Screen | Talking Points (Owner's Voice) |
| --- | --- | --- |
| 0:00–1:30 | Repo tree (`shared-contracts/`, `incident-service/`, `incident-web/`, `testing-system/`) | Explain isolating new packages from `flytbase-ahc-swe-qa-hackathon/` and building a contract-driven vertical slice first. |
| 1:30–3:15 | `shared-contracts/src/validate.mjs` & `incident-service/src/incidents.mjs` | Walk through Bearer scoping, `sinceSeq` catch-up, closure revocation, 5 freshness states, `MAP_CONTRACT_V1` (`WGS84`), and audience-isolated messaging. |
| 3:15–5:00 | Terminal running all 4 `npm test` suites | Show deterministic 4-verdict harness (`6/6`, `27/27`, `16/16`, `88/88`), 7-tool scoped controller, and Node `--permission` adversarial checks. |
| 5:00–7:00 | **Live Bug Demo (~2 min):** `defect-demo.mjs` + retained finding and evidence files | Show healthy (`PASS`) vs `suppress-marker-for-part-3` (`FAIL`) and `older-position-overwrites-newer` (`FAIL`), with the corresponding browser evidence. |
| 7:00–8:30 | `ExecutionLog.md` & `requirements.md` | Present honest GPT-OSS `openai/gpt-oss-120b` read-only tool behavior (`usedDeterministicCheckCount: 0`, `PASS`/`FAIL` on marker/stale), Gemini `15014 ms` timeout, `BLOCKED` `T5.3` (Docker off), and `BLOCKED`/`INCOMPLETE` live upstream video, strong identity, and unapproved tolerances. |
| 8:30–9:30 | `Tasks.md` roadmap | Outline next two weeks: an adversarially tested OS-enforced investigator boundary, upstream media/video checks, tolerance sign-off, and `T6.3` soak/accessibility. |

---

## Part 4: Remaining Human Decisions & Recording Work
1. **Independent review:** Review the current suite results and rerun them in the target submission environment.
2. **Policy & threshold sign-off:** Decide `FR-1.5` vs `FR-5.2` (post-closure reviewer access) and approve/revise provisional `5000/15000 ms` freshness and `0.0005 deg` map tolerances.
3. **Container sandbox (optional before recording):** An OS boundary must be implemented and adversarially tested around the actual investigator; starting Docker alone is insufficient.
4. **Submission deliverables:** Review rendered [`DesignDoc_Submission.pdf`](DesignDoc_Submission.pdf) (the older DesignDoc_2Page.pdf is superseded) and record the `<= 10`-minute video in your own voice.

## Latest broker and evaluation update

The actual model-directed loop runs in a Node permission-restricted child; the parent brokers scoped tool and provider calls. Same-user execution and side channels do not establish OS-enforced blindness. The parent randomly assigns the supplied healthy and defect cases to aliases and retains expected outcomes until after findings are locked; this does not resolve the blind gate. A prior authorized synthetic GPT-OSS position pair through the broker produced deterministic PASS/FAIL and model PASS/INCONCLUSIVE (7 model calls, 5 read-only tool calls, no deterministic tool); it is not an accuracy estimate. An earlier fixture run before the broker returned model PASS/FAIL.

## Clean-copy verification

On 15 December 2026, a temporary source copy made from committed files plus in-progress changes installed both generator lockfiles on Windows/Node v25.9.0. The shared-contracts, incident-service, incident-web, testing-system, and generator suites passed 6/6, 23/23, 14/14, 84/84, and 50/50 respectively, with Chromium and zero skips. This was not a full clone and excluded the protected folder and secrets. The committed GitHub Actions run on Node 24 failed; the updated Node 25 workflow and FFmpeg preflight remain unverified remotely. See DEMO_RUNBOOK.md for current presentation steps.

## Follow-up Linux and host checks

Ubuntu WSL with SHA-256-verified Node 25.9.0 passed nine focused permission, broker and model-demo tests and six simulator/service and mocked video-generation tests. It did not have system Chromium or FFmpeg, so those Linux integrations remain unverified. The latest Windows affected-package reruns passed incident-service 25/25 and testing-system 86/86 with Chromium and no skips. The revised GitHub workflow has not run remotely.

Ubuntu WSL follow-up: a temporary FFmpeg 6.0 static build successfully ran the libx264 preflight and generated both synthetic samples. This was not the Ubuntu Actions FFmpeg package and did not exercise Chromium.

Latest audit verification: shared-contracts 6/6, incident-service 27/27, incident-web 16/16, testing-system 88/88 and generator 50/50 on Windows (187/187 total, 0 failed, 0 skipped). The controlled-defect runner produced the expected four verdicts, and the historical offline model report verified its hashes. The revised workflow has not yet run on GitHub.

## Backend and oracle audit correction

Participant and marker freshness now considers source and receipt timestamps; missing or inconsistent timing is not live. The backend maps unknown participant freshness to unavailable with an uncertainty reason to retain its five-state contract. Findings include full deterministic rule and reason artifacts. Stale-reconnect comparisons without an explicit clock uncertainty bound are INCONCLUSIVE; earlier conclusive claims were superseded. A measured frame-observation window is required for video progress or freeze findings. These rules and thresholds remain provisional.
