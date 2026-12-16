import { createHash } from 'node:crypto';
import { correlateSourceServiceBrowserEvidence } from './v5-evidence-correlation.mjs';

/**
 * Synthetic research-only fixture definitions for proposed v5 scenario families.
 * These are unapproved, unfrozen research fixtures: family names and fixture
 * outcomes never imply human-adjudicated labels or dataset approval.
 */

export const V5_PILOT_ONLY_GROUP = 'pilot-only-not-train-validation-or-test';
export const V5_PROPOSED_SPLITS = Object.freeze(['train', 'validation', 'held-out-test']);

export const V5_RESEARCH_FAMILY_FIXTURES = Object.freeze({
  'marker-reconnect-healthy-v1': Object.freeze({
    familyId: 'marker-reconnect-healthy-v1',
    proposedSplit: 'train',
    role: 'healthy-control',
    fixtureStatus: 'research-fixture-unapproved',
    inferHumanLabelFromFamilyName: false,
    requiresHumanAdjudication: true,
    sequenceScopes: Object.freeze({ source: 'sourceAttemptId', service: 'incidentId', browser: 'participantAliasId' }),
    expectedBehavior: 'After controlled disconnect and reconnect, shared marker and catch-up state converge by matched eventId with no suppression.',
    requiredEvidence: Object.freeze({
      domains: Object.freeze(['source', 'service', 'browser']),
      correlationKey: 'eventId',
      participantFields: Object.freeze(['reconnectObserved', 'markerVisibleAfterReconnect']),
    }),
  }),
  'marker-reconnect-suppression-v1': Object.freeze({
    familyId: 'marker-reconnect-suppression-v1',
    proposedSplit: 'train',
    role: 'defect',
    fixtureStatus: 'research-fixture-unapproved',
    inferHumanLabelFromFamilyName: false,
    requiresHumanAdjudication: true,
    sequenceScopes: Object.freeze({ source: 'sourceAttemptId', service: 'incidentId', browser: 'participantAliasId' }),
    expectedBehavior: 'Shared marker is suppressed for one participant after reconnect.',
    requiredEvidence: Object.freeze({
      domains: Object.freeze(['source', 'service', 'browser']),
      correlationKey: 'eventId',
      participantFields: Object.freeze(['reconnectObserved', 'markerVisibleAfterReconnect']),
    }),
  }),
  'healthy-stale-reconnect-control-v1': Object.freeze({
    familyId: 'healthy-stale-reconnect-control-v1',
    proposedSplit: 'validation',
    role: 'healthy-control',
    fixtureStatus: 'research-fixture-unapproved',
    inferHumanLabelFromFamilyName: false,
    requiresHumanAdjudication: true,
    sequenceScopes: Object.freeze({ source: 'sourceAttemptId', service: 'incidentId', browser: 'participantAliasId' }),
    expectedBehavior: 'After controlled disconnect and reconnect, stale indicator clears on live catch-up, staleShownAsLive is false, and every expected participant observes the post-reconnect eventId.',
    requiredEvidence: Object.freeze({
      domains: Object.freeze(['source', 'service', 'browser']),
      correlationKey: 'eventId',
      participantFields: Object.freeze(['reconnectObserved', 'postReconnectFreshness', 'staleShownAsLive']),
    }),
  }),
  'stale-reconnect-v1': Object.freeze({
    familyId: 'stale-reconnect-v1',
    proposedSplit: 'validation',
    role: 'defect',
    fixtureStatus: 'research-fixture-unapproved',
    inferHumanLabelFromFamilyName: false,
    requiresHumanAdjudication: true,
    sequenceScopes: Object.freeze({ source: 'sourceAttemptId', service: 'incidentId', browser: 'participantAliasId' }),
    expectedBehavior: 'Stale data is displayed as live after reconnect.',
    requiredEvidence: Object.freeze({
      domains: Object.freeze(['source', 'service', 'browser']),
      correlationKey: 'eventId',
      participantFields: Object.freeze(['reconnectObserved', 'postReconnectFreshness', 'staleShownAsLive']),
    }),
  }),
  'healthy-position-reconnect-control-v1': Object.freeze({
    familyId: 'healthy-position-reconnect-control-v1',
    proposedSplit: 'held-out-test',
    role: 'healthy-control',
    fixtureStatus: 'research-fixture-unapproved',
    inferHumanLabelFromFamilyName: false,
    requiresHumanAdjudication: true,
    sequenceScopes: Object.freeze({ source: 'sourceAttemptId', service: 'incidentId', browser: 'participantAliasId' }),
    expectedBehavior: 'After controlled disconnect and reconnect, newer position sequence is preserved per participant scope, olderOverwroteNewer is false, and every expected participant observes the latest correlated eventId.',
    requiredEvidence: Object.freeze({
      domains: Object.freeze(['source', 'service', 'browser']),
      correlationKey: 'eventId',
      participantFields: Object.freeze(['reconnectObserved', 'olderOverwroteNewer', 'postReconnectPositionSeq']),
    }),
  }),
  'older-position-reconnect-v1': Object.freeze({
    familyId: 'older-position-reconnect-v1',
    proposedSplit: 'held-out-test',
    role: 'defect',
    fixtureStatus: 'research-fixture-unapproved',
    inferHumanLabelFromFamilyName: false,
    requiresHumanAdjudication: true,
    sequenceScopes: Object.freeze({ source: 'sourceAttemptId', service: 'incidentId', browser: 'participantAliasId' }),
    expectedBehavior: 'Older position overwrites newer sequence after reconnect.',
    requiredEvidence: Object.freeze({
      domains: Object.freeze(['source', 'service', 'browser']),
      correlationKey: 'eventId',
      participantFields: Object.freeze(['reconnectObserved', 'olderOverwroteNewer', 'postReconnectPositionSeq']),
    }),
  }),
});

