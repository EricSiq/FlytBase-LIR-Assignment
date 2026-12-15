import { compareFreshness } from './freshness-check.mjs';
import { assertValidFinding } from './validate.mjs';

/**
 * Evaluates a vertical-slice freshness observation and emits a schema-validated finding:v1 object.
 * Missing evidence or unavailable environment can never produce PASS or FAIL.
 */
export function evaluateFreshnessFinding({
  findingId,
  requirementId,
  requirementVersion,
  scenarioId,
  runId,
  ruleId,
  policyVersion,
  observedAtIso,
  observation,
  expectedState,
  evidenceSufficient,
  environmentAvailable,
  uncertaintyReasons = [],
  reproduction = '',
}) {
  const result = compareFreshness({ observation, expectedState, evidenceSufficient, environmentAvailable });
  const reasons = [...uncertaintyReasons];
  if ((result.verdict === 'INCONCLUSIVE' || result.verdict === 'BLOCKED') && reasons.length === 0) {
    reasons.push(result.reason);
  }

  const finding = {
    schemaVersion: 1,
    findingId,
    requirementId,
    requirementVersion,
    scenarioId,
    runId,
    verdict: result.verdict,
    evidenceRefs: result.evidenceRefs ?? [],
    ruleId,
    policyVersion,
    observedAt: observedAtIso,
    uncertainty: reasons,
    reproduction,
  };

  return assertValidFinding(finding);
}
