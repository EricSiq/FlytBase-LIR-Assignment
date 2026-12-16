import { performance } from 'node:perf_hooks';

// Generated coordinates for UI exercises only; not flight data or aircraft control.
const SAMPLES = Object.freeze([{ offsetMs: 0, lat: 12.9716, lon: 77.5946 }, { offsetMs: 3000, lat: 12.9718, lon: 77.5948 }, { offsetMs: 6000, lat: 12.972, lon: 77.595 }]);

export function createSyntheticReplay({ now = () => performance.now() } = {}) {
  let positionMs = 0, speed = 1, playing = false, lastTick = now();
  function update() {
    const tick = now();
    if (!Number.isFinite(tick) || tick < lastTick) { playing = false; return; }
    if (playing) positionMs = Math.min(SAMPLES.at(-1).offsetMs, positionMs + (tick - lastTick) * speed);
    if (positionMs >= SAMPLES.at(-1).offsetMs) playing = false;
    lastTick = tick;
  }
  function snapshot() {
    update();
    const sample = [...SAMPLES].reverse().find((item) => item.offsetMs <= positionMs) ?? null;
    const points = SAMPLES.flatMap((item, index) => item.offsetMs <= positionMs ? [{ ...item, evidenceRef: `synthetic-replay-sample-${index + 1}` }] : []);
    return { sourceType: 'synthetic', clockDomain: 'relative-replay', sourceUtcMs: null, clockUncertaintyMs: null, positionMs: Math.round(positionMs), playing, speed, sample: sample ? { ...sample } : null, points };
  }
  function control(action, requestedSpeed) {
    if (!['play', 'pause', 'restart', 'speed'].includes(action)) throw new Error('invalid-replay-action');
    if (action === 'speed' && (typeof requestedSpeed !== 'number' || !Number.isFinite(requestedSpeed) || requestedSpeed < 0.25 || requestedSpeed > 4)) throw new Error('invalid-replay-speed');
    update();
    if (action === 'play') playing = positionMs < SAMPLES.at(-1).offsetMs;
    if (action === 'pause') playing = false;
    if (action === 'restart') { positionMs = 0; playing = false; }
    if (action === 'speed') speed = requestedSpeed;
    return snapshot();
  }
  return { snapshot, control };
}
