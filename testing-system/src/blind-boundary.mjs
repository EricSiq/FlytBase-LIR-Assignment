import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { redactValue } from './artifact-store.mjs';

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
