import sys
import tempfile
import unittest
import hashlib
import json
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from ml_engine.engine import train_toy_model
from ml_engine.model_artifact import ARTIFACT, load_toy_model


class ModelArtifactTests(unittest.TestCase):
    def test_pinned_model_matches_fixed_toy_training_and_rejects_tampering(self):
        self.assertEqual(load_toy_model(), train_toy_model())
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'tampered.json'
            path.write_bytes(ARTIFACT.read_bytes() + b' ')
            with self.assertRaisesRegex(ValueError, 'integrity'):
                load_toy_model(path)

    def test_malformed_parameters_are_rejected_even_with_matching_digest(self):
        original = json.loads(ARTIFACT.read_text(encoding='utf-8'))
        cases = [{**original, 'scales': [0, 1, 1]}, {**original, 'weights': [True, 1, 1]}, {**original, 'bounds': [[2, 1], [0, 1], [0, 1]]}, {**original, 'featureNames': list(reversed(original['featureNames']))}, {**original, 'extra': True}]
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'bad.json'
            for item in cases:
                data = json.dumps(item).encode('utf-8')
                path.write_bytes(data)
                with self.subTest(item=item), patch('ml_engine.model_artifact.SHA256', hashlib.sha256(data).hexdigest()):
                    with self.assertRaises(ValueError):
                        load_toy_model(path)


if __name__ == '__main__':
    unittest.main()