/**
 * Evaluates structured synthetic source, service, and browser evidence against a
 * proposed healthy-control family fixture. Correlates strictly by eventId and keeps
 * source (sourceAttemptId), service (incidentId), and browser (participantAliasId)
 * sequence scopes separate. Never infers human labels.
 */
export function evaluateHealthyControlFixture(familyId, evidence) {
  const fixture = V5_RESEARCH_FAMILY_FIXTURES[familyId];
  const base = {
    familyId,
    fixtureStatus: fixture?.fixtureStatus ?? 'unknown-family',
    humanLabel: 'unknown',
    requiresHumanAdjudication: true,
    provenanceAndScopeAssertions: [
      'caller-supplied-events',
      'caller-supplied-expected-participants',
      'requires-independent-review',
    ],
  };
  if (!fixture || fixture.role !== 'healthy-control') {
    return { ...base, verdict: 'INCONCLUSIVE', reason: 'unknown-or-non-control-family' };
  }
  if (!evidence || typeof evidence !== 'object') {
    return { ...base, verdict: 'INCONCLUSIVE', reason: 'missing-evidence' };
  }
  const {
    sourceEvents,
    serviceEvents,
    browserObservations,
    expectedParticipantAliasIds,
    clockMeasurement = null,
    claimsAgeSensitiveFreshness = false,
  } = evidence;

  if (!Array.isArray(sourceEvents) || !Array.isArray(serviceEvents) || !Array.isArray(browserObservations)
    || sourceEvents.length === 0 || serviceEvents.length === 0 || browserObservations.length === 0) {
    return { ...base, verdict: 'INCONCLUSIVE', reason: 'missing-evidence-domains' };
  }
  if (!Array.isArray(expectedParticipantAliasIds) || expectedParticipantAliasIds.length === 0
    || expectedParticipantAliasIds.some((p) => typeof p !== 'string' || !p.trim())) {
    return { ...base, verdict: 'INCONCLUSIVE', reason: 'missing-expected-participants' };
  }
  if (typeof claimsAgeSensitiveFreshness !== 'boolean') {
    return { ...base, verdict: 'INCONCLUSIVE', reason: 'malformed-boolean-observation' };
  }

  const correlated = correlateSourceServiceBrowserEvidence({
    sourceEvents,
    serviceEvents,
    browserObservations,
    expectedParticipantAliasIds,
    clockMeasurement,
  });

  if (correlated.incompleteObservations.length > 0) {
    return { ...base, verdict: 'INCONCLUSIVE', reason: 'incomplete-observations', correlated };
  }
  if (correlated.duplicateEvents.length > 0) {
    return { ...base, verdict: 'INCONCLUSIVE', reason: 'duplicate-observations', correlated };
  }
  if (correlated.outOfOrderEvents.length > 0) {
    return { ...base, verdict: 'INCONCLUSIVE', reason: 'out-of-order-observations', correlated };
  }
  if (correlated.missingObservations.length > 0 || correlated.correlatedCount === 0) {
    return { ...base, verdict: 'INCONCLUSIVE', reason: 'missing-correlated-observations', correlated };
  }

  // Keep sequence scopes distinct: sourceAttemptId, incidentId, and participantAliasId must not mix.
  const sourceScopes = new Set(correlated.timeline.map((t) => t.source?.sourceAttemptId).filter(Boolean));
  const serviceScopes = new Set(correlated.timeline.map((t) => t.service?.incidentId).filter(Boolean));
  if (sourceScopes.size !== 1 || serviceScopes.size !== 1) {
    return { ...base, verdict: 'INCONCLUSIVE', reason: 'ambiguous-sequence-scope', correlated };
  }

  const rawByParticipant = new Map();
  for (const obs of browserObservations) {
    const list = rawByParticipant.get(obs.participantAliasId);
    if (list) list.push(obs);
    else rawByParticipant.set(obs.participantAliasId, [obs]);
  }
  for (const participantId of expectedParticipantAliasIds) {
    if (!rawByParticipant.has(participantId)) {
      return { ...base, verdict: 'INCONCLUSIVE', reason: 'missing-expected-participants', correlated };
    }
  }

  // Identify latest source event by sourceSeq (not array order) and latest participant obs by observedSeq.
  const latestSource = sourceEvents.reduce((best, cur) => (cur.sourceSeq > best.sourceSeq ? cur : best), sourceEvents[0]);
  if (sourceEvents.filter((event) => event.sourceSeq === latestSource.sourceSeq).length !== 1) {
    return { ...base, verdict: 'INCONCLUSIVE', reason: 'ambiguous-latest-source-sequence', correlated };
  }
  for (const participantId of expectedParticipantAliasIds) {
    const items = rawByParticipant.get(participantId);
    if (items.some((obs) => obs.reconnectObserved !== undefined && typeof obs.reconnectObserved !== 'boolean')) {
      return { ...base, verdict: 'INCONCLUSIVE', reason: 'malformed-boolean-observation', correlated };
    }
    const latestObs = items.reduce((best, cur) => (cur.observedSeq > best.observedSeq ? cur : best), items[0]);
    if (items.filter((obs) => obs.observedSeq === latestObs.observedSeq).length !== 1 || latestObs.eventId !== latestSource.eventId || latestObs.reconnectObserved !== true) {
      return { ...base, verdict: 'INCONCLUSIVE', reason: 'reconnect-not-observed', correlated };
    }
  }

  if (familyId === 'healthy-stale-reconnect-control-v1') {
    if (claimsAgeSensitiveFreshness) {
      return { ...base, verdict: 'INCONCLUSIVE', reason: 'unreviewed-or-unknown-clock-bound', correlated };
    }
    for (const [, items] of rawByParticipant) {
      const postReconnect = items.filter((obs) => obs.reconnectObserved === true).sort((a, b) => a.observedSeq - b.observedSeq);
      for (const obs of postReconnect) {
        if (typeof obs.staleShownAsLive !== 'boolean') {
          return { ...base, verdict: 'INCONCLUSIVE', reason: 'malformed-boolean-observation', correlated };
        }
        if (obs.staleShownAsLive === true) {
          return { ...base, verdict: 'FAIL', reason: 'stale-shown-as-live', correlated };
        }
      }
      const latest = postReconnect.reduce((best, cur) => (cur.observedSeq > best.observedSeq ? cur : best), postReconnect[0]);
      if (latest.postReconnectFreshness !== 'live') {
        return { ...base, verdict: 'INCONCLUSIVE', reason: 'post-reconnect-catchup-incomplete', correlated };
      }
    }
    return { ...base, verdict: 'PASS', reason: 'healthy-stale-reconnect-control-satisfied', correlated };
  }

  if (familyId === 'healthy-position-reconnect-control-v1') {
    for (const [, items] of rawByParticipant) {
      const postReconnect = items.filter((obs) => obs.reconnectObserved === true).sort((a, b) => a.observedSeq - b.observedSeq);
      let maxObservedSeq = -1;
      for (const obs of postReconnect) {
        if (typeof obs.olderOverwroteNewer !== 'boolean') {
          return { ...base, verdict: 'INCONCLUSIVE', reason: 'malformed-boolean-observation', correlated };
        }
        if (obs.olderOverwroteNewer === true) {
          return { ...base, verdict: 'FAIL', reason: 'older-position-overwrote-newer', correlated };
        }
        if (typeof obs.positionSequenceScope !== 'string' || !obs.positionSequenceScope.trim()
          || obs.positionSequenceScope !== obs.observedSequenceScope
          || !Number.isSafeInteger(obs.postReconnectPositionSeq) || obs.postReconnectPositionSeq < 0 || obs.postReconnectPositionSeq < maxObservedSeq
          || obs.postReconnectPositionSeq !== obs.observedSeq) {
          return { ...base, verdict: 'INCONCLUSIVE', reason: 'contradictory-position-evidence', correlated };
        }
        maxObservedSeq = obs.postReconnectPositionSeq;
      }
    }
    return { ...base, verdict: 'PASS', reason: 'healthy-position-reconnect-control-satisfied', correlated };
  }

  for (const [, items] of rawByParticipant) {
    const postReconnect = items.filter((obs) => obs.reconnectObserved === true);
    for (const obs of postReconnect) {
      if (typeof obs.markerVisibleAfterReconnect !== 'boolean') {
        return { ...base, verdict: 'INCONCLUSIVE', reason: 'malformed-boolean-observation', correlated };
      }
      if (obs.markerVisibleAfterReconnect === false) {
        return { ...base, verdict: 'FAIL', reason: 'marker-missing-after-reconnect', correlated };
      }
    }
  }
  return { ...base, verdict: 'PASS', reason: 'marker-reconnect-healthy-satisfied', correlated };
}

