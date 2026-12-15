import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { SourceEvidenceWriter } from '../src/evidence';
import { Publisher } from '../src/publisher';

describe('Publisher source evidence', () => {
  it('assigns monotonic per-device/topic sequence numbers and records source_emit even when disconnected', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fb-pub-'));
    try {
      const logPath = join(dir, 'source.ndjson');
      const writer = new SourceEvidenceWriter(logPath);
      const pub = new Publisher('http://127.0.0.1:59999', 'secret', {
        runId: 'run-1',
        sourceId: 'sim-test',
        evidence: writer,
      });
      pub.publish([
        { topic: 'flytbase/drone-1/telemetry/battery', payload: { percent: 90 } },
        { topic: 'flytbase/drone-1/telemetry/battery', payload: { percent: 89 } },
        { topic: 'devices', payload: [] },
      ]);
      pub.bumpEpoch();
      pub.publish([{ topic: 'flytbase/drone-1/telemetry/battery', payload: { percent: 100 } }]);
      await pub.close();

      const rows = readFileSync(logPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      expect(rows).toHaveLength(4);
      expect(rows.every((r) => r.published === false && r.dropReason === 'sim_disconnected')).toBe(true);
      expect(rows.map((r) => [r.identity.sourceEpoch, r.identity.deviceId, r.identity.sequence])).toEqual([
        [1, 'drone-1', 0],
        [1, 'drone-1', 1],
        [1, 'system', 0],
        [2, 'drone-1', 0],
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('latches logLoss when writer buffer overflows', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fb-pub-loss-'));
    try {
      const writer = new SourceEvidenceWriter(join(dir, 'source.ndjson'), 0);
      expect(writer.write({ a: 1 })).toBe(false);
      expect(writer.logLoss).toBe(true);
      expect(writer.lossReason).toBe('buffer-overflow');
      await writer.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
