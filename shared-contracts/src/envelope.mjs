import { randomBytes } from 'node:crypto';
import {
  CONTRACT_VERSION,
  PROVISIONAL_THRESHOLDS_MS,
  computeFreshnessState,
  normalizeTelemetry,
} from './validate.mjs';

export const ENVELOPE_V2_VERSION = 2;
export const CROSS_COMPONENT_ID_MAX_LEN = 64;
const OPAQUE_ID_RE = /^[A-Za-z0-9._-]{1,64}$(?![\s\S])/;
const SOURCE_TYPES = new Set(['synthetic', 'recorded', 'live']);
const CLOCK_DOMAINS = new Set(['utc-wall', 'relative-replay', 'unknown']);
const SEQUENCE_SCOPES = new Set(['per-device-topic', 'per-incident', 'unknown']);
const ENVELOPE_V2_KEYS = new Set([
  'schemaVersion', 'deviceId', 'producerId', 'sourceType', 'clockDomain',
  'sourceTimestampUtcMs', 'relativeTimeMs', 'observedAtUtcMs', 'clockUncertaintyMs',
  'monotonicDurationMs', 'sequence', 'sequenceScope', 'position', 'extensions',
]);

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function isUtcMs(v) {
  return Number.isSafeInteger(v) && v >= 0;
}

/**
 * Checks the intersection of ID constraints across shared-contracts (80), tools.v1 (80),
 * finding refs (100), and artifact-store (64). Regex alone does not guarantee opacity.
 */
export function isValidOpaqueId(id) {
  return typeof id === 'string' && OPAQUE_ID_RE.test(id) && id !== '.' && !id.includes('..');
}

/**
 * Generates an opaque cross-component ID (<= 64 chars) without fault or split metadata.
 */
export function generateOpaqueId(prefix = 'id') {
  const cleanPrefix = ['id', 'run', 'incident', 'evidence'].includes(prefix) ? prefix : 'id';
  return `${cleanPrefix}-${randomBytes(12).toString('hex')}`;
}

/**
 * Validates an opt-in telemetry-envelope:v2 record without mutating or fabricating timestamps.
 */
export function validateTelemetryEnvelopeV2(raw) {
  if (!isPlainObject(raw)) return { ok: false, error: 'envelope-not-object' };
  if (!Object.keys(raw).every((k) => ENVELOPE_V2_KEYS.has(k)) || Object.keys(raw).length !== ENVELOPE_V2_KEYS.size) {
    return { ok: false, error: 'invalid-envelope-shape' };
  }
  if (raw.schemaVersion !== ENVELOPE_V2_VERSION) return { ok: false, error: 'unsupported-schema-version' };
  if (!isValidOpaqueId(raw.deviceId)) return { ok: false, error: 'invalid-device-id' };
  if (!isValidOpaqueId(raw.producerId)) return { ok: false, error: 'invalid-producer-id' };
  if (!SOURCE_TYPES.has(raw.sourceType)) return { ok: false, error: 'invalid-source-type' };
  if (!CLOCK_DOMAINS.has(raw.clockDomain)) return { ok: false, error: 'invalid-clock-domain' };
  if (!SEQUENCE_SCOPES.has(raw.sequenceScope)) return { ok: false, error: 'invalid-sequence-scope' };
  if (!isUtcMs(raw.observedAtUtcMs)) return { ok: false, error: 'invalid-observed-at' };

  if (raw.sourceTimestampUtcMs !== null && !isUtcMs(raw.sourceTimestampUtcMs)) {
    return { ok: false, error: 'invalid-source-timestamp' };
  }
  if (raw.relativeTimeMs !== null && !isUtcMs(raw.relativeTimeMs)) {
    return { ok: false, error: 'invalid-relative-time' };
  }
  if (raw.clockDomain === 'utc-wall' && raw.sourceTimestampUtcMs === null) {
    return { ok: false, error: 'missing-utc-anchor' };
  }
  if (raw.clockDomain === 'relative-replay' && raw.relativeTimeMs === null) {
    return { ok: false, error: 'missing-relative-time' };
  }
  if (!isPlainObject(raw.position) || !Object.keys(raw.position).every((key) => ['lat', 'lon', 'altMeters'].includes(key))) {
    return { ok: false, error: 'invalid-position-shape' };
  }
  if (!isPlainObject(raw.extensions)) return { ok: false, error: 'invalid-extensions-bag' };
  if (raw.clockUncertaintyMs !== null && (typeof raw.clockUncertaintyMs !== 'number' || !Number.isFinite(raw.clockUncertaintyMs) || raw.clockUncertaintyMs < 0)) {
    return { ok: false, error: 'invalid-clock-uncertainty' };
  }
  if (raw.monotonicDurationMs !== null && (typeof raw.monotonicDurationMs !== 'number' || !Number.isFinite(raw.monotonicDurationMs) || raw.monotonicDurationMs < 0)) {
    return { ok: false, error: 'invalid-monotonic-duration' };
  }

  if (raw.sequence !== null && !isUtcMs(raw.sequence)) return { ok: false, error: 'invalid-sequence' };
  const { lat, lon, altMeters } = raw.position;
  if (typeof lat !== 'number' || !Number.isFinite(lat) || lat < -90 || lat > 90
    || typeof lon !== 'number' || !Number.isFinite(lon) || lon < -180 || lon > 180
    || (altMeters !== undefined && altMeters !== null && (typeof altMeters !== 'number' || !Number.isFinite(altMeters)))) {
    return { ok: false, error: 'invalid-position' };
  }
  const extensions = Object.entries(raw.extensions);
  if (extensions.length > 64) return { ok: false, error: 'too-many-extensions' };
  for (const [key, value] of extensions) {
    if (Array.from(key).length < 1 || Array.from(key).length > 64 || ['__proto__', 'constructor', 'prototype'].includes(key)) {
      return { ok: false, error: 'unsafe-extension-key' };
    }
    if (value !== null && typeof value !== 'boolean'
      && !(typeof value === 'number' && Number.isFinite(value))
      && !(typeof value === 'string' && Array.from(value).length <= 256)) {
      return { ok: false, error: 'invalid-extension-value' };
    }
  }

  return { ok: true, value: raw };
}

