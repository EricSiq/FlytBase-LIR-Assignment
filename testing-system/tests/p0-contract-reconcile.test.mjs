import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateOpaqueId, isValidOpaqueId } from '../../shared-contracts/src/envelope.mjs';
import { createRunArtifactStore } from '../src/artifact-store.mjs';
import { validateToolCall } from '../src/controller.mjs';
import { validateFinding, validateRequirement } from '../src/validate.mjs';

test('tools.v1.json status is reconciled with implemented controller', () => {
  const tools = JSON.parse(readFileSync(new URL('../contracts/tools.v1.json', import.meta.url), 'utf8'));
  assert.equal(tools.status, 'partially-implemented-v1');
});

test('64-char opaque IDs satisfy requirement, finding, controller, and artifact-store constraints', () => {
  const runId = generateOpaqueId('run');
  const maxId = 'x'.repeat(64);
  assert.equal(isValidOpaqueId(runId), true);
  assert.equal(isValidOpaqueId(maxId), true);

  assert.equal(validateRequirement({
    id: maxId,
    version: '1',
    userIntent: 'Verify opaque ID compatibility',
    invariant: 'IDs <= 64 chars pass all validators',
    checkId: maxId,
    requiredEvidence: ['ev-1'],
    unknownConditions: [],
    policyVersion: 'v1',
  }).ok, true);

  assert.equal(validateToolCall('observe_participant', { runId: maxId, participantId: runId }).ok, true);

  assert.equal(validateFinding({
    schemaVersion: 1,
    findingId: maxId,
    requirementId: maxId,
    requirementVersion: '1',
    scenarioId: maxId,
    runId: maxId,
    verdict: 'INCONCLUSIVE',
    evidenceRefs: [],
    ruleId: maxId,
    policyVersion: 'v1',
    observedAt: '2026-12-16T00:00:00.000Z',
    uncertainty: ['baseline-check'],
    reproduction: '',
  }).ok, true);

  const dir = mkdtempSync(join(tmpdir(), 'p0-id-store-'));
  try {
    const store = createRunArtifactStore({ rootDir: dir, runId: maxId });
    store.writeArtifact('sample.json', { runId: maxId });
    const finalized = store.finalize([]);
    assert.ok(finalized.manifestPath.includes(maxId));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
