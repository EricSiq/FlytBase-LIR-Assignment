import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createScopedController } from '../src/controller.mjs';
import { cleanupActualWorkerResources, runActualDockerWorkerIntegration, runDockerBrokeredInvestigation } from '../src/docker-brokered-investigation.mjs';
import { projectForReview } from '../src/review-projection.mjs';

const dockerReady = spawnSync('docker', ['image', 'inspect', 'node:22-alpine'], { stdio: 'ignore', windowsHide: true }).status === 0;

function makeProjection() {
  const res = projectForReview({
    runId: 'run-v5-alpha',
    participantId: 'participant-alpha-2',
    deviceId: 'drone-alpha-1',
    windowStartUtcMs: 1000,
    windowEndUtcMs: 5000,
    records: [
      { seq: 1, observedUtcMs: 1500, topic: 'marker', connectionStatus: 'connected', displayedState: 'live', clockUncertaintyMs: null },
      { seq: 2, observedUtcMs: 2500, topic: 'marker', connectionStatus: 'connected', displayedState: 'live', clockUncertaintyMs: null },
    ],
  });
  assert.equal(res.ok, true);
  return res;
}

test('docker brokered investigator executes real multi-step model/tool traffic with projection and keeps T5.3 BLOCKED', { skip: !dockerReady }, async () => {
  const { projection } = makeProjection();
  const controller = createScopedController({
    budget: { maxToolCalls: 5, maxModelCalls: 5, maxWallClockMs: 15000, maxArtifactBytes: 65536 },
    scope: { runIds: ['run-v5-alpha'], participantIds: ['part-2'], evidenceIds: ['ev-obs-1'] },
    handlers: {
      observe_participant: async () => ({ participantId: 'part-2', status: 'connected', evidenceRefs: ['ev-obs-1'] }),
    },
  });

  let callIndex = 0;
  const runner = {
    async run({ prompt }) {
      const parsed = JSON.parse(prompt);
      assert.equal(parsed.projectionRecords.length, 2);
      callIndex += 1;
      if (callIndex === 1) {
        return { status: 'OK', response: { action: 'call_tool', toolName: 'observe_participant', args: { runId: 'run-v5-alpha', participantId: 'part-2' } } };
      }
      assert.equal(parsed.observations.length, 1);
      assert.equal(parsed.observations[0].ok, true);
      return {
        status: 'OK',
        response: {
          action: 'final_verdict',
          verdict: 'PASS',
          summary: 'Observed connected participant marker state via brokered tool.',
          evidenceRefs: ['ev-obs-1'],
          uncertainty: [],
        },
      };
    },
  };

  const out = await runDockerBrokeredInvestigation({
    runner,
    controller,
    runId: 'run-v5-alpha',
    initialPrompt: 'Inspect participant marker delivery.',
    allowedTools: ['observe_participant'],
    projection,
    canaries: ['suppress-marker-for-part-3'],
  });

  assert.equal(out.status, 'OK');
  assert.equal(out.verdict, 'PASS');
  assert.equal(out.modelCalls, 2);
  assert.equal(out.toolCalls, 1);
  assert.deepEqual(out.toolNamesUsed, ['observe_participant']);
  assert.equal(out.blindEvaluationStatus, 'BLOCKED');
  assert.equal(out.blindEvaluationReason, 'boundary-claims-not-independently-verified');
  assert.equal(out.containerProbe.uid, 10001);
  assert.equal(out.containerProbe.gid, 10001);
  assert.equal(out.containerProbe.hasSecretEnv, false);
  assert.equal(out.containerProbe.rootfsWriteBlocked, true);
  assert.equal(out.containerProbe.hostWorkspaceVisible, false);
  assert.equal(out.containerProbe.networkBlocked, true);
  assert.equal(out.containerProbe.receivedRecordCount, 2);
  assert.equal(out.containerProbe.hasAliasMap, false);
});

