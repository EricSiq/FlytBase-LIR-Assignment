import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statfsSync, writeFileSync } from 'node:fs';
import { createConnection, createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  BoundedNdjsonWriter,
  DRAIN_GRACE_MS,
  LABEL_POLICY_VERSION,
  MAX_DELAY_MS,
  SCHEMA_VERSION,
  safePathUnder,
} from './contracts.mjs';
import { createClientAdapter } from './client-adapter.mjs';
import { readNdjson, reconcileStreams } from './reconciler.mjs';
import { validateAttempt } from './validate-attempt.mjs';
import { measureClockDrift } from './clock-check.mjs';

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function runtimeDigest(root) {
  const hash = createHash('sha256');
  function visit(relative) {
    for (const entry of readdirSync(join(root, relative), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(relative, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile()) hash.update(path.replaceAll('\\', '/')).update('\0').update(createHash('sha256').update(readFileSync(join(root, path))).digest());
    }
  }
  for (const name of ['backend', 'simulator', 'protocol']) {
    visit(join(name, 'src'));
    hash.update(name).update(readFileSync(join(root, name, 'package.json')));
  }
  hash.update(readFileSync(join(root, 'package-lock.json')));
  if (existsSync(join(root, 'ORIGIN.json'))) hash.update(readFileSync(join(root, 'ORIGIN.json')));
  return hash.digest('hex');
}

function gitProvenance(repoRoot) {
  if (!existsSync(join(repoRoot, '.git'))) return { commit: null, dirty: null, note: 'standalone runtime; see runtimeSha256' };
  try {
    const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim();
    const dirty = execFileSync('git', ['status', '--porcelain'], { cwd: repoRoot, encoding: 'utf8' }).trim().length > 0;
    const digest = createHash('sha256');
    digest.update(execFileSync('git', ['diff', '--binary', 'HEAD', '--'], { cwd: repoRoot, maxBuffer: 64 * 1024 * 1024 }));
    const paths = execFileSync('git', ['ls-files', '--others', '--exclude-standard', '-z'], { cwd: repoRoot }).toString().split('\0').filter(Boolean).sort();
    for (const path of paths) {
      digest.update(path).update('\0').update(createHash('sha256').update(readFileSync(join(repoRoot, path))).digest());
    }
    return { commit, dirty, changesSha256: digest.digest('hex'), digestMethod: 'git-diff-head-and-untracked-content-v1' };
  } catch {
    return { commit: 'unknown', dirty: true };
  }
}

async function fetchJson(url, init) {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  return res.json();
}

function expectedTopics(droneCount) {
  const topics = ['devices'];
  const droneAttrs = ['heartbeat', 'global_position', 'attitude', 'battery', 'flight_status', 'alerts', 'video'];
  const dockAttrs = ['heartbeat', 'dock'];
  for (let i = 1; i <= droneCount; i++) {
    for (const a of droneAttrs) topics.push(`flytbase/drone-${i}/telemetry/${a}`);
    for (const a of dockAttrs) topics.push(`flytbase/dock-${i}/telemetry/${a}`);
  }
  return topics;
}

function spawnService(cwd, args, env) {
  const tsxCli = resolve(cwd, '..', 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const proc = spawn(process.execPath, ['--require', join(dirname(fileURLToPath(import.meta.url)), 'loopback.cjs'), tsxCli, ...args], {
    cwd,
    env: { ...process.env, ...env, NODE_OPTIONS: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stderrTail = '';
  proc.stdoutText = '';
  proc.stdout.on('data', chunk => { proc.stdoutText = (proc.stdoutText + chunk.toString()).slice(-8192); });
  proc.stderr.on('data', (chunk) => { proc.stderrTail = (proc.stderrTail + chunk.toString()).slice(-4096); });
  proc.on('error', (err) => { proc.stderrTail = err.message; });
  return proc;
}

async function servicePort(proc, timeoutMs) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const match = proc.stdoutText.match(/GENERATOR_LISTEN_PORT=(\d+)/);
    if (match) return Number(match[1]);
    if (proc.exitCode !== null || proc.signalCode !== null) throw new Error(`service-exited:${proc.stderrTail}`);
    await sleep(50);
  }
  throw new Error(`service-port-timeout:${proc.stderrTail}`);
}

async function stopProcess(proc) {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return;
  const exited = new Promise((r) => proc.once('exit', r));
  proc.kill('SIGTERM');
  await Promise.race([
    exited,
    sleep(3000).then(() => {
      if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL');
    }),
  ]);
  await Promise.race([exited, sleep(3000)]);
}

async function renameWithRetry(from, to) {
  for (let i = 0; ; i++) {
    try { renameSync(from, to); return; }
    catch (err) {
      if (!['EPERM', 'EBUSY'].includes(err.code) || i >= 9) throw err;
      await sleep(150);
    }
  }
}

export async function runAttempt({
  repoRoot,
  campaignDir,
  run,
  attemptId,
  workerId = 'worker-1',
  readinessTimeoutMs = 15000,
  healthIntervalMs = 5000,
  drainMs = MAX_DELAY_MS + DRAIN_GRACE_MS,
  portPair,
  dynamicPorts = true,
  onState,
}) {
  const finalDir = safePathUnder(campaignDir, join('runs', run.id, attemptId));
  const stagingDir = safePathUnder(campaignDir, join('staging', `${run.id}-${attemptId}`));
  mkdirSync(join(campaignDir, 'staging'), { recursive: true });
  mkdirSync(stagingDir);

  const sourcePath = join(stagingDir, 'source.ndjson');
  const backendPath = join(stagingDir, 'backend.ndjson');
  const clientPath = join(stagingDir, 'client.ndjson');
  const healthPath = join(stagingDir, 'health.ndjson');
  const labelsPath = join(stagingDir, 'labels.ndjson');
  const validationPath = join(stagingDir, 'validation.json');
  const manifestPath = join(stagingDir, 'manifest.json');
  const checksumsPath = join(stagingDir, 'checksums.sha256');

  const healthWriter = new BoundedNdjsonWriter(healthPath);
  const logHealth = (check, ok, details = {}) => {
    healthWriter.write({
      schemaVersion: SCHEMA_VERSION,
      kind: 'health_check',
      tsUtcMs: Date.now(),
      monoMs: Math.round(performance.now() * 1000) / 1000,
      runId: run.id,
      attemptId,
      workerId,
      check,
      ok,
      ...details,
    });
  };

  let state = 'STARTING';
  let invalidReason = null;
  onState?.(state);

  let backendProc = null;
  let simProc = null;
  let client = null;
  let proxy = null;
  let recordingStartUtcMs = null;
  let recordingEndUtcMs = null;
  let drainEndUtcMs = null;

  try {
    const sourceDigest = runtimeDigest(repoRoot);
    const stat = statfsSync(campaignDir);
    const freeBytes = stat.bavail * stat.bsize;
    if (freeBytes < 256 * 1024 * 1024) throw new Error(`insufficient-disk:${freeBytes}`);

    if (!dynamicPorts && (!Array.isArray(portPair) || portPair.length !== 2 || portPair.some(p => !Number.isInteger(p) || p < 1 || p > 65535) || portPair[0] === portPair[1])) throw new Error('legacy-mode-requires-distinct-explicit-ports');
    let backendPort = dynamicPorts ? 0 : portPair[0];
    let simPort = dynamicPorts ? 0 : portPair[1];
    const simSecret = `sec-${run.id}-${attemptId}`;
    let backendUrl = `http://127.0.0.1:${backendPort}`;
    let simUrl = `http://127.0.0.1:${simPort}`;

    if (dynamicPorts) {
      proxy = createServer(socket => {
        if (!backendPort) { socket.destroy(); return; }
        const upstream = createConnection({ host: '127.0.0.1', port: backendPort });
        socket.on('error', () => upstream.destroy());
        upstream.on('error', () => socket.destroy());
        socket.pipe(upstream).pipe(socket);
      });
      await new Promise((ok, fail) => { proxy.once('error', fail); proxy.listen(0, '127.0.0.1', ok); });
      simProc = spawnService(join(repoRoot, 'simulator'), ['src/index.ts'], {
        BACKEND_URL: `http://127.0.0.1:${proxy.address().port}`, SIM_SHARED_SECRET: simSecret,
        SIM_CONTROL_PORT: '0', SIM_DRONES: String(run.droneCount), SIM_SEED: String(run.seed),
        SIM_SPEED: '1', SIM_AUTOSTART: 'false', SIM_RUN_ID: run.id, SIM_SOURCE_ID: workerId,
        SIM_EVIDENCE_PATH: sourcePath, SIM_SCENARIO_JSON: JSON.stringify({ drones: run.drones ?? [] }),
      });
      simPort = await servicePort(simProc, readinessTimeoutMs);
      simUrl = `http://127.0.0.1:${simPort}`;
    }

    backendProc = spawnService(join(repoRoot, 'backend'), ['src/index.ts'], {
      PORT: String(backendPort),
      SIM_URL: simUrl,
      SIM_SHARED_SECRET: simSecret,
      VIDEO_AUTOSTART: 'false',
      FAULT_RNG_SEED: String(run.seed),
      BACKEND_EVIDENCE_PATH: backendPath,
      CORS_ORIGIN: 'http://127.0.0.1',
    });

    if (dynamicPorts) {
      backendPort = await servicePort(backendProc, readinessTimeoutMs);
      backendUrl = `http://127.0.0.1:${backendPort}`;
    }

    if (!dynamicPorts) simProc = spawnService(join(repoRoot, 'simulator'), ['src/index.ts'], {
      BACKEND_URL: backendUrl,
      SIM_SHARED_SECRET: simSecret,
      SIM_CONTROL_PORT: String(simPort),
      SIM_DRONES: String(run.droneCount),
      SIM_SEED: String(run.seed),
      SIM_SPEED: '1',
      SIM_AUTOSTART: 'false',
      SIM_RUN_ID: run.id,
      SIM_SOURCE_ID: workerId,
      SIM_EVIDENCE_PATH: sourcePath,
      SIM_SCENARIO_JSON: JSON.stringify({ drones: run.drones ?? [] }),
    });

    // Bounded readiness polling
    const deadline = Date.now() + readinessTimeoutMs;
    let ready = false;
    while (Date.now() < deadline) {
      if (backendProc.exitCode !== null || simProc.exitCode !== null) {
        throw new Error(`process-exited-during-startup: ${(backendProc.stderrTail || simProc.stderrTail).slice(-2048)}`);
      }
      try {
        const [bh, sh, faults, simState] = await Promise.all([
          fetchJson(`${backendUrl}/api/health`),
          fetchJson(`${simUrl}/health`),
          fetchJson(`${backendUrl}/api/control/fault`),
          fetchJson(`${backendUrl}/api/control/state`),
        ]);
        if (
          bh.simulator === 'connected' &&
          bh.logLoss === false &&
          sh.logLoss === false &&
          Array.isArray(faults?.faults) &&
          faults.faults.length === 0 &&
          simState.running === false &&
          simState.tick === 0
        ) {
          if (Object.keys(simState.drones ?? {}).length !== run.droneCount) throw new Error('initial-drone-count-mismatch');
          for (let i = 0; i < (run.drones ?? []).length; i++) {
            const actual = simState.drones[`drone-${i + 1}`];
            const expected = run.drones[i];
            if (!actual || (expected.initialBattery !== undefined && Math.abs(actual.battery - expected.initialBattery) > 0.11) || (expected.heading !== undefined && Math.abs(actual.heading - expected.heading) > 0.11)) throw new Error(`initial-drone-config-mismatch:${i + 1}`);
          }
          ready = true;
          break;
        }
      } catch (error) {
        if (error.message.startsWith('initial-drone-')) throw error;
        // Retry until deadline
      }
      await sleep(250);
    }
    if (!ready) throw new Error('readiness-timeout');

    const topics = expectedTopics(run.droneCount);
    const lateSubscription = run.tags?.includes('late-subscription');
    client = createClientAdapter({
      backendUrl,
      clientId: `${workerId}-client`,
      topics: lateSubscription ? ['devices'] : topics,
      outputPath: clientPath,
    });
    const clientDeadline = Date.now() + 5000;
    while (!client.connected && Date.now() < clientDeadline) await sleep(100);
    if (!client.connected) throw new Error('client-connect-timeout');

    state = 'READY';
    onState?.(state);
    logHealth('pre_run_readiness', true, { backendPort, simPort });

    // Start recording
    state = 'RECORDING';
    onState?.(state);
    recordingStartUtcMs = Date.now();
    await fetchJson(`${backendUrl}/api/control/sim`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'start' }),
    });

    const faultStarts = new Set();
    const scenarioActionsDone = new Set();
    let lateSubscribed = false;
    const recordEndTarget = recordingStartUtcMs + run.durationSeconds * 1000;
    let nextHealthAt = recordingStartUtcMs + healthIntervalMs;

    while (Date.now() < recordEndTarget) {
      const elapsedSec = (Date.now() - recordingStartUtcMs) / 1000;
      for (let i = 0; i < (run.scenarioActions ?? []).length; i++) {
        const action = run.scenarioActions[i];
        if (scenarioActionsDone.has(i) || elapsedSec < action.atSeconds) continue;
        if (action.kind !== 'remove-drone' || !/^drone-[1-9]\d*$/.test(action.deviceId)) throw new Error('invalid-scenario-action');
        const response = await fetchJson(`${backendUrl}/api/control/drones/${encodeURIComponent(action.deviceId)}`, { method: 'DELETE' });
        if (response.ok !== true) throw new Error('scenario-removal-failed');
        scenarioActionsDone.add(i);
        logHealth('scenario_device_removed', true, { deviceId: action.deviceId, requestedAtSeconds: action.atSeconds });
      }
      if (lateSubscription && !lateSubscribed && elapsedSec >= Math.min(15, run.durationSeconds / 2)) {
        for (const topic of topics) if (topic !== 'devices') client.subscribe(topic);
        lateSubscribed = true;
      }
      for (let i = 0; i < (run.faults ?? []).length; i++) {
        const f = run.faults[i];
        if (!faultStarts.has(i) && elapsedSec >= f.startSeconds) {
          faultStarts.add(i);
          await fetchJson(`${backendUrl}/api/control/fault`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ kind: f.kind, seconds: f.durationSeconds, value: f.value }),
          });
        }
      }

      if (Date.now() >= nextHealthAt) {
        nextHealthAt += healthIntervalMs;
        if (backendProc.exitCode !== null || simProc.exitCode !== null) {
          throw new Error('process-died-during-recording');
        }
        try {
          const [bh, sh] = await Promise.all([
            fetchJson(`${backendUrl}/api/health`),
            fetchJson(`${simUrl}/health`),
          ]);
          if (bh.logLoss || sh.logLoss || client.logLoss || healthWriter.logLoss) {
            throw new Error('log-loss-detected');
          }
          logHealth('in_run_sample', true, {
            simConnected: bh.simulator === 'connected',
            clientConnected: client.connected,
            rssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
          });
        } catch (err) {
          logHealth('in_run_sample', false, { error: err.message });
          if (err.message === 'log-loss-detected') throw err;
        }
      }

      await sleep(Math.min(200, Math.max(10, recordEndTarget - Date.now())));
    }

    // Drain
    state = 'DRAINING';
    onState?.(state);
    recordingEndUtcMs = Date.now();
    await fetchJson(`${backendUrl}/api/control/sim`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'stop' }),
    });
    await sleep(drainMs);
    drainEndUtcMs = Date.now();

    const [finalBackendHealth, finalSimHealth, finalFaults] = await Promise.all([
      fetchJson(`${backendUrl}/api/health`), fetchJson(`${simUrl}/health`), fetchJson(`${backendUrl}/api/control/fault`),
    ]);
    if (finalBackendHealth.logLoss !== false || finalSimHealth.logLoss !== false) throw new Error('final-service-log-loss-or-unknown');
    if (finalBackendHealth.simulator !== 'connected' || !client.connected) throw new Error('connection-not-recovered');
    if (!Array.isArray(finalFaults.faults) || finalFaults.faults.length) throw new Error('faults-not-cleared');

    await client.close();
    if (client.logLoss) throw new Error('client-log-loss');
    client = null;
    await stopProcess(simProc);
    simProc = null;
    await stopProcess(backendProc);
    backendProc = null;
    if (proxy) { proxy.closeAllConnections?.(); proxy.close(); proxy = null; }
    await healthWriter.close();
    if (healthWriter.logLoss) throw new Error('health-log-loss');
    const healthEvents = readNdjson(healthPath);
    if (healthEvents.some(e => e.kind === 'health_check' && e.ok === false)) throw new Error('health-check-failure');

    // Validate & Reconcile
    state = 'VALIDATING';
    onState?.(state);

    const sourceEvents = readNdjson(sourcePath);
    const backendEvents = readNdjson(backendPath);
    const clientEvents = readNdjson(clientPath);
    if (runtimeDigest(repoRoot) !== sourceDigest) throw new Error('runtime-changed-during-run');
    const clock = measureClockDrift([sourceEvents, backendEvents, clientEvents]);
    if (!clock.ok || clock.uncertaintyMs > 50) throw new Error(`clock-check-failed:${clock.reason ?? clock.uncertaintyMs}`);

    const { deliveryLabels, freshnessLabels } = reconcileStreams({
      sourceEvents,
      backendEvents,
      clientEvents,
      recordingEndUtcMs,
      drainEndUtcMs,
      clockUncertaintyMs: clock.uncertaintyMs,
    });

    const faultEvents = backendEvents.filter(e => e.kind === 'fault_event' && e.event === 'applied');
    const plannedKinds = (run.faults ?? []).map(f => f.kind);
    for (const kind of plannedKinds) {
      const idx = faultEvents.findIndex(e => e.faultKind === kind);
      if (idx < 0) throw new Error(`missing-fault-evidence:${kind}`);
      faultEvents.splice(idx, 1);
    }

    const labelStream = [...deliveryLabels, ...freshnessLabels].map((r) => JSON.stringify(r)).join('\n');
    writeFileSync(labelsPath, labelStream ? `${labelStream}\n` : '', { mode: 0o600 });

    const errors = validateAttempt({ run, sourceEvents, backendEvents, clientEvents, recordingStartUtcMs, recordingEndUtcMs, drainEndUtcMs, requiredDrainMs: drainMs });
    for (const action of run.scenarioActions ?? []) {
      if (!healthEvents.some(e => e.check === 'scenario_device_removed' && e.deviceId === action.deviceId && e.ok)) errors.push(`missing-scenario-action:${action.deviceId}`);
      if (!freshnessLabels.some(e => e.state === 'unavailable' && e.reason === 'device-absent-from-inventory' && e.topic.startsWith(`flytbase/${action.deviceId}/`))) errors.push(`missing-unavailable-evidence:${action.deviceId}`);
    }
    const validation = {
      schemaVersion: SCHEMA_VERSION,
      runId: run.id,
      attemptId,
      valid: errors.length === 0,
      errors,
      counts: {
        sourceEvents: sourceEvents.length,
        backendEvents: backendEvents.length,
        clientEvents: clientEvents.length,
        deliveryLabels: deliveryLabels.length,
        freshnessLabels: freshnessLabels.length,
      },
      outcomes: {
        delivered: deliveryLabels.filter((l) => l.outcome === 'delivered').length,
        confirmed_dropped: deliveryLabels.filter((l) => l.outcome === 'confirmed_dropped').length,
        unknown: deliveryLabels.filter((l) => l.outcome === 'unknown').length,
      },
    };
    writeFileSync(validationPath, `${JSON.stringify(validation, null, 2)}\n`, { mode: 0o600 });

    const manifest = {
      schemaVersion: SCHEMA_VERSION,
      labelPolicyVersion: LABEL_POLICY_VERSION,
      runId: run.id,
      attemptId,
      workerId,
      split: run.split,
      seed: run.seed,
      durationSeconds: run.durationSeconds,
      drainMs,
      recordingStartUtcMs,
      recordingEndUtcMs,
      drainEndUtcMs,
      clock,
      git: gitProvenance(repoRoot),
      runtimeSha256: sourceDigest,
      status: validation.valid ? 'FINALIZED' : 'INVALID',
    };
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });

    const files = [
      'source.ndjson',
      'backend.ndjson',
      'client.ndjson',
      'health.ndjson',
      'labels.ndjson',
      'validation.json',
      'manifest.json',
    ];
    const checksums = files.map((f) => `${sha256File(join(stagingDir, f))}  ${f}`).join('\n');
    writeFileSync(checksumsPath, `${checksums}\n`, { mode: 0o600 });

    mkdirSync(join(campaignDir, 'runs', run.id), { recursive: true });
    await renameWithRetry(stagingDir, finalDir);
    state = validation.valid ? 'FINALIZED' : 'INVALID';
    onState?.(state);
    return { status: state, attemptDir: finalDir, validation };
  } catch (err) {
    invalidReason = err.message;
    state = 'INVALID';
    onState?.(state);
    try {
      await client?.close();
      await stopProcess(simProc);
      await stopProcess(backendProc);
      if (proxy) { proxy.closeAllConnections?.(); proxy.close(); proxy = null; }
      logHealth('attempt_failed', false, { reason: invalidReason });
      await healthWriter.close();
      writeFileSync(
        validationPath,
        `${JSON.stringify({ schemaVersion: SCHEMA_VERSION, runId: run.id, attemptId, valid: false, reason: invalidReason }, null, 2)}\n`,
        { mode: 0o600 },
      );
      mkdirSync(join(campaignDir, 'runs', run.id), { recursive: true });
      await renameWithRetry(stagingDir, finalDir);
    } catch {
      // Best-effort diagnostic preservation
    }
    return { status: 'INVALID', reason: invalidReason, attemptDir: finalDir };
  }
}
