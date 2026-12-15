import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runBrokeredInvestigation, supportsNetworkRestriction } from '../src/brokered-investigation.mjs';

test('network permission capability detection requires the allow-net flag', () => {
  assert.equal(supportsNetworkRestriction(new Set()), false);
  assert.equal(supportsNetworkRestriction(new Set(['--allow-net'])), true);
});

test('actual child investigation uses brokered observations and evidence', async () => {
  let calls = 0;
  const runner = { run: async () => ({ status: 'OK', response: ++calls === 1
    ? { action: 'call_tool', toolName: 'observe_participant', args: { runId: 'case-1' } }
    : { verdict: 'PASS', summary: 'Observed', evidenceRefs: ['ev-1'], uncertainty: [] } }) };
  const controller = { invoke: async () => ({ ok: true, data: { evidenceRefs: ['ev-1'] } }) };
  const result = await runBrokeredInvestigation({ runner, controller, runId: 'case-1', initialPrompt: {}, allowedTools: ['observe_participant'] });
  assert.equal(result.verdict, 'PASS');
  assert.equal(result.modelCalls, 2);
  assert.equal(result.toolCalls, 1);
});

test('private canary in tool result is blocked before the next model call', async () => {
  let calls = 0;
  const runner = { run: async () => { calls++; return { status: 'OK', response: { action: 'call_tool', toolName: 'observe_participant', args: {} } }; } };
  const controller = { invoke: async () => ({ ok: true, data: { secret: 'private-canary-2394' } }) };
  const result = await runBrokeredInvestigation({ runner, controller, runId: 'case-1', initialPrompt: {}, allowedTools: ['observe_participant'], canaries: ['private-canary-2394'] });
  assert.equal(result.verdict, 'INCONCLUSIVE');
  assert.equal(result.reason, 'tool-output-canary-detected');
  assert.equal(calls, 1);
  assert.doesNotMatch(JSON.stringify(result), /private-canary-2394/);
});

test('brokered investigation retains sanitized adapter diagnostics', async () => {
  const runner = { run: async () => ({ status: 'INCONCLUSIVE', reason: 'model-adapter-error', diagnostic: { detail: 'groq-http-429' } }) };
  const controller = { invoke: async () => { throw new Error('unexpected call'); } };
  const result = await runBrokeredInvestigation({ runner, controller, runId: 'case-1', initialPrompt: {}, allowedTools: [] });
  assert.equal(result.verdict, 'INCONCLUSIVE');
  assert.deepEqual(result.diagnostic, { detail: 'groq-http-429' });
});
