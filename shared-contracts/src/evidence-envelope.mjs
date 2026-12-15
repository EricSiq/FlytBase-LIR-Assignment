import { createHash } from 'node:crypto';
import { isValidOpaqueId } from './envelope.mjs';

export const EVIDENCE_ENVELOPE_VERSION = 1;
const SOURCE_TYPES = new Set(['synthetic', 'recorded', 'live']);
const CLOCK_DOMAINS = new Set(['utc-wall', 'relative-replay', 'unknown']);
const SEQUENCE_SCOPES = new Set(['per-device-topic', 'per-incident', 'unknown']);
const CLASSIFICATIONS = new Set(['public-incident', 'redacted-telemetry', 'restricted-audit']);
const RETENTION_CLASSES = new Set(['ephemeral-demo', 'run-evidence', 'audit-retained']);
const HEX32_RE = /^[a-f0-9]{32}$(?![\s\S])/;
const HEX64_RE = /^[a-f0-9]{64}$(?![\s\S])/;
const KEYS = new Set([
  'schemaVersion', 'eventId', 'incidentId', 'runId', 'producerId', 'sourceType',
  'eventType', 'sourceUtcMs', 'observedUtcMs', 'clockDomain', 'clockUncertaintyMs',
  'sequence', 'sequenceScope', 'classification', 'retentionClass', 'evidenceRefs',
  'traceId', 'payloadDigest', 'uncertainty',
]);

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function isUtcMs(v) {
  return Number.isSafeInteger(v) && v >= 0;
}

/**
 * Computes a deterministic SHA-256 digest of a JSON-serializable payload without storing the raw payload.
 */
export function computePayloadDigest(payload) {
  const serialized = JSON.stringify(payload);
  if (typeof serialized !== 'string') throw new Error('unserializable-payload');
  return createHash('sha256').update(serialized, 'utf8').digest('hex');
}

/**
 * Validates a versioned evidence-envelope:v1 metadata record.
 * Sensitive payloads are represented only by payloadDigest and scoped evidenceRefs.
 */
export function validateEvidenceEnvelopeV1(raw) {
  if (!isPlainObject(raw)) return { ok: false, error: 'envelope-not-object' };
  if (!Object.keys(raw).every((k) => KEYS.has(k)) || Object.keys(raw).length !== KEYS.size) {
    return { ok: false, error: 'invalid-envelope-shape' };
  }
  if (raw.schemaVersion !== EVIDENCE_ENVELOPE_VERSION) return { ok: false, error: 'unsupported-schema-version' };
  for (const key of ['eventId', 'incidentId', 'runId', 'producerId']) {
    if (!isValidOpaqueId(raw[key])) return { ok: false, error: `invalid-${key}` };
  }
  if (!SOURCE_TYPES.has(raw.sourceType)) return { ok: false, error: 'invalid-source-type' };
  if (typeof raw.eventType !== 'string' || Array.from(raw.eventType).length < 1 || Array.from(raw.eventType).length > 64) {
    return { ok: false, error: 'invalid-event-type' };
  }
  if (raw.sourceUtcMs !== null && !isUtcMs(raw.sourceUtcMs)) return { ok: false, error: 'invalid-source-utc-ms' };
  if (!isUtcMs(raw.observedUtcMs)) return { ok: false, error: 'invalid-observed-utc-ms' };
  if (!CLOCK_DOMAINS.has(raw.clockDomain)) return { ok: false, error: 'invalid-clock-domain' };
  if (raw.clockDomain === 'utc-wall' && raw.sourceUtcMs === null) return { ok: false, error: 'missing-utc-anchor' };
  if (raw.clockUncertaintyMs !== null && (typeof raw.clockUncertaintyMs !== 'number' || !Number.isFinite(raw.clockUncertaintyMs) || raw.clockUncertaintyMs < 0)) {
    return { ok: false, error: 'invalid-clock-uncertainty' };
  }
  if (raw.sequence !== null && !isUtcMs(raw.sequence)) return { ok: false, error: 'invalid-sequence' };
  if (!SEQUENCE_SCOPES.has(raw.sequenceScope)) return { ok: false, error: 'invalid-sequence-scope' };
  if (!CLASSIFICATIONS.has(raw.classification)) return { ok: false, error: 'invalid-classification' };
  if (!RETENTION_CLASSES.has(raw.retentionClass)) return { ok: false, error: 'invalid-retention-class' };
  if (!Array.isArray(raw.evidenceRefs) || raw.evidenceRefs.length > 50 || !raw.evidenceRefs.every((r) => isValidOpaqueId(r))) {
    return { ok: false, error: 'invalid-evidence-refs' };
  }
  if (raw.traceId !== null && (typeof raw.traceId !== 'string' || !HEX32_RE.test(raw.traceId))) {
    return { ok: false, error: 'invalid-trace-id' };
  }
  if (typeof raw.payloadDigest !== 'string' || !HEX64_RE.test(raw.payloadDigest)) {
    return { ok: false, error: 'invalid-payload-digest' };
  }
  if (raw.uncertainty !== null && (typeof raw.uncertainty !== 'string' || Array.from(raw.uncertainty).length > 500)) {
    return { ok: false, error: 'invalid-uncertainty' };
  }
  return { ok: true, value: raw };
}

/**
 * Constructs and validates an evidence-envelope:v1 record from explicit provenance & payload digest.
 */
export function createEvidenceEnvelopeV1({
  eventId,
  incidentId,
  runId,
  producerId,
  sourceType,
  eventType,
  sourceUtcMs = null,
  observedUtcMs,
  clockDomain = sourceUtcMs === null ? 'unknown' : 'utc-wall',
  clockUncertaintyMs = null,
  sequence = null,
  sequenceScope = 'unknown',
  classification = 'redacted-telemetry',
  retentionClass = 'run-evidence',
  evidenceRefs = [],
  traceId = null,
  payload,
  uncertainty = null,
}) {
  const envelope = {
    schemaVersion: EVIDENCE_ENVELOPE_VERSION,
    eventId,
    incidentId,
    runId,
    producerId,
    sourceType,
    eventType,
    sourceUtcMs,
    observedUtcMs,
    clockDomain,
    clockUncertaintyMs,
    sequence,
    sequenceScope,
    classification,
    retentionClass,
    evidenceRefs,
    traceId,
    payloadDigest: computePayloadDigest(payload),
    uncertainty,
  };
  return validateEvidenceEnvelopeV1(envelope);
}