test('docker brokered investigator blocks evaluator metadata, direct/encoded canaries, cross-run, cross-incident, and malformed configs', async () => {
  const { projection, evaluatorAliasMap } = makeProjection();
  const controller = createScopedController({
    budget: { maxToolCalls: 5, maxModelCalls: 5, maxWallClockMs: 15000, maxArtifactBytes: 65536 },
    scope: { runIds: ['run-v5-alpha'], participantIds: ['part-2'], evidenceIds: ['ev-obs-1'] },
    handlers: {
      observe_participant: async () => ({ ok: true, evidenceRefs: ['ev-obs-1'] }),
    },
  });
  const dummyRunner = { async run() { return { status: 'INCONCLUSIVE', reason: 'unused' }; } };

  const malformed = await runDockerBrokeredInvestigation({ runner: null, controller, runId: 'run-v5-alpha', initialPrompt: 'x', allowedTools: [], projection });
  assert.equal(malformed.blindEvaluationStatus, 'BLOCKED');
  assert.equal(malformed.reason, 'invalid-broker-configuration');

  const withAlias = await runDockerBrokeredInvestigation({
    runner: dummyRunner, controller, runId: 'run-v5-alpha', initialPrompt: 'x', allowedTools: [],
    projection: { ...projection, evaluatorAliasMap },
  });
  assert.equal(withAlias.reason, 'forbidden-key:evaluatorAliasMap');

  const canary = 'Private Fault Canary/99';
  for (const variant of [canary, canary.toUpperCase(), Buffer.from(canary).toString('base64'), Buffer.from(canary).toString('hex'), encodeURIComponent(canary)]) {
    const leaked = await runDockerBrokeredInvestigation({
      runner: dummyRunner, controller, runId: 'run-v5-alpha', initialPrompt: `Check ${variant}`, allowedTools: [], projection, canaries: [canary],
    });
    assert.equal(leaked.reason, 'canary-leakage-detected');
  }

  const crossRun = await runDockerBrokeredInvestigation({
    runner: dummyRunner, controller, runId: 'run-v5-alpha', initialPrompt: 'x', allowedTools: [],
    projection: { ...projection, runId: 'run-other-incident' },
  });
  assert.equal(crossRun.reason, 'cross-run-mismatch');

  const hidden = await runDockerBrokeredInvestigation({ runner: dummyRunner, controller, runId: 'run-v5-alpha', initialPrompt: 'x', allowedTools: [], projection: { ...projection, secretMetadata: 'sensitive' } });
  assert.equal(hidden.reason, 'invalid-review-projection');
  const cyclic = { ...projection }; cyclic.self = cyclic;
  const invalid = await runDockerBrokeredInvestigation({ runner: dummyRunner, controller, runId: 'run-v5-alpha', initialPrompt: 'x', allowedTools: [], projection: cyclic });
  assert.equal(invalid.reason, 'invalid-broker-configuration');

  // Cross-incident / unauthorized tool invocation is denied by controller scope even if requested by model
  if (dockerReady) {
    let step = 0;
    let crossIncidentObservation;
    const crossIncidentRunner = {
      async run({ prompt }) {
        const parsed = JSON.parse(prompt);
        step += 1;
        if (step === 1) {
          return { status: 'OK', response: { action: 'call_tool', toolName: 'observe_participant', args: { runId: 'run-other-incident', participantId: 'part-99' } } };
        }
        crossIncidentObservation = parsed.observations[0];
        return { status: 'OK', response: { action: 'final_verdict', verdict: 'INCONCLUSIVE', summary: 'Denied cross-run scope.', evidenceRefs: [], uncertainty: ['cross-run-denied'] } };
      },
    };
    const res = await runDockerBrokeredInvestigation({
      runner: crossIncidentRunner, controller, runId: 'run-v5-alpha', initialPrompt: 'x', allowedTools: ['observe_participant'], projection,
    });
    assert.equal(res.verdict, 'INCONCLUSIVE');
    assert.equal(step, 2);
    assert.equal(crossIncidentObservation?.ok, false);
    assert.match(crossIncidentObservation?.error ?? '', /scope-denied/);
    assert.equal(res.blindEvaluationStatus, 'BLOCKED');
  }
});

