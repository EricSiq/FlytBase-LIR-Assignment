import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  EVIDENCE_ENVELOPE_VERSION,
  computePayloadDigest,
  createEvidenceEnvelopeV1,
  validateEvidenceEnvelopeV1,
} from '../src/evidence-envelope.mjs';

test('evidence-envelope.v1.schema.json is closed and versioned', () => {
  const schema = JSON.parse(readFileSync(new URL('../schemas/evidence-envelope.v1.schema.json', import.meta.url)));
  assert.equal(schema.$id, 'urn:incident-product:evidence-envelope:v1');
  assert.equal(schema.additionalProperties, false);
  assert.equal(schema.properties.schemaVersion.const, EVIDENCE_ENVELOPE_VERSION);
});

test('createEvidenceEnvelopeV1 hashes payload without embedding raw sensitive text', () => {
  assert.throws(() => computePayloadDigest(undefined), /unserializable-payload/);
  const secretPayload = { body: 'sensitive-incident-note', lat: 12.97, lon: 77.59 };
  const res = createEvidenceEnvelopeV1({
    eventId: 'evt-p1-001',
    incidentId: 'inc-p1-001',
    runId: 'run-p1-001',
    producerId: 'service-01',
    sourceType: 'synthetic',
    eventType: 'incident.marker.created',
    sourceUtcMs: 1700000000000,
    observedUtcMs: 1700000000050,
    clockDomain: 'utc-wall',
    clockUncertaintyMs: 25,
    sequence: 1,
    sequenceScope: 'per-incident',
    classification: 'restricted-audit',
    retentionClass: 'audit-retained',
    evidenceRefs: ['ev-marker-1'],
    traceId: '0123456789abcdef0123456789abcdef',
    payload: secretPayload,
    uncertainty: null,
  });

  assert.equal(res.ok, true);
  assert.equal(res.value.payloadDigest, computePayloadDigest(secretPayload));
  assert.equal(JSON.stringify(res.value).includes('sensitive-incident-note'), false);
});

test('validateEvidenceEnvelopeV1 enforces clock anchors, IDs, digests, and classifications', () => {
  const valid = createEvidenceEnvelopeV1({
    eventId: 'evt-p1-002',
    incidentId: 'inc-p1-001',
    runId: 'run-p1-001',
    producerId: 'pyulog-01',
    sourceType: 'recorded',
    eventType: 'telemetry.position',
    sourceUtcMs: null,
    observedUtcMs: 1700000001000,
    clockDomain: 'relative-replay',
    clockUncertaintyMs: null,
    sequence: 10,
    sequenceScope: 'per-device-topic',
    payload: { relMs: 1000 },
  }).value;

  assert.equal(validateEvidenceEnvelopeV1(valid).ok, true);
  assert.equal(validateEvidenceEnvelopeV1({ ...valid, clockDomain: 'utc-wall', sourceUtcMs: null }).error, 'missing-utc-anchor');
  assert.equal(validateEvidenceEnvelopeV1({ ...valid, incidentId: 'x'.repeat(65) }).error, 'invalid-incidentId');
  assert.equal(validateEvidenceEnvelopeV1({ ...valid, traceId: 'bad-trace' }).error, 'invalid-trace-id');
  assert.equal(validateEvidenceEnvelopeV1({ ...valid, payloadDigest: 'not-sha256' }).error, 'invalid-payload-digest');
  assert.equal(validateEvidenceEnvelopeV1({ ...valid, classification: 'public-all' }).error, 'invalid-classification');
  assert.equal(validateEvidenceEnvelopeV1({ ...valid, extra: 1 }).error, 'invalid-envelope-shape');
});
