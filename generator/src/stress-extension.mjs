import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCampaign } from './scheduler.mjs';
import { finalizeCampaign } from './finalize-campaign.mjs';

export function createStressExtension(originalPlan, masterSeed = 20261215, count = 14) {
  if (!Number.isSafeInteger(masterSeed) || masterSeed < 0 || !Array.isArray(originalPlan?.runs)) throw new Error('invalid-extension-input');
  const seeds = new Set(originalPlan.runs.map(r => r.seed));
  const runs = [];
  if (!Number.isInteger(count) || count < 1 || count > 16) throw new Error('invalid-extension-count');
  for (let i = 0; i < count; i++) {
    const id = `test-stress-ext-${String(i + 1).padStart(3, '0')}`;
    const seed = createHash('sha256').update(`stress-extension-v1:${masterSeed}:${id}`).digest().readUInt32BE(0);
    if (seeds.has(seed)) throw new Error(`seed-collision:${id}`);
    seeds.add(seed);
    const droneCount = 2 + i % 4;
    const faults = i % 2 === 0
      ? [{ kind: 'socket-delay', startSeconds: 30, durationSeconds: 15, value: 3500 + 100 * i }]
      : [{ kind: 'socket-drop', startSeconds: 30, durationSeconds: 15, value: 55 + i % 15 }, { kind: 'socket-delay', startSeconds: 35, durationSeconds: 10, value: 1200 }];
    runs.push({ id, split: 'test-stress-extension', scenarioFamily: `extension-v1-${id}`, seed, droneCount, durationSeconds: 120, faults,
      drones: Array.from({ length: droneCount }, (_, d) => ({ initialBattery: 80 + (i + d) % 20, heading: (seed + d * 71) % 360, cruiseSpeed: 6 + (i % 4), scheduledCommands: [{ atSimTime: 5 + d, type: 'takeoff' }, { atSimTime: 65 + d, type: 'land' }] })),
      ...(i < 4 ? { scenarioActions: [{ kind: 'remove-drone', deviceId: 'drone-2', atSeconds: 100 }] } : {}),
      tags: ['held-out', 'stronger-fault', ...(i < 4 ? ['unavailable-device'] : [])] });
  }
  return { schemaVersion: 1, kind: 'stress-extension', seedDerivation: 'sha256-stress-extension-v1', masterSeed, runs };
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const original = JSON.parse(readFileSync(join(root, 'output', 'campaign-42', 'plan.json'), 'utf8'));
  const plan = createStressExtension(original);
  const dir = join(root, 'output', 'campaign-42-stress-ext');
  if (existsSync(dir)) throw new Error('extension-output-exists; inspect prior output before resuming');
  const res = await runCampaign({ repoRoot: join(root, 'runtime'), campaignDir: dir, plan, workers: 8, maxRetries: 1 });
  const manifest = finalizeCampaign(dir, { requireFull200: false });
  console.log(JSON.stringify({ ...res, accepted: manifest.acceptedCount, missing: manifest.missingCount, output: dir }, null, 2));
  if (manifest.missingCount) process.exitCode = 1;
}
