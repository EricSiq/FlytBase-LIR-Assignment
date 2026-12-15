import { MAP_CONTRACT_V1 } from '../../shared-contracts/src/validate.mjs';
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
  clockUncertaintyMs = null,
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
  if (!Number.isSafeInteger(targetSeq) || targetSeq < 0) missing.push('missing-target-seq');
  if (typeof displayedState !== 'string' || !displayedState) missing.push('missing-displayed-state');
  if (!Number.isSafeInteger(displayedSeq) || displayedSeq < 0) missing.push('missing-displayed-seq');
  if (!['connected', 'disconnected', 'reconnecting', 'closed'].includes(connectionStatus)) missing.push('missing-or-unknown-connection-status');

  if (missing.length > 0) {
    return assertValidFinding({
      ...base,
      verdict: 'INCONCLUSIVE',
      evidenceRefs: evidenceRef ? [evidenceRef] : [],
      uncertainty: missing,
    });
  }

  const hasTargetSeq = events.some((ev) => Number.isSafeInteger(ev?.seq) && ev.seq === targetSeq);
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

  if (displayedSeq > targetSeq) {
    return assertValidFinding({ ...base, verdict: 'INCONCLUSIVE', evidenceRefs: [evidenceRef], uncertainty: ['displayed-sequence-ahead-of-source-evidence'] });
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

  if (!Number.isSafeInteger(lastUpdateUtcMs) || lastUpdateUtcMs < 0
    || !Number.isSafeInteger(observedAtUtcMs) || observedAtUtcMs < 0) {
    return assertValidFinding({
      ...base,
      verdict: 'INCONCLUSIVE',
      evidenceRefs: [evidenceRef],
      uncertainty: ['insufficient-timing-evidence'],
    });
  }

  if (!Number.isFinite(clockUncertaintyMs) || clockUncertaintyMs < 0) {
    return assertValidFinding({ ...base, verdict: 'INCONCLUSIVE', evidenceRefs: [evidenceRef], uncertainty: ['clock-uncertainty-unavailable'] });
  }
  if (!Number.isFinite(thresholds?.liveMaxAgeMs) || !Number.isFinite(thresholds?.delayedMaxAgeMs)
    || thresholds.liveMaxAgeMs < 0 || thresholds.delayedMaxAgeMs < thresholds.liveMaxAgeMs) {
    return assertValidFinding({ ...base, verdict: 'INCONCLUSIVE', evidenceRefs: [evidenceRef], uncertainty: ['invalid-freshness-thresholds'] });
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

/**
 * Evaluates whether an older participant position overwrote a newer position after reconnect.
 * Missing or incomplete source/browser position evidence yields INCONCLUSIVE, never PASS or FAIL.
 */
export function evaluateOlderPositionCase({
  findingId = 'f-older-position-1',
  requirementId = 'FR-2.2',
  scenarioId = 'older-position-overwrites-newer',
  runId = 'run-position-1',
  observedAtIso = new Date().toISOString(),
  evidenceRef = 'position-evidence-1',
  expectedLatestPosition,
  displayedPosition,
  reconnected = null,
  ruleId = 'slice-position-monotonic-v1',
  policyVersion = 'provisional-v1',
} = {}) {
  const base = {
    schemaVersion: 1,
    findingId,
    requirementId,
    requirementVersion: 'v1',
    scenarioId,
    runId,
    ruleId,
    policyVersion,
    observedAt: observedAtIso,
    reproduction: 'older-position-overwrites-newer-after-reconnect',
  };

  if (reconnected !== true) {
    return assertValidFinding({
      ...base,
      verdict: 'INCONCLUSIVE',
      evidenceRefs: [evidenceRef],
      uncertainty: ['reconnect-not-observed'],
    });
  }

  const hasValidPos = (p) => Boolean(p) && Number.isFinite(p.lat) && p.lat >= -90 && p.lat <= 90
    && Number.isFinite(p.lon) && p.lon >= -180 && p.lon <= 180 && Number.isSafeInteger(p.seq) && p.seq >= 0;
  if (!hasValidPos(expectedLatestPosition) || !hasValidPos(displayedPosition)) {
    return assertValidFinding({
      ...base,
      verdict: 'INCONCLUSIVE',
      evidenceRefs: [evidenceRef],
      uncertainty: ['insufficient-position-evidence'],
    });
  }

  if (displayedPosition.seq < expectedLatestPosition.seq) {
    return assertValidFinding({
      ...base,
      verdict: 'FAIL',
      evidenceRefs: [evidenceRef],
      uncertainty: ['older-position-overwrote-newer'],
    });
  }

  if (displayedPosition.seq > expectedLatestPosition.seq) {
    return assertValidFinding({ ...base, verdict: 'INCONCLUSIVE', evidenceRefs: [evidenceRef], uncertainty: ['displayed-sequence-ahead-of-source-evidence'] });
  }

  if (displayedPosition.lat !== expectedLatestPosition.lat || displayedPosition.lon !== expectedLatestPosition.lon) {
    return assertValidFinding({
      ...base,
      verdict: 'FAIL',
      evidenceRefs: [evidenceRef],
      uncertainty: ['displayed-position-mismatch'],
    });
  }

  return assertValidFinding({
    ...base,
    verdict: 'PASS',
    evidenceRefs: [evidenceRef],
    uncertainty: [],
  });
}

/**
 * Evaluates a T4.3 map coordinate/identity placement check against MAP_CONTRACT_V1.
 * Missing coordinate/identity/timestamp evidence or unsupported CRS yields INCONCLUSIVE.
 */
export function evaluateMapPlacementCase({
  findingId = 'f-map-1',
  requirementId = 'FR-2.3',
  scenarioId = 'map-coordinate-attribution',
  runId = 'run-map-1',
  observedAtIso = new Date().toISOString(),
  evidenceRef = 'map-evidence-1',
  expected,
  observed,
  provisionalToleranceDeg = MAP_CONTRACT_V1.provisionalToleranceDeg,
  ruleId = 'slice-map-crs-v1',
  policyVersion = MAP_CONTRACT_V1.policyVersion,
} = {}) {
  const base = {
    schemaVersion: 1,
    findingId,
    requirementId,
    requirementVersion: 'v1',
    scenarioId,
    runId,
    ruleId,
    policyVersion,
    observedAt: observedAtIso,
    reproduction: 'provisional-unapproved-tolerance; video-T2.6-T4.4-incomplete',
  };

  const validEntity = (x) => Boolean(x)
    && typeof x.entityId === 'string' && x.entityId.length > 0
    && Number.isFinite(x.lat) && x.lat >= -90 && x.lat <= 90
    && Number.isFinite(x.lon) && x.lon >= -180 && x.lon <= 180
    && Number.isSafeInteger(x.timestampUtcMs) && x.timestampUtcMs >= 0;

  if (!validEntity(expected) || !validEntity(observed)) {
    return assertValidFinding({
      ...base,
      verdict: 'INCONCLUSIVE',
      evidenceRefs: [evidenceRef],
      uncertainty: ['insufficient-map-evidence'],
    });
  }

  if (observed.coordinateSystem !== MAP_CONTRACT_V1.coordinateSystem) {
    return assertValidFinding({
      ...base,
      verdict: 'INCONCLUSIVE',
      evidenceRefs: [evidenceRef],
      uncertainty: ['unsupported-coordinate-system'],
    });
  }

  if (!Number.isFinite(provisionalToleranceDeg) || provisionalToleranceDeg < 0 || observed.timestampUtcMs !== expected.timestampUtcMs) {
    return assertValidFinding({ ...base, verdict: 'INCONCLUSIVE', evidenceRefs: [evidenceRef], uncertainty: ['invalid-tolerance-or-time-mismatch'] });
  }

  if (observed.entityId !== expected.entityId) {
    return assertValidFinding({
      ...base,
      verdict: 'FAIL',
      evidenceRefs: [evidenceRef],
      uncertainty: ['wrong-device-attribution'],
    });
  }

  const latErr = Math.abs(observed.lat - expected.lat);
  const rawLongitudeDifference = Math.abs(observed.lon - expected.lon);
  const lonErr = Math.min(rawLongitudeDifference, 360 - rawLongitudeDifference);
  if (latErr > provisionalToleranceDeg || lonErr > provisionalToleranceDeg) {
    return assertValidFinding({
      ...base,
      verdict: 'FAIL',
      evidenceRefs: [evidenceRef],
      uncertainty: ['map-coordinate-exceeds-provisional-tolerance'],
    });
  }

  return assertValidFinding({
    ...base,
    verdict: 'PASS',
    evidenceRefs: [evidenceRef],
    uncertainty: [],
  });
}

/**
 * Evaluates T2.6/T4.4 video feed identity and decoded-frame progress.
 * Unavailable media source yields BLOCKED; missing decoded-frame evidence yields INCONCLUSIVE.
 */
export function evaluateVideoFeedCase({
  findingId = 'f-video-1',
  requirementId = 'FR-2.3',
  scenarioId = 'video-decoded-frame-progress',
  runId = 'run-video-1',
  observedAtIso = new Date().toISOString(),
  evidenceRef = 'video-evidence-1',
  mediaSourceAvailable = false,
  expectedFeedId = null,
  observedFeedId = null,
  statusBadge = null,
  decodedFramesBefore = null,
  decodedFramesAfter = null,
  observationWindowMs = null,
  ruleId = 'slice-video-frames-v1',
  policyVersion = 'provisional-v1',
} = {}) {
  const base = {
    schemaVersion: 1,
    findingId,
    requirementId,
    requirementVersion: 'v1',
    scenarioId,
    runId,
    ruleId,
    policyVersion,
    observedAt: observedAtIso,
    reproduction: 'video-T2.6-T4.4-requires-isolated-media-source-and-decoded-frames',
  };

  if (mediaSourceAvailable !== true) {
    return assertValidFinding({
      ...base,
      verdict: 'BLOCKED',
      evidenceRefs: [],
      uncertainty: ['media-service-unavailable'],
    });
  }

  if (typeof expectedFeedId !== 'string' || !expectedFeedId
    || typeof observedFeedId !== 'string' || !observedFeedId
    || !Number.isSafeInteger(decodedFramesBefore) || decodedFramesBefore < 0
    || !Number.isSafeInteger(decodedFramesAfter) || decodedFramesAfter < 0) {
    return assertValidFinding({
      ...base,
      verdict: 'INCONCLUSIVE',
      evidenceRefs: [evidenceRef],
      uncertainty: ['insufficient-decoded-frame-evidence'],
    });
  }

  if (observedFeedId !== expectedFeedId) {
    return assertValidFinding({
      ...base,
      verdict: 'FAIL',
      evidenceRefs: [evidenceRef],
      uncertainty: ['wrong-video-feed-identity'],
    });
  }

  if (decodedFramesAfter < decodedFramesBefore) {
    return assertValidFinding({ ...base, verdict: 'INCONCLUSIVE', evidenceRefs: [evidenceRef], uncertainty: ['decoded-frame-counter-reset'] });
  }

  if (!Number.isFinite(observationWindowMs) || observationWindowMs < 1000) {
    return assertValidFinding({ ...base, verdict: 'INCONCLUSIVE', evidenceRefs: [evidenceRef], uncertainty: ['insufficient-frame-observation-window'] });
  }

  if (decodedFramesAfter === decodedFramesBefore) {
    return assertValidFinding({
      ...base,
      verdict: statusBadge === 'live' ? 'FAIL' : 'INCONCLUSIVE',
      evidenceRefs: [evidenceRef],
      uncertainty: [statusBadge === 'live' ? 'frozen-video-displayed-as-live' : 'no-decoded-frame-progress'],
    });
  }

  return assertValidFinding({
    ...base,
    verdict: 'PASS',
    evidenceRefs: [evidenceRef],
    uncertainty: [],
  });
}
