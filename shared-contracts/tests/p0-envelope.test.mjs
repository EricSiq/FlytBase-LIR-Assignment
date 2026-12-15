import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ENVELOPE_V2_VERSION,
  CROSS_COMPONENT_ID_MAX_LEN,
  adaptTelemetryV1ToEnvelopeV2,
  computeCrossClockFreshness,
  downgradeEnvelopeV2ToTelemetryV1,
  generateOpaqueId,
  isValidOpaqueId,
  validateTelemetryEnvelopeV2,
} from '../src/envelope.mjs';
import { assertIncidentScope, normalizeTelemetry } from '../src/validate.mjs';

test('telemetry-envelope.v2.schema.json is closed and versioned', () => {
  const schema = JSON.parse(readFileSync(new URL('../schemas/telemetry-envelope.v2.schema.json', import.meta.url)));
  assert.equal(schema.$id, 'urn:incident-product:telemetry-envelope:v2');
  assert.equal(schema.additionalProperties, false);
  assert.equal(schema.properties.schemaVersion.const, ENVELOPE_V2_VERSION);
});

test('golden valid v1 -> v2 adaptation and rollback preserve fields without fabricating bounds', () => {
  const v1Input = {
    deviceId: 'drone-1',
    sourceTimestampUtcMs: 1700000000000,
    sequence: 42,
    position: { lat: 12.9716, lon: 77.5946, altMeters: 50 },
    batteryPct: 88,
  };
  const adapted = adaptTelemetryV1ToEnvelopeV2(v1Input, {
    producerId: 'sim-worker-01',
    sourceType: 'synthetic',
    observedAtUtcMs: 1700000000120,
    clockDomain: 'utc-wall',
    clockUncertaintyMs: 50,
    monotonicDurationMs: 12.4,
    sequenceScope: 'per-device-topic',
  });
  assert.equal(adapted.ok, true);
  assert.equal(adapted.value.schemaVersion, 2);
  assert.equal(adapted.value.sourceTimestampUtcMs, 1700000000000);
  assert.equal(adapted.value.observedAtUtcMs, 1700000000120);
  assert.equal(adapted.value.clockUncertaintyMs, 50);
  assert.equal(adapted.value.extensions.batteryPct, 88);

  const rolledBack = downgradeEnvelopeV2ToTelemetryV1(adapted.value);
  assert.equal(rolledBack.ok, true);
  assert.deepEqual(rolledBack.value, normalizeTelemetry(v1Input).value);
});

test('relative-replay recorded log preserves relative time and refuses UTC fabrication on rollback', () => {
  const recorded = adaptTelemetryV1ToEnvelopeV2(
    { deviceId: 'ulog-craft-1', sourceTimestampUtcMs: 0, position: { lat: 37.77, lon: -122.41 } },
    {
      producerId: 'pyulog-worker-1',
      sourceType: 'recorded',
      observedAtUtcMs: 1700000005000,
      clockDomain: 'relative-replay',
      relativeTimeMs: 1500,
      clockUncertaintyMs: null,
      sequenceScope: 'per-device-topic',
    },
  );
  assert.equal(recorded.ok, true);
  assert.equal(recorded.value.sourceTimestampUtcMs, 0);
  assert.equal(recorded.value.relativeTimeMs, 1500);
  assert.equal(recorded.value.clockUncertaintyMs, null);

  const rollback = downgradeEnvelopeV2ToTelemetryV1({ ...recorded.value, sourceTimestampUtcMs: null });
  assert.equal(rollback.ok, false);
  assert.equal(rollback.error, 'cannot-downgrade-without-utc-anchor');
});

