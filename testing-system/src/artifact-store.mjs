import { createHash } from 'node:crypto';
import { appendFileSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { assertValidFinding, assertValidFindingV2 } from './validate.mjs';

const SAFE_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;
const SAFE_ARTIFACT_NAME_RE = /^[A-Za-z0-9._-]{1,64}\.json$/;
const SECRET_KEY_RE = /^(authorization|x-goog-api-key|cookie|secret|password|apikey|groq_api|targetnonce|.*token.*|.*api_key.*)$/i;
const TOKEN_COUNT_KEY_RE = /^(promptTokens|completionTokens|totalTokens|maxOutputTokens|maxTokens)$/i;
const SECRET_STRING_PATTERNS = [
  /\b(?:gsk|sk|ghp|xox[baprs])_[A-Za-z0-9._-]{10,}/g,
  /\bAIza[0-9A-Za-z_-]{20,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
];

/**
 * Recursively redacts secret keys, Bearer strings, and common API-key/JWT patterns before persisting.
 */
export function redactValue(value, seen = new WeakSet()) {
  if (typeof value === 'string') {
    let out = value.replace(/Bearer\s+[A-Za-z0-9._~+/-]{8,}/gi, 'Bearer [REDACTED]');
    for (const pat of SECRET_STRING_PATTERNS) {
      out = out.replace(pat, '[REDACTED]');
    }
    return out;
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
    Object.defineProperty(out, k, { value: SECRET_KEY_RE.test(k) && !TOKEN_COUNT_KEY_RE.test(k) ? '[REDACTED]' : redactValue(v, seen), enumerable: true, writable: true, configurable: true });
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
  incidentId = null,
  policyVersion = 'provisional-v1',
  codeVersion = 'slice-v1',
  configSummary = {},
  maxArtifacts = 32,
  maxArtifactBytes = 65536,
} = {}) {
  if (typeof rootDir !== 'string' || rootDir.trim() === '') throw new Error('missing-root-dir');
  if (!SAFE_ID_RE.test(String(runId ?? ''))) throw new Error('invalid-run-id');
  if (incidentId !== null && (typeof incidentId !== 'string' || !SAFE_ID_RE.test(incidentId) || incidentId.includes('..'))) throw new Error('invalid-incident-id');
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
      const valid = f?.schemaVersion === 2 ? assertValidFindingV2(f) : assertValidFinding(f);
      if (valid.runId !== runId) throw new Error('finding-run-scope-mismatch');
      const refsToCheck = [
        ...valid.evidenceRefs,
        ...(Array.isArray(valid.conflictingEvidenceRefs) ? valid.conflictingEvidenceRefs : []),
        ...(Array.isArray(valid.toolHistory) ? valid.toolHistory.flatMap((item) => item.evidenceRefs) : []),
        ...(valid.schemaVersion === 2 ? (valid.modelTrace?.traceRefs ?? []) : []),
        ...(valid.schemaVersion === 2 && valid.humanReview?.reviewEvidenceRef ? [valid.humanReview.reviewEvidenceRef] : []),
      ];
      for (const ref of refsToCheck) {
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
      ...(incidentId === null ? {} : { incidentId }),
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

/**
 * Verifies a finalized run's manifest.json and artifact SHA-256 digests.
 * Local hashes detect accidental/unprotected modification; without an independently
 * protected expectedManifestSha256 they do not prove tamper-proof custody.
 */
export function verifyRunManifestIntegrity({ runDir, expectedManifestSha256 = null } = {}) {
  if (typeof runDir !== 'string' || !runDir.trim()) throw new Error('missing-run-dir');
  if (expectedManifestSha256 !== null && (typeof expectedManifestSha256 !== 'string' || !/^[a-f0-9]{64}$(?![\s\S])/.test(expectedManifestSha256))) throw new Error('invalid-expected-manifest-digest');
  assertNotSymlink(runDir, 'runDir');
  const realRunDir = realpathSync(runDir);
  const manifestPath = join(realRunDir, 'manifest.json');
  assertNotSymlink(manifestPath, 'manifest.json');
  const manifestRaw = readFileSync(manifestPath, 'utf8');
  const manifestSha256 = createHash('sha256').update(manifestRaw, 'utf8').digest('hex');
  const manifestDigestMismatch = typeof expectedManifestSha256 === 'string' && expectedManifestSha256 !== manifestSha256;
  const manifest = JSON.parse(manifestRaw);

  if (!manifest || typeof manifest !== 'object' || manifest.schemaVersion !== 1
    || typeof manifest.runId !== 'string' || !SAFE_ID_RE.test(manifest.runId)
    || !Array.isArray(manifest.artifacts) || manifest.artifacts.length > 10000) throw new Error('invalid-manifest');
  const names = new Set();
  const refs = new Set();
  for (const entry of manifest.artifacts) {
    if (!entry || typeof entry !== 'object' || typeof entry.name !== 'string'
      || typeof entry.evidenceRef !== 'string' || !SAFE_ID_RE.test(entry.evidenceRef)
      || typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(entry.sha256)
      || !Number.isSafeInteger(entry.bytes) || entry.bytes < 0 || entry.bytes > 104857600
      || names.has(entry.name) || refs.has(entry.evidenceRef)) throw new Error('invalid-manifest-artifact');
    names.add(entry.name); refs.add(entry.evidenceRef);
  }

  const tamperedArtifacts = [];
  const missingArtifacts = [];
  for (const entry of manifest.artifacts ?? []) {
    const artifactPath = safeChildPath(realRunDir, entry.name, SAFE_ARTIFACT_NAME_RE, 'artifactName');
    assertNotSymlink(artifactPath, entry.name);
    let raw;
    try {
      raw = readFileSync(artifactPath, 'utf8');
    } catch {
      missingArtifacts.push(entry.name);
      continue;
    }
    const actualSha = createHash('sha256').update(raw, 'utf8').digest('hex');
    if (actualSha !== entry.sha256 || Buffer.byteLength(raw, 'utf8') !== entry.bytes) tamperedArtifacts.push(entry.name);
  }
  const ok = !manifestDigestMismatch && tamperedArtifacts.length === 0 && missingArtifacts.length === 0;
  return { ok, manifestSha256, manifestDigestMismatch, tamperedArtifacts, missingArtifacts, manifest };
}

/**
 * Retrieves an authorized artifact by evidenceRef after enforcing incident scope and integrity.
 * Appends a redacted access record when auditLogPath is provided.
 */
export function retrieveAuthorizedArtifact({
  runDir,
  callerIncidentId,
  expectedIncidentId,
  evidenceRef,
  expectedManifestSha256 = null,
  auditLogPath = null,
  authorize = null,
} = {}) {
  const logAccess = (outcome) => {
    if (!auditLogPath) return;
    assertNotSymlink(auditLogPath, 'auditLogPath');
    const row = redactValue({
      atIso: new Date().toISOString(),
      callerIncidentId: callerIncidentId ?? null,
      expectedIncidentId: expectedIncidentId ?? null,
      evidenceRef: evidenceRef ?? null,
      outcome,
    });
    appendFileSync(auditLogPath, `${JSON.stringify(row)}\n`, 'utf8');
  };

  if (typeof callerIncidentId !== 'string' || !SAFE_ID_RE.test(callerIncidentId)
    || callerIncidentId !== expectedIncidentId || typeof authorize !== 'function') {
    logAccess('denied-cross-incident');
    return { ok: false, error: 'cross-incident-access-denied' };
  }
  if (typeof evidenceRef !== 'string' || !SAFE_ID_RE.test(evidenceRef)) {
    logAccess('denied-invalid-ref');
    return { ok: false, error: 'invalid-evidence-ref' };
  }
  if (typeof expectedManifestSha256 !== 'string' || !/^[a-f0-9]{64}$(?![\s\S])/.test(expectedManifestSha256)) {
    logAccess('denied-missing-trusted-digest');
    return { ok: false, error: 'trusted-manifest-digest-required' };
  }
  const integrity = verifyRunManifestIntegrity({ runDir, expectedManifestSha256 });
  if (!integrity.ok) {
    logAccess('denied-integrity-failure');
    return { ok: false, error: 'artifact-integrity-failed', details: integrity };
  }
  let authorized = false;
  try {
    authorized = authorize({ incidentId: integrity.manifest.incidentId, runId: integrity.manifest.runId, evidenceRef }) === true;
  } catch {
    authorized = false;
  }
  if (integrity.manifest.incidentId !== expectedIncidentId || !authorized) {
    logAccess('denied-scope');
    return { ok: false, error: 'cross-incident-access-denied' };
  }
  const entry = (integrity.manifest.artifacts ?? []).find((a) => a.evidenceRef === evidenceRef);
  if (!entry) {
    logAccess('denied-unauthorized-ref');
    return { ok: false, error: 'unauthorized-evidence-ref' };
  }
  const realRunDir = realpathSync(runDir);
  const artifactPath = safeChildPath(realRunDir, entry.name, SAFE_ARTIFACT_NAME_RE, 'artifactName');
  assertNotSymlink(artifactPath, entry.name);
  const raw = readFileSync(artifactPath, 'utf8');
  if (Buffer.byteLength(raw, 'utf8') !== entry.bytes || createHash('sha256').update(raw, 'utf8').digest('hex') !== entry.sha256) {
    logAccess('denied-integrity-failure');
    return { ok: false, error: 'artifact-integrity-failed' };
  }
  const data = JSON.parse(raw);
  logAccess('allowed');
  return { ok: true, entry, data };
}
