# Product-aware testing prototype

This package provides deterministic four-verdict checks, isolated two-browser scenarios, evidence artifacts and a bounded, provider-neutral model investigation. Controlled defects and healthy runs can be demonstrated with `node e2e/defect-demo.mjs`; see [the demo runbook](../DEMO_RUNBOOK.md) for setup, artifact locations and model demonstrations. Run `npm test` from this directory after installing the generator and copied runtime dependencies.

Browser scenarios require Chromium and local loopback access; unavailable prerequisites can produce skipped or `BLOCKED` results and must not be presented as passing coverage. Synthetic video scenarios also need FFmpeg with `libx264`. Tests mock hosted model responses; live Groq calls require an explicit command and may incur charges.

The normal model loop runs in a Node permission-restricted child, with scoped tools and provider calls brokered by the parent. The child shares an OS user with the evaluator. A separate research integration fixture runs the actual worker and model-directed loop in a restricted Docker container using a mocked model, host-side broker and read-only staging mount. It is not the deployed blind-evaluation boundary. Independent isolation and side-channel review remain outstanding, so blind evaluation is `BLOCKED`. Local SHA-256 manifests help detect changes but are not signed provenance. The historical GPT-OSS recording is synthetic, predates the broker, and is explicitly labeled as historical rather than a blind evaluation.

Docker tests require an accessible local daemon and an existing `node:22-alpine` image; they skip if those prerequisites are unavailable. The fixture uses `--pull=never`. Inspect test output for skips rather than treating them as passed isolation checks.

The v5 pilot is a three-case, non-blind synthetic research exercise, not a training dataset. Its outputs have an unknown cross-clock bound and no independent human adjudication; pilot cases stay outside training and evaluation splits. The v5 family, lineage, clock and adjudication modules are research helpers, not release approval. The v4 derivative remains `INCONCLUSIVE` and is not approved for training.

`contracts/tools.v1.json` describes interface expectations; executable scope checks and resource budgets are enforced in the controller. Read [DesignDoc.md](../DesignDoc.md), [Tasks.md](../Tasks.md), and [requirements.md](../requirements.md) for remaining requirements and gates. Never target or write into the protected reference checkout.
