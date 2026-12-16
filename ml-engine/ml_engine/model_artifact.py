"""Load the pinned, non-executable toy model; this is integrity, not provenance."""
import hashlib
import json
import math
from pathlib import Path

from .engine import FEATURES, ToyModel

ARTIFACT = Path(__file__).resolve().parents[1] / 'toy-model.v1.json'
SHA256 = '076144d79f0d6d45f32aed718b8f6482a8a2d8f51971d4d6773c80a5b07a56fc'


def load_toy_model(path=ARTIFACT):
    with open(path, 'rb') as stream:
        data = stream.read(16385)
    if len(data) > 16384 or hashlib.sha256(data).hexdigest() != SHA256:
        raise ValueError('toy-model-integrity-failed')
    try:
        model = json.loads(data)
        expected = {'schemaVersion', 'modelVersion', 'trainingData', 'calibrationStatus', 'researchOnly', 'featureNames', 'means', 'scales', 'weights', 'intercept', 'bounds'}
        if not isinstance(model, dict) or set(model) != expected or type(model['schemaVersion']) is not int or model['schemaVersion'] != 1 or model['modelVersion'] != 'toy-logistic-v1' or model['trainingData'] != 'hand-created-toy-examples' or model['calibrationStatus'] != 'uncalibrated' or model['researchOnly'] is not True or model['featureNames'] != list(FEATURES):
            raise ValueError('invalid-model-metadata')
        number = lambda x: type(x) in (int, float) and math.isfinite(x)
        vectors = [model[key] for key in ('means', 'scales', 'weights')]
        if any(not isinstance(v, list) or len(v) != len(FEATURES) or not all(number(x) for x in v) for v in vectors) or any(x <= 0 for x in model['scales']) or not number(model['intercept']):
            raise ValueError('invalid-model-parameters')
        bounds = model['bounds']
        if not isinstance(bounds, list) or len(bounds) != len(FEATURES) or any(not isinstance(b, list) or len(b) != 2 or not all(number(x) for x in b) or b[0] < 0 or b[0] > b[1] for b in bounds):
            raise ValueError('invalid-model-bounds')
        return ToyModel(tuple(model['means']), tuple(model['scales']), tuple(model['weights']), model['intercept'], tuple(tuple(x) for x in bounds))
    except (KeyError, TypeError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ValueError('invalid-toy-model') from exc
