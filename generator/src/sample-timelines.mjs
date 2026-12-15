import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readNdjson } from './reconciler.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, 'output', 'campaign-42');
const derivative = resolve(process.argv[2] ?? '');
if (!process.argv[2] || dirname(derivative) !== join(root, 'output')) throw new Error('provide a derivative directory directly under generator/output');
const plan = JSON.parse(readFileSync(join(source, 'plan.json'), 'utf8'));
const manifest = JSON.parse(readFileSync(join(source, 'dataset-manifest.json'), 'utf8'));
const derived = JSON.parse(readFileSync(join(derivative, 'manifest.json'), 'utf8'));
const sha = b => createHash('sha256').update(b).digest('hex');
const samples = [];
for (const kind of ['socket-delay', 'socket-drop', 'socket-kick', 'socket-refuse', 'sim-offline']) {
  const run = plan.runs.find(r => r.split === 'train' && r.faults.some(f => f.kind === kind));
  const accepted = manifest.accepted.find(a => a.runId === run?.id);
  const output = derived.runs.find(a => a.runId === run?.id);
  if (!run || !accepted || !output) throw new Error(`missing-sample:${kind}`);
  const dir = join(source, 'runs', run.id, accepted.attemptId);
  const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  const start = m.recordingStartUtcMs + run.faults.find(f => f.kind === kind).startSeconds * 1000;
  const select = (rows, predicate) => rows.filter(r => r.tsUtcMs >= start - 1000 && r.tsUtcMs <= start + 3000 && predicate(r)).slice(0, 12);
  const labels = readNdjson(join(derivative, output.labelsFile));
  samples.push({ evaluationOnlyFaultKind: kind, runId: run.id, attemptId: accepted.attemptId, startUtcMs: start,
    source: select(readNdjson(join(dir, 'source.ndjson')), r => r.kind === 'source_emit' && r.identity?.topic.endsWith('/global_position')),
    backend: select(readNdjson(join(dir, 'backend.ndjson')), r => r.kind === 'fault_event' || r.kind === 'backend_decision' && r.identity?.topic.endsWith('/global_position')),
    client: select(readNdjson(join(dir, 'client.ndjson')), r => ['client_connect', 'client_disconnect'].includes(r.kind) || r.kind === 'client_receive' && r.topic?.endsWith('/global_position')),
    freshness: select(labels, r => r.kind === 'freshness_label' && r.topic?.endsWith('/global_position')) });
}
const output = join(root, 'output', `evaluation-timeline-samples-${randomUUID()}.json`);
const data = { visibility: 'evaluation-only-not-for-blind-verdict-agent', sourceManifestSha256: sha(readFileSync(join(source, 'dataset-manifest.json'))), derivativeManifestSha256: sha(readFileSync(join(derivative, 'manifest.json'))), samples };
writeFileSync(output, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
console.log(output);
