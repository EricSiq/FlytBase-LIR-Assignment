import { createRunArtifactStore, redactValue } from './artifact-store.mjs';
import { blindForInvestigator } from './blind-boundary.mjs';
import { createScopedController } from './controller.mjs';
import { createGeminiAdapter } from './gemini-adapter.mjs';
import { createGroqAdapter } from './groq-adapter.mjs';
import { createModelRunner } from './model-adapter.mjs';
import { evaluateSliceOracleCase } from './oracle-slice.mjs';

export const DEFAULT_SYNTHETIC_CASES = Object.freeze([
  Object.freeze({
    caseId: 'healthy-connected-live',
    scenarioId: 'sc-slice-healthy',
    runId: 'run-synth-healthy-1',
    participantId: 'part-2',
    checkId: 'chk-slice-oracle',
    evidenceId: 'ev-healthy-1',
    defectMode: null,
    targetSeq: 3,
    displayedSeq: 3,
    connectionStatus: 'connected',
    displayedState: 'live',
    lastUpdateUtcMs: 10000,
    observedAtUtcMs: 12000,
    events: [{ seq: 1 }, { seq: 3 }],
  }),
  Object.freeze({
    caseId: 'defect-stale-as-live',
    scenarioId: 'sc-slice-defect-stale',
    runId: 'run-synth-defect-1',
    participantId: 'part-2',
    checkId: 'chk-slice-oracle',
    evidenceId: 'ev-defect-stale-1',
    defectMode: 'stale-as-live',
    targetSeq: 4,
    displayedSeq: 4,
    connectionStatus: 'disconnected',
    displayedState: 'live',
    lastUpdateUtcMs: 10000,
    observedAtUtcMs: 28000,
    events: [{ seq: 1 }, { seq: 4 }],
  }),
  Object.freeze({
    caseId: 'defect-replay-behind',
    scenarioId: 'sc-slice-defect-replay',
    runId: 'run-synth-defect-2',
    participantId: 'part-2',
    checkId: 'chk-slice-oracle',
    evidenceId: 'ev-defect-replay-1',
    defectMode: 'replay-regression',
    targetSeq: 5,
    displayedSeq: 3,
    connectionStatus: 'connected',
    displayedState: 'live',
    lastUpdateUtcMs: 10000,
    observedAtUtcMs: 12000,
    events: [{ seq: 1 }, { seq: 5 }],
  }),
]);

function selectExplicitAdapter({ provider, model, env, maxTokens, timeoutMs, fetchImpl }) {
  if (provider === 'gemini') {
    return createGeminiAdapter({ model, env, maxOutputTokens: maxTokens, timeoutMs, fetchImpl });
  }
  if (provider === 'groq') {
    return createGroqAdapter({ model, env, maxCompletionTokens: maxTokens, timeoutMs, fetchImpl });
  }
  return { provider: provider || 'unconfigured', model: model || 'unconfigured', available: false, unavailableReason: 'unsupported-provider' };
}

/**
 * Runs isolated synthetic healthy and switchable-defect cases through the scoped controller,
 * deterministic oracle, bounded artifact store, and an explicit provider adapter.
 * Keeps blind-evaluation BLOCKED until separate-process boundary & leakage tests pass.
 */
