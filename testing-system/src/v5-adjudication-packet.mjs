import { validateTriageLabelV1 } from '../../shared-contracts/src/triage-label.mjs';
import { validateV5CorrelatedEvidence } from './v5-evidence-correlation.mjs';

const FORBIDDEN_PACKET_KEYS = new Set(['evaluatorAliasMap', 'faultKind', 'faultSchedule', 'injectorId', 'scenarioActions', 'split']);
const PROJECTION_KEYS = new Set(['schemaVersion', 'status', 'scopeStatus', 'boundaryStatus', 'boundaryReason', 'runAliasId', 'participantAliasId', 'deviceAliasId', 'windowDurationMs', 'records']);
const RECORD_KEYS = new Set(['seq', 'relativeOffsetMs', 'topic', 'connectionStatus', 'displayedState', 'clockUncertaintyMs', 'missingFieldsCount']);
const TOPICS = new Set(['position', 'marker', 'message', 'video-progress', 'connection']);
const STATES = new Set(['live', 'delayed', 'stale', 'disconnected', 'unavailable', 'unknown']);
const CONNECTIONS = new Set(['connected', 'disconnected', 'reconnecting', 'closed', 'unknown']);
const BOUNDARY_REASONS = new Set(['node-network-permission-unavailable', 'os-level-process-sandbox-unavailable', 'boundary-claims-not-independently-verified']);

function hasForbiddenKeys(value) {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(hasForbiddenKeys);
  for (const [k, v] of Object.entries(value)) {
    if (FORBIDDEN_PACKET_KEYS.has(k) || hasForbiddenKeys(v)) return true;
  }
  return false;
}

/**
 * Builds a reviewer-safe adjudication packet and rubric from an allowlisted review projection,
 * separating evaluatorAliasMap into evaluatorPrivate and keeping missing/uncertain evidence unknown.
 */
export function buildAdjudicationPacket({ projectionResult, correlatedEvidence, rubricVersion = 'v1' } = {}) {
  if (!projectionResult?.ok || !projectionResult.projection || !projectionResult.evaluatorAliasMap) {
    return { ok: false, error: 'invalid-projection-result' };
  }
  if (!validateV5CorrelatedEvidence(correlatedEvidence).ok) {
    return { ok: false, error: 'invalid-correlated-evidence' };
  }
  try {
    if (hasForbiddenKeys(projectionResult.projection) || hasForbiddenKeys(correlatedEvidence)) {
      return { ok: false, error: 'forbidden-evaluator-metadata-in-reviewer-input' };
    }
  } catch {
    return { ok: false, error: 'invalid-reviewer-input' };
  }
  const projection = projectionResult.projection;
  const primitive = (v) => v === null || ['string', 'number', 'boolean'].includes(typeof v);
  const nonNegativeIntOrNull = (v) => v === null || (Number.isSafeInteger(v) && v >= 0);
  if (!Object.entries(projection).every(([key, value]) => PROJECTION_KEYS.has(key) && (key === 'records' || primitive(value)))
    || Object.keys(projection).length !== PROJECTION_KEYS.size || projection.schemaVersion !== 1
    || projection.status !== 'unverified-research-fixture' || projection.scopeStatus !== 'unverified'
    || projection.boundaryStatus !== 'BLOCKED' || !BOUNDARY_REASONS.has(projection.boundaryReason)
    || !/^run-[a-f0-9]{16}$/.test(projection.runAliasId) || !/^part-[a-f0-9]{16}$/.test(projection.participantAliasId)
    || !/^dev-[a-f0-9]{16}$/.test(projection.deviceAliasId)
    || !Number.isSafeInteger(projection.windowDurationMs) || projection.windowDurationMs < 0 || projection.windowDurationMs > 3600000
    || rubricVersion !== 'v1'
    || !Array.isArray(projection.records) || projection.records.length === 0 || projection.records.length > 10000 || projection.records.some((record) => !record || typeof record !== 'object'
      || Array.isArray(record) || Object.keys(record).length !== RECORD_KEYS.size || !Object.entries(record).every(([key, value]) => RECORD_KEYS.has(key) && primitive(value))
      || !nonNegativeIntOrNull(record.seq) || !nonNegativeIntOrNull(record.missingFieldsCount)
      || !Number.isSafeInteger(record.relativeOffsetMs) || record.relativeOffsetMs < 0 || record.relativeOffsetMs > projection.windowDurationMs
      || !TOPICS.has(record.topic) || !STATES.has(record.displayedState) || !CONNECTIONS.has(record.connectionStatus)
      || !(record.clockUncertaintyMs === null || (typeof record.clockUncertaintyMs === 'number' && Number.isFinite(record.clockUncertaintyMs) && record.clockUncertaintyMs >= 0)))
    || ['missingObservations', 'duplicateEvents', 'outOfOrderEvents', 'incompleteObservations'].some((key) => !Array.isArray(correlatedEvidence[key]))
    || !['unknown', 'reported-bounded'].includes(correlatedEvidence.timingStatus)
    || !['unknown', 'expected-participants-specified'].includes(correlatedEvidence.browserCoverageStatus)
    || typeof correlatedEvidence.clockMethod !== 'string'
    || !(correlatedEvidence.clockUncertaintyMs === null || (Number.isFinite(correlatedEvidence.clockUncertaintyMs) && correlatedEvidence.clockUncertaintyMs >= 0))
    || !Number.isSafeInteger(correlatedEvidence.correlatedCount) || correlatedEvidence.correlatedCount < 0) {
    return { ok: false, error: 'invalid-reviewer-input' };
  }

  const reviewerPacket = {
    schemaVersion: 1,
    rubricVersion,
    adjudicationStatus: 'unadjudicated',
    boundaryStatus: projectionResult.projection.boundaryStatus,
    projection: projectionResult.projection,
    correlatedSummary: {
      timingStatus: correlatedEvidence.timingStatus,
      browserCoverageStatus: correlatedEvidence.browserCoverageStatus,
      clockMethod: correlatedEvidence.clockMethod === 'unmeasured' ? 'unmeasured' : 'caller-reported',
      clockUncertaintyMs: correlatedEvidence.clockUncertaintyMs,
      correlatedCount: correlatedEvidence.correlatedCount,
      missingObservationsCount: correlatedEvidence.missingObservations.length,
      duplicateEventsCount: correlatedEvidence.duplicateEvents.length,
      outOfOrderEventsCount: correlatedEvidence.outOfOrderEvents.length,
      incompleteObservationsCount: correlatedEvidence.incompleteObservations.length,
    },
    rubric: {
      contract: 'triage-label.v1',
      allowedLabels: ['positive', 'negative', 'unknown'],
      rules: [
        'Cite >= 1 observed evidenceRef for positive or negative.',
        'Do not derive labels solely from provisional 5000ms/15000ms thresholds.',
        'Record unknown when evidence is missing, age-sensitive timing lacks an independently reviewed bound, or reviewers disagree.',
      ],
    },
  };

  return {
    ok: true,
    reviewerPacket,
    evaluatorPrivate: {
      status: 'evaluator-only-never-send-to-reviewer',
      evaluatorAliasMap: projectionResult.evaluatorAliasMap,
    },
  };
}

