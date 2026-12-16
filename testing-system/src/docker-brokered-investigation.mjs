import { randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanCaseVariedCanaries } from './review-projection.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const MINIMAL_WORKER_FILES = [
  'brokered-investigator-worker.mjs',
  'model-directed-loop.mjs',
  'artifact-store.mjs',
  'blind-boundary.mjs',
  'review-projection.mjs',
  'validate.mjs',
];

const VERDICTS = new Set(['PASS', 'FAIL', 'INCONCLUSIVE', 'BLOCKED']);
const FORBIDDEN_KEYS = new Set(['evaluatorAliasMap', 'faultKind', 'faultSchedule', 'injectorId', 'scenarioActions', 'split']);
const PROJECTION_KEYS = new Set(['schemaVersion', 'status', 'scopeStatus', 'boundaryStatus', 'boundaryReason', 'runAliasId', 'participantAliasId', 'deviceAliasId', 'windowDurationMs', 'records']);
const RECORD_KEYS = new Set(['seq', 'relativeOffsetMs', 'topic', 'connectionStatus', 'displayedState', 'clockUncertaintyMs', 'missingFieldsCount']);
const primitive = (v) => v === null || ['string', 'number', 'boolean'].includes(typeof v);

function findBoundaryViolations(value, expectedRunId) {
  const issues = [];
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(visit); return; }
    for (const [k, v] of Object.entries(node)) {
      if (FORBIDDEN_KEYS.has(k)) issues.push(`forbidden-key:${k}`);
      if (k === 'runId' && expectedRunId && typeof v === 'string' && v !== expectedRunId) issues.push('cross-run-mismatch');
      visit(v);
    }
  };
  visit(value);
  return issues;
}

const CONTAINER_BROKER_WORKER = `
const fs = require('node:fs');
const net = require('node:net');
const readline = require('node:readline');

function probeNetworkBlocked() {
  return new Promise((resolve) => {
    const sock = net.connect({ host: '1.1.1.1', port: 443, timeout: 800 });
    sock.once('error', () => resolve(true));
    sock.once('timeout', () => { sock.destroy(); resolve(true); });
    sock.once('connect', () => { sock.destroy(); resolve(false); });
  });
}

let rootfsWriteBlocked = false;
try { fs.writeFileSync('/rootfs-probe', 'x'); } catch { rootfsWriteBlocked = true; }
const hostWorkspaceVisible = fs.existsSync('C:/Users') || fs.existsSync('/workspace') || fs.existsSync('/flytbase-ahc-swe-qa-hackathon');
const hasSecretEnv = Boolean(process.env.GEMINI_API_KEY || process.env.GROQ_API || process.env.GROQ_API_KEY);

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
const pending = new Map();
let nextId = 0;

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\\n');
}

function request(type, payload) {
  return new Promise((resolve) => {
    const id = ++nextId;
    pending.set(id, resolve);
    send({ type, id, ...payload });
  });
}

rl.on('line', async (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { send({ type: 'failure', reason: 'malformed-host-message' }); process.exit(1); return; }
  if (msg.type === 'response' && pending.has(msg.id)) {
    const res = pending.get(msg.id);
    pending.delete(msg.id);
    res(msg.result);
    return;
  }
  if (msg.type !== 'start') return;
  const networkBlocked = await probeNetworkBlocked();
  const probe = {
    uid: process.getuid ? process.getuid() : null,
    gid: process.getgid ? process.getgid() : null,
    hasSecretEnv,
    rootfsWriteBlocked,
    hostWorkspaceVisible,
    networkBlocked,
    receivedRecordCount: Array.isArray(msg.projection?.records) ? msg.projection.records.length : 0,
    hasAliasMap: Object.prototype.hasOwnProperty.call(msg.projection || {}, 'evaluatorAliasMap'),
  };
  const observations = [];
  let modelCalls = 0;
  let toolCalls = 0;
  const toolNamesUsed = [];
  for (let step = 0; step < msg.maxSteps; step += 1) {
    const prompt = JSON.stringify({
      task: msg.initialPrompt,
      projectionRecords: msg.projection?.records ?? [],
      observations,
      allowedTools: msg.allowedTools,
    });
    const mRes = await request('model', { runId: msg.runId, prompt });
    modelCalls += 1;
    if (!mRes || mRes.status !== 'OK' || !mRes.response) {
      send({
        type: 'result',
        probe,
        result: {
          verdict: mRes?.status === 'BLOCKED' ? 'BLOCKED' : 'INCONCLUSIVE',
          summary: mRes?.reason || 'model-unavailable',
          evidenceRefs: [],
          uncertainty: [mRes?.reason || 'model-unavailable'],
          modelCalls,
          toolCalls,
          toolNamesUsed,
        },
      });
      return;
    }
    const resp = mRes.response;
    if (resp.action === 'call_tool') {
      const tRes = await request('tool', { toolName: resp.toolName, args: resp.args ?? {} });
      toolCalls += 1;
      toolNamesUsed.push(resp.toolName);
      observations.push({ toolName: resp.toolName, ok: Boolean(tRes?.ok), data: tRes?.data ?? null, error: tRes?.error ?? null });
      continue;
    }
    if (resp.action === 'final_verdict') {
      send({
        type: 'result',
        probe,
        result: {
          verdict: resp.verdict,
          summary: resp.summary,
          evidenceRefs: resp.evidenceRefs ?? [],
          uncertainty: resp.uncertainty ?? [],
          modelCalls,
          toolCalls,
          toolNamesUsed,
        },
      });
      return;
    }
  }
  send({
    type: 'result',
    probe,
    result: {
      verdict: 'INCONCLUSIVE',
      summary: 'max-steps-exhausted',
      evidenceRefs: [],
      uncertainty: ['max-steps-exhausted'],
      modelCalls,
      toolCalls,
      toolNamesUsed,
    },
  });
});
`;

