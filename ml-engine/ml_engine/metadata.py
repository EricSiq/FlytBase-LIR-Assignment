"""Static, non-authoritative metadata for the offline toy model.

This describes the current example; it is not a signed model manifest or an
authorization, calibration, provenance, or dataset approval mechanism.
"""

from .engine import FEATURES


def describe_toy_model():
    """Return a fresh JSON-compatible description without training a model."""
    return {
        "modelVersion": "toy-logistic-v1",
        "trainingData": "hand-created-toy-examples",
        "calibrationStatus": "uncalibrated",
        "researchOnly": True,
        "featureNames": list(FEATURES),
        "explanationScale": "raw-log-odds",
        "provenanceStatus": "not-independently-authenticated",
    }
