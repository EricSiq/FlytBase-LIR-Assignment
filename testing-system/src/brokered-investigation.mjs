import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanForLeakage } from './blind-boundary.mjs';

const SRC = dirname(fileURLToPath(import.meta.url));
const SHARED = resolve(SRC, '../../shared-contracts/src');
const WORKER = join(SRC, 'brokered-investigator-worker.mjs');
const MAX_BYTES = 65536;
const VERDICTS = new Set(['PASS', 'FAIL', 'INCONCLUSIVE', 'BLOCKED']);

export function supportsNetworkRestriction(flags = process.allowedNodeEnvironmentFlags) {
  return flags.has('--allow-net');
}

/** Brokered actual investigator loop. Same-user Node permissions are not OS isolation. */
export function runBrokeredInvestigation({ runner, controller, runId, initialPrompt, allowedTools, canaries = [], maxSteps = 5, timeoutMs = 20000 } = {}) {
  const blocked = (reason) => ({ status: 'BLOCKED', verdict: 'BLOCKED', reason, modelCalls: 0, toolCalls: 0, toolNamesUsed: [], usedDeterministicCheck: false, usage: null, latencyMs: 0 });
  if (!runner || !controller || typeof runId !== 'string' || !Array.isArray(allowedTools) || !Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 20 || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000) return Promise.resolve(blocked('invalid-broker-configuration'));
  // Older permission models do not restrict sockets at all. Do not run the
  // investigator under a misleadingly restricted configuration.
  if (!supportsNetworkRestriction()) return Promise.resolve(blocked('node-network-permission-unavailable'));
  if (scanForLeakage(initialPrompt, canaries).leaked) return Promise.resolve(blocked('model-input-canary-detected'));
  const allowed = new Set(allowedTools);
  const observedRefs = new Set();
  const abort = new AbortController();
  return new Promise((resolveResult) => {
    const child = spawn(process.execPath, ['--permission', `--allow-fs-read=${SRC}`, `--allow-fs-read=${SHARED}`, WORKER], {
      env: { PATH: process.env.PATH ?? '' }, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true,
    });
    let done = false;
    let busy = false;
    let requests = 0;
    let lastModelResponse = null;
    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      abort.abort();
      if (child.connected) child.disconnect();
      if (child.exitCode === null && child.signalCode === null) child.kill();
      resolveResult(result);
    };
    const timer = setTimeout(() => finish(blocked('investigator-timeout')), timeoutMs);
    child.once('error', () => finish(blocked('investigator-spawn-error')));
    child.once('exit', () => finish(blocked('investigator-exited-without-result')));
    child.on('message', async (message) => {
      if (done) return;
      let bytes;
      try { bytes = Buffer.byteLength(JSON.stringify(message)); } catch { finish(blocked('invalid-investigator-message')); return; }
      if (bytes > MAX_BYTES || !message || typeof message !== 'object') { finish(blocked('invalid-investigator-message')); return; }
      if (message.type === 'result') {
        const result = message.result;
        if (!result || !VERDICTS.has(result.verdict) || scanForLeakage(result, canaries).leaked
          || ((result.verdict === 'PASS' || result.verdict === 'FAIL') && (!lastModelResponse || lastModelResponse.action === 'call_tool'
            || result.verdict !== lastModelResponse.verdict || result.summary !== lastModelResponse.summary
            || JSON.stringify(result.evidenceRefs) !== JSON.stringify(lastModelResponse.evidenceRefs)
            || JSON.stringify(result.uncertainty) !== JSON.stringify(lastModelResponse.uncertainty)
            || !Array.isArray(result.evidenceRefs) || !result.evidenceRefs.length || result.evidenceRefs.some((id) => !observedRefs.has(id))))) {
          finish(blocked('invalid-investigator-result')); return;
        }
        finish(result); return;
      }
      if (message.type !== 'model' && message.type !== 'tool') { finish(blocked('invalid-investigator-message')); return; }
      requests += 1;
      if (busy || requests > maxSteps * 2 || !Number.isSafeInteger(message.id) || message.id < 1) { finish(blocked('investigator-request-limit')); return; }
      busy = true;
      let result;
      try {
        if (message.type === 'model') {
          if (message.runId !== runId || scanForLeakage(message.prompt, canaries).leaked) result = { status: 'BLOCKED', reason: 'model-input-canary-or-scope-denied' };
          else result = await runner.run({ runId, prompt: message.prompt, signal: abort.signal, controller });
          lastModelResponse = result.status === 'OK' ? result.response : null;
        } else if (!allowed.has(message.toolName)) {
          result = { ok: false, error: 'tool-not-permitted-for-model' };
        } else {
          result = await controller.invoke(message.toolName, message.args);
          if (result.ok && scanForLeakage(result.data, canaries).leaked) result = { ok: false, error: 'tool-output-canary-detected' };
          if (result.ok && Array.isArray(result.data?.evidenceRefs)) for (const ref of result.data.evidenceRefs) if (typeof ref === 'string') observedRefs.add(ref);
        }
        if (scanForLeakage(result, canaries).leaked) result = message.type === 'model' ? { status: 'BLOCKED', reason: 'model-output-canary-detected' } : { ok: false, error: 'tool-output-canary-detected' };
        if (!done && child.connected) child.send({ type: 'response', id: message.id, result });
      } catch {
        if (!done && child.connected) child.send({ type: 'response', id: message.id, result: message.type === 'model' ? { status: 'INCONCLUSIVE', reason: 'model-broker-failure' } : { ok: false, error: 'tool-broker-failure' } });
      } finally { busy = false; }
    });
    child.send({ type: 'start', runId, initialPrompt, allowedTools, maxSteps }, (error) => { if (error) finish(blocked('investigator-start-failed')); });
  });
}