/**
 * Validates a proposed (unapproved/unfrozen) v5 campaign allocation and lineage records
 * for family/seed split exclusivity and permanent pilot-only exclusion.
 */
export function validateProposedV5Allocation({
  campaignApproved = false,
  campaignFrozen = false,
  splits = {},
  lineageRecords = [],
} = {}) {
  const errors = [];
  const familyToSplit = new Map();
  const seedToSplit = new Map();
  const allocatedPairs = new Set();
  const plannedRunIds = new Map();

  if (!splits || typeof splits !== 'object' || Array.isArray(splits)) {
    return {
      ok: false,
      campaignApproved: false,
      campaignFrozen: false,
      datasetApproved: false,
      provenanceStatus: 'unauthenticated-local-metadata',
      errors: ['invalid-splits'],
      familiesBySplit: {},
    };
  }
  if (!Array.isArray(lineageRecords)) errors.push('invalid-lineage-records');
  for (const split of V5_PROPOSED_SPLITS) if (!Array.isArray(splits[split]) || splits[split].length === 0) errors.push(`missing-or-empty-split:${split}`);

  for (const [splitName, entries] of Object.entries(splits)) {
    if (!V5_PROPOSED_SPLITS.includes(splitName)) {
      errors.push(`invalid-split:${splitName}`);
      continue;
    }
    if (!Array.isArray(entries)) {
      errors.push(`invalid-split-entries:${splitName}`);
      continue;
    }
    for (const entry of entries) {
      const family = entry?.scenarioFamily;
      const seed = entry?.seed;
      const group = entry?.group;
      if (group === V5_PILOT_ONLY_GROUP || (typeof entry?.runId === 'string' && entry.runId.startsWith('lir-v5-pilot-'))) {
        errors.push(`pilot-leakage-into-split:${splitName}:${entry?.runId ?? family}`);
      }
      if (typeof family !== 'string' || !V5_RESEARCH_FAMILY_FIXTURES[family]) {
        errors.push(`unknown-scenario-family:${String(family)}`);
      } else {
        const expectedSplit = V5_RESEARCH_FAMILY_FIXTURES[family].proposedSplit;
        if (expectedSplit !== splitName) {
          errors.push(`family-wrong-proposed-split:${family}:${splitName}:expected-${expectedSplit}`);
        }
        const prevSplit = familyToSplit.get(family);
        if (prevSplit && prevSplit !== splitName) {
          errors.push(`family-split-overlap:${family}:${prevSplit}:${splitName}`);
        }
        familyToSplit.set(family, splitName);
      }
      if (!Number.isSafeInteger(seed) || seed < 1) {
        errors.push(`invalid-seed:${String(seed)}`);
      } else {
        const prevSeedSplit = seedToSplit.get(seed);
        if (prevSeedSplit && prevSeedSplit !== splitName) {
          errors.push(`seed-split-overlap:${seed}:${prevSeedSplit}:${splitName}`);
        }
        seedToSplit.set(seed, splitName);
        if (allocatedPairs.has(JSON.stringify([splitName, family, seed]))) {
          errors.push(`duplicate-planned-entry:${splitName}:${family}:${seed}`);
        }
        allocatedPairs.add(JSON.stringify([splitName, family, seed]));
        if (entry?.runId !== undefined) {
          if (typeof entry.runId !== 'string' || !entry.runId.trim()) errors.push(`invalid-planned-run-id:${splitName}:${family}:${seed}`);
          else plannedRunIds.set(JSON.stringify([splitName, family, seed]), entry.runId);
        }
      }
    }
  }

  const matchedPlannedPairs = new Set();
  const seenRunIds = new Set();
  const nonPilotLineageByRunId = new Map();
  const pilotRunIds = new Set((Array.isArray(lineageRecords) ? lineageRecords : []).filter((rec) => rec?.group === V5_PILOT_ONLY_GROUP && rec?.split === V5_PILOT_ONLY_GROUP && typeof rec?.runId === 'string').map((rec) => rec.runId));
  for (const rec of Array.isArray(lineageRecords) ? lineageRecords : []) {
    if (typeof rec?.runId === 'string' && rec.runId.startsWith('lir-v5-pilot-') && rec?.split !== V5_PILOT_ONLY_GROUP) errors.push(`pilot-lineage-in-split:${rec.runId}`);
    if (rec?.group === V5_PILOT_ONLY_GROUP && V5_PROPOSED_SPLITS.includes(rec?.split)) {
      errors.push(`pilot-lineage-in-split:${rec.runId ?? 'unknown'}`);
      continue;
    }
    if (rec?.group === V5_PILOT_ONLY_GROUP && rec?.split === V5_PILOT_ONLY_GROUP) {
      continue;
    }
    if (pilotRunIds.has(rec?.runId)) errors.push(`pilot-lineage-in-split:${rec.runId}`);
    if (typeof rec?.runId !== 'string' || !rec.runId.trim()) {
      errors.push('lineage-missing-run-id');
    } else if (seenRunIds.has(rec.runId)) {
      errors.push(`duplicate-lineage-run:${rec.runId}`);
    } else {
      seenRunIds.add(rec.runId);
      nonPilotLineageByRunId.set(rec.runId, rec);
    }
    if (!V5_PROPOSED_SPLITS.includes(rec?.split)) {
      errors.push(`lineage-invalid-split:${rec?.runId ?? 'unknown'}`);
    }
    if (typeof rec?.scenarioFamily !== 'string' || familyToSplit.get(rec.scenarioFamily) !== rec?.split) {
      errors.push(`lineage-family-split-mismatch:${rec?.runId ?? 'unknown'}`);
    }
    const pairKey = JSON.stringify([rec?.split, rec?.scenarioFamily, rec?.seed]);
    if (plannedRunIds.has(pairKey) && plannedRunIds.get(pairKey) !== rec?.runId) errors.push(`lineage-planned-run-mismatch:${rec?.runId ?? 'unknown'}`);
    if (!Number.isSafeInteger(rec?.seed) || seedToSplit.get(rec.seed) !== rec?.split || !allocatedPairs.has(pairKey)) {
      errors.push(`lineage-seed-split-mismatch:${rec?.runId ?? 'unknown'}`);
    } else {
      if (matchedPlannedPairs.has(pairKey)) errors.push(`duplicate-lineage-for-planned:${pairKey}`);
      matchedPlannedPairs.add(pairKey);
    }
    if (typeof rec?.codeHash !== 'string' || !/^[a-f0-9]{64}$/i.test(rec.codeHash)) {
      errors.push(`lineage-missing-code-hash:${rec?.runId ?? 'unknown'}`);
    }
  }
  for (const pairKey of allocatedPairs) {
    if (!matchedPlannedPairs.has(pairKey)) {
      errors.push(`missing-lineage-for-planned:${pairKey}`);
    }
  }

  return {
    ok: errors.length === 0,
    campaignApproved: errors.length === 0 && campaignApproved === true,
    campaignFrozen: errors.length === 0 && campaignFrozen === true,
    datasetApproved: false,
    provenanceStatus: 'unauthenticated-local-metadata',
    errors,
    nonPilotLineageByRunId,
    familiesBySplit: Object.fromEntries(
      V5_PROPOSED_SPLITS.map((s) => [s, [...familyToSplit.entries()].filter(([, sp]) => sp === s).map(([f]) => f)]),
    ),
  };
}

