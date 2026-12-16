import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isValidOpaqueId } from '../../shared-contracts/src/envelope.mjs';

const sources = {
  incidentService: new URL('../../incident-service/src/server.mjs', import.meta.url),
  investigatorView: new URL('../../incident-web/src/investigator-view.mjs', import.meta.url),
  mlBroker: new URL('./ml-evidence-broker.mjs', import.meta.url),
  toyModel: new URL('../../ml-engine/toy-model.v1.json', import.meta.url),
  replayWorker: new URL('../../foundation/replay_worker.py', import.meta.url),
};
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

// Produce an allowlisted local inventory; this does not authenticate provenance.
export function createDemoRunManifest({ incidentId, findings }) {
  if (!isValidOpaqueId(incidentId) || !Array.isArray(findings) || findings.length < 1 || findings.length > 32) throw new Error('invalid-demo-manifest');
  const runs = new Set(), ids = new Set();
  const entries = findings.map((item) => {
    if (!item || !isValidOpaqueId(item.findingId) || !isValidOpaqueId(item.runId) || ids.has(item.findingId) || runs.has(item.runId) || !Array.isArray(item.artifacts) || item.artifacts.length < 1 || item.artifacts.length > 32) throw new Error('invalid-demo-manifest-entry');
    ids.add(item.findingId); runs.add(item.runId);
    const refs = new Set();
    const artifacts = item.artifacts.map((artifact) => {
      if (!artifact || !isValidOpaqueId(artifact.refId) || refs.has(artifact.refId) || typeof artifact.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(artifact.sha256) || !Number.isSafeInteger(artifact.bytes) || artifact.bytes < 0 || artifact.bytes > 65536) throw new Error('invalid-demo-manifest-artifact');
      refs.add(artifact.refId);
      return { refId: artifact.refId, sha256: artifact.sha256, bytes: artifact.bytes };
    });
    return { findingId: item.findingId, runId: item.runId, artifacts };
  });
  return { schemaVersion: 1, sourceType: 'synthetic', replaySource: 'synthetic', replayWorkerImage: 'lir-replay-worker:local', replayWorkerVersion: 'replay-worker-v1', incidentId, datasetStatus: 'no-training-dataset-used', modelVersion: 'toy-logistic-v1', modelStatus: 'toy-trained-uncalibrated-research-only', blindEvaluationStatus: 'BLOCKED', provenanceStatus: 'unauthenticated-local-integrity-only', nodeVersion: process.version, codeHashes: Object.fromEntries(Object.entries(sources).map(([name, path]) => [name, hash(readFileSync(path))])), findings: entries };
}
