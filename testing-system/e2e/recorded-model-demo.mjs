import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateOlderPositionCase } from '../src/oracle-slice.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../fixtures/recorded-gptoss-position');
console.log('HISTORICAL RECORDING: synthetic GPT-OSS 120B, 15 Dec 2026; before broker and randomized case order. No API calls.');
console.log('Not a blind evaluation or accuracy estimate. Historical manifests cite FR-3.1 incorrectly; participant positions are FR-2.2.');
for (const [caseId, evidenceRef] of [['case-1', 'ev-1'], ['case-2', 'ev-2']]) {
  const dir = join(root, caseId);
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  const verified = new Map();
  for (const name of [`${evidenceRef}.json`, 'model-result.json']) {
    const entry = manifest.artifacts.find((artifact) => artifact.name === name);
    const bytes = readFileSync(join(dir, name));
    if (!entry || entry.bytes !== bytes.length || entry.sha256 !== createHash('sha256').update(bytes).digest('hex')) throw new Error(`integrity-check-failed:${caseId}:${name}`);
    verified.set(name, JSON.parse(bytes.toString('utf8')));
  }
  const observation = verified.get(`${evidenceRef}.json`);
  const recorded = verified.get('model-result.json');
  const fallback = evaluateOlderPositionCase({ runId: caseId, evidenceRef, observedAtIso: new Date().toISOString(),
    expectedLatestPosition: observation.expectedLatestPosition, displayedPosition: observation.displayedPosition, reconnected: observation.reconnected });
  console.log(JSON.stringify({ caseId, requirementId: fallback.requirementId, deterministicFallback: fallback.verdict,
    recordedModel: recorded.verdict, modelStatus: recorded.status, summary: recorded.summary,
    evidenceRefs: recorded.evidenceRefs, uncertainty: recorded.uncertainty,
    toolCalls: recorded.history.map(({ step, toolName, ok }) => ({ step, toolName, ok })),
    modelCalls: recorded.modelCalls, usage: recorded.usage, latencyMs: recorded.latencyMs, artifactsHashVerified: true }));
}