test('docker brokered investigator enforces timeout, output limit, and container cleanup', { skip: !dockerReady }, async () => {
  const { projection } = makeProjection();
  const controller = createScopedController({
    budget: { maxToolCalls: 5, maxModelCalls: 5, maxWallClockMs: 15000, maxArtifactBytes: 65536 },
    scope: { runIds: ['run-v5-alpha'], participantIds: ['part-2'], evidenceIds: [] },
    handlers: {},
  });

  const slowRunner = {
    async run({ signal }) {
      await new Promise((resolve) => {
        const t = setTimeout(resolve, 10000);
        signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
      });
      return { status: 'INCONCLUSIVE', reason: 'aborted' };
    },
  };

  const timedOut = await runDockerBrokeredInvestigation({
    runner: slowRunner, controller, runId: 'run-v5-alpha', initialPrompt: 'x', allowedTools: [], projection, timeoutMs: 800,
  });
  assert.equal(timedOut.status, 'BLOCKED');
  assert.equal(timedOut.reason, 'investigator-timeout');

  // Verify no leftover lir-inv-* containers remain running
  const ps = spawnSync('docker', ['ps', '--filter', 'name=lir-inv-', '--format', '{{.Names}}'], { encoding: 'utf8', windowsHide: true });
  assert.equal(ps.stdout.trim(), '');

  // Output limit exceeded when host message exceeds maxMessageBytes
  const oversized = await runDockerBrokeredInvestigation({
    runner: slowRunner, controller, runId: 'run-v5-alpha', initialPrompt: 'x'.repeat(500), allowedTools: [], projection, maxMessageBytes: 256,
  });
  assert.equal(oversized.status, 'BLOCKED');
  assert.equal(oversized.reason, 'host-message-exceeds-limit');

  // Disallowed tool requested by model is rejected by host broker
  let disallowedStep = 0;
  let disallowedObservation;
  const disallowedRunner = {
    async run({ prompt }) {
      const parsed = JSON.parse(prompt);
      disallowedStep += 1;
      if (disallowedStep === 1) {
        return { status: 'OK', response: { action: 'call_tool', toolName: 'save_evidence', args: { runId: 'run-v5-alpha', evidenceIds: ['ev-obs-1'] } } };
      }
      disallowedObservation = parsed.observations[0];
      return { status: 'OK', response: { action: 'final_verdict', verdict: 'INCONCLUSIVE', summary: 'Disallowed tool blocked.', evidenceRefs: [], uncertainty: ['tool-blocked'] } };
    },
  };
  const disallowedRes = await runDockerBrokeredInvestigation({
    runner: disallowedRunner, controller, runId: 'run-v5-alpha', initialPrompt: 'x', allowedTools: ['observe_participant'], projection,
  });
  assert.equal(disallowedRes.verdict, 'INCONCLUSIVE');
  assert.equal(disallowedStep, 2);
  assert.equal(disallowedObservation?.ok, false);
  assert.equal(disallowedObservation?.error, 'tool-not-permitted-for-model');
  assert.equal(disallowedRes.blindEvaluationStatus, 'BLOCKED');

  // Canary returned inside tool output is blocked before reaching model
  const canaryController = createScopedController({
    budget: { maxToolCalls: 5, maxModelCalls: 5, maxWallClockMs: 15000, maxArtifactBytes: 65536 },
    scope: { runIds: ['run-v5-alpha'], participantIds: ['part-2'], evidenceIds: ['ev-obs-1'] },
    handlers: {
      observe_participant: async () => ({ note: 'leaked SecretToolCanary-77', evidenceRefs: ['ev-obs-1'] }),
    },
  });
  let canaryStep = 0;
  let canaryObservation;
  const canaryToolRunner = {
    async run({ prompt }) {
      const parsed = JSON.parse(prompt);
      canaryStep += 1;
      if (canaryStep === 1) {
        return { status: 'OK', response: { action: 'call_tool', toolName: 'observe_participant', args: { runId: 'run-v5-alpha', participantId: 'part-2' } } };
      }
      canaryObservation = parsed.observations[0];
      return { status: 'OK', response: { action: 'final_verdict', verdict: 'INCONCLUSIVE', summary: 'Tool canary blocked.', evidenceRefs: [], uncertainty: ['canary-blocked'] } };
    },
  };
  const canaryToolRes = await runDockerBrokeredInvestigation({
    runner: canaryToolRunner, controller: canaryController, runId: 'run-v5-alpha', initialPrompt: 'x', allowedTools: ['observe_participant'], projection, canaries: ['SecretToolCanary-77'],
  });
  assert.equal(canaryToolRes.verdict, 'INCONCLUSIVE');
  assert.equal(canaryStep, 2);
  assert.equal(canaryObservation?.ok, false);
  assert.equal(canaryObservation?.error, 'tool-output-canary-detected');

  // Unobserved evidenceRefs on PASS verdict are rejected by host broker
  const fakeEvidenceRunner = {
    async run() {
      return { status: 'OK', response: { action: 'final_verdict', verdict: 'PASS', summary: 'Fabricated ref.', evidenceRefs: ['ev-never-observed'], uncertainty: [] } };
    },
  };
  const rejected = await runDockerBrokeredInvestigation({
    runner: fakeEvidenceRunner, controller, runId: 'run-v5-alpha', initialPrompt: 'x', allowedTools: ['observe_participant'], projection,
  });
  assert.equal(rejected.status, 'BLOCKED');
  assert.equal(rejected.reason, 'invalid-investigator-result');
});

