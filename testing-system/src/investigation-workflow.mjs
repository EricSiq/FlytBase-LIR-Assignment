import { scanForLeakage } from './blind-boundary.mjs';
import { createRunArtifactStore, redactValue } from './artifact-store.mjs';
import { blindForInvestigator } from './blind-boundary.mjs';
import { ALLOWED_OBSERVATION_TYPES, createScopedController, READ_ONLY_TOOL_SPECS } from './controller.mjs';
import { createGeminiAdapter } from './gemini-adapter.mjs';
import { createGroqAdapter } from './groq-adapter.mjs';
import { createModelRunner, MODEL_RESPONSE_CONTRACT } from './model-adapter.mjs';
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
    clockUncertaintyMs: 0, // Synthetic fixture uses a single invented clock.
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
    clockUncertaintyMs: 0,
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
    clockUncertaintyMs: 0,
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
            clockUncertaintyMs: c.clockUncertaintyMs ?? null,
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

export const READ_ONLY_INVESTIGATION_TOOLS = Object.freeze(
  Object.keys(READ_ONLY_TOOL_SPECS).filter((name) => name !== 'run_deterministic_check'),
);

const READ_ONLY_TOOL_DESCRIPTIONS = Object.freeze({
  list_requirements: 'Returns requirement metadata and thresholds for scenarioId.',
  observe_participant: 'Returns current participant state (connectionStatus, displayedState, displayedSeq, targetSeq, expectedMarkerVisible, expectedLatestPosition, displayedPosition, reconnected, evidenceRefs).',
  read_redacted_window: 'Returns timing and event summary in [fromUtcMs, toUtcMs] (lastUpdateUtcMs, observedAtUtcMs, ageMs, eventCount, maxEventSeq, evidenceRefs).',
  request_additional_observation: `Returns scoped observation for observationType in [${ALLOWED_OBSERVATION_TYPES.join(', ')}].`,
});

export function buildInvestigationPrompt({
  runId,
  participantId = 'part-2',
  scenarioId = 'sc-eval',
  windowBounds = null,
  availableTools = READ_ONLY_INVESTIGATION_TOOLS,
} = {}) {
  const toolContracts = Object.fromEntries(
    availableTools
      .filter((name) => Object.hasOwn(READ_ONLY_TOOL_SPECS, name))
      .map((name) => [name, READ_ONLY_TOOL_SPECS[name]]),
  );
  const toolDescriptions = Object.fromEntries(
    Object.keys(toolContracts)
      .filter((name) => Object.hasOwn(READ_ONLY_TOOL_DESCRIPTIONS, name))
      .map((name) => [name, READ_ONLY_TOOL_DESCRIPTIONS[name]]),
  );
  return {
    instructions: [
      'Investigate the scoped incident run using the available read-only tools; do not rely on or request deterministic check results.',
      'Return exactly one JSON object matching responseContract.',
      'To call a tool, set action="call_tool", verdict="INCONCLUSIVE", toolName (one of availableTools), args (exact keys from toolContracts), summary, evidenceRefs: [], and a non-empty uncertainty array.',
      'Do not repeat an identical tool call that already succeeded; if step === maxSteps, return a final verdict (PASS, FAIL, or INCONCLUSIVE) instead of calling another tool.',
      'For a final verdict of PASS or FAIL, cite only evidenceRefs returned by a successful tool call in this session.',
      'If observations are missing, contradictory, or insufficient to determine PASS or FAIL, abstain by returning verdict="INCONCLUSIVE" with a non-empty uncertainty array.',
    ].join(' '),
    responseContract: MODEL_RESPONSE_CONTRACT,
    availableTools: Object.keys(toolContracts),
    toolContracts,
    toolDescriptions,
    ...(Object.hasOwn(toolContracts, 'request_additional_observation')
      ? { allowedObservationTypes: ALLOWED_OBSERVATION_TYPES }
      : {}),
    target: {
      scenarioId,
      runId,
      participantId,
      ...(windowBounds ? { windowBounds } : {}),
    },
  };
}

