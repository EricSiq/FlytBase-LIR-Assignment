import { spawn, spawnSync } from 'node:child_process';
import { redactValue } from './artifact-store.mjs';
import { validateBudget } from './validate.mjs';

export const MUTATING_TOOLS = new Set(['start_isolated_scenario', 'save_evidence']);

function killProcessTree(child) {
  if (!child?.pid) return;
  if (process.platform === 'win32') {
    try {
      const r = spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      if (r.status !== 0) child.kill('SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}

/**
 * Executes a tool script in a separate killable child process tree.
 * On timeout or abort, attempts process-tree termination; detached descendants or termination failures may survive.
 * Cannot roll back remote side effects already transmitted before termination.
 */
export function runKillableToolProcess({ scriptPath, input = {}, timeoutMs = 5000, signal } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('tool-cancelled'));
    const child = spawn(process.execPath, [scriptPath], {
      env: { PATH: process.env.PATH ?? '' },
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    });
    let stdout = '';
    let settled = false;
    const finishErr = (msg) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      killProcessTree(child);
      reject(new Error(msg));
    };
    const onAbort = () => finishErr('tool-cancelled');
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => finishErr('tool-timeout'), timeoutMs);

    child.stdout.on('data', (d) => {
      if (stdout.length < 65536) stdout += d.toString('utf8');
    });
    child.on('error', () => finishErr('tool-execution-failed'));
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (code !== 0) return reject(new Error('tool-execution-failed'));
      try {
        resolve(stdout ? JSON.parse(stdout) : {});
      } catch {
        reject(new Error('invalid-tool-output'));
      }
    });
    child.stdin.end(JSON.stringify(input));
  });
}

const ID_RE = /^[A-Za-z0-9._-]{1,80}$(?![\s\S])/;
export const ALLOWED_OBSERVATION_TYPES = Object.freeze(['connection', 'selected-drone', 'freshness', 'position']);
const OBSERVATION_TYPES = new Set(ALLOWED_OBSERVATION_TYPES);

const TOOL_SPECS = Object.freeze({
  list_requirements: ['scenarioId'],
  start_isolated_scenario: ['scenarioId'],
  observe_participant: ['runId', 'participantId'],
  read_redacted_window: ['runId', 'participantId', 'fromUtcMs', 'toUtcMs'],
  run_deterministic_check: ['runId', 'checkId'],
  save_evidence: ['runId', 'evidenceIds'],
  request_additional_observation: ['runId', 'participantId', 'observationType'],
  rank_observation_windows: ['runId', 'evidenceId'],
});

export const SCOPED_TOOL_NAMES = Object.freeze(Object.keys(TOOL_SPECS));
export const READ_ONLY_TOOL_SPECS = Object.freeze(
  Object.fromEntries(Object.entries(TOOL_SPECS).filter(([name]) => !MUTATING_TOOLS.has(name))),
);

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Validates tool name and arguments against testing-system/contracts/tools.v1.json.
 * Rejects unknown tools, extra keys, and non-ID strings (paths, URLs, shell commands).
 */
