"""Read a bounded broker summary and abstain without measured clock evidence."""
import json
import re
import sys
from ml_engine.engine import extract_features, score_window
from ml_engine.model_artifact import load_toy_model

MODEL = load_toy_model()

def infer(request):
    if (not isinstance(request, dict) or set(request) != {"schemaVersion", "window"}
            or type(request["schemaVersion"]) is not int or request["schemaVersion"] != 1):
        raise ValueError("invalid-request")
    window = request["window"]
    result = score_window(MODEL, {})
    result["abstentionReason"] = "clock-and-observation-window-unverified"
    if window is not None:
        keys = {"schemaVersion", "kind", "runId", "participantId", "deviceId", "topic", "clockDomain", "windowStartMs", "windowEndMs", "observations"}
        integer = lambda x: type(x) is int and 0 <= x <= 9007199254740991
        valid_id = lambda x: isinstance(x, str) and re.fullmatch(r"[A-Za-z0-9._-]{1,64}", x) is not None and x != "." and ".." not in x
        if (not isinstance(window, dict) or set(window) != keys or type(window["schemaVersion"]) is not int or window["schemaVersion"] != 1 or window["kind"] != "toy-observation-window"
                or not all(valid_id(window[k]) for k in ("runId", "participantId", "deviceId")) or window["topic"] not in ("position", "marker", "message", "video-progress")
                or window["clockDomain"] != "single-process-monotonic-ms" or not integer(window["windowStartMs"]) or not integer(window["windowEndMs"])
                or not 0 < window["windowEndMs"] - window["windowStartMs"] <= 60000 or not isinstance(window["observations"], list) or not 2 <= len(window["observations"]) <= 1000):
            raise ValueError('invalid-window')
        records, previous_time, previous_seq = [], -1, -1
        for item in window["observations"]:
            if (not isinstance(item, dict) or set(item) != {"offsetMs", "sequence"} or not integer(item["offsetMs"]) or not integer(item["sequence"])
                    or not window["windowStartMs"] <= item["offsetMs"] <= window["windowEndMs"] or item["offsetMs"] <= previous_time or item["sequence"] <= previous_seq):
                raise ValueError('invalid-observation')
            previous_time, previous_seq = item["offsetMs"], item["sequence"]
            records.append({"runId": window["runId"], "participantId": window["participantId"], "deviceId": window["deviceId"], "topic": window["topic"], "observedUtcMs": item["offsetMs"], "sequence": item["sequence"], "sequenceScope": "fixture-local"})
        features = extract_features(records, run_id=window["runId"], participant_id=window["participantId"], device_id=window["deviceId"], topic=window["topic"], start_ms=window["windowStartMs"], end_ms=window["windowEndMs"], clock_uncertainty_ms=0)
        result = score_window(MODEL, features)
    result["inferenceContractVersion"] = 1
    result["evidenceProvenance"] = "caller-asserted-unverified"
    result["clockBasis"] = "single-process-monotonic-asserted" if window is not None else "unknown"
    return result


def main():
    raw = sys.stdin.buffer.read(65537)
    if len(raw) > 65536:
        raise ValueError("request-too-large")
    print(json.dumps(infer(json.loads(raw))))


if __name__ == "__main__":
    main()
