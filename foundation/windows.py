"""Research-only, scoped observation windows; no dataset or model access."""

from math import ceil

FORBIDDEN = frozenset({"injectorId", "defectMode", "faultName", "faultKind", "faultSchedule", "split", "scenarioFamily"})
ALLOWED = frozenset({"runId", "participantId", "deviceId", "topic", "observedUtcMs", "sequence", "sequenceScope"})


def select_window(records, *, run_id, participant_id, device_id, topic, start_ms, end_ms):
    """Select visible records at or before end_ms; reject mixed scopes and hidden fields.

    Inputs are caller assertions, not authenticated evidence. A future observation is
    ignored for as-of invariance; invalid or out-of-scope observations fail closed.
    """
    if not all(isinstance(v, str) and v for v in (run_id, participant_id, device_id, topic)):
        raise ValueError("invalid-scope")
    if any(type(v) is not int or v < 0 for v in (start_ms, end_ms)) or start_ms > end_ms:
        raise ValueError("invalid-window")
    if not isinstance(records, list):
        raise ValueError("invalid-records")
    selected = []
    for record in records:
        if not isinstance(record, dict) or FORBIDDEN.intersection(record) or set(record) - ALLOWED:
            raise ValueError("invalid-or-forbidden-record")
        if any(record.get(k) != v for k, v in (("runId", run_id), ("participantId", participant_id), ("deviceId", device_id), ("topic", topic))):
            raise ValueError("scope-mismatch")
        timestamp = record.get("observedUtcMs")
        if type(timestamp) is not int or timestamp < 0:
            raise ValueError("invalid-observed-time")
        if start_ms <= timestamp <= end_ms:
            selected.append(record.copy())
    return sorted(selected, key=lambda item: item["observedUtcMs"])


def interarrival_summary(window):
    """Return observed gaps only; insufficient observations remain unknown."""
    times = [r["observedUtcMs"] for r in window]
    if len(times) < 2:
        return {"meanMs": None, "maxMs": None, "p95Ms": None}
    if any(b < a for a, b in zip(times, times[1:])):
        raise ValueError("observations-out-of-order")
    gaps = sorted(b - a for a, b in zip(times, times[1:]))
    return {"meanMs": sum(gaps) / len(gaps), "maxMs": gaps[-1], "p95Ms": gaps[ceil(0.95 * len(gaps)) - 1]}
