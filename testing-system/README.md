# Testing-system contract spike

This is a provider-neutral testing prototype with contract validation, fixture-level controller and budget checks, a local fake model adapter, and a two-browser harness. The harness can target an explicitly identified isolated synthetic service; live browser execution remains unverified until Chromium and a safe target are available. The controller does not establish a security sandbox, and a timeout does not guarantee an in-process handler has stopped. The freshness check depends on independently supplied expectations and evidence sufficiency.

`contracts/tools.v1.json` describes proposed argument schemas and controller obligations; it is not executable authorization. JSON Schema alone cannot enforce matching run scopes, window ordering, isolation, elapsed deadlines, or redaction.

The projection test checks that specific extra properties do not cross one function boundary. It does not establish blind evaluation: in-process code can still access process memory, files, network, metadata encoded in approved fields, or other tool outputs. Enforce and test a separate-process/identity and tool-access boundary before a real agent runs. No provider or model is configured.

Run focused tests with `npm test` in this directory. Do not run them against or write into the protected starter checkout. See [DesignDoc.md](../DesignDoc.md) and [DecisionModelAssessment.md](../DecisionModelAssessment.md).
