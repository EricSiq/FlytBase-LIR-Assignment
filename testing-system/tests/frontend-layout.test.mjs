import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createIncidentServer } from '../../incident-service/src/server.mjs';
import { checkPlaywrightAvailability, chromiumLaunchOptions } from '../e2e/two-browser-slice.mjs';

test('demo layout stays usable on narrow and desktop viewports', async (t) => {
  const check = await checkPlaywrightAvailability();
  if (!check.available) { t.skip(`chromium-unavailable:${check.reason}`); return; }
  const server = createIncidentServer({});
  let browser;
  try {
    const { host, port } = await server.start();
    const origin = `http://${host}:${port}`;
    const response = await fetch(`${origin}/v1/incidents`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Synthetic layout review', ownerName: 'Owner' }) });
    assert.equal(response.status, 201);
    const incident = await response.json();
    browser = await check.pw.chromium.launch(chromiumLaunchOptions());
    for (const width of [320, 390, 1440]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      try {
        await page.goto(origin);
        assert.equal(await page.getByLabel('Incident ID').count(), 1);
        assert.equal(await page.getByLabel('Invite token').getAttribute('type'), 'password');
        await page.getByLabel('Incident ID').fill(incident.incidentId);
        await page.getByLabel('Invite token').fill(incident.inviteToken);
        await page.getByLabel('Your name').fill(`Crew ${width}`);
        await page.getByRole('button', { name: 'Join Incident' }).click();
        await page.waitForSelector('[data-join-status="joined"][data-connection="connected"]');
        assert.equal(await page.locator('.lir-join').isVisible(), false);
        for (const label of ['Marker label', 'Latitude', 'Longitude', 'Message text']) {
          const control = page.getByLabel(label);
          assert.equal(await control.count(), 1, label);
          assert.ok((await control.boundingBox()).height >= 44, `${label} touch target`);
        }
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `horizontal overflow at ${width}px`);
      } finally { await page.close(); }
    }
  } finally { if (browser) await browser.close(); await server.close(); }
});
