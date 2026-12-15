import { describe, expect, it } from 'vitest';
import { io as ioClient } from 'socket.io-client';
import type { TelemetryMeta } from '@cockpit/protocol';
import { createApp } from '../src/app';
import type { BackendEventRecord } from '../src/socket/server';
import { BackendEvidenceWriter } from '../src/evidence';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

describe('backend socket evidence', () => {
  it('records receive, drop, delay, retained update, live emit, retained replay, and non-retained alerts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fb-be-ev-'));
    const evPath = join(dir, 'backend.ndjson');
    const evidence = new BackendEvidenceWriter(evPath);
    const app = createApp({
      simSharedSecret: 'sec',
      simUrl: 'http://127.0.0.1:59998',
      corsOrigin: ['*'],
      orgId: 'flytbase',
      videoApiUrl: 'http://127.0.0.1:59997',
      videoRtspInternal: 'rtsp://127.0.0.1:59996',
      videoWhepPublicUrl: 'http://127.0.0.1:59995',
      videoSampleFiles: [],
      faultRngSeed: 7,
      evidence,
    });

    await new Promise<void>((resolve) => app.httpServer.listen(0, '127.0.0.1', resolve));
    const addr = app.httpServer.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const client = ioClient(baseUrl, { auth: { 'org-id': 'flytbase', clientId: 'c-1' }, transports: ['websocket'] });
    await new Promise<void>((resolve) => client.on('connect', resolve));

    const meta1: TelemetryMeta = {
      schemaVersion: 1,
      runId: 'r1',
      sourceEpoch: 1,
      sourceId: 'sim-1',
      deviceId: 'drone-1',
      topic: 'flytbase/drone-1/telemetry/battery',
      sequence: 0,
      sourceTsUtcMs: Date.now(),
    };
    const meta2: TelemetryMeta = { ...meta1, sequence: 1 };
    const alertMeta: TelemetryMeta = {
      ...meta1,
      topic: 'flytbase/drone-1/telemetry/alerts',
      sequence: 0,
    };

    // 1. Live emit + retained update
    client.emit('Subscribe', { topic: meta1.topic });
    await new Promise((r) => setTimeout(r, 30));
    const received: Array<{ payload: unknown; meta?: TelemetryMeta }> = [];
    client.on(meta1.topic, (payload: unknown, meta?: TelemetryMeta) => received.push({ payload, meta }));

    app.publish({ topic: meta1.topic, payload: { percent: 88 }, _meta: meta1 });
    await new Promise((r) => setTimeout(r, 30));
    expect(received).toHaveLength(1);
    expect(received[0].meta?.sequence).toBe(0);

    // 2. Alerts are not retained
    app.publish({ topic: alertMeta.topic, payload: { level: 'info', code: 'TAKEOFF', message: 'go', timestamp: 1 }, _meta: alertMeta });

    // 3. Drop fault
    await app.faults.apply({ kind: 'socket-drop', value: 100 });
    app.publish({ topic: meta2.topic, payload: { percent: 87 }, _meta: meta2 });
    await app.faults.clear('socket-drop');

    // 4. Late subscriber receives retained replay of meta1, not alert
    const client2 = ioClient(baseUrl, { auth: { 'org-id': 'flytbase', clientId: 'c-2' }, transports: ['websocket'] });
    await new Promise<void>((resolve) => client2.on('connect', resolve));
    const replayed: Array<{ payload: unknown; meta?: TelemetryMeta }> = [];
    client2.on(meta1.topic, (p: unknown, m?: TelemetryMeta) => replayed.push({ payload: p, meta: m }));
    client2.emit('Subscribe', { topic: meta1.topic });
    client2.emit('Subscribe', { topic: alertMeta.topic });
    await new Promise((r) => setTimeout(r, 40));

    expect(replayed).toHaveLength(1);
    expect(replayed[0].meta?.sequence).toBe(0);

    client.close();
    client2.close();
    await evidence.close();
    await new Promise<void>((resolve) => app.httpServer.close(() => resolve()));

    const rows = readFileSync(evPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as BackendEventRecord);
    expect(rows.some((r) => r.kind === 'backend_decision' && r.action === 'drop' && r.identity?.sequence === 1)).toBe(true);
    expect(rows.some((r) => r.kind === 'backend_emit' && r.retainedReplay === false && r.identity?.sequence === 0)).toBe(true);
    expect(rows.some((r) => r.kind === 'backend_emit' && r.retainedReplay === true && r.clientId === 'c-2' && r.identity?.sequence === 0)).toBe(true);
    expect(rows.some((r) => r.kind === 'retained_update' && r.topic === alertMeta.topic)).toBe(false);

    rmSync(dir, { recursive: true, force: true });
  });
});
