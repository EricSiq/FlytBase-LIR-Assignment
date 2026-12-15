import { createRunArtifactStore, redactValue } from './artifact-store.mjs';
import { blindForInvestigator, runIsolatedInvestigatorProcess, scanForLeakage } from './blind-boundary.mjs';
import { createScopedController } from './controller.mjs';
import { createGeminiAdapter } from './gemini-adapter.mjs';
import { createGroqAdapter } from './groq-adapter.mjs';
import { buildInvestigationPrompt, READ_ONLY_INVESTIGATION_TOOLS } from './investigation-workflow.mjs';
import { runBrokeredInvestigation } from './brokered-investigation.mjs';
import { createModelRunner } from './model-adapter.mjs';
import { evaluateOlderPositionCase, evaluateSliceOracleCase } from './oracle-slice.mjs';
import { loadLocalEnv, PROVIDER_DEFAULTS } from './provider-config.mjs';
import { randomInt } from 'node:crypto';

/**
 * Integrates real browser/service evidence with the bounded model-directed loop,
 * locks findings via manifest.json before comparing with the private bug record,
 * and keeps blind evaluation BLOCKED where OS-level process sandboxing is unavailable.
 */
export async function evaluateHealthyDefectPair({
  healthyCase,
  defectCase,
  privateBugRecord = { 'case-1': null, 'case-2': 'stale-as-live' },
  provider = 'gemini',
  model,
  approvedForExternalCalls = false,
  env = process.env,
  envPath = '.env',
  fetchImpl = fetch,
  artifactRootDir,
  randomCaseOrder = () => randomInt(2),
} = {}) {
  if (!['gemini', 'groq'].includes(provider)) throw new Error('unsupported-provider');
  if (typeof artifactRootDir !== 'string' || !artifactRootDir.trim()) throw new Error('artifact-root-required');
  const effectiveEnv = approvedForExternalCalls === true && envPath ? loadLocalEnv(envPath, env) : env;
  const canaries = [
    ...Object.values(privateBugRecord).filter(Boolean),
    effectiveEnv.GEMINI_API_KEY,
    effectiveEnv.GROQ_API,
    effectiveEnv.GROQ_API_KEY,
  ].filter((x) => typeof x === 'string' && x.length > 0);

  // Input record keys describe the supplied healthy and defect cases, not their
  // eventual aliases. Keep the permutation and expected outcomes in the parent.
  const order = randomCaseOrder();
  if (order !== 0 && order !== 1) throw new Error('invalid-case-order');
  const inputs = [
    { input: healthyCase, expectedBug: privateBugRecord['case-1'] },
    { input: defectCase, expectedBug: privateBugRecord['case-2'] },
  ];
  if (inputs[0].expectedBug !== null || typeof inputs[1].expectedBug !== 'string' || !inputs[1].expectedBug) throw new Error('invalid-private-bug-record');
  if (order === 1) inputs.reverse();
  const pairs = inputs.map((entry, index) => ({ ...entry, aliasId: `case-${index + 1}`, evidenceRef: `ev-${index + 1}` }));
  const expectedByAlias = new Map(pairs.map((item) => [item.aliasId, item.expectedBug]));

  const lockedRuns = [];
  const detCounts = { total: 2, PASS: 0, FAIL: 0, INCONCLUSIVE: 0, BLOCKED: 0 };
  const modelCounts = { total: 2, PASS: 0, FAIL: 0, INCONCLUSIVE: 0, BLOCKED: 0 };
  const modelMetrics = {
    abstentions: 0,
    totalModelCalls: 0,
    totalToolCalls: 0,
    usedDeterministicCheckCount: 0,
  };
  let blindBoundaryCheck = null;

  for (const item of pairs) {
    const c = item.input;
    let detFinding = null;
    const ctrl = createScopedController({
      budget: { maxToolCalls: 8, maxModelCalls: 5, maxWallClockMs: 20000, maxArtifactBytes: 65536 },
      allowMutatingInProcess: false, // Mutating handlers disabled in-process without enforceable boundary.
      scope: {
        scenarioIds: ['sc-eval'],
        runIds: [item.aliasId],
        participantIds: ['part-2'],
        checkIds: ['chk-oracle'],
        evidenceIds: [item.evidenceRef],
      },
      handlers: {
        list_requirements: () => blindForInvestigator({
          scenarioId: 'sc-eval',
          requirements: c.scenarioKind === 'older-position'
            ? ['after-reconnect-displayed-position-matches-latest-source-position', 'reconnect-must-be-observed']
            : ['shared-marker-visible-across-participants', 'sequence-monotonic-no-replay-regression', 'freshness-honest-after-disconnect-and-reconnect'],
          freshnessThresholdsMs: { liveMaxAgeMs: 5000, delayedMaxAgeMs: 15000 },
          evidenceRefs: [],
        }, { canaries }),
        observe_participant: () => blindForInvestigator({
          runId: item.aliasId,
          participantId: 'part-2',
          connectionStatus: c.connectionStatus,
          displayedState: c.displayedState,
          displayedSeq: c.displayedSeq,
          targetSeq: c.targetSeq,
          ...(c.expectedLatestPosition ? { expectedLatestPosition: c.expectedLatestPosition } : {}),
          ...(c.displayedPosition ? { displayedPosition: c.displayedPosition } : {}),
          ...(typeof c.reconnected === 'boolean' ? { reconnected: c.reconnected } : {}),
          ...(c.expectedMarkerId && Array.isArray(c.visibleMarkerIds)
            ? { expectedMarkerVisible: c.visibleMarkerIds.includes(c.expectedMarkerId) }
            : {}),
          evidenceRefs: [item.evidenceRef],
        }, { canaries }),
        read_redacted_window: ({ fromUtcMs, toUtcMs }) => blindForInvestigator({
          runId: item.aliasId,
          participantId: 'part-2',
          fromUtcMs,
          toUtcMs,
          lastUpdateUtcMs: c.lastUpdateUtcMs ?? null,
          observedAtUtcMs: c.observedAtUtcMs ?? null,
          ageMs: Number.isFinite(c.observedAtUtcMs) && Number.isFinite(c.lastUpdateUtcMs)
            ? c.observedAtUtcMs - c.lastUpdateUtcMs
            : null,
          eventCount: Array.isArray(c.events) ? c.events.length : 0,
          maxEventSeq: Array.isArray(c.events) && c.events.length
            ? Math.max(...c.events.map((e) => e?.seq ?? 0))
            : null,
          evidenceRefs: [item.evidenceRef],
        }, { canaries }),
        request_additional_observation: ({ observationType }) => {
          if (observationType === 'connection') {
            return blindForInvestigator({ runId: item.aliasId, observationType, available: true, connectionStatus: c.connectionStatus, evidenceRefs: [item.evidenceRef] }, { canaries });
          }
          if (observationType === 'freshness') {
            return blindForInvestigator({ runId: item.aliasId, observationType, available: true, displayedState: c.displayedState, lastUpdateUtcMs: c.lastUpdateUtcMs ?? null, observedAtUtcMs: c.observedAtUtcMs ?? null, evidenceRefs: [item.evidenceRef] }, { canaries });
          }
          if (observationType === 'position') {
            return blindForInvestigator({
              runId: item.aliasId,
              observationType,
              available: true,
              displayedSeq: c.displayedSeq,
              targetSeq: c.targetSeq,
              ...(c.expectedLatestPosition ? { expectedLatestPosition: c.expectedLatestPosition } : {}),
              ...(c.displayedPosition ? { displayedPosition: c.displayedPosition } : {}),
              ...(typeof c.reconnected === 'boolean' ? { reconnected: c.reconnected } : {}),
              evidenceRefs: [item.evidenceRef],
            }, { canaries });
          }
          return blindForInvestigator({ runId: item.aliasId, observationType, available: false, reason: 'observation-not-recorded', evidenceRefs: [] }, { canaries });
        },
        run_deterministic_check: () => {
          if (c.scenarioKind === 'older-position') {
            detFinding = evaluateOlderPositionCase({
              findingId: `f-${item.aliasId}`,
              scenarioId: 'sc-eval',
              runId: item.aliasId,
              observedAtIso: new Date().toISOString(),
              evidenceRef: item.evidenceRef,
              expectedLatestPosition: c.expectedLatestPosition,
              displayedPosition: c.displayedPosition,
              reconnected: c.reconnected,
            });
            return { verdict: detFinding.verdict, evidenceRefs: detFinding.evidenceRefs, uncertainty: detFinding.uncertainty };
          }
          detFinding = evaluateSliceOracleCase({
            findingId: `f-${item.aliasId}`,
            scenarioId: 'sc-eval',
            runId: item.aliasId,
            observedAtIso: new Date().toISOString(),
            evidenceRef: item.evidenceRef,
            events: c.events,
            targetSeq: c.targetSeq,
            displayedState: c.displayedState,
            displayedSeq: c.displayedSeq,
            lastUpdateUtcMs: c.lastUpdateUtcMs,
            observedAtUtcMs: c.observedAtUtcMs,
            connectionStatus: c.connectionStatus,
            clockUncertaintyMs: c.clockUncertaintyMs ?? null,
          });
          if (detFinding.verdict === 'PASS' && c.scenarioKind === 'marker'
            && (typeof c.expectedMarkerId !== 'string' || !c.expectedMarkerId || !Array.isArray(c.visibleMarkerIds)
              || !c.visibleMarkerIds.every((id) => typeof id === 'string'))) {
            detFinding = { ...detFinding, verdict: 'INCONCLUSIVE', uncertainty: ['missing-marker-evidence'] };
          } else if (detFinding.verdict === 'PASS' && c.scenarioKind === 'marker'
            && !c.visibleMarkerIds.includes(c.expectedMarkerId)) {
            detFinding = { ...detFinding, verdict: 'FAIL', uncertainty: ['marker-missing-in-browser-B'] };
          }
          return { verdict: detFinding.verdict, evidenceRefs: detFinding.evidenceRefs, uncertainty: detFinding.uncertainty };
        },
      },
    });

    const detCheck = await ctrl.invoke('run_deterministic_check', { runId: item.aliasId, checkId: 'chk-oracle' });
    const detVerdict = detCheck.ok && detFinding ? detFinding.verdict : 'INCONCLUSIVE';
    detCounts[detVerdict] += 1;

    const blindedPrompt = blindForInvestigator({
      runId: item.aliasId,
      evidenceRef: item.evidenceRef,
      observation: {
        connectionStatus: c.connectionStatus,
        displayedState: c.displayedState,
        displayedSeq: c.displayedSeq,
        targetSeq: c.targetSeq,
        ...(c.expectedMarkerId && Array.isArray(c.visibleMarkerIds)
          ? { expectedMarkerVisible: c.visibleMarkerIds.includes(c.expectedMarkerId) }
          : {}),
      },
    }, { canaries });

    if (!blindBoundaryCheck) {
      blindBoundaryCheck = await runIsolatedInvestigatorProcess({ blindedInput: blindedPrompt, canaries });
    }

    const windowBounds = Number.isFinite(c.lastUpdateUtcMs) && Number.isFinite(c.observedAtUtcMs) && c.observedAtUtcMs > c.lastUpdateUtcMs
      ? { fromUtcMs: Math.max(0, c.lastUpdateUtcMs), toUtcMs: c.observedAtUtcMs }
      : { fromUtcMs: 0, toUtcMs: 60000 };
    const initialPrompt = blindForInvestigator(
      buildInvestigationPrompt({
        runId: item.aliasId,
        participantId: 'part-2',
        scenarioId: 'sc-eval',
        windowBounds,
        availableTools: READ_ONLY_INVESTIGATION_TOOLS,
      }),
      { canaries },
    );

    let modelResult;
    if (approvedForExternalCalls !== true) {
      modelResult = {
        status: 'BLOCKED',
        verdict: 'BLOCKED',
        reason: 'owner-approval-required-for-external-calls',
        modelCalls: 0,
        toolCalls: 0,
        toolNamesUsed: [],
        usedDeterministicCheck: false,
        latencyMs: 0,
        usage: null,
      };
    } else {
      const adapter = provider === 'groq'
        ? createGroqAdapter({ model, env: effectiveEnv, maxCompletionTokens: 512, fetchImpl })
        : createGeminiAdapter({ model, env: effectiveEnv, maxOutputTokens: 256, fetchImpl });
      const runner = createModelRunner({ adapter, timeoutMs: 8000, maxTraceEntries: 6 });
      modelResult = await runBrokeredInvestigation({
        controller: ctrl,
        runner,
        runId: item.aliasId,
        initialPrompt,
        allowedTools: READ_ONLY_INVESTIGATION_TOOLS,
        maxSteps: 5,
        timeoutMs: 60000,
        canaries,
      });
    }
    modelCounts[modelResult.verdict] += 1;
    if (modelResult.verdict === 'INCONCLUSIVE') modelMetrics.abstentions += 1;
    modelMetrics.totalModelCalls += modelResult.modelCalls ?? 0;
    modelMetrics.totalToolCalls += modelResult.toolCalls ?? 0;
    if (modelResult.usedDeterministicCheck) modelMetrics.usedDeterministicCheckCount += 1;

    const store = createRunArtifactStore({ rootDir: artifactRootDir, runId: item.aliasId, configSummary: { provider, model: model ?? (provider === 'groq' ? effectiveEnv.TESTING_GROQ_MODEL : effectiveEnv.TESTING_GEMINI_MODEL) ?? PROVIDER_DEFAULTS[provider].model } });
    const evidence = blindForInvestigator({
      runId: item.aliasId, connectionStatus: c.connectionStatus, displayedState: c.displayedState,
      displayedSeq: c.displayedSeq, targetSeq: c.targetSeq, events: c.events,
      lastUpdateUtcMs: c.lastUpdateUtcMs, observedAtUtcMs: c.observedAtUtcMs,
      expectedMarkerId: c.expectedMarkerId, visibleMarkerIds: c.visibleMarkerIds,
      expectedLatestPosition: c.expectedLatestPosition, displayedPosition: c.displayedPosition,
      reconnected: c.reconnected,
      clockUncertaintyMs: c.clockUncertaintyMs ?? null,
    }, { canaries });
    store.writeArtifact(`${item.evidenceRef}.json`, evidence, item.evidenceRef);
    // Preserve the full rule, reproduction steps and reasons, not just its hash.
    store.writeArtifact('deterministic-finding.json', detFinding, 'det-finding');
    // Store the complete sanitized model outcome before finalizing the manifest.
    store.writeArtifact('model-result.json', blindForInvestigator(modelResult, { canaries }), 'model-result');
    const finalized = store.finalize({ findings: [detFinding] });
    const leakage = scanForLeakage({ blindedPrompt, initialPrompt, evidence, modelResult, manifest: finalized.manifest }, canaries);

    lockedRuns.push({
      aliasId: item.aliasId,
      evidenceRef: item.evidenceRef,
      deterministicVerdict: detVerdict,
      deterministicReasons: detFinding.uncertainty,
      modelVerdict: modelResult.verdict,
      modelReason: modelResult.reason ?? null,
      modelDiagnostic: modelResult.diagnostic ?? null,
      abstained: modelResult.verdict === 'INCONCLUSIVE',
      modelCalls: modelResult.modelCalls ?? 0,
      toolCalls: modelResult.toolCalls ?? 0,
      toolNamesUsed: modelResult.toolNamesUsed ?? [],
      usedDeterministicCheck: Boolean(modelResult.usedDeterministicCheck),
      latencyMs: modelResult.latencyMs ?? 0,
      usage: modelResult.usage ?? null,
      evidenceRefs: modelResult.evidenceRefs ?? [],
      leakageDetected: leakage.leaked,
      manifestPath: finalized.manifestPath,
      lockedAt: finalized.manifest.finalizedAt,
    });
  }

  // Only AFTER findings are locked do we compare against privateBugRecord.
  const comparisons = lockedRuns.map((r) => ({
    aliasId: r.aliasId,
    expectedBug: expectedByAlias.get(r.aliasId),
    deterministicVerdict: r.deterministicVerdict,
    modelVerdict: r.modelVerdict,
    modelUsedDeterministicCheck: r.usedDeterministicCheck,
    agreesWithDeterministic: ['PASS', 'FAIL'].includes(r.deterministicVerdict) && ['PASS', 'FAIL'].includes(r.modelVerdict)
      ? r.deterministicVerdict === r.modelVerdict : null,
    deterministicCorrect: ['PASS', 'FAIL'].includes(r.deterministicVerdict)
      ? (expectedByAlias.get(r.aliasId) === null && r.deterministicVerdict === 'PASS')
        || (expectedByAlias.get(r.aliasId) !== null && r.deterministicVerdict === 'FAIL')
      : null,
  }));

  return redactValue({
    schemaVersion: 1,
    provider,
    approvedForExternalCalls: approvedForExternalCalls === true,
    blindEvaluationStatus: blindBoundaryCheck?.blindEvaluationStatus ?? 'BLOCKED',
    blindEvaluationReason: blindBoundaryCheck?.reason ?? 'os-level-process-sandbox-unavailable',
    cancellationBoundary: 'in-process-mutations-disabled-process-tree-termination-best-effort',
    deterministicCounts: detCounts,
    modelCounts,
    modelMetrics,
    lockedRuns,
    comparisons,
  });
}
