import test from 'node:test';
import assert from 'node:assert/strict';
import { createIncidentServer } from '../../incident-service/src/server.mjs';
import { checkPlaywrightAvailability, chromiumLaunchOptions } from '../e2e/two-browser-slice.mjs';

test('workspace tabs support keyboard navigation and responsive layouts without exposing credentials', async (t) => {
  const check = await checkPlaywrightAvailability();
  if (!check.available) { t.skip(check.reason); return; }
  const browser = await check.pw.chromium.launch(chromiumLaunchOptions());
  const server = createIncidentServer({});
  const { host, port } = await server.start();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`http://${host}:${port}/`);
    const responder = page.getByRole('tab', { name: 'Responder' });
    const investigator = page.getByRole('tab', { name: 'Investigator & QA' });
    assert.equal(await responder.getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('#join-form').isVisible(), true);
    assert.equal(await page.locator('#investigator-view').isVisible(), false);
    if (process.env.LIR_WORKSPACE_SCREENSHOT) await page.screenshot({ path: process.env.LIR_WORKSPACE_SCREENSHOT });
    await responder.focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await investigator.getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('#investigator-view').isVisible(), true);
    await page.locator('#investigator-token').fill('synthetic-local-token');
    await page.keyboard.press('Shift+Tab');
    await investigator.focus();
    await page.keyboard.press('Home');
    await investigator.click();
    assert.equal(await page.locator('#investigator-token').inputValue(), 'synthetic-local-token');
    assert.equal(new URL(page.url()).hash, '');
    await page.setViewportSize({ width: 375, height: 800 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(errors, []);
    await page.goto(`http://${host}:${port}/#incident=inc-0123456789abcdef`);
    await page.waitForFunction(() => document.querySelector('#investigator-incident-id')?.value === 'inc-0123456789abcdef');
    assert.equal(await investigator.getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('#investigator-incident-id').inputValue(), 'inc-0123456789abcdef');
    assert.equal(await page.locator('#investigator-token').inputValue(), '');
  } finally {
    await browser.close();
    await server.close();
  }
});
