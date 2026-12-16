"""Pure preparation of observed chart points for a future investigator UI."""

from math import isfinite


def prepare_points(points, *, permitted_evidence_refs, start_ms, end_ms):
    """Keep only scoped observed points, including explicit missing values.

    Permission is supplied by the caller and is not authenticated here. No
    interpolation, resampling, chart rendering, or network access occurs.
    """
    if not isinstance(points, list) or not isinstance(permitted_evidence_refs, (set, frozenset)):
        raise ValueError("invalid-input")
    if any(type(v) is not int or v < 0 for v in (start_ms, end_ms)) or start_ms > end_ms:
        raise ValueError("invalid-window")
    result = []
    for point in points:
        if not isinstance(point, dict) or set(point) != {"observedUtcMs", "value", "evidenceRef"}:
            raise ValueError("invalid-point")
        t, value, ref = point["observedUtcMs"], point["value"], point["evidenceRef"]
        if type(t) is not int or not start_ms <= t <= end_ms:
            raise ValueError("point-outside-window")
        if not isinstance(ref, str) or not ref or ref not in permitted_evidence_refs:
            raise ValueError("evidence-scope-denied")
        if value is not None and (type(value) not in (int, float) or not isfinite(value)):
            raise ValueError("invalid-value")
        result.append(point.copy())
    return sorted(result, key=lambda point: point["observedUtcMs"])
