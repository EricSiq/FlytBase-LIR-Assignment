import { join } from 'node:path';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { CampaignLedger } from './ledger.mjs';
import { runAttempt } from './worker.mjs';

export async function runCampaign({
  repoRoot,
  campaignDir,
  plan,
  workers = 1,
  maxRetries = 2,
  runFilter,
}) {
  mkdirSync(campaignDir, { recursive: true });
  const lockPath = join(campaignDir, 'campaign.lock');
  const lockFd = openSync(lockPath, 'wx', 0o600);
  try {
  writeFileSync(lockFd, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
  const planPath = join(campaignDir, 'plan.json');
  if (!existsSync(planPath)) {
    writeFileSync(planPath, `${JSON.stringify(plan, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  } else if (JSON.stringify(JSON.parse(readFileSync(planPath, 'utf8'))) !== JSON.stringify(plan)) throw new Error('campaign plan does not match existing plan');

  const ledger = new CampaignLedger(join(campaignDir, 'ledger.ndjson'));
  const finalized = ledger.finalizedRunIds();
  const queue = plan.runs
    .filter((r) => (!runFilter || runFilter(r)) && !finalized.has(r.id))
    .map((r) => ({ run: r, retries: 0 }));

  const activeClaims = new Set();
  const startedAt = Date.now();

  const workerLoop = async (workerIdx) => {
    const workerId = `worker-${workerIdx + 1}`;
    while (queue.length > 0) {
      const item = queue.shift();
      if (!item) break;
      if (activeClaims.has(item.run.id)) continue;
      activeClaims.add(item.run.id);

      const attemptNum = ledger.attemptsFor(item.run.id).length + 1;
      const attemptId = `attempt-${String(attemptNum).padStart(3, '0')}`;
      ledger.record({ runId: item.run.id, attemptId, workerId, state: 'STARTING' });

      const res = await runAttempt({
        repoRoot,
        campaignDir,
        run: item.run,
        attemptId,
        workerId,
        dynamicPorts: true,
        onState: (state) => ledger.record({ runId: item.run.id, attemptId, workerId, state }),
      });

      activeClaims.delete(item.run.id);
      if (res.status !== 'FINALIZED' && item.retries < maxRetries) {
        queue.push({ run: item.run, retries: item.retries + 1 });
      }
    }
  };

  await Promise.all(Array.from({ length: Math.max(1, workers) }, (_, i) => workerLoop(i)));
  return { elapsedMs: Date.now() - startedAt, finalizedCount: ledger.finalizedRunIds().size };
  } finally {
    closeSync(lockFd);
    unlinkSync(lockPath);
  }
}
