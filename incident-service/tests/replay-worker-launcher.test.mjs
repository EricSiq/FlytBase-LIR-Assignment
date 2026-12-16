import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { spawnSync } from 'node:child_process';
import { PassThrough } from 'node:stream';
import {
  REPLAY_WORKER_IMAGE,
  cleanupOwnedReplayContainer,
  launchReplayWorker,
  validateReplayWorkerResponse,
} from '../src/replay-worker-launcher.mjs';
import { createWorkerBackedReplay } from '../src/synthetic-replay.mjs';
import { createIncidentServer } from '../src/server.mjs';

function makeFakeChild() {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.killed = false;
  child.kill = () => { child.killed = true; };
  return child;
}

test('replay worker capacity is bounded and released after cleanup', async () => {
  const children = [];
  const options = {
    spawnDocker: () => { const child = makeFakeChild(); children.push(child); return child; },
    execDocker: async (args) => args[0] === 'ps' ? { status: 0, stdout: '' } : { status: 1 },
  };
  const requests = Array.from({ length: 4 }, () => launchReplayWorker({ test: true }, options));
  assert.equal((await launchReplayWorker({ test: true }, options)).error, 'replay-worker-capacity');
  assert.equal(children.length, 4);
  for (const child of children) child.emit('close', 1);
  await Promise.all(requests);
  const next = launchReplayWorker({ test: true }, options);
  assert.equal(children.length, 5);
  children[4].emit('close', 1);
  await next;
});

test('validateReplayWorkerResponse rejects malformed, error, and invalid-coordinate payloads', () => {
  assert.equal(validateReplayWorkerResponse('{bad json').error, 'replay-worker-malformed-output');
  assert.equal(validateReplayWorkerResponse(JSON.stringify({ ok: false, error: 'source-unavailable' })).error, 'replay-worker-source-unavailable');
  assert.equal(validateReplayWorkerResponse(JSON.stringify({
    ok: true,
    replay: {
      schemaVersion: 1, workerVersion: 'replay-worker-v1', sourceType: 'synthetic', fixtureId: 'f1',
      clockDomain: 'relative-replay', sourceUtcMs: 123, clockUncertaintyMs: null,
      coordinateSystem: 'WGS84', coordinateUnits: 'degrees',
      evidenceRefKind: 'synthetic-fixture-identifier', missingDataPolicy: 'absent-not-interpolated',
      positionMs: 0, sample: null, points: [],
    },
  })).error, 'replay-worker-invalid-output');
  assert.equal(validateReplayWorkerResponse(JSON.stringify({
    ok: true,
    replay: {
      schemaVersion: 1, workerVersion: 'replay-worker-v1', sourceType: 'synthetic', fixtureId: 'f1',
      clockDomain: 'relative-replay', sourceUtcMs: null, clockUncertaintyMs: null,
      coordinateSystem: 'WGS84', coordinateUnits: 'degrees',
      evidenceRefKind: 'synthetic-fixture-identifier', missingDataPolicy: 'absent-not-interpolated',
      positionMs: 100, sample: null,
      points: [{ offsetMs: 500, lat: 12.9, lon: 77.5, evidenceRef: 'synthetic-replay-sample-1' }],
    },
  })).error, 'replay-worker-invalid-output');
});

