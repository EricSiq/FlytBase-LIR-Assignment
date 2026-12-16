const ALLOWED_CLOCK_DOMAINS = new Set(['sourceMonotonicMs', 'serviceReceivedAtUtcMs', 'browserMonotonicMs']);

/**
 * Evaluates a cross-clock measurement protocol between two distinct clock domains.
 * RTT alone never establishes a cross-clock offset or drift bound.
 * Caller-supplied bounds remain 'reported-bounded' (never verified) and cannot authorize
 * age-sensitive labels without independent review.
 */
export function evaluateClockMeasurement({
  domainA = 'sourceMonotonicMs',
  domainB = 'browserMonotonicMs',
  method = null,
  intervalMs = null,
  coveredIntervalMs = null,
  rttSamplesMs = [],
  clockStepDetected = null,
  asymmetricDelayDetected = null,
  reportedDriftPpm = null,
  reportedBoundMs = null,
} = {}) {
  const unknown = (reason) => ({ status: 'unknown', reason, boundMs: null, ageSensitiveLabelsAllowed: false });
  if (!ALLOWED_CLOCK_DOMAINS.has(domainA) || !ALLOWED_CLOCK_DOMAINS.has(domainB) || domainA === domainB) {
    return unknown('invalid-clock-domains');
  }
  if (typeof method !== 'string' || !method.trim()) return unknown('missing-measurement-method');
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) return unknown('invalid-measurement-interval');
  if (coveredIntervalMs !== null && (!Number.isFinite(coveredIntervalMs) || coveredIntervalMs < intervalMs)) {
    return unknown('incomplete-interval-coverage');
  }
  if (clockStepDetected === true) return unknown('clock-step-detected');
  if (asymmetricDelayDetected === true) return unknown('asymmetric-delay-unbounded');
  if (reportedDriftPpm !== null && (!Number.isFinite(reportedDriftPpm) || reportedDriftPpm < 0 || reportedDriftPpm > 500)) {
    return unknown('excessive-or-invalid-drift');
  }
  if (!Array.isArray(rttSamplesMs) || rttSamplesMs.length === 0 || rttSamplesMs.some((s) => !Number.isFinite(s) || s < 0)) {
    return unknown('missing-or-invalid-rtt-samples');
  }
  // RTT alone gives no bound on the offset or drift between distinct clocks.
  if (!Number.isFinite(reportedBoundMs) || reportedBoundMs < 0) return unknown('missing-or-invalid-reported-bound');
  // Non-null coverage was checked above; missing coverage is reported after the sample checks.
  if (coveredIntervalMs === null) return unknown('incomplete-interval-coverage');
  if (!Number.isFinite(reportedDriftPpm)) return unknown('missing-drift-observation');
  if (clockStepDetected !== false || asymmetricDelayDetected !== false) return unknown('missing-clock-fault-observation');
  return {
    status: 'reported-bounded',
    reason: 'caller-reported-requires-independent-review',
    domainA,
    domainB,
    method: method.trim(),
    intervalMs,
    coveredIntervalMs,
    reportedDriftPpm,
    sampleCount: rttSamplesMs.length,
    boundMs: reportedBoundMs,
    ageSensitiveLabelsAllowed: false,
  };
}
