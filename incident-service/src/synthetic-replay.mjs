import { performance } from 'node:perf_hooks';
import { launchReplayWorker } from './replay-worker-launcher.mjs';

// Generated coordinates for UI exercises only; not flight data or aircraft control.
const SAMPLES = Object.freeze(Array.from({ length: 7 }, (_, i) => ({ offsetMs: i * 2000, lat: 12.9716 + i * 0.0001, lon: 77.5946 + i * 0.0001 })));

function createReplayClock(now) {
  let positionMs = 0, speed = 1, playing = false, lastTick = now();
  function update() {
    const tick = now();
    if (!Number.isFinite(tick) || tick < lastTick) { playing = false; return; }
    if (playing) positionMs = Math.min(SAMPLES.at(-1).offsetMs, positionMs + (tick - lastTick) * speed);
    if (positionMs >= SAMPLES.at(-1).offsetMs) playing = false;
    lastTick = tick;
  }
  function applyControl(action, requestedSpeed) {
    if (!['play', 'pause', 'restart', 'speed'].includes(action)) throw new Error('invalid-replay-action');
    if (action === 'speed' && (typeof requestedSpeed !== 'number' || !Number.isFinite(requestedSpeed) || requestedSpeed < 0.25 || requestedSpeed > 4)) throw new Error('invalid-replay-speed');
    update();
    if (action === 'play') playing = positionMs < SAMPLES.at(-1).offsetMs;
    if (action === 'pause') playing = false;
    if (action === 'restart') { positionMs = 0; playing = false; }
    if (action === 'speed') speed = requestedSpeed;
  }
  return {
    update,
    applyControl,
    snapshotState: () => ({ positionMs, speed, playing, lastTick }),
    restoreState: (saved) => { positionMs = saved.positionMs; speed = saved.speed; playing = saved.playing; lastTick = saved.lastTick; },
    state: () => ({ positionMs: Math.round(positionMs), playing, speed }),
  };
}

export function createSyntheticReplay({ now = () => performance.now() } = {}) {
  const clock = createReplayClock(now);
  function snapshot() {
    clock.update();
    const { positionMs, playing, speed } = clock.state();
    const sample = [...SAMPLES].reverse().find((item) => item.offsetMs <= positionMs) ?? null;
    const points = SAMPLES.flatMap((item, index) => item.offsetMs <= positionMs ? [{ ...item, evidenceRef: `synthetic-replay-sample-${index + 1}` }] : []);
    return { sourceType: 'synthetic', clockDomain: 'relative-replay', sourceUtcMs: null, clockUncertaintyMs: null, positionMs, playing, speed, sample: sample ? { ...sample } : null, points };
  }
  function control(action, requestedSpeed) {
    clock.applyControl(action, requestedSpeed);
    return snapshot();
  }
  return { snapshot, control };
}

/**
 * Worker-backed synthetic replay controller; delegates coordinate calculation to the isolated Python container.
 */
export function createWorkerBackedReplay({ launchWorker = launchReplayWorker, now = () => performance.now(), fixtureId = 'synthetic-demo-track-1' } = {}) {
  const clock = createReplayClock(now);
  let queue = Promise.resolve();
  let pending = 0;
  const unavailable = (reason) => ({
    ok: false, status: 503,
    body: { error: 'replay-worker-unavailable', reason, workerStatus: 'unavailable', sourceType: 'synthetic',
      clockDomain: 'relative-replay', sourceUtcMs: null, clockUncertaintyMs: null },
  });
  const enqueue = (fn) => {
    if (pending >= 4) return Promise.resolve(unavailable('replay-queue-full'));
    pending += 1;
    const run = queue.then(fn, fn);
    const settled = run.finally(() => { pending -= 1; });
    queue = settled.catch(() => {});
    return settled;
  };
  async function runWithClock(mutate) {
    const saved = clock.snapshotState();
    mutate();
    const { positionMs, playing, speed } = clock.state();
    let workerRes;
    try {
      workerRes = await launchWorker({ schemaVersion: 1, sourceType: 'synthetic', fixtureId, samples: SAMPLES, elapsedMs: positionMs });
    } catch { workerRes = { ok: false, error: 'replay-worker-failed' }; }
    if (!workerRes?.ok) {
      clock.restoreState(saved);
      return unavailable(workerRes?.error ?? 'replay-worker-failed');
    }
    return {
      ok: true,
      status: 200,
      body: {
        ...workerRes.replay,
        positionMs,
        playing,
        speed,
        workerStatus: 'ready',
        workerIsolation: 'container-no-network-readonly',
      },
    };
  }
  return {
    snapshot: () => enqueue(() => runWithClock(() => clock.update())),
    control: (action, requestedSpeed) => enqueue(() => runWithClock(() => clock.applyControl(action, requestedSpeed))),
  };
}
