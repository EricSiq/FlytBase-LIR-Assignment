import { existsSync, mkdirSync, statfsSync, writeFileSync } from 'node:fs';
import { cpus, freemem, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPlan } from './planner.mjs';
import { runCampaign } from './scheduler.mjs';
import { finalizeCampaign } from './finalize-campaign.mjs';
import { capacityReport } from './capacity-report.mjs';

const defaultRepo = resolve(dirname(fileURLToPath(import.meta.url)), '../runtime');
const repoRoot = resolve(process.env.FLYTBASE_REPO_ROOT ?? defaultRepo);
if (!existsSync(join(repoRoot, 'backend')) || !existsSync(join(repoRoot, 'simulator'))) {
  throw new Error(`Target repo not found at ${repoRoot}. Set FLYTBASE_REPO_ROOT to flytbase-ahc-swe-qa-hackathon.`);
}

function startHostMonitor(targetDir) {
  mkdirSync(targetDir, { recursive: true });
  const samples = [];
  let prevCpus = cpus();
  const sample = () => {
    const curCpus = cpus();
    let idle = 0, total = 0;
    for (let i = 0; i < curCpus.length; i++) {
      const a = prevCpus[i].times, b = curCpus[i].times;
      const dIdle = b.idle - a.idle;
      const dTotal = (b.user - a.user) + (b.nice - a.nice) + (b.sys - a.sys) + (b.irq - a.irq) + dIdle;
      idle += dIdle;
      total += dTotal;
    }
    prevCpus = curCpus;
    const stat = statfsSync(targetDir);
    samples.push({
      tsUtcMs: Date.now(),
      cpuPct: total > 0 ? Math.round(((total - idle) / total) * 1000) / 10 : 0,
      memUsedMb: Math.round((totalmem() - freemem()) / (1024 * 1024)),
      freeDiskMb: Math.round((stat.bavail * stat.bsize) / (1024 * 1024)),
    });
  };
  sample();
  const timer = setInterval(sample, 5000);
  return {
    stop() {
      clearInterval(timer);
      sample();
      const maxCpuPct = Math.max(...samples.map((s) => s.cpuPct));
      const maxMemUsedMb = Math.max(...samples.map((s) => s.memUsedMb));
      const minFreeDiskMb = Math.min(...samples.map((s) => s.freeDiskMb));
      return { sampleCount: samples.length, maxCpuPct, maxMemUsedMb, minFreeDiskMb, samples };
    },
  };
}

const [mode = 'pilot', seedStr = '42', workersStr = '2', durationStr = '15'] = process.argv.slice(2);
const seed = Number(seedStr);
const workers = Number(workersStr);
const durationSeconds = Number(durationStr);
const outBase = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'output');
const plan = createPlan(seed);

if (mode === 'pilot') {
  const sampleRuns = plan.runs.slice(0, workers * 2).map((r) => ({
    ...r,
    durationSeconds,
    faults: r.faults.map((f) => ({
      ...f,
      startSeconds: Math.min(f.startSeconds, Math.max(2, Math.floor(durationSeconds * 0.3))),
      ...(f.durationSeconds !== undefined ? { durationSeconds: Math.min(f.durationSeconds, 4) } : {}),
    })),
  }));
  const pilotPlan = { ...plan, runs: sampleRuns };
  const dir = join(outBase, `campaign-pilot-${Date.now()}`);
  const mon = startHostMonitor(dir);
  const res = await runCampaign({ repoRoot, campaignDir: dir, plan: pilotPlan, workers, maxRetries: 1 });
  const hostTelemetry = mon.stop();
  const manifest = finalizeCampaign(dir, { requireFull200: false });
  const report = capacityReport(dir, res.elapsedMs, hostTelemetry);
  console.log(JSON.stringify({ mode: 'pilot', workers, ...res, acceptedCount: manifest.acceptedCount, report }, null, 2));
  if (manifest.missingCount) process.exitCode = 1;
} else if (mode === 'capacity') {
  const candidates = plan.runs.filter((r) => r.droneCount === 8 && r.faults.length);
  const selected = [...candidates.filter((r) => r.split === 'test-stress'), ...candidates.filter((r) => r.split !== 'test-stress')].slice(0, workers);
  const capacityPlan = { ...plan, runs: selected };
  const dir = join(outBase, `capacity-${Date.now()}`);
  const mon = startHostMonitor(dir);
  const res = await runCampaign({ repoRoot, campaignDir: dir, plan: capacityPlan, workers, maxRetries: 0 });
  const hostTelemetry = mon.stop();
  const manifest = finalizeCampaign(dir, { requireFull200: false });
  const report = capacityReport(dir, res.elapsedMs, hostTelemetry);
  console.log(JSON.stringify({ mode, workers, ...res, acceptedCount: manifest.acceptedCount, output: dir, report }, null, 2));
  if (manifest.missingCount) process.exitCode = 1;
} else if (mode === 'compare') {
  const stress8 = plan.runs.filter((r) => r.split === 'test-stress' && r.droneCount === 8 && r.faults.length);
  const fallback8 = plan.runs.filter((r) => r.droneCount === 8 && r.faults.length && r.split !== 'test-stress');
  const selected = [...stress8, ...fallback8].slice(0, workers).map((r) => ({
    ...r,
    ...(durationSeconds > 0 && durationSeconds !== 120 ? {
      durationSeconds,
      faults: r.faults.map((f) => ({
        ...f,
        startSeconds: Math.min(f.startSeconds, Math.max(2, Math.floor(durationSeconds * 0.3))),
        ...(f.durationSeconds !== undefined ? { durationSeconds: Math.min(f.durationSeconds, 5) } : {}),
      })),
    } : {}),
  }));
  const comparePlan = { ...plan, runs: selected };
  const runOne = async (w) => {
    const dir = join(outBase, `compare-w${w}-${Date.now()}`);
    const mon = startHostMonitor(dir);
    const res = await runCampaign({ repoRoot, campaignDir: dir, plan: comparePlan, workers: w, maxRetries: 0 });
    const hostTelemetry = mon.stop();
    const manifest = finalizeCampaign(dir, { requireFull200: false });
    return { dir, report: capacityReport(dir, res.elapsedMs, hostTelemetry), missingCount: manifest.missingCount };
  };
  const serial = await runOne(1);
  const parallel = await runOne(workers);
  const summary = { mode: 'compare', workers, runIds: selected.map((r) => r.id), serial: serial.report, parallel: parallel.report };
  writeFileSync(join(outBase, `compare-summary-${Date.now()}.json`), `${JSON.stringify(summary, null, 2)}\n`, { mode: 0o600 });
  console.log(JSON.stringify(summary, null, 2));
  if (serial.missingCount || parallel.missingCount) process.exitCode = 1;
} else if (mode === 'campaign') {
  const dir = join(outBase, `campaign-${seed}`);
  const mon = startHostMonitor(dir);
  const res = await runCampaign({ repoRoot, campaignDir: dir, plan, workers, maxRetries: 2 });
  const hostTelemetry = mon.stop();
  const manifest = finalizeCampaign(dir, { requireFull200: true });
  const report = capacityReport(dir, res.elapsedMs, hostTelemetry);
  console.log(JSON.stringify({ mode: 'campaign', workers, ...res, acceptedCount: manifest.acceptedCount, output: dir, report }, null, 2));
  if (manifest.missingCount) process.exitCode = 1;
} else {
  console.error('Usage: node src/pilot.mjs <pilot|capacity|compare|campaign> [seed=42] [workers=2] [durationSec=15]');
  process.exitCode = 2;
}
