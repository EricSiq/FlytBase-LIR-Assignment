import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { redactValue } from './artifact-store.mjs';
import { scanCaseVariedCanaries } from './review-projection.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const WORKER_PATH = join(HERE, 'investigator-worker.mjs');
const DEFECT_TERMS_RE = /\b(defect|bug|fault|stale-as-live|replay-regression|injected)\b/gi;
const PATH_RE = /([A-Za-z]:[\\/][^\s"']+|file:\/\/\/[^\s"']+|\/(?:Users|home|tmp|var|etc|app)[^\s"']*)/g;

function encodeVariants(canary) {
  return [
    canary,
    Buffer.from(canary, 'utf8').toString('base64'),
    Buffer.from(canary, 'utf8').toString('hex'),
    encodeURIComponent(canary),
  ];
}

/**
 * Scans any nested value for direct, base64, hex, or URL-encoded canary leakage.
 */
export function scanForLeakage(value, canaries = []) {
  const serialized = JSON.stringify(value ?? null) ?? '';
  const matches = [];
  for (const c of canaries.filter((x) => typeof x === 'string' && x.length > 0)) {
    for (const variant of encodeVariants(c)) {
      if (serialized.includes(variant)) matches.push(c);
    }
  }
  return { leaked: matches.length > 0, matches: [...new Set(matches)] };
}

/**
 * Strips paths, defect-identifying terms, canaries (raw + encoded), and replaces
 * real run/scenario/evidence IDs with opaque aliases for model-visible payloads.
 */
export function blindForInvestigator(value, { canaries = [], idAliases = {} } = {}) {
  const redacted = redactValue(value);
  const allVariants = canaries.flatMap((c) => (typeof c === 'string' && c.length > 0 ? encodeVariants(c) : []));

  function scrub(v) {
    if (typeof v === 'string') {
      let s = v;
      for (const [realId, alias] of Object.entries(idAliases)) {
        if (realId) s = s.replaceAll(realId, alias);
      }
      for (const variant of allVariants) {
        s = s.replaceAll(variant, '[REDACTED]');
      }
      s = s.replace(PATH_RE, '[PATH]').replace(DEFECT_TERMS_RE, '[REDACTED_TERM]');
      return s;
    }
    if (Array.isArray(v)) return v.map(scrub);
    if (!v || typeof v !== 'object') return v;
    const out = {};
    for (const [k, val] of Object.entries(v)) {
      if (k === 'defectMode' || k === 'stack') continue;
      out[k] = scrub(val);
    }
    return out;
  }

  return scrub(redacted);
}

/**
 * Runs the investigator in a separate Node child process with stripped env.
 * Marks blindEvaluationStatus BLOCKED because same-user OS processes lack filesystem/network ACL isolation.
 */
export function getInvestigatorSpawnConfig(env = process.env) {
  return {
    command: process.execPath,
    args: ['--permission', `--allow-fs-read=${WORKER_PATH}`, WORKER_PATH],
    env: { PATH: env.PATH ?? '' },
  };
}

/**
 * Runs the investigator worker in a separate child process with stripped env.
 * Because this environment lacks an OS-enforced container/UID sandbox, blindEvaluationStatus remains BLOCKED.
 */
export function runIsolatedInvestigatorProcess({ blindedInput, canaries = [], timeoutMs = 3000 } = {}) {
  const leakageBefore = scanForLeakage(blindedInput, canaries);
  if (leakageBefore.leaked) {
    return Promise.resolve({
      blindEvaluationStatus: 'BLOCKED',
      reason: 'canary-detected-before-spawn',
      workerResult: null,
    });
  }

  return new Promise((resolve) => {
    // Node --permission restricts runtime FS/net/child-process access, but same-user execution is not an OS sandbox.
    const cfg = getInvestigatorSpawnConfig(process.env);
    const child = spawn(cfg.command, cfg.args, {
      env: cfg.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      resolve({ blindEvaluationStatus: 'BLOCKED', reason: 'investigator-process-timeout', workerResult: null });
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      if (stdout.length < 32768) stdout += chunk.toString('utf8');
    });
    child.on('error', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ blindEvaluationStatus: 'BLOCKED', reason: 'investigator-spawn-error', workerResult: null });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      let workerResult = null;
      try {
        workerResult = stdout ? JSON.parse(stdout) : null;
      } catch {
        workerResult = null;
      }
      resolve({
        blindEvaluationStatus: 'BLOCKED',
        reason: code === 0 ? 'os-level-process-sandbox-unavailable' : `investigator-exit-${code}`,
        workerResult,
      });
    });

    child.stdin.end(JSON.stringify(blindedInput ?? {}));
  });
}

