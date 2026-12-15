import { writeFile } from 'node:fs/promises';
import { createPlan } from './planner.mjs';

const [seedText, output] = process.argv.slice(2);
if (!seedText || !/^(0|[1-9]\d*)$/.test(seedText) || !output || process.argv.length !== 4) {
  console.error('Usage: node generator/src/create-plan.mjs <non-negative-integer-seed> <new-plan.json>');
  process.exitCode = 2;
} else {
  try {
    const plan = createPlan(Number(seedText));
    await writeFile(output, `${JSON.stringify(plan, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    console.log(`Created ${plan.runs.length} planned runs in ${output}. No runs were executed.`);
  } catch (error) {
    console.error(`Could not create plan: ${error.message}`);
    process.exitCode = 1;
  }
}
