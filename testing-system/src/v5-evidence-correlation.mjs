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
  const clockBoundMs = clockMeasurement && typeof clockMeasurement.method === 'string' && clockMeasurement.method.trim()
    && Number.isFinite(clockMeasurement.boundMs) && clockMeasurement.boundMs >= 0
    ? clockMeasurement.boundMs
    : null;
  const clockMethod = typeof clockMeasurement?.method === 'string' && clockMeasurement.method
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
        incompleteObservations.push({ domain, index: i, eventId: item?.eventId ?? null });
        continue;
      }
      const timeField = domain === 'source' ? 'sourceMonotonicMs' : domain === 'service' ? 'receivedAtUtcMs' : 'browserMonotonicMs';
      if (typeof item.eventId !== 'string' || typeof item[scopeField] !== 'string'
        || !Number.isFinite(item[timeField]) || item[timeField] < 0
        || !Number.isSafeInteger(item[seqField]) || item[seqField] < 0) {
        incompleteObservations.push({ domain, index: i, eventId: item.eventId, reason: 'invalid-seq' });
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

  const allEventIds = new Set([...sourceMap.keys(), ...serviceMap.keys(), ...Array.from(browserMap.values(), (item) => item.eventId)]);
  const missingObservations = [];
  const timeline = [];

  for (const eventId of allEventIds) {
    const src = sourceMap.get(eventId) ?? null;
    const svc = serviceMap.get(eventId) ?? null;
    const browsers = [...browserMap.values()].filter((item) => item.eventId === eventId);
    const brw = browsers[0] ?? null;
    const missingDomains = [];
    if (!src) missingDomains.push('source');
    if (!svc) missingDomains.push('service');
    if (!brw) missingDomains.push('browser');
    for (const participant of expectedParticipantAliasIds) {
      if (!browsers.some((item) => item.participantAliasId === participant)) missingDomains.push(`browser:${participant}`);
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
