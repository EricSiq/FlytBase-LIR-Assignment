# Toy triage engine

This offline, dependency-free logistic regression demonstrates scoped as-of features, train-only standardization, raw-log-odds contributions and abstention. It fits only the hand-created examples embedded in the source. It does not read v4/v5 datasets, establish provenance, authorize access, calibrate probabilities, or make operational decisions. Clock bounds and input scope are caller assertions; an independently measured clock and broker-enforced authorization are not implemented. Training bounds and toy labels have no operational meaning.

From the repository root:

```powershell
python -B ml-engine/demo.py
cd ml-engine
python -B -m unittest discover -s tests -v
```

From the repository root, use `python -B -m unittest discover -s ml-engine/tests -t ml-engine -v`.

The opt-in isolated demo starts a separate loopback-only Python inference service, with a per-launch token held by the incident service. It loads fixed JSON parameters from `toy-model.v1.json` after verifying a pinned local SHA-256 digest and strict parameter shape; it does not retrain for each inference or deserialize executable model files. The digest establishes local byte integrity only, not signed provenance. A finding-specific window also needs a separately authorized matching participant, device and topic scope. Ordinary captured snapshots lack authoritative scope and abstain. A separate bounded server receipt window supports a session-alias position example; it does not establish hardware identity or source continuity. The separate fixed toy example is still available. This is a local demo service, not container isolation, authenticated clock/source verification, grouped validation or held-out evaluation. Do not deploy or interpret this model as an evaluated classifier. V4 remains unapproved for training and v5 remains unreviewed research.

`ml_engine.metadata.describe_toy_model()` supplies a fresh static description of the example and its feature order without training or loading a model. The offline demo prints it. This description is not an authenticated model manifest and does not authorize scoring or establish provenance.

`ml_engine.fixture_evaluation.evaluate_grouped_research_fixtures` exercises train-only fitting, validation-only threshold selection and family-disjoint held-out reporting using fabricated engineering fixtures. Its caller-supplied dataset label is a disclosure, not an authorization or provenance check. Do not pass v4, v5 or operational data. Its outputs are not model evaluation, dataset approval or blind-evaluation results; approved adjudicated data and review remain necessary for those claims.
