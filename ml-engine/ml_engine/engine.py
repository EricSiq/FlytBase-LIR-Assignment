"""An explainable toy logistic baseline; never an authorization or safety decision."""

from dataclasses import dataclass
from math import exp, isfinite

FEATURES = ("interArrivalP95Ms", "observedSeqGapsCount", "lastObservedAgeMs")
TOPICS = frozenset(("position", "marker", "message", "video-progress"))
ALLOWED = frozenset(("runId", "participantId", "deviceId", "topic", "observedUtcMs", "sequence", "sequenceScope"))

# Hand-created educational examples, not operational or adjudicated observations.
TOY_TRAIN = (
    ((100., 0., 100.), 0), ((200., 0., 200.), 0), ((300., 0., 300.), 0),
    ((400., 0., 400.), 0), ((600., 1., 600.), 0), ((800., 1., 800.), 0),
    ((1500., 2., 1500.), 1), ((2000., 3., 2000.), 1), ((3000., 4., 3000.), 1),
    ((4000., 5., 4000.), 1), ((5000., 7., 5000.), 1), ((6000., 8., 6000.), 1),
)


def extract_features(records, *, run_id, participant_id, device_id, topic, start_ms, end_ms,
                     clock_uncertainty_ms=None):
    """Extract participant-visible, as-of features from caller-supplied scoped records.

    A supplied clock bound is an unverified assertion, not a measured clock guarantee.
    Sequence continuity is only asserted within one nonempty scope and strictly increasing sequence.
    """
    if not all(isinstance(v, str) and v for v in (run_id, participant_id, device_id)) or topic not in TOPICS:
        raise ValueError("invalid-scope")
    if any(type(v) is not int or v < 0 for v in (start_ms, end_ms)) or end_ms < start_ms or end_ms - start_ms > 3600000:
        raise ValueError("invalid-window")
    if not isinstance(records, list) or len(records) > 10000:
        raise ValueError("invalid-records")
    if clock_uncertainty_ms is not None and (type(clock_uncertainty_ms) not in (int, float) or not isfinite(clock_uncertainty_ms) or clock_uncertainty_ms < 0):
        raise ValueError("invalid-clock-uncertainty")
    window = []
    for record in records:
        if not isinstance(record, dict) or set(record) - ALLOWED:
            raise ValueError("invalid-or-forbidden-record")
        if any(record.get(k) != v for k, v in (("runId", run_id), ("participantId", participant_id), ("deviceId", device_id), ("topic", topic))):
            raise ValueError("scope-mismatch")
        ts = record.get("observedUtcMs")
        if type(ts) is not int or ts < 0:
            raise ValueError("invalid-observed-time")
        if start_ms <= ts <= end_ms:
            window.append(record)
    window.sort(key=lambda item: item["observedUtcMs"])
    gaps = sorted(b["observedUtcMs"] - a["observedUtcMs"] for a, b in zip(window, window[1:]))
    p95 = gaps[(95 * len(gaps) + 99) // 100 - 1] if gaps else None
    seqs = [r.get("sequence") for r in window]
    scopes = [r.get("sequenceScope") for r in window]
    continuity = bool(window) and all(type(s) is int and s >= 0 for s in seqs) and all(isinstance(s, str) and s for s in scopes) and len(set(scopes)) == 1 and all(b > a for a, b in zip(seqs, seqs[1:]))
    seq_gaps = sum(b - a - 1 for a, b in zip(seqs, seqs[1:])) if continuity else None
    age = end_ms - window[-1]["observedUtcMs"] if window and clock_uncertainty_ms is not None else None
    return {"interArrivalP95Ms": p95, "observedSeqGapsCount": seq_gaps,
            "lastObservedAgeMs": age, "clockBounded": clock_uncertainty_ms is not None,
            "seqContinuityValid": continuity, "clockUncertaintyMs": clock_uncertainty_ms,
            "provenanceStatus": "caller-asserted-unverified"}


def _sigmoid(z):
    if z >= 0:
        return 1 / (1 + exp(-z))
    e = exp(z)
    return e / (1 + e)


@dataclass(frozen=True)
class ToyModel:
    means: tuple
    scales: tuple
    weights: tuple
    intercept: float
    bounds: tuple


def fit_logistic(training):
    """Fit preprocessing and logistic parameters using only the supplied training rows."""
    if not isinstance(training, (list, tuple)) or len(training) < 2:
        raise ValueError('invalid-training-set')
    for item in training:
        if not isinstance(item, (list, tuple)) or len(item) != 2 or not isinstance(item[0], (list, tuple)) or len(item[0]) != len(FEATURES) or any(type(x) not in (int, float) or not isfinite(x) or x < 0 for x in item[0]) or type(item[1]) is not int or item[1] not in (0, 1):
            raise ValueError('invalid-training-row')
    if {label for _, label in training} != {0, 1}:
        raise ValueError('training-requires-both-classes')
    rows = [row for row, _ in training]
    means = tuple(sum(row[i] for row in rows) / len(rows) for i in range(len(FEATURES)))
    scales = tuple((sum((row[i] - means[i]) ** 2 for row in rows) / len(rows)) ** .5 or 1.0 for i in range(len(FEATURES)))
    normalized = [tuple((v - means[i]) / scales[i] for i, v in enumerate(row)) for row in rows]
    weights = [0.0] * len(FEATURES)
    intercept = 0.0
    for _ in range(600):
        errors = [_sigmoid(intercept + sum(w * x for w, x in zip(weights, row))) - label
                  for row, (_, label) in zip(normalized, training)]
        intercept -= .1 * sum(errors) / len(errors)
        for i in range(len(weights)):
            weights[i] -= .1 * (sum(err * row[i] for err, row in zip(errors, normalized)) / len(errors) + .01 * weights[i])
    bounds = tuple((min(row[i] for row in rows), max(row[i] for row in rows)) for i in range(len(FEATURES)))
    return ToyModel(means, scales, tuple(weights), intercept, bounds)


def train_toy_model():
    """Fit only the fixed hand-created demonstration set."""
    return fit_logistic(TOY_TRAIN)


def score_window(model, features, *, include_contributions=True):
    """Return uncalibrated research score or abstain; explanations add to raw log-odds."""
    def abstain(reason):
        return {"score": None, "abstained": True, "abstentionReason": reason,
                "modelVersion": "toy-logistic-v1", "calibrationStatus": "uncalibrated",
                "researchOnly": True, "featureContributions": []}
    if not isinstance(model, ToyModel) or not isinstance(features, dict):
        return abstain("invalid-input")
    if features.get("clockBounded") is not True or features.get("seqContinuityValid") is not True:
        return abstain("clock-or-sequence-unverified")
    uncertainty = features.get("clockUncertaintyMs")
    if type(uncertainty) not in (int, float) or not isfinite(uncertainty) or uncertainty < 0:
        return abstain("clock-or-sequence-unverified")
    values = [features.get(k) for k in FEATURES]
    if any(type(x) not in (int, float) or not isfinite(x) or x < 0 for x in values):
        return abstain("missing-or-invalid-features")
    if any(not lo <= value <= hi for value, (lo, hi) in zip(values, model.bounds)):
        return abstain("out-of-training-domain")
    terms = [w * ((x - m) / s) for x, m, s, w in zip(values, model.means, model.scales, model.weights)]
    margin = model.intercept + sum(terms)
    return {"score": _sigmoid(margin), "abstained": False, "abstentionReason": None,
            "modelVersion": "toy-logistic-v1", "calibrationStatus": "uncalibrated", "researchOnly": True,
            "baselineScore": model.intercept, "explanationScale": "raw-log-odds",
            "rawMargin": margin, "featureValues": dict(zip(FEATURES, values)),
            "featureContributions": [{"feature": k, "value": v, "contribution": c} for k, v, c in zip(FEATURES, values, terms)] if include_contributions else []}


def rank_windows(model, windows, *, include_contributions=False):
    """Rank at most 100 caller-supplied feature vectors; abstentions sort last."""
    if not isinstance(windows, list) or len(windows) > 100:
        raise ValueError("invalid-window-count")
    results = []
    ids = set()
    for window in windows:
        if not isinstance(window, dict) or set(window) != {"windowId", "features"} or not isinstance(window["windowId"], str) or not window["windowId"] or len(window["windowId"]) > 64 or window["windowId"] in ids:
            raise ValueError("invalid-window")
        ids.add(window["windowId"])
        results.append({"windowId": window["windowId"], **score_window(model, window["features"], include_contributions=include_contributions)})
    return sorted(results, key=lambda r: (r["abstained"], -(r["score"] or 0)))
