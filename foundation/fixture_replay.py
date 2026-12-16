"""Bounded replay of generated synthetic samples; this does not parse flight logs."""

import math


class SyntheticReplay:
    """Deterministic cursor driven by caller-supplied monotonic elapsed time."""

    def __init__(self, samples):
        if not isinstance(samples, list) or not 1 <= len(samples) <= 10000:
            raise ValueError('invalid-sample-count')
        self._samples = []
        previous = -1
        for sample in samples:
            if not isinstance(sample, dict) or set(sample) != {'offsetMs', 'lat', 'lon'}:
                raise ValueError('invalid-sample')
            offset, lat, lon = sample['offsetMs'], sample['lat'], sample['lon']
            if type(offset) is not int or not 0 <= offset <= 86400000 or offset <= previous:
                raise ValueError('invalid-sample-order')
            if any(type(x) not in (int, float) or not math.isfinite(x) for x in (lat, lon)) or not -90 <= lat <= 90 or not -180 <= lon <= 180:
                raise ValueError('invalid-coordinate')
            previous = offset
            self._samples.append({'offsetMs': offset, 'lat': lat, 'lon': lon})
        self._position = 0.0
        self._speed = 1.0
        self._playing = False

    def play(self):
        self._playing = True

    def pause(self):
        self._playing = False

    def restart(self):
        self._position = 0.0
        self._playing = False

    def set_speed(self, speed):
        if type(speed) not in (int, float) or not math.isfinite(speed) or not 0.25 <= speed <= 4:
            raise ValueError('invalid-speed')
        self._speed = float(speed)

    def advance(self, elapsed_ms):
        if type(elapsed_ms) not in (int, float) or not math.isfinite(elapsed_ms) or elapsed_ms < 0 or elapsed_ms > 60000:
            raise ValueError('invalid-elapsed')
        if self._playing:
            self._position = min(self._samples[-1]['offsetMs'], self._position + elapsed_ms * self._speed)
        return self.snapshot()

    def snapshot(self):
        available = [sample for sample in self._samples if sample['offsetMs'] <= self._position]
        return {'sourceType': 'synthetic', 'clockDomain': 'relative-replay', 'sourceUtcMs': None,
                'clockUncertaintyMs': None, 'positionMs': self._position, 'playing': self._playing,
                'speed': self._speed, 'sample': dict(available[-1]) if available else None}