const MANIFEST_TOP_KEYS = new Set(['schemaVersion', 'campaignApproved', 'campaignFrozen', 'splits', 'lineageRecords', 'artifacts']);
const SPLIT_ENTRY_KEYS = new Set(['scenarioFamily', 'seed', 'runId', 'group']);
const LINEAGE_KEYS = new Set(['runId', 'group', 'split', 'scenarioFamily', 'seed', 'codeHash', 'artifactPaths']);
const ARTIFACT_KEYS = new Set(['runId', 'path', 'sha256']);

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}
const validString = (v, min, max) => typeof v === 'string' && Array.from(v).length >= min && Array.from(v).length <= max;
const optionalString = (obj, key, max) => !Object.hasOwn(obj, key) || validString(obj[key], 1, max);

/**
 * Runtime schema validator for testing-system/contracts/v5-synthetic-manifest.v1.schema.json.
 */
export function validateV5SyntheticManifestSchema(manifest) {
  if (!isPlainObject(manifest) || !Object.keys(manifest).every((k) => MANIFEST_TOP_KEYS.has(k))) {
    return { ok: false, error: 'invalid-manifest-shape' };
  }
  if (manifest.schemaVersion !== 1) return { ok: false, error: 'invalid-schema-version' };
  if (typeof manifest.campaignApproved !== 'boolean' || typeof manifest.campaignFrozen !== 'boolean') {
    return { ok: false, error: 'invalid-manifest-flags' };
  }
  if (!isPlainObject(manifest.splits) || !V5_PROPOSED_SPLITS.every((s) => Array.isArray(manifest.splits[s]) && manifest.splits[s].length > 0)
    || !Object.keys(manifest.splits).every((k) => V5_PROPOSED_SPLITS.includes(k))) {
    return { ok: false, error: 'invalid-splits-shape' };
  }
  for (const split of V5_PROPOSED_SPLITS) {
    for (const entry of manifest.splits[split]) {
      if (!isPlainObject(entry) || !Object.keys(entry).every((k) => SPLIT_ENTRY_KEYS.has(k))
        || !validString(entry.scenarioFamily, 1, 80) || !Number.isSafeInteger(entry.seed) || entry.seed < 1
        || !optionalString(entry, 'runId', 120) || !optionalString(entry, 'group', 80)) {
        return { ok: false, error: 'invalid-split-entry-shape' };
      }
    }
  }
  if (!Array.isArray(manifest.lineageRecords) || manifest.lineageRecords.length === 0
    || manifest.lineageRecords.some((r) => !isPlainObject(r) || !Object.keys(r).every((k) => LINEAGE_KEYS.has(k))
      || !validString(r.runId, 1, 120) || ![...V5_PROPOSED_SPLITS, V5_PILOT_ONLY_GROUP].includes(r.split)
      || !optionalString(r, 'group', 80) || !optionalString(r, 'scenarioFamily', 80)
      || (Object.hasOwn(r, 'seed') && (!Number.isSafeInteger(r.seed) || r.seed < 1))
      || (Object.hasOwn(r, 'codeHash') && (typeof r.codeHash !== 'string' || !/^[a-fA-F0-9]{64}$/.test(r.codeHash)))
      || (Object.hasOwn(r, 'artifactPaths') && (!Array.isArray(r.artifactPaths) || !r.artifactPaths.length || r.artifactPaths.some((p) => !validString(p, 1, 240)))))) {
    return { ok: false, error: 'invalid-lineage-shape' };
  }
  if (!Array.isArray(manifest.artifacts) || manifest.artifacts.length === 0
    || manifest.artifacts.some((a) => !isPlainObject(a) || !Object.keys(a).every((k) => ARTIFACT_KEYS.has(k))
      || !validString(a.runId, 1, 120) || !validString(a.path, 1, 240) || !/^[A-Za-z0-9._/-]+$/.test(a.path)
      || typeof a.sha256 !== 'string' || !/^[a-fA-F0-9]{64}$/.test(a.sha256))) {
    return { ok: false, error: 'invalid-artifacts-shape' };
  }
  return { ok: true };
}

