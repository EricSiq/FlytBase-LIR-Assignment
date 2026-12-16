import unittest
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from ml_engine.engine import FEATURES, score_window, train_toy_model
from ml_engine.metadata import describe_toy_model


class MetadataTests(unittest.TestCase):
    def test_description_matches_engine_and_is_independent(self):
        description = describe_toy_model()
        result = score_window(train_toy_model(), {})
        self.assertEqual(description["modelVersion"], result["modelVersion"])
        self.assertEqual(description["calibrationStatus"], result["calibrationStatus"])
        self.assertEqual(description["featureNames"], list(FEATURES))
        self.assertTrue(description["researchOnly"])
        description["featureNames"].clear()
        self.assertEqual(describe_toy_model()["featureNames"], list(FEATURES))


if __name__ == "__main__":
    unittest.main()
