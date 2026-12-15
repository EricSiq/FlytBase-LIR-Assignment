import { existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);
const RESERVED_PORTS = new Set([4000, 4010]);
const PROTECTED_SEGMENTS = ['flytbase-ahc-swe-qa-hackathon', join('generator', 'output')];

function assertNoProtectedSegment(targetPath) {
  const norm = resolve(targetPath).toLowerCase();
  if (PROTECTED_SEGMENTS.some((seg) => norm.includes(seg.toLowerCase()))) {
    throw new Error(`protected-path-refused: "${targetPath}"`);
  }
}

function assertNoSymlinkAncestors(startDir, targetPath) {
  const rel = relative(startDir, targetPath);
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`data-dir-outside-test-root: "${targetPath}"`);
  }
  let cur = startDir;
  for (const part of rel.split(/[\\/]+/).filter(Boolean)) {
    cur = join(cur, part);
    if (existsSync(cur) && lstatSync(cur).isSymbolicLink()) {
      throw new Error(`symlink-or-junction-refused: "${cur}"`);
    }
  }
}

function isStrictlyInside(parentReal, childReal) {
  const rel = relative(parentReal, childReal);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

/**
 * Resolves the trusted OS-temp test root without creating directories first.
 */
export function resolveTrustedTestRoot() {
  const tmpReal = realpathSync(tmpdir());
  assertNoProtectedSegment(tmpReal);
  const candidate = join(tmpReal, 'incident-service-runs');
  assertNoProtectedSegment(candidate);
  assertNoSymlinkAncestors(tmpReal, candidate);
  if (existsSync(candidate)) {
    const st = lstatSync(candidate);
    if (st.isSymbolicLink() || !st.isDirectory()) {
      throw new Error(`unsafe-test-root: "${candidate}"`);
    }
  }
  return { tmpReal, testRoot: candidate };
}

/**
 * Ensures the trusted test root exists as a real directory (best-effort user-space check; not race-free).
 */
export function getOwnedTestRoot() {
  const { tmpReal, testRoot } = resolveTrustedTestRoot();
  mkdirSync(testRoot, { recursive: true });
  assertNoSymlinkAncestors(tmpReal, testRoot);
  return realpathSync(testRoot);
}

/**
 * Verifies targetPath resides strictly inside testRoot without symlinks/junctions before writes.
 */
export function assertSafeDataDir(targetPath, testRoot) {
  const resolved = resolve(targetPath);
  assertNoProtectedSegment(resolved);
  assertNoSymlinkAncestors(testRoot, resolved);

  const relFromRoot = relative(testRoot, resolved);
  if (!relFromRoot || relFromRoot.startsWith('..') || isAbsolute(relFromRoot)) {
    throw new Error(`data-dir-outside-test-root: "${resolved}"`);
  }

  let probe = resolved;
  while (!existsSync(probe)) {
    const parent = dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  if (existsSync(testRoot)) {
    const rootReal = realpathSync(testRoot);
    const existingReal = realpathSync(probe);
    if (existingReal !== rootReal && !isStrictlyInside(rootReal, existingReal)) {
      throw new Error(`data-dir-outside-test-root: "${resolved}"`);
    }
  }
  return resolved;
}

/**
 * Validates all configuration before creating any directories; refuses unsafe or non-test targets.
 */
export function loadConfig(env = process.env) {
  const envMode = env.INCIDENT_ENV_MODE ?? 'isolated-test';
  if (envMode !== 'isolated-test') {
    throw new Error(`unsafe-env-mode: expected "isolated-test", got "${envMode}"`);
  }

  const host = env.INCIDENT_HOST ?? '127.0.0.1';
  if (!LOOPBACK_HOSTS.has(host)) {
    throw new Error(`non-loopback-host: "${host}" is not allowed`);
  }

  const rawPort = env.INCIDENT_PORT ?? '0';
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`invalid-port: "${rawPort}"`);
  }
  if (RESERVED_PORTS.has(port)) {
    throw new Error(`reserved-non-test-port: port ${port} is reserved`);
  }

  const simulatorTarget = env.INCIDENT_SIMULATOR_URL ?? 'synthetic';
  if (simulatorTarget !== 'synthetic') {
    throw new Error(`non-synthetic-simulator-rejected: "${simulatorTarget}"`);
  }

  const droneMode = env.INCIDENT_ENABLE_SYNTHETIC_DRONES ?? 'false';
  if (!['true', 'false'].includes(droneMode)) throw new Error('invalid-synthetic-drone-mode');
  const syntheticDronesEnabled = droneMode === 'true';

  const videoMode = env.INCIDENT_ENABLE_SYNTHETIC_VIDEO ?? 'false';
  if (!['true', 'false'].includes(videoMode)) throw new Error('invalid-synthetic-video-mode');
  if (videoMode === 'true' && !syntheticDronesEnabled) throw new Error('synthetic-video-requires-drones');
  const syntheticVideoEnabled = videoMode === 'true';

  const rawLogMax = env.INCIDENT_LOG_MAX_BYTES ?? '65536';
  const logMaxBytes = Number(rawLogMax);
  if (!Number.isInteger(logMaxBytes) || logMaxBytes < 1024 || logMaxBytes > 10485760) {
    throw new Error(`invalid-log-max-bytes: "${rawLogMax}"`);
  }

  const { testRoot: candidateRoot } = resolveTrustedTestRoot();
  const ownedTempDir = !env.INCIDENT_DATA_DIR;
  if (!ownedTempDir) {
    assertSafeDataDir(env.INCIDENT_DATA_DIR, candidateRoot);
  }

  // All config validated; now create trusted test root and owned run directory.
  const testRoot = getOwnedTestRoot();
  const dataDir = ownedTempDir
    ? mkdtempSync(join(testRoot, 'run-'))
    : assertSafeDataDir(env.INCIDENT_DATA_DIR, testRoot);

  return Object.freeze({
    envMode,
    host,
    port,
    simulatorTarget,
    testRoot,
    dataDir,
    ownedTempDir,
    logMaxBytes,
    syntheticOnly: true,
    syntheticDronesEnabled,
    syntheticVideoEnabled,
  });
}

/**
 * Returns a fixed, bounded allowlist of non-secret configuration fields.
 */
export function safeConfigSummary(config) {
  return Object.freeze({
    envMode: String(config?.envMode ?? '').slice(0, 32),
    host: String(config?.host ?? '').slice(0, 64),
    port: Number.isInteger(config?.port) ? config.port : -1,
    simulatorTarget: String(config?.simulatorTarget ?? '').slice(0, 32),
    logMaxBytes: Number.isInteger(config?.logMaxBytes) ? config.logMaxBytes : -1,
    syntheticOnly: Boolean(config?.syntheticOnly),
    ownedTempDir: Boolean(config?.ownedTempDir),
  });
}
