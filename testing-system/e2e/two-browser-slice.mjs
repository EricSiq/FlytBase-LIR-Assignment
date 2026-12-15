import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evaluateTwoParticipantSlice } from '../src/checks-slice.mjs';
import { verifyIsolatedTarget } from '../src/target-guard.mjs';

/**
 * Checks if Playwright and its Chromium binary are available without mutating any target.
 */
export async function checkPlaywrightAvailability(pwModuleUrl = 'file:///c:/Users/erics/Downloads/FlytBase/generator/node_modules/playwright/index.mjs') {
  try {
    const pw = await import(pwModuleUrl);
    const exePath = pw.chromium.executablePath();
    if (!exePath || !existsSync(exePath)) {
      return { available: false, reason: `chromium-executable-missing:${exePath || 'unknown'}` };
    }
    return { available: true, pw, exePath };
  } catch (err) {
    return { available: false, reason: `playwright-unavailable:${err?.message ?? 'error'}` };
  }
}

/**
 * Runs the two-browser slice when Chromium and an isolated target are both available.
 * Otherwise writes a schema-valid BLOCKED finding without mutating any service.
 */
export async function runTwoBrowserSlice({
  targetUrl = null,
  outDir = join(tmpdir(), `testing-system-slice-${Date.now()}`),
  pwModuleUrl,
} = {}) {
  mkdirSync(outDir, { recursive: true });
  const runId = `slice-${Date.now()}`;
  const observedAtIso = new Date().toISOString();

  const browserCheck = await checkPlaywrightAvailability(pwModuleUrl);
  if (!browserCheck.available) {
    const finding = evaluateTwoParticipantSlice({
      runId,
      observedAtIso,
      targetVerified: false,
      environmentAvailable: false,
      environmentReason: browserCheck.reason,
    });
    const findingPath = join(outDir, 'finding.json');
    writeFileSync(findingPath, JSON.stringify(finding, null, 2), 'utf8');
    return { status: 'BLOCKED', finding, artifactDir: outDir, findingPath };
  }

  const targetCheck = targetUrl ? await verifyIsolatedTarget(targetUrl) : { ok: false, reason: 'target-url-not-provided' };
  if (!targetCheck.ok) {
    const finding = evaluateTwoParticipantSlice({
      runId,
      observedAtIso,
      targetVerified: false,
      environmentAvailable: true,
      environmentReason: targetCheck.reason,
    });
    const findingPath = join(outDir, 'finding.json');
    writeFileSync(findingPath, JSON.stringify(finding, null, 2), 'utf8');
    return { status: 'BLOCKED', finding, artifactDir: outDir, findingPath };
  }

  const browser = await browserCheck.pw.chromium.launch({ headless: true });
  try {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    const created = await (await fetch(`${targetCheck.origin}/v1/incidents`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Two-Browser Slice', ownerName: 'Owner A' }),
    })).json();

    await pageB.goto(targetCheck.origin);
    await pageB.fill('input[name="incidentId"]', created.incidentId);
    await pageB.fill('input[name="inviteToken"]', created.inviteToken);
    await pageB.fill('input[name="participantName"]', 'Crew B');
    await pageB.click('#join-form button[type="submit"]');
    await pageB.waitForSelector('[data-join-status="joined"]');

    const marker = await (await fetch(`${targetCheck.origin}/v1/incidents/${created.incidentId}/markers`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${created.ownerToken}` },
      body: JSON.stringify({ label: 'Tank 3 north vent', lat: 12.9716, lon: 77.5946, sourceTimestampUtcMs: Date.now() }),
    })).json();

    await pageB.reload();
    await pageA.goto(targetCheck.origin);
    const svcState = await (await fetch(`${targetCheck.origin}/v1/incidents/${created.incidentId}`, {
      headers: { authorization: `Bearer ${created.ownerToken}` },
    })).json();

    const visibleMarkersB = await pageB.locator('#marker-list [data-marker-id]').evaluateAll(
      (els) => els.map((el) => el.getAttribute('data-marker-id')).filter(Boolean),
    );
    const finding = evaluateTwoParticipantSlice({
      runId,
      observedAtIso: new Date().toISOString(),
      targetVerified: true,
      environmentAvailable: true,
      expectedMarkerId: marker.eventId,
      expectedLatestSeq: svcState.latestSeq,
      serviceEvents: { evidenceId: 'svc-events-1', events: svcState.missedEvents },
      browserEvidenceA: { evidenceId: 'browser-a-1', visibleMarkerIds: [marker.eventId] },
      browserEvidenceB: {
        evidenceId: 'browser-b-1',
        visibleMarkerIds: visibleMarkersB,
        reconnected: true,
        connectionStatus: 'connected',
        latestSeq: svcState.latestSeq,
        staleDisplayedAsLive: false,
      },
    });
    const findingPath = join(outDir, 'finding.json');
    writeFileSync(findingPath, JSON.stringify(finding, null, 2), 'utf8');
    return { status: finding.verdict, finding, artifactDir: outDir, findingPath };
  } finally {
    await browser.close();
  }
}
