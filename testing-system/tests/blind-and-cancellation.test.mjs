import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  blindForInvestigator,
  runIsolatedInvestigatorProcess,
  scanForLeakage,
} from '../src/blind-boundary.mjs';
import { createScopedController, runKillableToolProcess } from '../src/controller.mjs';
import { runModelDirectedLoop } from '../src/investigation-workflow.mjs';
import { createFakeLocalAdapter, createModelRunner } from '../src/model-adapter.mjs';

test('blindForInvestigator and scanForLeakage scrub direct, nested, and encoded canaries, paths, and defect terms', () => {
  const canary = 'CANARY-HIDDEN-BUG-999';
  const payload = {
    runId: 'run-defect-stale-1',
    evidenceId: 'ev-defect-1',
    defectMode: 'stale-as-live',
    path: 'C:\\Users\\erics\\Downloads\\FlytBase\\secret.json',
    fwdPath: 'C:/Users/erics/Downloads/FlytBase/secret.json',
    fileUrl: 'file:///C:/Users/erics/Downloads/FlytBase/secret.json',
    nested: {
      raw: canary,
      b64: Buffer.from(canary, 'utf8').toString('base64'),
      hex: Buffer.from(canary, 'utf8').toString('hex'),
      uri: encodeURIComponent(canary),
    },
  };

  assert.equal(scanForLeakage(payload, [canary]).leaked, true);
  const blinded = blindForInvestigator(payload, {
    canaries: [canary],
    idAliases: { 'run-defect-stale-1': 'case-1', 'ev-defect-1': 'obs-1' },
  });

  assert.equal(scanForLeakage(blinded, [canary]).leaked, false);
  assert.equal(blinded.runId, 'case-1');
  assert.equal(blinded.evidenceId, 'obs-1');
  assert.equal(blinded.defectMode, undefined);
  assert.equal(blinded.path, '[PATH]');
  assert.equal(blinded.fwdPath, '[PATH]');
  assert.equal(blinded.fileUrl, '[PATH]');
  assert.equal(JSON.stringify(blinded).includes('stale-as-live'), false);
});

