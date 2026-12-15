const ID_RE = /^[A-Za-z0-9._-]{1,80}$/;
const REF_RE = /^[A-Za-z0-9._-]{1,100}$/;
const VERDICTS = new Set(['PASS', 'FAIL', 'INCONCLUSIVE', 'BLOCKED']);
const FINDING_KEYS = new Set([
  'schemaVersion', 'findingId', 'requirementId', 'requirementVersion', 'scenarioId',
  'runId', 'verdict', 'evidenceRefs', 'ruleId', 'policyVersion', 'observedAt',
  'uncertainty', 'reproduction', 'modelTrace', 'humanReview',
]);
const REQ_KEYS = new Set([
  'id', 'version', 'userIntent', 'invariant', 'checkId',
  'requiredEvidence', 'unknownConditions', 'policyVersion',
]);
const MODEL_TRACE_KEYS = new Set(['provider', 'model', 'promptTemplateVersion', 'traceRefs', 'redaction']);
const HUMAN_REVIEW_KEYS = new Set(['reviewStatus', 'reviewEvidenceRef']);
const REVIEW_STATUSES = new Set(['unreviewed', 'confirmed', 'overridden']);

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function isNonEmptyStr(v, max) {
  return typeof v === 'string' && v.length >= 1 && v.length <= max;
}

function hasOnlyKeys(obj, allowed) {
  return Object.keys(obj).every((k) => allowed.has(k));
}

/**
 * Runtime validator for testing-system/contracts/requirement.schema.json (v1).
 */
export function validateRequirement(raw) {
  if (!isPlainObject(raw) || !hasOnlyKeys(raw, REQ_KEYS)) return { ok: false, error: 'invalid-requirement-shape' };
  if (typeof raw.id !== 'string' || !ID_RE.test(raw.id)) return { ok: false, error: 'invalid-id' };
  if (!isNonEmptyStr(raw.version, 40) || !isNonEmptyStr(raw.policyVersion, 40)) return { ok: false, error: 'invalid-version' };
  if (!isNonEmptyStr(raw.userIntent, 1000) || !isNonEmptyStr(raw.invariant, 1000)) return { ok: false, error: 'invalid-text' };
  if (typeof raw.checkId !== 'string' || !ID_RE.test(raw.checkId)) return { ok: false, error: 'invalid-check-id' };
  if (!Array.isArray(raw.requiredEvidence) || raw.requiredEvidence.length < 1 || raw.requiredEvidence.length > 20
    || !raw.requiredEvidence.every((e) => isNonEmptyStr(e, 100))) {
    return { ok: false, error: 'invalid-required-evidence' };
  }
  if (!Array.isArray(raw.unknownConditions) || raw.unknownConditions.length > 20
    || !raw.unknownConditions.every((u) => isNonEmptyStr(u, 500))) {
    return { ok: false, error: 'invalid-unknown-conditions' };
  }
  return { ok: true, value: raw };
}

/**
 * Runtime validator for testing-system/contracts/finding.schema.json (v1).
 * Enforces evidenceRefs >= 1 for PASS/FAIL and uncertainty >= 1 for INCONCLUSIVE/BLOCKED.
 */
