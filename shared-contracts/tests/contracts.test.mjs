import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CONTRACT_VERSION,
  FRESHNESS_STATES,
  PROVISIONAL_THRESHOLDS_MS,
  assertIncidentScope,
  computeFreshnessState,
  computeSourceFreshness,
  isMessageVisibleTo,
  normalizeTelemetry,
  validateFreshnessView,
  validateMarkerEvent,
  validateMessageEvent,
} from '../src/validate.mjs';

test('product vertical-slice schemas are valid JSON and versioned', () => {
  for (const name of ['telemetry.v1', 'marker.v1', 'freshness.v1']) {
    const schema = JSON.parse(readFileSync(new URL(`../schemas/${name}.schema.json`, import.meta.url)));
    assert.equal(schema.additionalProperties, false);
    assert.ok(schema.$id.endsWith(':v1'));
  }
});

test('unknown connection and invalid timestamp cannot be reported live', () => {
  assert.equal(computeFreshnessState({ connectionStatus: 'unknown', lastUpdateUtcMs: 1000, nowUtcMs: 1100 }).state, 'unknown');
  assert.equal(computeFreshnessState({ connectionStatus: 'connected', lastUpdateUtcMs: -1, nowUtcMs: 1000 }).state, 'unknown');
  assert.equal(computeFreshnessState({ connectionStatus: 'disconnected', lastUpdateUtcMs: -1, nowUtcMs: 1000 }).state, 'disconnected');
  assert.equal(computeSourceFreshness({ sourceTimestampUtcMs: 1000, receivedAtUtcMs: 20000, nowUtcMs: 20100 }).state, 'stale');
  assert.equal(computeSourceFreshness({ sourceTimestampUtcMs: 21000, receivedAtUtcMs: 20000, nowUtcMs: 20100 }).state, 'unknown');
  assert.equal(computeSourceFreshness({ sourceTimestampUtcMs: 20000, receivedAtUtcMs: 20000, nowUtcMs: 20100, uncertainty: 'source-timestamp-missing' }).state, 'unknown');
});

test('normalizeTelemetry preserves FR-3.3 dynamic fields and does not invent missing sequence', () => {
  const res = normalizeTelemetry({
    deviceId: 'drone-1',
    sourceTimestampUtcMs: 1700000000000,
    position: { lat: 12.9716, lon: 77.5946 },
    thermalHotspotC: 412.5,
    windMps: 6.2,
    extensions: { payloadMode: 'thermal' },
  });
  assert.equal(res.ok, true);
  assert.equal(res.value.schemaVersion, CONTRACT_VERSION);
  assert.equal(res.value.sequence, null);
  assert.equal(res.value.extensions.thermalHotspotC, 412.5);
  assert.equal(res.value.extensions.windMps, 6.2);
  assert.equal(res.value.extensions.payloadMode, 'thermal');
});

test('normalizeTelemetry rejects malformed required fields and unsafe extension keys/values', () => {
  assert.equal(normalizeTelemetry(null).ok, false);
  assert.equal(normalizeTelemetry({ deviceId: '../bad', sourceTimestampUtcMs: 1, position: { lat: 0, lon: 0 } }).ok, false);
  assert.equal(normalizeTelemetry({ deviceId: 'drone-1', sourceTimestampUtcMs: -1, position: { lat: 0, lon: 0 } }).ok, false);
  assert.equal(normalizeTelemetry({ deviceId: 'drone-1', sourceTimestampUtcMs: 1, position: { lat: 95, lon: 0 } }).ok, false);
  assert.equal(normalizeTelemetry({ deviceId: 'drone-1', sourceTimestampUtcMs: 1, position: { lat: 0, lon: Number.NaN } }).ok, false);
  const protoInject = JSON.parse('{"deviceId":"drone-1","sourceTimestampUtcMs":1,"position":{"lat":0,"lon":0},"extensions":{"__proto__":1}}');
  assert.equal(normalizeTelemetry(protoInject).ok, false);
  assert.equal(normalizeTelemetry({ deviceId: 'drone-1', sourceTimestampUtcMs: 1, position: { lat: 0, lon: 0 }, badNum: Infinity }).ok, false);
});

test('validateMarkerEvent and assertIncidentScope enforce valid geometry and incident isolation', () => {
  const valid = {
    schemaVersion: 1,
    incidentId: 'inc-01',
    eventId: 'evt-01',
    actorId: 'crew-1',
    createdAtUtcMs: 1000,
    audience: 'all',
    label: 'Tank 3 north vent',
    geometry: { kind: 'point', lat: 12.97, lon: 77.59 },
  };
  assert.equal(validateMarkerEvent(valid).ok, true);
  assert.equal(assertIncidentScope(valid, 'inc-01').ok, true);
  assert.equal(assertIncidentScope(valid, 'inc-02').ok, false);
  assert.equal(validateMarkerEvent({ ...valid, extraField: true }).ok, false); // closed schema rejects extra properties
  assert.equal(validateMarkerEvent({ ...valid, label: '' }).ok, false);
  assert.equal(validateMarkerEvent({ ...valid, audience: [] }).ok, false);
  assert.equal(validateMarkerEvent({ ...valid, geometry: { kind: 'point', lat: 12.97, lon: 200 } }).ok, false);
});

test('validateFreshnessView accepts all 5 NFR-01 states and rejects invalid states', () => {
  for (const state of FRESHNESS_STATES) {
    assert.equal(validateFreshnessView({
      schemaVersion: 1,
      deviceId: 'drone-1',
      state,
      policyVersion: 'v1',
      observedAtUtcMs: 2000,
    }).ok, true);
  }
  assert.equal(validateFreshnessView({
    schemaVersion: 1,
    deviceId: 'drone-1',
    state: 'healthy-ish',
    policyVersion: 'v1',
    observedAtUtcMs: 2000,
  }).ok, false);
  assert.equal(computeFreshnessState({ lastUpdateUtcMs: 5000, nowUtcMs: 4000 }).state, 'unknown');
  assert.equal(computeFreshnessState({ lastUpdateUtcMs: 1000, nowUtcMs: 1000 + PROVISIONAL_THRESHOLDS_MS.liveMaxAgeMs }).state, 'live');
});

test('validateMessageEvent and isMessageVisibleTo enforce text-only contract and audience isolation', () => {
  const valid = {
    schemaVersion: 1,
    incidentId: 'inc-01',
    eventId: 'msg-01',
    actorId: 'part-1',
    createdAtUtcMs: 1000,
    audience: ['part-2'],
    urgency: 'urgent',
    body: 'Venting cylinder on east wall',
  };
  assert.equal(validateMessageEvent(valid).ok, true);
  assert.equal(isMessageVisibleTo(valid, 'part-1'), true);
  assert.equal(isMessageVisibleTo(valid, 'part-2'), true);
  assert.equal(isMessageVisibleTo(valid, 'part-3'), false);
  assert.equal(isMessageVisibleTo({ ...valid, audience: 'all' }, 'part-3'), true);
  assert.equal(validateMessageEvent({ ...valid, mediaType: 'image/png' }).ok, false);
  assert.equal(validateMessageEvent({ ...valid, urgency: 'critical' }).ok, false);
  assert.equal(validateMessageEvent({ ...valid, body: '   ' }).ok, false);
  assert.equal(validateMessageEvent({ ...valid, audience: [] }).ok, false);
});
