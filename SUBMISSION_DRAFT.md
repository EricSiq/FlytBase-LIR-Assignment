# FlytBase LIR Assignment — Submission Draft (`2026-12-15`)

> **Verification notice (15 December 2026):** Host suites passed: shared contracts 6/6, incident service 22/22, incident web 13/13, testing system 81/81, including Chromium tests. The submission still needs human review. OS-enforced blind evaluation remains **BLOCKED**. Drone data and video are synthetic; the prerecorded video sample is not an upstream live camera. Map accuracy, approved tolerances, identity assurance, post-closure reviewer policy, broad accessibility and load coverage remain open.

---

## Part 1: Accessible Design Document Draft (Updated rendered submission: [`DesignDoc_Submission.pdf`](DesignDoc_Submission.pdf))

### 1. Problem, Scope & Architectural Approach
Live Incident Response (LIR) requires multiple responders to share incident state, locations, messages, and freshness cues over unreliable networks while revoking closed or unauthorized access. We preserved the starter checkout (`flytbase-ahc-swe-qa-hackathon/`) untouched and built four isolated, contract-driven packages at the workspace root:

- **`shared-contracts/`**: Versioned JSON schemas (`telemetry`, `marker`, `message`, `freshness`), `MAP_CONTRACT_V1` (`WGS84`, `4` dp, provisional unapproved `0.0005 deg` tolerance), `isMessageVisibleTo()`, and shared `computeFreshnessState()` (`5000 ms` / `15000 ms` provisional thresholds) enforcing `live`, `delayed`, `stale`, `disconnected`, and `unavailable`.
- **`incident-service/`**: Loopback-only HTTP + SSE service with OS-assigned ports, incident-scoped Bearer authorization, `POST /join` idempotency, `POST /messages` with server-side audience filtering across live SSE/reconnect/`GET /history`, ordered `seq` catch-up, closure revocation (`403 incident-closed`), and three hidden `INCIDENT_TEST_DEFECT` switches (`suppress-marker-for-part-3`, `stale-as-live-after-reconnect`, `older-position-overwrites-newer`).
- **`incident-web/`**: Responsive desktop/mobile UI rendering join state, shared markers, participant positions, `#map-panel` (`WGS84` + unapproved tolerance disclosure), `#video-panel` (opt-in prerecorded synthetic samples with decoder progress, explicitly labeled not live), accessible `#message-form`/`#message-list` (text-only), connection status, and freshness badges.
- **`testing-system/`**: Deterministic 4-verdict (`PASS`/`FAIL`/`INCONCLUSIVE`/`BLOCKED`) Playwright + Chromium (`160.0.8195.19`) two-browser harness, SHA-256 `manifest.json` artifact store with secret redaction, 7-tool scoped controller with process-tree cancellation, and explicit `Gemini` (`gemini-3.8-flash`) / `Groq` (`openai/gpt-oss-120b` default, `qwen/qwen3.8-27b` selectable) adapters.

### 2. Agent Direction & Intentional Simplifications
- **Vertical slice & strict non-fabrication:** We prioritized end-to-end two-participant marker, position, map coordinate, text messaging, disconnect/reconnect, and closure checks with real Chromium DOM evidence before unimplemented media/map-tile features. Missing browser/timing evidence yields `INCONCLUSIVE`; missing Chromium or OS sandboxing yields `BLOCKED` — never `PASS`.
- **Simplifications made:** Single-process local JSON store (atomic rename with bounded Windows `EPERM` retry, throwing on failure rather than non-atomic overwrite), synthetic `advanceClockMs` fixture for stale-age testing (not real-world wall-clock drift), text-only messaging with client-reported receipts and explicit participant acknowledgements, without verified human identity or E2EE, coordinate-panel map view without tiles/FOV, opt-in authenticated prerecorded synthetic video with decoder progress, not an upstream live feed, and three switchable defects rather than the full 6-bug matrix.

### 3. Testing Categories, Bugs Caught & Evidence Boundaries
- **Live browser runs (Chromium `160.0.8195.19`, self-reported):** Two-browser join, marker convergence, offline/online reconnect (`data-snapshot-count` render proof), closure revocation, broadcast & 1:1 message isolation (including cross-sender `clientEventId` reuse and reconnect history), `WGS84` map coordinate attribution, and **three switchable defects** caught deterministically:
  1. `suppress-marker-for-part-3` → `FAIL` (`marker-missing-in-browser-B`).
  2. `stale-as-live-after-reconnect` (synthetic `20000 ms` clock fixture) → `FAIL` (Browser B renders `live` instead of `stale`).
  3. `older-position-overwrites-newer` → `FAIL` (`older-position-overwrote-newer` on reconnect snapshot).
- **Synthetic fixtures & offline checks (self-reported):** Schema validation (`6/6`), service lifecycle/auth/restart/atomic-store (`22/22`), UI render (`13/13`), and `testing-system` (`81/81`, including Node `--permission` FS/network denial, `taskkill /T /F` cancellation, encoded canary scrubbing, `evaluateVideoFeedCase` `BLOCKED`/badge-only rejection, and mocked `Gemini`/`Groq` adapters).