export function validateFinding(raw) {
  if (!isPlainObject(raw) || !hasOnlyKeys(raw, FINDING_KEYS)) return { ok: false, error: 'invalid-finding-shape' };
  if (raw.schemaVersion !== 1) return { ok: false, error: 'invalid-schema-version' };
  for (const key of ['findingId', 'requirementId', 'scenarioId', 'runId', 'ruleId']) {
    if (!isNonEmptyStr(raw[key], 80)) return { ok: false, error: `invalid-${key}` };
  }
  if (!isNonEmptyStr(raw.requirementVersion, 40) || !isNonEmptyStr(raw.policyVersion, 40)) {
    return { ok: false, error: 'invalid-version' };
  }
  if (!VERDICTS.has(raw.verdict)) return { ok: false, error: 'invalid-verdict' };
  if (!Array.isArray(raw.evidenceRefs) || raw.evidenceRefs.length > 100
    || !raw.evidenceRefs.every((r) => typeof r === 'string' && REF_RE.test(r))) {
    return { ok: false, error: 'invalid-evidence-refs' };
  }
  if (typeof raw.observedAt !== 'string' || Number.isNaN(Date.parse(raw.observedAt))) {
    return { ok: false, error: 'invalid-observed-at' };
  }
  if (!Array.isArray(raw.uncertainty) || raw.uncertainty.length > 20
    || !raw.uncertainty.every((u) => typeof u === 'string' && u.length <= 500)) {
    return { ok: false, error: 'invalid-uncertainty' };
  }
  if (typeof raw.reproduction !== 'string' || raw.reproduction.length > 2000) {
    return { ok: false, error: 'invalid-reproduction' };
  }
  if ((raw.verdict === 'PASS' || raw.verdict === 'FAIL') && raw.evidenceRefs.length < 1) {
    return { ok: false, error: 'missing-evidence-for-decisive-verdict' };
  }
  if ((raw.verdict === 'INCONCLUSIVE' || raw.verdict === 'BLOCKED') && raw.uncertainty.length < 1) {
    return { ok: false, error: 'missing-uncertainty-for-non-decisive-verdict' };
  }
  if (raw.modelTrace !== undefined && raw.modelTrace !== null) {
    const mt = raw.modelTrace;
    if (!isPlainObject(mt) || !hasOnlyKeys(mt, MODEL_TRACE_KEYS)) return { ok: false, error: 'invalid-model-trace' };
    if (typeof mt.provider !== 'string' || mt.provider.length > 100 || typeof mt.model !== 'string' || mt.model.length > 150
      || typeof mt.promptTemplateVersion !== 'string' || mt.promptTemplateVersion.length > 80
      || typeof mt.redaction !== 'string' || mt.redaction.length > 500
      || !Array.isArray(mt.traceRefs) || mt.traceRefs.length > 50 || !mt.traceRefs.every((r) => typeof r === 'string' && REF_RE.test(r))) {
      return { ok: false, error: 'invalid-model-trace-fields' };
    }
  }
  if (raw.humanReview !== undefined && raw.humanReview !== null) {
    const hr = raw.humanReview;
    if (!isPlainObject(hr) || !hasOnlyKeys(hr, HUMAN_REVIEW_KEYS)) return { ok: false, error: 'invalid-human-review' };
    if (!REVIEW_STATUSES.has(hr.reviewStatus)) return { ok: false, error: 'invalid-human-review-status' };
    if (hr.reviewEvidenceRef !== null && (typeof hr.reviewEvidenceRef !== 'string' || hr.reviewEvidenceRef.length > 100)) {
      return { ok: false, error: 'invalid-human-review-ref' };
    }
  }
  return { ok: true, value: raw };
}

/**
 * Validates a finding:v1 object or throws a deterministic error.
 */
export function assertValidFinding(finding) {
  const checked = validateFinding(finding);
  if (!checked.ok) throw new Error(`invalid-finding-emitted: ${checked.error}`);
  return Object.freeze(finding);
}

const BUDGET_KEYS = new Set(['maxToolCalls', 'maxModelCalls', 'maxWallClockMs', 'maxArtifactBytes']);

/**
 * Runtime validator for testing-system/contracts/budget.schema.json (v1).
 */
export function validateBudget(raw) {
  if (!isPlainObject(raw) || !hasOnlyKeys(raw, BUDGET_KEYS) || Object.keys(raw).length !== 4) {
    return { ok: false, error: 'invalid-budget-shape' };
  }
  const intRange = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
  if (!intRange(raw.maxToolCalls, 0, 1000)) return { ok: false, error: 'invalid-max-tool-calls' };
  if (!intRange(raw.maxModelCalls, 0, 100)) return { ok: false, error: 'invalid-max-model-calls' };
  if (!intRange(raw.maxWallClockMs, 1, 3600000)) return { ok: false, error: 'invalid-max-wall-clock-ms' };
  if (!intRange(raw.maxArtifactBytes, 1, 104857600)) return { ok: false, error: 'invalid-max-artifact-bytes' };
  return { ok: true, value: raw };
}
