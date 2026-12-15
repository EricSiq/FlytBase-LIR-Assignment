import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blindForInvestigator, getInvestigatorSpawnConfig, runIsolatedInvestigatorProcess, scanForLeakage } from '../src/blind-boundary.mjs';
import { createScopedController } from '../src/controller.mjs';

test('adversarial: --permission worker blocks direct file reads and unauthorized network calls', () => {
  const dir = mkdtempSync(join(tmpdir(), 'adv-perm-'));
  const secretFile = join(dir, 'private-bug-record.json');
  const probeScript = join(dir, 'probe.mjs');
  try {
    writeFileSync(secretFile, JSON.stringify({ canary: 'defect-canary-xyz' }), 'utf8');
    writeFileSync(probeScript, `
      import { readFileSync } from 'node:fs';
      import net from 'node:net';
      const out = { fsDenied: false, netDenied: false };
      try { readFileSync(${JSON.stringify(secretFile)}, 'utf8'); } catch (e) { out.fsDenied = e.code === 'ERR_ACCESS_DENIED'; }
      await new Promise((resolve) => {
        const sock = net.connect(8080, '127.0.0.1');
        sock.on('error', (e) => { out.netDenied = e.code === 'ERR_ACCESS_DENIED' && e.errno?.permission === 'Net'; resolve(); });
        sock.on('connect', () => { sock.destroy(); resolve(); });
      });
      process.stdout.write(JSON.stringify(out));
    `, 'utf8');

    const res = spawnSync(process.execPath, ['--permission', `--allow-fs-read=${probeScript}`, probeScript], {
      env: { PATH: process.env.PATH ?? '' },
      encoding: 'utf8',
    });
    assert.equal(res.status, 0);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.fsDenied, true);
    assert.equal(parsed.netDenied, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('adversarial: worker strips credentials, controller blocks cross-run access, and encoded canaries are scrubbed', async () => {
  const cfg = getInvestigatorSpawnConfig({ PATH: '/usr/bin', GEMINI_API_KEY: 'secret', GROQ_API: 'secret' });
  assert.equal(cfg.args.includes('--permission'), true);
  assert.equal(cfg.args.some((a) => a.startsWith('--allow-net') || a.startsWith('--allow-fs-write') || a.startsWith('--allow-child-process')), false);
  assert.deepEqual(Object.keys(cfg.env), ['PATH']);

  const prevGem = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'secret-adv-key-999';
  try {
    const worker = await runIsolatedInvestigatorProcess({
      blindedInput: { observation: 'synthetic-ok' },
      canaries: ['secret-adv-key-999'],
    });
    assert.equal(worker.blindEvaluationStatus, 'BLOCKED');
    assert.equal(worker.reason, 'os-level-process-sandbox-unavailable');
    assert.equal(worker.workerResult?.hasSecretEnv, false);

    const leakedWorker = await runIsolatedInvestigatorProcess({
      blindedInput: { observation: 'secret-adv-key-999' },
      canaries: ['secret-adv-key-999'],
    });
    assert.equal(leakedWorker.blindEvaluationStatus, 'BLOCKED');
    assert.equal(leakedWorker.reason, 'canary-detected-before-spawn');
    assert.equal(leakedWorker.workerResult, null);
  } finally {
    if (prevGem === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGem;
  }

  const ctrl = createScopedController({
    budget: {
      maxToolCalls: 4,
      maxModelCalls: 1,
      maxWallClockMs: 5000,
      maxArtifactBytes: 4096,
    },
    scope: { runIds: ['run-1'], participantIds: ['part-2'], evidenceIds: ['ev-1'] },
    handlers: {
      observe_participant: async () => ({ ok: true }),
    },
  });
  const crossRun = await ctrl.invoke('observe_participant', { runId: 'run-2', participantId: 'part-2' });
  assert.equal(crossRun.ok, false);
  assert.equal(crossRun.error, 'run-scope-denied');

  const canary = 'suppress-marker-canary';
  const b64 = Buffer.from(canary, 'utf8').toString('base64');
  const urlEnc = encodeURIComponent(canary);
  const rawPrompt = { nested: { a: b64, b: urlEnc, c: `path/to/${canary}` } };
  assert.equal(scanForLeakage(rawPrompt, [canary]).leaked, true);
  const blinded = blindForInvestigator(rawPrompt, { canaries: [canary] });
  assert.equal(scanForLeakage(blinded, [canary]).leaked, false);
});
