import { assertValidFinding } from './validate.mjs';

function classifyAge(ageMs, { liveMaxAgeMs, delayedMaxAgeMs }) {
  if (ageMs <= liveMaxAgeMs) return 'live';
  if (ageMs <= delayedMaxAgeMs) return 'delayed';
  return 'stale';
}

/**
 * Independently specified deterministic oracle for slice replay, missing-evidence,
 * and timing-uncertainty cases. Not a production-ready oracle.
 */
export function evaluateSliceOracleCase({
  findingId = 'f-oracle-1',
  requirementId = 'FR-4.3',
  requirementVersion = 'v1',
  scenarioId = 'slice-oracle-case',
  runId,
  policyVersion = 'provisional-v1',
  observedAtIso,
  environmentAvailable = true,
  environmentReason = null,
  evidenceRef = null,
  events = null,
  targetSeq = null,
  displayedState = null,
  displayedSeq = null,
  lastUpdateUtcMs = null,
  observedAtUtcMs = null,
  connectionStatus = null,
  clockUncertaintyMs = 0,
  thresholds = { liveMaxAgeMs: 5000, delayedMaxAgeMs: 15000 },
} = {}) {
  const base = {
    schemaVersion: 1,
    findingId,
    requirementId,
    requirementVersion,
    scenarioId,
    runId,
    ruleId: 'slice-oracle-v1',
    policyVersion,
    observedAt: observedAtIso,
    reproduction: 'Independent slice oracle evaluation for replay and timing uncertainty',
  };

  if (environmentAvailable !== true) {
    return assertValidFinding({
      ...base,
      verdict: 'BLOCKED',
      evidenceRefs: [],
      uncertainty: [environmentReason || 'environment-unavailable'],
    });
  }

  const missing = [];
  if (typeof evidenceRef !== 'string' || !evidenceRef) missing.push('missing-evidence-ref');
  if (!Array.isArray(events)) missing.push('missing-event-log');
  if (!Number.isInteger(targetSeq) || targetSeq < 0) missing.push('missing-target-seq');
  if (typeof displayedState !== 'string' || !displayedState) missing.push('missing-displayed-state');
  if (!Number.isInteger(displayedSeq) || displayedSeq < 0) missing.push('missing-displayed-seq');
  if (typeof connectionStatus !== 'string' || !connectionStatus) missing.push('missing-connection-status');
  if (!Number.isFinite(clockUncertaintyMs) || clockUncertaintyMs < 0) missing.push('invalid-clock-uncertainty');

  if (missing.length > 0) {
    return assertValidFinding({
      ...base,
      verdict: 'INCONCLUSIVE',
      evidenceRefs: evidenceRef ? [evidenceRef] : [],
      uncertainty: missing,
    });
  }

  const hasTargetSeq = events.some((ev) => Number.isInteger(ev?.seq) && ev.seq >= targetSeq);
  if (!hasTargetSeq) {
    return assertValidFinding({
      ...base,
      verdict: 'INCONCLUSIVE',
      evidenceRefs: [evidenceRef],
      uncertainty: ['target-seq-not-in-recorded-events'],
    });
  }

  if (displayedSeq < targetSeq) {
    return assertValidFinding({
      ...base,
      verdict: 'FAIL',
      evidenceRefs: [evidenceRef],
      uncertainty: ['replay-or-convergence-behind-target-seq'],
    });
  }

  if (connectionStatus !== 'connected') {
    return assertValidFinding({
      ...base,
      verdict: displayedState === 'disconnected' ? 'PASS' : 'FAIL',
      evidenceRefs: [evidenceRef],
      uncertainty: displayedState === 'disconnected'
        ? []
        : [displayedState === 'live' ? 'stale-displayed-as-live' : 'disconnected-state-mismatch'],
    });
  }

  if (lastUpdateUtcMs === null) {
    return assertValidFinding({
      ...base,
      verdict: displayedState === 'unavailable' ? 'PASS' : 'FAIL',
      evidenceRefs: [evidenceRef],
      uncertainty: displayedState === 'unavailable' ? [] : ['unavailable-state-mismatch'],
    });
  }

  if (!Number.isFinite(lastUpdateUtcMs) || !Number.isFinite(observedAtUtcMs)) {
    return assertValidFinding({
      ...base,
      verdict: 'INCONCLUSIVE',
      evidenceRefs: [evidenceRef],
      uncertainty: ['insufficient-timing-evidence'],
    });
  }

  const ageMs = observedAtUtcMs - lastUpdateUtcMs;
  if (ageMs + clockUncertaintyMs < 0) {
    return assertValidFinding({
      ...base,
      verdict: 'INCONCLUSIVE',
      evidenceRefs: [evidenceRef],
      uncertainty: ['clock-skew-exceeds-uncertainty'],
    });
  }

  const lowState = classifyAge(Math.max(0, ageMs - clockUncertaintyMs), thresholds);
  const highState = classifyAge(ageMs + clockUncertaintyMs, thresholds);
  if (lowState !== highState) {
    return assertValidFinding({
      ...base,
      verdict: 'INCONCLUSIVE',
      evidenceRefs: [evidenceRef],
      uncertainty: ['clock-uncertainty-crosses-threshold'],
    });
  }

  return assertValidFinding({
    ...base,
    verdict: displayedState === lowState ? 'PASS' : 'FAIL',
    evidenceRefs: [evidenceRef],
    uncertainty: displayedState === lowState ? [] : ['freshness-state-mismatch'],
  });
}
