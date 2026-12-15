import { runModelDirectedLoop } from './investigation-workflow.mjs';

// This process receives only the scoped initial request and brokered responses.
// Node permissions are defense in depth, not an OS-enforced security sandbox.
let nextId = 0;
const pending = new Map();
function request(kind, payload) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    process.send({ type: kind, id, ...payload }, (error) => { if (error) { pending.delete(id); reject(new Error('broker-unavailable')); } });
  });
}
let started = false;
process.on('message', async (message) => {
  if (message?.type === 'response' && pending.has(message.id)) {
    const entry = pending.get(message.id);
    pending.delete(message.id);
    entry.resolve(message.result);
    return;
  }
  if (message?.type !== 'start' || started) return;
  started = true;
  const traces = [];
  const runner = {
    async run({ runId, prompt }) {
      const result = await request('model', { runId, prompt });
      if (result?.response?.usage) traces.push({ usage: result.response.usage });
      return result;
    },
    getTraces: () => traces,
  };
  const controller = { invoke: (toolName, args) => request('tool', { toolName, args }) };
  try {
    const result = await runModelDirectedLoop({ runner, controller, runId: message.runId,
      initialPrompt: message.initialPrompt, allowedTools: message.allowedTools, maxSteps: message.maxSteps });
    process.send({ type: 'result', result }, () => process.disconnect());
  } catch {
    process.send({ type: 'failure' }, () => process.disconnect());
  }
});
