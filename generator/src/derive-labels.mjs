import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LABEL_POLICY_VERSION } from './contracts.mjs';
import { verifyAttemptChecksums } from './finalize-campaign.mjs';
import { readNdjson, reconcileStreams } from './reconciler.mjs';

const generatorRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sourceRoot = join(generatorRoot, 'output', 'campaign-42');
const parent = join(generatorRoot, 'output');
const prefix = `campaign-42-labels-v${LABEL_POLICY_VERSION}-${randomUUID()}`;
const stage = join(parent, `${prefix}.partial`);
const dest = join(parent, prefix);
const sha = b => createHash('sha256').update(b).digest('hex');
const fileHash = p => sha(readFileSync(p));
const inputPath = join(sourceRoot, 'dataset-manifest.json');
const inputBuffer = readFileSync(inputPath);
const input = JSON.parse(inputBuffer);
if (input.acceptedCount !== 200 || input.missingCount !== 0 || input.accepted.length !== 200) throw new Error('incomplete-source-campaign');
if (new Set(input.accepted.map(x => x.runId)).size !== 200) throw new Error('duplicate-run-ids');
const codeHashes = Object.fromEntries(['src/reconciler.mjs', 'src/freshness.mjs', 'src/contracts.mjs', 'src/derive-labels.mjs'].map(p => [p, fileHash(join(generatorRoot, p))]));
mkdirSync(stage);
const totals = { delivery: {}, freshness: {}, unknownReasons: {}, negativeWallDifferences: 0 };
const runs = [];
for (const a of input.accepted) {
  if (!/^[a-z0-9-]+$/.test(a.runId) || !/^attempt-\d+$/.test(a.attemptId)) throw new Error('invalid-artifact-identity');
  const dir = join(sourceRoot, 'runs', a.runId, a.attemptId);
  if (fileHash(join(dir, 'checksums.sha256')) !== a.checksumsSha256) throw new Error(`checksum-manifest-mismatch:${a.runId}`);
  verifyAttemptChecksums(dir);
  const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  if (!m.clock?.ok || !Number.isFinite(m.clock.uncertaintyMs) || m.clock.uncertaintyMs < 0) throw new Error(`clock-evidence-missing:${a.runId}`);
  const sourceEvents = readNdjson(join(dir, 'source.ndjson'));
  const backendEvents = readNdjson(join(dir, 'backend.ndjson'));
  const clientEvents = readNdjson(join(dir, 'client.ndjson'));
  const { deliveryLabels, freshnessLabels } = reconcileStreams({ sourceEvents, backendEvents, clientEvents, recordingEndUtcMs: m.recordingEndUtcMs, drainEndUtcMs: m.drainEndUtcMs, clockUncertaintyMs: m.clock.uncertaintyMs });
  for (const row of deliveryLabels) {
    totals.delivery[row.outcome] = (totals.delivery[row.outcome] ?? 0) + 1;
    if (row.outcome === 'unknown') totals.unknownReasons[row.reason] = (totals.unknownReasons[row.reason] ?? 0) + 1;
    if (row.rawLatencyMs < 0) totals.negativeWallDifferences++;
  }
  for (const row of freshnessLabels) { const k = String(row.state); totals.freshness[k] = (totals.freshness[k] ?? 0) + 1; }
  const data = [...deliveryLabels, ...freshnessLabels].map(x => JSON.stringify(x)).join('\n') + '\n';
  const filename = `${a.runId}.ndjson`;
  writeFileSync(join(stage, filename), data, { flag: 'wx', mode: 0o600 });
  runs.push({ runId: a.runId, split: a.split, sourceAttempt: a.attemptId, sourceChecksumsSha256: a.checksumsSha256, labelsFile: filename, labelsSha256: sha(data), deliveryCount: deliveryLabels.length, freshnessCount: freshnessLabels.length });
  if (runs.length % 25 === 0) console.log(`Reconciled ${runs.length}/${input.accepted.length} runs`);
}
const result = { schemaVersion: 1, labelPolicyVersion: LABEL_POLICY_VERSION, createdAtUtc: new Date().toISOString(), status: 'research-only-not-release-approved', sourceCampaign: '../campaign-42', sourceManifestSha256: sha(inputBuffer), codeHashes, totals, runs, limitations: ['Clock uncertainty is an observed same-host estimate, not a proven bound.', 'Stress and unavailable coverage are insufficient; see docs/CAMPAIGN_42_AUDIT.md.', 'Inputs are original evidence, not model-ready feature matrices.'] };
writeFileSync(join(stage, 'manifest.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
renameSync(stage, dest);
console.log(JSON.stringify({ output: dest, totals }, null, 2));
