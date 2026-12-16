"""Bounded synthetic replay worker. It never accepts paths or flight logs."""

import json
import re
import sys
from pathlib import Path

# Isolated Python mode excludes the script directory from its import path.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from fixture_replay import SyntheticReplay

MAX_REQUEST_BYTES = 65536
WORKER_VERSION = 'replay-worker-v1'
FIXTURE_ID_RE = re.compile(r'^[A-Za-z0-9._-]{1,64}$')


def process(request):
    required = {'schemaVersion', 'sourceType', 'samples', 'elapsedMs'}
    allowed_keys = required | {'fixtureId'}
    if not isinstance(request, dict) or not required <= set(request) or not set(request) <= allowed_keys:
        raise ValueError('invalid-request')
    if type(request['schemaVersion']) is not int or request['schemaVersion'] != 1:
        raise ValueError('invalid-version')
    if request['sourceType'] != 'synthetic':
        raise ValueError('source-unavailable')
    fixture_id = request.get('fixtureId', 'synthetic-fixture-1')
    if type(fixture_id) is not str or not FIXTURE_ID_RE.match(fixture_id) or fixture_id in ('.', '..') or '..' in fixture_id:
        raise ValueError('invalid-fixture-id')
    replay = SyntheticReplay(request['samples'])
    replay.play()
    result = replay.advance(request['elapsedMs'])
    # IDs identify generated fixture positions only, not stored evidence artifacts.
    result['points'] = [dict(sample, evidenceRef=f'synthetic-replay-sample-{index + 1}')
                        for index, sample in enumerate(request['samples'])
                        if sample['offsetMs'] <= result['positionMs']]
    result.update(schemaVersion=1, workerVersion=WORKER_VERSION, fixtureId=fixture_id,
                  coordinateSystem='WGS84', coordinateUnits='degrees',
                  evidenceRefKind='synthetic-fixture-identifier',
                  missingDataPolicy='absent-not-interpolated')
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
        allowed = {'invalid-request', 'invalid-version', 'source-unavailable', 'invalid-fixture-id',
                   'request-too-large', 'duplicate-key', 'invalid-number', 'invalid-sample-count',
                   'invalid-sample', 'invalid-sample-order', 'invalid-coordinate', 'invalid-elapsed'}
        reason = str(error) if str(error) in allowed else 'invalid-json'
        result = {'ok': False, 'error': reason}
    print(json.dumps(result, allow_nan=False, separators=(',', ':')))


if __name__ == '__main__':
    main()