export async function runScopedInvestigationWorkflow({
  provider,
  model,
  cases = DEFAULT_SYNTHETIC_CASES,
  approvedForExternalCalls = false,
  env = process.env,
  budget = { maxToolCalls: 10, maxModelCalls: 1, maxWallClockMs: 10000, maxArtifactBytes: 65536 },
  maxTokens = 256,
  timeoutMs = 5000,
  fetchImpl = fetch,
  artifactRootDir = null,
} = {}) {
  const caseResults = [];
  const detCounts = { total: cases.length, PASS: 0, FAIL: 0, INCONCLUSIVE: 0, BLOCKED: 0 };
  const provCounts = {
    total: cases.length,
    ok: 0,
    PASS: 0,
    FAIL: 0,
    abstentions: 0,
    blocked: 0,
    errors: 0,
    agreesWithDeterministic: 0,
  };

  for (const [idx, c] of cases.entries()) {
    const store = artifactRootDir
      ? createRunArtifactStore({ rootDir: artifactRootDir, runId: c.runId, configSummary: { provider, caseId: c.caseId } })
      : null;

    let deterministicFinding = null;
    const ctrl = createScopedController({
      budget,
      allowMutatingInProcess: true,
      scope: {
        scenarioIds: [c.scenarioId],
        runIds: [c.runId],
        participantIds: [c.participantId],
        checkIds: [c.checkId],
        evidenceIds: [c.evidenceId],
      },
      handlers: {
        observe_participant: () => ({
          runId: c.runId,
          participantId: c.participantId,
          connectionStatus: c.connectionStatus,
          displayedState: c.displayedState,
          displayedSeq: c.displayedSeq,
          targetSeq: c.targetSeq,
        }),
        run_deterministic_check: () => {
          deterministicFinding = evaluateSliceOracleCase({
            findingId: `f-det-${c.caseId}`,
            scenarioId: c.scenarioId,
            runId: c.runId,
            observedAtIso: new Date().toISOString(),
            evidenceRef: c.evidenceId,
            events: c.events,
            targetSeq: c.targetSeq,
            displayedState: c.displayedState,
            displayedSeq: c.displayedSeq,
            lastUpdateUtcMs: c.lastUpdateUtcMs,
            observedAtUtcMs: c.observedAtUtcMs,
            connectionStatus: c.connectionStatus,
          });
          return { verdict: deterministicFinding.verdict, evidenceRefs: deterministicFinding.evidenceRefs };
        },
        save_evidence: ({ evidenceIds }) => ({ saved: evidenceIds }),
      },
    });

    const obsRes = await ctrl.invoke('observe_participant', { runId: c.runId, participantId: c.participantId });
    const chkRes = await ctrl.invoke('run_deterministic_check', { runId: c.runId, checkId: c.checkId });
    await ctrl.invoke('save_evidence', { runId: c.runId, evidenceIds: [c.evidenceId] });

    if (deterministicFinding) detCounts[deterministicFinding.verdict] += 1;
    if (store && obsRes.ok) {
      store.writeArtifact(`${c.evidenceId}.json`, obsRes.data, c.evidenceId);
    }

    let modelOutcome;
    if (approvedForExternalCalls !== true) {
      modelOutcome = {
        status: 'BLOCKED',
        verdict: 'BLOCKED',
        reason: 'owner-approval-required-for-external-calls',
        usage: null,
      };
      provCounts.blocked += 1;
    } else {
      const adapter = selectExplicitAdapter({ provider, model, env, maxTokens, timeoutMs, fetchImpl });
      const runner = createModelRunner({ adapter, timeoutMs, maxTraceEntries: 4 });
      const aliasRunId = `case-${idx + 1}`;
      const aliasEvidenceId = `ev-${idx + 1}`;
      const prompt = blindForInvestigator({
        caseId: aliasRunId,
        evidenceId: aliasEvidenceId,
        observation: obsRes.ok ? obsRes.data : null,
        instruction: `Return JSON with verdict (PASS|FAIL|INCONCLUSIVE|BLOCKED), summary, evidenceRefs (including "${aliasEvidenceId}"), and uncertainty.`,
      }, {
        idAliases: { [c.runId]: aliasRunId, [c.caseId]: aliasRunId, [c.evidenceId]: aliasEvidenceId },
      });
      const res = await runner.run({ runId: aliasRunId, prompt, controller: ctrl });
      const trace = runner.getTraces()[0] ?? null;

      if (res.status === 'BLOCKED') {
        provCounts.blocked += 1;
        modelOutcome = { status: 'BLOCKED', verdict: 'BLOCKED', reason: res.reason, usage: null };
      } else if (res.status === 'INCONCLUSIVE') {
        provCounts.abstentions += 1;
        provCounts.errors += 1;
        modelOutcome = { status: 'INCONCLUSIVE', verdict: 'INCONCLUSIVE', reason: res.reason, usage: trace?.usage ?? null };
      } else {
        provCounts.ok += 1;
        const mv = res.response.verdict;
        if (mv === 'PASS') provCounts.PASS += 1;
        else if (mv === 'FAIL') provCounts.FAIL += 1;
        else if (mv === 'INCONCLUSIVE') provCounts.abstentions += 1;
        else if (mv === 'BLOCKED') provCounts.blocked += 1;

        if (deterministicFinding && mv === deterministicFinding.verdict) {
          provCounts.agreesWithDeterministic += 1;
        }
        modelOutcome = {
          status: 'OK',
          verdict: mv,
          reason: res.response.uncertainty?.[0] ?? null,
          usage: trace?.usage ?? null,
        };
      }
    }

    const manifest = store
      ? store.finalize({ findings: deterministicFinding ? [deterministicFinding] : [] })
      : null;

    caseResults.push({
      caseId: c.caseId,
      runId: c.runId,
      defectMode: c.defectMode,
      evidenceId: c.evidenceId,
      deterministicVerdict: deterministicFinding?.verdict ?? (chkRes.ok ? 'UNKNOWN' : 'INCONCLUSIVE'),
      modelOutcome,
      budgetsUsed: ctrl.getBudgets(),
      manifestPath: manifest?.manifestPath ?? null,
    });
  }

  return redactValue({
    schemaVersion: 1,
    provider: provider || 'unconfigured',
    blindEvaluationStatus: 'BLOCKED',
    blindEvaluationReason: 'os-level-process-sandbox-unavailable',
    deterministicCounts: detCounts,
    providerCounts: provCounts,
    caseResults,
  });
}

/**
 * Bounded model-directed investigation loop using the scoped controller and model runner.
 * Missing/insufficient evidence, invalid tool calls, or exhausted budgets yield INCONCLUSIVE/BLOCKED.
 */
export async function runModelDirectedLoop({
  controller,
  runner,
  runId,
  initialPrompt,
  maxSteps = 4,
  signal,
} = {}) {
  const history = [];
  for (let step = 1; step <= maxSteps; step += 1) {
    const prompt = redactValue({ step, maxSteps, initialPrompt, history });
    const res = await runner.run({ runId, prompt, signal, controller });
    if (res.status === 'BLOCKED') {
      return { status: 'BLOCKED', verdict: 'BLOCKED', reason: res.reason, steps: step, history };
    }
    if (res.status === 'INCONCLUSIVE') {
      return { status: 'INCONCLUSIVE', verdict: 'INCONCLUSIVE', reason: res.reason, steps: step, history };
    }

    const msg = res.response;
    if (msg.action === 'call_tool') {
      const toolOut = await controller.invoke(msg.toolName, msg.args);
      history.push({ step, toolName: msg.toolName, ok: toolOut.ok, error: toolOut.error ?? null, data: toolOut.data ?? null });
      if (!toolOut.ok) {
        return { status: 'INCONCLUSIVE', verdict: 'INCONCLUSIVE', reason: toolOut.error, steps: step, history };
      }
      continue;
    }

    return {
      status: 'OK',
      verdict: msg.verdict,
      summary: msg.summary,
      evidenceRefs: msg.evidenceRefs,
      uncertainty: msg.uncertainty,
      steps: step,
      history,
    };
  }

  return { status: 'INCONCLUSIVE', verdict: 'INCONCLUSIVE', reason: 'max-investigation-steps-exhausted', steps: maxSteps, history };
}
