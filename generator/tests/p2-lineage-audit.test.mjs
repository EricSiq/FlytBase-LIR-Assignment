import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  auditDerivativeLineage,
  checkDuplicateOrOverlappingWindows,
  checkParticipantVisibleWindow,
} from '../src/p2-lineage-audit.mjs';

test('checkParticipantVisibleWindow rejects forbidden fault fields, future timestamps, and unbounded clocks', () => {
  assert.equal(checkParticipantVisibleWindow({
    records: [{ tsUtcMs: 1000, faultKind: 'socket-drop' }],
    windowEndUtcMs: 2000,
    clockUncertaintyMs: 5,
  }).verdict, 'FAIL');

  assert.equal(checkParticipantVisibleWindow({
    records: [{ tsUtcMs: 2500 }],
    windowEndUtcMs: 2000,
    clockUncertaintyMs: 5,
  }).verdict, 'FAIL');

  assert.equal(checkParticipantVisibleWindow({
    records: [{ tsUtcMs: 1500 }],
    windowEndUtcMs: 2000,
    clockUncertaintyMs: null,
  }).verdict, 'INCONCLUSIVE');

  assert.equal(checkParticipantVisibleWindow({
    records: [{ tsUtcMs: 1500 }],
    windowEndUtcMs: 2000,
    clockUncertaintyMs: 10,
  }).verdict, 'INCONCLUSIVE');
  assert.equal(checkParticipantVisibleWindow({ records: [{ tsUtcMs: 1500, payload: { nested: { faultKind: 'hidden' } } }], windowEndUtcMs: 2000, clockUncertaintyMs: 0 }).verdict, 'FAIL');
});

test('checkDuplicateOrOverlappingWindows detects duplicate and overlapping windows', () => {
  const overlap = checkDuplicateOrOverlappingWindows([
    { runId: 'r1', participantId: 'p1', deviceId: 'd1', topic: 'pos', fromUtcMs: 1000, toUtcMs: 5000 },
    { runId: 'r1', participantId: 'p1', deviceId: 'd1', topic: 'pos', fromUtcMs: 4000, toUtcMs: 8000 },
  ]);
  assert.equal(overlap.ok, false);

  const disjoint = checkDuplicateOrOverlappingWindows([
    { runId: 'r1', participantId: 'p1', deviceId: 'd1', topic: 'pos', fromUtcMs: 1000, toUtcMs: 3000 },
    { runId: 'r1', participantId: 'p1', deviceId: 'd1', topic: 'pos', fromUtcMs: 3001, toUtcMs: 6000 },
  ]);
  assert.equal(disjoint.ok, true);
  assert.equal(checkDuplicateOrOverlappingWindows([]).ok, false);
  assert.equal(checkDuplicateOrOverlappingWindows([{ fromUtcMs: 1, toUtcMs: 2 }]).ok, false);
});

test('auditDerivativeLineage flags cross-split families, hash mismatches, and missing lineage as FAIL/INCONCLUSIVE', () => {
  const dir = mkdtempSync(join(tmpdir(), 'p2-lineage-'));
  try {
    const labelBytes = Buffer.from('{"kind":"delivery_label"}\n', 'utf8');
    const sha = createHash('sha256').update(labelBytes).digest('hex');
    writeFileSync(join(dir, 'r1.ndjson'), labelBytes);
    writeFileSync(join(dir, 'r2.ndjson'), labelBytes);

    // Cross-split scenarioFamily must FAIL
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({
      labelPolicyVersion: 5,
      status: 'draft',
      humanReviewApproved: true,
      runs: [
        { runId: 'r1', split: 'train', scenarioFamily: 'fam-a', labelsFile: 'r1.ndjson', labelsSha256: sha },
        { runId: 'r2', split: 'test', scenarioFamily: 'fam-a', labelsFile: 'r2.ndjson', labelsSha256: sha },
      ],
    }));
    const crossFamily = auditDerivativeLineage(dir);
    assert.equal(crossFamily.verdict, 'FAIL');
    assert.ok(crossFamily.failures.includes('cross-split-family:fam-a'));

    // Missing scenarioFamily + missing human review must yield INCONCLUSIVE (not PASS)
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({
      labelPolicyVersion: 4,
      status: 'research-only-not-release-approved',
      runs: [
        { runId: 'r1', split: 'train', labelsFile: 'r1.ndjson', labelsSha256: sha },
      ],
    }));
    const missingLineage = auditDerivativeLineage(dir);
    assert.equal(missingLineage.verdict, 'INCONCLUSIVE');
    assert.equal(missingLineage.reviewSampleStatus, 'BLOCKED-unverified-blind-boundary');
    assert.equal('blindedReviewSample' in missingLineage, false);
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ runs: [{ runId: 'r1', split: 'train', labelsFile: '../outside', labelsSha256: sha }] }));
    assert.equal(auditDerivativeLineage(dir).verdict, 'FAIL');
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ runs: [
      { runId: 'r1', split: 'train', labelsFile: 'r1.ndjson', labelsSha256: sha },
      { runId: 'r1', split: 'train', labelsFile: 'r1.ndjson', labelsSha256: sha },
    ] }));
    assert.ok(auditDerivativeLineage(dir).failures.includes('duplicate-run:r1'));
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ runs: [{ runId: 'r1', split: 'train', labelsFile: 'r1.ndjson', labelsSha256: '0'.repeat(64) }] }));
    assert.ok(auditDerivativeLineage(dir).failures.includes('label-sha-mismatch:r1'));
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ runs: [
      { runId: 'r1', split: 'train', seed: 42, labelsFile: 'r1.ndjson', labelsSha256: sha },
      { runId: 'r2', split: 'test', seed: 42, labelsFile: 'r2.ndjson', labelsSha256: sha },
    ] }));
    assert.ok(auditDerivativeLineage(dir).failures.includes('cross-split-seed:42'));
    const evalBytes = Buffer.from(JSON.stringify({ records: [{ runId: 'r1', seed: 77 }, { runId: 'r2', seed: 77 }] }), 'utf8');
    writeFileSync(join(dir, 'evaluation-private.json'), evalBytes);
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({
      evaluationMetadataSha256: createHash('sha256').update(evalBytes).digest('hex'),
      runs: [{ runId: 'r1', split: 'train', labelsFile: 'r1.ndjson', labelsSha256: sha }, { runId: 'r2', split: 'test', labelsFile: 'r2.ndjson', labelsSha256: sha }],
    }));
    const dupEval = auditDerivativeLineage(dir);
    assert.equal(dupEval.evaluationMetadataCheck, 'verified');
    assert.ok(dupEval.failures.includes('cross-split-seed:77'));
    assert.equal(dupEval.evaluationSeedCoverage, 2);
    const sameRecordBytes = Buffer.from(JSON.stringify({ records: [{ runId: 'r1', seed: 77 }] }), 'utf8');
    writeFileSync(join(dir, 'evaluation-private.json'), sameRecordBytes);
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ evaluationMetadataSha256: createHash('sha256').update(sameRecordBytes).digest('hex'), runs: [
      { runId: 'r1', split: 'train', seed: 77, labelsFile: 'r1.ndjson', labelsSha256: sha },
      { runId: 'r2', split: 'test', seed: 88, labelsFile: 'r2.ndjson', labelsSha256: sha },
    ] }));
    const partial = auditDerivativeLineage(dir);
    assert.equal(partial.failures.length, 0);
    assert.ok(partial.inconclusives.includes('incomplete-evaluation-run-coverage:1/2'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
