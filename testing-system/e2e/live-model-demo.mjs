import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { evaluateHealthyDefectPair } from '../src/blinded-evaluation.mjs';
import { isCompletedModelDemo } from '../src/demo-status.mjs';

if (process.argv.length !== 3 || process.argv[2] !== '--live-synthetic-groq') {
  console.error('No call made. For an authorized synthetic Groq call, use --live-synthetic-groq.');
  process.exit(2);
}
const base = { scenarioKind: 'older-position', reconnected: true, connectionStatus: 'connected',
  expectedLatestPosition: { lat: 12.98, lon: 77.61, seq: 4 }, displayedPosition: { lat: 12.98, lon: 77.61, seq: 4 } };
const artifactRootDir = mkdtempSync(join(tmpdir(), 'lir-live-gptoss-'));
const report = await evaluateHealthyDefectPair({ healthyCase: base,
  defectCase: { ...base, displayedPosition: { lat: 12.97, lon: 77.59, seq: 3 } },
  privateBugRecord: { 'case-1': null, 'case-2': 'older-position-overwrites-newer' },
  provider: 'groq', model: 'openai/gpt-oss-120b', approvedForExternalCalls: true,
  envPath: resolve(import.meta.dirname, '../../.env'), artifactRootDir });
console.log('Synthetic fixture evaluation; live Groq calls; not a blind evaluation or accuracy estimate.');
console.log(`Local evidence directory: ${artifactRootDir}`);
const modelStatuses = [];
for (const run of report.lockedRuns) {
  const model = JSON.parse(readFileSync(join(artifactRootDir, run.aliasId, 'model-result.json'), 'utf8'));
  modelStatuses.push(model.status);
  console.log(JSON.stringify({ caseId: run.aliasId, requirementId: 'FR-2.2', deterministic: run.deterministicVerdict,
    model: run.modelVerdict, modelStatus: model.status, summary: model.summary ?? null, reason: run.modelReason, diagnostic: run.modelDiagnostic,
    uncertainty: model.uncertainty ?? [], evidenceRefs: run.evidenceRefs,
    tools: (model.history ?? []).map(({ step, toolName, ok }) => ({ step, toolName, ok })),
    modelCalls: run.modelCalls, usage: run.usage, latencyMs: run.latencyMs, manifestPath: run.manifestPath }));
}
console.log(`Blind evaluation: ${report.blindEvaluationStatus} (${report.blindEvaluationReason}).`);
if (!isCompletedModelDemo(report, modelStatuses)) {
  console.error('Live demonstration incomplete; inspect the reported reason or use the labeled offline recording.');
  process.exitCode = 1;
}
