import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCOPED_TOOL_NAMES, createScopedController, validateToolCall } from '../src/controller.mjs';
import { validateBudget } from '../src/validate.mjs';

test('controller rejects multi-run scopes with unbound participant and evidence IDs', () => {
  assert.throws(() => createScopedController({
    budget: { maxToolCalls: 10, maxModelCalls: 2, maxWallClockMs: 5000, maxArtifactBytes: 4096 },
    scope: { runIds: ['run-1', 'run-2'], participantIds: ['part-1'] },
  }), /multi-run-scope-not-supported/);
});

function makeFixtures(now = 100000) {
  const scope = {
    scenarioIds: ['sc-1'],
    runIds: ['run-1'],
    participantIds: ['part-1'],
    checkIds: ['chk-freshness'],
    evidenceIds: ['ev-1', 'ev-2'],
  };
  const handlers = {
    list_requirements: ({ scenarioId }) => ({ scenarioId, requirements: ['FR-4.3'] }),
    start_isolated_scenario: ({ scenarioId }) => ({ scenarioId, runId: 'run-1' }),
    observe_participant: ({ runId, participantId }) => ({ runId, participantId, state: 'live', ownerToken: 'secret-tok' }),
    read_redacted_window: ({ runId, participantId, fromUtcMs, toUtcMs }) => ({ runId, participantId, fromUtcMs, toUtcMs, events: [] }),
    run_deterministic_check: ({ runId, checkId }) => ({ runId, checkId, verdict: 'PASS' }),
    save_evidence: ({ runId, evidenceIds }) => ({ runId, saved: evidenceIds }),
    request_additional_observation: ({ runId, participantId, observationType }) => ({ runId, participantId, observationType }),
  };
  return { scope, handlers, now };
}

test('validateBudget enforces budget:v1 bounds and closed shape', () => {
  assert.equal(validateBudget({ maxToolCalls: 10, maxModelCalls: 2, maxWallClockMs: 5000, maxArtifactBytes: 4096 }).ok, true);
  assert.equal(validateBudget({ maxToolCalls: -1, maxModelCalls: 2, maxWallClockMs: 5000, maxArtifactBytes: 4096 }).ok, false);
  assert.equal(validateBudget({ maxToolCalls: 10, maxModelCalls: 2, maxWallClockMs: 5000, maxArtifactBytes: 4096, extra: 1 }).ok, false);
});

test('scoped controller executes all 7 tools with redaction and rejects unknown tools, paths, URLs, and shell commands', async () => {
  const { scope, handlers, now } = makeFixtures();
  const ctrl = createScopedController({
    budget: { maxToolCalls: 20, maxModelCalls: 2, maxWallClockMs: 5000, maxArtifactBytes: 16384 },
    allowMutatingInProcess: true,
    scope,
    handlers,
    nowMs: () => now,
  });

  assert.equal(SCOPED_TOOL_NAMES.length, 8);
  assert.equal((await ctrl.invoke('list_requirements', { scenarioId: 'sc-1' })).ok, true);
  assert.equal((await ctrl.invoke('start_isolated_scenario', { scenarioId: 'sc-1' })).ok, true);
  const obs = await ctrl.invoke('observe_participant', { runId: 'run-1', participantId: 'part-1' });
  assert.equal(obs.ok, true);
  assert.equal(obs.data.ownerToken, '[REDACTED]');
  assert.equal((await ctrl.invoke('read_redacted_window', { runId: 'run-1', participantId: 'part-1', fromUtcMs: 90000, toUtcMs: 95000 })).ok, true);
  assert.equal((await ctrl.invoke('run_deterministic_check', { runId: 'run-1', checkId: 'chk-freshness' })).ok, true);
  assert.equal((await ctrl.invoke('save_evidence', { runId: 'run-1', evidenceIds: ['ev-1', 'ev-2'] })).ok, true);
  assert.equal((await ctrl.invoke('request_additional_observation', { runId: 'run-1', participantId: 'part-1', observationType: 'freshness' })).ok, true);

  // Unknown tools, arbitrary paths, URLs, shell commands, extra args.
  assert.equal((await ctrl.invoke('run_shell', { cmd: 'ls' })).error, 'unknown-tool');
  assert.equal((await ctrl.invoke('fetch_url', { url: 'http://127.0.0.1:4000' })).error, 'unknown-tool');
  assert.equal(validateToolCall('list_requirements', { scenarioId: '../etc/passwd' }).error, 'invalid-scenarioId');
  assert.equal(validateToolCall('list_requirements', { scenarioId: 'http://127.0.0.1:4000' }).error, 'invalid-scenarioId');
  assert.equal(validateToolCall('list_requirements', { scenarioId: 'rm -rf /' }).error, 'invalid-scenarioId');
  assert.equal(validateToolCall('list_requirements', { scenarioId: 'sc-1', extra: true }).error, 'invalid-tool-args');
  assert.equal(validateToolCall('save_evidence', { runId: 'run-1', evidenceIds: ['ev-1', 'ev-1'] }).error, 'invalid-evidence-ids');
  assert.equal(validateToolCall('request_additional_observation', { runId: 'run-1', participantId: 'part-1', observationType: 'shell' }).error, 'invalid-observation-type');
});

