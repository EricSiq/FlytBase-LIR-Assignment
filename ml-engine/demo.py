"""Deterministic local toy demonstration. No dataset files or model providers are used."""
import json
from ml_engine.engine import extract_features, score_window, train_toy_model
from ml_engine.metadata import describe_toy_model

scope = {"runId": "toy-run", "participantId": "toy-crew", "deviceId": "toy-drone", "topic": "marker"}
records = [{**scope, "observedUtcMs": t, "sequence": seq, "sequenceScope": "toy-source"}
           for t, seq in ((1000, 1), (1200, 2), (1400, 3))]
features = extract_features(records, run_id="toy-run", participant_id="toy-crew", device_id="toy-drone",
                            topic="marker", start_ms=0, end_ms=1600, clock_uncertainty_ms=25)
print(json.dumps({"notice": "Hand-created toy data; unvalidated, uncalibrated, not an operational decision.",
                  "model": describe_toy_model(), "features": features,
                  "result": score_window(train_toy_model(), features)}, indent=2))
