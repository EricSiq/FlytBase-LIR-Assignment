import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateMarkerEvent, validateFreshnessView } from '../../shared-contracts/src/validate.mjs';
import { validateFinding } from '../src/validate.mjs';

test('legacy validators reject extra marker geometry and invalid calendar dates', () => {
  const marker = { schemaVersion: 1, incidentId: 'i', eventId: 'e', actorId: 'a', createdAtUtcMs: 1, audience: 'all', label: 'x', geometry: { kind: 'point', lat: 0, lon: 0, extra: 1 } };
  assert.equal(validateMarkerEvent(marker).ok, false);
  const finding = { schemaVersion: 1, findingId: 'f', requirementId: 'r', requirementVersion: '1', scenarioId: 's', runId: 'r', verdict: 'PASS', evidenceRefs: ['e'], ruleId: 'r', policyVersion: '1', observedAt: '2026-02-30T00:00:00Z', uncertainty: [], reproduction: '' };
  assert.equal(validateFinding(finding).ok, false);
  assert.equal(validateFinding({ ...finding, observedAt: '2026-02-28T00:00:00Z' }).ok, true);
  assert.equal(validateFreshnessView({ schemaVersion: 1, deviceId: 'd', state: 'live', policyVersion: 'a\nb', observedAtUtcMs: 1 }).ok, true);
});
