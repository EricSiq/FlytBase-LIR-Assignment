import { redactValue } from './artifact-store.mjs';
import { scanForLeakage } from './blind-boundary.mjs';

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
