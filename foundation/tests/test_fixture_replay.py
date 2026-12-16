import unittest
from foundation.fixture_replay import SyntheticReplay


class SyntheticReplayTests(unittest.TestCase):
    def test_play_pause_speed_and_restart(self):
        replay = SyntheticReplay([{'offsetMs': 0, 'lat': 12, 'lon': 77}, {'offsetMs': 1000, 'lat': 13, 'lon': 78}])
        self.assertEqual(replay.advance(500)['positionMs'], 0)
        replay.play()
        replay.set_speed(2)
        result = replay.advance(500)
        self.assertEqual(result['sample']['lat'], 13)
        self.assertEqual(result['sourceType'], 'synthetic')
        self.assertIsNone(result['sourceUtcMs'])
        replay.pause()
        self.assertEqual(replay.advance(500)['positionMs'], 1000)
        replay.restart()
        self.assertEqual(replay.snapshot()['positionMs'], 0)

    def test_invalid_order_coordinates_and_speed(self):
        with self.assertRaises(ValueError):
            SyntheticReplay([{'offsetMs': 2, 'lat': 0, 'lon': 0}, {'offsetMs': 1, 'lat': 0, 'lon': 0}])
        with self.assertRaises(ValueError):
            SyntheticReplay([{'offsetMs': 0, 'lat': 91, 'lon': 0}])
        replay = SyntheticReplay([{'offsetMs': 0, 'lat': 0, 'lon': 0}])
        with self.assertRaises(ValueError):
            replay.set_speed(float('nan'))
        with self.assertRaises(ValueError):
            replay.advance(-1)
