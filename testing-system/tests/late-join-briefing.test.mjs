import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createIncidentServer } from '../../incident-service/src/server.mjs';
import { checkPlaywrightAvailability, chromiumLaunchOptions } from '../e2e/two-browser-slice.mjs';

test('late joiner receives a scoped incident briefing and no private message', async (t) => {
  const check = await checkPlaywrightAvailability();
  if (!check.available) { t.skip('chromium-unavailable'); return; }
  const server = createIncidentServer({});
  let browser;
  try {
    const { host, port } = await server.start();
    const origin = `http://${host}:${port}`;
    const post = async (path, body, token) => {
      const res = await fetch(`${origin}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
      assert.ok(res.ok, `setup HTTP ${res.status}`);
      return res.json();
    };
    const inc = await post('/v1/incidents', { title: 'Late Arrival', ownerName: 'Owner' });
    const early = await post(`/v1/incidents/${inc.incidentId}/join`, { inviteToken: inc.inviteToken, participantName: 'Early' });
    await post(`/v1/incidents/${inc.incidentId}/markers`, { label: 'Possible east vent leak', lat: 12.97, lon: 77.59, uncertainty: 'unverified report' }, inc.ownerToken);
    await post(`/v1/incidents/${inc.incidentId}/messages`, { body: 'Keep clear of east vent', urgency: 'urgent', audience: 'all' }, inc.ownerToken);
    await post(`/v1/incidents/${inc.incidentId}/messages`, { body: 'Private early message', audience: [early.participantId] }, inc.ownerToken);
    // More than one UI page of authorized history, with a private event interspersed.
    for (let i = 0; i < 51; i += 1) {
      await post(`/v1/incidents/${inc.incidentId}/position`, { lat: 12.97, lon: 77.59, clientEventId: `history-pos-${i}` }, inc.ownerToken);
    }
    browser = await check.pw.chromium.launch(chromiumLaunchOptions());
    const page = await browser.newPage();
    await page.goto(origin);
    await page.fill('input[name="incidentId"]', inc.incidentId);
    await page.fill('input[name="inviteToken"]', inc.inviteToken);
    await page.fill('input[name="participantName"]', 'Late');
    await page.click('#join-form button[type="submit"]');
    await page.waitForSelector('[data-join-status="joined"][data-connection="connected"]');
    const briefing = await page.locator('#incident-briefing').innerText();
    assert.match(briefing, /Possible east vent leak/);
    assert.match(briefing, /unverified report/);
    assert.match(briefing, /Keep clear of east vent/);
    assert.match(briefing, /not a complete timeline/);
    assert.equal((await page.locator('body').innerText()).includes('Private early message'), false);
    await page.click('#history-load');
    await page.waitForFunction(() => document.querySelector('#history-status')?.textContent.includes('More authorized events'));
    assert.match(await page.locator('#history-list').innerText(), /Possible east vent leak/);
    assert.match(await page.locator('#history-list').innerText(), /Keep clear of east vent/);
    assert.equal((await page.locator('#history-list').innerText()).includes('Private early message'), false);
    assert.equal(await page.locator('#history-list li').count(), 50);
    await page.click('#history-load');
    await page.waitForFunction(() => document.querySelector('#history-status')?.textContent.includes('Caught up'));
    const seqs = await page.locator('#history-list li').evaluateAll((els) => els.map((el) => Number(el.dataset.historySeq)));
    assert.ok(seqs.length > 50);
    assert.ok(seqs.every((seq, i) => i === 0 || seq > seqs[i - 1]));
    assert.equal((await page.locator('#history-list').innerText()).includes('Private early message'), false);
    await page.context().setOffline(true);
    await page.waitForSelector('[data-connection="reconnecting"]');
    assert.match(await page.locator('#incident-briefing').innerText(), /information may be old/);
  } finally { if (browser) await browser.close(); await server.close(); }
});
