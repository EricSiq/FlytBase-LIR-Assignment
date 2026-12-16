import { randomBytes } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { lstatSync, readFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const REPLAY_WORKER_IMAGE = 'lir-replay-worker:local';
const MAX_PAYLOAD_BYTES = 65536;
const MAX_STDERR_BYTES = 4096;
const MAX_CONCURRENT_WORKERS = 4;
let activeWorkers = 0;
const SAFE_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;

function defaultExecDocker(args) {
  return new Promise((resolvePromise) => {
    execFile('docker', args, { encoding: 'utf8', windowsHide: true, timeout: 3000 }, (err, stdout) => {
      if (!err) resolvePromise({ status: 0, stdout: stdout ?? '' });
      else resolvePromise({ status: typeof err.code === 'number' ? err.code : 1, stdout: stdout ?? '' });
    });
  });
}

function isSafeId(value) {
  return typeof value === 'string' && SAFE_ID_RE.test(value) && value !== '.' && !value.includes('..');
}

function isValidPoint(point, requireEvidenceRef = false) {
  if (!point || typeof point !== 'object' || Array.isArray(point)) return false;
  if (!Number.isSafeInteger(point.offsetMs) || point.offsetMs < 0 || point.offsetMs > 86400000) return false;
  if (typeof point.lat !== 'number' || !Number.isFinite(point.lat) || point.lat < -90 || point.lat > 90) return false;
  if (typeof point.lon !== 'number' || !Number.isFinite(point.lon) || point.lon < -180 || point.lon > 180) return false;
  return requireEvidenceRef ? isSafeId(point.evidenceRef) : !Object.hasOwn(point, 'evidenceRef');
}

/**
 * Validates the JSON payload returned by the isolated replay worker before it reaches callers.
 */
export function validateReplayWorkerResponse(rawText) {
  let parsed;
  try {
    parsed = typeof rawText === 'string' ? JSON.parse(rawText) : rawText;
  } catch {
    return { ok: false, error: 'replay-worker-malformed-output' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'replay-worker-malformed-output' };
  }
  if (parsed.ok === false) {
    return { ok: false, error: isSafeId(parsed.error) ? `replay-worker-${parsed.error}` : 'replay-worker-failed' };
  }
  const r = parsed.replay;
  if (
    parsed.ok !== true || !r || typeof r !== 'object' || Array.isArray(r) ||
    r.schemaVersion !== 1 ||
    r.sourceType !== 'synthetic' ||
    !isSafeId(r.fixtureId) ||
    !isSafeId(r.workerVersion) ||
    r.clockDomain !== 'relative-replay' ||
    r.sourceUtcMs !== null ||
    r.clockUncertaintyMs !== null ||
    r.coordinateSystem !== 'WGS84' ||
    r.coordinateUnits !== 'degrees' ||
    r.evidenceRefKind !== 'synthetic-fixture-identifier' ||
    r.missingDataPolicy !== 'absent-not-interpolated' ||
    typeof r.positionMs !== 'number' || !Number.isFinite(r.positionMs) || r.positionMs < 0 ||
    (r.sample !== null && !isValidPoint(r.sample, false)) ||
    !Array.isArray(r.points) || r.points.length > 10000
  ) {
    return { ok: false, error: 'replay-worker-invalid-output' };
  }
  let previousOffset = -1;
  for (const point of r.points) {
    if (!isValidPoint(point, true) || point.offsetMs <= previousOffset || point.offsetMs > r.positionMs) {
      return { ok: false, error: 'replay-worker-invalid-output' };
    }
    previousOffset = point.offsetMs;
  }
  return { ok: true, replay: r };
}

/**
 * Verifies ownership via invocation label and immutable container ID before removing any container.
 */
export async function cleanupOwnedReplayContainer({
  invocationId,
  containerName,
  expectedContainerId = null,
  cidFile = null,
  execDocker = defaultExecDocker,
}) {
  const validInvocation = typeof invocationId === 'string' && /^[a-f0-9]{16}$/.test(invocationId);
  const validExpectedId = typeof expectedContainerId === 'string' && /^[a-f0-9]{64}$/.test(expectedContainerId);
  const validCidFile = validInvocation && typeof cidFile === 'string' && resolve(cidFile) === resolve(tmpdir(), `lir-replay-cid-${invocationId}.txt`);

  let removed = false;
  let status = 'uncertain-daemon-error';
  try {
    if (!validInvocation || (expectedContainerId !== null && !validExpectedId) || typeof containerName !== 'string' || !/^lir-replay-[a-f0-9]{12}$/.test(containerName)) {
      return { removed: false, status: 'invalid-owned-container' };
    }
    const inspectTarget = validExpectedId ? expectedContainerId : containerName;
    const inspectRes = await execDocker(['inspect', '--format', '{{.Id}} {{index .Config.Labels "lir.invocation"}}', inspectTarget]);
    if (inspectRes?.status === 0) {
      const [containerId, owner] = String(inspectRes.stdout ?? '').trim().split(/\s+/);
      if (owner !== invocationId || !/^[a-f0-9]{64}$/.test(containerId) || (validExpectedId && containerId !== expectedContainerId)) {
        return { removed: false, status: 'ownership-mismatch' };
      }
      const rmRes = await execDocker(['rm', '-f', containerId]);
      if (rmRes?.status === 0) {
        removed = true;
        status = 'removed';
      } else {
        const list = await execDocker(['ps', '-a', '--filter', `id=${containerId}`, '--format', '{{.Names}}']);
        if (list?.status === 0 && typeof list.stdout === 'string' && list.stdout.trim() === '') {
          removed = true;
          status = 'already-removed';
        } else {
          removed = false;
          status = list?.status === 0 ? 'still-present' : 'uncertain-daemon-error';
        }
      }
    } else {
      const filterArg = validExpectedId ? `id=${expectedContainerId}` : `name=^/${containerName}$`;
      const list = await execDocker(['ps', '-a', '--filter', filterArg, '--format', '{{.Names}}']);
      if (list?.status === 0 && typeof list.stdout === 'string' && list.stdout.trim() === '') {
        removed = true;
        status = 'already-removed';
      } else {
        removed = false;
        status = list?.status === 0 ? 'ownership-unverified' : 'uncertain-daemon-error';
      }
    }
  } catch {
    removed = false;
    status = 'uncertain-daemon-error';
  } finally {
    if (validCidFile) {
      try {
        const st = lstatSync(cidFile);
        if (st.isFile() || st.isSymbolicLink()) unlinkSync(cidFile);
      } catch {
        // Ignore absent cidfile; Docker may not have created it on spawn failure.
      }
    }
  }
  return { removed, status };
}

/**
 * Launches the fixed synthetic replay worker image in an isolated disposable container.
 */
export function launchReplayWorker(
  request,
  options = {},
) {
  if (activeWorkers >= MAX_CONCURRENT_WORKERS) return Promise.resolve({ ok: false, error: 'replay-worker-capacity' });
  activeWorkers += 1;
  try {
    return runReplayWorker(request, options).finally(() => { activeWorkers -= 1; });
  } catch (error) {
    activeWorkers -= 1;
    throw error;
  }
}

function runReplayWorker(
  request,
  {
    timeoutMs = 5000,
    spawnDocker = (args) => spawn('docker', args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }),
    execDocker = defaultExecDocker,
  } = {},
) {
  let encoded;
  try {
    encoded = Buffer.from(JSON.stringify(request), 'utf8');
  } catch {
    return Promise.resolve({ ok: false, error: 'replay-worker-invalid-request' });
  }
  if (encoded.byteLength > MAX_PAYLOAD_BYTES) {
    return Promise.resolve({ ok: false, error: 'replay-worker-request-too-large' });
  }

  const invocationId = randomBytes(8).toString('hex');
  const containerName = `lir-replay-${invocationId.slice(0, 12)}`;
  const cidFile = join(tmpdir(), `lir-replay-cid-${invocationId}.txt`);
  const args = [
    'run', '--rm', '-i', '--pull=never',
    '--name', containerName,
    '--label', `lir.invocation=${invocationId}`,
    '--cidfile', cidFile,
    '--network', 'none',
    '--read-only',
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges',
    '--pids-limit', '32',
    '--memory', '128m',
    '--cpus', '0.5',
    '--user', '10001:10001',
    REPLAY_WORKER_IMAGE,
  ];

  return new Promise((resolvePromise) => {
    let child;
    try {
      child = spawnDocker(args);
    } catch {
      void cleanupOwnedReplayContainer({ invocationId, containerName, cidFile, execDocker })
        .then((cleanup) => resolvePromise({ ok: false, error: 'replay-worker-spawn-failed', cleanup }));
      return;
    }

    let settled = false;
    let stdoutBytes = 0;
    let stderrBytes = 0;
    const stdoutChunks = [];

    const readExpectedCid = () => {
      try {
        const rawCid = readFileSync(cidFile, 'utf8').trim();
        return /^[a-f0-9]{64}$/.test(rawCid) ? rawCid : null;
      } catch {
        return null;
      }
    };

    const finalize = async (outcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const expectedContainerId = readExpectedCid();
      const cleanup = await cleanupOwnedReplayContainer({ invocationId, containerName, expectedContainerId, cidFile, execDocker });
      if (!cleanup.removed) {
        resolvePromise({ ok: false, error: 'replay-worker-cleanup-unverified', cleanup });
        return;
      }
      resolvePromise({ ...outcome, cleanup });
    };

    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      finalize({ ok: false, error: 'replay-worker-timeout' });
    }, timeoutMs);

    child.stdout?.on('data', (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      stdoutBytes += buf.byteLength;
      if (stdoutBytes > MAX_PAYLOAD_BYTES) {
        try { child.kill('SIGKILL'); } catch {}
        finalize({ ok: false, error: 'replay-worker-output-overflow' });
        return;
      }
      stdoutChunks.push(buf);
    });

    child.stderr?.on('data', (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      stderrBytes += buf.byteLength;
      if (stderrBytes > MAX_STDERR_BYTES) {
        try { child.kill('SIGKILL'); } catch {}
        finalize({ ok: false, error: 'replay-worker-output-overflow' });
      }
    });

    child.on('error', () => {
      finalize({ ok: false, error: 'replay-worker-spawn-failed' });
    });

    child.on('close', (code) => {
      if (settled) return;
      if (code !== 0) {
        finalize({ ok: false, error: `replay-worker-exit-${code ?? 'unknown'}` });
        return;
      }
      const validated = validateReplayWorkerResponse(Buffer.concat(stdoutChunks).toString('utf8'));
      finalize(validated);
    });

    try {
      child.stdin?.end(encoded);
    } catch {
      // Close handler or timeout will finalize.
    }
  });
}
