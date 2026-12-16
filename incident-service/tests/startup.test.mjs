import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getOwnedTestRoot, loadConfig, safeConfigSummary } from '../src/config.mjs';
import { createIncidentServer } from '../src/server.mjs';
import { createIncidentStore } from '../src/store.mjs';

test('starts on loopback with OS-assigned port, reports ready, and cleans up owned temp dir on close', async () => {
  const srv = createIncidentServer({ INCIDENT_ENV_MODE: 'isolated-test', INCIDENT_HOST: '127.0.0.1', INCIDENT_PORT: '0' });
  const ownedDir = srv.config.dataDir;
  assert.equal(srv.config.ownedTempDir, true);
  assert.equal(existsSync(ownedDir), true);

  try {
    assert.equal(srv.isReady(), false);
    const addr = await srv.start();
    assert.equal(addr.host, '127.0.0.1');
    assert.ok(Number.isInteger(addr.port) && addr.port > 0);
    assert.equal(srv.isReady(), true);

    const health = await fetch(`http://${addr.host}:${addr.port}/healthz`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: 'ok', mode: 'isolated-test', syntheticOnly: true, port: addr.port, targetNonce: srv.targetNonce });

    const ready = await fetch(`http://${addr.host}:${addr.port}/readyz`);
    assert.equal(ready.status, 200);
    const readiness = await ready.json();
    assert.equal(readiness.status, 'ready');
    assert.deepEqual(readiness.components, { toyMl: 'disabled', auditRelay: 'disabled', auditConsumer: 'unknown' });

    await srv.close();
    assert.equal(srv.isReady(), false);
    assert.equal(srv.address(), null);
    assert.equal(existsSync(ownedDir), false);
    await assert.rejects(() => fetch(`http://${addr.host}:${addr.port}/healthz`));
  } finally {
    await srv.close();
  }
});

test('readiness reports optional ML process exit without taking core incident service offline', async () => {
  let running = true;
  const srv = createIncidentServer({ INCIDENT_TOY_ML_ENABLED: '1' }, { mlServiceFactory: async () => ({ isRunning: () => running, close: async () => {} }) });
  try {
    const addr = await srv.start();
    const url = `http://${addr.host}:${addr.port}/readyz`;
    const before = await (await fetch(url)).json();
    assert.equal(before.components.toyMl, 'process-running-unverified');
    running = false;
    const response = await fetch(url);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).components.toyMl, 'unavailable');
  } finally { await srv.close(); }
});

test('startup remains unready until optional video initialization completes and concurrent starts wait', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const srv = createIncidentServer({ INCIDENT_ENABLE_SYNTHETIC_DRONES: 'true', INCIDENT_ENABLE_SYNTHETIC_VIDEO: 'true' }, { videoFactory: () => gate });
  try {
    const first = srv.start();
    while (!srv.address()) await new Promise((resolve) => setTimeout(resolve, 5));
    const addr = srv.address();
    assert.equal((await fetch(`http://${addr.host}:${addr.port}/readyz`)).status, 503);
    let secondFinished = false;
    const second = srv.start().then((result) => { secondFinished = true; return result; });
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(secondFinished, false);
    release(null);
    assert.deepEqual(await first, await second);
    assert.equal((await fetch(`http://${addr.host}:${addr.port}/readyz`)).status, 200);
  } finally { release(null); await srv.close(); }
});

test('startup failure after binding closes the listener and cleans owned storage', async () => {
  let rejectVideo;
  const gate = new Promise((_, reject) => { rejectVideo = reject; });
  const srv = createIncidentServer({ INCIDENT_ENABLE_SYNTHETIC_DRONES: 'true', INCIDENT_ENABLE_SYNTHETIC_VIDEO: 'true' }, { videoFactory: () => gate });
  try {
    const started = srv.start();
    while (!srv.address()) await new Promise((resolve) => setTimeout(resolve, 5));
    const addr = srv.address();
    rejectVideo(new Error('synthetic-video-init-failed'));
    await assert.rejects(started, /synthetic-video-init-failed/);
    assert.equal(srv.isReady(), false);
    assert.equal(srv.address(), null);
    assert.equal(existsSync(srv.config.dataDir), false);
    await assert.rejects(() => fetch(`http://${addr.host}:${addr.port}/healthz`));
  } finally { await srv.close(); }
});

test('cleans up owned temp dir on failed start but preserves caller-provided dataDir', async () => {
  const blocker = createIncidentServer({});
  const testRoot = getOwnedTestRoot();
  const callerDir = mkdtempSync(join(testRoot, 'caller-'));
  let ownedSrv;
  let callerSrv;

  try {
    const { port } = await blocker.start();
    ownedSrv = createIncidentServer({ INCIDENT_PORT: String(port) });
    const ownedDir = ownedSrv.config.dataDir;
    assert.equal(existsSync(ownedDir), true);
    await assert.rejects(() => ownedSrv.start());
    assert.equal(existsSync(ownedDir), false);

    callerSrv = createIncidentServer({ INCIDENT_PORT: String(port), INCIDENT_DATA_DIR: callerDir });
    assert.equal(callerSrv.config.ownedTempDir, false);
    await assert.rejects(() => callerSrv.start());
    assert.equal(existsSync(callerDir), true);

    const okCallerSrv = createIncidentServer({ INCIDENT_DATA_DIR: callerDir });
    await okCallerSrv.start();
    await okCallerSrv.close();
    assert.equal(existsSync(callerDir), true);
  } finally {
    await blocker.close();
    await ownedSrv?.close();
    await callerSrv?.close();
    rmSync(callerDir, { recursive: true, force: true });
  }
});

