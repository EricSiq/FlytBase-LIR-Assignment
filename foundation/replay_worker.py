"""Bounded synthetic replay worker. It never accepts paths or flight logs."""

import json
import sys
from pathlib import Path

# Isolated Python mode excludes the script directory from its import path.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from fixture_replay import SyntheticReplay

MAX_REQUEST_BYTES = 65536


def process(request):
    if not isinstance(request, dict) or set(request) != {'schemaVersion', 'sourceType', 'samples', 'elapsedMs'}:
        raise ValueError('invalid-request')
    if type(request['schemaVersion']) is not int or request['schemaVersion'] != 1:
        raise ValueError('invalid-version')
    if request['sourceType'] != 'synthetic':
        raise ValueError('source-unavailable')
    replay = SyntheticReplay(request['samples'])
    replay.play()
    result = replay.advance(request['elapsedMs'])
    # IDs identify generated fixture positions only, not stored evidence artifacts.
    result['points'] = [dict(sample, evidenceRef=f'synthetic-replay-sample-{index + 1}')
                        for index, sample in enumerate(request['samples'])
                        if sample['offsetMs'] <= result['positionMs']]
    result.update(schemaVersion=1, coordinateSystem='WGS84', coordinateUnits='degrees',
                  evidenceRefKind='synthetic-fixture-identifier')
    return result


def main():
    raw = sys.stdin.buffer.read(MAX_REQUEST_BYTES + 1)
    try:
        if len(raw) > MAX_REQUEST_BYTES:
            raise ValueError('request-too-large')
        # Reject duplicate keys rather than accepting ambiguous source or scope declarations.
        def unique_object(pairs):
            value = {}
            for key, item in pairs:
                if key in value:
                    raise ValueError('duplicate-key')
                value[key] = item
            return value
        request = json.loads(raw, object_pairs_hook=unique_object,
                             parse_constant=lambda _: (_ for _ in ()).throw(ValueError('invalid-number')))
        result = {'ok': True, 'replay': process(request)}
    except (ValueError, TypeError, UnicodeDecodeError, KeyError, RecursionError) as error:
        allowed = {'invalid-request', 'invalid-version', 'source-unavailable', 'request-too-large',
                   'duplicate-key', 'invalid-number', 'invalid-sample-count', 'invalid-sample',
                   'invalid-sample-order', 'invalid-coordinate', 'invalid-elapsed'}
        reason = str(error) if str(error) in allowed else 'invalid-json'
        result = {'ok': False, 'error': reason}
    print(json.dumps(result, allow_nan=False, separators=(',', ':')))


if __name__ == '__main__':
    main()
