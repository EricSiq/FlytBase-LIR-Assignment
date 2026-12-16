import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { verifyIsolatedTarget } from '../src/target-guard.mjs';
import { pilotMeetsExpectations } from '../src/v5-pilot-validation.mjs';

test('pilot entrypoint refuses all external target, fault and output arguments', () => {
  const path = fileURLToPath(new URL('../e2e/v5-pilot.mjs', import.meta.url));
  const child = spawnSync(process.execPath, [path, '--target=http://127.0.0.1:53250'], { encoding: 'utf8' });
  assert.notEqual(child.status, 0);
  assert.match(child.stderr, /accepts no target/);
});

test('target verification rejects non-loopback, reserved and mismatched nonces including Unicode', async () => {
  assert.equal((await verifyIsolatedTarget('https://example.com', { expectedNonce: 'x'.repeat(16) })).ok, false);
  assert.equal((await verifyIsolatedTarget('http://127.0.0.1:4000', { expectedNonce: 'x'.repeat(16) })).ok, false);
  const fetchImpl = async () => ({ ok: true, json: async () => ({ status: 'ok', mode: 'isolated-test', syntheticOnly: true, targetNonce: 'é'.repeat(16) }) });
  assert.equal((await verifyIsolatedTarget('http://127.0.0.1:5001', { expectedNonce: 'x'.repeat(16), fetchImpl })).reason, 'target-ownership-mismatch');
});

test('pilot case runner refuses unsafe outDir outside temp pilot root', () => {
  const path = fileURLToPath(new URL('../e2e/v5-pilot-case.mjs', import.meta.url));
  const child = spawnSync(process.execPath, [path], {
    input: JSON.stringify({ kind: 'healthy', defect: null, outDir: 'C:\\Windows\\Temp\\not-a-pilot-dir' }),
    encoding: 'utf8'
  });
  assert.notEqual(child.status, 0);
  assert.match(child.stderr, /unsafe-pilot-output/);

  const traversal = spawnSync(process.execPath, [path], {
    input: JSON.stringify({ kind: 'healthy', outDir: 'C:\\Users\\erics\\AppData\\Local\\Temp\\lir-v5-pilot-fake\\..\\healthy' }),
    encoding: 'utf8'
  });
  assert.notEqual(traversal.status, 0);
});

test('pilot success requires captured evidence, correct target and budget compliance', () => {
  const plan = { cases: [{ id: 'missing-evidence', expected: 'INCONCLUSIVE' }] };
  const result = { id: 'missing-evidence', expected: 'INCONCLUSIVE', verdict: 'INCONCLUSIVE', evidenceCaptured: true, targetGuard: 'passed', underlyingVerdict: 'PASS' };
  assert.equal(pilotMeetsExpectations(plan, [result], false), true);
  assert.equal(pilotMeetsExpectations(plan, [{ ...result, evidenceCaptured: false }], false), false);
  assert.equal(pilotMeetsExpectations(plan, [{ ...result, underlyingVerdict: 'BLOCKED' }], false), false);
  assert.equal(pilotMeetsExpectations(plan, [result], true), false);
  assert.equal(pilotMeetsExpectations(plan, [], false), false);
});
