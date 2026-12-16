import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createIncidentServer } from '../../incident-service/src/server.mjs';
import { checkPlaywrightAvailability, chromiumLaunchOptions } from '../e2e/two-browser-slice.mjs';

test('two participants see a selected synthetic drone and honest disconnect state', async (t) => {
  const check = await checkPlaywrightAvailability();
  if (!check.available) { t.skip('chromium-unavailable'); return; }
  const server = createIncidentServer({ INCIDENT_ENABLE_SYNTHETIC_DRONES: 'true', INCIDENT_ENABLE_SYNTHETIC_VIDEO: 'true' });
  let browser;
  try {
    const { host, port } = await server.start();
    const origin = `http://${host}:${port}`;
    const created = await (await fetch(`${origin}/v1/incidents`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Drone slice', ownerName: 'Owner' }) })).json();
    const sampleUrl = `${origin}/v1/incidents/${created.incidentId}/synthetic-video/drone-1`;
    assert.equal((await fetch(sampleUrl)).status, 401);
    const other = await (await fetch(`${origin}/v1/incidents`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Other incident', ownerName: 'Other' }) })).json();
    assert.equal((await fetch(sampleUrl, { headers: { authorization: `Bearer ${other.ownerToken}` } })).status, 403);
    const authorizedSample = await fetch(sampleUrl, { headers: { authorization: `Bearer ${created.ownerToken}` } });
    assert.equal(authorizedSample.status, 200);
    assert.equal(authorizedSample.headers.get('x-synthetic-drone-id'), 'drone-1');
    assert.equal(authorizedSample.headers.get('cache-control'), 'no-store');
    assert.ok((await authorizedSample.arrayBuffer()).byteLength > 0);
    browser = await check.pw.chromium.launch(chromiumLaunchOptions());
    const pageA = await (await browser.newContext()).newPage();
    const pageB = await (await browser.newContext()).newPage();
    for (const [page, name] of [[pageA, 'Crew A'], [pageB, 'Crew B']]) {
      await page.goto(origin);
      await page.fill('input[name="incidentId"]', created.incidentId);
      await page.fill('input[name="inviteToken"]', created.inviteToken);
      await page.fill('input[name="participantName"]', name);
      await page.click('#join-form button[type="submit"]');
      await page.waitForSelector('[data-join-status="joined"][data-connection="connected"]');
      await page.waitForFunction(() => document.querySelector('#drone-selection')?.options.length === 2);
    }
    await pageA.selectOption('#drone-selection', 'drone-2');
    await pageB.selectOption('#drone-selection', 'drone-2');
    for (const page of [pageA, pageB]) {
      await page.waitForSelector('#map-panel[data-selected-entity-id="drone-2"]');
      assert.match(await page.locator('#drone-panel').innerText(), /Selected: drone-2/);
      assert.match(await page.locator('#drone-panel').innerText(), /Synthetic shared test fleet/);
    }
    await pageB.waitForSelector('#synthetic-video-panel[data-feed-id="drone-2"][data-progress="advancing"]', { timeout: 8000 });
    assert.match(await pageB.locator('#synthetic-video-panel').innerText(), /Synthetic video sample \(prerecorded\)/);
    assert.match(await pageB.locator('#synthetic-video-panel').textContent(), /not a live view of the incident/);
    await pageB.locator('#synthetic-video').evaluate((video) => video.pause());
    await pageB.waitForSelector('#synthetic-video-panel[data-progress="paused"]', { timeout: 5000 });
    await pageB.locator('#synthetic-video').evaluate((video) => video.play());
    // A response for drone-1 that claims drone-2 must never be displayed as drone-1.
    const wrongFeed = async (route) => route.fulfill({ status: 200, headers: {
      'content-type': 'video/mp4', 'content-length': '1', 'x-synthetic-drone-id': 'drone-2',
    }, body: 'x' });
    await pageB.route('**/synthetic-video/drone-1', wrongFeed);
    await pageB.selectOption('#drone-selection', 'drone-1');
    await pageB.waitForSelector('#map-panel[data-selected-entity-id="drone-1"]');
    await pageB.waitForSelector('#synthetic-video-panel[data-progress="unavailable"]');
    assert.equal(await pageB.locator('#synthetic-video-panel').getAttribute('data-feed-id'), null);
    await pageB.unroute('**/synthetic-video/drone-1', wrongFeed);
    await pageB.selectOption('#drone-selection', 'drone-2');
    await pageB.waitForSelector('#synthetic-video-panel[data-feed-id="drone-2"]', { timeout: 8000 });
    await pageB.selectOption('#drone-selection', 'drone-1');
    await pageB.waitForSelector('#synthetic-video-panel[data-feed-id="drone-1"]', { timeout: 8000 });
    await pageB.selectOption('#drone-selection', 'drone-2');
    await pageB.waitForSelector('#synthetic-video-panel[data-feed-id="drone-2"]', { timeout: 8000 });
    await pageB.context().setOffline(true);
    await pageB.waitForSelector('[data-connection="reconnecting"]');
    assert.match(await pageB.locator('#drone-panel').innerText(), /state disconnected/);
    await pageB.waitForSelector('#synthetic-video-panel[data-progress="disconnected"]');
    await pageB.context().setOffline(false);
    await pageB.waitForSelector('[data-connection="connected"]');
    await pageB.waitForSelector('#map-panel[data-selected-entity-id="drone-2"]');
    await pageB.waitForSelector('#synthetic-video-panel[data-progress="advancing"]', { timeout: 8000 });
    await fetch(`${origin}/v1/incidents/${created.incidentId}/close`, { method: 'POST', headers: { authorization: `Bearer ${created.ownerToken}`, 'content-type': 'application/json' }, body: '{}' });
    assert.equal((await fetch(sampleUrl, { headers: { authorization: `Bearer ${created.ownerToken}` } })).status, 403);
  } finally { if (browser) await browser.close(); await server.close(); }
});
