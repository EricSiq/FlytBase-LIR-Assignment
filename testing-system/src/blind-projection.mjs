// Projection is a data-minimization seam, not process/OS-level isolation.
const idPattern = /^[A-Za-z0-9._-]{1,80}$/;
const states = new Set(['live', 'delayed', 'stale', 'disconnected', 'unavailable']);

export function projectObservation(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) throw new Error('invalid-observation');
  if (!idPattern.test(record.evidenceId ?? '') || !/^drone-[1-9]\d*$/.test(record.deviceId ?? '')) throw new Error('invalid-identity');
  if (!Number.isSafeInteger(record.observedAtUtcMs) || record.observedAtUtcMs < 0) throw new Error('invalid-time');
  if (!states.has(record.displayedState)) throw new Error('invalid-state');
  // Only these fixed fields cross this seam. No free text, payload, paths,
  // injection IDs, fault schedule, arbitrary nested properties or model tools.
  return Object.freeze({ evidenceId: record.evidenceId, deviceId: record.deviceId, observedAtUtcMs: record.observedAtUtcMs, displayedState: record.displayedState });
}
