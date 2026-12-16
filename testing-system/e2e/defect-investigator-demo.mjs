import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createIncidentServer } from '../../incident-service/src/server.mjs';
import { runTwoBrowserSlice, runTwoBrowserOlderPositionReconnectCase, checkPlaywrightAvailability, chromiumLaunchOptions } from './two-browser-slice.mjs';
import { buildImportPayloadFromCase, importFindingToIncident } from '../src/defect-import.mjs';
import { createDemoRunManifest } from '../src/demo-run-manifest.mjs';

const serveMode = process.argv.includes('--serve');
const root = mkdtempSync(join(tmpdir(), 'lir-defect-investigator-demo-'));
let requestStop;
const stopRequested = new Promise((resolve) => { requestStop = resolve; });
// IPC enables graceful cleanup when the Windows launcher cannot deliver POSIX signals.
process.on('message', (message) => { if (message?.type === 'shutdown') requestStop(); });
process.once('SIGINT', requestStop);
process.once('SIGTERM', requestStop);

const cases = [
  { id: 'marker-healthy', run: runTwoBrowserSlice, expected: 'PASS', requirementId: 'FR-4.3' },
  { id: 'marker-defect', run: runTwoBrowserSlice, defect: 'suppress-marker-for-part-3', expected: 'FAIL', requirementId: 'FR-4.3' },
  { id: 'position-healthy', run: runTwoBrowserOlderPositionReconnectCase, expected: 'PASS', requirementId: 'FR-2.2' },
  { id: 'position-defect', run: runTwoBrowserOlderPositionReconnectCase, defect: 'older-position-overwrites-newer', expected: 'FAIL', requirementId: 'FR-2.2' },
];

