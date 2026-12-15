import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPlan, validatePlan } from '../src/planner.mjs';

test('campaign is deterministic, split by run, balanced across fault families, and meets all quotas', () => {
  const plan = createPlan(42);
  assert.deepEqual(plan, createPlan(42));
  assert.equal(validatePlan(plan), true);
  assert.equal(plan.runs.length, 200);
  assert.equal(new Set(plan.runs.map((r) => r.id)).size, 200);
  assert.equal(plan.runs.filter((r) => r.faults.length === 0).length, 60);

  // Verify balanced fault families in train (84 faulty runs -> 16-17 per family)
  const trainFaulty = plan.runs.filter((r) => r.split === 'train' && r.faults.length > 0);
  const counts = {};
  for (const r of trainFaulty) counts[r.faults[0].kind] = (counts[r.faults[0].kind] ?? 0) + 1;
  for (const kind of ['socket-delay', 'socket-drop', 'socket-kick', 'socket-refuse', 'sim-offline']) {
    assert.ok(counts[kind] >= 16 && counts[kind] <= 17, `unexpected count for ${kind}: ${counts[kind]}`);
  }

  // Verify drone flight config coverage
  assert.ok(plan.runs.some((r) => r.drones.some((d) => d.scheduledCommands.length === 0))); // grounded
  assert.ok(plan.runs.some((r) => r.drones.some((d) => d.extraTelemetryFields !== undefined))); // FR-3.3
});

test('rejects invalid seeds and invalid plans', () => {
  assert.throws(() => createPlan(-1));
  const bad = createPlan(42);
  bad.runs[0].faults = [{ kind: 'socket-delay', startSeconds: 80, durationSeconds: 35, value: 1000 }];
  assert.throws(() => validatePlan(bad), /clean tail violated/);
});