/** Resolves independent human reviews; any missing evidence or disagreement yields unknown. */
export function adjudicateDisagreement(reviews = [], { evidenceComplete = false, observedEvidenceRefs = [] } = {}) {
  if (!Array.isArray(reviews) || reviews.length < 2) {
    return { label: 'unknown', unknownReason: 'insufficient-independent-reviews' };
  }
  if (evidenceComplete !== true || !Array.isArray(observedEvidenceRefs) || observedEvidenceRefs.length === 0) {
    return { label: 'unknown', unknownReason: 'missing-or-unverified-evidence' };
  }
  if (reviews.some((r) => !validateTriageLabelV1(r).ok || r.reviewStatus !== 'independent-human')
    || new Set(reviews.map((r) => r.reviewerId)).size !== reviews.length) {
    return { label: 'unknown', unknownReason: 'invalid-or-non-independent-reviews' };
  }
  const scopeFields = ['runAliasId', 'participantAliasId', 'deviceAliasId', 'topic', 'windowStartUtcMs', 'windowEndUtcMs'];
  if (reviews.some((r) => scopeFields.some((key) => r[key] !== reviews[0][key]))) {
    return { label: 'unknown', unknownReason: 'review-scope-mismatch' };
  }
  const observed = new Set(observedEvidenceRefs);
  if (reviews.some((r) => r.evidenceRefs.some((ref) => !observed.has(ref)))) {
    return { label: 'unknown', unknownReason: 'unobserved-evidence-reference' };
  }
  const labels = new Set(reviews.map((r) => r?.label));
  if (labels.has('unknown') || labels.size !== 1) {
    return { label: 'unknown', unknownReason: labels.has('unknown') ? 'reviewer-marked-unknown' : 'reviewer-disagreement' };
  }
  const [agreed] = [...labels];
  if (agreed !== 'positive' && agreed !== 'negative') {
    return { label: 'unknown', unknownReason: 'invalid-review-label' };
  }
  return { label: agreed, unknownReason: null };
}
