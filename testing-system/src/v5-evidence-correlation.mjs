/**
 * Correlates synthetic source, service, and browser observations by explicit eventId
 * while keeping sequence scopes and clock domains distinct.
 * Never fabricates a cross-clock bound: unmeasured clocks yield clockUncertaintyMs: null and timingStatus: 'unknown'.
 */
export function correlateSourceServiceBrowserEvidence({
  sourceEvents = [],
  serviceEvents = [],
  browserObservations = [],
  expectedParticipantAliasIds = [],
  clockMeasurement = null,
} = {}) {
  const clockBoundMs = clockMeasurement && typeof clockMeasurement.method === 'string' && clockMeasurement.method.trim() && Array.from(clockMeasurement.method).length <= 120
    && Number.isFinite(clockMeasurement.boundMs) && clockMeasurement.boundMs >= 0
    ? clockMeasurement.boundMs
    : null;
  const clockMethod = typeof clockMeasurement?.method === 'string' && clockMeasurement.method && Array.from(clockMeasurement.method).length <= 120
    ? clockMeasurement.method
    : 'unmeasured';
  // A caller's measurement is reported, not independently verified.
  const timingStatus = clockBoundMs === null ? 'unknown' : 'reported-bounded';

  const incompleteObservations = [];
  const duplicateEvents = [];
  const outOfOrderEvents = [];

  const indexDomain = (items, domain, requiredFields, seqField, scopeField) => {
    const byEventId = new Map();
    const lastSeqByScope = new Map();
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (!item || typeof item !== 'object' || requiredFields.some((f) => item[f] === undefined || item[f] === null || item[f] === '')) {
        incompleteObservations.push({ domain, index: i, eventId: typeof item?.eventId === 'string' ? item.eventId : null });
        continue;
      }
      const timeField = domain === 'source' ? 'sourceMonotonicMs' : domain === 'service' ? 'receivedAtUtcMs' : 'browserMonotonicMs';
      if (typeof item.eventId !== 'string' || typeof item[scopeField] !== 'string'
        || !Number.isFinite(item[timeField]) || item[timeField] < 0
        || !Number.isSafeInteger(item[seqField]) || item[seqField] < 0) {
        incompleteObservations.push({ domain, index: i, eventId: typeof item.eventId === 'string' ? item.eventId : null, reason: 'invalid-seq' });
        continue;
      }
      const key = domain === 'browser' ? JSON.stringify([item.eventId, item[scopeField]]) : item.eventId;
      if (byEventId.has(key)) {
        duplicateEvents.push({ domain, eventId: item.eventId, seq: item[seqField] });
        continue;
      }
      byEventId.set(key, item);
      const scopeKey = `${domain}:${item[scopeField]}`;
      const prevSeq = lastSeqByScope.get(scopeKey);
      if (prevSeq !== undefined && item[seqField] < prevSeq) {
        outOfOrderEvents.push({ domain, scope: item[scopeField], eventId: item.eventId, seq: item[seqField], prevSeq });
      }
      lastSeqByScope.set(scopeKey, item[seqField]);
    }
    return byEventId;
  };

  const sourceMap = indexDomain(sourceEvents, 'source', ['eventId', 'sourceAttemptId', 'sourceSeq', 'sourceMonotonicMs'], 'sourceSeq', 'sourceAttemptId');
  const serviceMap = indexDomain(serviceEvents, 'service', ['eventId', 'incidentId', 'incidentSeq', 'receivedAtUtcMs'], 'incidentSeq', 'incidentId');
  const browserMap = indexDomain(browserObservations, 'browser', ['eventId', 'participantAliasId', 'observedSeq', 'browserMonotonicMs'], 'observedSeq', 'participantAliasId');

  const browsersByEventId = new Map();
  for (const item of browserMap.values()) {
    const list = browsersByEventId.get(item.eventId);
    if (list) list.push(item);
    else browsersByEventId.set(item.eventId, [item]);
  }
  const allEventIds = new Set([...sourceMap.keys(), ...serviceMap.keys(), ...browsersByEventId.keys()]);
  const missingObservations = [];
  const timeline = [];

  for (const eventId of allEventIds) {
    const src = sourceMap.get(eventId) ?? null;
    const svc = serviceMap.get(eventId) ?? null;
    const browsers = browsersByEventId.get(eventId) ?? [];
    const brw = browsers[0] ?? null;
    const missingDomains = [];
    if (!src) missingDomains.push('source');
    if (!svc) missingDomains.push('service');
    if (!brw) missingDomains.push('browser');
    const observedParticipants = new Set(browsers.map((item) => item.participantAliasId));
    for (const participant of expectedParticipantAliasIds) {
      if (!observedParticipants.has(participant)) missingDomains.push(`browser:${participant}`);
    }
    if (missingDomains.length > 0) missingObservations.push({ eventId, missingDomains });
    timeline.push({
      eventId,
      source: src ? { sourceAttemptId: src.sourceAttemptId, sourceSeq: src.sourceSeq, sourceMonotonicMs: src.sourceMonotonicMs } : null,
      service: svc ? { incidentId: svc.incidentId, incidentSeq: svc.incidentSeq, receivedAtUtcMs: svc.receivedAtUtcMs } : null,
      browser: brw ? { participantAliasId: brw.participantAliasId, observedSeq: brw.observedSeq, browserMonotonicMs: brw.browserMonotonicMs } : null,
      browsers: browsers.map((item) => ({ participantAliasId: item.participantAliasId, observedSeq: item.observedSeq, browserMonotonicMs: item.browserMonotonicMs })),
      correlated: missingDomains.length === 0,
    });
  }

  return {
    schemaVersion: 1,
    provenanceStatus: 'caller-asserted-unverified',
    ageSensitiveLabelsAllowed: false,
    clockMethod,
    clockUncertaintyMs: clockBoundMs,
    timingStatus,
    browserCoverageStatus: expectedParticipantAliasIds.length ? 'expected-participants-specified' : 'unknown',
    correlatedCount: timeline.filter((t) => t.correlated).length,
    missingObservations,
    duplicateEvents,
    outOfOrderEvents,
    incompleteObservations,
    timeline,
  };
}

