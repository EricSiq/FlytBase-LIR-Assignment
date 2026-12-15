/**
 * Separately authored P1 oracle boundary and negative cases.
 * Uses only observable conditions (no hidden fault-injection names).
 */
export const ORACLE_P1_CASES = Object.freeze([
  {
    name: 'unknown-clock-bound-yields-inconclusive',
    input: {
      runId: 'run-p1-oracle-1',
      observedAtIso: '2026-12-16T00:00:00.000Z',
      evidenceRef: 'ev-1',
      events: [{ seq: 1 }],
      targetSeq: 1,
      displayedState: 'live',
      displayedSeq: 1,
      connectionStatus: 'connected',
      lastUpdateUtcMs: 1000,
      observedAtUtcMs: 25000,
      clockUncertaintyMs: null,
    },
    expectedVerdict: 'INCONCLUSIVE',
  },
  {
    name: 'missing-evidence-yields-inconclusive',
    input: {
      runId: 'run-p1-oracle-2',
      observedAtIso: '2026-12-16T00:00:00.000Z',
      evidenceRef: null,
      events: [{ seq: 1 }],
      targetSeq: 1,
      displayedState: 'live',
      displayedSeq: 1,
      connectionStatus: 'connected',
    },
    expectedVerdict: 'INCONCLUSIVE',
  },
  {
    name: 'replay-sequence-regression-yields-fail',
    input: {
      runId: 'run-p1-oracle-3',
      observedAtIso: '2026-12-16T00:00:00.000Z',
      evidenceRef: 'ev-3',
      events: [{ seq: 8 }, { seq: 5 }],
      targetSeq: 8,
      displayedState: 'live',
      displayedSeq: 5,
      connectionStatus: 'connected',
      lastUpdateUtcMs: 10000,
      observedAtUtcMs: 11000,
      clockUncertaintyMs: 0,
    },
    expectedVerdict: 'FAIL',
  },
  {
    name: 'disconnected-shown-as-live-yields-fail',
    input: {
      runId: 'run-p1-oracle-4',
      observedAtIso: '2026-12-16T00:00:00.000Z',
      evidenceRef: 'ev-4',
      events: [{ seq: 1 }],
      targetSeq: 1,
      displayedState: 'live',
      displayedSeq: 1,
      connectionStatus: 'disconnected',
      lastUpdateUtcMs: 1000,
      observedAtUtcMs: 25000,
      clockUncertaintyMs: 50,
    },
    expectedVerdict: 'FAIL',
  },
]);
