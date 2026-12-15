import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reconcileStreams } from '../src/reconciler.mjs';

test('device absence requires received inventory and stale inventory cannot reverse it', () => {
  const topic = 'flytbase/drone-1/telemetry/battery';
  const id = { runId: 'r', sourceEpoch: 1, sourceId: 's', deviceId: 'drone-1', topic, sequence: 0, sourceTsUtcMs: 1000 };
  const inv = seq => ({ ...id, deviceId: 'system', topic: 'devices', sequence: seq });
  const events = [
    { kind: 'client_connect', clientId: 'c', tsUtcMs: 900 },
    { kind: 'client_subscribe', clientId: 'c', topic, tsUtcMs: 950 },
    { kind: 'client_receive', clientId: 'c', topic, tsUtcMs: 1000, identity: id },
    { kind: 'client_receive', clientId: 'c', topic: 'devices', tsUtcMs: 2000, identity: inv(2), payload: [] },
    { kind: 'client_receive', clientId: 'c', topic: 'devices', tsUtcMs: 2100, identity: inv(1), payload: [{ id: 'drone-1' }] },
  ];
  const { freshnessLabels } = reconcileStreams({ sourceEvents: [], backendEvents: [], clientEvents: events, recordingEndUtcMs: 2500, drainEndUtcMs: 3000 });
  const t = freshnessLabels.filter(x => x.topic === topic);
  assert.equal(t.at(-1).state, 'unavailable');
  assert.equal(t.at(-1).tsUtcMs, 2000);
});

test('preserves negative wall-clock differences as uncertain and distinguishes an unsubscribed client', () => {
  const topic = 'flytbase/drone-1/telemetry/battery';
  const identity = { runId: 'r', sourceEpoch: 1, sourceId: 's', deviceId: 'drone-1', topic, sequence: 0, sourceTsUtcMs: 1000 };
  const base = { sourceEvents: [{ kind: 'source_emit', identity, published: true }], backendEvents: [{ kind: 'backend_emit', identity, tsUtcMs: 1100 }], recordingEndUtcMs: 5000, drainEndUtcMs: 12000, clockUncertaintyMs: 4 };
  const missing = reconcileStreams({ ...base, clientEvents: [{ kind: 'client_connect', clientId: 'c', tsUtcMs: 900 }] }).deliveryLabels[0];
  assert.equal(missing.outcome, 'unknown');
  assert.equal(missing.reason, 'client-not-subscribed-at-backend-emit');
  const delivered = reconcileStreams({ ...base, clientEvents: [{ kind: 'client_connect', clientId: 'c', tsUtcMs: 900 }, { kind: 'client_receive', clientId: 'c', topic, tsUtcMs: 999, identity }] }).deliveryLabels[0];
  assert.equal(delivered.latencyMs, null);
  assert.equal(delivered.rawLatencyMs, -1);
  assert.equal(delivered.latencyStatus, 'clock-order-uncertain');
});

test('silence crosses uncertainty bands into delayed and stale without further messages', () => {
  const topic = 'flytbase/drone-1/telemetry/battery';
  const identity = { runId: 'r', sourceEpoch: 1, sourceId: 's', deviceId: 'drone-1', topic, sequence: 0, sourceTsUtcMs: 1000 };
  const { freshnessLabels } = reconcileStreams({ sourceEvents: [{ kind: 'source_emit', identity, published: true }], backendEvents: [], clientEvents: [{ kind: 'client_connect', clientId: 'c', tsUtcMs: 900 }, { kind: 'client_subscribe', clientId: 'c', topic, tsUtcMs: 950 }, { kind: 'client_receive', clientId: 'c', topic, tsUtcMs: 1000, identity }], recordingEndUtcMs: 5000, drainEndUtcMs: 12000, clockUncertaintyMs: 4 });
  const transitions = freshnessLabels.filter(x => x.topic === topic);
  assert.ok(transitions.some(x => x.state === 'delayed' && x.tsUtcMs === 2005));
  assert.ok(transitions.some(x => x.state === 'stale' && x.tsUtcMs === 4005));
});

const mkId = (topic, sequence, sourceTsUtcMs) => ({
  runId: 'r1',
  sourceEpoch: 1,
  sourceId: 'sim-1',
  deviceId: 'drone-1',
  topic,
  sequence,
  sourceTsUtcMs,
});