/**
 * Runs real brokered investigator traffic (model + scoped tool requests over NDJSON)
 * inside a hardened Docker container (--user 10001:10001, --read-only, --cap-drop=ALL,
 * --network=none, zero host mounts/credentials). Keeps T5.3/T5.5 BLOCKED pending independent review.
 */
export function runDockerBrokeredInvestigation({
  runner,
  controller,
  runId,
  initialPrompt,
  allowedTools,
  projection,
  canaries = [],
  image = 'node:22-alpine',
  maxSteps = 5,
  timeoutMs = 15000,
  maxMessageBytes = 65536,
} = {}) {
  const blocked = (reason, extra = {}) => ({
    status: 'BLOCKED',
    verdict: 'BLOCKED',
    blindEvaluationStatus: 'BLOCKED',
    blindEvaluationReason: 'boundary-claims-not-independently-verified',
    reason,
    containerProbe: null,
    modelCalls: 0,
    toolCalls: 0,
    toolNamesUsed: [],
    ...extra,
  });

  if (!runner || !controller || typeof runId !== 'string' || !runId
    || typeof initialPrompt !== 'string' || !Array.isArray(allowedTools)
    || !projection || projection.schemaVersion !== 1 || !Array.isArray(projection.records)
    || !Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 20
    || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000
    || !Number.isInteger(maxMessageBytes) || maxMessageBytes < 256 || maxMessageBytes > 262144) {
    return Promise.resolve(blocked('invalid-broker-configuration'));
  }

  let violations;
  try {
    const input = JSON.stringify({ initialPrompt, projection, allowedTools });
    if (Buffer.byteLength(input) > maxMessageBytes) return Promise.resolve(blocked('host-message-exceeds-limit'));
    ({ initialPrompt, projection, allowedTools } = JSON.parse(input));
    violations = [...findBoundaryViolations(projection, runId), ...findBoundaryViolations({ initialPrompt }, runId)];
  } catch {
    return Promise.resolve(blocked('invalid-broker-configuration'));
  }
  if (violations.length > 0) return Promise.resolve(blocked(violations[0]));

  if (!Object.entries(projection).every(([key, value]) => PROJECTION_KEYS.has(key) && (key === 'records' || primitive(value)))
    || projection.records.some((record) => !record || typeof record !== 'object' || Array.isArray(record)
      || !Object.entries(record).every(([key, value]) => RECORD_KEYS.has(key) && primitive(value)))) {
    return Promise.resolve(blocked('invalid-review-projection'));
  }

  if (scanCaseVariedCanaries({ initialPrompt, projection }, canaries).leaked) {
    return Promise.resolve(blocked('canary-leakage-detected'));
  }

  const allowed = new Set(allowedTools);
  const observedRefs = new Set();
  const abort = new AbortController();
  const containerName = `lir-inv-${randomBytes(6).toString('hex')}`;

  return new Promise((resolveResult) => {
    const args = [
      'run', '--rm', '-i', '--pull=never',
      '--name', containerName,
      '--user', '10001:10001',
      '--read-only',
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges:true',
      '--network=none',
      '--tmpfs', '/tmp:rw,noexec,nosuid,size=16m',
      '--memory=128m', '--cpus=0.5', '--pids-limit=32',
      '-e', 'NODE_ENV=production',
      image, 'node', '-e', CONTAINER_BROKER_WORKER,
    ];
    const child = spawn('docker', args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let done = false;
    let busy = false;
    let requests = 0;
    let lastModelResponse = null;
    let buf = '';
    let stderr = '';

    const cleanupContainer = () => {
      spawnSync('docker', ['rm', '-f', containerName], { stdio: 'ignore', windowsHide: true, timeout: 3000 });
    };

    const finish = (outcome, forceCleanup = false) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      abort.abort();
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      if (forceCleanup || child.exitCode === null) cleanupContainer();
      resolveResult(outcome);
    };

    const timer = setTimeout(() => finish(blocked('investigator-timeout'), true), timeoutMs);
    child.once('error', () => finish(blocked('investigator-spawn-error'), true));
    child.once('close', (code) => {
      if (!done) finish(blocked(code === 0 ? 'investigator-exited-without-result' : `docker-exit-${code}`));
    });
    child.stderr.on('data', (d) => { stderr += d; if (stderr.length > maxMessageBytes) finish(blocked('investigator-output-limit-exceeded'), true); });
    child.stdin.on('error', () => {});

    const sendLine = (obj) => {
      if (done || !child.stdin.writable) return;
      const line = `${JSON.stringify(obj)}\n`;
      if (Buffer.byteLength(line) > maxMessageBytes) {
        finish(blocked('host-message-exceeds-limit'), true);
        return;
      }
      child.stdin.write(line);
    };

    child.stdout.on('data', async (chunk) => {
      if (done) return;
      buf += chunk.toString('utf8');
      if (Buffer.byteLength(buf) > maxMessageBytes * 2) {
        finish(blocked('investigator-output-limit-exceeded'), true);
        return;
      }
      let idx;
      while ((idx = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        if (Buffer.byteLength(line) > maxMessageBytes) {
          finish(blocked('invalid-investigator-message'), true);
          return;
        }
        let message;
        try { message = JSON.parse(line); } catch { finish(blocked('invalid-investigator-message'), true); return; }
        if (!message || typeof message !== 'object') { finish(blocked('invalid-investigator-message'), true); return; }

        if (message.type === 'result') {
          const result = message.result;
          if (!result || !VERDICTS.has(result.verdict) || scanCaseVariedCanaries(result, canaries).leaked
            || ((result.verdict === 'PASS' || result.verdict === 'FAIL') && (!lastModelResponse || lastModelResponse.action === 'call_tool'
              || result.verdict !== lastModelResponse.verdict || result.summary !== lastModelResponse.summary
              || JSON.stringify(result.evidenceRefs) !== JSON.stringify(lastModelResponse.evidenceRefs)
              || JSON.stringify(result.uncertainty) !== JSON.stringify(lastModelResponse.uncertainty)
              || !Array.isArray(result.evidenceRefs) || !result.evidenceRefs.length || result.evidenceRefs.some((id) => !observedRefs.has(id))))) {
            finish(blocked('invalid-investigator-result'), true);
            return;
          }
          finish({
            status: 'OK',
            ...result,
            containerProbe: message.probe ?? null,
            blindEvaluationStatus: 'BLOCKED',
            blindEvaluationReason: 'boundary-claims-not-independently-verified',
          });
          return;
        }

        if (message.type !== 'model' && message.type !== 'tool') {
          finish(blocked('invalid-investigator-message'), true);
          return;
        }
        requests += 1;
        if (busy || requests > maxSteps * 2 || !Number.isSafeInteger(message.id) || message.id < 1) {
          finish(blocked('investigator-request-limit'), true);
          return;
        }
        busy = true;
        let result;
        try {
          if (message.type === 'model') {
            if (message.runId !== runId || scanCaseVariedCanaries(message.prompt, canaries).leaked) {
              result = { status: 'BLOCKED', reason: 'model-input-canary-or-scope-denied' };
            } else {
              result = await runner.run({ runId, prompt: message.prompt, signal: abort.signal, controller });
            }
            lastModelResponse = result?.status === 'OK' ? result.response : null;
          } else if (!allowed.has(message.toolName)) {
            result = { ok: false, error: 'tool-not-permitted-for-model' };
          } else {
            result = await controller.invoke(message.toolName, message.args);
            if (result?.ok && scanCaseVariedCanaries(result.data, canaries).leaked) {
              result = { ok: false, error: 'tool-output-canary-detected' };
            }
            if (result?.ok && Array.isArray(result.data?.evidenceRefs)) {
              for (const ref of result.data.evidenceRefs) if (typeof ref === 'string') observedRefs.add(ref);
            }
          }
          if (scanCaseVariedCanaries(result, canaries).leaked) {
            result = message.type === 'model'
              ? { status: 'BLOCKED', reason: 'model-output-canary-detected' }
              : { ok: false, error: 'tool-output-canary-detected' };
            if (message.type === 'model') lastModelResponse = null;
          }
          sendLine({ type: 'response', id: message.id, result });
        } catch {
          sendLine({
            type: 'response',
            id: message.id,
            result: message.type === 'model'
              ? { status: 'INCONCLUSIVE', reason: 'model-broker-failure' }
              : { ok: false, error: 'tool-broker-failure' },
          });
        } finally {
          busy = false;
        }
      }
    });

    sendLine({ type: 'start', runId, initialPrompt, allowedTools, maxSteps, projection });
  });
}

const ACTUAL_WORKER_IPC_BRIDGE = `
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const child = spawn(process.execPath, ['/app/brokered-investigator-worker.mjs'], {
  env: { PATH: process.env.PATH || '' },
  stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
});
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  try {
    const msg = JSON.parse(line);
    if (child.connected) child.send(msg);
  } catch {
    process.exit(1);
  }
});
child.on('message', (msg) => {
  process.stdout.write(JSON.stringify(msg) + '\\n');
});
child.on('exit', (code) => process.exit(code ?? 0));
`;

/**
 * Runs the ACTUAL brokered-investigator-worker.mjs and runModelDirectedLoop() inside
 * node:22-alpine (--pull=never, --user 10001:10001, --read-only, --network=none),
 * staging ONLY the 6 minimal worker/validation modules in a read-only /app:ro mount
 * (zero workspace mount, zero oracle/controller/adapter files, zero credentials).
 */
export function cleanupActualWorkerResources({
  invocationId,
  containerName,
  expectedContainerId = null,
  cidFile = null,
  stageDir,
  execDocker = (args) => spawnSync('docker', args, { encoding: 'utf8', windowsHide: true, timeout: 3000 }),
  removeStageDir = null,
}) {
  let containerRemoved = false;
  let containerStatus = 'uncertain-daemon-error';
  const validInvocation = typeof invocationId === 'string' && /^[a-f0-9]{16}$/.test(invocationId);
  const validExpectedId = typeof expectedContainerId === 'string' && /^[a-f0-9]{64}$/.test(expectedContainerId);
  const validCidFile = validInvocation && typeof cidFile === 'string' && resolve(cidFile) === resolve(tmpdir(), `lir-cid-${invocationId}.txt`);
  const inspectTarget = validExpectedId ? expectedContainerId : containerName;
  try {
    if (!validInvocation || (expectedContainerId !== null && !validExpectedId) || typeof containerName !== 'string' || !/^lir-act-[a-f0-9]{12}$/.test(containerName)) {
      throw new Error('invalid-owned-container');
    }
    {
      const inspectRes = execDocker(['inspect', '--format', '{{.Id}} {{index .Config.Labels "lir.invocation"}}', inspectTarget]);
      if (inspectRes?.status === 0) {
        const [containerId, owner] = String(inspectRes.stdout ?? '').trim().split(/\s+/);
        if (owner !== invocationId || !/^[a-f0-9]{64}$/.test(containerId) || (validExpectedId && containerId !== expectedContainerId)) {
          containerRemoved = false;
          containerStatus = 'ownership-mismatch';
        } else {
          // Remove the inspected immutable ID, not a name that can be reassigned.
          const rmRes = execDocker(['rm', '-f', containerId]);
          if (rmRes?.status === 0) {
            containerRemoved = true;
            containerStatus = 'removed';
          } else {
            const list = execDocker(['ps', '-a', '--filter', `id=${containerId}`, '--format', '{{.Names}}']);
            if (list?.status === 0 && typeof list.stdout === 'string' && list.stdout.trim() === '') {
              containerRemoved = true;
              containerStatus = 'already-removed';
            } else if (list?.status === 0) {
              containerRemoved = false;
              containerStatus = 'still-present';
            } else {
              containerRemoved = false;
              containerStatus = 'uncertain-daemon-error';
            }
          }
        }
      } else {
        // --rm may already have removed it; verify absence only if the daemon answers.
        const filterArg = validExpectedId ? `id=${expectedContainerId}` : `name=^/${containerName}$`;
        const list = execDocker(['ps', '-a', '--filter', filterArg, '--format', '{{.Names}}']);
        if (list?.status === 0 && typeof list.stdout === 'string' && list.stdout.trim() === '') {
          containerRemoved = true;
          containerStatus = 'already-removed';
        } else if (list?.status === 0) {
          containerRemoved = false;
          containerStatus = 'ownership-unverified';
        } else {
          containerRemoved = false;
          containerStatus = 'uncertain-daemon-error';
        }
      }
    }
  } catch {
    containerRemoved = false;
    containerStatus = 'uncertain-daemon-error';
  } finally {
    if (validCidFile) {
      try {
        const st = lstatSync(cidFile);
        if (st.isFile() || st.isSymbolicLink()) unlinkSync(cidFile);
      } catch {}
    }
  }
  let stagingRemoved = false;
  let stagingStatus = 'cleanup-failed';
  try {
    if (!validInvocation || typeof stageDir !== 'string' || dirname(resolve(stageDir)) !== resolve(tmpdir()) || !/^lir-worker-stage-[A-Za-z0-9]+$/.test(basename(resolve(stageDir)))) {
      throw new Error('invalid-owned-stage');
    }
    if (!existsSync(stageDir)) {
      stagingRemoved = true;
      stagingStatus = 'already-removed';
    } else if (lstatSync(stageDir).isSymbolicLink()) {
      stagingRemoved = false;
      stagingStatus = 'ownership-mismatch';
    } else {
      const ownerFile = join(stageDir, '.lir-invocation');
      if (!existsSync(ownerFile) || !lstatSync(ownerFile).isFile() || readFileSync(ownerFile, 'utf8').trim() !== invocationId) {
        stagingRemoved = false;
        stagingStatus = 'ownership-mismatch';
      } else if (typeof removeStageDir === 'function') {
        stagingRemoved = Boolean(removeStageDir(stageDir));
        stagingStatus = stagingRemoved ? 'removed' : 'hook-failed';
      } else {
        rmSync(stageDir, { recursive: true, force: true });
        stagingRemoved = !existsSync(stageDir);
        stagingStatus = stagingRemoved ? 'removed' : 'cleanup-failed';
      }
    }
  } catch {
    stagingRemoved = false;
    stagingStatus = 'cleanup-failed';
  }
  const cleanup = { containerRemoved, containerStatus, stagingRemoved, stagingStatus };
  const cleanupFailure = !containerRemoved && !stagingRemoved
    ? 'container-and-staging-cleanup-failed'
    : (!containerRemoved ? 'container-cleanup-failed' : (!stagingRemoved ? 'staging-cleanup-failed' : null));
  return { cleanup, cleanupFailure };
}

export function runActualDockerWorkerIntegration({
  runner,
  controller,
  runId,
  initialPrompt,
  allowedTools,
  canaries = [],
  image = 'node:22-alpine',
  maxSteps = 5,
  timeoutMs = 15000,
  maxMessageBytes = 65536,
  signal,
  _cleanupHooks = null,
} = {}) {
  const blocked = (reason, extra = {}) => ({
    status: 'BLOCKED',
    verdict: 'BLOCKED',
    blindEvaluationStatus: 'BLOCKED',
    blindEvaluationReason: 'boundary-claims-not-independently-verified',
    reason,
    workerFilesMounted: [...MINIMAL_WORKER_FILES],
    modelCalls: 0,
    toolCalls: 0,
    ...extra,
  });

  if (!runner || !controller || typeof runId !== 'string' || !runId
    || typeof initialPrompt !== 'string' || !Array.isArray(allowedTools)
    || !Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 20
    || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000
    || !Number.isInteger(maxMessageBytes) || maxMessageBytes < 256 || maxMessageBytes > 262144) {
    return Promise.resolve(blocked('invalid-broker-configuration'));
  }
  if (signal?.aborted) return Promise.resolve(blocked('investigator-cancelled'));
  if (scanCaseVariedCanaries({ initialPrompt }, canaries).leaked) {
    return Promise.resolve(blocked('canary-leakage-detected'));
  }

  const invocationId = randomBytes(8).toString('hex');
  let stageDir;
  try {
    stageDir = mkdtempSync(join(tmpdir(), 'lir-worker-stage-'));
    for (const file of MINIMAL_WORKER_FILES) copyFileSync(join(HERE, file), join(stageDir, file));
    writeFileSync(join(stageDir, '.lir-invocation'), `${invocationId}\n`, 'utf8');
  } catch {
    if (stageDir) { try { rmSync(stageDir, { recursive: true, force: true }); } catch {} }
    return Promise.resolve(blocked('worker-staging-failed'));
  }

  const allowed = new Set(allowedTools);
  const observedRefs = new Set();
  const abort = new AbortController();
  const containerName = `lir-act-${randomBytes(6).toString('hex')}`;
  const cidFile = join(tmpdir(), `lir-cid-${invocationId}.txt`);

  return new Promise((resolveResult) => {
    const args = [
      'run', '--rm', '-i', '--pull=never',
      '--name', containerName,
      '--cidfile', cidFile,
      '--label', `lir.invocation=${invocationId}`,
      '--user', '10001:10001',
      '--read-only',
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges:true',
      '--network=none',
      '--tmpfs', '/tmp:rw,noexec,nosuid,size=16m',
      '--memory=128m', '--cpus=0.5', '--pids-limit=32',
      '-v', `${stageDir}:/app:ro`,
      '-e', 'NODE_ENV=production',
      image, 'node', '-e', ACTUAL_WORKER_IPC_BRIDGE,
    ];
    const child = spawn('docker', args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let done = false;
    let busy = false;
    let requests = 0;
    let lastModelResponse = null;
    let buf = '';
    let stderrBytes = 0;

    const finish = (outcome, forceCleanup = false) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      abort.abort();
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      let expectedContainerId = null;
      try {
        if (existsSync(cidFile) && !lstatSync(cidFile).isSymbolicLink() && lstatSync(cidFile).isFile()) {
          const cid = readFileSync(cidFile, 'utf8').trim();
          if (/^[a-f0-9]{64}$/.test(cid)) expectedContainerId = cid;
        }
      } catch {}
      const { cleanup, cleanupFailure } = cleanupActualWorkerResources({
        invocationId,
        containerName,
        expectedContainerId,
        cidFile,
        stageDir,
        execDocker: _cleanupHooks?.execDocker,
        removeStageDir: _cleanupHooks?.removeStageDir,
      });
      resolveResult({ ...outcome, cleanup, ...(cleanupFailure ? { cleanupFailure } : {}) });
    };

    const onAbort = () => finish(blocked('investigator-cancelled'), true);
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => finish(blocked('investigator-timeout'), true), timeoutMs);
    child.once('error', () => finish(blocked('investigator-spawn-error'), true));
    child.once('close', (code) => {
      if (!done) finish(blocked(code === 0 ? 'investigator-exited-without-result' : `docker-exit-${code}`));
    });
    child.stdin.on('error', () => {});
    child.stderr.on('data', (chunk) => {
      stderrBytes += chunk.length;
      if (stderrBytes > maxMessageBytes) finish(blocked('investigator-output-limit-exceeded'), true);
    });

    const sendLine = (obj) => {
      if (done || !child.stdin.writable) return;
      const line = `${JSON.stringify(obj)}\n`;
      if (Buffer.byteLength(line) > maxMessageBytes) {
        finish(blocked('host-message-exceeds-limit'), true);
        return;
      }
      child.stdin.write(line);
    };

    child.stdout.on('data', async (chunk) => {
      if (done) return;
      buf += chunk.toString('utf8');
      if (Buffer.byteLength(buf) > maxMessageBytes * 2) {
        finish(blocked('investigator-output-limit-exceeded'), true);
        return;
      }
      let idx;
      while ((idx = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        if (Buffer.byteLength(line) > maxMessageBytes) {
          finish(blocked('invalid-investigator-message'), true);
          return;
        }
        let message;
        try { message = JSON.parse(line); } catch { finish(blocked('invalid-investigator-message'), true); return; }
        if (!message || typeof message !== 'object') { finish(blocked('invalid-investigator-message'), true); return; }

        if (message.type === 'result') {
          const result = message.result;
          if (!result || !VERDICTS.has(result.verdict) || scanCaseVariedCanaries(result, canaries).leaked
            || ((result.verdict === 'PASS' || result.verdict === 'FAIL') && (!lastModelResponse || lastModelResponse.action === 'call_tool'
              || result.verdict !== lastModelResponse.verdict || result.summary !== lastModelResponse.summary
              || JSON.stringify(result.evidenceRefs) !== JSON.stringify(lastModelResponse.evidenceRefs)
              || JSON.stringify(result.uncertainty) !== JSON.stringify(lastModelResponse.uncertainty)
              || !Array.isArray(result.evidenceRefs) || !result.evidenceRefs.length || result.evidenceRefs.some((id) => !observedRefs.has(id))))) {
            finish(blocked('invalid-investigator-result'), true);
            return;
          }
          finish({
            ...result,
            workerFilesMounted: [...MINIMAL_WORKER_FILES],
            blindEvaluationStatus: 'BLOCKED',
            blindEvaluationReason: 'boundary-claims-not-independently-verified',
          });
          return;
        }

        if (message.type !== 'model' && message.type !== 'tool') {
          finish(blocked('invalid-investigator-message'), true);
          return;
        }
        requests += 1;
        if (busy || requests > maxSteps * 2 || !Number.isSafeInteger(message.id) || message.id < 1) {
          finish(blocked('investigator-request-limit'), true);
          return;
        }
        busy = true;
        let result;
        try {
          if (message.type === 'model') {
            if (message.runId !== runId || scanCaseVariedCanaries(message.prompt, canaries).leaked) {
              result = { status: 'BLOCKED', reason: 'model-input-canary-or-scope-denied' };
            } else {
              result = await runner.run({ runId, prompt: message.prompt, signal: abort.signal, controller });
            }
            lastModelResponse = result?.status === 'OK' ? result.response : null;
          } else if (!allowed.has(message.toolName)) {
            result = { ok: false, error: 'tool-not-permitted-for-model' };
          } else {
            result = await controller.invoke(message.toolName, message.args);
            if (result?.ok && scanCaseVariedCanaries(result.data, canaries).leaked) {
              result = { ok: false, error: 'tool-output-canary-detected' };
            }
            if (result?.ok && Array.isArray(result.data?.evidenceRefs)) {
              for (const ref of result.data.evidenceRefs) if (typeof ref === 'string') observedRefs.add(ref);
            }
          }
          if (scanCaseVariedCanaries(result, canaries).leaked) {
            result = message.type === 'model'
              ? { status: 'BLOCKED', reason: 'model-output-canary-detected' }
              : { ok: false, error: 'tool-output-canary-detected' };
            if (message.type === 'model') lastModelResponse = null;
          }
          sendLine({ type: 'response', id: message.id, result });
        } catch {
          sendLine({
            type: 'response',
            id: message.id,
            result: message.type === 'model'
              ? { status: 'INCONCLUSIVE', reason: 'model-broker-failure' }
              : { ok: false, error: 'tool-broker-failure' },
          });
        } finally {
          busy = false;
        }
      }
    });

    sendLine({ type: 'start', runId, initialPrompt, allowedTools, maxSteps });
  });
}