test('separate investigator process runs with stripped env and still marks blind evaluation BLOCKED', async () => {
  const canary = 'CANARY-ENV-123';
  const prevGem = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'parent-only-secret';
  try {
    const blockedCanary = await runIsolatedInvestigatorProcess({
      blindedInput: { nested: Buffer.from(canary).toString('base64') },
      canaries: [canary],
    });
    assert.equal(blockedCanary.blindEvaluationStatus, 'BLOCKED');
    assert.match(blockedCanary.reason, /^canary-detected-before-spawn/);

    const res = await runIsolatedInvestigatorProcess({
      blindedInput: { caseId: 'case-1', observation: 'connectionStatus=disconnected' },
      canaries: [canary],
    });
    assert.equal(res.blindEvaluationStatus, 'BLOCKED');
    assert.equal(res.reason, 'os-level-process-sandbox-unavailable');
    assert.equal(res.workerResult.hasSecretEnv, false);
    assert.equal(res.workerResult.verdict, 'INCONCLUSIVE');
  } finally {
    if (prevGem === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGem;
  }
});

test('model-directed loop cannot accept a verdict citing unobserved evidence', async () => {
  const ctrl = createScopedController({ budget: { maxToolCalls: 2, maxModelCalls: 2, maxWallClockMs: 5000, maxArtifactBytes: 4096 } });
  const runner = createModelRunner({ adapter: createFakeLocalAdapter({ respond: () => ({ verdict: 'PASS', summary: 'ok', evidenceRefs: ['invented'], uncertainty: [] }) }) });
  const result = await runModelDirectedLoop({ controller: ctrl, runner, runId: 'run-1', initialPrompt: 'inspect' });
  assert.equal(result.verdict, 'INCONCLUSIVE');
  assert.equal(result.reason, 'unverified-evidence-references');
});

test('runModelDirectedLoop executes bounded tool calls and returns INCONCLUSIVE on scope error or step exhaustion', async () => {
  const scope = {
    scenarioIds: ['sc-1'],
    runIds: ['run-1'],
    participantIds: ['part-1'],
    checkIds: ['chk-1'],
    evidenceIds: ['ev-1'],
  };
  const ctrl = createScopedController({
    budget: { maxToolCalls: 5, maxModelCalls: 4, maxWallClockMs: 5000, maxArtifactBytes: 8192 },
    scope,
    handlers: {
      observe_participant: () => ({ connectionStatus: 'disconnected', displayedState: 'live', evidenceRefs: ['ev-1'] }),
      run_deterministic_check: () => ({ verdict: 'FAIL', evidenceRefs: ['ev-1'] }),
    },
  });

  let step = 0;
  const runner = createModelRunner({
    adapter: createFakeLocalAdapter({
      respond: () => {
        step += 1;
        if (step === 1) {
          return {
            action: 'call_tool',
            toolName: 'observe_participant',
            args: { runId: 'run-1', participantId: 'part-1' },
            verdict: 'INCONCLUSIVE',
            summary: 'observe first',
            evidenceRefs: [],
            uncertainty: ['awaiting-tool-result'],
          };
        }
        return {
          verdict: 'FAIL',
          summary: 'disconnected displayed live',
          evidenceRefs: ['ev-1'],
          uncertainty: ['stale-displayed-as-live'],
        };
      },
    }),
  });

  const out = await runModelDirectedLoop({ controller: ctrl, runner, runId: 'run-1', initialPrompt: 'investigate', maxSteps: 4 });
  assert.equal(out.status, 'OK');
  assert.equal(out.verdict, 'FAIL');
  assert.equal(out.steps, 2);

  // Exhausting maxSteps yields INCONCLUSIVE.
  const loopRunner = createModelRunner({
    adapter: createFakeLocalAdapter({
      respond: () => ({
        action: 'call_tool',
        toolName: 'observe_participant',
        args: { runId: 'run-1', participantId: 'part-1' },
        verdict: 'INCONCLUSIVE',
        summary: 'keep looping',
        evidenceRefs: [],
        uncertainty: ['awaiting-tool-result'],
      }),
    }),
  });
  const exhausted = await runModelDirectedLoop({ controller: ctrl, runner: loopRunner, runId: 'run-1', initialPrompt: 'loop', maxSteps: 2 });
  assert.equal(exhausted.verdict, 'INCONCLUSIVE');
  assert.equal(exhausted.reason, 'max-investigation-steps-exhausted');
});

test('controller disables in-process mutating handlers by default and killable child process prevents post-timeout mutation', async () => {
  const ctrl = createScopedController({
    budget: { maxToolCalls: 5, maxModelCalls: 1, maxWallClockMs: 5000, maxArtifactBytes: 4096 },
    scope: { runIds: ['run-1'], evidenceIds: ['ev-1'] },
    handlers: { save_evidence: () => ({ saved: ['ev-1'] }) },
  });
  const disabled = await ctrl.invoke('save_evidence', { runId: 'run-1', evidenceIds: ['ev-1'] });
  assert.equal(disabled.ok, false);
  assert.equal(disabled.error, 'mutating-handlers-disabled-without-enforceable-boundary');

  const dir = mkdtempSync(join(tmpdir(), 'killable-tool-'));
  try {
    const markerPath = join(dir, 'mutated.txt');
    const workerScript = join(dir, 'slow-mutator.mjs');
    writeFileSync(workerScript, `
      import { writeFileSync } from 'node:fs';
      setTimeout(() => { writeFileSync(${JSON.stringify(markerPath)}, 'mutated'); }, 350);
    `, 'utf8');

    await assert.rejects(
      () => runKillableToolProcess({ scriptPath: workerScript, timeoutMs: 25 }),
      /tool-timeout/,
    );
    await new Promise((r) => setTimeout(r, 420));
    assert.equal(existsSync(markerPath), false);

    // Grandchild / descendant cancellation test.
    const grandchildMarker = join(dir, 'grandchild-mutated.txt');
    const grandchildScript = join(dir, 'grandchild.mjs');
    const parentScript = join(dir, 'spawner.mjs');
    writeFileSync(grandchildScript, `
      import { writeFileSync } from 'node:fs';
      setTimeout(() => { writeFileSync(${JSON.stringify(grandchildMarker)}, 'grandchild'); }, 350);
    `, 'utf8');
    writeFileSync(parentScript, `
      import { spawn } from 'node:child_process';
      spawn(process.execPath, [${JSON.stringify(grandchildScript)}], { stdio: 'ignore' });
      setTimeout(() => {}, 5000);
    `, 'utf8');

    await assert.rejects(
      () => runKillableToolProcess({ scriptPath: parentScript, timeoutMs: 40 }),
      /tool-timeout/,
    );
    await new Promise((r) => setTimeout(r, 420));
    assert.equal(existsSync(grandchildMarker), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
