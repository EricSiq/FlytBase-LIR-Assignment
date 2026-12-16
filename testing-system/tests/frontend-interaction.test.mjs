import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createIncidentServer } from '../../incident-service/src/server.mjs';
import { checkPlaywrightAvailability, chromiumLaunchOptions } from '../e2e/two-browser-slice.mjs';

test('synthetic quick-join presets fill credentials and join the same incident', async (t) => {
  const check = await checkPlaywrightAvailability();
  if (!check.available) { t.skip(`chromium-unavailable:${check.reason}`); return; }
  const demoJoinIncident = {};
  const demoOwnerPreset = { code: 'private-test-code' };
  const server = createIncidentServer({}, { enableDemoJoinPresets: true, demoJoinIncident, demoOwnerPreset });
  let browser;
  try {
    const { host, port } = await server.start();
    const created = await (await fetch(`http://${host}:${port}/v1/incidents`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Intake demo', ownerName: 'Owner' }),
    })).json();
    Object.assign(demoJoinIncident, { incidentId: created.incidentId, inviteToken: created.inviteToken });
    Object.assign(demoOwnerPreset, { incidentId: created.incidentId, ownerToken: created.ownerToken });
    const presetResponse = await fetch(`http://${host}:${port}/demo/join-presets`, { headers: { 'x-demo-request': '1' } });
    const presetText = await presetResponse.text();
    assert.ok(!presetText.includes(created.ownerToken), 'public demo presets must never expose owner credentials');
    const ownerEndpoint = `http://${host}:${port}/demo/owner-preset`;
    assert.equal((await fetch(ownerEndpoint, { method: 'POST' })).status, 403);
    assert.equal((await fetch(ownerEndpoint, { method: 'POST', headers: { 'x-demo-owner-code': demoOwnerPreset.code, origin: 'https://example.com' } })).status, 403);
    browser = await check.pw.chromium.launch(chromiumLaunchOptions());
    const page = await browser.newPage();
    await page.goto(`http://${host}:${port}`);
    await page.getByRole('tab', { name: /investigator/i }).click();
    await page.getByLabel('Private demo access code').fill(demoOwnerPreset.code);
    await page.getByRole('button', { name: 'Prefill demo owner details' }).click();
    await page.locator('#investigator-status').filter({ hasText: 'No synthetic findings recorded for this incident.' }).waitFor();
    assert.equal(await page.getByLabel('Finding target ID').inputValue(), created.incidentId);
    assert.equal(await page.getByLabel('Owner / investigator token').inputValue(), created.ownerToken);
    await page.getByRole('tab', { name: /responder/i }).click();
    await page.locator('#quick-join-presets').waitFor({ state: 'visible' });
    assert.equal(await page.getByLabel('Your name').inputValue(), 'Crew A');
    const id = await page.getByLabel('Incident ID').inputValue();
    assert.equal(id, created.incidentId);
    assert.ok(id && await page.getByLabel('Invite token').inputValue());
    await page.getByLabel('Your name').fill('Edited name');
    await page.getByRole('button', { name: 'Fill participant details' }).click();
    assert.equal(await page.getByLabel('Your name').inputValue(), 'Crew A');
    await page.getByLabel('Demo participant').selectOption('1');
    assert.equal(await page.getByLabel('Your name').inputValue(), 'Crew B');
    assert.equal(await page.getByLabel('Incident ID').inputValue(), id);
    await page.getByRole('button', { name: 'Join Incident' }).click();
    await page.waitForSelector('[data-join-status="joined"][data-connection="connected"]');
    const sample = page.locator('#synthetic-video-panel');
    assert.equal(await sample.getAttribute('open'), null);
    assert.equal(await page.locator('#synthetic-video').isVisible(), false);
    await page.getByText('Synthetic video sample (prerecorded)').click();
    assert.equal(await page.locator('#synthetic-video').isVisible(), true);
  } finally { if (browser) await browser.close(); await server.close(); }
});