test('allocates distinct collision-safe ports for concurrent isolated instances', async () => {
  const srvA = createIncidentServer({});
  const srvB = createIncidentServer({});
  try {
    const [a, b] = await Promise.all([srvA.start(), srvB.start()]);
    assert.notEqual(a.port, b.port);
  } finally {
    await Promise.all([srvA.close(), srvB.close()]);
  }
});

test('rejects non-synthetic targets, outside data dirs, and invalid config without leaving a run directory', () => {
  const testRoot = getOwnedTestRoot();
  const outsideDir = mkdtempSync(join(tmpdir(), 'wp11-outside-'));
  const beforeEntries = readdirSync(testRoot).sort();

  try {
    assert.throws(() => loadConfig({ INCIDENT_SIMULATOR_URL: 'https://prod.example.com' }), /non-synthetic-simulator-rejected/);
    assert.throws(() => loadConfig({ INCIDENT_SIMULATOR_URL: 'http://127.0.0.1:4500' }), /non-synthetic-simulator-rejected/);
    assert.throws(() => loadConfig({ INCIDENT_SIMULATOR_URL: 'http://localhost:4000' }), /non-synthetic-simulator-rejected/);
    assert.throws(() => loadConfig({ INCIDENT_DATA_DIR: outsideDir }), /data-dir-outside-test-root/);
    assert.throws(() => loadConfig({ INCIDENT_DATA_DIR: testRoot }), /data-dir-outside-test-root/);
    assert.throws(() => loadConfig({ INCIDENT_ENV_MODE: 'production' }), /unsafe-env-mode/);
    assert.throws(() => loadConfig({ INCIDENT_HOST: '0.0.0.0' }), /non-loopback-host/);
    assert.throws(() => loadConfig({ INCIDENT_HOST: '192.168.1.5' }), /non-loopback-host/);
    assert.throws(() => loadConfig({ INCIDENT_PORT: '-1' }), /invalid-port/);
    assert.throws(() => loadConfig({ INCIDENT_PORT: '70000' }), /invalid-port/);
    assert.throws(() => loadConfig({ INCIDENT_PORT: '4000' }), /reserved-non-test-port/);
    assert.throws(() => loadConfig({ INCIDENT_PORT: '4010' }), /reserved-non-test-port/);
    assert.throws(() => loadConfig({ INCIDENT_DATA_DIR: 'flytbase-ahc-swe-qa-hackathon/tmp' }), /protected-path-refused|data-dir-outside-test-root/);
    assert.throws(() => loadConfig({ INCIDENT_DATA_DIR: 'generator/output/campaign-42' }), /protected-path-refused|data-dir-outside-test-root/);
    assert.throws(() => loadConfig({ INCIDENT_LOG_MAX_BYTES: '10' }), /invalid-log-max-bytes/);

    assert.deepEqual(readdirSync(testRoot).sort(), beforeEntries);
  } finally {
    rmSync(outsideDir, { recursive: true, force: true });
  }
});

test('rejects symlink or junction inside owned test root before writes (BLOCKED if OS denies link creation)', (t) => {
  const testRoot = getOwnedTestRoot();
  const outsideDir = mkdtempSync(join(tmpdir(), 'wp11-junc-outside-'));
  const junctionPath = join(testRoot, `junc-${Date.now()}`);

  try {
    try {
      symlinkSync(outsideDir, junctionPath, 'junction');
    } catch (err) {
      if (err && (err.code === 'EPERM' || err.code === 'EACCES')) {
        t.skip(`BLOCKED: ${err.code} creating junction`);
        return;
      }
      throw err;
    }

    assert.throws(() => loadConfig({ INCIDENT_DATA_DIR: junctionPath }), /symlink-or-junction-refused|data-dir-outside-test-root/);
    assert.throws(() => loadConfig({ INCIDENT_DATA_DIR: join(junctionPath, 'nested') }), /symlink-or-junction-refused|data-dir-outside-test-root/);
  } finally {
    rmSync(junctionPath, { recursive: true, force: true });
    rmSync(outsideDir, { recursive: true, force: true });
  }
});

test('safeConfigSummary returns only fixed allowlisted fields and drops extra or secret keys', () => {
  const summary = safeConfigSummary({
    envMode: 'isolated-test',
    host: '127.0.0.1',
    port: 0,
    simulatorTarget: 'synthetic',
    logMaxBytes: 65536,
    syntheticOnly: true,
    ownedTempDir: true,
    dataDir: 'C:\\secret\\path',
    apiKey: 'plain-secret',
    authToken: 'tok-123',
    arbitraryField: 'should-not-appear',
  });
  assert.deepEqual(Object.keys(summary).sort(), [
    'envMode',
    'host',
    'logMaxBytes',
    'ownedTempDir',
    'port',
    'simulatorTarget',
    'syntheticOnly',
  ]);
  assert.equal('apiKey' in summary, false);
  assert.equal('authToken' in summary, false);
  assert.equal('dataDir' in summary, false);
  assert.equal('arbitraryField' in summary, false);
});

test('createIncidentStore throws when atomic rename fails instead of falling back to non-atomic overwrite', () => {
  const testRoot = getOwnedTestRoot();
  const dataDir = mkdtempSync(join(testRoot, 'store-atomic-'));
  try {
    mkdirSync(join(dataDir, 'incidents.json'));
    const store = createIncidentStore(dataDir, testRoot);
    assert.throws(() => store.saveAll({ incidents: { 'inc-1': { id: 'inc-1' } } }));
    assert.equal(statSync(join(dataDir, 'incidents.json')).isDirectory(), true);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});
