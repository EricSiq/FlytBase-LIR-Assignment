export const CONTRACT_VERSION = 1;
export const FRESHNESS_STATES = Object.freeze(['live', 'delayed', 'stale', 'disconnected', 'unavailable']);
export const PROVISIONAL_THRESHOLDS_MS = Object.freeze({
  liveMaxAgeMs: 5000,
  delayedMaxAgeMs: 15000,
  policyVersion: 'provisional-v1',
});

/**
 * Shared freshness computation for service and UI; skewed or invalid timestamps return 'unknown', never 'live'.
 */
export function computeFreshnessState({ lastUpdateUtcMs, connectionStatus = 'connected', nowUtcMs = Date.now(), uncertainty = null }) {
  if (connectionStatus === 'closed') return { state: 'disconnected', reason: 'incident-closed' };
  if (connectionStatus === 'disconnected' || connectionStatus === 'reconnecting') {
    return { state: 'disconnected', reason: 'viewer-connection-lost' };
  }
  if (connectionStatus !== 'connected') return { state: 'unknown', reason: 'connection-status-unknown' };
  if (lastUpdateUtcMs === null || lastUpdateUtcMs === undefined) {
    return { state: 'unavailable', reason: 'no-update-recorded' };
  }
  if (!Number.isSafeInteger(lastUpdateUtcMs) || lastUpdateUtcMs < 0 || !Number.isSafeInteger(nowUtcMs) || nowUtcMs < 0 || nowUtcMs < lastUpdateUtcMs) {
    return { state: 'unknown', reason: uncertainty || 'clock-or-timestamp-uncertain' };
  }
  const ageMs = nowUtcMs - lastUpdateUtcMs;
  if (ageMs <= PROVISIONAL_THRESHOLDS_MS.liveMaxAgeMs) return { state: 'live', reason: uncertainty || null };
  if (ageMs <= PROVISIONAL_THRESHOLDS_MS.delayedMaxAgeMs) return { state: 'delayed', reason: uncertainty || `age-${ageMs}ms` };
  return { state: 'stale', reason: uncertainty || `age-${ageMs}ms` };
}

/** Source and receipt clocks are provisional; missing or inconsistent timing is not live. */
export function computeSourceFreshness({ sourceTimestampUtcMs, receivedAtUtcMs, connectionStatus = 'connected', nowUtcMs = Date.now(), uncertainty = null }) {
  if (connectionStatus !== 'connected') return computeFreshnessState({ lastUpdateUtcMs: receivedAtUtcMs, connectionStatus, nowUtcMs, uncertainty });
  if (receivedAtUtcMs === null || receivedAtUtcMs === undefined) return { state: 'unavailable', reason: 'no-update-recorded' };
  if (typeof uncertainty === 'string' && uncertainty.includes('source-timestamp-missing')) return { state: 'unknown', reason: 'source-timestamp-missing' };
  if (!Number.isSafeInteger(sourceTimestampUtcMs) || sourceTimestampUtcMs < 0
    || !Number.isSafeInteger(receivedAtUtcMs) || receivedAtUtcMs < 0
    || sourceTimestampUtcMs > receivedAtUtcMs || !Number.isSafeInteger(nowUtcMs) || receivedAtUtcMs > nowUtcMs) {
    return { state: 'unknown', reason: 'clock-or-timestamp-uncertain' };
  }
  return computeFreshnessState({ lastUpdateUtcMs: sourceTimestampUtcMs, connectionStatus, nowUtcMs, uncertainty });
}

const ID_RE = /^[A-Za-z0-9._-]{1,80}$(?![\s\S])/;
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const TELEMETRY_KNOWN = new Set(['schemaVersion', 'deviceId', 'sourceTimestampUtcMs', 'sequence', 'position', 'extensions']);
const MARKER_KEYS = new Set(['schemaVersion', 'incidentId', 'eventId', 'actorId', 'createdAtUtcMs', 'audience', 'label', 'geometry', 'uncertainty']);
export const MESSAGE_URGENCY = Object.freeze(['normal', 'urgent']);
const MESSAGE_URGENCY_SET = new Set(MESSAGE_URGENCY);
const MESSAGE_KEYS = new Set(['schemaVersion', 'incidentId', 'eventId', 'actorId', 'createdAtUtcMs', 'audience', 'urgency', 'body', 'uncertainty']);
const FRESHNESS_KEYS = new Set(['schemaVersion', 'deviceId', 'state', 'policyVersion', 'observedAtUtcMs', 'lastUpdateUtcMs', 'uncertainty']);
const FRESHNESS_SET = new Set(FRESHNESS_STATES);

function hasOnlyKeys(obj, allowed) {
  return Object.keys(obj).every((k) => allowed.has(k));
}

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function isUtcMs(v) {
  return Number.isSafeInteger(v) && v >= 0;
}

