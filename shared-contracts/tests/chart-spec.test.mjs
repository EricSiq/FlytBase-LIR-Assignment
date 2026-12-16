import test from 'node:test';
import assert from 'node:assert/strict';
import { validateChartSpecV1 } from '../src/chart-spec.mjs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('chart contract binds relative-time points to evidence and preserves missing values', () => {
  const spec = { schemaVersion: 1, metric: 'positionAgeMs', unit: 'ms', timeBasis: 'source-relative-ms', points: [{ offsetMs: 1, value: null, evidenceRef: 'ev-1' }, { offsetMs: 2, value: 3.5, evidenceRef: 'ev-2' }] };
  assert.equal(validateChartSpecV1(spec), true);
  assert.equal(validateChartSpecV1({ ...spec, unit: 'count' }), false);
  assert.equal(validateChartSpecV1({ ...spec, timeBasis: 'utc' }), false);
  assert.equal(validateChartSpecV1({ ...spec, points: [{ ...spec.points[0], evidenceRef: '../secret' }] }), false);
  assert.equal(validateChartSpecV1({ ...spec, points: [{ ...spec.points[0], value: Infinity }] }), false);
  assert.equal(validateChartSpecV1({ ...spec, points: [{ ...spec.points[0], extra: true }] }), false);
});

test('chart schema and runtime agree on representative valid and invalid JSON', () => {
  const valid = { schemaVersion: 1, metric: 'positionAgeMs', unit: 'ms', timeBasis: 'source-relative-ms', points: [{ offsetMs: 0, value: null, evidenceRef: 'e-1' }] };
  const cases = [valid, { ...valid, unit: 'count' }, { ...valid, extra: true }, { ...valid, points: [] }, { ...valid, points: [{ ...valid.points[0], offsetMs: 1.5 }] }, { ...valid, points: [{ ...valid.points[0], value: -1 }] }, { ...valid, metric: 'sequenceGapCount', unit: 'count' }, { ...valid, metric: 'sequenceGapCount', unit: 'count', points: [{ ...valid.points[0], value: 1.5 }] }, ...['.', '..', 'ev..1', 'ev-1\n', 'a'.repeat(65)].map((evidenceRef) => ({ ...valid, points: [{ ...valid.points[0], evidenceRef }] }))];
  const code = 'import json,sys; from jsonschema import Draft202012Validator; s=json.load(open(sys.argv[1],encoding="utf-8")); cases=json.load(sys.stdin); print(json.dumps([Draft202012Validator(s).is_valid(c) for c in cases]))';
  const schema = fileURLToPath(new URL('../schemas/chart-spec.v1.schema.json', import.meta.url));
  const result = spawnSync('python', ['-c', code, schema], { input: JSON.stringify(cases), encoding: 'utf8' });
  assert.equal(result.status, 0, 'install shared-contracts/tests/requirements.txt for schema equivalence');
  assert.deepEqual(JSON.parse(result.stdout), cases.map(validateChartSpecV1));
});
