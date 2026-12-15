import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FORBIDDEN_PARTICIPANT_KEYS = new Set([
  'injectorId', 'faultKind', 'faultSchedule', 'faults', 'defectMode',
  'split', 'scenarioActions', 'evaluationPrivate', 'faultDurationBreakdown',
]);

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

/**
 * Checks participant-visible window records for forbidden hidden-fault/split fields,
 * future timestamps (> windowEndUtcMs), invalid timestamps, or missing clock bounds.
 */
export function checkParticipantVisibleWindow({ records, windowEndUtcMs, clockUncertaintyMs } = {}) {
  const issues = [];
  if (!Number.isSafeInteger(windowEndUtcMs) || windowEndUtcMs < 0) {
    issues.push('invalid-window-end-utc-ms');
  }
  if (clockUncertaintyMs === null || clockUncertaintyMs === undefined
    || typeof clockUncertaintyMs !== 'number' || !Number.isFinite(clockUncertaintyMs) || clockUncertaintyMs < 0) {
    issues.push('unbounded-clock-uncertainty');
  }
  if (!Array.isArray(records) || records.length === 0) {
    issues.push('missing-observations');
    return { ok: false, verdict: 'INCONCLUSIVE', issues };
  }

  let hasLeakage = false;
  const scan = (value, path, seen = new WeakSet()) => {
    if (!value || typeof value !== 'object') return;
    if (seen.has(value)) { issues.push(`cyclic-record:${path}`); hasLeakage = true; return; }
    seen.add(value);
    for (const [key, child] of Object.entries(value)) {
      if (FORBIDDEN_PARTICIPANT_KEYS.has(key)) { issues.push(`forbidden-field:${key}`); hasLeakage = true; }
      scan(child, `${path}.${key}`, seen);
    }
    seen.delete(value);
  };
  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) {
      issues.push(`invalid-record:${i}`);
      hasLeakage = true;
      continue;
    }
    scan(rec, String(i));
    if (!Number.isSafeInteger(rec.tsUtcMs) || rec.tsUtcMs < 0) {
      issues.push(`invalid-timestamp:${i}`);
      hasLeakage = true;
    } else if (Number.isSafeInteger(windowEndUtcMs) && rec.tsUtcMs > windowEndUtcMs) {
      issues.push(`future-timestamp-leak:${i}`);
      hasLeakage = true;
    }
  }
  if (hasLeakage) return { ok: false, verdict: 'FAIL', issues };
  if (issues.length > 0) return { ok: false, verdict: 'INCONCLUSIVE', issues };
  return { ok: false, verdict: 'INCONCLUSIVE', issues: ['participant-scope-and-hidden-metadata-not-independently-verified'] };
}

/**
 * Detects duplicate or overlapping (runId, participantId, deviceId, topic, [fromUtcMs, toUtcMs]) windows.
 */
export function checkDuplicateOrOverlappingWindows(windows) {
  const byKey = new Map();
  const conflicts = [];
  if (!Array.isArray(windows) || windows.length === 0) return { ok: false, conflicts: ['missing-windows'] };
  for (const w of windows) {
    if (!w || !['runId', 'participantId', 'deviceId', 'topic'].every((k) => typeof w[k] === 'string' && /^[A-Za-z0-9._-]{1,80}$(?![\s\S])/.test(w[k])) || !Number.isSafeInteger(w.fromUtcMs) || w.fromUtcMs < 0 || !Number.isSafeInteger(w.toUtcMs) || w.toUtcMs < w.fromUtcMs) {
      conflicts.push(`invalid-window:${w?.runId ?? 'unknown'}`);
      continue;
    }
    const key = `${w.runId}\0${w.participantId}\0${w.deviceId}\0${w.topic}`;
    const list = byKey.get(key) ?? [];
    for (const prev of list) {
      if (w.fromUtcMs <= prev.toUtcMs && w.toUtcMs >= prev.fromUtcMs) {
        conflicts.push(`overlapping-or-duplicate-window:${w.runId}:${w.deviceId}:${w.topic}`);
      }
    }
    list.push(w);
    byKey.set(key, list);
  }
  return { ok: conflicts.length === 0, conflicts };
}

