import { assertValidFinding } from './validate.mjs';

/**
 * Deterministically evaluates correlated service and two-browser evidence for:
 * (1) healthy shared-marker delivery and (2) disconnect/reconnect convergence.
 * Missing evidence never becomes PASS or unsupported FAIL.
 */
export function evaluateTwoParticipantSlice({
  findingId = 'f-slice-1',
  requirementId = 'FR-4.3',
  requirementVersion = 'v1',
  scenarioId = 'two-participant-reconnect-marker-slice',
  runId,
  policyVersion = 'provisional-v1',
  observedAtIso,
  targetVerified,
  environmentAvailable,
  environmentReason = null,
  browserEvidenceA,
  browserEvidenceB,
  serviceEvents,
  expectedMarkerId,
  expectedLatestSeq,
}) {
  const base = {
    schemaVersion: 1,
    findingId,
    requirementId,
    requirementVersion,
    scenarioId,
    runId,
    ruleId: 'two-participant-slice-v1',
    policyVersion,
    observedAt: observedAtIso,
    reproduction: 'Isolated two-browser shared-marker and disconnect/reconnect check',
  };

  if (environmentAvailable !== true || targetVerified !== true) {
    return assertValidFinding({
      ...base,
      verdict: 'BLOCKED',
      evidenceRefs: [],
      uncertainty: [environmentReason || 'isolated-target-or-browser-unavailable'],
    });
  }

  const missing = [];
  if (!browserEvidenceA?.evidenceId) missing.push('missing-browser-A-evidence');
  if (!browserEvidenceB?.evidenceId) missing.push('missing-browser-B-evidence');
  if (!serviceEvents?.evidenceId || !Array.isArray(serviceEvents.events)) missing.push('missing-service-events');
  if (!expectedMarkerId || !Number.isInteger(expectedLatestSeq)) missing.push('missing-expected-correlation');

  if (missing.length > 0) {
    return assertValidFinding({
      ...base,
      verdict: 'INCONCLUSIVE',
      evidenceRefs: [browserEvidenceA?.evidenceId, browserEvidenceB?.evidenceId, serviceEvents?.evidenceId].filter(Boolean),
      uncertainty: missing,
    });
  }

  const evidenceRefs = [serviceEvents.evidenceId, browserEvidenceA.evidenceId, browserEvidenceB.evidenceId];
  const serviceHasMarker = serviceEvents.events.some(
    (e) => e.kind === 'marker_added' && (e.payload?.eventId === expectedMarkerId || e.eventId === expectedMarkerId),
  );
  if (!serviceHasMarker) {
    return assertValidFinding({
      ...base,
      verdict: 'INCONCLUSIVE',
      evidenceRefs,
      uncertainty: ['expected-marker-absent-from-service-log'],
    });
  }

  const aSeesMarker = Array.isArray(browserEvidenceA.visibleMarkerIds) && browserEvidenceA.visibleMarkerIds.includes(expectedMarkerId);
  const bSeesMarker = Array.isArray(browserEvidenceB.visibleMarkerIds) && browserEvidenceB.visibleMarkerIds.includes(expectedMarkerId);
  const bReconnected = browserEvidenceB.reconnected === true
    && browserEvidenceB.connectionStatus === 'connected'
    && browserEvidenceB.latestSeq >= expectedLatestSeq
    && browserEvidenceB.staleDisplayedAsLive !== true;

  if (aSeesMarker && bSeesMarker && bReconnected) {
    return assertValidFinding({
      ...base,
      verdict: 'PASS',
      evidenceRefs,
      uncertainty: [],
    });
  }

  const failureReasons = [];
  if (!aSeesMarker) failureReasons.push('marker-missing-in-browser-A');
  if (!bSeesMarker) failureReasons.push('marker-missing-in-browser-B');
  if (!bReconnected) failureReasons.push('browser-B-failed-reconnect-convergence');

  return assertValidFinding({
    ...base,
    verdict: 'FAIL',
    evidenceRefs,
    uncertainty: failureReasons,
  });
}