// Streaming is explicitly enabled only by the isolated Compose launcher.
const targetEnv = { INCIDENT_TOY_ML_ENABLED: '1', INCIDENT_SYNTHETIC_REPLAY: '1' };
if (process.argv.includes('--with-drones')) {
  targetEnv.INCIDENT_ENABLE_SYNTHETIC_DRONES = 'true';
  targetEnv.INCIDENT_ENABLE_SYNTHETIC_VIDEO = 'true';
}
if (process.env.LIR_COMPOSE_DEMO === '1') {
  if (!['postgres', 'postgres-async'].includes(process.env.LIR_COMPOSE_STORE_MODE ?? 'postgres')) throw new Error('invalid-compose-store-mode');
  Object.assign(targetEnv, { INCIDENT_STORE_MODE: process.env.LIR_COMPOSE_STORE_MODE ?? 'postgres', INCIDENT_PG_ALLOW_ISOLATED: '1',
    INCIDENT_PG_URL: process.env.INCIDENT_PG_URL, INCIDENT_KAFKA_BROKER: process.env.INCIDENT_KAFKA_BROKER });
}
// Only the explicitly served synthetic demo exposes participant intake presets.
// The owner token stays in the terminal cheat sheet and never enters this object.
const demoJoinIncident = {};
const demoOwnerPreset = serveMode ? { code: randomBytes(16).toString('hex') } : null;
const targetServer = createIncidentServer(targetEnv, { enableDemoJoinPresets: serveMode, demoJoinIncident, demoOwnerPreset });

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
  Object.assign(demoJoinIncident, { incidentId: created.incidentId, inviteToken: created.inviteToken });
  if (demoOwnerPreset) Object.assign(demoOwnerPreset, { incidentId: created.incidentId, ownerToken: created.ownerToken });
  // Capture two actual authenticated service receipts; no physical device or
  // source telemetry sequence is inferred from these generated positions.
  const joinedResponse = await fetch(`${baseUrl}/v1/incidents/${created.incidentId}/join`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ inviteToken: created.inviteToken, participantName: 'Synthetic observer' }) });
  if (!joinedResponse.ok) throw new Error('synthetic-observer-join-failed');
  const observer = await joinedResponse.json();
  for (let i = 0; i < 2; i++) {
    const response = await fetch(`${baseUrl}/v1/incidents/${created.incidentId}/position`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${observer.participantToken}` }, body: JSON.stringify({ lat: 12.9716 + i * 0.0001, lon: 77.5946 }) });
    if (!response.ok) throw new Error('synthetic-observer-position-failed');
    await new Promise((resolve) => setTimeout(resolve, 160));
  }
  const observationResponse = await fetch(`${baseUrl}/v1/incidents/${created.incidentId}/observation-windows`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${created.ownerToken}` }, body: JSON.stringify({ participantId: observer.participantId, topic: 'position' }) });
  if (!observationResponse.ok) throw new Error('synthetic-observation-window-failed');
  const observerWindow = await observationResponse.json();
  const observerAdvisoryResponse = await fetch(`${baseUrl}/v1/incidents/${created.incidentId}/observation-windows/${observerWindow.evidenceId}/advisory`, { headers: { authorization: `Bearer ${created.ownerToken}` } });
  if (!observerAdvisoryResponse.ok) throw new Error('synthetic-observation-advisory-failed');
  const observerAdvisory = await observerAdvisoryResponse.json();
  if (observerAdvisory.runId !== observerWindow.window.runId || observerAdvisory.evidenceId !== observerWindow.evidenceId || typeof observerAdvisory.abstained !== 'boolean') throw new Error('synthetic-observation-advisory-mismatch');
  console.log(`Server receipt toy advisory: ${observerAdvisory.abstained ? `abstained (${observerAdvisory.abstentionReason})` : 'uncalibrated score available'}; session alias only, not hardware or source continuity.`);

  let success = true;
  const importedSummary = [];
  const manifestFindings = [];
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
        findingId: `finding-${randomBytes(8).toString('hex')}`,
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
      if (ok) manifestFindings.push({ findingId: finding.findingId, runId: finding.runId, artifacts: imported.body.importMetadata.verifiedArtifacts });
      importedSummary.push({
        case: item.id,
        expected: item.expected,
        actual: result.status,
        importStatus: imported.status,
        findingId: finding.findingId,
        runId: finding.runId,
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
  if (new Set(importedSummary.map((item) => item.runId)).size !== importedSummary.length) { console.error('Demo run IDs must be unique.'); success = false; }
  if (success) {
    const manifest = createDemoRunManifest({ incidentId: created.incidentId, findings: manifestFindings });
    writeFileSync(join(root, 'demo-manifest.json'), JSON.stringify(manifest, null, 2), { mode: 0o600, flag: 'wx' });
    console.log('Local run manifest recorded (byte integrity only; provenance is unauthenticated).');
  }
  console.log('Synthetic cases only; these results are not a blind evaluation or an accuracy estimate.');

  if (process.env.LIR_COMPOSE_DEMO === '1') {
    const headers = { authorization: `Bearer ${created.ownerToken}` };
    const statusUrl = `${baseUrl}/v1/incidents/${created.incidentId}/audit-stream-status`;
    let status;
    for (let i = 0; i < 100; i++) {
      const response = await fetch(statusUrl, { headers });
      status = response.ok ? await response.json() : null;
      if (status?.counts?.total >= 5 && status.counts.pending === 0 && status.counts.consumed === status.counts.total) break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    const streamOk = status?.counts?.total >= 5 && status.counts.pending === 0 && status.counts.consumed === status.counts.total;
    const replay = await fetch(`${baseUrl}/v1/incidents/${created.incidentId}/synthetic-replay`, { headers });
    const snapshot = replay.ok ? await replay.json() : null;
    const replayOk = snapshot?.sourceType === 'synthetic' && snapshot.clockDomain === 'relative-replay' && snapshot.sourceUtcMs === null;
    console.log(`Compose audit stream: ${streamOk ? 'verified' : 'unavailable or pending'}; generated replay: ${replayOk ? 'verified' : 'unavailable'}.`);
    success &&= streamOk && replayOk;
    const browserCheck = await checkPlaywrightAvailability();
    if (!browserCheck.available) throw new Error('compose-browser-unavailable');
    const browser = await browserCheck.pw.chromium.launch(chromiumLaunchOptions());
    try {
      const page = await browser.newPage();
      await page.goto(`${baseUrl}/#incident=${encodeURIComponent(created.incidentId)}`);
      await page.fill('#investigator-incident-id', created.incidentId);
      await page.fill('#investigator-token', created.ownerToken);
      await page.click('#investigator-load-btn');
      await page.waitForSelector('#investigator-table');
      const markerHealthy = importedSummary.find((item) => item.case === 'marker-healthy').findingId;
      const markerDefect = importedSummary.find((item) => item.case === 'marker-defect').findingId;
      await page.selectOption('#comparison-form select[name="left"]', markerHealthy);
      await page.selectOption('#comparison-form select[name="right"]', markerDefect);
      await page.getByRole('button', { name: 'Compare evidence' }).click();
      await page.waitForSelector('.comparison-columns');
      const comparison = await page.locator('.comparison-columns').innerText();
      if (!comparison.includes('visible=true') || !comparison.includes('visible=false')) throw new Error('compose-ui-comparison-mismatch');
      await page.locator(`.evidence-toggle-btn[data-finding-id="${markerDefect}"]`).first().click();
      const drill = page.locator(`.evidence-drilldown[data-finding-id="${markerDefect}"]`);
      await drill.locator('.evidence-json').waitFor();
      await drill.locator('.evidence-advisory-btn').click();
      await drill.getByRole('status').waitFor();
      if (!(await drill.innerText()).includes('abstained')) throw new Error('compose-ui-expected-abstention');
      await page.getByRole('button', { name: 'Run toy example' }).click();
      await page.getByRole('table', { name: 'Fixture feature contributions' }).waitFor();
      await page.locator('.governance-drawer > summary').click();
      const receiptPanel = page.locator('section[aria-labelledby="position-receipt-heading"]');
      await receiptPanel.getByLabel('Existing receipt evidence ID').fill(observerWindow.evidenceId);
      await receiptPanel.getByRole('button', { name: 'Check existing receipt advisory' }).click();
      await receiptPanel.locator('.advisory-panel').waitFor();
      if (observerAdvisory.abstained) {
        if (!(await receiptPanel.locator('.advisory-panel').innerText()).includes('abstained')) throw new Error('compose-ui-observation-abstention-mismatch');
      } else {
        await receiptPanel.getByRole('table', { name: 'Position receipt advisory contributions' }).waitFor();
      }
      await page.setViewportSize({ width: 375, height: 800 });
      if (!(await page.locator('.finding-comparison').evaluate((el) => el.scrollWidth <= el.clientWidth))) throw new Error('compose-ui-mobile-overflow');
      const audit = page.locator('section[aria-labelledby="audit-stream-heading"]');
      await audit.getByRole('button', { name: 'Check audit stream' }).click();
      await audit.getByRole('status').waitFor();
      const auditText = await audit.innerText();
      if (!auditText.includes('pending 0') || !auditText.includes('Toy ML: process-running-unverified')) throw new Error('compose-ui-audit-not-current');
      await audit.getByRole('table', { name: 'Recent consumed audit events (latest 20)' }).waitFor();
      const panel = page.locator('section[aria-labelledby="synthetic-replay-heading"]');
      await panel.getByRole('button', { name: 'Refresh' }).click();
      await panel.getByRole('table', { name: 'Generated samples reached so far (not a flight log)' }).waitFor();
      console.log('Compose investigator UI: comparison, artifact, abstention, toy explanation, server receipt advisory, mobile panel, audit counts and synthetic replay verified in Chromium.');
    } finally { await browser.close(); }
  }

  if (!success) {
    process.exitCode = 1;
  } else if (serveMode) {
    console.log('\n--- Demo Cheat Sheet (keep token private) ---');
    console.log(`Responder intake URL: ${baseUrl}/`);
    console.log(`Investigator UI URL: ${baseUrl}/#incident=${encodeURIComponent(created.incidentId)}`);
    console.log(`Incident ID: ${created.incidentId}`);
    console.log(`Participant invite token (synthetic demo only): ${created.inviteToken}`);
    console.log(`Synthetic observation participant: ${observer.participantId}`);
    console.log(`Synthetic observation evidence ID: ${observerWindow.evidenceId}`);
    console.log(`Owner token (keep private; synthetic demo only): ${created.ownerToken}`);
    console.log(`Private owner prefill code: ${demoOwnerPreset.code}`);
    console.log(`Private one-use investigator link: ${baseUrl}/#incident=${encodeURIComponent(created.incidentId)}&demoOwner=${demoOwnerPreset.code}`);
    console.log('--- End Demo Cheat Sheet ---\n');
    console.log(`Temporary data dir (cleaned on exit): ${root}`);
    console.log('Press Ctrl+C to stop the isolated demo service and clean temporary data.');
    await stopRequested;
  } else console.log('Verification complete. Temporary data and the local service are removed on exit. Use --serve to keep the investigator UI open.');
} finally {
  await targetServer.close();
  cleanup();
  if (process.connected) process.disconnect();
}