function isCoord(lat, lon) {
  return typeof lat === 'number' && Number.isFinite(lat) && lat >= -90 && lat <= 90
    && typeof lon === 'number' && Number.isFinite(lon) && lon >= -180 && lon <= 180;
}

function sanitizeExtensionValue(v) {
  if (v === null || typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'string') return v.length <= 256 ? v : undefined;
  return undefined;
}

/**
 * Validates required telemetry fields and preserves arbitrary FR-3.3 extension fields as data.
 */
export function normalizeTelemetry(raw) {
  if (!isPlainObject(raw)) return { ok: false, error: 'telemetry-not-object' };
  if (raw.schemaVersion !== undefined && raw.schemaVersion !== CONTRACT_VERSION) {
    return { ok: false, error: 'unsupported-schema-version' };
  }
  if (typeof raw.deviceId !== 'string' || !ID_RE.test(raw.deviceId)) {
    return { ok: false, error: 'invalid-device-id' };
  }
  if (!isUtcMs(raw.sourceTimestampUtcMs)) {
    return { ok: false, error: 'invalid-source-timestamp' };
  }
  if (raw.sequence !== undefined && raw.sequence !== null && !isUtcMs(raw.sequence)) {
    return { ok: false, error: 'invalid-sequence' };
  }
  if (!isPlainObject(raw.position) || !isCoord(raw.position.lat, raw.position.lon)) {
    return { ok: false, error: 'invalid-position' };
  }
  const alt = raw.position.altMeters;
  if (alt !== undefined && alt !== null && (typeof alt !== 'number' || !Number.isFinite(alt))) {
    return { ok: false, error: 'invalid-altitude' };
  }

  const extensions = Object.create(null);
  const addExt = (k, v) => {
    if (UNSAFE_KEYS.has(k) || k.length === 0 || k.length > 64) return 'unsafe-extension-key';
    if (Object.keys(extensions).length >= 64) return 'too-many-extensions';
    const clean = sanitizeExtensionValue(v);
    if (clean === undefined) return 'invalid-extension-value';
    extensions[k] = clean;
    return null;
  };

  if (raw.extensions !== undefined) {
    if (!isPlainObject(raw.extensions)) return { ok: false, error: 'invalid-extensions-bag' };
    for (const [k, v] of Object.entries(raw.extensions)) {
      const err = addExt(k, v);
      if (err) return { ok: false, error: err };
    }
  }
  for (const [k, v] of Object.entries(raw)) {
    if (TELEMETRY_KNOWN.has(k)) continue;
    const err = addExt(k, v);
    if (err) return { ok: false, error: err };
  }

  return {
    ok: true,
    value: Object.freeze({
      schemaVersion: CONTRACT_VERSION,
      deviceId: raw.deviceId,
      sourceTimestampUtcMs: raw.sourceTimestampUtcMs,
      sequence: raw.sequence ?? null,
      position: Object.freeze({ lat: raw.position.lat, lon: raw.position.lon, altMeters: alt ?? null }),
      extensions: Object.freeze({ ...extensions }),
    }),
  };
}

/**
 * Validates an incident-scoped shared point marker event.
 */
export function validateMarkerEvent(raw) {
  if (!isPlainObject(raw)) return { ok: false, error: 'marker-not-object' };
  if (!hasOnlyKeys(raw, MARKER_KEYS)) return { ok: false, error: 'unexpected-marker-property' };
  if (raw.schemaVersion !== CONTRACT_VERSION) return { ok: false, error: 'unsupported-schema-version' };
  for (const key of ['incidentId', 'eventId', 'actorId']) {
    if (typeof raw[key] !== 'string' || !ID_RE.test(raw[key])) return { ok: false, error: `invalid-${key}` };
  }
  if (!isUtcMs(raw.createdAtUtcMs)) return { ok: false, error: 'invalid-created-at' };
  const validAudience = raw.audience === 'all'
    || (Array.isArray(raw.audience) && raw.audience.length >= 1 && raw.audience.length <= 100
      && raw.audience.every((id) => typeof id === 'string' && ID_RE.test(id)));
  if (!validAudience) return { ok: false, error: 'invalid-audience' };
  if (typeof raw.label !== 'string' || Array.from(raw.label).length < 1 || Array.from(raw.label).length > 200) {
    return { ok: false, error: 'invalid-label' };
  }
  if (!isPlainObject(raw.geometry) || !hasOnlyKeys(raw.geometry, new Set(['kind', 'lat', 'lon'])) || raw.geometry.kind !== 'point' || !isCoord(raw.geometry.lat, raw.geometry.lon)) {
    return { ok: false, error: 'invalid-geometry' };
  }
  if (raw.uncertainty !== undefined && raw.uncertainty !== null
    && (typeof raw.uncertainty !== 'string' || Array.from(raw.uncertainty).length > 200)) {
    return { ok: false, error: 'invalid-uncertainty' };
  }
  return { ok: true, value: raw };
}