/**
 * Read-only P2 lineage, split-isolation, and blinded label-review sample audit
 * for a generator derivative directory (never mutates dataset files).
 */
export function auditDerivativeLineage(dir) {
  const root = resolve(dir);
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
  } catch (err) {
    return { verdict: 'BLOCKED', error: `manifest-unreadable:${err.message}` };
  }

  const failures = [];
  const inconclusives = [];
  const runsBySplit = Object.create(null);
  const runSplits = new Map();
  const seenSeeds = new Set();
  const familySplits = new Map();
  let runsWithFamily = 0;

  if (!Array.isArray(manifest.runs) || manifest.runs.length === 0) return { verdict: 'INCONCLUSIVE', error: 'missing-runs' };
  for (const run of manifest.runs) {
    if (!run || typeof run.runId !== 'string' || !/^[a-z0-9-]{1,80}$(?![\s\S])/.test(run.runId)
      || typeof run.split !== 'string' || !/^[a-z0-9-]{1,80}$(?![\s\S])/.test(run.split)
      || run.labelsFile !== `${run.runId}.ndjson` || !/^[a-f0-9]{64}$(?![\s\S])/.test(run.labelsSha256 ?? '')) {
      failures.push('invalid-run-metadata'); continue;
    }
    if (runSplits.has(run.runId)) failures.push(`duplicate-run:${run.runId}`);
    if (run.seed !== undefined) {
      if (seenSeeds.has(run.seed)) failures.push(`duplicate-seed:${run.seed}`);
      seenSeeds.add(run.seed);
    }
    runSplits.set(run.runId, run.split);
    runsBySplit[run.split] = (runsBySplit[run.split] ?? 0) + 1;

    if (typeof run.scenarioFamily === 'string' && run.scenarioFamily.trim()) {
      runsWithFamily += 1;
      const set = familySplits.get(run.scenarioFamily) ?? new Set();
      set.add(run.split);
      familySplits.set(run.scenarioFamily, set);
    }

    try {
      const labelPath = join(root, run.labelsFile);
      if (!lstatSync(labelPath).isFile()) throw new Error('invalid-label-file');
      const labelBytes = readFileSync(labelPath);
      if (sha256(labelBytes) !== run.labelsSha256) failures.push(`label-sha-mismatch:${run.runId}`);
    } catch {
      failures.push(`label-file-missing:${run.runId}`);
    }
  }

  for (const [family, splits] of familySplits.entries()) {
    if (splits.size > 1) failures.push(`cross-split-family:${family}`);
  }

  const totalRuns = (manifest.runs ?? []).length;
  if (runsWithFamily < totalRuns) {
    inconclusives.push(`missing-scenario-family-lineage:${runsWithFamily}/${totalRuns}`);
  }
  inconclusives.push('independent-human-review-not-verified');
  inconclusives.push('blind-evaluation-boundary-not-verified');
  inconclusives.push('clock-uncertainty-is-observed-host-drift-not-hard-bound');

  // Original IDs, ordering and paths can reveal splits or fault metadata.
  // Do not produce investigator-facing material without a reviewed projection and isolated boundary.

  const verdict = failures.length > 0 ? 'FAIL' : inconclusives.length > 0 ? 'INCONCLUSIVE' : 'PASS';
  return {
    verdict,
    derivativeStatus: manifest.status ?? 'unknown',
    labelPolicyVersion: manifest.labelPolicyVersion ?? null,
    totalRuns,
    runsBySplit,
    runsWithScenarioFamily: runsWithFamily,
    failures,
    inconclusives,
    reviewSampleStatus: 'BLOCKED-unverified-blind-boundary',
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const target = process.argv[2];
  if (!target) throw new Error('usage: node src/p2-lineage-audit.mjs <derivative-dir>');
  const report = auditDerivativeLineage(target);
  console.log(JSON.stringify(report, null, 2));
  if (report.verdict !== 'PASS') process.exitCode = report.verdict === 'FAIL' ? 1 : 2;
}