test('scoped controller enforces run-scope authorization and window bounds', async () => {
  const { scope, handlers, now } = makeFixtures();
  const ctrl = createScopedController({
    budget: { maxToolCalls: 20, maxModelCalls: 2, maxWallClockMs: 5000, maxArtifactBytes: 16384 },
    scope,
    handlers,
    maxWindowMs: 10000,
    nowMs: () => now,
  });

  assert.equal((await ctrl.invoke('list_requirements', { scenarioId: 'sc-other' })).error, 'scenario-scope-denied');
  assert.equal((await ctrl.invoke('observe_participant', { runId: 'run-other', participantId: 'part-1' })).error, 'run-scope-denied');
  assert.equal((await ctrl.invoke('observe_participant', { runId: 'run-1', participantId: 'part-other' })).error, 'participant-scope-denied');
  assert.equal((await ctrl.invoke('run_deterministic_check', { runId: 'run-1', checkId: 'chk-other' })).error, 'check-scope-denied');
  assert.equal((await ctrl.invoke('save_evidence', { runId: 'run-1', evidenceIds: ['ev-1', 'ev-secret'] })).error, 'evidence-scope-denied');

  // Window checks: backwards, overlong, future.
  assert.equal((await ctrl.invoke('read_redacted_window', { runId: 'run-1', participantId: 'part-1', fromUtcMs: 95000, toUtcMs: 95000 })).error, 'window-backwards-or-empty');
  assert.equal((await ctrl.invoke('read_redacted_window', { runId: 'run-1', participantId: 'part-1', fromUtcMs: 80000, toUtcMs: 95000 })).error, 'window-exceeds-cap');
  assert.equal((await ctrl.invoke('read_redacted_window', { runId: 'run-1', participantId: 'part-1', fromUtcMs: 99000, toUtcMs: 105000 })).error, 'window-in-future');
});

test('scoped controller enforces call, model, wall-clock, timeout, artifact budgets, and cancellation', async () => {
  const { scope, handlers } = makeFixtures();
  let clock = 1000;
  const ctrl = createScopedController({
    budget: { maxToolCalls: 2, maxModelCalls: 1, maxWallClockMs: 500, maxArtifactBytes: 60 },
    allowMutatingInProcess: true,
    scope,
    handlers: {
      ...handlers,
      list_requirements: () => ({ scenarioId: 'sc-1', pad: 'x'.repeat(100) }),
      run_deterministic_check: () => new Promise((resolve) => setTimeout(() => resolve({ ok: true }), 80)),
    },
    nowMs: () => clock,
  });

  // Model call budget.
  assert.equal(ctrl.consumeModelCall().ok, true);
  assert.equal(ctrl.consumeModelCall().error, 'model-budget-exhausted');

  // Artifact byte budget.
  assert.equal((await ctrl.invoke('list_requirements', { scenarioId: 'sc-1' })).error, 'artifact-budget-exhausted');

  // Per-call timeout.
  assert.equal((await ctrl.invoke('run_deterministic_check', { runId: 'run-1', checkId: 'chk-freshness' }, { callTimeoutMs: 15 })).error, 'tool-timeout');

  // Tool call budget (2 calls already consumed).
  assert.equal((await ctrl.invoke('start_isolated_scenario', { scenarioId: 'sc-1' })).error, 'tool-budget-exhausted');

  // Wall-clock budget.
  clock = 2000;
  assert.equal(ctrl.consumeModelCall().error, 'wall-clock-budget-exhausted');

  // Cancellation.
  const ctrl2 = createScopedController({
    budget: { maxToolCalls: 5, maxModelCalls: 1, maxWallClockMs: 5000, maxArtifactBytes: 1024 },
    scope,
    handlers,
  });
  ctrl2.cancel();
  assert.equal((await ctrl2.invoke('list_requirements', { scenarioId: 'sc-1' })).error, 'controller-cancelled');
});
