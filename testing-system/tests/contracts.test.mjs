import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { projectObservation } from '../src/blind-projection.mjs';
import { compareFreshness } from '../src/freshness-check.mjs';

test('contract schemas are valid JSON and specify versioned closed objects', () => {
  for (const name of ['requirement', 'finding', 'budget']) {
    const schema = JSON.parse(readFileSync(new URL(`../contracts/${name}.schema.json`, import.meta.url)));
    assert.equal(schema.additionalProperties, false);
    assert.ok(schema.$id.endsWith(':v1'));
  }
  const tools = JSON.parse(readFileSync(new URL('../contracts/tools.v1.json', import.meta.url)));
  assert.equal(Object.keys(tools.tools).length, 8);
  assert.ok(Object.values(tools.tools).every(tool => tool.additionalProperties === false));
});

test('blind projection exposes only allowed primitive fields', () => {
  const out = projectObservation({ evidenceId: 'e-1', deviceId: 'drone-2', observedAtUtcMs: 5, displayedState: 'stale', injectedFault: 'secret', nested: { bugId: 'secret' }, payload: 'untrusted' });
  assert.deepEqual(out, { evidenceId: 'e-1', deviceId: 'drone-2', observedAtUtcMs: 5, displayedState: 'stale' });
  assert.throws(() => projectObservation({ evidenceId: '../secret', deviceId: 'drone-2', observedAtUtcMs: 5, displayedState: 'live' }));
});

test('fixture check preserves four distinct outcomes', () => {
  const observation = projectObservation({ evidenceId: 'e-1', deviceId: 'drone-2', observedAtUtcMs: 5, displayedState: 'live' });
  const input = { observation, expectedState: 'stale', evidenceSufficient: true, environmentAvailable: true };
  assert.equal(compareFreshness(input).verdict, 'FAIL');
  assert.equal(compareFreshness({ ...input, expectedState: 'live' }).verdict, 'PASS');
  assert.equal(compareFreshness({ ...input, evidenceSufficient: false }).verdict, 'INCONCLUSIVE');
  assert.equal(compareFreshness({ ...input, environmentAvailable: false }).verdict, 'BLOCKED');
});
