import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createIncidentServer } from '../../incident-service/src/server.mjs';
import { checkPlaywrightAvailability, chromiumLaunchOptions } from '../e2e/two-browser-slice.mjs';

test('two-browser messaging delivers incident-wide text and isolates targeted messages server-side', async (t) => {
  const browserCheck = await checkPlaywrightAvailability();
  if (!browserCheck.available) {
    t.skip(`browser-blocked:${browserCheck.reason}`);
    return;
  }

  const srv = createIncidentServer({});
  let browser;
  try {
    const { host, port } = await srv.start();
    const origin = `http://${host}:${port}`;
    const created = await (await fetch(`${origin}/v1/incidents`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Messaging Slice', ownerName: 'Owner A' }),
    })).json();

    browser = await browserCheck.pw.chromium.launch(chromiumLaunchOptions());
    const pageA = await (await browser.newContext()).newPage();
    const pageB = await (await browser.newContext()).newPage();

    const joinTokens = {};
    for (const [page, name, key] of [[pageA, 'Crew A', 'A'], [pageB, 'Crew B', 'B']]) {
      await page.goto(origin);
      await page.fill('input[name="incidentId"]', created.incidentId);
      await page.fill('input[name="inviteToken"]', created.inviteToken);
      await page.fill('input[name="participantName"]', name);
      const [joinRes] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith('/join') && r.request().method() === 'POST'),
        page.click('#join-form button[type="submit"]'),
      ]);
      const joinJson = await joinRes.json();
      joinTokens[key] = joinJson.participantToken;
      await page.waitForSelector('[data-join-status="joined"][data-connection="connected"]');
    }
    assert.ok(joinTokens.A && joinTokens.B);

    // A draft, audience, caret and focus survive periodic freshness renders and an offline failure.
    const draftInput = pageA.locator('#message-form input[name="body"]');
    await pageA.selectOption('#message-form select[name="audience"]', 'part-3');
    await pageA.selectOption('#message-form select[name="urgency"]', 'urgent');
    await draftInput.fill('Draft <hazard> update');
    await draftInput.focus();
    await draftInput.evaluate((el) => el.setSelectionRange(6, 6));
    await pageA.waitForTimeout(2200);
    assert.equal(await draftInput.inputValue(), 'Draft <hazard> update');
    assert.equal(await pageA.locator('#message-form select[name="audience"]').inputValue(), 'part-3');
    assert.equal(await pageA.locator('#message-form select[name="urgency"]').inputValue(), 'urgent');
    assert.equal(await draftInput.evaluate((el) => document.activeElement === el && el.selectionStart === 6), true);
    await pageA.context().setOffline(true);
    await pageA.waitForSelector('[data-connection="reconnecting"]');
    await pageA.click('#message-form button[type="submit"]');
    await pageA.waitForFunction(() => document.querySelector('#message-status')?.textContent.includes('Draft preserved'));
    assert.equal(await draftInput.inputValue(), 'Draft <hazard> update');
    await pageA.context().setOffline(false);
    await pageA.waitForSelector('[data-connection="connected"]');
    assert.equal(await draftInput.inputValue(), 'Draft <hazard> update');

    // Browser A (part-2) sends incident-wide urgent message via accessible UI form.
    await pageA.selectOption('#message-form select[name="audience"]', 'all');
    await pageA.selectOption('#message-form select[name="urgency"]', 'urgent');
    await pageA.fill('#message-form input[name="body"]', 'All crews hold at gate');
    await pageA.click('#message-form button[type="submit"]');
    await pageB.waitForSelector('#message-list [data-urgency="urgent"]');
    await pageA.waitForFunction(() => document.querySelector('#message-status')?.textContent.includes('Accepted by server'));
    assert.equal(await pageA.locator('#message-form input[name="body"]').inputValue(), '');
    const textB = await pageB.locator('#message-list').innerText();
    assert.match(textB, /All crews hold at gate/);
    await pageA.waitForFunction(() => [...document.querySelectorAll('#message-list li')].some((el) => el.textContent.includes('All crews hold at gate') && el.textContent.includes('Client receipt: 1/')));
    let repeatedReceipts = 0;
    pageB.on('request', (request) => { if (request.method() === 'POST' && request.url().endsWith('/receipt')) repeatedReceipts++; });
    const priorSnapshotCount = await pageB.locator('[data-snapshot-count]').getAttribute('data-snapshot-count');
    await pageB.context().setOffline(true);
    await pageB.waitForSelector('[data-connection="reconnecting"]');
    await pageB.context().setOffline(false);
    await pageB.waitForFunction((prior) => Number(document.querySelector('[data-snapshot-count]')?.dataset.snapshotCount) > Number(prior), priorSnapshotCount);
    assert.equal(repeatedReceipts, 0, 'reconnect must not post receipts already persisted');

    // Owner sends targeted message only to part-2 (Browser A); Browser B (part-3) must NOT see it.
    await fetch(`${origin}/v1/incidents/${created.incidentId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${created.ownerToken}` },
      body: JSON.stringify({ body: 'Private for Crew A only', audience: ['part-2'], urgency: 'normal' }),
    });
    await pageA.waitForFunction(() => document.querySelector('#message-list')?.innerText.includes('Private for Crew A only'));
    const displayedA = await pageA.locator('#message-list li').allTextContents();
    assert.match(displayedA[0], /Private for Crew A only/);
    assert.match(displayedA[0], /Addressed to you/);
    assert.ok(displayedA.some((text) => text.includes('All crews hold at gate') && text.includes('Urgent incident-wide')));
    const textBAfter = await pageB.locator('#message-list').innerText();
    assert.equal(textBAfter.includes('Private for Crew A only'), false);

    // Reconnect & history isolation: Browser B toggles offline->online and checks GET /history.
    await pageB.context().setOffline(true);
    await pageB.waitForSelector('[data-connection="reconnecting"]');
    await pageA.selectOption('#message-form select[name="audience"]', 'part-3');
    await pageA.fill('#message-form input[name="body"]', 'Offline recipient update');
    await pageA.click('#message-form button[type="submit"]');
    await pageA.waitForFunction(() => [...document.querySelectorAll('#message-list li')].some((el) => el.textContent.includes('Offline recipient update') && el.textContent.includes('Client receipt: 0/1')));
    await pageB.context().setOffline(false);
    await pageB.waitForSelector('[data-connection="connected"]');
    await pageA.waitForFunction(() => [...document.querySelectorAll('#message-list li')].some((el) => el.textContent.includes('Offline recipient update') && el.textContent.includes('Client receipt: 1/1')));
    const recipientMessage = pageB.locator('#message-list li').filter({ hasText: 'Offline recipient update' });
    const senderMessage = pageA.locator('#message-list li').filter({ hasText: 'Offline recipient update' });
    await senderMessage.waitFor();
    assert.match(await senderMessage.innerText(), /participant acknowledgement: 0\/1/);
    const ackButton = recipientMessage.getByRole('button', { name: 'Acknowledge message' });
    await ackButton.focus();
    await pageB.waitForTimeout(1200);
    assert.equal(await ackButton.evaluate((el) => document.activeElement === el), true);
    await ackButton.click();
    await pageA.waitForFunction(() => [...document.querySelectorAll('#message-list li')].some((el) => el.textContent.includes('Offline recipient update') && el.textContent.includes('participant acknowledgement: 1/1')));
    await pageB.waitForFunction(() => [...document.querySelectorAll('#message-list li')].some((el) => el.textContent.includes('Offline recipient update') && el.textContent.includes('Acknowledged by you')));
    const textBReconnected = await pageB.locator('#message-list').innerText();
    assert.match(textBReconnected, /Offline recipient update/);
    assert.equal(textBReconnected.includes('Private for Crew A only'), false);
    assert.match(textBReconnected, /All crews hold at gate/);

    const histB = await (await fetch(`${origin}/v1/incidents/${created.incidentId}/history`, {
      headers: { authorization: `Bearer ${joinTokens.B}` },
    })).json();
    assert.equal(histB.messages.some((m) => m.body === 'Private for Crew A only'), false);

    // Different senders reusing the same clientEventId must not collapse distinct messages.
    const reuseA = await (await fetch(`${origin}/v1/incidents/${created.incidentId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${joinTokens.A}` },
      body: JSON.stringify({ body: 'Sender A reused id', audience: 'all', clientEventId: 'shared-cid-1' }),
    })).json();
    const reuseB = await (await fetch(`${origin}/v1/incidents/${created.incidentId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${joinTokens.B}` },
      body: JSON.stringify({ body: 'Sender B reused id', audience: 'all', clientEventId: 'shared-cid-1' }),
    })).json();
    assert.notEqual(reuseA.eventId, reuseB.eventId);
    await pageA.waitForFunction(() => {
      const t = document.querySelector('#message-list')?.innerText || '';
      return t.includes('Sender A reused id') && t.includes('Sender B reused id');
    });
    await pageB.waitForFunction(() => {
      const t = document.querySelector('#message-list')?.innerText || '';
      return t.includes('Sender A reused id') && t.includes('Sender B reused id');
    });
  } finally {
    if (browser) await browser.close();
    await srv.close();
  }
});
