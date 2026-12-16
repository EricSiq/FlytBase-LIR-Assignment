import json
import subprocess
import sys
import unittest
from pathlib import Path

WORKER = Path(__file__).resolve().parents[1] / 'replay_worker.py'


def run_worker(raw):
    result = subprocess.run([sys.executable, '-I', '-B', str(WORKER)], input=raw,
                            capture_output=True, timeout=5, check=True)
    return json.loads(result.stdout)


class ReplayWorkerTests(unittest.TestCase):
    def test_generated_samples_are_bounded_and_use_relative_clock(self):
        request = {'schemaVersion': 1, 'sourceType': 'synthetic', 'fixtureId': 'synthetic-demo-track-1',
                   'elapsedMs': 500,
                   'samples': [{'offsetMs': 0, 'lat': 12, 'lon': 77},
                               {'offsetMs': 1000, 'lat': 13, 'lon': 78}]}
        result = run_worker(json.dumps(request).encode())
        self.assertTrue(result['ok'])
        replay = result['replay']
        self.assertEqual(replay['fixtureId'], 'synthetic-demo-track-1')
        self.assertEqual(replay['workerVersion'], 'replay-worker-v1')
        self.assertEqual(replay['clockDomain'], 'relative-replay')
        self.assertIsNone(replay['sourceUtcMs'])
        self.assertEqual(replay['coordinateSystem'], 'WGS84')
        self.assertEqual(replay['coordinateUnits'], 'degrees')
        self.assertEqual(replay['evidenceRefKind'], 'synthetic-fixture-identifier')
        self.assertEqual(replay['missingDataPolicy'], 'absent-not-interpolated')
        self.assertEqual([p['evidenceRef'] for p in replay['points']], ['synthetic-replay-sample-1'])
        self.assertEqual(run_worker(json.dumps(request).encode()), result)

    def test_rejects_real_logs_ambiguous_or_oversized_input(self):
        base = {'schemaVersion': 1, 'sourceType': 'recorded', 'elapsedMs': 0,
                'samples': [{'offsetMs': 0, 'lat': 0, 'lon': 0}]}
        self.assertEqual(run_worker(json.dumps(base).encode())['error'], 'source-unavailable')
        base['sourceType'] = 'synthetic'
        base['path'] = '/tmp/flight.ulg'
        self.assertEqual(run_worker(json.dumps(base).encode())['error'], 'invalid-request')
        self.assertEqual(run_worker(b'{"sourceType":"synthetic","sourceType":"recorded"}')['error'], 'duplicate-key')
        self.assertEqual(run_worker(b' ' * 65537)['error'], 'request-too-large')
        base.pop('path')
        base['fixtureId'] = '../escape'
        self.assertEqual(run_worker(json.dumps(base).encode())['error'], 'invalid-fixture-id')
        base.pop('fixtureId')
        base['samples'][0]['lat'] = 91
        self.assertEqual(run_worker(json.dumps(base).encode())['error'], 'invalid-coordinate')


if __name__ == '__main__':
    unittest.main()
