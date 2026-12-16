import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createIncidentServer } from '../../incident-service/src/server.mjs';
import { runTwoBrowserSlice, runTwoBrowserOlderPositionReconnectCase } from './two-browser-slice.mjs';
import { buildImportPayloadFromCase, importFindingToIncident } from '../src/defect-import.mjs';

const serveMode = process.argv.includes('--serve');
const root = mkdtempSync(join(tmpdir(), 'lir-defect-investigator-demo-'));

const cases = [
  { id: 'marker-healthy', run: runTwoBrowserSlice, expected: 'PASS', requirementId: 'FR-4.3' },
  { id: 'marker-defect', run: runTwoBrowserSlice, defect: 'suppress-marker-for-part-3', expected: 'FAIL', requirementId: 'FR-4.3' },
  { id: 'position-healthy', run: runTwoBrowserOlderPositionReconnectCase, expected: 'PASS', requirementId: 'FR-2.2' },
  { id: 'position-defect', run: runTwoBrowserOlderPositionReconnectCase, defect: 'older-position-overwrites-newer', expected: 'FAIL', requirementId: 'FR-2.2' },
];

const targetServer = createIncidentServer({});

function cleanup() {
  rmSync(root, { recursive: true, force: true });
}

try {
  const targetAddress = await targetServer.start();
  const baseUrl = `http://${targetAddress.host}:${targetAddress.port}`;
  const created = await (await fetch(`${baseUrl}/v1/incidents`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'Synthetic Defect Demo Findings', ownerName: 'Demo Owner' }),
  })).json();

  let success = true;
  const importedSummary = [];
  for (const item of cases) {
    const caseServer = createIncidentServer(item.defect ? { INCIDENT_TEST_DEFECT: item.defect } : {});
    try {
      const addr = await caseServer.start();
      const result = await item.run({
        targetUrl: `http://${addr.host}:${addr.port}`,
        expectedNonce: caseServer.targetNonce,
        outDir: join(root, 'cases', item.id),
      });
      const finding = {
        ...result.finding,
        findingId: `${result.finding.findingId}-${item.id}`.slice(0, 64),
      };
      const payload = buildImportPayloadFromCase({
        rootDir: join(root, 'manifests', item.id),
        incidentId: created.incidentId,
        finding,
        evidencePath: result.evidencePath,
      });
      const imported = await importFindingToIncident({
        baseUrl,
        incidentId: created.incidentId,
        ownerToken: created.ownerToken,
        payload,
      });
      const ok = result.status === item.expected
        && finding.requirementId === item.requirementId
        && imported.status === 201
        && imported.body?.sourceKind === 'imported-test-artifact';
      success &&= ok;
      importedSummary.push({
        case: item.id,
        expected: item.expected,
        actual: result.status,
        importStatus: imported.status,
        findingId: finding.findingId,
        integrityStatus: imported.body?.integrityStatus ?? null,
        provenanceStatus: imported.body?.provenanceStatus ?? null,
      });
      console.log(JSON.stringify(importedSummary.at(-1)));
    } catch (err) {
      success = false;
      console.log(JSON.stringify({ case: item.id, actual: 'BLOCKED', error: err?.message ?? 'case-failed' }));
    } finally {
      await caseServer.close();
    }
  }

  console.log(`Controlled cases matching expected verdicts and imported: ${importedSummary.filter((item) => item.actual === item.expected && item.importStatus === 201).length}/${cases.length}`);
  console.log('Synthetic cases only; these results are not a blind evaluation or an accuracy estimate.');

  if (!success) {
    process.exitCode = 1;
  } else if (serveMode) {
    console.log(`Investigator UI URL: ${baseUrl}`);
    console.log(`Incident ID: ${created.incidentId}`);
    console.log(`Owner token (keep private; synthetic demo only): ${created.ownerToken}`);
    console.log(`Temporary data dir (cleaned on exit): ${root}`);
    console.log('Press Ctrl+C to stop the isolated demo service and clean temporary data.');
    await new Promise((resolve) => {
      process.once('SIGINT', resolve);
      process.once('SIGTERM', resolve);
    });
  } else console.log('Verification complete. Temporary data and the local service are removed on exit. Use --serve to keep the investigator UI open.');
} finally {
  await targetServer.close();
  cleanup();
}
