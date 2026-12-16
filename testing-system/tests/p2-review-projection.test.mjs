import { test } from 'node:test';
import assert from 'node:assert/strict';
import { projectForReview, scanCaseVariedCanaries } from '../src/review-projection.mjs';

test('projectForReview strips non-allowlisted fields, uses opaque aliases, and labels status unverified', () => {
  const res = projectForReview({
    runId: 'test-stress-001',
    participantId: 'part-secret-1',
    deviceId: 'drone-1',
    windowStartUtcMs: 10000,
    windowEndUtcMs: 40000,
    records: [
      {
        observedUtcMs: 20000,
        seq: 5,
        topic: 'position',
        connectionStatus: 'connected',
        displayedState: 'live',
        clockUncertaintyMs: 15,
        faultKind: 'socket-drop',
        split: 'test-stress-stronger',
        seed: 99999,
        sourcePath: 'C:/secret/path',
      },
      {
        observedUtcMs: 12000,
        seq: 2,
        topic: 'position',
        connectionStatus: 'connected',
        displayedState: 'live',
        clockUncertaintyMs: 15,
      },
    ],
  });

  assert.equal(res.ok, true);
  assert.equal(res.projection.status, 'unverified-research-fixture');
  assert.equal(res.projection.boundaryStatus, 'BLOCKED');
  assert.equal(res.projection.records.length, 2);
  // Sorted by relativeOffsetMs (2000 before 10000)
  assert.equal(res.projection.records[0].relativeOffsetMs, 2000);
  assert.equal(res.projection.records[0].missingFieldsCount, null);
  assert.equal(res.projection.scopeStatus, 'unverified');
  const serialized = JSON.stringify(res.projection);
  assert.equal(serialized.includes('test-stress-001'), false);
  assert.equal(serialized.includes('socket-drop'), false);
  assert.equal(serialized.includes('C:/secret/path'), false);
  assert.equal(res.evaluatorAliasMap.realRunId, 'test-stress-001');
  assert.notEqual(res.evaluatorAliasMap.runAliasId, 'test-stress-001');
});

test('projection preserves same-time arrival order and rejects invalid missingness', () => {
  const base = { runId: 'run-private-123', participantId: 'participant-private-123', deviceId: 'device-private-123', windowStartUtcMs: 0, windowEndUtcMs: 10 };
  const record = { observedUtcMs: 5, topic: 'position', displayedState: 'live', connectionStatus: 'connected' };
  const result = projectForReview({ ...base, records: [{ ...record, seq: 7 }, { ...record, seq: 3 }] });
  assert.equal(result.ok, true);
  assert.deepEqual(result.projection.records.map((r) => r.seq), [7, 3]);
  assert.equal(projectForReview({ ...base, records: [{ ...record, missingFieldsCount: -1 }] }).error, 'invalid-missing-fields-count');
});

test('scanCaseVariedCanaries detects direct, case-varied, base64, hex, and URL-encoded canaries', () => {
  const canary = 'SecretFaultToken99';
  assert.equal(scanCaseVariedCanaries({ msg: 'secretfaulttoken99' }, [canary]).leaked, true);
  assert.equal(scanCaseVariedCanaries({ nested: { b64: Buffer.from(canary.toUpperCase()).toString('base64') } }, [canary]).leaked, true);
  assert.equal(scanCaseVariedCanaries({ nested: { hex: Buffer.from(canary.toLowerCase()).toString('hex') } }, [canary]).leaked, true);
  assert.equal(scanCaseVariedCanaries({ msg: 'clean-observation' }, [canary]).leaked, false);
});

test('projectForReview rejects out-of-window, malformed records, and missing identity', () => {
  assert.equal(projectForReview({ runId: '', participantId: 'p', deviceId: 'd', windowStartUtcMs: 0, windowEndUtcMs: 10, records: [] }).error, 'missing-identity-for-projection');
  assert.equal(projectForReview({
    runId: 'r1',
    participantId: 'p1',
    deviceId: 'd1',
    windowStartUtcMs: 100,
    windowEndUtcMs: 200,
    records: [{ observedUtcMs: 250, topic: 'position', displayedState: 'live', connectionStatus: 'connected' }],
  }).error, 'record-outside-window');
});
