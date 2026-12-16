import math
import unittest
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from ml_engine.engine import extract_features, rank_windows, score_window, train_toy_model

SCOPE = {"runId": "run", "participantId": "person", "deviceId": "drone", "topic": "marker"}
ARGS = dict(run_id="run", participant_id="person", device_id="drone", topic="marker", start_ms=0, end_ms=1600, clock_uncertainty_ms=25)


def records():
    return [{**SCOPE, "observedUtcMs": t, "sequence": seq, "sequenceScope": "source"} for t, seq in ((1000, 1), (1200, 2), (1400, 3))]


class EngineTests(unittest.TestCase):
    def test_as_of_scope_and_hidden_fields(self):
        base = extract_features(records(), **ARGS)
        future = {**SCOPE, "observedUtcMs": 1601, "sequence": 4, "sequenceScope": "source"}
        self.assertEqual(base, extract_features(records() + [future], **ARGS))
        with self.assertRaisesRegex(ValueError, "invalid-or-forbidden-record"):
            extract_features(records() + [{**future, "faultName": "hidden"}], **ARGS)
        with self.assertRaisesRegex(ValueError, "scope-mismatch"):
            extract_features(records() + [{**future, "runId": "other"}], **ARGS)

    def test_score_and_explanation(self):
        model = train_toy_model()
        self.assertEqual(model, train_toy_model())
        result = score_window(model, extract_features(records(), **ARGS))
        self.assertFalse(result["abstained"])
        self.assertEqual(result["explanationScale"], "raw-log-odds")
        self.assertAlmostEqual(result["baselineScore"] + sum(c["contribution"] for c in result["featureContributions"]), result["rawMargin"])
        self.assertAlmostEqual(1 / (1 + math.exp(-result["rawMargin"])), result["score"])
        self.assertEqual(score_window(model, extract_features(records(), **ARGS), include_contributions=False)["featureContributions"], [])

    def test_abstention(self):
        model = train_toy_model()
        self.assertTrue(score_window(model, extract_features(records(), **{**ARGS, "clock_uncertainty_ms": None}))["abstained"])
        malformed = records(); malformed[1]["sequence"] = 1
        self.assertTrue(score_window(model, extract_features(malformed, **ARGS))["abstained"])
        features = extract_features(records(), **ARGS)
        features["lastObservedAgeMs"] = 999999
        self.assertEqual(score_window(model, features)["abstentionReason"], "out-of-training-domain")
        features["clockUncertaintyMs"] = None
        self.assertEqual(score_window(model, features)["abstentionReason"], "clock-or-sequence-unverified")

    def test_ranking_keeps_abstentions_last(self):
        model = train_toy_model()
        low = extract_features(records(), **ARGS)
        high = {**low, "interArrivalP95Ms": 4000, "observedSeqGapsCount": 5, "lastObservedAgeMs": 4000}
        unknown = {**low, "clockBounded": False, "clockUncertaintyMs": None, "lastObservedAgeMs": None}
        ranking = rank_windows(model, [{"windowId": "unknown", "features": unknown}, {"windowId": "low", "features": low}, {"windowId": "high", "features": high}])
        self.assertEqual([item["windowId"] for item in ranking], ["high", "low", "unknown"])
        with self.assertRaisesRegex(ValueError, "invalid-window"):
            rank_windows(model, [{"windowId": "same", "features": low}] * 2)


if __name__ == "__main__":
    unittest.main()