/**
 * Enforces incident-scoped boundary check (FR-1.6).
 */
export function assertIncidentScope(record, expectedIncidentId) {
  if (!isPlainObject(record) || typeof expectedIncidentId !== 'string' || !ID_RE.test(expectedIncidentId)) {
    return { ok: false, error: 'invalid-scope-check' };
  }
  return record.incidentId === expectedIncidentId
    ? { ok: true }
    : { ok: false, error: 'cross-incident-access-denied' };
}

/**
 * Validates a text-only incident message event (T2.3 / FR-4.1, FR-4.2).
 */
export function validateMessageEvent(raw) {
  if (!isPlainObject(raw)) return { ok: false, error: 'message-not-object' };
  if (!hasOnlyKeys(raw, MESSAGE_KEYS)) return { ok: false, error: 'unexpected-message-property' };
  if (raw.schemaVersion !== CONTRACT_VERSION) return { ok: false, error: 'unsupported-schema-version' };
  if (typeof raw.incidentId !== 'string' || !ID_RE.test(raw.incidentId)) return { ok: false, error: 'invalid-incident-id' };
  if (typeof raw.eventId !== 'string' || !ID_RE.test(raw.eventId)) return { ok: false, error: 'invalid-event-id' };
  if (typeof raw.actorId !== 'string' || !ID_RE.test(raw.actorId)) return { ok: false, error: 'invalid-actor-id' };
  if (!isUtcMs(raw.createdAtUtcMs)) return { ok: false, error: 'invalid-created-at' };
  const validAudience = raw.audience === 'all'
    || (Array.isArray(raw.audience) && raw.audience.length > 0 && raw.audience.length <= 50
      && raw.audience.every((id) => typeof id === 'string' && ID_RE.test(id)));
  if (!validAudience) return { ok: false, error: 'invalid-audience' };
  if (!MESSAGE_URGENCY_SET.has(raw.urgency)) return { ok: false, error: 'invalid-urgency' };
  if (typeof raw.body !== 'string' || raw.body.trim().length < 1 || raw.body.length > 1000) {
    return { ok: false, error: 'invalid-message-body' };
  }
  if (raw.uncertainty !== undefined && raw.uncertainty !== null
    && (typeof raw.uncertainty !== 'string' || Array.from(raw.uncertainty).length > 200)) {
    return { ok: false, error: 'invalid-uncertainty' };
  }
  return { ok: true, value: raw };
}

/**
 * Enforces server-side audience visibility for a message within its incident.
 */
export function isMessageVisibleTo(msg, participantId) {
  if (!isPlainObject(msg) || typeof participantId !== 'string' || !ID_RE.test(participantId)) return false;
  if (msg.audience === 'all') return true;
  if (Array.isArray(msg.audience)) {
    return msg.actorId === participantId || msg.audience.includes(participantId);
  }
  return false;
}

/**
 * Validates a five-state freshness view record (NFR-01).
 */
export function validateFreshnessView(raw) {
  if (!isPlainObject(raw)) return { ok: false, error: 'freshness-not-object' };
  if (!hasOnlyKeys(raw, FRESHNESS_KEYS)) return { ok: false, error: 'unexpected-freshness-property' };
  if (raw.schemaVersion !== CONTRACT_VERSION) return { ok: false, error: 'unsupported-schema-version' };
  if (typeof raw.deviceId !== 'string' || !ID_RE.test(raw.deviceId)) return { ok: false, error: 'invalid-device-id' };
  if (!FRESHNESS_SET.has(raw.state)) return { ok: false, error: 'invalid-freshness-state' };
  if (typeof raw.policyVersion !== 'string' || Array.from(raw.policyVersion).length < 1 || Array.from(raw.policyVersion).length > 40) {
    return { ok: false, error: 'invalid-policy-version' };
  }
  if (!isUtcMs(raw.observedAtUtcMs)) return { ok: false, error: 'invalid-observed-at' };
  if (raw.lastUpdateUtcMs !== undefined && raw.lastUpdateUtcMs !== null && !isUtcMs(raw.lastUpdateUtcMs)) {
    return { ok: false, error: 'invalid-last-update' };
  }
  if (raw.uncertainty !== undefined && raw.uncertainty !== null
    && (typeof raw.uncertainty !== 'string' || Array.from(raw.uncertainty).length > 200)) {
    return { ok: false, error: 'invalid-uncertainty' };
  }
  return { ok: true, value: raw };
}

/**
 * Provisional map coordinate contract for T4.3.
 * Tolerance is provisional and unapproved pending owner review.
 */
export const MAP_CONTRACT_V1 = Object.freeze({
  schemaVersion: CONTRACT_VERSION,
  coordinateSystem: 'WGS84',
  units: 'decimal-degrees',
  sourcePrecisionDecimals: 4,
  provisionalToleranceDeg: 0.0005,
  toleranceApproved: false,
  policyVersion: 'provisional-map-v1',
});
