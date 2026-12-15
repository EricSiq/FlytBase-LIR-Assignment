# Live Incident Response prototype and tester

This repository contains a local, synthetic multi-user incident-response slice and an evidence-based testing prototype. It demonstrates shared markers, scoped text messages, simulated drone telemetry, disconnect/reconnect recovery, and controlled defect detection. It is **not approved for emergency operations**. Drone video is a prerecorded synthetic sample, not a live camera.

## Start here

Follow [DEMO_RUNBOOK.md](DEMO_RUNBOOK.md) for prerequisites, clean startup, two-browser demo, reset, defect demonstration, and live or recorded model investigation. The [submission draft](SUBMISSION_DRAFT.md) explains results and limitations; [Tasks.md](Tasks.md) tracks unfinished work.

## Project layout

- `shared-contracts/`: versioned shared validation and provisional freshness rules.
- `incident-service/`: loopback-only synthetic incident service and scoped server-sent events.
- `incident-web/`: participant view, connection and freshness indicators, messaging, and synthetic drone/video panel.
- `testing-system/`: deterministic checks, browser evidence, bounded model investigation and artifact manifests.
- `generator/`: independent synthetic telemetry generator and copied simulator runtime.
- `flytbase-ahc-swe-qa-hackathon/`: protected reference checkout; new components must not modify it.

The test suites use temporary local instances; run `npm test` in each of `shared-contracts`, `incident-service`, `incident-web`, `testing-system` and `generator` after installing the dependencies in the runbook. Hosted-model calls are opt-in; tests use mocked providers. Record pass, fail and skip counts from the environment being used.

For the local video demo, start `node incident-service/src/demo.mjs` and follow the runbook. It binds to loopback with an OS-assigned port and creates disposable local state. This is not a public deployment recipe.

## Boundaries

The model investigator uses a restricted Node child and brokered tools, but **OS-enforced blind evaluation remains blocked**. Manifests provide local integrity hashes, not independently authenticated provenance. Map precision and freshness thresholds are provisional. This prototype lacks operational identity assurance, a real drone feed, field validation, and comprehensive accessibility and load testing. See [DesignDoc.md](DesignDoc.md) and [requirements.md](requirements.md) for details.