test('marks earlier sequence arriving after a newer sequence as out of order', () => {
  const topic = 'flytbase/drone-1/telemetry/battery';
  const a = mkId(topic, 0, 1000), b = mkId(topic, 1, 1100);
  const { deliveryLabels } = reconcileStreams({
    sourceEvents: [a, b].map(identity => ({ kind: 'source_emit', identity, published: true })),
    backendEvents: [], clientEvents: [
      { kind: 'client_connect', clientId: 'c1', tsUtcMs: 900 },
      { kind: 'client_receive', clientId: 'c1', topic, tsUtcMs: 1200, identity: b },
      { kind: 'client_receive', clientId: 'c1', topic, tsUtcMs: 1300, identity: a },
    ], recordingEndUtcMs: 2000, drainEndUtcMs: 12000,
  });
  assert.equal(deliveryLabels[0].outOfOrder, true);
  assert.equal(deliveryLabels[1].outOfOrder, false);
});

test('reconciler distinguishes backend drop, sim disconnect, retained replay, duplicates, and out-of-order', () => {
  const batTopic = 'flytbase/drone-1/telemetry/battery';
  const alertTopic = 'flytbase/drone-1/telemetry/alerts';

  const sourceEvents = [
    { kind: 'source_emit', published: true, dropReason: null, identity: mkId(batTopic, 0, 1000) },
    { kind: 'source_emit', published: true, dropReason: null, identity: mkId(batTopic, 1, 2000) },
    { kind: 'source_emit', published: false, dropReason: 'sim_disconnected', identity: mkId(batTopic, 2, 3000) },
    { kind: 'source_emit', published: true, dropReason: null, identity: mkId(alertTopic, 0, 4000) },
  ];

  const backendEvents = [
    { kind: 'backend_decision', action: 'drop', tsUtcMs: 2010, identity: mkId(batTopic, 1, 2000) },
    { kind: 'backend_emit', retainedReplay: true, clientId: 'c1', identity: mkId(batTopic, 0, 1000) },
  ];

  const clientEvents = [
    { kind: 'client_connect', clientId: 'c1', tsUtcMs: 900 },
    { kind: 'client_subscribe', clientId: 'c1', topic: batTopic, tsUtcMs: 950 },
    { kind: 'client_receive', clientId: 'c1', topic: batTopic, tsUtcMs: 1100, identity: mkId(batTopic, 0, 1000) },
    { kind: 'client_receive', clientId: 'c1', topic: batTopic, tsUtcMs: 1200, identity: mkId(batTopic, 0, 1000) },
  ];

  const { deliveryLabels, freshnessLabels } = reconcileStreams({
    sourceEvents,
    backendEvents,
    clientEvents,
    recordingEndUtcMs: 10000,
    drainEndUtcMs: 25000,
  });

  assert.equal(deliveryLabels[0].outcome, 'delivered');
  assert.equal(deliveryLabels[0].duplicate, true);
  assert.equal(deliveryLabels[0].retainedReplay, true);

  assert.equal(deliveryLabels[1].outcome, 'confirmed_dropped');
  assert.equal(deliveryLabels[1].reason, 'backend_drop');

  assert.equal(deliveryLabels[2].outcome, 'unknown');
  assert.equal(deliveryLabels[2].reason, 'sim_disconnected');

  // Event-driven topic silence is unknown (never dropped from silence)
  assert.equal(deliveryLabels[3].outcome, 'unknown');
  assert.equal(deliveryLabels[3].reason, 'event-topic-unobserved');

  // Freshness transitions include silence crossings: live -> delayed -> stale
  const batStates = freshnessLabels.filter((f) => f.topic === batTopic).map((f) => f.state);
  assert.deepEqual(batStates, [null, 'live', 'delayed', 'stale']);
});

test('reconciler emits unknown (null) when clockUncertaintyMs crosses live/delayed or delayed/stale boundaries', () => {
  const batTopic = 'flytbase/drone-1/telemetry/battery';
  const sourceEvents = [{ kind: 'source_emit', published: true, dropReason: null, identity: mkId(batTopic, 0, 1000) }];
  const clientEvents = [
    { kind: 'client_connect', clientId: 'c1', tsUtcMs: 900 },
    { kind: 'client_receive', clientId: 'c1', topic: batTopic, tsUtcMs: 1995, identity: mkId(batTopic, 0, 1000) },
  ];
  const { freshnessLabels } = reconcileStreams({
    sourceEvents,
    backendEvents: [],
    clientEvents,
    recordingEndUtcMs: 5000,
    drainEndUtcMs: 15000,
    clockUncertaintyMs: 10,
  });
  const atReceive = freshnessLabels.find((f) => f.topic === batTopic && f.tsUtcMs === 1995);
  assert.equal(atReceive?.state, null);
  assert.equal(atReceive?.reason, 'clock-uncertainty-crosses-boundary');
});
