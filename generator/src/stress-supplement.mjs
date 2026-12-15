import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStressExtension } from './stress-extension.mjs';
import { runCampaign } from './scheduler.mjs';
import { finalizeCampaign } from './finalize-campaign.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const original = JSON.parse(readFileSync(join(root, 'output', 'campaign-42', 'plan.json'), 'utf8'));
const extension = JSON.parse(readFileSync(join(root, 'output', 'campaign-42-stress-ext', 'plan.json'), 'utf8'));
const index = Number(process.argv[2] ?? 15);
if (![15, 16].includes(index)) throw new Error('supplement-index-must-be-15-or-16');
const plan = createStressExtension(original, 20261215, index);
const run = plan.runs[index - 1];
if (extension.runs.some(r => r.id === run.id || r.seed === run.seed)) throw new Error('supplement-collision');
if (index === 16) {
  const earlier = JSON.parse(readFileSync(join(root, 'output', 'campaign-42-stress-supplement', 'plan.json'), 'utf8'));
  if (earlier.runs.some(r => r.id === run.id || r.seed === run.seed)) throw new Error('supplement-collision');
}
const selected = { ...plan, runs: [run] };
const dir = join(root, 'output', index === 15 ? 'campaign-42-stress-supplement' : 'campaign-42-stress-supplement-2');
if (existsSync(dir)) throw new Error('supplement-output-exists');
const result = await runCampaign({ repoRoot: join(root, 'runtime'), campaignDir: dir, plan: selected, workers: 1, maxRetries: 1 });
const manifest = finalizeCampaign(dir, { requireFull200: false });
console.log(JSON.stringify({ ...result, accepted: manifest.acceptedCount, missing: manifest.missingCount, output: dir }, null, 2));
if (manifest.missingCount) process.exitCode = 1;