export function validateToolCall(toolName, args) {
  if (typeof toolName !== 'string' || !Object.hasOwn(TOOL_SPECS, toolName)) {
    return { ok: false, error: 'unknown-tool' };
  }
  const required = TOOL_SPECS[toolName];
  if (!isPlainObject(args)) return { ok: false, error: 'invalid-tool-args' };
  const keys = Object.keys(args);
  if (keys.length !== required.length || !required.every((k) => Object.hasOwn(args, k))) {
    return { ok: false, error: 'invalid-tool-args' };
  }

  for (const idKey of ['scenarioId', 'runId', 'participantId', 'checkId', 'evidenceId']) {
    if (Object.hasOwn(args, idKey) && (typeof args[idKey] !== 'string' || !ID_RE.test(args[idKey]))) {
      return { ok: false, error: `invalid-${idKey}` };
    }
  }
  if (toolName === 'read_redacted_window') {
    if (!Number.isSafeInteger(args.fromUtcMs) || args.fromUtcMs < 0
      || !Number.isSafeInteger(args.toUtcMs) || args.toUtcMs < 0) {
      return { ok: false, error: 'invalid-window-bounds' };
    }
  }
  if (toolName === 'save_evidence') {
    if (!Array.isArray(args.evidenceIds) || args.evidenceIds.length < 1 || args.evidenceIds.length > 20) {
      return { ok: false, error: 'invalid-evidence-ids' };
    }
    const seen = new Set();
    for (const id of args.evidenceIds) {
      if (typeof id !== 'string' || !ID_RE.test(id) || seen.has(id)) {
        return { ok: false, error: 'invalid-evidence-ids' };
      }
      seen.add(id);
    }
  }
  if (toolName === 'request_additional_observation' && !OBSERVATION_TYPES.has(args.observationType)) {
    return { ok: false, error: 'invalid-observation-type' };
  }
  return { ok: true };
}

/**
 * WP-5.1 scoped tool controller with runtime validation, run-scope authorization,
 * and externally enforced call, time, and artifact budgets (local fixtures/mocks only).
 * Does not establish an enforced blind boundary or call any LLM.
 */
