import { adaptToyObservationWindow } from './toy-evidence-adapter.mjs';

const exactKeys = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const commonKeys = ['score', 'abstained', 'abstentionReason', 'modelVersion', 'calibrationStatus', 'researchOnly', 'featureContributions', 'inferenceContractVersion', 'evidenceProvenance', 'clockBasis'];
const abstentionReasons = new Set(['clock-and-observation-window-unverified', 'invalid-input', 'clock-or-sequence-unverified', 'missing-or-invalid-features', 'out-of-training-domain']);

export function validToyInferenceResult(result, adapted) {
  if (!result || result.inferenceContractVersion !== 1 || result.researchOnly !== true || result.modelVersion !== 'toy-logistic-v1' || result.calibrationStatus !== 'uncalibrated' || result.evidenceProvenance !== 'caller-asserted-unverified' || result.clockBasis !== (adapted.ok ? 'single-process-monotonic-asserted' : 'unknown') || typeof result.abstained !== 'boolean') return false;
  if (result.abstained) return exactKeys(result, commonKeys) && result.score === null && abstentionReasons.has(result.abstentionReason) && Array.isArray(result.featureContributions) && result.featureContributions.length === 0;
  if (!exactKeys(result, [...commonKeys, 'baselineScore', 'explanationScale', 'rawMargin', 'featureValues'])) return false;
  if (!adapted.ok || result.abstentionReason !== null || !Number.isFinite(result.score) || result.score < 0 || result.score > 1 || result.explanationScale !== 'raw-log-odds' || !Number.isFinite(result.baselineScore) || !Number.isFinite(result.rawMargin) || !Array.isArray(result.featureContributions) || result.featureContributions.length !== 3 || !result.featureValues || typeof result.featureValues !== 'object') return false;
  const expected = ['interArrivalP95Ms', 'observedSeqGapsCount', 'lastObservedAgeMs'];
  if (!exactKeys(result.featureValues, expected) || !expected.every((name, i) => { const item = result.featureContributions[i]; return exactKeys(item, ['feature', 'value', 'contribution']) && item.feature === name && Number.isFinite(item.value) && item.value >= 0 && item.value === result.featureValues[name] && Number.isFinite(item.contribution); })) return false;
  if (adapted.window) {
    const observations = adapted.window.observations;
    const gaps = observations.slice(1).map((item, i) => item.offsetMs - observations[i].offsetMs).sort((a, b) => a - b);
    const expectedValues = {
      interArrivalP95Ms: gaps[Math.ceil(0.95 * gaps.length) - 1],
      observedSeqGapsCount: observations.slice(1).reduce((sum, item, i) => sum + item.sequence - observations[i].sequence - 1, 0),
      lastObservedAgeMs: adapted.window.windowEndMs - observations.at(-1).offsetMs,
    };
    if (!expected.every((name) => result.featureValues[name] === expectedValues[name])) return false;
  }
  const sum = result.baselineScore + result.featureContributions.reduce((total, item) => total + item.contribution, 0);
  return Math.abs(sum - result.rawMargin) < 1e-8 && Math.abs(1 / (1 + Math.exp(-result.rawMargin)) - result.score) < 1e-8;
}

/** Evidence must be authorized and rehashed by the caller before creating a handler. */
export function createEvidenceAdvisoryHandler({ runId, evidenceId, artifact, infer, authorizedObservationScope }) {
  return async (args, { signal } = {}) => {
    if (args.runId !== runId || args.evidenceId !== evidenceId) throw new Error('scope-mismatch');
    const adapted = adaptToyObservationWindow(artifact, { runId });
    const unavailable = () => ({ abstained: true, score: null, abstentionReason: 'ml-service-unavailable', researchOnly: true, evidenceRefs: [evidenceId] });
    if (adapted.ok) {
      const scope = authorizedObservationScope;
      if (!scope || typeof scope !== 'object' || !['participantId', 'deviceId', 'topic'].every((key) => typeof scope[key] === 'string' && scope[key] === adapted.window[key])) {
        return { abstained: true, score: null, abstentionReason: 'observation-scope-unverified', researchOnly: true, evidenceRefs: [evidenceId] };
      }
    }
    if (typeof infer !== 'function') return unavailable();
    try {
      const result = await infer({ schemaVersion: 1, window: adapted.ok ? adapted.window : null }, { signal });
      if (!validToyInferenceResult(result, adapted)) return unavailable();
      return { ...result, evidenceRefs: [evidenceId] };
    } catch { return unavailable(); }
  };
}
