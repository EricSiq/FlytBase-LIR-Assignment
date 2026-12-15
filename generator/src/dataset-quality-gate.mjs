import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyAttemptChecksums } from './finalize-campaign.mjs';
import { isStress } from './derive-v4.mjs';
import { readNdjson } from './reconciler.mjs';

export function combinedVerdict(checks) {
  if (checks.some(x => x.verdict === 'FAIL')) return 'FAIL';
  if (checks.some(x => x.verdict === 'BLOCKED')) return 'BLOCKED';
  if (checks.some(x => x.verdict === 'INCONCLUSIVE')) return 'INCONCLUSIVE';
  return 'PASS';
}

export function inspectDerivative(dir) {
  const root = resolve(dir), checks = [], problems = [], unavailable = new Set(), seen = new Set();
  const sha = b => createHash('sha256').update(b).digest('hex');
  let manifest;
  try { manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')); }
  catch (e) { return { verdict: 'BLOCKED', checks: [{ id: 'manifest', verdict: 'BLOCKED', detail: e.message }] }; }
  if (manifest.labelPolicyVersion !== 4 || manifest.runs?.length !== 216) problems.push('manifest-version-or-count');
  try { if (sha(readFileSync(join(root, 'evaluation-private.json'))) !== manifest.evaluationMetadataSha256) problems.push('evaluation-metadata-hash'); }
  catch { problems.push('missing-evaluation-metadata'); }
  for (const source of manifest.sources ?? []) {
    if (!/^[a-z0-9-]+$/.test(source.name)) { problems.push('unsafe-source-name'); continue; }
    try {
      if (sha(readFileSync(join(root, '..', source.name, 'dataset-manifest.json'))) !== source.manifestSha256) problems.push(`source-manifest-hash:${source.name}`);
      if (sha(readFileSync(join(root, '..', source.name, 'plan.json'))) !== source.planSha256) problems.push(`source-plan-hash:${source.name}`);
    }
    catch { problems.push(`missing-source-manifest:${source.name}`); }
  }
  for (const run of manifest.runs ?? []) {
    if (!/^[a-z0-9-]+$/.test(run.runId) || run.labelsFile !== `${run.runId}.ndjson` || seen.has(run.runId)) { problems.push(`unsafe-or-duplicate-run:${run.runId}`); continue; }
    seen.add(run.runId);
    try {
      if (!/^[a-z0-9-]+$/.test(run.source) || !/^attempt-\d+$/.test(run.sourceAttempt)) throw new Error('unsafe-source-identity');
      const sourceDir = join(root, '..', run.source, 'runs', run.runId, run.sourceAttempt);
      if (sha(readFileSync(join(sourceDir, 'checksums.sha256'))) !== run.sourceChecksumsSha256) problems.push(`source-checksum-manifest:${run.runId}`);
      verifyAttemptChecksums(sourceDir);
      if (run.split === 'test-stress-stronger') {
        const actual = readNdjson(join(sourceDir, 'backend.ndjson')).filter(e => e.kind === 'fault_event' && e.event === 'applied').map(e => ({ kind: e.faultKind, startSeconds: e.tsUtcMs / 1000, ...(Number.isFinite(e.until) ? { durationSeconds: Math.max(0, (e.until - e.tsUtcMs) / 1000) } : {}), value: e.value }));
        if (!isStress(actual)) problems.push(`stress-not-observed:${run.runId}`);
      }
      const bytes = readFileSync(join(root, run.labelsFile));
      if (sha(bytes) !== run.labelsSha256) problems.push(`label-hash:${run.runId}`);
      let prior = new Map();
      for (const line of bytes.toString('utf8').split('\n').filter(Boolean)) {
        const x = JSON.parse(line);
        if (x.labelPolicyVersion !== 4) problems.push(`label-version:${run.runId}`);
        if (x.kind === 'freshness_label') {
          const key = `${x.clientId}\0${x.topic}`;
          if (prior.has(key) && x.tsUtcMs < prior.get(key)) problems.push(`transition-order:${run.runId}`);
          prior.set(key, x.tsUtcMs);
          if (x.state === 'unavailable') unavailable.add(run.runId);
        }
      }
    } catch { problems.push(`label-read:${run.runId}`); }
  }
  checks.push({ id: 'artifact-integrity-and-run-uniqueness', verdict: problems.length ? 'FAIL' : 'PASS', detail: problems });
  checks.push({ id: 'stress-count', verdict: manifest.totals?.['test-stress-stronger']?.runs === 20 ? 'PASS' : 'FAIL', detail: manifest.totals?.['test-stress-stronger']?.runs ?? 0 });
  checks.push({ id: 'unavailable-evidence', verdict: unavailable.size >= 4 ? 'PASS' : 'FAIL', detail: [...unavailable] });
  checks.push({ id: 'original-scenario-family-isolation', verdict: 'INCONCLUSIVE', detail: 'Original campaign has no complete independently verified scenario-family lineage.' });
  checks.push({ id: 'clock-error-bound', verdict: 'INCONCLUSIVE', detail: 'Recorded same-host drift is an estimate, not a demonstrated hard timestamp-error bound.' });
  checks.push({ id: 'independent-review-and-product-evidence', verdict: 'INCONCLUSIVE', detail: 'Human review and isolated browser/product evidence are not recorded in this artifact.' });
  checks.push({ id: 'blind-evaluation-isolation', verdict: 'INCONCLUSIVE', detail: 'Evaluation metadata is in a separate file; access isolation from the verdict component has not been implemented or tested.' });
  return { verdict: combinedVerdict(checks), checks };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) throw new Error('usage: node src/dataset-quality-gate.mjs <derivative-directory>');
  const result = inspectDerivative(process.argv[2]);
  console.log(JSON.stringify(result, null, 2));
  if (process.argv.includes('--write-report')) writeFileSync(join(resolve(process.argv[2]), 'quality-report.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  if (result.verdict !== 'PASS') process.exitCode = result.verdict === 'FAIL' ? 1 : 2;
}