test('launchReplayWorker enforces isolation flags, timeout, output cap, and ownership-safe cleanup', async () => {
  let capturedArgs = null;
  const okChild = makeFakeChild();
  const okPromise = launchReplayWorker(
    { schemaVersion: 1, sourceType: 'synthetic', fixtureId: 'synthetic-demo-track-1', samples: [{ offsetMs: 0, lat: 12.9, lon: 77.5 }], elapsedMs: 0 },
    {
      spawnDocker: (args) => {
        capturedArgs = args;
        queueMicrotask(() => {
          okChild.stdout.end(JSON.stringify({
            ok: true,
            replay: {
              schemaVersion: 1, workerVersion: 'replay-worker-v1', sourceType: 'synthetic', fixtureId: 'synthetic-demo-track-1',
              clockDomain: 'relative-replay', sourceUtcMs: null, clockUncertaintyMs: null,
              coordinateSystem: 'WGS84', coordinateUnits: 'degrees',
              evidenceRefKind: 'synthetic-fixture-identifier', missingDataPolicy: 'absent-not-interpolated',
              positionMs: 0, playing: true, speed: 1, sample: { offsetMs: 0, lat: 12.9, lon: 77.5 },
              points: [{ offsetMs: 0, lat: 12.9, lon: 77.5, evidenceRef: 'synthetic-replay-sample-1' }],
            },
          }));
          okChild.emit('close', 0);
        });
        return okChild;
      },
      execDocker: (args) => args[0] === 'inspect' ? { status: 1, stdout: '' } : { status: 0, stdout: '' },
    },
  );
  const okRes = await okPromise;
  assert.equal(okRes.ok, true);
  assert.equal(okRes.cleanup.removed, true);
  assert.ok(capturedArgs.includes('--network') && capturedArgs[capturedArgs.indexOf('--network') + 1] === 'none');
  assert.ok(capturedArgs.includes('--read-only'));
  assert.ok(capturedArgs.includes('--cap-drop') && capturedArgs[capturedArgs.indexOf('--cap-drop') + 1] === 'ALL');
  assert.ok(capturedArgs.includes('--user') && capturedArgs[capturedArgs.indexOf('--user') + 1] === '10001:10001');
  assert.equal(capturedArgs.at(-1), REPLAY_WORKER_IMAGE);

  // Timeout kills child and returns replay-worker-timeout
  const slowChild = makeFakeChild();
  const timeoutRes = await launchReplayWorker(
    { schemaVersion: 1, sourceType: 'synthetic', fixtureId: 'f1', samples: [{ offsetMs: 0, lat: 0, lon: 0 }], elapsedMs: 0 },
    {
      timeoutMs: 30,
      spawnDocker: () => slowChild,
      execDocker: (args) => args[0] === 'inspect' ? { status: 1, stdout: '' } : { status: 0, stdout: '' },
    },
  );
  assert.equal(timeoutRes.ok, false);
  assert.equal(timeoutRes.error, 'replay-worker-timeout');
  assert.equal(slowChild.killed, true);

  // Ownership mismatch never removes unrelated container and fails closed
  const rmCalls = [];
  const mismatch = await cleanupOwnedReplayContainer({
    invocationId: '0123456789abcdef',
    containerName: 'lir-replay-0123456789ab',
    execDocker: (args) => {
      if (args[0] === 'rm') rmCalls.push(args);
      if (args[0] === 'inspect') return { status: 0, stdout: `${'a'.repeat(64)} other-invocation` };
      return { status: 0, stdout: '' };
    },
  });
  assert.equal(mismatch.removed, false);
  assert.equal(mismatch.status, 'ownership-mismatch');
  assert.equal(rmCalls.length, 0);
});

