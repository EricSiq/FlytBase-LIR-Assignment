# Project context for a new session

This is a compact handoff, not a substitute for checking the current code, working tree and evidence. The user prefers methodical, concise work, honest results, and a practical demo over unsupported claims.

## Purpose and boundaries

Live Incident Response is a local synthetic prototype for sharing an incident picture among responders, alongside a product-aware testing system. The aim is to make updates, access, freshness and test findings understandable and traceable. It is a demonstration and research prototype, not an operational emergency-response system.

**Current priority:** Run a focused sprint toward the highest-quality internship submission and demo, guided by the project requirement PDFs and the four-aspect audit. Prioritize technically impressive, reliable, end-to-end features and a compelling, evidence-backed presentation over repeated research-fixture hardening. Review the actual requirements and code before choosing work; communicate limitations honestly and do not promise a hiring outcome. Keep v5 research-only and address release/blindness gates when the required decisions and reviewers are available.

Preserve `flytbase-ahc-swe-qa-hackathon/` as a protected reference: read-only inspection is permitted, but do not modify it, install into it, run it, mount it, or use it as a test target. New work belongs in the root-level project packages or the independent `generator/` runtime. Respect uncommitted user changes; inspect `git status` before edits. Do not expose credentials or send real incident data externally.

## Implemented workflow

- `incident-service/` provides loopback incident membership, incident-scoped authorization, event persistence and ordered reconnect; `incident-web/` provides a responsive participant view with markers, messages, map, telemetry and freshness cues. `shared-contracts/` defines shared validation and provisional rules.
- The demo uses a shared synthetic drone fleet and prerecorded synthetic video. It is not connected to real responders or a live camera. Explain source and receipt times, uncertainty, and the difference between a client receipt and a person's acknowledgement. Access filtering and interface prioritization serve different purposes.
- `testing-system/` combines scoped observations, browser evidence and deterministic checks with an optional, bounded model investigator. Findings use `PASS`, `FAIL`, `INCONCLUSIVE` and `BLOCKED`, with supporting evidence and uncertainty. Local SHA-256 manifests support integrity checks, not independently authenticated provenance.
- The controlled browser demo tests a missing shared marker and an older position overwriting a newer one, each against a healthy case. These are injected scenarios, not measurements of real-world defect rates.
- The loopback launcher supplies disposable quick-join choices for Crew A, Crew B and a drone operator; manual entry remains available. Joined-view story presets fill marker and message drafts only. Their six corresponding fault commands operate in the separate generator runtime and do not inject faults into the incident dashboard. The prerecorded video panel is collapsed by default.

## Working and presentation preferences

- Favor methodical, concise changes that support a smooth submission demo. The user prefers a polished, restrained interface without generic AI styling; use the `frontend-design` skill for interface work and check desktop and mobile when relevant. Preserve the existing user journey and layout when adding features.
- Keep visualizations grounded in actual output metrics and evidence. Distinguish synthetic data, unavailable data and uncertainty from verified live behavior; do not imply a demonstration establishes operational robustness or complete assignment coverage.
- The root [README.md](README.md) is the concise reproduction and architecture entry point. The task plan contains historical baseline descriptions; use its requirements and outstanding gates together with current code and the dated execution log, not its old baseline as current status.

## Evidence and limits

- Read [DEMO_RUNBOOK.md](DEMO_RUNBOOK.md) for setup and exact commands, [requirements.md](requirements.md) for traceability, [Tasks.md](Tasks.md) for outstanding work, and [ExecutionLog.md](ExecutionLog.md) for dated evidence. Historical entries can be superseded; verify current results rather than treating old totals as current.
- A synthetic GPT-OSS model demonstration was run previously; the current recorded demonstration is historical. Controlled comparisons are not independently isolated blind evaluations or model accuracy estimates. The actual investigator uses a permission-restricted child and a broker, but a same-user process does not establish the OS-enforced blind boundary. That gate remains blocked pending implementation and adversarial validation.
- Freshness and map thresholds are provisional; clock bounds, operational identity, real media integration, deployment, accessibility and load validation need further work. The generator's original policy-v2 labels have a known defect and the v4 research derivative has an inconclusive quality gate: neither is certified training ground truth.
- Hosted calls require explicit provider selection, bounded requests and synthetic redacted evidence. The user previously authorized bounded Gemini and Groq tests and a small synthetic text-only demonstration, accepting applicable charges; that authorization did not include screenshots, real incidents, credentials or protected-folder files. Do not silently change the selected model or provider.

## Demo and submission priorities

1. Rehearse the incident story with two browser profiles: join as Crew A and Crew B, select the same drone, share a marker and a scoped message, take one browser offline and demonstrate recovery. Describe video as prerecorded and telemetry as synthetic.
2. Show `node testing-system/e2e/defect-demo.mjs` and its evidence; if useful, show `node testing-system/e2e/recorded-model-demo.mjs` and identify it as a historical recording. The runbook has prerequisites and additional options.
3. Record the user's own narration. The assignment calls for a video of at most ten minutes and a design document of at most two pages; review the actual deliverables before submission. The user's expanded demo DOCX was last reported as three pages after additions, so recheck its current pagination and the final PDF rather than assuming compliance. Submission documents are local/ignored, not necessarily in the repository.
4. For further engineering, prioritize a verified blind boundary, broader defect evaluation, real telemetry/media and measured timing, and production identity, security, resilience and accessibility only as explicitly scoped.

## Snapshot at handoff

At this handoff the observed commit was `1c73d65` on `main`; `README.md`, `ExecutionLog.md` and `Tasks.md` were modified and `HANDOFF_CONTEXT.md` was untracked. `DesignDoc_Demo.docx`, `DesignDoc_Submission.pdf` and `DesignDoc_2Page.pdf` matched `.gitignore`. These are observations, not a promise about current state or remote CI. No tests were run for this documentation-only handoff.
