import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createClientAdapter } from '../src/client-adapter.mjs';

test('client adapter records connect, subscribe, receive with identity, and disconnect', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fb-ca-'));
  const httpServer = createServer();
  const io = new Server(httpServer);
  const topic = 'flytbase/drone-1/telemetry/battery';

  io.on('connection', (socket) => {
    socket.on('Subscribe', ({ topic: t }) => {
      socket.join(t);
      socket.emit(t, { percent: 95 }, {
        schemaVersion: 1,
        runId: 'r1',
        sourceEpoch: 1,
        sourceId: 'sim-1',
        deviceId: 'drone-1',
        topic: t,
        sequence: 0,
        sourceTsUtcMs: Date.now(),
      });
    });
  });

  await new Promise((r) => httpServer.listen(0, '127.0.0.1', r));
  const { port } = httpServer.address();
  const outPath = join(dir, 'client.ndjson');

  const adapter = createClientAdapter({
    backendUrl: `http://127.0.0.1:${port}`,
    clientId: 'test-client',
    topics: [topic],
    outputPath: outPath,
  });

  await new Promise((r) => setTimeout(r, 150));
  assert.equal(adapter.connected, true);
  assert.equal(adapter.logLoss, false);
  await adapter.close();
  io.close();
  await new Promise((r) => httpServer.close(r));

  const rows = readFileSync(outPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(rows.some((r) => r.kind === 'client_connect' && r.clientId === 'test-client'));
  assert.ok(rows.some((r) => r.kind === 'client_subscribe' && r.topic === topic));
  const recv = rows.find((r) => r.kind === 'client_receive');
  assert.ok(recv);
  assert.equal(recv.identity.sequence, 0);
  assert.deepEqual(recv.payload, { percent: 95 });

  rmSync(dir, { recursive: true, force: true });
});
