# Toy triage engine

This offline, dependency-free logistic regression demonstrates scoped as-of features, train-only standardization, raw-log-odds contributions and abstention. It fits only the hand-created examples embedded in the source. It does not read v4/v5 datasets, establish provenance, authorize access, calibrate probabilities, or make operational decisions. Clock bounds and input scope are caller assertions; an independently measured clock and broker-enforced authorization are not implemented. Training bounds and toy labels have no operational meaning.

From the repository root:

```powershell
python -B ml-engine/demo.py
cd ml-engine
python -B -m unittest discover -s tests -v
```

The planned broker tool, HTTP service, safe persisted model format, grouped validation and held-out evaluation are not implemented. Do not deploy or interpret this model as an evaluated classifier. V4 remains unapproved for training and v5 remains unreviewed research.