test('actual brokered-investigator-worker.mjs + runModelDirectedLoop runs inside node:22-alpine without workspace mount', { skip: !dockerReady }, async () => {
  const controller = createScopedController({
    budget: { maxToolCalls: 5, maxModelCalls: 5, maxWallClockMs: 15000, maxArtifactBytes: 65536 },
    scope: { runIds: ['run-v5-actual'], participantIds: ['part-2'], evidenceIds: ['ev-act-1'] },
    handlers: {
      observe_participant: async () => ({ participantId: 'part-2', status: 'connected', evidenceRefs: ['ev-act-1'] }),
    },
  });

  let step = 0;
  const seenPrompts = [];
  const runner = {
    async run({ prompt }) {
      seenPrompts.push(prompt);
      step += 1;
      if (step === 1) {
        return { status: 'OK', response: { action: 'call_tool', toolName: 'observe_participant', args: { runId: 'run-v5-actual', participantId: 'part-2' } } };
      }
      return {
        status: 'OK',
        response: {
          action: 'final_verdict',
          verdict: 'PASS',
          summary: 'Verified via actual brokered-investigator-worker and runModelDirectedLoop in Docker.',
          evidenceRefs: ['ev-act-1'],
          uncertainty: [],
        },
      };
    },
  };

  const out = await runActualDockerWorkerIntegration({
    runner,
    controller,
    runId: 'run-v5-actual',
    initialPrompt: 'Inspect participant marker state.',
    allowedTools: ['observe_participant'],
  });

  assert.equal(out.status, 'OK');
  assert.equal(out.verdict, 'PASS');
  assert.equal(out.modelCalls, 2);
  assert.equal(out.toolCalls, 1);
  assert.equal(seenPrompts.length, 2);
  assert.equal(seenPrompts[1].history[0].ok, true);
  assert.equal(out.blindEvaluationStatus, 'BLOCKED');
  assert.equal(out.workerFilesMounted.includes('brokered-investigator-worker.mjs'), true);
  assert.equal(out.workerFilesMounted.includes('model-directed-loop.mjs'), true);
  const afterSuccess = spawnSync('docker', ['ps', '-a', '--filter', 'name=lir-act-', '--format', '{{.Names}}'], { encoding: 'utf8', windowsHide: true });
  assert.equal(afterSuccess.status, 0);
  assert.equal(afterSuccess.stdout.trim(), '');

  // Unobserved evidenceRefs on PASS are rejected as INCONCLUSIVE by actual runModelDirectedLoop
  const unverifiedOut = await runActualDockerWorkerIntegration({
    runner: {
      async run() {
        return { status: 'OK', response: { action: 'final_verdict', verdict: 'PASS', summary: 'Bad ref.', evidenceRefs: ['ev-fake'], uncertainty: [] } };
      },
    },
    controller,
    runId: 'run-v5-actual',
    initialPrompt: 'Check state.',
    allowedTools: ['observe_participant'],
  });
  assert.equal(unverifiedOut.verdict, 'INCONCLUSIVE');
  assert.equal(unverifiedOut.reason, 'unverified-evidence-references');

  // AbortSignal cancellation terminates container and cleans up
  const ac = new AbortController();
  const slowRunner = {
    async run({ signal }) {
      await new Promise((r) => {
        const t = setTimeout(r, 10000);
        signal?.addEventListener('abort', () => { clearTimeout(t); r(); }, { once: true });
      });
      return { status: 'INCONCLUSIVE', reason: 'aborted' };
    },
  };
  setTimeout(() => ac.abort(), 300);
  const cancelled = await runActualDockerWorkerIntegration({
    runner: slowRunner, controller, runId: 'run-v5-actual', initialPrompt: 'Cancel check.', allowedTools: [], signal: ac.signal,
  });
  assert.equal(cancelled.status, 'BLOCKED');
  assert.equal(cancelled.reason, 'investigator-cancelled');
  const ps = spawnSync('docker', ['ps', '-a', '--filter', 'name=lir-act-', '--format', '{{.Names}}'], { encoding: 'utf8', windowsHide: true });
  assert.equal(ps.status, 0);
  assert.equal(ps.stdout.trim(), '');
});