function summarizeLoopMetrics(runner, history, modelCalls, startedAtMs) {
  const traces = typeof runner?.getTraces === 'function' ? runner.getTraces() : [];
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  let hasUsage = false;
  for (const t of traces) {
    if (!t?.usage || typeof t.usage !== 'object') continue;
    hasUsage = true;
    if (Number.isFinite(t.usage.promptTokens)) promptTokens += t.usage.promptTokens;
    if (Number.isFinite(t.usage.completionTokens)) completionTokens += t.usage.completionTokens;
    if (Number.isFinite(t.usage.totalTokens)) totalTokens += t.usage.totalTokens;
  }
  return {
    modelCalls,
    toolCalls: history.length,
    toolNamesUsed: history.map((h) => h.toolName),
    usedDeterministicCheck: history.some((h) => h.ok && h.toolName === 'run_deterministic_check'),
    latencyMs: Date.now() - startedAtMs,
    usage: hasUsage ? { promptTokens, completionTokens, totalTokens } : null,
  };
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
  allowedTools = null,
  maxSteps = 4,
  canaries = [],
  signal,
} = {}) {
  const startedAtMs = Date.now();
  const history = [];
  const observedEvidence = new Set();
  const allowedToolSet = Array.isArray(allowedTools) ? new Set(allowedTools) : null;
  let modelCalls = 0;

  for (let step = 1; step <= maxSteps; step += 1) {
    const prompt = redactValue({ step, maxSteps, initialPrompt, history });
    if (scanForLeakage(prompt, canaries).leaked) {
      return { status: 'BLOCKED', verdict: 'BLOCKED', reason: 'model-input-canary-detected', steps: step, history: [], ...summarizeLoopMetrics(runner, [], modelCalls, startedAtMs) };
    }
    modelCalls += 1;
    const res = await runner.run({ runId, prompt, signal, controller });
    if (res.status === 'BLOCKED') {
      return { status: 'BLOCKED', verdict: 'BLOCKED', reason: res.reason, diagnostic: res.diagnostic ?? null, steps: step, history, ...summarizeLoopMetrics(runner, history, modelCalls, startedAtMs) };
    }
    if (res.status === 'INCONCLUSIVE') {
      return { status: 'INCONCLUSIVE', verdict: 'INCONCLUSIVE', reason: res.reason, diagnostic: res.diagnostic ?? null, steps: step, history, ...summarizeLoopMetrics(runner, history, modelCalls, startedAtMs) };
    }

    const msg = res.response;
    if (msg.action === 'call_tool') {
      if (allowedToolSet && !allowedToolSet.has(msg.toolName)) {
        history.push({ step, toolName: msg.toolName, ok: false, error: 'tool-not-permitted-for-model', data: null });
        return { status: 'INCONCLUSIVE', verdict: 'INCONCLUSIVE', reason: 'tool-not-permitted-for-model', steps: step, history, ...summarizeLoopMetrics(runner, history, modelCalls, startedAtMs) };
      }
      const toolOut = await controller.invoke(msg.toolName, msg.args);
      history.push({ step, toolName: msg.toolName, ok: toolOut.ok, error: toolOut.error ?? null, data: toolOut.data ?? null });
      if (!toolOut.ok) {
        return { status: 'INCONCLUSIVE', verdict: 'INCONCLUSIVE', reason: toolOut.error, steps: step, history, ...summarizeLoopMetrics(runner, history, modelCalls, startedAtMs) };
      }
      if (Array.isArray(toolOut.data?.evidenceRefs)) {
        for (const ref of toolOut.data.evidenceRefs) if (typeof ref === 'string') observedEvidence.add(ref);
      }
      continue;
    }

    if ((msg.verdict === 'PASS' || msg.verdict === 'FAIL')
      && (!Array.isArray(msg.evidenceRefs) || msg.evidenceRefs.length === 0
        || msg.evidenceRefs.some((ref) => !observedEvidence.has(ref)))) {
      return { status: 'INCONCLUSIVE', verdict: 'INCONCLUSIVE', reason: 'unverified-evidence-references', steps: step, history, ...summarizeLoopMetrics(runner, history, modelCalls, startedAtMs) };
    }

    return {
      status: 'OK',
      verdict: msg.verdict,
      summary: msg.summary,
      evidenceRefs: msg.evidenceRefs,
      uncertainty: msg.uncertainty,
      steps: step,
      history,
      ...summarizeLoopMetrics(runner, history, modelCalls, startedAtMs),
    };
  }

  return { status: 'INCONCLUSIVE', verdict: 'INCONCLUSIVE', reason: 'max-investigation-steps-exhausted', steps: maxSteps, history, ...summarizeLoopMetrics(runner, history, modelCalls, startedAtMs) };
}
