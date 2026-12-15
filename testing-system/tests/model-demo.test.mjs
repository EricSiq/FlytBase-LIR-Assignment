import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isCompletedModelDemo } from '../src/demo-status.mjs';

test('live demonstration distinguishes model abstention from provider failure', () => {
  const report = { deterministicCounts: { PASS: 1, FAIL: 1 }, lockedRuns: [{}, {}] };
  assert.equal(isCompletedModelDemo(report, ['OK', 'OK']), true);
  assert.equal(isCompletedModelDemo(report, ['OK', 'INCONCLUSIVE']), false);
  assert.equal(isCompletedModelDemo(report, ['OK', 'BLOCKED']), false);
  assert.equal(isCompletedModelDemo({ ...report, deterministicCounts: { PASS: 2, FAIL: 0 } }, ['OK', 'OK']), false);
});

test('historical synthetic model demo verifies evidence and shows deterministic fallback offline', () => {
  const script = fileURLToPath(new URL('../e2e/recorded-model-demo.mjs', import.meta.url));
  const child = spawnSync(process.execPath, [script], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '' } });
  assert.equal(child.status, 0, child.stderr);
  assert.match(child.stdout, /HISTORICAL RECORDING/);
  assert.match(child.stdout, /not a blind evaluation/i);
  const cases = child.stdout.split('\n').filter((line) => line.startsWith('{')).map(JSON.parse);
  assert.deepEqual(cases.map((entry) => entry.deterministicFallback), ['PASS', 'FAIL']);
  assert.deepEqual(cases.map((entry) => entry.recordedModel), ['PASS', 'FAIL']);
  assert.ok(cases.every((entry) => entry.artifactsHashVerified && entry.requirementId === 'FR-2.2' && entry.evidenceRefs.length));
});

test('live model demo requires explicit synthetic Groq option', () => {
  const script = fileURLToPath(new URL('../e2e/live-model-demo.mjs', import.meta.url));
  const child = spawnSync(process.execPath, [script], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '' } });
  assert.equal(child.status, 2);
  assert.match(child.stderr, /No call made/);
});