test('actual brokered-investigator-worker enforces cross-run denial, disallowed tools, canaries, limits, timeout, and observable cleanup failures', { skip: !dockerReady }, async () => {
  const controller = createScopedController({
    budget: { maxToolCalls: 8, maxModelCalls: 8, maxWallClockMs: 15000, maxArtifactBytes: 65536 },
    scope: { runIds: ['run-v5-actual'], participantIds: ['part-2'], evidenceIds: ['ev-act-1'] },
    handlers: {
      observe_participant: async () => ({ note: 'leaked ActualCanary-88', evidenceRefs: ['ev-act-1'] }),
    },
  });

  // Direct and encoded canaries in initialPrompt are blocked before staging/spawn
  const canary = 'ActualCanary-88';
  for (const variant of [canary, canary.toLowerCase(), Buffer.from(canary).toString('base64'), Buffer.from(canary).toString('hex'), encodeURIComponent(canary)]) {
    const blockedRes = await runActualDockerWorkerIntegration({
      runner: { async run() { return { status: 'INCONCLUSIVE', reason: 'unused' }; } },
      controller,
      runId: 'run-v5-actual',
      initialPrompt: `Inspect ${variant}`,
      allowedTools: ['observe_participant'],
      canaries: [canary],
    });
    assert.equal(blockedRes.status, 'BLOCKED');
    assert.equal(blockedRes.reason, 'canary-leakage-detected');
  }

  // Cross-run/cross-incident tool call is denied by controller scope inside actual worker
  const crossRunRes = await runActualDockerWorkerIntegration({
    runner: {
      async run() {
        return { status: 'OK', response: { action: 'call_tool', toolName: 'observe_participant', args: { runId: 'run-other', participantId: 'part-9' } } };
      },
    },
    controller,
    runId: 'run-v5-actual',
    initialPrompt: 'Check state.',
    allowedTools: ['observe_participant'],
  });
  assert.equal(crossRunRes.verdict, 'INCONCLUSIVE');
  assert.equal(crossRunRes.reason, 'run-scope-denied');

  // Disallowed tool is rejected inside actual worker
  const disallowedRes = await runActualDockerWorkerIntegration({
    runner: {
      async run() {
        return { status: 'OK', response: { action: 'call_tool', toolName: 'save_evidence', args: { runId: 'run-v5-actual', evidenceIds: ['ev-act-1'] } } };
      },
    },
    controller,
    runId: 'run-v5-actual',
    initialPrompt: 'Check state.',
    allowedTools: ['observe_participant'],
  });
  assert.equal(disallowedRes.verdict, 'INCONCLUSIVE');
  assert.equal(disallowedRes.reason, 'tool-not-permitted-for-model');

  // Tool output canary is blocked by host broker before reaching actual worker history
  const toolCanaryRes = await runActualDockerWorkerIntegration({
    runner: {
      async run() {
        return { status: 'OK', response: { action: 'call_tool', toolName: 'observe_participant', args: { runId: 'run-v5-actual', participantId: 'part-2' } } };
      },
    },
    controller,
    runId: 'run-v5-actual',
    initialPrompt: 'Check state.',
    allowedTools: ['observe_participant'],
    canaries: [canary],
  });
  assert.equal(toolCanaryRes.verdict, 'INCONCLUSIVE');
  assert.equal(toolCanaryRes.reason, 'tool-output-canary-detected');

  // Oversized message limit
  const oversizedRes = await runActualDockerWorkerIntegration({
    runner: { async run() { return { status: 'INCONCLUSIVE', reason: 'unused' }; } },
    controller,
    runId: 'run-v5-actual',
    initialPrompt: 'x'.repeat(400),
    allowedTools: [],
    maxMessageBytes: 256,
  });
  assert.equal(oversizedRes.status, 'BLOCKED');
  assert.equal(oversizedRes.reason, 'host-message-exceeds-limit');

  // Timeout + observable cleanup failure (without leaking raw OS errors)
  const slowRunner = {
    async run({ signal }) {
      await new Promise((r) => {
        const t = setTimeout(r, 10000);
        signal?.addEventListener('abort', () => { clearTimeout(t); r(); }, { once: true });
      });
      return { status: 'INCONCLUSIVE', reason: 'aborted' };
    },
  };
  let removedPath = null;
  const { rmSync } = await import('node:fs');
  const timedOut = await runActualDockerWorkerIntegration({
    runner: slowRunner,
    controller,
    runId: 'run-v5-actual',
    initialPrompt: 'Timeout check.',
    allowedTools: [],
    timeoutMs: 600,
    _cleanupHooks: {
      removeStageDir: (dir) => { removedPath = dir; rmSync(dir, { recursive: true, force: true }); throw new Error('private OS diagnostic'); },
    },
  });
  assert.equal(timedOut.status, 'BLOCKED');
  assert.equal(timedOut.reason, 'investigator-timeout');
  assert.equal(timedOut.cleanup?.containerRemoved, true);
  assert.equal(timedOut.cleanup?.stagingRemoved, false);
  assert.equal(timedOut.cleanupFailure, 'staging-cleanup-failed');
  assert.equal(JSON.stringify(timedOut).includes('private OS diagnostic'), false);
  assert.match(String(removedPath), /lir-worker-stage-/);
});

