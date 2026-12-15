import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createIncidentServer } from '../../incident-service/src/server.mjs';
import { runTwoBrowserSlice, runTwoBrowserOlderPositionReconnectCase } from './two-browser-slice.mjs';

// Each case starts a fresh owned instance; no externally supplied target or credentials.
const root = mkdtempSync(join(tmpdir(), 'lir-defect-demo-'));
const cases = [
  { id: 'marker-healthy', run: runTwoBrowserSlice, expected: 'PASS', requirementId: 'FR-4.3' },
  { id: 'marker-defect', run: runTwoBrowserSlice, defect: 'suppress-marker-for-part-3', expected: 'FAIL', requirementId: 'FR-4.3' },
  { id: 'position-healthy', run: runTwoBrowserOlderPositionReconnectCase, expected: 'PASS', requirementId: 'FR-2.2' },
  { id: 'position-defect', run: runTwoBrowserOlderPositionReconnectCase, defect: 'older-position-overwrites-newer', expected: 'FAIL', requirementId: 'FR-2.2' },
];
let success = true;
console.log(`Local synthetic evidence directory: ${root}`);
for (const item of cases) {
  const server = createIncidentServer(item.defect ? { INCIDENT_TEST_DEFECT: item.defect } : {});
  try {
    const address = await server.start();
    const result = await item.run({ targetUrl: `http://${address.host}:${address.port}`, expectedNonce: server.targetNonce, outDir: join(root, item.id) });
    const valid = result.status === item.expected && result.finding.requirementId === item.requirementId && Boolean(result.evidencePath);
    success &&= valid;
    console.log(JSON.stringify({ case: item.id, expected: item.expected, actual: result.status,
      requirementId: result.finding.requirementId, reasons: result.finding.uncertainty,
      finding: result.findingPath, evidence: result.evidencePath ?? null }));
  } catch {
    success = false;
    console.log(JSON.stringify({ case: item.id, actual: 'BLOCKED', reason: 'case-execution-failed' }));
  } finally { await server.close(); }
}
if (!success) process.exitCode = 1;
