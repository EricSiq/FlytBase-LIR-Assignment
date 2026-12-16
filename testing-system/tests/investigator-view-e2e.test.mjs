import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createIncidentServer } from '../../incident-service/src/server.mjs';
import { buildImportPayloadFromCase, importFindingToIncident } from '../src/defect-import.mjs';
import { checkPlaywrightAvailability } from '../e2e/two-browser-slice.mjs';

test('investigator view enforces owner auth, renders all 4 verdicts and evidence, and preserves participant workflow in Chromium', async (t) => {
  const pwCheck = await checkPlaywrightAvailability();
  if (!pwCheck.available) {
    t.skip(`Chromium unavailable: ${pwCheck.reason}`);
    return;
  }
  let browser;
  try {
    browser = await pwCheck.pw.chromium.launch({ headless: true });
  } catch (err) {
    t.skip(`Chromium unavailable: ${err?.message ?? 'launch-failed'}`);
    return;
  }
  const srv = createIncidentServer({ INCIDENT_DATA_DIR: undefined, INCIDENT_TEST_ROOT: undefined });
  const { host, port } = await srv.start();
  const base = `http://${host}:${port}`;
  const importTmp = mkdtempSync(join(tmpdir(), 'lir-inv-e2e-'));
  try {
    const inc = await (await fetch(`${base}/v1/incidents`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'P5 Investigator Slice', ownerName: 'Investigator' }),
    })).json();
    const joined = await (await fetch(`${base}/v1/incidents/${inc.incidentId}/join`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ inviteToken: inc.inviteToken, participantName: 'Crew A' }),
    })).json();

    const evPath = join(importTmp, 'ev-fail.json');
    writeFileSync(evPath, JSON.stringify({ observed: 'Crew B missed marker after reconnect.', expectedMarkerId: 'marker-1', browserEvidenceB: { visibleMarkerIds: [], latestSeq: 4, reconnected: true } }), 'utf8');
    const importedPayload = buildImportPayloadFromCase({
      rootDir: join(importTmp, 'manifests'),
      incidentId: inc.incidentId,
      finding: { schemaVersion: 1, findingId: 'f-fail-imported', requirementId: 'FR-4.3', requirementVersion: '1.0', scenarioId: 'marker-defect', runId: 'run-import-e2e', verdict: 'FAIL', evidenceRefs: ['ev-fail'], ruleId: 'rule-2', policyVersion: 'v1', observedAt: '2026-12-16T09:00:00Z', uncertainty: [], reproduction: 'step' },
      evidencePath: evPath,
      summaryByRef: { 'ev-fail': 'Crew B missed marker after reconnect.' },
    });
    const importedRes = await importFindingToIncident({
      baseUrl: base,
      incidentId: inc.incidentId,
      ownerToken: inc.ownerToken,
      payload: importedPayload,
    });
    assert.equal(importedRes.status, 201);
    const healthyPath = join(importTmp, 'ev-healthy.json');
    writeFileSync(healthyPath, JSON.stringify({ expectedMarkerId: 'marker-2', browserEvidenceB: { visibleMarkerIds: ['marker-2'], latestSeq: 4, reconnected: true } }), 'utf8');
    const healthyPayload = buildImportPayloadFromCase({ rootDir: join(importTmp, 'healthy'), incidentId: inc.incidentId,
      finding: { ...importedPayload.finding, findingId: 'f-healthy-imported', runId: 'run-healthy-e2e', verdict: 'PASS', evidenceRefs: ['ev-healthy'] }, evidencePath: healthyPath });
    assert.equal((await importFindingToIncident({ baseUrl: base, incidentId: inc.incidentId, ownerToken: inc.ownerToken, payload: healthyPayload })).status, 201);

    const sampleFindings = [
      {
        finding: { schemaVersion: 1, findingId: 'f-pass', requirementId: 'T4.1', requirementVersion: '1.0', scenarioId: 'sc-1', runId: 'run-1', verdict: 'PASS', evidenceRefs: ['ev-pass'], ruleId: 'rule-1', policyVersion: 'v1', observedAt: '2026-12-16T09:00:00Z', uncertainty: [], reproduction: 'step' },
        evidenceItems: [{ refId: 'ev-pass', summary: 'Both browsers observed marker.' }],
      },
      {
        finding: { schemaVersion: 1, findingId: 'f-inc', requirementId: 'T4.3', requirementVersion: '1.0', scenarioId: 'sc-1', runId: 'run-1', verdict: 'INCONCLUSIVE', evidenceRefs: [], ruleId: 'rule-3', policyVersion: 'v1', observedAt: '2026-12-16T09:00:00Z', uncertainty: ['Clock bound unmeasured.'], reproduction: 'step' },
        evidenceItems: [],
      },
      {
        finding: { schemaVersion: 1, findingId: 'f-blk', requirementId: 'T5.3', requirementVersion: '1.0', scenarioId: 'sc-1', runId: 'run-1', verdict: 'BLOCKED', evidenceRefs: [], ruleId: 'rule-4', policyVersion: 'v1', observedAt: '2026-12-16T09:00:00Z', uncertainty: ['OS isolation pending review.'], reproduction: 'step' },
        evidenceItems: [],
      },
    ];
    for (const item of sampleFindings) {
      const res = await fetch(`${base}/v1/incidents/${inc.incidentId}/findings`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${inc.ownerToken}` },
        body: JSON.stringify(item),
      });
      assert.equal(res.status, 201);
    }

    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(base, { waitUntil: 'domcontentloaded' });

    // Participant token is denied in investigator view
    await page.fill('#investigator-incident-id', inc.incidentId);
    await page.fill('#investigator-token', joined.participantToken);
    await page.focus('#investigator-load-btn');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#investigator-status[role="alert"]');
    const deniedText = await page.textContent('#investigator-status');
    assert.ok(deniedText.includes('owner token is required'));

    // Owner token loads imported + manual findings, all 4 verdicts, and integrity distinction
    await page.fill('#investigator-token', inc.ownerToken);
    await page.click('#investigator-load-btn');
    await page.waitForSelector('#investigator-table');
    const tableText = await page.textContent('#investigator-table');
    for (const expected of ['Verdict: PASS', 'Verdict: FAIL', 'Verdict: INCONCLUSIVE', 'Verdict: BLOCKED', 'Source: Imported test artifact', 'Local SHA-256 verified bytes only', 'Source: Manual owner summary', 'Both browsers observed marker.', 'Crew B missed marker after reconnect.', 'Clock bound unmeasured.', 'OS isolation pending review.']) {
      assert.ok(tableText.includes(expected), `Missing ${expected}`);
    }

    // Keyboard-accessible evidence drill-down expands verified JSON and collapses
    const toggleBtn = page.locator('.evidence-toggle-btn[data-finding-id="f-fail-imported"][data-ref-id="ev-fail"]');
    assert.equal(await toggleBtn.getAttribute('aria-expanded'), 'false');
    await toggleBtn.focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('.evidence-drilldown[data-finding-id="f-fail-imported"] .evidence-json');
    assert.equal(await toggleBtn.getAttribute('aria-expanded'), 'true');
    const drillText = await page.textContent('.evidence-drilldown[data-finding-id="f-fail-imported"]');
    assert.ok(drillText.includes('Crew B missed marker after reconnect.'));
    await toggleBtn.focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('.evidence-drilldown[data-finding-id="f-fail-imported"]').count(), 0);
    await page.selectOption('#comparison-form select[name="left"]', 'f-healthy-imported');
    await page.selectOption('#comparison-form select[name="right"]', 'f-fail-imported');
    await page.getByRole('button', { name: 'Compare evidence' }).click();
    await page.waitForSelector('.comparison-columns');
    const comparisonText = await page.locator('.comparison-columns').innerText();
    assert.match(comparisonText, /visible=true/);
    assert.match(comparisonText, /visible=false/);
    assert.match(comparisonText, /provenance is not authenticated/);
    assert.match(comparisonText, /evidence ev-healthy/);
    assert.equal(await page.locator('#comparison-form select[name="left"]').inputValue(), 'f-healthy-imported');
    assert.equal(await page.locator('#comparison-form select[name="right"]').inputValue(), 'f-fail-imported');
    await page.locator('.evidence-toggle-btn[data-finding-id="f-fail-imported"]').click();
    assert.equal(await page.locator('#comparison-form select[name="left"]').inputValue(), 'f-healthy-imported');
    assert.equal(await page.locator('#comparison-form select[name="right"]').inputValue(), 'f-fail-imported');
    await page.selectOption('#comparison-form select[name="left"]', 'f-healthy-imported');
    await page.selectOption('#comparison-form select[name="right"]', 'f-healthy-imported');
    await page.getByRole('button', { name: 'Compare evidence' }).click();
    assert.match(await page.locator('.finding-comparison [role="alert"]').innerText(), /two different/);
    await page.setViewportSize({ width: 375, height: 800 });
    assert.equal(await page.locator('.finding-comparison').evaluate((el) => el.scrollWidth <= el.clientWidth), true);
    await page.fill('#investigator-incident-id', 'inc-other');
    assert.equal(await page.locator('#investigator-table').count(), 0, 'changing scope clears old findings');
    await page.fill('#investigator-incident-id', inc.incidentId);
    let releaseResponse;
    const responseGate = new Promise((resolve) => { releaseResponse = resolve; });
    await page.route('**/v1/incidents/*/findings', async (route) => { await responseGate; await route.continue(); });
    await page.click('#investigator-load-btn');
    await page.waitForSelector('#investigator-load-btn:disabled');
    await page.fill('#investigator-incident-id', 'inc-other');
    releaseResponse();
    await page.waitForTimeout(200);
    assert.equal(await page.locator('#investigator-table').count(), 0, 'stale response must not restore previous scope');

    // Participant workflow still works
    await page.fill('#join-form input[name="incidentId"]', inc.incidentId);
    await page.fill('#join-form input[name="inviteToken"]', inc.inviteToken);
    await page.fill('#join-form input[name="participantName"]', 'Crew B');
    await page.click('#join-form button[type="submit"]');
    await page.waitForSelector('[data-connection="connected"]');
    await context.close();
  } finally {
    await browser.close();
    await srv.close();
    rmSync(importTmp, { recursive: true, force: true });
  }
});