/**
 * Checks whether the current runtime provides an OS-enforced blind boundary
 * (distinct investigator OS/container identity + network restriction).
 * Never claims isolation from Node --permission alone.
 */
export function verifyDeployedBoundaryIsolation({
  flags = process.allowedNodeEnvironmentFlags,
  distinctOsUid = false,
  containerIsolated = false,
} = {}) {
  const hasNetworkFlag = Boolean(flags?.has?.('--allow-net'));
  if (!hasNetworkFlag) {
    return {
      blindEvaluationStatus: 'BLOCKED',
      reason: 'node-network-permission-unavailable',
      hasNetworkFlag,
      distinctOsUid: Boolean(distinctOsUid),
      containerIsolated: Boolean(containerIsolated),
    };
  }
  if (!distinctOsUid && !containerIsolated) {
    return {
      blindEvaluationStatus: 'BLOCKED',
      reason: 'os-level-process-sandbox-unavailable',
      hasNetworkFlag,
      distinctOsUid: false,
      containerIsolated: false,
    };
  }
  return {
    blindEvaluationStatus: 'BLOCKED',
    reason: 'boundary-claims-not-independently-verified',
    hasNetworkFlag,
    distinctOsUid: Boolean(distinctOsUid),
    containerIsolated: Boolean(containerIsolated),
  };
}

const FORBIDDEN_EVAL_KEYS = new Set(['evaluatorAliasMap', 'faultKind', 'faultSchedule', 'injectorId', 'scenarioActions', 'split']);

function findBoundaryViolations(value, expectedRunId) {
  const issues = [];
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(visit); return; }
    for (const [k, v] of Object.entries(node)) {
      if (FORBIDDEN_EVAL_KEYS.has(k)) issues.push(`forbidden-key:${k}`);
      if (k === 'runId' && expectedRunId && typeof v === 'string' && v !== expectedRunId) issues.push('cross-run-mismatch');
      visit(v);
    }
  };
  visit(value);
  return issues;
}

const CONTAINER_PROBE_SCRIPT = `
const fs = require('node:fs');
const net = require('node:net');
const input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
let rootfsWriteBlocked = false;
try { fs.writeFileSync('/rootfs-probe', 'x'); } catch { rootfsWriteBlocked = true; }
const hostWorkspaceVisible = fs.existsSync('C:/Users') || fs.existsSync('/workspace') || fs.existsSync('/flytbase-ahc-swe-qa-hackathon');
const hasSecretEnv = Boolean(process.env.GEMINI_API_KEY || process.env.GROQ_API || process.env.GROQ_API_KEY);
const sock = net.connect({ host: '1.1.1.1', port: 443, timeout: 1000 });
let finished = false;
const finish = (networkBlocked) => {
  if (finished) return;
  finished = true;
  process.stdout.write(JSON.stringify({
    uid: process.getuid ? process.getuid() : null,
    gid: process.getgid ? process.getgid() : null,
    hasSecretEnv,
    rootfsWriteBlocked,
    hostWorkspaceVisible,
    networkBlocked,
    receivedKeys: Object.keys(input),
  }));
};
sock.once('error', () => finish(true));
sock.once('connect', () => { sock.destroy(); finish(false); });
sock.once('timeout', () => { sock.destroy(); finish(true); });
`;

