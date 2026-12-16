import test from 'node:test';
import assert from 'node:assert/strict';
import { createIncidentServer } from '../../incident-service/src/server.mjs';
import { checkPlaywrightAvailability, chromiumLaunchOptions } from '../e2e/two-browser-slice.mjs';

// Browser interaction coverage with a deterministic replay response. The
// separate investigator E2E exercises the real Docker worker.
test('replay polling preserves investigator disclosures and controls', async (t) => {
  const check = await checkPlaywrightAvailability();
  if (!check.available) { t.skip(check.reason); return; }
  const browser = await check.pw.chromium.launch(chromiumLaunchOptions());
  const server = createIncidentServer({ INCIDENT_SYNTHETIC_REPLAY: '1' });
  const { host, port } = await server.start();
  const base = `http://${host}:${port}`;
  try {
    const incident = await (await fetch(`${base}/v1/incidents`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Interaction fixture', ownerName: 'Owner' }),
    })).json();
    const finding = { schemaVersion: 1, findingId: 'f-context', requirementId: 'FR-4.3',
      requirementVersion: '1.0', scenarioId: 'marker', runId: 'run-context', verdict: 'PASS',
      evidenceRefs: ['ev-context'], ruleId: 'rule-1', policyVersion: 'v1', observedAt: '2026-12-16T09:00:00Z',
      uncertainty: [], reproduction: 'Inspect the marker.' };
    const response = await fetch(`${base}/v1/incidents/${incident.incidentId}/findings`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${incident.ownerToken}` },
      body: JSON.stringify({ finding, evidenceItems: [{ refId: 'ev-context', summary: 'Synthetic marker observed.' }] }),
    });
    assert.equal(response.status, 201);
    const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
    let polls = 0;
    await page.route('**/v1/incidents/*/synthetic-replay', async (route) => {
      if (route.request().method() === 'GET') polls++;
      await route.fulfill({ json: { sourceType: 'synthetic', clockDomain: 'relative-replay',
        sourceUtcMs: null, clockUncertaintyMs: null, workerStatus: 'ready', fixtureId: 'fixture-1',
        coordinateSystem: 'WGS84', coordinateUnits: 'degrees', playing: true, speed: 1,
        positionMs: 1000, points: [{ offsetMs: 0, lat: 12.97, lon: 77.59, evidenceRef: 'sample-1' },
          { offsetMs: 1000, lat: 12.98, lon: 77.60, evidenceRef: 'sample-2' }] } });
    });
    await page.goto(`${base}/#incident=${incident.incidentId}`);
    await page.locator('#investigator-token').fill(incident.ownerToken);
    await page.locator('#investigator-load-btn').click();
    const context = page.locator('.finding-context').first();
    await context.locator('summary').click();
    const replay = page.locator('[aria-labelledby="synthetic-replay-heading"]');
    await replay.getByRole('button', { name: 'Play', exact: true }).click();
    await replay.getByRole('table').waitFor();
    await page.waitForFunction(() => document.querySelector('.synthetic-replay-btn[data-action="play"]')?.getAttribute('aria-pressed') === 'true');
    await page.waitForResponse((r) => r.request().method() === 'GET' && r.url().endsWith('/synthetic-replay'));
    assert.ok(polls > 0);
    assert.equal(await context.evaluate((node) => node.open), true);
    assert.equal(await replay.getByRole('button', { name: 'Play', exact: true }).getAttribute('aria-pressed'), 'true');
    if (process.env.LIR_UI_SCREENSHOT) await page.screenshot({ path: process.env.LIR_UI_SCREENSHOT, fullPage: true });
    await page.setViewportSize({ width: 375, height: 800 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  } finally {
    await browser.close();
    await server.close();
  }
});
