import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { assertValidFinding } from './validate.mjs';

const SAFE_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;
const SAFE_ARTIFACT_NAME_RE = /^[A-Za-z0-9._-]{1,64}\.json$/;
const SECRET_KEY_RE = /^(authorization|x-goog-api-key|cookie|secret|password|apikey|groq_api|targetnonce|.*token.*|.*api_key.*)$/i;
const TOKEN_COUNT_KEY_RE = /^(promptTokens|completionTokens|totalTokens|maxOutputTokens|maxTokens)$/i;

/**
 * Recursively redacts secret keys and Bearer tokens before persisting artifacts or manifests.
 */
export function redactValue(value, seen = new WeakSet()) {
  if (typeof value === 'string') {
    return value.replace(/Bearer\s+[A-Za-z0-9._~+/-]{8,}/gi, 'Bearer [REDACTED]');
  }
  if (!value || typeof value !== 'object') return value;
  if (seen.has(value)) throw new Error('circular-artifact-data');
  seen.add(value);
  if (Array.isArray(value)) {
    const result = value.map((item) => redactValue(item, seen));
    seen.delete(value);
    return result;
  }

  const out = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = SECRET_KEY_RE.test(k) && !TOKEN_COUNT_KEY_RE.test(k) ? '[REDACTED]' : redactValue(v, seen);
  }
  seen.delete(value);
  return out;
}

function assertNotSymlink(targetPath, label) {
  try {
    if (lstatSync(targetPath).isSymbolicLink()) {
      throw new Error(`symlink-rejected:${label}`);
    }
  } catch (err) {
    if (err?.code === 'ENOENT') return;
    throw err;
  }
}

function safeChildPath(parentDir, childName, pattern, label) {
  if (typeof childName !== 'string' || !pattern.test(childName) || childName.includes('..') || isAbsolute(childName)) {
    throw new Error(`unsafe-path:${label}`);
  }
  const root = resolve(parentDir);
  const resolved = resolve(root, childName);
  if (!resolved.startsWith(root + sep)) {
    throw new Error(`path-traversal-rejected:${label}`);
  }
  return resolved;
}

/**
 * Bounded, redacted, overwrite-protected per-run artifact and manifest writer.
 * Local SHA-256 hashes provide integrity metadata only, not tamper-proof custody.
 */
export function createRunArtifactStore({
  rootDir,
  runId,
  policyVersion = 'provisional-v1',
  codeVersion = 'slice-v1',
  configSummary = {},
  maxArtifacts = 32,
  maxArtifactBytes = 65536,
} = {}) {
  if (typeof rootDir !== 'string' || rootDir.trim() === '') throw new Error('missing-root-dir');
  if (!SAFE_ID_RE.test(String(runId ?? ''))) throw new Error('invalid-run-id');
  assertNotSymlink(rootDir, 'rootDir');

  mkdirSync(rootDir, { recursive: true });
  const realRoot = realpathSync(rootDir);
  const runDir = safeChildPath(realRoot, runId, SAFE_ID_RE, 'runId');
  assertNotSymlink(runDir, 'runDir');
  mkdirSync(runDir, { recursive: true });

  const createdAt = new Date().toISOString();
  const artifacts = [];
  const evidenceMap = new Map();
  let finalized = false;

  function writeArtifact(name, data, evidenceRef = name) {
    if (finalized) throw new Error('run-already-finalized');
    if (artifacts.length >= maxArtifacts) throw new Error('artifact-limit-exceeded');
    if (typeof evidenceRef !== 'string' || !SAFE_ID_RE.test(evidenceRef)) throw new Error('invalid-evidence-ref');
    if (evidenceMap.has(evidenceRef)) throw new Error(`duplicate-evidence-ref:${evidenceRef}`);

    const targetPath = safeChildPath(runDir, name, SAFE_ARTIFACT_NAME_RE, 'artifactName');
    assertNotSymlink(targetPath, name);

    const redacted = redactValue(data);
    const json = JSON.stringify(redacted, null, 2);
    if (typeof json !== 'string') throw new Error('invalid-artifact-data');
    const bytes = Buffer.byteLength(json, 'utf8');
    if (bytes > maxArtifactBytes) throw new Error('artifact-size-exceeded');

    writeFileSync(targetPath, json, { encoding: 'utf8', flag: 'wx' });
    const sha256 = createHash('sha256').update(json, 'utf8').digest('hex');
    const entry = { name, evidenceRef, sha256, bytes };
    artifacts.push(entry);
    evidenceMap.set(evidenceRef, entry);
    return { ...entry, path: targetPath };
  }

  function finalize({ status = 'FINALIZED', invalidReasons = [], findings = [] } = {}) {
    if (finalized) throw new Error('run-already-finalized');
    if (status !== 'FINALIZED' && status !== 'INVALID') throw new Error('invalid-run-status');

    const findingSummaries = findings.map((f) => {
      const valid = assertValidFinding(f);
      for (const ref of valid.evidenceRefs) {
        if (!evidenceMap.has(ref)) {
          throw new Error(`dangling-evidence-ref:${ref}`);
        }
      }
      const findingSha256 = createHash('sha256').update(JSON.stringify(valid), 'utf8').digest('hex');
      return {
        findingId: valid.findingId,
        verdict: valid.verdict,
        requirementId: valid.requirementId,
        evidenceRefs: [...valid.evidenceRefs],
        findingSha256,
      };
    });

    const manifestPath = join(runDir, 'manifest.json');
    assertNotSymlink(manifestPath, 'manifest.json');
    const manifest = {
      schemaVersion: 1,
      runId,
      status,
      invalidReasons: [...invalidReasons],
      codeVersion,
      policyVersion,
      configSummary: redactValue(configSummary),
      createdAt,
      finalizedAt: new Date().toISOString(),
      artifacts: artifacts.map((a) => ({ ...a })),
      findings: findingSummaries,
    };

    const json = JSON.stringify(manifest, null, 2);
    writeFileSync(manifestPath, json, { encoding: 'utf8', flag: 'wx' });
    finalized = true;
    return { manifest, manifestPath };
  }

  return { runDir, writeArtifact, finalize };
}