test('demo controls preserve focus, update recipients and clear accepted Enter submissions', async (t) => {
  const check = await checkPlaywrightAvailability();
  if (!check.available) { t.skip(`chromium-unavailable:${check.reason}`); return; }
  const server = createIncidentServer({});
  let browser;
  try {
    const { host, port } = await server.start();
    const origin = `http://${host}:${port}`;
    const createdResponse = await fetch(`${origin}/v1/incidents`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Synthetic interaction test', ownerName: 'Owner' }),
    });
    assert.equal(createdResponse.status, 201);
    const incident = await createdResponse.json();
    browser = await check.pw.chromium.launch(chromiumLaunchOptions());
    const page = await browser.newPage();
    await page.goto(origin);
    assert.equal(await page.locator('.lir-grid').count(), 0);
    await page.getByLabel('Incident ID').fill(incident.incidentId);
    await page.getByLabel('Invite token').fill(incident.inviteToken);
    await page.getByLabel('Your name').fill('Crew A');
    await page.getByRole('button', { name: 'Join Incident' }).click();
    await page.waitForSelector('[data-join-status="joined"][data-connection="connected"]');

    await page.getByText('Prefill a synthetic demo').click();
    await page.getByLabel('Demo story').selectOption('delay');
    await page.getByRole('button', { name: 'Fill drafts' }).click();
    assert.match(await page.getByLabel('Marker label').inputValue(), /Synthetic staging area/);
    assert.match(await page.getByLabel('Message text').inputValue(), /Synthetic demo/);
    assert.match(await page.locator('.demo-presets').innerText(), /does not affect this incident view/);
    assert.equal(await page.locator('#marker-list').innerText(), 'No shared markers');
    assert.equal(await page.locator('#message-list').innerText(), 'No messages');

    const audience = page.locator('#message-form select[name="audience"]');
    await audience.focus();
    await audience.evaluate((element) => { window.testFocusedAudience = element; });
    const joined = await fetch(`${origin}/v1/incidents/${incident.incidentId}/join`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ inviteToken: incident.inviteToken, participantName: 'Crew B' }),
    });
    assert.equal(joined.status, 201);
    await page.waitForFunction(() => [...document.querySelectorAll('#message-form select[name="audience"] option')].some((option) => option.textContent.includes('Crew B')));
    assert.equal(await audience.evaluate((element) => element === window.testFocusedAudience && document.activeElement === element), true);

    const body = page.locator('#message-form input[name="body"]');
    await body.fill('Synthetic update');
    await body.press('Enter');
    await page.waitForFunction(() => document.querySelector('#message-status')?.textContent.includes('Accepted by server'));
    assert.equal(await body.inputValue(), '');
    await page.getByLabel('Marker label').fill('Synthetic marker');
    await page.getByLabel('Latitude').fill('18.5');
    await page.getByLabel('Longitude').fill('73.6');
    let releaseMarker;
    const markerGate = new Promise((resolve) => { releaseMarker = resolve; });
    await page.route('**/v1/incidents/*/markers', async (route) => {
      await markerGate;
      await route.continue();
    });
    await page.getByLabel('Marker label').press('Enter');
    try {
      await page.waitForFunction(() => document.querySelector('#marker-status')?.textContent.includes('Sharing'));
      assert.equal(await page.getByLabel('Marker label').isDisabled(), true, 'focused marker input must be disabled while sharing');
    } finally { releaseMarker(); }
    await page.waitForFunction(() => document.querySelector('#marker-status')?.textContent.includes('Marker accepted'));
    for (const label of ['Marker label', 'Latitude', 'Longitude']) assert.equal(await page.getByLabel(label).inputValue(), '');

    const closed = await fetch(`${origin}/v1/incidents/${incident.incidentId}/close`, {
      method: 'POST', headers: { authorization: `Bearer ${incident.ownerToken}` },
    });
    assert.ok(closed.ok);
    await page.waitForSelector('[data-join-status="closed"]');
    assert.match(await page.locator('.closure-banner').innerText(), /Live access has ended/);
    assert.equal(await page.locator('.lir-grid').count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Join Incident' }).isEnabled(), true);
  } finally { if (browser) await browser.close(); await server.close(); }
});
