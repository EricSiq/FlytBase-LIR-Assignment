import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPlan } from './planner.mjs';
import { createDemoRun, DEMO_PRESETS } from './demo-presets.mjs';
import { runAttempt } from './worker.mjs';

const id = process.argv[2];
if (!DEMO_PRESETS.some((item) => item.id === id)) {
  console.error(`Usage: node generator/src/demo-preset.mjs <${DEMO_PRESETS.map((item) => item.id).join('|')}>`);
  process.exitCode = 2;
} else {
  const run = createDemoRun(createPlan(42), id);
  const campaignDir = mkdtempSync(join(tmpdir(), 'flytbase-preset-'));
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../runtime');
  console.log(JSON.stringify({ scenario: id, faults: run.faults, evidenceDirectory: campaignDir, note: 'Separate synthetic generator runtime; not the incident UI. Injection is not proof of correct recovery.' }));
  const result = await runAttempt({ repoRoot, campaignDir, run, attemptId: 'attempt-001', onState: (state) => console.log(`State: ${state}`) });
  console.log(JSON.stringify(result, null, 2));
  if (result.status !== 'FINALIZED') process.exitCode = 1;
}
