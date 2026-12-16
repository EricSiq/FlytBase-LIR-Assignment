import { validateTriageLabelV1 } from '../../shared-contracts/src/triage-label.mjs';

const FORBIDDEN_PACKET_KEYS = new Set(['evaluatorAliasMap', 'faultKind', 'faultSchedule', 'injectorId', 'scenarioActions', 'split']);
const PROJECTION_KEYS = new Set(['schemaVersion', 'status', 'scopeStatus', 'boundaryStatus', 'boundaryReason', 'runAliasId', 'participantAliasId', 'deviceAliasId', 'windowDurationMs', 'records']);
const RECORD_KEYS = new Set(['seq', 'relativeOffsetMs', 'topic', 'connectionStatus', 'displayedState', 'clockUncertaintyMs', 'missingFieldsCount']);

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
  if (!correlatedEvidence || correlatedEvidence.schemaVersion !== 1) {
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
  if (!Object.entries(projection).every(([key, value]) => PROJECTION_KEYS.has(key) && (key === 'records' || primitive(value)))
    || !Array.isArray(projection.records) || projection.records.some((record) => !record || typeof record !== 'object'
      || Array.isArray(record) || !Object.entries(record).every(([key, value]) => RECORD_KEYS.has(key) && primitive(value)))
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
      clockMethod: correlatedEvidence.clockMethod,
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
        'Record unknown when source/service/browser evidence is missing, timingStatus is unknown for age-sensitive checks, or reviewers disagree.',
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