test('cleanupActualWorkerResources enforces invocation-scoped ownership, handles races/daemon/simultaneous failures, and preserves concurrent runs', async (t) => {
  const { mkdtempSync, existsSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const invA = '0123456789abcdef';
  const invB = 'fedcba9876543210';
  const otherMatchingDir = mkdtempSync(join(tmpdir(), 'lir-worker-stage-'));
  writeFileSync(join(otherMatchingDir, '.lir-invocation'), `${invB}\n`, 'utf8');
  const targetDir = mkdtempSync(join(tmpdir(), 'lir-worker-stage-'));
  writeFileSync(join(targetDir, '.lir-invocation'), `${invA}\n`, 'utf8');
  const seenArgs = [];
  try {
    const unrelatedCid = join(otherMatchingDir, 'unrelated.txt');
    writeFileSync(unrelatedCid, 'preserve', 'utf8');
    cleanupActualWorkerResources({ invocationId: invA, containerName: 'lir-act-aaaaaaaaaaaa', stageDir: otherMatchingDir, cidFile: unrelatedCid, execDocker: () => ({ status: 1, stdout: '' }) });
    assert.equal(existsSync(unrelatedCid), true);
    // 1. Unrelated matching-name container and staging dir with different invocationId are NEVER removed
    const rmAttempted = [];
    const mismatch = cleanupActualWorkerResources({
      invocationId: invA,
      containerName: 'lir-act-aaaaaaaaaaaa',
      stageDir: otherMatchingDir,
      removeContainer: () => { rmAttempted.push('unsafe-hook'); return true; },
      execDocker: (args) => {
        if (args[0] === 'rm') rmAttempted.push(args);
        if (args[0] === 'inspect') return { status: 0, stdout: `${'a'.repeat(64)} ${invB}\n` };
        return { status: 1, stdout: '' };
      },
    });
    assert.equal(mismatch.cleanup.containerRemoved, false);
    assert.equal(mismatch.cleanup.containerStatus, 'ownership-mismatch');
    assert.equal(mismatch.cleanup.stagingRemoved, false);
    assert.equal(mismatch.cleanup.stagingStatus, 'ownership-mismatch');
    assert.equal(mismatch.cleanupFailure, 'container-and-staging-cleanup-failed');
    assert.equal(rmAttempted.length, 0);
    assert.equal(existsSync(otherMatchingDir), true);

    const ownedDir = mkdtempSync(join(tmpdir(), 'lir-worker-stage-'));
    writeFileSync(join(ownedDir, '.lir-invocation'), `${invA}\n`, 'utf8');
    const cidFile = join(tmpdir(), `lir-cid-${invA}.txt`);
    writeFileSync(cidFile, `${'d'.repeat(64)}\n`, 'utf8');
    const removedTargets = [];
    const owned = cleanupActualWorkerResources({
      invocationId: invA,
      containerName: 'lir-act-dddddddddddd',
      expectedContainerId: 'd'.repeat(64),
      cidFile,
      stageDir: ownedDir,
      execDocker: (args) => args[0] === 'inspect'
        ? { status: 0, stdout: `${'d'.repeat(64)} ${invA}\n` }
        : (removedTargets.push(args[2]), { status: 0, stdout: '' }),
    });
    assert.equal(owned.cleanup.containerRemoved, true);
    assert.deepEqual(removedTargets, ['d'.repeat(64)]);
    assert.equal(existsSync(cidFile), false);

    // Immutable container ID mismatch (e.g. name reused) is rejected even if label matches
    const idMismatch = cleanupActualWorkerResources({
      invocationId: invA,
      containerName: 'lir-act-dddddddddddd',
      expectedContainerId: 'd'.repeat(64),
      stageDir: otherMatchingDir,
      execDocker: () => ({ status: 0, stdout: `${'e'.repeat(64)} ${invA}\n` }),
    });
    assert.equal(idMismatch.cleanup.containerRemoved, false);
    assert.equal(idMismatch.cleanup.containerStatus, 'ownership-mismatch');

    const rmRaceCalls = [];
    const rmRace = cleanupActualWorkerResources({ invocationId: invA, containerName: 'lir-act-dddddddddddd', expectedContainerId: 'd'.repeat(64), stageDir: ownedDir,
      execDocker: (args) => { rmRaceCalls.push(args); if (args[0] === 'inspect') return { status: 0, stdout: `${'d'.repeat(64)} ${invA}\n` }; if (args[0] === 'rm') return { status: 1 }; return { status: 0, stdout: 'renamed-container\n' }; },
    });
    assert.equal(rmRace.cleanup.containerRemoved, false);
    assert.equal(rmRace.cleanup.containerStatus, 'still-present');
    assert.ok(rmRaceCalls.some((args) => args.includes(`id=${'d'.repeat(64)}`)));

    // 2. Container-already-removed race (--rm finished before inspect/rm)
    const raced = cleanupActualWorkerResources({
      invocationId: invA,
      containerName: 'lir-act-aaaaaaaaaaaa',
      stageDir: targetDir,
      execDocker: (args) => {
        seenArgs.push(args);
        if (args[0] === 'inspect') return { status: 1, stdout: '' };
        return { status: 0, stdout: '' };
      },
    });
    assert.equal(raced.cleanup.containerRemoved, true);
    assert.equal(raced.cleanup.containerStatus, 'already-removed');
    assert.equal(raced.cleanup.stagingRemoved, true);
    assert.equal(raced.cleanup.stagingStatus, 'removed');
    assert.equal(raced.cleanupFailure, null);
    assert.equal(existsSync(otherMatchingDir), true);
    assert.equal(existsSync(targetDir), false);
    assert.equal(seenArgs.every((a) => a.some((tok) => tok.includes('lir-act-aaaaaaaaaaaa'))), true);

    // 3. Docker daemon error: never claims containerRemoved: true without evidence
    const daemonErr = cleanupActualWorkerResources({
      invocationId: invA,
      containerName: 'lir-act-bbbbbbbbbbbb',
      stageDir: targetDir,
      execDocker: () => ({ status: 1, stdout: '' }),
    });
    assert.equal(daemonErr.cleanup.containerRemoved, false);
    assert.equal(daemonErr.cleanup.containerStatus, 'uncertain-daemon-error');
    assert.equal(daemonErr.cleanup.stagingRemoved, true);
    assert.equal(daemonErr.cleanupFailure, 'container-cleanup-failed');

    // 4. Simultaneous container + staging failure reports both
    const targetDir2 = mkdtempSync(join(tmpdir(), 'lir-worker-stage-'));
    writeFileSync(join(targetDir2, '.lir-invocation'), `${invA}\n`, 'utf8');
    try {
      const bothFailed = cleanupActualWorkerResources({
        invocationId: invA,
        containerName: 'lir-act-cccccccccccc',
        stageDir: targetDir2,
        execDocker: () => { throw new Error('daemon unreachable'); },
        removeStageDir: () => { throw new Error('EPERM'); },
      });
      assert.equal(bothFailed.cleanup.containerRemoved, false);
      assert.equal(bothFailed.cleanup.containerStatus, 'uncertain-daemon-error');
      assert.equal(bothFailed.cleanup.stagingRemoved, false);
      assert.equal(bothFailed.cleanupFailure, 'container-and-staging-cleanup-failed');
    } finally {
      rmSync(targetDir2, { recursive: true, force: true });
    }

    // 5. Concurrent actual-worker runs clean up independently without interfering
    if (!dockerReady) { t.skip('docker image node:22-alpine unavailable'); return; }
    const controller = createScopedController({
      budget: { maxToolCalls: 4, maxModelCalls: 4, maxWallClockMs: 15000, maxArtifactBytes: 65536 },
      scope: { runIds: ['run-v5-actual'], participantIds: ['participant-alpha-2'], evidenceIds: ['ev-act-1'] },
      handlers: {
        observe_participant: async () => ({ participantId: 'participant-alpha-2', status: 'connected', evidenceRefs: ['ev-act-1'] }),
      },
    });
    const concurrentRunner = {
      async run() {
        return {
          status: 'OK',
          response: { action: 'final', verdict: 'INCONCLUSIVE', summary: 'Concurrent test.', evidenceRefs: [], uncertainty: { reason: 'none' } },
        };
      },
    };
    const [run1, run2] = await Promise.all([
      runActualDockerWorkerIntegration({ runner: concurrentRunner, controller, runId: 'run-v5-actual', initialPrompt: 'Check 1.', allowedTools: [] }),
      runActualDockerWorkerIntegration({ runner: concurrentRunner, controller, runId: 'run-v5-actual', initialPrompt: 'Check 2.', allowedTools: [] }),
    ]);
    assert.equal(run1.cleanup?.containerRemoved, true);
    assert.equal(run1.cleanup?.stagingRemoved, true);
    assert.equal(run2.cleanup?.containerRemoved, true);
    assert.equal(run2.cleanup?.stagingRemoved, true);
    assert.equal(run1.cleanupFailure, undefined);
    assert.equal(run2.cleanupFailure, undefined);

    // 6. Non-regular .lir-invocation (directory) and id-filtered --rm race
    const { mkdirSync } = await import('node:fs');
    const dirTokenStage = mkdtempSync(join(tmpdir(), 'lir-worker-stage-'));
    mkdirSync(join(dirTokenStage, '.lir-invocation'));
    try {
      const nonFileToken = cleanupActualWorkerResources({
        invocationId: invA,
        containerName: 'lir-act-eeeeeeeeeeee',
        expectedContainerId: 'e'.repeat(64),
        stageDir: dirTokenStage,
        execDocker: (args) => args[0] === 'inspect' ? { status: 1, stdout: '' } : { status: 0, stdout: '' },
      });
      assert.equal(nonFileToken.cleanup.containerRemoved, true);
      assert.equal(nonFileToken.cleanup.containerStatus, 'already-removed');
      assert.equal(nonFileToken.cleanup.stagingRemoved, false);
      assert.equal(nonFileToken.cleanup.stagingStatus, 'ownership-mismatch');
      assert.equal(existsSync(dirTokenStage), true);
    } finally {
      rmSync(dirTokenStage, { recursive: true, force: true });
    }

    // 7. Container rename preserves immutable-ID removal; CID-file directory substitution is not unlinked
    const cidDir = join(tmpdir(), `lir-cid-${invA}.txt`);
    mkdirSync(cidDir);
    const renameStage = mkdtempSync(join(tmpdir(), 'lir-worker-stage-'));
    writeFileSync(join(renameStage, '.lir-invocation'), `${invA}\n`, 'utf8');
    const renameRmTargets = [];
    try {
      const renameRes = cleanupActualWorkerResources({
        invocationId: invA,
        containerName: 'lir-act-ffffffffffff',
        expectedContainerId: 'f'.repeat(64),
        cidFile: cidDir,
        stageDir: renameStage,
        execDocker: (args) => args[0] === 'inspect'
          ? { status: 0, stdout: `${'f'.repeat(64)} ${invA}\n` }
          : (renameRmTargets.push(args[2]), { status: 0, stdout: '' }),
      });
      assert.equal(renameRes.cleanup.containerRemoved, true);
      assert.deepEqual(renameRmTargets, ['f'.repeat(64)]);
      assert.equal(existsSync(cidDir), true);
    } finally {
      rmSync(cidDir, { recursive: true, force: true });
      rmSync(renameStage, { recursive: true, force: true });
    }
  } finally {
    rmSync(otherMatchingDir, { recursive: true, force: true });
    rmSync(targetDir, { recursive: true, force: true });
  }
});
