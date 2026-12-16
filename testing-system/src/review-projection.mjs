import { randomBytes } from 'node:crypto';
import { verifyDeployedBoundaryIsolation } from './blind-boundary.mjs';

export const REVIEW_PROJECTION_VERSION = 1;
const ALLOWLISTED_TOPICS = new Set(['position', 'marker', 'message', 'video-progress', 'connection']);
const ALLOWLISTED_STATES = new Set(['live', 'delayed', 'stale', 'disconnected', 'unavailable', 'unknown']);
const ALLOWLISTED_CONN = new Set(['connected', 'disconnected', 'reconnecting', 'closed', 'unknown']);

function makeOpaqueAlias(prefix) {
  return `${prefix}-${randomBytes(8).toString('hex')}`;
}

function canaryVariants(canary) {
  const variants = new Set([
    canary,
    canary.toLowerCase(),
    canary.toUpperCase(),
  ]);
  for (const v of [...variants]) {
    variants.add(Buffer.from(v, 'utf8').toString('base64'));
    variants.add(Buffer.from(v, 'utf8').toString('hex'));
    variants.add(encodeURIComponent(v));
  }
  return [...variants];
}

/**
 * Scans serialized output for direct, case-varied, base64, hex, or URL-encoded canaries.
 * A clean scan does NOT by itself establish blind isolation.
 */
export function scanCaseVariedCanaries(value, canaries = []) {
  const serialized = JSON.stringify(value ?? null) ?? '';
  const serializedLower = serialized.toLowerCase();
  const matched = [];
  for (const c of canaries.filter((x) => typeof x === 'string' && x.length > 0)) {
    for (const v of canaryVariants(c)) {
      if (serialized.includes(v) || serializedLower.includes(v.toLowerCase())) {
        matched.push(c);
        break;
      }
    }
  }
  return { leaked: matched.length > 0, matched };
}

/**
 * Builds a strict allowlist-only, versioned review projection with opaque random aliases.
 * Alias mapping is returned separately for evaluator-side storage only.
 * Until OS-enforced isolation passes independent review, status remains 'unverified-research-fixture'.
 */
export function projectForReview({
  runId,
  participantId,
  deviceId,
  records,
  windowStartUtcMs,
  windowEndUtcMs,
  canaries = [],
} = {}) {
  if (typeof runId !== 'string' || !runId
    || typeof participantId !== 'string' || !participantId
    || typeof deviceId !== 'string' || !deviceId) {
    return { ok: false, error: 'missing-identity-for-projection' };
  }
  if (!Number.isSafeInteger(windowStartUtcMs) || windowStartUtcMs < 0
    || !Number.isSafeInteger(windowEndUtcMs) || windowEndUtcMs < windowStartUtcMs) {
    return { ok: false, error: 'invalid-window-bounds' };
  }
  if (!Array.isArray(records) || records.length === 0 || records.length > 10000) {
    return { ok: false, error: 'missing-records' };
  }
  if (windowEndUtcMs - windowStartUtcMs > 3600000) return { ok: false, error: 'window-exceeds-limit' };

  const aliasRunId = makeOpaqueAlias('run');
  const aliasParticipantId = makeOpaqueAlias('part');
  const aliasDeviceId = makeOpaqueAlias('dev');

  const projectedRecords = [];
  for (const rec of records) {
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) {
      return { ok: false, error: 'malformed-record' };
    }
    if (!Number.isSafeInteger(rec.observedUtcMs) || rec.observedUtcMs < windowStartUtcMs || rec.observedUtcMs > windowEndUtcMs) {
      return { ok: false, error: 'record-outside-window' };
    }
    if (!ALLOWLISTED_TOPICS.has(rec.topic) || !ALLOWLISTED_STATES.has(rec.displayedState) || !ALLOWLISTED_CONN.has(rec.connectionStatus)) {
      return { ok: false, error: 'invalid-allowlisted-enum' };
    }
    if (rec.seq !== null && rec.seq !== undefined && (!Number.isSafeInteger(rec.seq) || rec.seq < 0)) {
      return { ok: false, error: 'invalid-sequence' };
    }
    if (rec.clockUncertaintyMs !== null && rec.clockUncertaintyMs !== undefined
      && (typeof rec.clockUncertaintyMs !== 'number' || !Number.isFinite(rec.clockUncertaintyMs) || rec.clockUncertaintyMs < 0)) {
      return { ok: false, error: 'invalid-clock-uncertainty' };
    }
    if (rec.missingFieldsCount !== undefined && rec.missingFieldsCount !== null
      && (!Number.isSafeInteger(rec.missingFieldsCount) || rec.missingFieldsCount < 0)) {
      return { ok: false, error: 'invalid-missing-fields-count' };
    }
    projectedRecords.push({
      seq: rec.seq ?? null,
      relativeOffsetMs: rec.observedUtcMs - windowStartUtcMs,
      topic: rec.topic,
      connectionStatus: rec.connectionStatus,
      displayedState: rec.displayedState,
      clockUncertaintyMs: rec.clockUncertaintyMs ?? null,
      missingFieldsCount: rec.missingFieldsCount ?? null,
    });
  }

  // Preserve arrival order for equal timestamps; sorting by source sequence could hide a replay.
  projectedRecords.sort((a, b) => a.relativeOffsetMs - b.relativeOffsetMs);

  const boundary = verifyDeployedBoundaryIsolation();
  const projection = {
    schemaVersion: REVIEW_PROJECTION_VERSION,
    status: 'unverified-research-fixture',
    scopeStatus: 'unverified',
    boundaryStatus: boundary.blindEvaluationStatus,
    boundaryReason: boundary.reason,
    runAliasId: aliasRunId,
    participantAliasId: aliasParticipantId,
    deviceAliasId: aliasDeviceId,
    windowDurationMs: windowEndUtcMs - windowStartUtcMs,
    records: projectedRecords,
  };

  const scan = scanCaseVariedCanaries(projection, [...canaries, runId, participantId, deviceId]);
  if (scan.leaked) {
    return { ok: false, error: 'canary-detected-in-projection', matched: scan.matched };
  }

  const evaluatorAliasMap = Object.freeze({
    runAliasId: aliasRunId,
    participantAliasId: aliasParticipantId,
    deviceAliasId: aliasDeviceId,
    realRunId: runId,
    realParticipantId: participantId,
    realDeviceId: deviceId,
  });

  return { ok: true, projection, evaluatorAliasMap };
}
