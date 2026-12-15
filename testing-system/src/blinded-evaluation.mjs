import { createRunArtifactStore, redactValue } from './artifact-store.mjs';
import { blindForInvestigator, runIsolatedInvestigatorProcess, scanForLeakage } from './blind-boundary.mjs';
import { createScopedController } from './controller.mjs';
import { createGeminiAdapter } from './gemini-adapter.mjs';
import { createGroqAdapter } from './groq-adapter.mjs';
import { runModelDirectedLoop } from './investigation-workflow.mjs';
import { createModelRunner } from './model-adapter.mjs';
import { evaluateSliceOracleCase } from './oracle-slice.mjs';
import { loadLocalEnv } from './provider-config.mjs';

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
} = {}) {
  const effectiveEnv = envPath ? loadLocalEnv(envPath, env) : env;
  const canaries = [
    ...Object.values(privateBugRecord).filter(Boolean),
    effectiveEnv.GEMINI_API_KEY,
    effectiveEnv.GROQ_API,
    effectiveEnv.GROQ_API_KEY,
  ].filter((x) => typeof x === 'string' && x.length > 0);

  const pairs = [
    { aliasId: 'case-1', evidenceRef: 'ev-1', input: healthyCase },
    { aliasId: 'case-2', evidenceRef: 'ev-2', input: defectCase },
  ];

  const lockedRuns = [];
  const detCounts = { total: 2, PASS: 0, FAIL: 0, INCONCLUSIVE: 0, BLOCKED: 0 };
  const modelCounts = { total: 2, PASS: 0, FAIL: 0, INCONCLUSIVE: 0, BLOCKED: 0 };
  let blindBoundaryCheck = null;

  for (const item of pairs) {
    const c = item.input;
    let detFinding = null;
    const ctrl = createScopedController({
      budget: { maxToolCalls: 6, maxModelCalls: 3, maxWallClockMs: 10000, maxArtifactBytes: 65536 },
      allowMutatingInProcess: false, // Mutating handlers disabled in-process without enforceable boundary.
      scope: {
        scenarioIds: ['sc-eval'],
        runIds: [item.aliasId],
        participantIds: ['part-2'],
        checkIds: ['chk-oracle'],
        evidenceIds: [item.evidenceRef],
      },
      handlers: {
        observe_participant: () => blindForInvestigator({
          runId: item.aliasId,
          connectionStatus: c.connectionStatus,
          displayedState: c.displayedState,
          displayedSeq: c.displayedSeq,
          targetSeq: c.targetSeq,
          ...(c.expectedMarkerId && Array.isArray(c.visibleMarkerIds)
            ? { expectedMarkerVisible: c.visibleMarkerIds.includes(c.expectedMarkerId) }
            : {}),
          evidenceRefs: [item.evidenceRef],
        }, { canaries }),
        run_deterministic_check: () => {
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
          });
          if (detFinding.verdict === 'PASS' && c.expectedMarkerId && Array.isArray(c.visibleMarkerIds)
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

    let modelResult;
    if (approvedForExternalCalls !== true) {
      modelResult = { status: 'BLOCKED', verdict: 'BLOCKED', reason: 'owner-approval-required-for-external-calls' };
    } else {
      const adapter = provider === 'groq'
        ? createGroqAdapter({ model, env: effectiveEnv, maxCompletionTokens: 256, fetchImpl })
        : createGeminiAdapter({ model, env: effectiveEnv, maxOutputTokens: 256, fetchImpl });
      const runner = createModelRunner({ adapter, timeoutMs: 5000, maxTraceEntries: 4 });
      modelResult = await runModelDirectedLoop({
        controller: ctrl,
        runner,
        runId: item.aliasId,
        initialPrompt: blindedPrompt,
        maxSteps: 3,
      });
    }
    modelCounts[modelResult.verdict] += 1;

    const store = artifactRootDir
      ? createRunArtifactStore({ rootDir: artifactRootDir, runId: item.aliasId, configSummary: { provider } })
      : null;
    if (store) {
      store.writeArtifact(`${item.evidenceRef}.json`, blindedPrompt, item.evidenceRef);
    }
    const finalized = store ? store.finalize({ findings: [detFinding] }) : null;
    const leakage = scanForLeakage({ blindedPrompt, modelResult, manifest: finalized?.manifest ?? null }, canaries);

    lockedRuns.push({
      aliasId: item.aliasId,
      evidenceRef: item.evidenceRef,
      deterministicVerdict: detVerdict,
      modelVerdict: modelResult.verdict,
      modelReason: modelResult.reason ?? null,
      leakageDetected: leakage.leaked,
      manifestPath: finalized?.manifestPath ?? null,
      lockedAt: finalized?.manifest?.finalizedAt ?? new Date().toISOString(),
    });
  }

  // Only AFTER findings are locked do we compare against privateBugRecord.
  const comparisons = lockedRuns.map((r) => ({
    aliasId: r.aliasId,
    expectedBug: privateBugRecord[r.aliasId] ?? null,
    deterministicVerdict: r.deterministicVerdict,
    modelVerdict: r.modelVerdict,
    deterministicCorrect: (privateBugRecord[r.aliasId] === null && r.deterministicVerdict === 'PASS')
      || (privateBugRecord[r.aliasId] !== null && r.deterministicVerdict === 'FAIL'),
  }));

  return redactValue({
    schemaVersion: 1,
    provider,
    approvedForExternalCalls: approvedForExternalCalls === true,
    blindEvaluationStatus: blindBoundaryCheck?.blindEvaluationStatus ?? 'BLOCKED',
    blindEvaluationReason: blindBoundaryCheck?.reason ?? 'os-level-process-sandbox-unavailable',
    cancellationBoundary: 'in-process-mutations-disabled-and-killable-child-process-tested',
    deterministicCounts: detCounts,
    modelCounts,
    lockedRuns,
    comparisons,
  });
}