export function createScopedController({
  budget,
  scope = {},
  handlers = {},
  allowMutatingInProcess = false,
  maxWindowMs = 60000,
  nowMs = () => Date.now(),
} = {}) {
  const validBudget = validateBudget(budget);
  if (!validBudget.ok) throw new Error(`invalid-budget:${validBudget.error}`);

  const allowedScenarios = new Set(scope.scenarioIds ?? []);
  const allowedRuns = new Set(scope.runIds ?? []);
  if (allowedRuns.size > 1) throw new Error('multi-run-scope-not-supported');
  const allowedParticipants = new Set(scope.participantIds ?? []);
  const allowedChecks = new Set(scope.checkIds ?? []);
  const allowedEvidence = new Set(scope.evidenceIds ?? []);

  const startedAtMs = nowMs();
  let cancelled = false;
  let toolCallsUsed = 0;
  let modelCallsUsed = 0;
  let artifactBytesUsed = 0;
  const trace = [];

  function checkScope(toolName, args) {
    if (args.scenarioId && !allowedScenarios.has(args.scenarioId)) return 'scenario-scope-denied';
    if (args.runId && !allowedRuns.has(args.runId)) return 'run-scope-denied';
    if (args.participantId && !allowedParticipants.has(args.participantId)) return 'participant-scope-denied';
    if (args.checkId && !allowedChecks.has(args.checkId)) return 'check-scope-denied';
    if (args.evidenceIds && args.evidenceIds.some((id) => !allowedEvidence.has(id))) return 'evidence-scope-denied';
    if (args.evidenceId && !allowedEvidence.has(args.evidenceId)) return 'evidence-scope-denied';
    if (toolName === 'read_redacted_window') {
      if (args.fromUtcMs >= args.toUtcMs) return 'window-backwards-or-empty';
      if (args.toUtcMs - args.fromUtcMs > maxWindowMs) return 'window-exceeds-cap';
      if (args.toUtcMs > nowMs()) return 'window-in-future';
    }
    return null;
  }

  function recordTrace(entry) {
    trace.push(redactValue(entry));
  }

  function consumeModelCall() {
    if (cancelled) return { ok: false, error: 'controller-cancelled' };
    if (nowMs() - startedAtMs > budget.maxWallClockMs) return { ok: false, error: 'wall-clock-budget-exhausted' };
    if (modelCallsUsed >= budget.maxModelCalls) return { ok: false, error: 'model-budget-exhausted' };
    modelCallsUsed += 1;
    return { ok: true, modelCallsUsed };
  }

  async function invoke(toolName, args, { callTimeoutMs } = {}) {
    const callStart = nowMs();
    if (cancelled) {
      recordTrace({ seq: trace.length + 1, tool: toolName, status: 'rejected', error: 'controller-cancelled' });
      return { ok: false, error: 'controller-cancelled' };
    }

    const elapsed = callStart - startedAtMs;
    if (elapsed > budget.maxWallClockMs) {
      recordTrace({ seq: trace.length + 1, tool: toolName, status: 'rejected', error: 'wall-clock-budget-exhausted' });
      return { ok: false, error: 'wall-clock-budget-exhausted' };
    }
    if (toolCallsUsed >= budget.maxToolCalls) {
      recordTrace({ seq: trace.length + 1, tool: toolName, status: 'rejected', error: 'tool-budget-exhausted' });
      return { ok: false, error: 'tool-budget-exhausted' };
    }

    const validArgs = validateToolCall(toolName, args);
    if (!validArgs.ok) {
      recordTrace({ seq: trace.length + 1, tool: toolName, status: 'rejected', error: validArgs.error });
      return { ok: false, error: validArgs.error };
    }

    const scopeErr = checkScope(toolName, args);
    if (scopeErr) {
      recordTrace({ seq: trace.length + 1, tool: toolName, status: 'denied', error: scopeErr });
      return { ok: false, error: scopeErr };
    }

    const handler = handlers[toolName];
    if (typeof handler !== 'function') {
      recordTrace({ seq: trace.length + 1, tool: toolName, status: 'blocked', error: 'tool-handler-unavailable' });
      return { ok: false, error: 'tool-handler-unavailable' };
    }
    if (MUTATING_TOOLS.has(toolName) && allowMutatingInProcess !== true) {
      recordTrace({ seq: trace.length + 1, tool: toolName, status: 'blocked', error: 'mutating-handlers-disabled-without-enforceable-boundary' });
      return { ok: false, error: 'mutating-handlers-disabled-without-enforceable-boundary' };
    }

    toolCallsUsed += 1;
    const remainingWallMs = Math.max(1, budget.maxWallClockMs - elapsed);
    const effectiveTimeoutMs = Number.isInteger(callTimeoutMs) && callTimeoutMs > 0
      ? Math.min(callTimeoutMs, remainingWallMs)
      : remainingWallMs;

    const ac = new AbortController();
    let timer = null;
    try {
      const rawOutput = await Promise.race([
        Promise.resolve().then(() => handler(args, { signal: ac.signal })),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            ac.abort('tool-timeout');
            reject(new Error('tool-timeout'));
          }, effectiveTimeoutMs);
        }),
      ]);
      if (!isPlainObject(rawOutput)) {
        recordTrace({ seq: trace.length + 1, tool: toolName, status: 'error', error: 'invalid-tool-output' });
        return { ok: false, error: 'invalid-tool-output' };
      }

      const redacted = redactValue(rawOutput);
      const bytes = Buffer.byteLength(JSON.stringify(redacted), 'utf8');
      if (artifactBytesUsed + bytes > budget.maxArtifactBytes) {
        recordTrace({ seq: trace.length + 1, tool: toolName, status: 'rejected', error: 'artifact-budget-exhausted' });
        return { ok: false, error: 'artifact-budget-exhausted' };
      }
      artifactBytesUsed += bytes;

      const durationMs = Math.max(0, nowMs() - callStart);
      recordTrace({ seq: trace.length + 1, tool: toolName, status: 'ok', durationMs, bytes });
      return { ok: true, data: redacted, bytes };
    } catch (err) {
      const code = err?.message === 'tool-timeout' ? 'tool-timeout' : 'tool-execution-failed';
      recordTrace({ seq: trace.length + 1, tool: toolName, status: 'error', error: code });
      return { ok: false, error: code };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  return {
    invoke,
    consumeModelCall,
    cancel: () => { cancelled = true; },
    getBudgets: () => ({ toolCallsUsed, modelCallsUsed, artifactBytesUsed, cancelled }),
    getTrace: () => trace.map((t) => ({ ...t })),
  };
}
