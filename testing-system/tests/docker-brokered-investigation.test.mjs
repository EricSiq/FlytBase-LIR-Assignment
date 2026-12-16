import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createScopedController } from '../src/controller.mjs';
import { runDockerBrokeredInvestigation } from '../src/docker-brokered-investigation.mjs';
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
    const crossIncidentRunner = {
      async run({ prompt }) {
        const parsed = JSON.parse(prompt);
        step += 1;
        if (step === 1) {
          return { status: 'OK', response: { action: 'call_tool', toolName: 'observe_participant', args: { runId: 'run-other-incident', participantId: 'part-99' } } };
        }
        assert.equal(parsed.observations[0].ok, false);
        assert.match(parsed.observations[0].error, /scope-denied/);
        return { status: 'OK', response: { action: 'final_verdict', verdict: 'INCONCLUSIVE', summary: 'Denied cross-run scope.', evidenceRefs: [], uncertainty: ['cross-run-denied'] } };
      },
    };
    const res = await runDockerBrokeredInvestigation({
      runner: crossIncidentRunner, controller, runId: 'run-v5-alpha', initialPrompt: 'x', allowedTools: ['observe_participant'], projection,
    });
    assert.equal(res.verdict, 'INCONCLUSIVE');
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
  const disallowedRunner = {
    async run({ prompt }) {
      const parsed = JSON.parse(prompt);
      disallowedStep += 1;
      if (disallowedStep === 1) {
        return { status: 'OK', response: { action: 'call_tool', toolName: 'save_evidence', args: { runId: 'run-v5-alpha', evidenceIds: ['ev-obs-1'] } } };
      }
      assert.equal(parsed.observations[0].ok, false);
      assert.equal(parsed.observations[0].error, 'tool-not-permitted-for-model');
      return { status: 'OK', response: { action: 'final_verdict', verdict: 'INCONCLUSIVE', summary: 'Disallowed tool blocked.', evidenceRefs: [], uncertainty: ['tool-blocked'] } };
    },
  };
  const disallowedRes = await runDockerBrokeredInvestigation({
    runner: disallowedRunner, controller, runId: 'run-v5-alpha', initialPrompt: 'x', allowedTools: ['observe_participant'], projection,
  });
  assert.equal(disallowedRes.verdict, 'INCONCLUSIVE');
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
  const canaryToolRunner = {
    async run({ prompt }) {
      const parsed = JSON.parse(prompt);
      canaryStep += 1;
      if (canaryStep === 1) {
        return { status: 'OK', response: { action: 'call_tool', toolName: 'observe_participant', args: { runId: 'run-v5-alpha', participantId: 'part-2' } } };
      }
      assert.equal(parsed.observations[0].ok, false);
      assert.equal(parsed.observations[0].error, 'tool-output-canary-detected');
      return { status: 'OK', response: { action: 'final_verdict', verdict: 'INCONCLUSIVE', summary: 'Tool canary blocked.', evidenceRefs: [], uncertainty: ['canary-blocked'] } };
    },
  };
  const canaryToolRes = await runDockerBrokeredInvestigation({
    runner: canaryToolRunner, controller: canaryController, runId: 'run-v5-alpha', initialPrompt: 'x', allowedTools: ['observe_participant'], projection, canaries: ['SecretToolCanary-77'],
  });
  assert.equal(canaryToolRes.verdict, 'INCONCLUSIVE');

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
