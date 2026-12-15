import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateAttempt } from '../src/validate-attempt.mjs';
import { SCHEMA_VERSION } from '../src/contracts.mjs';

function baseEvents(runId, startMs) {
  const id = (seq, ts) => ({
    schemaVersion: 1,
    runId,
    sourceEpoch: 1,
    sourceId: 'w1',
    deviceId: 'drone-1',
    topic: 'flytbase/drone-1/telemetry/global_position',
    sequence: seq,
    sourceTsUtcMs: ts,
  });
  const sourceEvents = Array.from({ length: 45 }, (_, seq) => ({
    schemaVersion: SCHEMA_VERSION,
    kind: 'source_emit',
    tsUtcMs: startMs + seq * 500,
    monoMs: seq * 500,
    identity: id(seq, startMs + seq * 500),
    payload: { speed: { horizontal: 5 } },
  }));
  const backendEvents = [{ schemaVersion: SCHEMA_VERSION, kind: 'fault_event', event: 'applied', faultKind: 'socket-drop', tsUtcMs: startMs + 5500, monoMs: 5500 }];
  const clientEvents = [
    { schemaVersion: SCHEMA_VERSION, kind: 'client_subscribe', tsUtcMs: startMs, monoMs: 0, topic: 'devices' },
    ...['heartbeat', 'global_position', 'attitude', 'battery', 'flight_status', 'alerts', 'video'].map(a => ({
      schemaVersion: SCHEMA_VERSION, kind: 'client_subscribe', tsUtcMs: startMs, monoMs: 0, topic: `flytbase/drone-1/telemetry/${a}`,
    })),
    ...['heartbeat', 'dock'].map(a => ({
      schemaVersion: SCHEMA_VERSION, kind: 'client_subscribe', tsUtcMs: startMs, monoMs: 0, topic: `flytbase/dock-1/telemetry/${a}`,
    })),
    { schemaVersion: SCHEMA_VERSION, kind: 'client_receive', tsUtcMs: startMs + 24000, monoMs: 24000, identity: id(0, startMs) },
  ];
  return { sourceEvents, backendEvents, clientEvents };
}

test('validateAttempt catches nonzero sequence start, grounded movement, and missing clean-tail recovery', () => {
  const startMs = 1_000_000;
  const { sourceEvents, backendEvents, clientEvents } = baseEvents('r1', startMs);
  sourceEvents[0].identity.sequence = 1; // nonzero start
  sourceEvents.push({
    schemaVersion: SCHEMA_VERSION,
    kind: 'source_emit',
    tsUtcMs: startMs + 1000,
    monoMs: 1000,
    identity: { ...sourceEvents[0].identity, topic: 'flytbase/drone-1/telemetry/flight_status', sequence: 0 },
    payload: { flight_status: 'in_flight' },
  });
  const errs = validateAttempt({
    run: { id: 'r1', droneCount: 1, durationSeconds: 30, faults: [{ kind: 'socket-drop', startSeconds: 5 }], drones: [{ scheduledCommands: [] }] },
    sourceEvents,
    backendEvents,
    clientEvents: clientEvents.filter(e => e.kind !== 'client_receive').concat({ ...clientEvents.at(-1), tsUtcMs: startMs + 1000 }),
    recordingStartUtcMs: startMs,
    recordingEndUtcMs: startMs + 30000,
    drainEndUtcMs: startMs + 42000,
    requiredDrainMs: 10000,
  });
  assert.ok(errs.includes('source-sequence-start-nonzero'));
  assert.ok(errs.includes('grounded-drone-moved:drone-1'));
  assert.ok(errs.includes('clean-tail-no-client-recovery'));
});
