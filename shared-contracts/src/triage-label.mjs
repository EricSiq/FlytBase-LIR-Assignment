import { isValidOpaqueId } from './envelope.mjs';

export const TRIAGE_LABEL_VERSION = 1;
const TOPICS = new Set(['position', 'marker', 'message', 'video-progress', 'connection']);
const LABELS = new Set(['positive', 'negative', 'unknown']);
const REVIEW_STATUSES = new Set(['independent-human', 'adjudicated', 'unverified-fixture']);
const LABEL_KEYS = new Set([
  'schemaVersion', 'runAliasId', 'participantAliasId', 'deviceAliasId', 'topic',
  'windowStartUtcMs', 'windowEndUtcMs', 'label', 'unknownReason', 'evidenceRefs',
  'reviewerId', 'reviewStatus', 'adjudicationNote',
]);

const FEATURE_KEYS = new Set([
  'interArrivalMeanMs', 'interArrivalMaxMs', 'interArrivalP95Ms',
  'observedSeqGapsCount', 'seqContinuityValid',
  'lastObservedAgeMs', 'clockBounded', 'clockUncertaintyMs',
  'reconnectCountWindow', 'reconnectDurationMsWindow',
  'topic', 'missingFieldCount',
]);

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function isNonNegNum(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

/**
 * Validates a triage-label:v1 record.
 * Requires evidenceRefs >= 1 for positive/negative and unknownReason for unknown.
 */
export function validateTriageLabelV1(raw) {
  if (!isPlainObject(raw) || !Object.keys(raw).every((k) => LABEL_KEYS.has(k)) || Object.keys(raw).length !== LABEL_KEYS.size) {
    return { ok: false, error: 'invalid-triage-label-shape' };
  }
  if (raw.schemaVersion !== TRIAGE_LABEL_VERSION) return { ok: false, error: 'unsupported-schema-version' };
  for (const key of ['runAliasId', 'participantAliasId', 'deviceAliasId', 'reviewerId']) {
    if (!isValidOpaqueId(raw[key])) return { ok: false, error: `invalid-${key}` };
  }
  if (!TOPICS.has(raw.topic)) return { ok: false, error: 'invalid-topic' };
  if (!Number.isSafeInteger(raw.windowStartUtcMs) || raw.windowStartUtcMs < 0
    || !Number.isSafeInteger(raw.windowEndUtcMs) || raw.windowEndUtcMs < raw.windowStartUtcMs) {
    return { ok: false, error: 'invalid-window-bounds' };
  }
  if (!LABELS.has(raw.label)) return { ok: false, error: 'invalid-label' };
  if (!REVIEW_STATUSES.has(raw.reviewStatus)) return { ok: false, error: 'invalid-review-status' };
  if (!Array.isArray(raw.evidenceRefs) || raw.evidenceRefs.length > 50 || !raw.evidenceRefs.every((r) => isValidOpaqueId(r))) {
    return { ok: false, error: 'invalid-evidence-refs' };
  }
  if ((raw.label === 'positive' || raw.label === 'negative') && raw.evidenceRefs.length < 1) {
    return { ok: false, error: 'missing-evidence-for-decisive-label' };
  }
  if (raw.label === 'unknown' && (typeof raw.unknownReason !== 'string' || raw.unknownReason.trim().length < 1 || Array.from(raw.unknownReason).length > 200)) {
    return { ok: false, error: 'missing-unknown-reason' };
  }
  if (raw.unknownReason !== null && (typeof raw.unknownReason !== 'string' || Array.from(raw.unknownReason).length > 200)) {
    return { ok: false, error: 'invalid-unknown-reason' };
  }
  if (typeof raw.adjudicationNote !== 'string' || Array.from(raw.adjudicationNote).length > 500) {
    return { ok: false, error: 'invalid-adjudication-note' };
  }
  return { ok: true, value: raw };
}

/**
 * Validates an allowlisted inference-time feature vector.
 * Enforces that unbounded clocks cannot fabricate lastObservedAgeMs and invalid seq continuity cannot supply seq gaps.
 */
export function validateInferenceFeaturesV1(raw) {
  if (!isPlainObject(raw) || !Object.keys(raw).every((k) => FEATURE_KEYS.has(k)) || Object.keys(raw).length !== FEATURE_KEYS.size) {
    return { ok: false, error: 'invalid-feature-shape' };
  }
  if (!TOPICS.has(raw.topic)) return { ok: false, error: 'invalid-topic' };
  if (typeof raw.seqContinuityValid !== 'boolean' || typeof raw.clockBounded !== 'boolean') {
    return { ok: false, error: 'invalid-boolean-indicator' };
  }
  for (const k of ['interArrivalMeanMs', 'interArrivalMaxMs', 'interArrivalP95Ms', 'reconnectDurationMsWindow']) {
    if (raw[k] !== null && !isNonNegNum(raw[k])) return { ok: false, error: `invalid-${k}` };
  }
  if (!Number.isSafeInteger(raw.reconnectCountWindow) || raw.reconnectCountWindow < 0) return { ok: false, error: 'invalid-reconnect-count' };
  if (!Number.isSafeInteger(raw.missingFieldCount) || raw.missingFieldCount < 0) return { ok: false, error: 'invalid-missing-field-count' };

  if (!raw.seqContinuityValid && raw.observedSeqGapsCount !== null) {
    return { ok: false, error: 'seq-gap-requires-valid-continuity' };
  }
  if (raw.observedSeqGapsCount !== null && (!Number.isSafeInteger(raw.observedSeqGapsCount) || raw.observedSeqGapsCount < 0)) {
    return { ok: false, error: 'invalid-seq-gaps-count' };
  }
  if (!raw.clockBounded && (raw.lastObservedAgeMs !== null || raw.clockUncertaintyMs !== null)) {
    return { ok: false, error: 'age-requires-bounded-clock' };
  }
  if (raw.clockBounded && (!isNonNegNum(raw.lastObservedAgeMs) || !isNonNegNum(raw.clockUncertaintyMs))) {
    return { ok: false, error: 'missing-bounded-clock-values' };
  }
  return { ok: true, value: raw };
}
