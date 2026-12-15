# Product-aware testing prototype

This package provides deterministic four-verdict checks, isolated two-browser scenarios, evidence artifacts and a bounded, provider-neutral model investigation. Controlled defects and healthy runs can be demonstrated with `node e2e/defect-demo.mjs`; see [the demo runbook](../DEMO_RUNBOOK.md) for setup, artifact locations and model demonstrations. Run `npm test` from this directory after installing the generator and copied runtime dependencies.

Browser scenarios require Chromium and local loopback access; unavailable prerequisites can produce skipped or `BLOCKED` results and must not be presented as passing coverage. Synthetic video scenarios also need FFmpeg with `libx264`. Tests mock hosted model responses; live Groq calls require an explicit command and may incur charges.

The model loop runs in a Node permission-restricted child, with scoped tools and provider calls brokered by the parent. That child shares an OS user with the evaluator: filesystem, network and side-channel isolation have **not** been established, and blind evaluation remains `BLOCKED`. Local SHA-256 manifests help detect changes but are not signed provenance. The historical GPT-OSS recording is synthetic, predates the broker, and is explicitly labeled as historical rather than a blind evaluation.

`contracts/tools.v1.json` describes interface expectations; executable scope checks and resource budgets are enforced in the controller. Read [DesignDoc.md](../DesignDoc.md), [Tasks.md](../Tasks.md), and [requirements.md](../requirements.md) for remaining requirements and gates. Never target or write into the protected reference checkout.