test('golden invalid envelope v2 cases reject bad timestamps, missing anchors, and negative bounds', () => {
  const base = {
    schemaVersion: 2,
    deviceId: 'drone-1',
    producerId: 'prod-1',
    sourceType: 'synthetic',
    clockDomain: 'utc-wall',
    sourceTimestampUtcMs: 1000,
    relativeTimeMs: null,
    observedAtUtcMs: 1100,
    clockUncertaintyMs: 10,
    monotonicDurationMs: 5,
    sequence: 1,
    sequenceScope: 'per-device-topic',
    position: { lat: 12.97, lon: 77.59, altMeters: null },
    extensions: {},
  };
  assert.equal(validateTelemetryEnvelopeV2(base).ok, true);
  assert.equal(validateTelemetryEnvelopeV2({ ...base, sourceTimestampUtcMs: null }).error, 'missing-utc-anchor');
  assert.equal(validateTelemetryEnvelopeV2({ ...base, clockDomain: 'relative-replay', sourceTimestampUtcMs: null, relativeTimeMs: null }).error, 'missing-relative-time');
  assert.equal(validateTelemetryEnvelopeV2({ ...base, clockUncertaintyMs: -1 }).error, 'invalid-clock-uncertainty');
  assert.equal(validateTelemetryEnvelopeV2({ ...base, monotonicDurationMs: -0.5 }).error, 'invalid-monotonic-duration');
  assert.equal(validateTelemetryEnvelopeV2({ ...base, sourceType: 'unverified' }).error, 'invalid-source-type');
  assert.equal(validateTelemetryEnvelopeV2({ ...base, extra: true }).error, 'invalid-envelope-shape');
  assert.equal(validateTelemetryEnvelopeV2({ ...base, position: { ...base.position, extra: 1 } }).error, 'invalid-position-shape');
  assert.equal(validateTelemetryEnvelopeV2({ ...base, deviceId: 'drone-1\n' }).ok, false);
  const unicode = { ...base, extensions: { note: '😀'.repeat(256) } };
  assert.equal(validateTelemetryEnvelopeV2(unicode).ok, true);
  // V1 counts UTF-16 code units, so this valid V2 value cannot be downgraded losslessly.
  assert.equal(downgradeEnvelopeV2ToTelemetryV1(unicode).ok, false);
  assert.equal(downgradeEnvelopeV2ToTelemetryV1({ ...base, clockDomain: 'unknown' }).error, 'cannot-downgrade-without-utc-anchor');
  assert.equal(downgradeEnvelopeV2ToTelemetryV1({ ...base, clockDomain: 'relative-replay', relativeTimeMs: 10 }).error, 'cannot-downgrade-without-utc-anchor');
});

test('computeCrossClockFreshness requires bounded clock uncertainty and rejects straddling thresholds', () => {
  assert.equal(computeCrossClockFreshness({
    sourceTimestampUtcMs: 1000,
    observedAtUtcMs: 1050,
    clockUncertaintyMs: null,
    nowUtcMs: 1100,
  }).state, 'unknown');

  assert.equal(computeCrossClockFreshness({
    sourceTimestampUtcMs: 1000,
    observedAtUtcMs: 1050,
    clockUncertaintyMs: 200,
    nowUtcMs: 5900, // age 4900 +/- 200 straddles 5000 ms boundary
  }).state, 'unknown');

  assert.equal(computeCrossClockFreshness({
    sourceTimestampUtcMs: 1000,
    observedAtUtcMs: 1050,
    clockUncertaintyMs: 100,
    nowUtcMs: 3000, // age 2000 +/- 100 <= 5000 ms
  }).state, 'live');
});

test('opaque ID bounds enforce 64-char cross-component intersection and incident scope denies cross-incident access', () => {
  const id = generateOpaqueId('run');
  assert.ok(id.length <= CROSS_COMPONENT_ID_MAX_LEN);
  assert.equal(isValidOpaqueId(id), true);
  assert.equal(isValidOpaqueId('a'.repeat(64)), true);
  assert.equal(isValidOpaqueId('a'.repeat(65)), false);
  assert.equal(isValidOpaqueId('../escape'), false);
  assert.equal(isValidOpaqueId('a..b'), false);
  assert.equal(isValidOpaqueId('.'), false);
  assert.match(generateOpaqueId('hidden-fault'), /^id-[a-f0-9]{24}$/);

  assert.equal(assertIncidentScope({ incidentId: id }, id).ok, true);
  assert.equal(assertIncidentScope({ incidentId: id }, generateOpaqueId('run')).error, 'cross-incident-access-denied');
});
