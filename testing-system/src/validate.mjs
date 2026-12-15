const ID_RE = /^[A-Za-z0-9._-]{1,80}$(?![\s\S])/;
const REF_RE = /^[A-Za-z0-9._-]{1,100}$(?![\s\S])/;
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
  return typeof v === 'string' && Array.from(v).length >= 1 && Array.from(v).length <= max;
}

function validDateTime(value) {
  if (typeof value !== 'string') return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:[Zz]|([+-])(\d{2}):(\d{2}))$(?![\s\S])/.exec(value);
  if (!m) return false;
  const [, y, mo, d, h, mi, sec, , oh, om] = m;
  const year = Number(y), month = Number(mo), day = Number(d);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1]
    && Number(h) <= 23 && Number(mi) <= 59 && Number(sec) <= 59
    && (oh === undefined || (Number(oh) <= 23 && Number(om) <= 59));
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
  if (!validDateTime(raw.observedAt)) {
    return { ok: false, error: 'invalid-observed-at' };
  }
  if (!Array.isArray(raw.uncertainty) || raw.uncertainty.length > 20
    || !raw.uncertainty.every((u) => typeof u === 'string' && Array.from(u).length <= 500)) {
    return { ok: false, error: 'invalid-uncertainty' };
  }
  if (typeof raw.reproduction !== 'string' || Array.from(raw.reproduction).length > 2000) {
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
    if (typeof mt.provider !== 'string' || Array.from(mt.provider).length > 100 || typeof mt.model !== 'string' || Array.from(mt.model).length > 150
      || typeof mt.promptTemplateVersion !== 'string' || Array.from(mt.promptTemplateVersion).length > 80
      || typeof mt.redaction !== 'string' || Array.from(mt.redaction).length > 500
      || !Array.isArray(mt.traceRefs) || mt.traceRefs.length > 50 || !mt.traceRefs.every((r) => typeof r === 'string' && REF_RE.test(r))) {
      return { ok: false, error: 'invalid-model-trace-fields' };
    }
  }
  if (raw.humanReview !== undefined && raw.humanReview !== null) {
    const hr = raw.humanReview;
    if (!isPlainObject(hr) || !hasOnlyKeys(hr, HUMAN_REVIEW_KEYS)) return { ok: false, error: 'invalid-human-review' };
    if (!REVIEW_STATUSES.has(hr.reviewStatus)) return { ok: false, error: 'invalid-human-review-status' };
    if (hr.reviewEvidenceRef !== null && (typeof hr.reviewEvidenceRef !== 'string' || Array.from(hr.reviewEvidenceRef).length > 100)) {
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

const FINDING_V2_KEYS = new Set([
  ...FINDING_KEYS,
  'conflictingEvidenceRefs', 'missingEvidence', 'toolHistory',
]);
const MODEL_TRACE_V2_KEYS = new Set([
  ...MODEL_TRACE_KEYS,
  'modelVersion', 'calibrationStatus', 'abstained', 'abstentionReason', 'baselineScore', 'featureContributions',
]);
const TOOL_HISTORY_KEYS = new Set(['toolName', 'status', 'evidenceRefs']);
const TOOL_HISTORY_STATUSES = new Set(['OK', 'ERROR', 'BLOCKED', 'TIMEOUT']);
const CALIBRATION_STATUSES = new Set(['calibrated', 'uncalibrated', 'not-applicable']);
const CONTRIBUTION_KEYS = new Set(['feature', 'value', 'contribution', 'missing']);

/**
 * Runtime validator for testing-system/contracts/finding.v2.schema.json.
 * Preserves v1 verdict/evidence invariants while validating provenance, toolHistory, and XAI fields.
 */
export function validateFindingV2(raw) {
  if (!isPlainObject(raw) || !hasOnlyKeys(raw, FINDING_V2_KEYS)) return { ok: false, error: 'invalid-finding-shape' };
  if (raw.schemaVersion !== 2) return { ok: false, error: 'invalid-schema-version' };
  if (!Array.isArray(raw.conflictingEvidenceRefs) || raw.conflictingEvidenceRefs.length > 100
    || !raw.conflictingEvidenceRefs.every((r) => typeof r === 'string' && REF_RE.test(r))) {
    return { ok: false, error: 'invalid-conflicting-evidence-refs' };
  }
  if (!Array.isArray(raw.missingEvidence) || raw.missingEvidence.length > 20
    || !raw.missingEvidence.every((m) => typeof m === 'string' && m.length <= 200)) {
    return { ok: false, error: 'invalid-missing-evidence' };
  }
  if (!Array.isArray(raw.toolHistory) || raw.toolHistory.length > 50) {
    return { ok: false, error: 'invalid-tool-history' };
  }
  for (const item of raw.toolHistory) {
    if (!isPlainObject(item) || !hasOnlyKeys(item, TOOL_HISTORY_KEYS)
      || !isNonEmptyStr(item.toolName, 80) || !TOOL_HISTORY_STATUSES.has(item.status)
      || !Array.isArray(item.evidenceRefs) || item.evidenceRefs.length > 50
      || !item.evidenceRefs.every((r) => typeof r === 'string' && REF_RE.test(r))) {
      return { ok: false, error: 'invalid-tool-history-entry' };
    }
  }

  let normalizedModelTrace = null;
  if (raw.modelTrace !== undefined && raw.modelTrace !== null) {
    const mt = raw.modelTrace;
    if (!isPlainObject(mt) || !hasOnlyKeys(mt, MODEL_TRACE_V2_KEYS)) return { ok: false, error: 'invalid-model-trace' };
    if (mt.modelVersion !== undefined && mt.modelVersion !== null && (typeof mt.modelVersion !== 'string' || mt.modelVersion.length > 80)) {
      return { ok: false, error: 'invalid-model-version' };
    }
    if (mt.calibrationStatus !== undefined && !CALIBRATION_STATUSES.has(mt.calibrationStatus)) {
      return { ok: false, error: 'invalid-calibration-status' };
    }
    if (mt.abstained !== undefined && typeof mt.abstained !== 'boolean') {
      return { ok: false, error: 'invalid-abstained' };
    }
    if (mt.abstentionReason !== undefined && mt.abstentionReason !== null && (typeof mt.abstentionReason !== 'string' || mt.abstentionReason.length > 200)) {
      return { ok: false, error: 'invalid-abstention-reason' };
    }
    if (mt.baselineScore !== undefined && mt.baselineScore !== null && (typeof mt.baselineScore !== 'number' || !Number.isFinite(mt.baselineScore))) {
      return { ok: false, error: 'invalid-baseline-score' };
    }
    if (mt.featureContributions !== undefined) {
      if (!Array.isArray(mt.featureContributions) || mt.featureContributions.length > 64) {
        return { ok: false, error: 'invalid-feature-contributions' };
      }
      for (const fc of mt.featureContributions) {
        if (!isPlainObject(fc) || !hasOnlyKeys(fc, CONTRIBUTION_KEYS)
          || !isNonEmptyStr(fc.feature, 80)
          || (fc.value !== null && typeof fc.value !== 'number' && typeof fc.value !== 'string' && typeof fc.value !== 'boolean')
          || (typeof fc.value === 'number' && !Number.isFinite(fc.value))
          || typeof fc.contribution !== 'number' || !Number.isFinite(fc.contribution)
          || typeof fc.missing !== 'boolean') {
          return { ok: false, error: 'invalid-feature-contribution-entry' };
        }
      }
    }
    normalizedModelTrace = {
      provider: mt.provider,
      model: mt.model,
      promptTemplateVersion: mt.promptTemplateVersion,
      traceRefs: mt.traceRefs,
      redaction: mt.redaction,
    };
  }

  const v1Projection = {
    schemaVersion: 1,
    findingId: raw.findingId,
    requirementId: raw.requirementId,
    requirementVersion: raw.requirementVersion,
    scenarioId: raw.scenarioId,
    runId: raw.runId,
    verdict: raw.verdict,
    evidenceRefs: raw.evidenceRefs,
    ruleId: raw.ruleId,
    policyVersion: raw.policyVersion,
    observedAt: raw.observedAt,
    uncertainty: raw.uncertainty,
    reproduction: raw.reproduction,
    modelTrace: normalizedModelTrace,
    humanReview: raw.humanReview ?? null,
  };
  const baseCheck = validateFinding(v1Projection);
  if (!baseCheck.ok) return baseCheck;
  return { ok: true, value: raw };
}

export function assertValidFindingV2(finding) {
  const checked = validateFindingV2(finding);
  if (!checked.ok) throw new Error(`invalid-finding-v2-emitted: ${checked.error}`);
  return Object.freeze(finding);
}

/**
 * Opt-in upgrade from finding:v1 to finding:v2 without mutating the v1 input.
 */
export function upgradeFindingV1ToV2(v1Finding, {
  conflictingEvidenceRefs = [],
  missingEvidence = [],
  toolHistory = [],
} = {}) {
  const base = validateFinding(v1Finding);
  if (!base.ok) return base;
  const cloned = structuredClone(v1Finding);
  return validateFindingV2({
    ...cloned,
    schemaVersion: 2,
    conflictingEvidenceRefs: structuredClone(conflictingEvidenceRefs),
    missingEvidence: structuredClone(missingEvidence),
    toolHistory: structuredClone(toolHistory),
  });
}

/**
 * Rollback projection from finding:v2 to finding:v1.
 */
export function downgradeFindingV2ToV1(v2Finding, { allowLossy = false } = {}) {
  const checked = validateFindingV2(v2Finding);
  if (!checked.ok) return checked;
  const modelExtras = v2Finding.modelTrace && Object.keys(v2Finding.modelTrace).some((key) => !MODEL_TRACE_KEYS.has(key));
  if (!allowLossy && (v2Finding.conflictingEvidenceRefs.length || v2Finding.missingEvidence.length || v2Finding.toolHistory.length || modelExtras)) {
    return { ok: false, error: 'lossy-finding-downgrade' };
  }
  const mt = v2Finding.modelTrace ? {
    provider: v2Finding.modelTrace.provider,
    model: v2Finding.modelTrace.model,
    promptTemplateVersion: v2Finding.modelTrace.promptTemplateVersion,
    traceRefs: v2Finding.modelTrace.traceRefs,
    redaction: v2Finding.modelTrace.redaction,
  } : null;
  return validateFinding({
    schemaVersion: 1,
    findingId: v2Finding.findingId,
    requirementId: v2Finding.requirementId,
    requirementVersion: v2Finding.requirementVersion,
    scenarioId: v2Finding.scenarioId,
    runId: v2Finding.runId,
    verdict: v2Finding.verdict,
    evidenceRefs: v2Finding.evidenceRefs,
    ruleId: v2Finding.ruleId,
    policyVersion: v2Finding.policyVersion,
    observedAt: v2Finding.observedAt,
    uncertainty: v2Finding.uncertainty,
    reproduction: v2Finding.reproduction,
    modelTrace: mt,
    humanReview: v2Finding.humanReview ?? null,
  });
}