### 4. Models, Cost, Flakiness & Next Two Weeks
- **Provider & GPT-OSS observations (authorized synthetic text-only calls):**
  - `gemini-3.8-flash` live smoke (`12:50:28Z`): `INCONCLUSIVE` (`model-timeout`, `15014 ms`, 1 request). `qwen/qwen3.8-27b` live smoke: `OK` (`378 ms`, `252` tokens, `FAIL`); pair run: `INCONCLUSIVE` (`malformed-model-response`).
  - `openai/gpt-oss-120b` live smoke: `OK` (`696 ms`, `325` tokens, `FAIL`). In the earlier **assisted** pair, GPT-OSS was instructed to call `run_deterministic_check` (`PASS`/`FAIL`, not independent detection). After removing `run_deterministic_check` from `allowedTools` (`usedDeterministicCheckCount: 0`) and adding `allowedObservationTypes`, tool descriptions, and step-budget guidance, GPT-OSS independently chose read-only tools on the marker/stale pair and matched deterministic verdicts: `PASS` (`case-1`, `3` calls, `2304 ms`, `2617` tokens) and `FAIL` (`case-2`, `4` calls, `2260 ms`, `3764` tokens); the fixed `older-position` synthetic pair subsequently returned `PASS`/`FAIL` without the deterministic tool (7 model calls, 5 tool calls). The two cases are not a blind evaluation or evidence of general model accuracy.
- **Next Two Weeks:** (1) Implement and verify the actual investigator inside an OS-enforced boundary (`T5.3`); Docker availability alone does not establish isolation; (2) Implement isolated media service + decoded-frame video checks (`T2.6`/`T4.4`), strong participant identity and full delivery guarantees (`M-6.4e`), group presets (`M-6.4c`), and `FR-1.5` vs `FR-5.2` policy; (3) Obtain owner sign-off on provisional freshness/map tolerances and expand `T6.1`/`T6.3` soak/a11y coverage.

---

## Part 2: Reproducible Demo Instructions

All commands run from `c:\Users\erics\Downloads\FlytBase` (PowerShell 5.1, Node `v25.9.0`, Chromium `160.0.8195.19` installed):

1. **Run all four package suites (self-reported local verification):**
   ```powershell
   cd shared-contracts; npm test
   cd ..\incident-service; npm test
   cd ..\incident-web; npm test
   cd ..\testing-system; npm test
   ```
   *(Report actual pass, fail and skip counts for the current environment; Chromium and junction checks may be skipped when unavailable.)*
2. **Demonstrate live Chromium detection of all 3 switchable defects, map `T4.3` slice, closure, and messaging isolation:**
   - Covered directly by `testing-system/tests/blinded-evaluation.test.mjs` and `testing-system/tests/messaging-slice.test.mjs`, writing `finding.json`, `evidence.json`, and SHA-256 `manifest.json` artifacts to temp directories.
3. **Reproduce the authorized Groq `openai/gpt-oss-120b` read-only bounded investigation (requires `GROQ_API` in `.env`):**
   ```powershell
   cd testing-system; node --input-type=module -e "import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path'; import { evaluateHealthyDefectPair } from './src/blinded-evaluation.mjs'; const outDir = mkdtempSync(join(tmpdir(), 'demo-gpt-oss-')); console.log(JSON.stringify(await evaluateHealthyDefectPair({ healthyCase: { scenarioKind: 'marker', expectedMarkerId: 'm-1', visibleMarkerIds: ['m-1'], connectionStatus: 'connected', displayedState: 'live', displayedSeq: 3, targetSeq: 3, lastUpdateUtcMs: 10000, observedAtUtcMs: 12000, events: [{ seq: 1 }, { seq: 3 }] }, defectCase: { scenarioKind: 'stale-reconnect', connectionStatus: 'disconnected', displayedState: 'live', displayedSeq: 4, targetSeq: 4, lastUpdateUtcMs: 10000, observedAtUtcMs: 28000, events: [{ seq: 1 }, { seq: 4 }] }, provider: 'groq', model: 'openai/gpt-oss-120b', approvedForExternalCalls: true, envPath: '../.env', artifactRootDir: outDir }), null, 2));"
   ```

---

## Part 3: Video Script & Shot List (<= 10 Minutes, Owner's Voice, Demonstrated Behavior Only)

| Time | Shot / Screen | Talking Points (Owner's Voice) |
| --- | --- | --- |
| 0:00–1:30 | Repo tree (`shared-contracts/`, `incident-service/`, `incident-web/`, `testing-system/`) | Explain isolating new packages from `flytbase-ahc-swe-qa-hackathon/` and building a contract-driven vertical slice first. |
| 1:30–3:15 | `shared-contracts/src/validate.mjs` & `incident-service/src/incidents.mjs` | Walk through Bearer scoping, `sinceSeq` catch-up, closure revocation, 5 freshness states, `MAP_CONTRACT_V1` (`WGS84`), and audience-isolated messaging. |
| 3:15–5:00 | Terminal running all 4 `npm test` suites | Show deterministic 4-verdict harness (`6/6`, `22/22`, `13/13`, `81/81`), 7-tool scoped controller, and Node `--permission` adversarial checks. |
| 5:00–7:00 | **Live Bug Demo (~2 min):** `blinded-evaluation.test.mjs` + retained `evidence.json`/`manifest.json` | Show healthy (`PASS`) vs `suppress-marker-for-part-3` (`FAIL`), `stale-as-live-after-reconnect` (`FAIL` under synthetic clock fixture), and `older-position-overwrites-newer` (`FAIL`). |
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