const CORRELATED_EVIDENCE_KEYS = new Set([
  'schemaVersion', 'provenanceStatus', 'ageSensitiveLabelsAllowed', 'clockMethod',
  'clockUncertaintyMs', 'timingStatus', 'browserCoverageStatus', 'correlatedCount',
  'missingObservations', 'duplicateEvents', 'outOfOrderEvents', 'incompleteObservations', 'timeline',
]);

/**
 * Runtime validator for testing-system/contracts/v5-correlated-evidence.v1.schema.json.
 */
export function validateV5CorrelatedEvidence(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)
    || !Object.keys(raw).every((k) => CORRELATED_EVIDENCE_KEYS.has(k))) {
    return { ok: false, error: 'invalid-correlated-evidence-shape' };
  }
  if (raw.schemaVersion !== 1) return { ok: false, error: 'invalid-schema-version' };
  if (raw.provenanceStatus !== 'caller-asserted-unverified' || raw.ageSensitiveLabelsAllowed !== false) {
    return { ok: false, error: 'unverified-provenance-or-clock-assertion' };
  }
  if (typeof raw.clockMethod !== 'string' || !raw.clockMethod || Array.from(raw.clockMethod).length > 120
    || !(raw.clockUncertaintyMs === null || (Number.isFinite(raw.clockUncertaintyMs) && raw.clockUncertaintyMs >= 0))
    || !['unknown', 'reported-bounded'].includes(raw.timingStatus)
    || !['unknown', 'expected-participants-specified'].includes(raw.browserCoverageStatus)
    || !Number.isSafeInteger(raw.correlatedCount) || raw.correlatedCount < 0) {
    return { ok: false, error: 'invalid-correlated-summary-fields' };
  }
  if (!['missingObservations', 'duplicateEvents', 'outOfOrderEvents', 'incompleteObservations', 'timeline'].every((k) => Array.isArray(raw[k]))) {
    return { ok: false, error: 'invalid-correlated-arrays' };
  }
  const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const shape = (v, required, optional = []) => object(v) && required.every((k) => Object.hasOwn(v, k)) && Object.keys(v).every((k) => required.includes(k) || optional.includes(k));
  const str = (v) => typeof v === 'string' && v.length > 0;
  const seq = (v) => Number.isSafeInteger(v) && v >= 0;
  const domain = (v) => ['source', 'service', 'browser'].includes(v);
  const observation = (v, scope, sequence, time) => shape(v, [scope, sequence, time]) && str(v[scope]) && seq(v[sequence]) && Number.isFinite(v[time]) && v[time] >= 0;
  const browser = (v) => observation(v, 'participantAliasId', 'observedSeq', 'browserMonotonicMs');
  if (raw.missingObservations.some((v) => !shape(v, ['eventId', 'missingDomains']) || !str(v.eventId) || !Array.isArray(v.missingDomains) || !v.missingDomains.every(str))
    || raw.duplicateEvents.some((v) => !shape(v, ['domain', 'eventId', 'seq']) || !domain(v.domain) || !str(v.eventId) || !seq(v.seq))
    || raw.outOfOrderEvents.some((v) => !shape(v, ['domain', 'scope', 'eventId', 'seq', 'prevSeq']) || !domain(v.domain) || !str(v.scope) || !str(v.eventId) || !seq(v.seq) || !seq(v.prevSeq))
    || raw.incompleteObservations.some((v) => !shape(v, ['domain', 'index', 'eventId'], ['reason']) || !domain(v.domain) || !seq(v.index) || !(v.eventId === null || typeof v.eventId === 'string') || (Object.hasOwn(v, 'reason') && typeof v.reason !== 'string'))
    || raw.timeline.some((v) => !shape(v, ['eventId', 'source', 'service', 'browser', 'browsers', 'correlated']) || !str(v.eventId)
      || !(v.source === null || observation(v.source, 'sourceAttemptId', 'sourceSeq', 'sourceMonotonicMs'))
      || !(v.service === null || observation(v.service, 'incidentId', 'incidentSeq', 'receivedAtUtcMs'))
      || !(v.browser === null || browser(v.browser)) || !Array.isArray(v.browsers) || !v.browsers.every(browser) || typeof v.correlated !== 'boolean')) {
    return { ok: false, error: 'invalid-correlated-array-item' };
  }
  return { ok: true };
}
