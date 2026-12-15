import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStressExtension } from '../src/stress-extension.mjs';

test('holdout scenarios have disjoint seeds, stronger faults and four removal cases', () => {
  const original = { runs: [{ seed: 42 }] };
  const p = createStressExtension(original);
  assert.deepEqual(p, createStressExtension(original));
  assert.equal(p.runs.length, 14);
  assert.equal(new Set(p.runs.map(x => x.seed)).size, 14);
  assert.ok(p.runs.every(r => r.seed !== 42 && r.faults.some(f => f.kind === 'socket-delay' && f.value > 3000 || f.kind === 'socket-drop' && f.value > 50)));
  assert.equal(p.runs.filter(r => r.scenarioActions?.length).length, 4);
});
