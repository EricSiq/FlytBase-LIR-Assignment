import {
  V5_PILOT_ONLY_GROUP,
  validateV5SyntheticManifestSchema,
  verifyV5SyntheticManifest,
} from './v5-family-fixtures.mjs';
import { validateV5CorrelatedEvidence } from './v5-evidence-correlation.mjs';
import { buildAdjudicationPacket } from './v5-adjudication-packet.mjs';
import { projectForReview, scanCaseVariedCanaries } from './review-projection.mjs';

const BUNDLE_TOP_KEYS = new Set(['schemaVersion', 'scope', 'manifest', 'correlatedEvidence', 'projectionInput']);
const SCOPE_KEYS = new Set(['runId', 'participantId', 'deviceId', 'expectedEvidenceIds']);
const PROJECTION_INPUT_KEYS = new Set(['runId', 'participantId', 'deviceId', 'windowStartUtcMs', 'windowEndUtcMs', 'records']);
const FORBIDDEN_EXPORT_KEYS = new Set(['evaluatorAliasMap', 'evaluatorPrivate', 'faultKind', 'faultSchedule', 'injectorId', 'scenarioActions', 'split']);

function isPlainObj(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function hasOnlyKeys(obj, allowed) {
  return isPlainObj(obj) && Object.keys(obj).every((k) => allowed.has(k));
}

function isCpStr(v, min, max) {
  if (typeof v !== 'string') return false;
  const len = Array.from(v).length;
  return len >= min && len <= max;
}

function hasAnyForbiddenKey(value) {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(hasAnyForbiddenKey);
  for (const [k, v] of Object.entries(value)) {
    if (FORBIDDEN_EXPORT_KEYS.has(k) || hasAnyForbiddenKey(v)) return true;
  }
  return false;
}

/**
 * Runtime schema validator for testing-system/contracts/v5-research-bundle.v1.schema.json.
 */
export function validateV5ResearchBundleSchema(bundle) {
  if (!hasOnlyKeys(bundle, BUNDLE_TOP_KEYS)) return { ok: false, error: 'invalid-bundle-shape' };
  if (bundle.schemaVersion !== 1) return { ok: false, error: 'invalid-schema-version' };

  const { scope, manifest, correlatedEvidence, projectionInput } = bundle;
  if (!hasOnlyKeys(scope, SCOPE_KEYS)
    || !isCpStr(scope.runId, 1, 120)
    || !isCpStr(scope.participantId, 1, 120)
    || !isCpStr(scope.deviceId, 1, 120)
    || !Array.isArray(scope.expectedEvidenceIds)
    || scope.expectedEvidenceIds.length < 1 || scope.expectedEvidenceIds.length > 200
    || scope.expectedEvidenceIds.some((id) => !isCpStr(id, 1, 120))) {
    return { ok: false, error: 'invalid-bundle-scope-shape' };
  }
  if (!isPlainObj(manifest) || !isPlainObj(correlatedEvidence)) {
    return { ok: false, error: 'invalid-bundle-payload-objects' };
  }
  if (!hasOnlyKeys(projectionInput, PROJECTION_INPUT_KEYS)
    || !isCpStr(projectionInput.runId, 1, 120)
    || !isCpStr(projectionInput.participantId, 1, 120)
    || !isCpStr(projectionInput.deviceId, 1, 120)
    || !Number.isSafeInteger(projectionInput.windowStartUtcMs) || projectionInput.windowStartUtcMs < 0
    || !Number.isSafeInteger(projectionInput.windowEndUtcMs) || projectionInput.windowEndUtcMs < 0
    || !Array.isArray(projectionInput.records) || projectionInput.records.length < 1 || projectionInput.records.length > 10000
    || projectionInput.records.some((r) => !isPlainObj(r))) {
    return { ok: false, error: 'invalid-projection-input-shape' };
  }
  return { ok: true };
}

/**
 * Verifies an offline synthetic v5 research bundle (manifest + bytes + correlated evidence
 * + review projection) and exports ONLY the reviewerPacket with explicit research-only,
 * unauthenticated-provenance, datasetApproved: false, and blind-boundary BLOCKED status.
 */
export function verifyAndExportV5ResearchBundle({
  bundle,
  fixtureContentsByPath = {},
  canaries = [],
} = {}) {
  const schemaCheck = validateV5ResearchBundleSchema(bundle);
  if (!schemaCheck.ok) return { ok: false, error: schemaCheck.error };

  if (scanCaseVariedCanaries(bundle, canaries).leaked) {
    return { ok: false, error: 'canary-leakage-detected' };
  }

  const manifestSchemaCheck = validateV5SyntheticManifestSchema(bundle.manifest);
  if (!manifestSchemaCheck.ok) return { ok: false, error: manifestSchemaCheck.error };

  const manifestIntegrity = verifyV5SyntheticManifest({
    manifest: bundle.manifest,
    fixtureContentsByPath,
  });
  if (!manifestIntegrity.ok) {
    return { ok: false, error: 'manifest-integrity-failed', details: manifestIntegrity.errors };
  }

  const correlatedCheck = validateV5CorrelatedEvidence(bundle.correlatedEvidence);
  if (!correlatedCheck.ok) return { ok: false, error: correlatedCheck.error };

  const { scope, projectionInput, manifest, correlatedEvidence } = bundle;
  if (scope.runId !== projectionInput.runId
    || scope.participantId !== projectionInput.participantId
    || scope.deviceId !== projectionInput.deviceId) {
    return { ok: false, error: 'scope-projection-identity-mismatch' };
  }
  if (scope.runId.startsWith('lir-v5-pilot-')) {
    return { ok: false, error: 'pilot-run-excluded-from-bundle' };
  }
  const boundLineage = manifest.lineageRecords.find((r) => r.runId === scope.runId);
  if (!boundLineage || boundLineage.group === V5_PILOT_ONLY_GROUP || boundLineage.split === V5_PILOT_ONLY_GROUP) {
    return { ok: false, error: 'unreferenced-or-pilot-run-scope' };
  }
  if (new Set(scope.expectedEvidenceIds).size !== scope.expectedEvidenceIds.length) {
    return { ok: false, error: 'duplicate-expected-evidence-ids' };
  }
  const timelineByEventId = new Map(correlatedEvidence.timeline.map((item) => [item.eventId, item]));
  if (timelineByEventId.size !== correlatedEvidence.timeline.length) {
    return { ok: false, error: 'duplicate-timeline-event-ids' };
  }
  for (const eventId of scope.expectedEvidenceIds) {
    if (!timelineByEventId.has(eventId)) {
      return { ok: false, error: 'missing-scoped-evidence-binding' };
    }
  }

  const projectionResult = projectForReview({
    runId: projectionInput.runId,
    participantId: projectionInput.participantId,
    deviceId: projectionInput.deviceId,
    windowStartUtcMs: projectionInput.windowStartUtcMs,
    windowEndUtcMs: projectionInput.windowEndUtcMs,
    records: projectionInput.records,
    canaries,
  });
  if (!projectionResult.ok) return { ok: false, error: projectionResult.error };

  const packetResult = buildAdjudicationPacket({
    projectionResult,
    correlatedEvidence,
  });
  if (!packetResult.ok) return { ok: false, error: packetResult.error };

  // Export ONLY reviewerPacket; never include evaluatorPrivate, evaluatorAliasMap, or manifest splits.
  const { reviewerPacket } = packetResult;
  // A caller-provided correlated flag alone cannot establish even structural completeness.
  const allExpectedCorrelated = scope.expectedEvidenceIds.every((id) => {
    const item = timelineByEventId.get(id);
    return item?.correlated === true && item.source !== null && item.service !== null
      && item.browser !== null && item.browsers.length > 0;
  });
  const evidenceCompleteness = allExpectedCorrelated
    && correlatedEvidence.browserCoverageStatus === 'expected-participants-specified'
    && correlatedEvidence.missingObservations.length === 0
    && correlatedEvidence.duplicateEvents.length === 0
    && correlatedEvidence.outOfOrderEvents.length === 0
    && correlatedEvidence.incompleteObservations.length === 0
    && correlatedEvidence.correlatedCount > 0
    ? 'caller-reported-complete-unverified'
    : 'inconclusive-incomplete-evidence';

  const exported = {
    ok: true,
    schemaVersion: 1,
    researchOnly: true,
    provenanceStatus: 'unauthenticated-local-integrity-only',
    digestIntegrityStatus: 'local-sha256-verified-bytes-only',
    datasetApproved: false,
    blindEvaluationStatus: 'BLOCKED',
    blindEvaluationReason: 'boundary-claims-not-independently-verified',
    humanLabel: 'unknown',
    evidenceBindingStatus: 'caller-asserted-not-bound-to-artifact-or-projection',
    evidenceCompleteness,
    timingStatus: correlatedEvidence.timingStatus,
    ageSensitiveLabelsAllowed: false,
    verifiedArtifacts: manifestIntegrity.verifiedArtifacts,
    reviewerPacket,
  };

  if (hasAnyForbiddenKey(exported) || scanCaseVariedCanaries(exported, canaries).leaked) {
    return { ok: false, error: 'forbidden-or-canary-leak-in-export' };
  }
  return exported;
}
