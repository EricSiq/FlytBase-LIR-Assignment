import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createIncidentServer } from '../../incident-service/src/server.mjs';
import { checkPlaywrightAvailability, chromiumLaunchOptions } from '../e2e/two-browser-slice.mjs';

test('clean two-browser demo: drone, marker, targeted message and reconnect recovery', async (t) => {
  const check = await checkPlaywrightAvailability();
  if (!check.available) { t.skip(`chromium-unavailable:${check.reason}`); return; }
  const server = createIncidentServer({ INCIDENT_ENABLE_SYNTHETIC_DRONES: 'true', INCIDENT_ENABLE_SYNTHETIC_VIDEO: 'true' });
  let browser;
  try {
    const { host, port } = await server.start();
    const origin = `http://${host}:${port}`;
    const post = async (path, body, token) => {
      const response = await fetch(`${origin}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
      assert.ok(response.ok, `request failed: ${response.status}`);
      return response.json();
    };
    const incident = await post('/v1/incidents', { title: 'Synthetic demo', ownerName: 'Owner' });
    browser = await check.pw.chromium.launch(chromiumLaunchOptions());
    const pageA = await (await browser.newContext()).newPage();
    const pageB = await (await browser.newContext()).newPage();
    for (const [page, name] of [[pageA, 'Crew A'], [pageB, 'Crew B']]) {
      await page.goto(origin);
      await page.fill('input[name="incidentId"]', incident.incidentId);
      await page.fill('input[name="inviteToken"]', incident.inviteToken);
      await page.fill('input[name="participantName"]', name);
      await page.click('#join-form button[type="submit"]');
      await page.waitForSelector('[data-join-status="joined"][data-connection="connected"]');
      await page.waitForFunction(() => document.querySelector('#incident-status-summary')?.textContent.includes('estimate from server snapshot'));
      await page.waitForFunction(() => document.querySelector('#drone-selection')?.options.length === 2);
      await page.selectOption('#drone-selection', 'drone-2');
      await page.waitForSelector('#map-panel[data-selected-entity-id="drone-2"]');
    }
    const select = pageA.locator('#drone-selection');
    await select.focus();
    await select.evaluate((el) => { window.__demoActiveControl = el; });
    await pageA.waitForTimeout(1500);
    assert.equal(await select.evaluate((el) => el === window.__demoActiveControl && document.activeElement === el), true);
    await pageA.context().setOffline(true);
    await pageA.waitForSelector('[data-connection="reconnecting"]');
    assert.match(await pageA.locator('#incident-status-summary').innerText(), /at last snapshot; connection interrupted/);
    assert.equal(await select.evaluate((el) => el === window.__demoActiveControl && document.activeElement === el), true);
    assert.match(await pageA.locator('#drone-panel').innerText(), /state disconnected/);
    await pageA.context().setOffline(false);
    await pageA.waitForSelector('[data-connection="connected"]');
    await pageA.waitForFunction(() => document.querySelector('#incident-status-summary')?.textContent.includes('estimate from server snapshot'));
    await pageA.locator('#marker-form input[name="lat"]').focus();
    await pageA.locator('#marker-form input[name="lat"]').evaluate((el) => { window.__demoActiveControl = el; });
    await pageA.waitForTimeout(1500);
    assert.equal(await pageA.locator('#marker-form input[name="lat"]').evaluate((el) => el === window.__demoActiveControl && document.activeElement === el), true);
    await pageB.waitForSelector('#synthetic-video-panel[data-feed-id="drone-2"][data-progress="advancing"]', { timeout: 8000 });
    await pageB.context().setOffline(true);
    await pageB.waitForSelector('[data-connection="reconnecting"]');
    await pageA.fill('#marker-form input[name="label"]', 'Demo staging area');
    await pageA.fill('#marker-form input[name="lat"]', '18.5613');
    await pageA.fill('#marker-form input[name="lon"]', '73.6944');
    await pageA.locator('#marker-form input[name="label"]').focus();
    await pageA.waitForTimeout(1100);
    assert.equal(await pageA.locator('#marker-form input[name="label"]').inputValue(), 'Demo staging area');
    assert.equal(await pageA.locator('#marker-form input[name="label"]').evaluate((el) => document.activeElement === el), true);
    // The server accepts this request but its response is lost; retry must deduplicate.
    await pageA.route('**/markers', async (route) => { await route.fetch(); await route.abort(); }, { times: 1 });
    await pageA.click('#marker-form button[type="submit"]');
    await pageA.waitForFunction(() => document.querySelector('#marker-status')?.textContent.includes('Draft preserved'));
    assert.equal(await pageA.locator('#marker-form input[name="label"]').inputValue(), 'Demo staging area');
    await pageA.click('#marker-form button[type="submit"]');
    await pageA.waitForFunction(() => document.querySelector('#marker-status')?.textContent.includes('accepted by server'));
    assert.equal(await pageA.locator('#marker-list li').filter({ hasText: 'Demo staging area' }).count(), 1);
    await post(`/v1/incidents/${incident.incidentId}/messages`, { body: 'Demo message for Crew B', audience: ['part-3'], urgency: 'urgent' }, incident.ownerToken);
    await pageA.waitForFunction(() => document.querySelector('#marker-list')?.textContent.includes('Demo staging area'));
    assert.doesNotMatch(await pageA.locator('#message-list').innerText(), /Demo message for Crew B/);
    await pageB.context().setOffline(false);
    await pageB.waitForSelector('[data-connection="connected"]');
    await pageB.waitForFunction(() => document.querySelector('#marker-list')?.textContent.includes('Demo staging area'));
    await pageB.waitForFunction(() => document.querySelector('#message-list')?.textContent.includes('Demo message for Crew B'));
    await pageB.waitForSelector('#synthetic-video-panel[data-feed-id="drone-2"][data-progress="advancing"]', { timeout: 8000 });
  } finally { if (browser) await browser.close(); await server.close(); }
});

test('failed initial snapshot clears session and does not start a stream on online', async (t) => {
  const check = await checkPlaywrightAvailability();
  if (!check.available) { t.skip(`chromium-unavailable:${check.reason}`); return; }
  const server = createIncidentServer({});
  let browser;
  try {
    const { host, port } = await server.start();
    const origin = `http://${host}:${port}`;
    const response = await fetch(`${origin}/v1/incidents`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Join failure', ownerName: 'Owner' }) });
    const incident = await response.json();
    browser = await check.pw.chromium.launch(chromiumLaunchOptions());
    const page = await browser.newPage();
    let streamRequests = 0;
    page.on('request', (request) => { if (request.url().includes('/stream?')) streamRequests++; });
    await page.route(`**/v1/incidents/${incident.incidentId}?*`, (route) => route.abort());
    await page.goto(origin);
    await page.fill('input[name="incidentId"]', incident.incidentId);
    await page.fill('input[name="inviteToken"]', incident.inviteToken);
    await page.fill('input[name="participantName"]', 'Crew A');
    await page.click('#join-form button[type="submit"]');
    await page.waitForSelector('[data-join-status="error"]');
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForTimeout(400);
    assert.equal(streamRequests, 0);
    assert.equal(await page.locator('[data-join-status="error"]').count(), 1);
  } finally { if (browser) await browser.close(); await server.close(); }
});
