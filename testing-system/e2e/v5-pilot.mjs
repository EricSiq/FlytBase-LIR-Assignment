// Non-blind synthetic collection pilot. No external target or output path is accepted.
import { createHash, randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pilotMeetsExpectations } from '../src/v5-pilot-validation.mjs';

if (process.argv.length !== 2) throw new Error('This pilot accepts no target, fault, or output arguments.');
const root = mkdtempSync(join(tmpdir(), 'lir-v5-pilot-'));
const childPath = join(dirname(fileURLToPath(import.meta.url)), 'v5-pilot-case.mjs');
const repoRoot = resolve(dirname(childPath), '../..');
const codePaths = ['testing-system/e2e/v5-pilot.mjs', 'testing-system/e2e/v5-pilot-case.mjs', 'testing-system/e2e/two-browser-slice.mjs', 'testing-system/src/v5-pilot-validation.mjs', 'testing-system/src/checks-slice.mjs', 'testing-system/src/target-guard.mjs', 'incident-service/src/server.mjs', 'incident-service/src/incidents.mjs', 'incident-web/src/app.mjs', 'incident-web/src/state.mjs'];
const plan = {
  schemaVersion: 1, purpose: 'synthetic collection and missing-evidence validation; not training',
  dataOwner: 'user', classification: 'synthetic', review: 'unverified-non-blind',
  group: 'pilot-only-not-train-validation-or-test', workers: 1, maxCases: 3,
  maxWallMs: 300000, maxCaseMs: 90000, maxArtifactBytes: 100 * 1024 * 1024,
  clock: { measuredErrorBoundMs: null, reason: 'no measured cross-clock bound; age-sensitive labels remain unknown' },
  cases: [
    { id: 'healthy', family: 'marker-reconnect-healthy-v1', expected: 'PASS' },
    { id: 'missing-marker', family: 'marker-reconnect-suppression-v1', expected: 'FAIL' },
    { id: 'missing-evidence', family: 'marker-reconnect-missing-evidence-v1', expected: 'INCONCLUSIVE' },
  ],
  labelPolicy: 'No human adjudication; no training labels are produced.',
  codeSha256: createHash('sha256').update(readFileSync(childPath)).digest('hex'),
  codeHashes: Object.fromEntries(codePaths.map((path) => [path, createHash('sha256').update(readFileSync(join(repoRoot, path))).digest('hex')])),
  nodeVersion: process.version,
};
writeFileSync(join(root, 'plan.json'), JSON.stringify(plan, null, 2), { flag: 'wx' });
const start = Date.now();
const results = [];
let budgetExceeded = false;
const bytesUnder = (dir) => readdirSync(dir, { withFileTypes: true }).reduce((n, e) => {
  const path = join(dir, e.name);
  if (e.isSymbolicLink()) throw new Error('unexpected-symlink');
  return n + (e.isDirectory() ? bytesUnder(path) : statSync(path).size);
}, 0);
function runCase(kind, outDir, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [childPath], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, detached: process.platform !== 'win32' });
    let output = '', settled = false;
    const done = (result) => { if (!settled) { settled = true; clearTimeout(timer); clearInterval(monitor); resolve(result); } };
    const stop = (reason) => {
        if (settled) return;
        if (process.platform === 'win32' && child.pid) {
          const result = spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 3000 });
          if (result.status !== 0) child.kill();
        }
      else if (child.pid) { try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill(); } }
      done({ verdict: 'BLOCKED', reason });
    };
    const timer = setTimeout(() => stop('case-timeout'), timeoutMs);
    const monitor = setInterval(() => { try { if (bytesUnder(root) > plan.maxArtifactBytes) stop('artifact-budget-exceeded'); } catch { stop('artifact-monitor-failed'); } }, 250);
    child.stdout.on('data', (chunk) => { output += chunk; if (output.length > 8192) stop('output-overflow'); });
    child.stdin.on('error', () => {});
    child.on('error', () => done({ verdict: 'BLOCKED', reason: 'child-error' }));
    child.on('close', (code) => { try { const value = JSON.parse(output); done(code === 0 ? value : { ...value, verdict: 'BLOCKED' }); } catch { done({ verdict: 'BLOCKED', reason: 'invalid-child-output' }); } });
    child.stdin.end(JSON.stringify({ kind, outDir }));
  });
}
for (const item of plan.cases) {
  const remaining = plan.maxWallMs - (Date.now() - start);
  if (remaining <= 0 || bytesUnder(root) > plan.maxArtifactBytes) { budgetExceeded = true; results.push({ id: item.id, verdict: 'BLOCKED', reason: 'budget-exhausted' }); break; }
  const outDir = join(root, item.id); mkdirSync(outDir);
  const outcome = await runCase(item.id, outDir, Math.min(plan.maxCaseMs, remaining));
  results.push({ id: item.id, expected: item.expected, ...outcome });
  if (bytesUnder(root) > plan.maxArtifactBytes || Date.now() - start > plan.maxWallMs) { budgetExceeded = true; break; }
  if (outcome.verdict === 'BLOCKED') break;
}
const summary = { schemaVersion: 1, pilotId: `pilot-${randomBytes(8).toString('hex')}`, status: 'unreviewed-research-only', blindBoundary: 'BLOCKED', clockBound: 'unknown', budgetExceeded, elapsedMs: Date.now() - start, results };
writeFileSync(join(root, 'summary.json'), JSON.stringify(summary, null, 2), { flag: 'wx' });
function inventory(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink()) throw new Error('unexpected-symlink');
    if (entry.isDirectory()) return inventory(path);
    const content = readFileSync(path);
    return [{ path: relative(root, path).split('\\').join('/'), bytes: content.length, sha256: createHash('sha256').update(content).digest('hex') }];
  });
}
writeFileSync(join(root, 'integrity.json'), JSON.stringify({ algorithm: 'sha256', limitation: 'Local unprotected hashes; not authenticated provenance.', artifacts: inventory(root) }, null, 2), { flag: 'wx' });
process.stdout.write(`${JSON.stringify({ output: root, ...summary }, null, 2)}\n`);
if (!pilotMeetsExpectations(plan, results, budgetExceeded)) process.exitCode = 1;
