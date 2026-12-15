const states = new Set(['live', 'delayed', 'stale', 'disconnected', 'unavailable']);

// Fixture-level deterministic example; caller is responsible for deriving the
// expected state from independently validated evidence and for matching windows.
export function compareFreshness({ observation, expectedState, evidenceSufficient, environmentAvailable }) {
  if (environmentAvailable !== true) return { verdict: 'BLOCKED', reason: 'environment-unavailable' };
  if (evidenceSufficient !== true || !states.has(expectedState) || !observation || !states.has(observation.displayedState) || typeof observation.evidenceId !== 'string' || !observation.evidenceId) return { verdict: 'INCONCLUSIVE', reason: 'insufficient-evidence' };
  return expectedState === observation.displayedState
    ? { verdict: 'PASS', evidenceRefs: [observation.evidenceId] }
    : { verdict: 'FAIL', reason: 'freshness-state-mismatch', evidenceRefs: [observation.evidenceId] };
}