/**
 * Verifies a synthetic v5 manifest against actual fixture byte payloads, binding every
 * planned (split, scenarioFamily, seed) entry to its lineage record and expected artifact
 * paths and SHA-256 digests. Local hashes check integrity only, not authenticated custody.
 */
export function verifyV5SyntheticManifest({
  manifest,
  fixtureContentsByPath = {},
} = {}) {
  const errors = [];
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return {
      ok: false,
      datasetApproved: false,
      provenanceStatus: 'missing-manifest',
      errors: ['missing-manifest'],
      verifiedArtifacts: 0,
    };
  }
  if (manifest.schemaVersion !== undefined && manifest.schemaVersion !== 1) {
    errors.push('invalid-schema-version');
  }
  if (manifest.schemaVersion === 1) {
    const shape = validateV5SyntheticManifestSchema(manifest);
    if (!shape.ok) errors.push(shape.error);
  }
  if (!fixtureContentsByPath || typeof fixtureContentsByPath !== 'object' || Array.isArray(fixtureContentsByPath)) {
    return { ok: false, datasetApproved: false, provenanceStatus: 'unauthenticated-local-integrity-only', errors: ['invalid-fixture-contents'], verifiedArtifacts: 0 };
  }
  const allocation = validateProposedV5Allocation({
    campaignApproved: manifest.campaignApproved,
    campaignFrozen: manifest.campaignFrozen,
    splits: manifest.splits,
    lineageRecords: manifest.lineageRecords,
  });
  errors.push(...allocation.errors);

  const artifacts = Array.isArray(manifest.artifacts) ? manifest.artifacts : null;
  const seenPaths = new Map();
  const seenCanonicalPaths = new Map();
  let verifiedArtifacts = 0;
  if (!artifacts || artifacts.length === 0) {
    errors.push('missing-manifest-artifacts');
  } else {
    for (const item of artifacts) {
      const path = item?.path;
      const expectedHash = item?.sha256;
      const runId = item?.runId;
      if (typeof path !== 'string' || !/^[A-Za-z0-9._/-]+$/.test(path) || path.split('/').some((part) => !part || part === '.' || part === '..' || part.endsWith('.') || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)) || typeof expectedHash !== 'string' || !/^[a-f0-9]{64}$/i.test(expectedHash)) {
        errors.push(`invalid-artifact-digest-record:${String(path ?? 'unknown')}`);
        continue;
      }
      if (typeof runId !== 'string' || !runId.trim() || runId.startsWith('lir-v5-pilot-')) {
        errors.push(`invalid-artifact-run-id:${path}`);
        continue;
      }
      if (seenPaths.has(path)) {
        errors.push(seenPaths.get(path) !== runId ? `cross-run-artifact-sharing:${path}` : `duplicate-artifact:${path}`);
        continue;
      }
      const canonicalPath = path.toLowerCase();
      if (seenCanonicalPaths.has(canonicalPath)) {
        errors.push(`path-alias-collision:${path}`);
        continue;
      }
      seenPaths.set(path, runId);
      seenCanonicalPaths.set(canonicalPath, path);
      const lineageRec = allocation.nonPilotLineageByRunId?.get(runId);
      if (!lineageRec || !Array.isArray(lineageRec.artifactPaths) || !lineageRec.artifactPaths.includes(path)) {
        errors.push(`unreferenced-artifact:${path}`);
        continue;
      }
      if (!Object.prototype.hasOwnProperty.call(fixtureContentsByPath, path)) {
        errors.push(`missing-artifact-bytes:${path}`);
        continue;
      }
      const bytes = fixtureContentsByPath[path];
      if (typeof bytes !== 'string' && !ArrayBuffer.isView(bytes)) { errors.push(`invalid-artifact-bytes:${path}`); continue; }
      const actualHash = createHash('sha256').update(bytes).digest('hex');
      if (actualHash !== expectedHash.toLowerCase()) {
        errors.push(`artifact-digest-mismatch:${path}`);
      } else verifiedArtifacts += 1;
    }
  }
  if (allocation.nonPilotLineageByRunId) {
    for (const [runId, rec] of allocation.nonPilotLineageByRunId) {
      if (!Array.isArray(rec.artifactPaths) || rec.artifactPaths.length === 0) {
        errors.push(`lineage-missing-artifact-paths:${runId}`);
        continue;
      }
      if (new Set(rec.artifactPaths).size !== rec.artifactPaths.length) errors.push(`duplicate-lineage-artifact:${runId}`);
      for (const expectedPath of rec.artifactPaths) {
        if (seenPaths.get(expectedPath) !== runId) {
          errors.push(`missing-bound-artifact:${runId}:${expectedPath}`);
        }
      }
    }
  }
  for (const path of Object.keys(fixtureContentsByPath)) {
    if (!seenPaths.has(path)) errors.push(`unreferenced-artifact-bytes:${path}`);
  }

  return {
    ok: errors.length === 0,
    campaignApproved: errors.length === 0 ? allocation.campaignApproved : false,
    campaignFrozen: errors.length === 0 ? allocation.campaignFrozen : false,
    datasetApproved: false,
    provenanceStatus: 'unauthenticated-local-integrity-only',
    errors,
    verifiedArtifacts,
  };
}