/**
 * Opt-in adapter from telemetry:v1 to telemetry-envelope:v2.
 * Preserves v1 fields and never fabricates clock bounds or missing UTC anchors.
 */
export function adaptTelemetryV1ToEnvelopeV2(v1Raw, {
  producerId,
  sourceType,
  observedAtUtcMs,
  clockDomain = 'utc-wall',
  clockUncertaintyMs = null,
  monotonicDurationMs = null,
  relativeTimeMs = null,
  sequenceScope = 'unknown',
} = {}) {
  const normalized = normalizeTelemetry(v1Raw);
  if (!normalized.ok) return normalized;

  const v1 = normalized.value;
  const candidate = {
    schemaVersion: ENVELOPE_V2_VERSION,
    deviceId: v1.deviceId,
    producerId,
    sourceType,
    clockDomain,
    sourceTimestampUtcMs: v1.sourceTimestampUtcMs,
    relativeTimeMs,
    observedAtUtcMs,
    clockUncertaintyMs,
    monotonicDurationMs,
    sequence: v1.sequence,
    sequenceScope,
    position: v1.position,
    extensions: v1.extensions,
  };
  return validateTelemetryEnvelopeV2(candidate);
}

/**
 * Rollback adapter from telemetry-envelope:v2 to telemetry:v1.
 * Refuses to fabricate a UTC timestamp when the v2 record has no UTC anchor.
 */
export function downgradeEnvelopeV2ToTelemetryV1(v2Raw) {
  const valid = validateTelemetryEnvelopeV2(v2Raw);
  if (!valid.ok) return valid;
  if (v2Raw.sourceTimestampUtcMs === null || v2Raw.clockDomain !== 'utc-wall') {
    return { ok: false, error: 'cannot-downgrade-without-utc-anchor' };
  }
  return normalizeTelemetry({
    schemaVersion: CONTRACT_VERSION,
    deviceId: v2Raw.deviceId,
    sourceTimestampUtcMs: v2Raw.sourceTimestampUtcMs,
    sequence: v2Raw.sequence,
    position: v2Raw.position,
    extensions: v2Raw.extensions,
  });
}

/**
 * Opt-in cross-clock freshness evaluation requiring an explicit, non-negative clockUncertaintyMs.
 * Returns 'unknown' if the clock bound is absent or straddles a freshness threshold.
 */
export function computeCrossClockFreshness({
  sourceTimestampUtcMs,
  observedAtUtcMs,
  clockUncertaintyMs = null,
  connectionStatus = 'connected',
  nowUtcMs = Date.now(),
  uncertainty = null,
}) {
  if (connectionStatus !== 'connected') {
    return computeFreshnessState({ lastUpdateUtcMs: observedAtUtcMs, connectionStatus, nowUtcMs, uncertainty });
  }
  if (clockUncertaintyMs === null || clockUncertaintyMs === undefined
    || typeof clockUncertaintyMs !== 'number' || !Number.isFinite(clockUncertaintyMs) || clockUncertaintyMs < 0) {
    return { state: 'unknown', reason: 'unbounded-clock-uncertainty' };
  }
  if (!isUtcMs(sourceTimestampUtcMs) || !isUtcMs(observedAtUtcMs) || !isUtcMs(nowUtcMs)
    || sourceTimestampUtcMs > observedAtUtcMs || observedAtUtcMs > nowUtcMs) {
    return { state: 'unknown', reason: uncertainty || 'clock-or-timestamp-uncertain' };
  }
  const ageMs = nowUtcMs - sourceTimestampUtcMs;
  const minAgeMs = Math.max(0, ageMs - clockUncertaintyMs);
  const maxAgeMs = ageMs + clockUncertaintyMs;
  const { liveMaxAgeMs, delayedMaxAgeMs } = PROVISIONAL_THRESHOLDS_MS;

  if (maxAgeMs <= liveMaxAgeMs) return { state: 'live', reason: uncertainty || null };
  if (minAgeMs > liveMaxAgeMs && maxAgeMs <= delayedMaxAgeMs) return { state: 'delayed', reason: uncertainty || `age-${ageMs}ms` };
  if (minAgeMs > delayedMaxAgeMs) return { state: 'stale', reason: uncertainty || `age-${ageMs}ms` };
  return { state: 'unknown', reason: 'clock-uncertainty-straddles-threshold' };
}
