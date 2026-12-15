import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

/**
 * Part 2 Browser/E2E Test Suite (Levels 1-3):
 * Tests the running Cockpit / Live Incident Response product from the user's
 * point of view across desktop + mobile viewports, video faults, socket faults,
 * and multi-user sync.
 *
 * Usage:
 *   COCKPIT_URL=http://localhost:4010 API_URL=http://localhost:4000 node e2e/cockpit-e2e.mjs
 */

const COCKPIT_URL = process.env.COCKPIT_URL ?? 'http://localhost:4010';
const API_URL = process.env.API_URL ?? 'http://localhost:4000';
const OUT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'output', `e2e-${Date.now()}`);

async function api(path, method = 'GET', body) {
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`API ${method} ${path} -> ${res.status}`);
  return res.json();
}

async function run() {
  const { chromium } = await import('playwright');
  mkdirSync(OUT_DIR, { recursive: true });
  const results = [];
  const record = (name, status, detail = '') => {
    results.push({ name, status, detail });
    console.log(`[${status}] ${name}${detail ? `: ${detail}` : ''}`);
  };

  // Preflight: verify backend is reachable
  try {
    const h = await api('/api/health');
    record('backend-health', 'PASS', JSON.stringify(h));
  } catch (err) {
    record('backend-health', 'FAIL', `${err.message} (is docker compose / dev server running?)`);
    writeFileSync(join(OUT_DIR, 'e2e-report.json'), JSON.stringify({ results }, null, 2));
    process.exitCode = 1;
    return;
  }

  const browser = await chromium.launch({ headless: true });
  const deskCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const mobCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const desk = await deskCtx.newPage();
  const mob = await mobCtx.newPage();

  const check = async (name, fn) => {
    try {
      const detail = await fn();
      record(name, 'PASS', detail ?? '');
    } catch (err) {
      await desk.screenshot({ path: join(OUT_DIR, `${name}-desktop.png`) }).catch(() => {});
      await mob.screenshot({ path: join(OUT_DIR, `${name}-mobile.png`) }).catch(() => {});
      record(name, 'FAIL', err.message);
    }
  };

  try {
    await api('/api/control/fault', 'DELETE').catch(() => {});
    await api('/api/control/sim', 'POST', { action: 'reset' });
    await api('/api/control/sim', 'POST', { action: 'start' });

    // Level 1: Load, Socket Connection, Map & Responsive UI
    await check('L1-desktop-and-mobile-load', async () => {
      await Promise.all([desk.goto(COCKPIT_URL), mob.goto(COCKPIT_URL)]);
      await desk.waitForSelector('[data-testid="socket-status"]', { timeout: 15000 });
      await desk.waitForFunction(
        () => document.querySelector('[data-testid="socket-status"]')?.textContent?.trim().toLowerCase() === 'socket connected',
        undefined,
        { timeout: 15000 },
      );
      const mapBox = await desk.locator('[data-testid="map-canvas"]').boundingBox();
      if (!mapBox || mapBox.width < 200 || mapBox.height < 200) throw new Error('map-canvas missing or collapsed');
      const mobOverflow = await mob.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
      if (mobOverflow) throw new Error('mobile horizontal overflow detected');
      return `map=${Math.round(mapBox.width)}x${Math.round(mapBox.height)}`;
    });

    await check('L1-map-2d-3d-toggle', async () => {
      for (const mode of ['2d', '3d']) {
        const button = desk.locator(`[data-testid="map-view-${mode}"]`);
        await button.click();
        if (await button.getAttribute('aria-pressed') !== 'true') throw new Error(`${mode} view was not selected`);
      }
      return 'selected 2D and 3D';
    });

    // Level 2: Telemetry, Flight Command, Map & Video Switching
    await check('L2-takeoff-telemetry-and-multi-user-sync', async () => {
      await desk.locator('[data-testid="device-row-drone-1"]').click();
      await mob.locator('[data-testid="device-row-drone-1"]').click();
      await api('/api/control/command', 'POST', { deviceId: 'drone-1', type: 'takeoff' });
      await desk.waitForFunction(
        () => ['taking_off', 'in_flight'].includes(document.querySelector('[data-testid="status-flight"]')?.textContent?.trim().toLowerCase()),
        undefined,
        { timeout: 8000 },
      );
      await mob.waitForFunction(
        () => ['taking_off', 'in_flight'].includes(document.querySelector('[data-testid="status-flight"]')?.textContent?.trim().toLowerCase()),
        undefined,
        { timeout: 8000 },
      );
      const deskStatus = await desk.locator('[data-testid="status-flight"]').textContent();
      const mobStatus = await mob.locator('[data-testid="status-flight"]').textContent();
      return `desk=${deskStatus?.trim()} mob=${mobStatus?.trim()}`;
    });

    await check('L2-video-drone-switch-and-freeze-recovery', async () => {
      await desk.locator('[data-testid="device-row-drone-2"]').click();
      await sleep(500);
      const before = await desk.locator('[data-testid="video-state"]').textContent();
      if (before?.toLowerCase().trim() !== 'live') throw new Error('video was not live before freeze');
      await api('/api/control/fault', 'POST', { kind: 'video-freeze', deviceId: 'drone-2', seconds: 4 });
      await sleep(1500);
      const during = await desk.locator('[data-testid="video-state"]').textContent();
      if (during?.toLowerCase().trim() === 'live') throw new Error('frozen video still labeled live');
      await desk.waitForFunction(() => document.querySelector('[data-testid="video-state"]')?.textContent?.trim().toLowerCase() === 'live', undefined, { timeout: 15000 });
      return `before=${before?.trim()} during=${during?.trim()} recovered=live`;
    });

    // Level 3: Network Refuse & Auto-Recovery (Freshness Honesty)
    await check('L3-socket-refuse-never-looks-live-and-recovers', async () => {
      await api('/api/control/fault', 'POST', { kind: 'socket-refuse', seconds: 4 });
      await desk.waitForFunction(
        () => ['socket disconnected', 'socket reconnecting'].includes(document.querySelector('[data-testid="socket-status"]')?.textContent?.trim().toLowerCase()),
        undefined,
        { timeout: 5000 },
      );
      const during = await desk.locator('[data-testid="socket-status"]').textContent();
      await desk.waitForFunction(
        () => document.querySelector('[data-testid="socket-status"]')?.textContent?.trim().toLowerCase() === 'socket connected',
        undefined,
        { timeout: 12000 },
      );
      return `during=${during?.trim()} recovered=true`;
    });

    // Level 3: Slow Mobile Network Emulation (CDP)
    await check('L3-mobile-slow-network-resilience', async () => {
      const cdp = await mobCtx.newCDPSession(mob);
      await cdp.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: 600,
        downloadThroughput: 50 * 1024,
        uploadThroughput: 20 * 1024,
      });
      await sleep(2500);
      const status = await mob.locator('[data-testid="socket-status"]').textContent();
      await cdp.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: 0,
        downloadThroughput: -1,
        uploadThroughput: -1,
      });
      return `mobileStatusUnderThrottle=${status?.trim()}`;
    });
  } finally {
    await api('/api/control/fault', 'DELETE').catch(() => {});
    await browser.close();
  }

  const failed = results.filter((r) => r.status === 'FAIL').length;
  writeFileSync(join(OUT_DIR, 'e2e-report.json'), JSON.stringify({ results, failed }, null, 2));
  if (failed > 0) process.exitCode = 1;
}

await run();
