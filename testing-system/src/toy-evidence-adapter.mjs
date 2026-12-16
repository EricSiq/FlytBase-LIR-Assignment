import { isValidOpaqueId } from '../../shared-contracts/src/envelope.mjs';

const keys = ['schemaVersion', 'kind', 'runId', 'participantId', 'deviceId', 'topic', 'clockDomain', 'windowStartMs', 'windowEndMs', 'observations'];
const topics = new Set(['position', 'marker', 'message', 'video-progress']);
const integer = (x) => Number.isSafeInteger(x) && x >= 0;

/** Validate an unauthenticated toy artifact; validity is not provenance or clock verification. */
export function adaptToyObservationWindow(artifact, { runId } = {}) {
  if (!artifact || typeof artifact !== 'object' || Array.isArray(artifact) || Object.keys(artifact).length !== keys.length || !keys.every((k) => Object.hasOwn(artifact, k)) || artifact.schemaVersion !== 1 || artifact.kind !== 'toy-observation-window') return { ok: false, reason: 'unsupported-observation-window' };
  if (!['runId', 'participantId', 'deviceId'].every((key) => isValidOpaqueId(artifact[key])) || artifact.runId !== runId || !topics.has(artifact.topic)) return { ok: false, reason: 'observation-scope-invalid' };
  if (artifact.clockDomain !== 'single-process-monotonic-ms' || !integer(artifact.windowStartMs) || !integer(artifact.windowEndMs) || artifact.windowEndMs <= artifact.windowStartMs || artifact.windowEndMs - artifact.windowStartMs > 60000) return { ok: false, reason: 'clock-or-window-unverified' };
  if (!Array.isArray(artifact.observations) || artifact.observations.length < 2 || artifact.observations.length > 1000) return { ok: false, reason: 'observation-window-incomplete' };
  let previousTime = -1, previousSeq = -1;
  for (const item of artifact.observations) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).length !== 2 || !Object.hasOwn(item, 'offsetMs') || !Object.hasOwn(item, 'sequence') || !integer(item.offsetMs) || !integer(item.sequence) || item.offsetMs < artifact.windowStartMs || item.offsetMs > artifact.windowEndMs || item.offsetMs <= previousTime || item.sequence <= previousSeq) return { ok: false, reason: 'observation-window-invalid' };
    previousTime = item.offsetMs; previousSeq = item.sequence;
  }
  return { ok: true, window: artifact };
}
