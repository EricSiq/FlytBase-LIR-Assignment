import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPlan } from '../src/planner.mjs';
import { createDemoRun, DEMO_PRESETS } from '../src/demo-presets.mjs';

test('demo presets derive real fault families and values from the campaign plan', () => {
  const plan = createPlan(42);
  for (const preset of DEMO_PRESETS) {
    const run = createDemoRun(plan, preset.id);
    assert.deepEqual(run.faults.map((f) => f.kind), preset.kinds);
    assert.ok(plan.runs.some((source) => source.seed === run.seed && preset.kinds.every((kind) => source.faults.some((f) => f.kind === kind))));
    assert.ok(run.faults.every((f) => f.startSeconds === 5 && (f.kind === 'socket-kick' || f.durationSeconds === 10)));
  }
  assert.throws(() => createDemoRun(plan, 'invalid'), /unknown-demo-preset/);
});
