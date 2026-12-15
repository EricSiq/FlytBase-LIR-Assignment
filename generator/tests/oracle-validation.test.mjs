import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reconcileStreams } from '../src/reconciler.mjs';
import { referenceAt } from './oracle-reference.mjs';

// Hand-authored expectations are independent of the implementation's transition scheduler.
const topic = 'flytbase/drone-1/telemetry/battery';
const identity = { runId: 'oracle', sourceEpoch: 1, sourceId: 'sim', deviceId: 'drone-1', topic, sequence: 0, sourceTsUtcMs: 1000 };
const input = { sourceEvents: [{ kind: 'source_emit', identity, published: true }], backendEvents: [], clientEvents: [
  { kind: 'client_connect', clientId: 'c', tsUtcMs: 900 },
  { kind: 'client_subscribe', clientId: 'c', topic, tsUtcMs: 950 },
  { kind: 'client_receive', clientId: 'c', topic, tsUtcMs: 1000, identity },
], recordingEndUtcMs: 6000, drainEndUtcMs: 7000, clockUncertaintyMs: 10 };
const cases = [[1000,'live'],[1989,'live'],[1990,'live'],[1991,null],[2000,null],[2010,null],[2011,'delayed'],[3989,'delayed'],[3990,'delayed'],[3991,null],[4010,null],[4011,'stale'],[5000,'stale']];
for (const [time, expected] of cases) test(`independent timeline at ${time} is ${expected}`, () => {
  const rows = reconcileStreams(input).freshnessLabels.filter(x => x.topic === topic && x.tsUtcMs <= time);
  assert.equal(rows.at(-1)?.state, expected);
});

test('blind decision is inconclusive when observation is missing', () => {
  const rows = reconcileStreams({ ...input, clientEvents: input.clientEvents.slice(0, 2) }).deliveryLabels;
  assert.equal(rows[0].outcome, 'unknown');
});

const devicesId = seq => ({ ...identity, deviceId: 'system', topic: 'devices', sequence: seq });
const inventory = (at, seq, present) => ({ kind: 'client_receive', clientId: 'c', topic: 'devices', tsUtcMs: at, identity: devicesId(seq), payload: present ? [{ id: 'drone-1' }] : [] });
const scenarios = [
  { name: 'initial evidence', events: input.clientEvents, at: 1000, expected: 'live' },
  { name: 'normal delayed', events: input.clientEvents, at: 2500, expected: 'delayed' },
  { name: 'normal stale', events: input.clientEvents, at: 4500, expected: 'stale' },
  { name: 'disconnect', events: [...input.clientEvents, { kind: 'client_disconnect', clientId: 'c', tsUtcMs: 1500 }], at: 2500, expected: 'disconnected' },
  { name: 'reconnect stale', events: [...input.clientEvents, { kind: 'client_disconnect', clientId: 'c', tsUtcMs: 1500 }, { kind: 'client_connect', clientId: 'c', tsUtcMs: 4500 }], at: 4500, expected: 'stale' },
  { name: 'before first message', events: input.clientEvents.slice(0, 2), at: 1000, expected: null },
  { name: 'old replay cannot regress', events: [...input.clientEvents, { kind: 'client_receive', clientId: 'c', topic, tsUtcMs: 1800, identity: { ...identity, sequence: 1, sourceTsUtcMs: 1500 } }, { kind: 'client_receive', clientId: 'c', topic, tsUtcMs: 1900, identity }], at: 2000, expected: 'live' },
  { name: 'fresh retained replay', events: [{ kind: 'client_connect', clientId: 'c', tsUtcMs: 900 }, { kind: 'client_receive', clientId: 'c', topic, tsUtcMs: 1000, identity }], at: 1000, expected: 'live' },
  { name: 'stale retained replay', events: [{ kind: 'client_connect', clientId: 'c', tsUtcMs: 4500 }, { kind: 'client_receive', clientId: 'c', topic, tsUtcMs: 4501, identity }], at: 4501, expected: 'stale' },
  { name: 'removed device', events: [...input.clientEvents, inventory(2000, 1, false)], at: 2500, expected: 'unavailable' },
  { name: 'older inventory cannot restore device', events: [...input.clientEvents, inventory(2000, 2, false), inventory(2100, 1, true)], at: 2500, expected: 'unavailable' },
  { name: 'restored device needs fresh evidence', events: [...input.clientEvents, inventory(2000, 1, false), inventory(2100, 2, true)], at: 2200, expected: null },
];
for (const scenario of scenarios) test(`reference scenario: ${scenario.name}`, () => {
  const expected = referenceAt(scenario.events, topic, scenario.at, 0);
  assert.equal(expected, scenario.expected);
  const labels = reconcileStreams({ ...input, clientEvents: scenario.events, clockUncertaintyMs: 0 }).freshnessLabels.filter(x => x.topic === topic && x.tsUtcMs <= scenario.at);
  assert.equal(labels.at(-1)?.state, expected);
});