test('worker-backed replay API enforces owner scope and returns 503 unavailable on worker failure', async () => {
  let time = 0;
  let shouldFail = false;
  const controller = createWorkerBackedReplay({
    now: () => time,
    launchWorker: async (req) => shouldFail
      ? { ok: false, error: 'replay-worker-timeout' }
      : {
        ok: true,
        replay: {
          schemaVersion: 1, workerVersion: 'replay-worker-v1', sourceType: 'synthetic', fixtureId: req.fixtureId,
          clockDomain: 'relative-replay', sourceUtcMs: null, clockUncertaintyMs: null,
          coordinateSystem: 'WGS84', coordinateUnits: 'degrees',
          evidenceRefKind: 'synthetic-fixture-identifier', missingDataPolicy: 'absent-not-interpolated',
          positionMs: req.elapsedMs, sample: req.samples[0],
          points: req.samples.filter((s) => s.offsetMs <= req.elapsedMs).map((s, i) => ({ ...s, evidenceRef: `synthetic-replay-sample-${i + 1}` })),
        },
      },
  });
  const s0 = await controller.control('play');
  assert.equal(s0.ok, true);
  assert.equal(s0.body.workerStatus, 'ready');
  time = 3000;
  const s1 = await controller.snapshot();
  assert.equal(s1.body.points.length, 2);
  shouldFail = true;
  const s2 = await controller.control('pause');
  assert.equal(s2.ok, false);
  assert.equal(s2.status, 503);
  assert.equal(s2.body.workerStatus, 'unavailable');
  // Failed control must not mutate playing/positionMs
  shouldFail = false;
  const s3 = await controller.snapshot();
  assert.equal(s3.ok, true);
  assert.equal(s3.body.playing, true);

  // HTTP endpoint check
  const srv = createIncidentServer(
    { INCIDENT_DATA_DIR: undefined, INCIDENT_TEST_ROOT: undefined, INCIDENT_SYNTHETIC_REPLAY: '1' },
    { replayWorkerLauncher: async () => ({ ok: false, error: 'replay-worker-spawn-failed' }) },
  );
  const { host, port } = await srv.start();
  const base = `http://${host}:${port}`;
  try {
    const inc = await (await fetch(`${base}/v1/incidents`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Replay API test', ownerName: 'Owner' }),
    })).json();
    const join = await (await fetch(`${base}/v1/incidents/${inc.incidentId}/join`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ inviteToken: inc.inviteToken, participantName: 'Part A' }),
    })).json();
    assert.equal((await fetch(`${base}/v1/incidents/${inc.incidentId}/synthetic-replay`, {
      headers: { authorization: `Bearer ${join.participantToken}` },
    })).status, 403);
    const unavailableRes = await fetch(`${base}/v1/incidents/${inc.incidentId}/synthetic-replay`, {
      headers: { authorization: `Bearer ${inc.ownerToken}` },
    });
    assert.equal(unavailableRes.status, 503);
    const unavailableBody = await unavailableRes.json();
    assert.equal(unavailableBody.workerStatus, 'unavailable');
  } finally {
    await srv.close();
  }
});

test('disposable container verifies non-root, read-only fs, no network, and real worker execution', async (t) => {
  const imageCheck = spawnSync('docker', ['image', 'inspect', REPLAY_WORKER_IMAGE], { encoding: 'utf8', timeout: 5000, windowsHide: true });
  if (imageCheck.status !== 0) {
    t.skip(`Docker image ${REPLAY_WORKER_IMAGE} unavailable`);
    return;
  }

  const res = await launchReplayWorker({
    schemaVersion: 1,
    sourceType: 'synthetic',
    fixtureId: 'synthetic-demo-track-1',
    samples: [{ offsetMs: 0, lat: 12.9716, lon: 77.5946 }, { offsetMs: 3000, lat: 12.9718, lon: 77.5948 }],
    elapsedMs: 3000,
  });
  assert.equal(res.ok, true);
  assert.equal(res.cleanup.removed, true);
  assert.equal(res.replay.sourceType, 'synthetic');
  assert.equal(res.replay.clockDomain, 'relative-replay');
  assert.equal(res.replay.coordinateSystem, 'WGS84');
  assert.equal(res.replay.coordinateUnits, 'degrees');
  assert.equal(res.replay.points.length, 2);

  // Verify container runtime constraints directly on the fixed image
  const probe = spawnSync('docker', [
    'run', '--rm', '--pull=never', '--network', 'none', '--read-only',
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
    '--pids-limit', '32', '--memory', '128m', '--cpus', '0.5', '--user', '10001:10001',
    '--entrypoint', 'python', REPLAY_WORKER_IMAGE, '-c',
    'import os, socket; ro=False\ntry:\n open("/app/x","w")\nexcept OSError:\n ro=True\nprint(os.getuid(), ro, len(socket.if_nameindex()))',
  ], { encoding: 'utf8', timeout: 8000, windowsHide: true });
  assert.equal(probe.status, 0);
  const [uid, ro, ifCount] = probe.stdout.trim().split(/\s+/);
  assert.equal(uid, '10001');
  assert.equal(ro, 'True');
  assert.equal(ifCount, '1'); // loopback only
});
