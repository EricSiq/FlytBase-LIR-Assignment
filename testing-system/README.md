# Testing-system contract spike

This is an offline, provider-neutral contract and fixture spike. It does not start the product, call a model, implement the seven tools, enforce budgets, read a campaign, establish a security sandbox, or validate product behavior. The JSON schemas define draft contracts; runtime validation against the schemas and storage are not implemented. The freshness check is illustrative and depends on an independently supplied expected state and evidence-sufficiency decision.

`contracts/tools.v1.json` describes proposed argument schemas and controller obligations; it is not executable authorization. JSON Schema alone cannot enforce matching run scopes, window ordering, isolation, elapsed deadlines, or redaction.

The projection test checks that specific extra properties do not cross one function boundary. It does not establish blind evaluation: in-process code can still access process memory, files, network, metadata encoded in approved fields, or other tool outputs. Enforce and test a separate-process/identity and tool-access boundary before a real agent runs. No provider or model is configured.

Run focused tests with `npm test` in this directory. Do not run them against or write into the protected starter checkout. See [DesignDoc.md](../DesignDoc.md) and [DecisionModelAssessment.md](../DecisionModelAssessment.md).
