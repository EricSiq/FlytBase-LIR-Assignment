import { test } from 'node:test';
import assert from 'node:assert/strict';
import { combinedVerdict, inspectDerivative } from '../src/dataset-quality-gate.mjs';

test('four-outcome gate never converts missing evidence into pass', () => {
  assert.equal(combinedVerdict([{ verdict: 'PASS' }, { verdict: 'INCONCLUSIVE' }]), 'INCONCLUSIVE');
  assert.equal(combinedVerdict([{ verdict: 'BLOCKED' }, { verdict: 'FAIL' }]), 'FAIL');
  assert.equal(inspectDerivative('missing-derivative-for-test').verdict, 'BLOCKED');
});
