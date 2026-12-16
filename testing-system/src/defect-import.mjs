import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { createRunArtifactStore } from './artifact-store.mjs';

function sha256Hex(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * Packages a finalized finding:v1 and its evidence file into a manifest-bound
 * import payload for POST /v1/incidents/:incidentId/findings.
 * Local SHA-256 digests establish byte integrity only, not authenticated provenance.
 */
export function buildImportPayloadFromCase({
  rootDir,
  incidentId,
  finding,
  evidencePath = null,
  summaryByRef = {},
} = {}) {
  const store = createRunArtifactStore({
    rootDir,
    runId: finding.runId,
    incidentId,
    configSummary: { source: 'synthetic-defect-demo', scenarioId: finding.scenarioId },
  });

  if (Array.isArray(finding.evidenceRefs) && finding.evidenceRefs.length > 0) {
    if (typeof evidencePath !== 'string' || !evidencePath.trim()) {
      throw new Error('missing-evidence-path-for-refs');
    }
    const evidenceData = JSON.parse(readFileSync(evidencePath, 'utf8'));
    for (const refId of finding.evidenceRefs) {
      store.writeArtifact(`${refId}.json`, evidenceData, refId);
    }
  }

  const { manifest, manifestPath } = store.finalize({
    status: 'FINALIZED',
    findings: [finding],
  });
  const manifestRaw = readFileSync(manifestPath, 'utf8');
  const expectedManifestSha256 = sha256Hex(manifestRaw);

  const evidenceItems = finding.evidenceRefs.map((refId) => ({
    refId,
    summary: summaryByRef[refId]
      ?? `Imported ${finding.scenarioId} evidence (${finding.verdict}) from ${evidencePath ? basename(evidencePath) : 'artifact'}.`,
  }));

  return {
    finding,
    sourceKind: 'imported-test-artifact',
    evidenceItems,
    importArtifact: {
      manifestRaw,
      expectedManifestSha256,
      artifacts: manifest.artifacts.map((entry) => ({
        evidenceRef: entry.evidenceRef,
        name: entry.name,
        rawJson: readFileSync(join(store.runDir, entry.name), 'utf8'),
      })),
    },
  };
}

/**
 * Posts a packaged finding+manifest payload to an incident using its owner token.
 */
export async function importFindingToIncident({ baseUrl, incidentId, ownerToken, payload }) {
  const res = await fetch(`${baseUrl}/v1/incidents/${encodeURIComponent(incidentId)}/findings`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${ownerToken}`,
    },
    body: JSON.stringify(payload),
  });
  const body = await res.json();
  return { status: res.status, body };
}
