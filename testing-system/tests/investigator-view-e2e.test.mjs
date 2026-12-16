import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createIncidentServer } from '../../incident-service/src/server.mjs';
import { buildImportPayloadFromCase, importFindingToIncident } from '../src/defect-import.mjs';
import { checkPlaywrightAvailability, chromiumLaunchOptions } from '../e2e/two-browser-slice.mjs';

test('investigator view enforces owner auth, renders all 4 verdicts and evidence, and preserves participant workflow in Chromium', async (t) => {
  const pwCheck = await checkPlaywrightAvailability();
  if (!pwCheck.available) {
    t.skip(`Chromium unavailable: ${pwCheck.reason}`);
    return;
  }
  let browser;
  try {
    browser = await pwCheck.pw.chromium.launch(chromiumLaunchOptions());
  } catch (err) {
    t.skip(`Chromium unavailable: ${err?.message ?? 'launch-failed'}`);
    return;
  }
  const srv = createIncidentServer({ INCIDENT_DATA_DIR: undefined, INCIDENT_TEST_ROOT: undefined, INCIDENT_TOY_ML_ENABLED: '1', INCIDENT_SYNTHETIC_REPLAY: '1' });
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
    const other = await (await fetch(`${base}/v1/incidents`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Other', ownerName: 'Other owner' }) })).json();
    assert.equal((await fetch(`${base}/v1/incidents/${inc.incidentId}/toy-advisory`)).status, 401);
    assert.equal((await fetch(`${base}/v1/incidents/${inc.incidentId}/toy-advisory`, { headers: { authorization: `Bearer ${other.ownerToken}` } })).status, 403);

    const evPath = join(importTmp, 'ev-fail.json');
    writeFileSync(evPath, JSON.stringify({ observed: 'Crew B missed marker after reconnect.', expectedMarkerId: 'marker-1', browserEvidenceB: { visibleMarkerIds: [], latestSeq: 4, reconnected: true }, serviceEvents: { events: [{ seq: 4, kind: 'marker_added', eventId: 'marker-1', sourceTimestampUtcMs: 1000, receivedAtUtcMs: 1010 }] } }), 'utf8');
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
    const advisoryUrl = `${base}/v1/incidents/${inc.incidentId}/findings/f-fail-imported/evidence/ev-fail/advisory`;
    const headers = { authorization: `Bearer ${inc.ownerToken}` };
    const [exampleResponse, evidenceResponse] = await Promise.all([
      fetch(`${base}/v1/incidents/${inc.incidentId}/toy-advisory`, { headers }),
      fetch(advisoryUrl, { headers }),
    ]);
    assert.equal(exampleResponse.status, 200);
    assert.equal(evidenceResponse.status, 200);
    assert.equal((await exampleResponse.json()).result.abstained, false);
    assert.equal((await evidenceResponse.json()).abstained, true);
    assert.equal((await fetch(advisoryUrl, { headers: { authorization: `Bearer ${joined.participantToken}` } })).status, 403);
    assert.equal((await fetch(advisoryUrl, { headers: { authorization: `Bearer ${other.ownerToken}` } })).status, 403);
    assert.equal((await fetch(advisoryUrl.replace('ev-fail/advisory', 'other/advisory'), { headers: { authorization: `Bearer ${inc.ownerToken}` } })).status, 404);
    const healthyPath = join(importTmp, 'ev-healthy.json');
    writeFileSync(healthyPath, JSON.stringify({ expectedMarkerId: 'marker-2', browserEvidenceB: { visibleMarkerIds: ['marker-2'], latestSeq: 4, reconnected: true } }), 'utf8');
    const healthyPayload = buildImportPayloadFromCase({ rootDir: join(importTmp, 'healthy'), incidentId: inc.incidentId,
      finding: { ...importedPayload.finding, findingId: 'f-healthy-imported', runId: 'run-healthy-e2e', verdict: 'PASS', evidenceRefs: ['ev-healthy'] }, evidencePath: healthyPath });
    assert.equal((await importFindingToIncident({ baseUrl: base, incidentId: inc.incidentId, ownerToken: inc.ownerToken, payload: healthyPayload })).status, 201);
    const toyWindowPath = join(importTmp, 'toy-window.json');
    writeFileSync(toyWindowPath, JSON.stringify({ schemaVersion: 1, kind: 'toy-observation-window', runId: 'run-toy-window', participantId: 'person', deviceId: 'drone', topic: 'marker', clockDomain: 'single-process-monotonic-ms', windowStartMs: 0, windowEndMs: 1600, observations: [{ offsetMs: 1000, sequence: 1 }, { offsetMs: 1200, sequence: 2 }, { offsetMs: 1400, sequence: 3 }] }), 'utf8');
    const toyPayload = buildImportPayloadFromCase({ rootDir: join(importTmp, 'toy'), incidentId: inc.incidentId, finding: { ...importedPayload.finding, findingId: 'f-toy-window', runId: 'run-toy-window', evidenceRefs: ['ev-toy-window'] }, evidencePath: toyWindowPath });
    assert.equal((await importFindingToIncident({ baseUrl: base, incidentId: inc.incidentId, ownerToken: inc.ownerToken, payload: toyPayload })).status, 201);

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
    const presetRequests = [];
    page.on('request', (request) => { if (new URL(request.url()).pathname === '/demo/join-presets') presetRequests.push(request.url()); });
    await page.goto(`${base}/#incident=${inc.incidentId}`, { waitUntil: 'domcontentloaded' });
    await page.locator('a[href="#investigator-heading"]').waitFor();
    assert.equal(await page.locator('#investigator-incident-id').inputValue(), inc.incidentId);
    assert.equal(await page.locator('#investigator-token').inputValue(), '');
    assert.equal(await page.locator('meta[name="demo-join-presets"]').getAttribute('content'), 'disabled');
    assert.equal(presetRequests.length, 0, 'normal UI must not request disabled demo presets');

    // Participant token is denied in investigator view
    await page.fill('#investigator-incident-id', inc.incidentId);
    await page.fill('#investigator-token', joined.participantToken);
    await page.focus('#investigator-load-btn');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#investigator-status[role="alert"]');
    const deniedText = await page.textContent('#investigator-status');
    assert.ok(deniedText.includes('owner token is required'));
    assert.equal((await fetch(`${base}/v1/incidents/${inc.incidentId}/toy-advisory`, { headers: { authorization: `Bearer ${joined.participantToken}` } })).status, 403);
    assert.equal((await fetch(`${base}/v1/incidents/${inc.incidentId}/synthetic-replay`, { headers: { authorization: `Bearer ${joined.participantToken}` } })).status, 403);

    // Owner token loads imported + manual findings, all 4 verdicts, and integrity distinction
    await page.fill('#investigator-token', inc.ownerToken);
    await page.click('#investigator-load-btn');
    await page.waitForSelector('#investigator-table');
    await page.locator('.governance-drawer > summary').click();
    const positionPanel = page.locator('section[aria-labelledby="position-receipt-heading"]');
    await positionPanel.locator('input[name="participantId"]').fill(joined.participantId);
    await positionPanel.getByRole('button', { name: 'Capture position receipts' }).click();
    await positionPanel.getByRole('alert').waitFor();
    assert.match(await positionPanel.innerText(), /At least two recent committed position receipts/);
    for (let n = 0; n < 2; n++) {
      const response = await fetch(`${base}/v1/incidents/${inc.incidentId}/position`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${joined.participantToken}` }, body: JSON.stringify({ lat: 12.97, lon: 77.59, sourceTimestampUtcMs: Date.now(), clientEventId: `position-ui-${n}` }) });
      assert.equal(response.status, 201);
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
    await positionPanel.getByRole('button', { name: 'Capture position receipts' }).click();
    await positionPanel.getByRole('button', { name: 'Check receipt advisory' }).waitFor();
    assert.match(await positionPanel.innerText(), /local authenticated-session alias, not hardware identity/);
    await positionPanel.getByRole('button', { name: 'Check receipt advisory' }).click();
    await positionPanel.locator('.advisory-panel').waitFor();
    assert.match(await positionPanel.innerText(), /research-only|Research-only/);
    const auditPanel = page.locator('section[aria-labelledby="audit-stream-heading"]');
    await auditPanel.getByRole('button', { name: 'Check audit stream' }).click();
    await auditPanel.getByRole('status').waitFor();
    assert.match(await auditPanel.innerText(), /Relay: disabled; counts unavailable/);
    assert.match(await auditPanel.innerText(), /Toy ML: process-running-unverified; consumer: unknown/);
    const replayPanel = page.locator('section[aria-labelledby="synthetic-replay-heading"]');
    const replayPoll = page.waitForResponse((response) =>
      response.request().method() === 'GET' && new URL(response.url()).pathname.endsWith('/synthetic-replay'));
    await replayPanel.getByRole('button', { name: 'Play' }).click();
    await replayPanel.locator('[role="status"]', { hasText: 'UTC unknown' }).waitFor();
    assert.equal((await replayPoll).status(), 200, 'playing replay must poll the worker');
    assert.match(await replayPanel.innerText(), /Generated coordinates, not a flight log/);
    assert.match(await replayPanel.innerText(), /UTC unknown/);
    assert.match(await replayPanel.innerText(), /WGS84 \(degrees\)/);
    assert.match(await replayPanel.innerText(), /worker ready/);
    await replayPanel.getByRole('table', { name: 'Generated samples reached so far (not a flight log)' }).waitFor();
    const contextDisclosure = page.locator('.finding-context').first();
    await contextDisclosure.locator('summary').click();
    const nextPoll = page.waitForResponse((response) => response.request().method() === 'GET' && new URL(response.url()).pathname.endsWith('/synthetic-replay'));
    await nextPoll;
    assert.equal(await contextDisclosure.evaluate((node) => node.open), true, 'polling must preserve open finding context');
    await replayPanel.getByRole('button', { name: '2x speed' }).click();
    await replayPanel.locator('[role="status"]', { hasText: 'speed 2x' }).waitFor();
    assert.match(await replayPanel.innerText(), /speed 2x/);
    await replayPanel.getByRole('button', { name: 'Pause' }).click();
    await replayPanel.locator('[role="status"]', { hasText: 'Paused;' }).waitFor();
    await replayPanel.getByRole('button', { name: 'Restart' }).click();
    await replayPanel.locator('[role="status"]', { hasText: 'Paused; relative 0 ms' }).waitFor();
    assert.match(await replayPanel.innerText(), /Paused; relative 0 ms/);
    await page.getByRole('button', { name: 'Run toy example' }).click();
    await page.waitForSelector('table:has-text("Fixture feature contributions")');
    const toyPanel = page.locator('section[aria-labelledby="toy-advisory-heading"]');
    const toyText = await toyPanel.innerText();
    assert.match(toyText, /not this incident or finding/);
    assert.match(toyText, /uncalibrated toy score/);
    assert.match(toyText, /ordinary captured artifacts abstain/);
    assert.equal(await toyPanel.locator('svg[role="img"] rect').count(), 3);
    assert.equal(await toyPanel.locator('.contribution-table tbody tr').count(), 3);
    await replayPanel.getByRole('button', { name: 'Refresh' }).click();
    await replayPanel.locator('svg[role="img"] circle').waitFor();
    assert.equal(await replayPanel.locator('svg[role="img"] polyline').count(), 0);
    const evalPanel = page.locator('section[aria-labelledby="evaluation-heading"]');
    await evalPanel.getByRole('button', { name: 'Check evaluation status' }).focus();
    await page.keyboard.press('Enter');
    await evalPanel.getByRole('status').waitFor();
    assert.match(await evalPanel.innerText(), /Evaluation: BLOCKED/);
    assert.ok(!(await evalPanel.innerText()).includes('\uFFFD'));
    assert.equal(await page.evaluate(() => document.activeElement?.className), 'eval-status-btn');
    assert.equal(await evalPanel.locator('.evaluation-table').count(), 0);
    let releaseEvaluation;
    const evaluationGate = new Promise((resolve) => { releaseEvaluation = resolve; });
    await page.route('**/evaluation-status', async (route) => { await evaluationGate; await route.continue(); }, { times: 1 });
    await evalPanel.getByRole('button', { name: 'Check evaluation status' }).click();
    await page.locator('#responder-tab').click();
    await page.locator('#join-form input[name="participantName"]').focus();
    releaseEvaluation();
    await page.waitForFunction(() => !document.querySelector('.eval-status-btn')?.disabled);
    assert.equal(await page.locator('#join-form input[name="participantName"]').evaluate((el) => el === document.activeElement), true, 'async completion must not steal focus');
    await page.locator('#investigator-tab').click();
    let releaseInternalFocus;
    const internalFocusGate = new Promise((resolve) => { releaseInternalFocus = resolve; });
    await page.route('**/evaluation-status', async (route) => { await internalFocusGate; await route.continue(); }, { times: 1 });
    await evalPanel.getByRole('button', { name: 'Check evaluation status' }).click();
    await page.locator('#comparison-form select[name="left"]').focus();
    releaseInternalFocus();
    await page.waitForFunction(() => !document.querySelector('.eval-status-btn')?.disabled);
    assert.equal(await page.locator('#comparison-form select[name="left"]').evaluate((el) => el === document.activeElement), true, 'async rerender must preserve focus inside investigator');
    assert.match(await replayPanel.innerText(), /synthetic-replay-sample-/);
    await page.locator('.evidence-toggle-btn[data-finding-id="f-toy-window"]').click();
    const toyDrill = page.locator('.evidence-drilldown[data-finding-id="f-toy-window"]');
    await toyDrill.locator('.evidence-advisory-btn').click();
    await toyDrill.getByRole('status').waitFor();
    assert.match(await toyDrill.innerText(), /observation-scope-unverified/);
    const tableText = await page.textContent('#investigator-table');
    for (const expected of ['Verdict: PASS', 'Verdict: FAIL', 'Verdict: INCONCLUSIVE', 'Verdict: BLOCKED', 'Source: Imported test artifact', 'Local SHA-256 verified bytes only', 'Source: Manual owner summary', 'Both browsers observed marker.', 'Crew B missed marker after reconnect.', 'Clock bound unmeasured.', 'OS isolation pending review.']) {
      assert.ok(tableText.includes(expected), `Missing ${expected}`);
    }
    const contextBox = page.locator('tr', { hasText: 'f-fail-imported' }).locator('.finding-context');
    if (!(await contextBox.evaluate((node) => node.open))) await contextBox.locator('summary').click();
    await contextBox.locator('dd').first().waitFor({ state: 'visible' });
    assert.match(await contextBox.innerText(), /marker-defect/);
    assert.match(await contextBox.innerText(), /run-import-e2e/);
    assert.match(await contextBox.innerText(), /Reproduction/);

    // Keyboard-accessible evidence drill-down expands verified JSON and collapses
    const toggleBtn = page.locator('.evidence-toggle-btn[data-finding-id="f-fail-imported"][data-ref-id="ev-fail"]');
    assert.equal(await toggleBtn.getAttribute('aria-expanded'), 'false');
    await toggleBtn.focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('.evidence-drilldown[data-finding-id="f-fail-imported"] .evidence-json');
    assert.equal(await toggleBtn.getAttribute('aria-expanded'), 'true');
    const drillText = await page.textContent('.evidence-drilldown[data-finding-id="f-fail-imported"]');
    assert.ok(drillText.includes('Crew B missed marker after reconnect.'));
    await page.locator('.evidence-drilldown[data-finding-id="f-fail-imported"] .evidence-advisory-btn').click();
    await page.waitForSelector('.evidence-drilldown[data-finding-id="f-fail-imported"] [role="status"]');
    assert.equal(await page.locator('.evidence-drilldown[data-finding-id="f-fail-imported"] .evidence-advisory-btn').evaluate((el) => el === document.activeElement), true);
    assert.match(await page.locator('.evidence-drilldown[data-finding-id="f-fail-imported"]').innerText(), /abstained \(clock-and-observation-window-unverified\)/);
    assert.match(drillText, /Recorded service events, in artifact order/);
    assert.match(drillText, /marker_added/);
    assert.match(drillText, /clock bounds and cross-source ordering are not established/);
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
    await page.selectOption('#comparison-form select[name="right"]', 'f-healthy-imported');
    assert.equal(await page.locator('.comparison-columns').count(), 0, 'changing a selection clears stale comparison');
    await page.selectOption('#comparison-form select[name="right"]', 'f-fail-imported');
    await page.locator('.evidence-toggle-btn[data-finding-id="f-fail-imported"]').click();
    assert.equal(await page.locator('#comparison-form select[name="left"]').inputValue(), 'f-healthy-imported');
    assert.equal(await page.locator('#comparison-form select[name="right"]').inputValue(), 'f-fail-imported');
    await page.selectOption('#comparison-form select[name="left"]', 'f-healthy-imported');
    await page.selectOption('#comparison-form select[name="right"]', 'f-healthy-imported');
    await page.getByRole('button', { name: 'Compare evidence' }).click();
    assert.match(await page.locator('.finding-comparison [role="alert"]').innerText(), /two different/);
    await page.setViewportSize({ width: 375, height: 800 });
    assert.equal(await page.locator('.finding-comparison').evaluate((el) => el.scrollWidth <= el.clientWidth), true);
    assert.equal(await page.locator('#investigator-view').evaluate((el) => el.scrollWidth <= el.clientWidth), true);
    assert.equal(await toyPanel.locator('.chart-figure').evaluate((el) => el.scrollWidth <= el.clientWidth), true);

    // Owner records a non-destructive human review annotation without altering the imported FAIL verdict
    const reviewBox = page.locator('tr', { hasText: 'f-fail-imported' }).locator('.review-box');
    await reviewBox.locator('summary').click();
    await reviewBox.locator('select[name="disposition"]').selectOption('disputed');
    await reviewBox.locator('input[name="reviewerLabel"]').fill('Demo Owner');
    await reviewBox.locator('input[name="note"]').fill('Verified Browser B missed marker.');
    await page.locator('.evidence-toggle-btn[data-finding-id="f-fail-imported"]').click();
    assert.equal(await reviewBox.locator('input[name="note"]').inputValue(), 'Verified Browser B missed marker.');
    assert.equal(await reviewBox.locator('select[name="disposition"]').inputValue(), 'disputed');
    await page.route('**/findings/f-fail-imported/review', async (route) => {
      const saved = await route.fetch();
      assert.equal(saved.status(), 201);
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'lost-response' }) });
    }, { times: 1 });
    await reviewBox.getByRole('button', { name: 'Save review note' }).click();
    await reviewBox.locator('[role="alert"]').waitFor();
    assert.equal(await reviewBox.locator('input[name="note"]').inputValue(), 'Verified Browser B missed marker.');
    assert.equal(await reviewBox.locator('select[name="disposition"]').inputValue(), 'disputed');
    await reviewBox.locator('input[name="note"]').dispatchEvent('change');
    await reviewBox.getByRole('button', { name: 'Save review note' }).click();
    await page.waitForSelector('tr:has-text("f-fail-imported"):has-text("Verified Browser B missed marker.")');
    const rowText = await page.locator('tr', { hasText: 'f-fail-imported' }).innerText();
    assert.ok(rowText.includes('Verdict: FAIL'));
    assert.ok(rowText.includes('disputed'));
    assert.ok(rowText.includes('Review note saved.'));
    assert.ok(rowText.includes('Reviewer names are owner-supplied'));
    const stored = await (await fetch(`${base}/v1/incidents/${inc.incidentId}/findings`, { headers: { authorization: `Bearer ${inc.ownerToken}` } })).json();
    assert.equal(stored.findings.find((item) => item.finding.findingId === 'f-fail-imported').humanReviews.length, 1);
    await page.fill('#investigator-incident-id', 'inc-other');
    assert.equal(await page.locator('#investigator-table').count(), 0, 'changing scope clears old findings');
    assert.equal(await page.locator('section[aria-labelledby="toy-advisory-heading"]').count(), 0, 'changing scope clears prior advisory controls');
    assert.equal(await page.locator('section[aria-labelledby="synthetic-replay-heading"]').count(), 0);
    assert.equal(await page.locator('section[aria-labelledby="audit-stream-heading"]').count(), 0);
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
    await page.locator('#responder-tab').click();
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
