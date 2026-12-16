import { performance } from 'node:perf_hooks';
import { randomBytes } from 'node:crypto';

// Process-local synthetic-demo observations, captured only after authenticated
// position writes commit. Session aliases are not physical device identities.
export function createObservationRegistry({ now = () => Math.floor(performance.now()) } = {}) {
  const streams = new Map(), windows = new Map();
  let lastClock = -1, clockFailed = false;
  function readClock() {
    const time = now();
    if (clockFailed || !Number.isSafeInteger(time) || time < 0 || time < lastClock) { clockFailed = true; return null; }
    lastClock = time;
    return time;
  }
  const streamKey = (incidentId, participantId) => JSON.stringify([incidentId, participantId]);
  function record(incidentId, participantId) {
    const time = readClock();
    if (time === null) return;
    const key = streamKey(incidentId, participantId);
    if (!streams.has(key)) {
      if (streams.size >= 1000) return;
      streams.set(key, { sequence: 0, observations: [] });
    }
    const stream = streams.get(key);
    if (stream.observations.length && time <= stream.observations.at(-1).offsetMs) return;
    if (!Number.isSafeInteger(stream.sequence + 1)) return;
    stream.observations.push({ offsetMs: time, sequence: ++stream.sequence });
    if (stream.observations.length > 100) stream.observations.shift();
  }
  function issue(incidentId, participantId) {
    const time = readClock();
    if (time === null) return null;
    const observations = (streams.get(streamKey(incidentId, participantId))?.observations ?? [])
      .filter((item) => item.offsetMs <= time && time - item.offsetMs <= 60000);
    if (observations.length < 2 || time <= observations[0].offsetMs) return null;
    const suffix = randomBytes(12).toString('hex');
    const evidenceId = `obs-${suffix}`;
    const window = { schemaVersion: 1, kind: 'toy-observation-window', runId: `run-${suffix}`, participantId,
      deviceId: `session-${participantId}`, topic: 'position', clockDomain: 'single-process-monotonic-ms',
      windowStartMs: observations[0].offsetMs, windowEndMs: time, observations: structuredClone(observations) };
    const record = { incidentId, evidenceId, window };
    if (windows.size >= 100) windows.delete(windows.keys().next().value);
    windows.set(evidenceId, record);
    return structuredClone(record);
  }
  function get(incidentId, evidenceId) {
    const found = windows.get(evidenceId);
    return found?.incidentId === incidentId ? structuredClone(found) : null;
  }
  return { record, issue, get };
}
