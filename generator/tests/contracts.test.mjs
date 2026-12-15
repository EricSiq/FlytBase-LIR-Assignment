import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  BoundedNdjsonWriter,
  SCHEMA_VERSION,
  eventIdentityKey,
  safePathUnder,
  validateEventIdentity,
  validateRecordBase,
} from '../src/contracts.mjs';

test('event identity validation and uniqueness key', () => {
  const valid = {
    runId: 'train-001',
    sourceEpoch: 1,
    sourceId: 'sim-1',
    deviceId: 'drone-1',
    topic: 'flytbase/drone-1/telemetry/battery',
    sequence: 0,
  };
  assert.equal(validateEventIdentity(valid), null);
  assert.equal(eventIdentityKey(valid), 'train-001|1|sim-1|drone-1|flytbase/drone-1/telemetry/battery|0');
  assert.equal(validateEventIdentity({ ...valid, sequence: -1 }), 'invalid-sequence');
  assert.equal(validateEventIdentity({ ...valid, runId: '' }), 'invalid-runId');
});

test('record base validation and path traversal guard', () => {
  assert.equal(validateRecordBase({ schemaVersion: SCHEMA_VERSION, kind: 'source_emit', tsUtcMs: 1000, monoMs: 10 }), null);
  assert.equal(validateRecordBase({ schemaVersion: 99, kind: 'x', tsUtcMs: 1, monoMs: 1 }), 'unsupported-schemaVersion');
  const root = join(tmpdir(), 'fb-root');
  assert.ok(safePathUnder(root, 'runs/r1/a1').startsWith(root));
  assert.throws(() => safePathUnder(root, '../escape'));
});

test('bounded NDJSON writer writes records and latches logLoss on overflow', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fb-ndjson-'));
  try {
    const file = join(dir, 'test.ndjson');
    const w = new BoundedNdjsonWriter(file, 0);
    assert.equal(w.write({ a: 1 }), false);
    assert.equal(w.logLoss, true);
    assert.equal(w.lossReason, 'buffer-overflow');
    await w.close();

    const file2 = join(dir, 'ok.ndjson');
    const w2 = new BoundedNdjsonWriter(file2, 100);
    assert.equal(w2.write({ a: 1 }), true);
    assert.equal(w2.write({ a: 2 }), true);
    await w2.close();
    const lines = readFileSync(file2, 'utf8').trim().split('\n').map(JSON.parse);
    assert.deepEqual(lines, [{ a: 1 }, { a: 2 }]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