/**
 * Runs a minimal Docker configuration probe, not the actual investigator or broker.
 * Individual observations do not establish an isolation boundary.
 * Always keeps T5.3/T5.5 blindEvaluationStatus BLOCKED pending independent review.
 */
export function runDockerIsolatedInvestigator(blindedInput, {
  image = 'node:22-alpine',
  canaries = [],
  expectedRunId = null,
  timeoutMs = 15000,
} = {}) {
  let inputJson;
  try {
    if (!blindedInput || typeof blindedInput !== 'object' || Array.isArray(blindedInput)) throw new Error('invalid input');
    inputJson = JSON.stringify(blindedInput);
    if (typeof inputJson !== 'string') throw new Error('invalid input');
    if (Buffer.byteLength(inputJson) > 65536) {
      return Promise.resolve({ blindEvaluationStatus: 'BLOCKED', reason: 'input-too-large', containerProbe: null });
    }
    // Inspect the exact JSON passed to the container, not getters or toJSON results twice.
    blindedInput = JSON.parse(inputJson);
    if (!blindedInput || typeof blindedInput !== 'object' || Array.isArray(blindedInput)) throw new Error('invalid input');
  } catch {
    return Promise.resolve({ blindEvaluationStatus: 'BLOCKED', reason: 'invalid-investigator-input', containerProbe: null });
  }
  let violations, canaryCheck;
  try {
    violations = findBoundaryViolations(blindedInput, expectedRunId);
    canaryCheck = scanCaseVariedCanaries(blindedInput, canaries);
  } catch {
    return Promise.resolve({ blindEvaluationStatus: 'BLOCKED', reason: 'invalid-investigator-input', containerProbe: null });
  }
  if (violations.length > 0) {
    return Promise.resolve({ blindEvaluationStatus: 'BLOCKED', reason: violations[0], containerProbe: null });
  }
  if (canaryCheck.leaked) {
    return Promise.resolve({ blindEvaluationStatus: 'BLOCKED', reason: 'canary-leakage-detected', containerProbe: null });
  }
  return new Promise((resolve) => {
    const containerName = `lir-isolation-probe-${randomBytes(12).toString('hex')}`;
    const args = [
      'run', '--rm', '-i', '--pull=never', '--name', containerName,
      '--user', '10001:10001',
      '--read-only',
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges:true',
      '--network=none',
      '--tmpfs', '/tmp:rw,noexec,nosuid,size=16m',
      '--memory=128m', '--cpus=0.5', '--pids-limit=32',
      '-e', 'NODE_ENV=production',
      image, 'node', '-e', CONTAINER_PROBE_SCRIPT,
    ];
    const child = spawn('docker', args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '', stderr = '', settled = false;
    const stop = (reason) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill('SIGKILL');
      spawnSync('docker', ['rm', '-f', containerName], { stdio: 'ignore', windowsHide: true, timeout: 3000 });
      resolve({ blindEvaluationStatus: 'BLOCKED', reason, containerProbe: null });
    };
    const timer = setTimeout(() => {
      stop('docker-investigator-timeout');
    }, timeoutMs);
    child.stdout.on('data', (d) => { stdout += d; if (stdout.length > 65536) stop('docker-output-overflow'); });
    child.stderr.on('data', (d) => { stderr += d; if (stderr.length > 8192) stop('docker-output-overflow'); });
    child.stdin.on('error', () => {});
    child.on('error', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ blindEvaluationStatus: 'BLOCKED', reason: 'docker-spawn-error', containerProbe: null });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      let containerProbe = null;
      try { containerProbe = stdout ? JSON.parse(stdout) : null; } catch { containerProbe = null; }
      resolve({
        blindEvaluationStatus: 'BLOCKED',
        reason: code === 0 ? 'boundary-claims-not-independently-verified' : `docker-exit-${code}`,
        containerProbe,
      });
    });
    child.stdin.end(inputJson);
  });
}
