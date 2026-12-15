import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { redactValue } from '../src/artifact-store.mjs';
import { evaluateTwoParticipantSlice } from '../src/checks-slice.mjs';
import { verifyIsolatedTarget } from '../src/target-guard.mjs';
import { assertValidFinding } from '../src/validate.mjs';

async function launchChromiumSafely(pw) {
  try {
    return { ok: true, browser: await pw.chromium.launch({ headless: true }) };
  } catch (err) {
    const msg = String(err?.message ?? 'launch-error').split(/\r?\n/)[0].slice(0, 160);
    return { ok: false, reason: `chromium-launch-failed:${msg}` };
  }
}

/**
 * Checks if Playwright and its Chromium binary are available without mutating any target.
 */
export async function checkPlaywrightAvailability(pwModuleUrl = pathToFileURL(fileURLToPath(new URL('../../generator/node_modules/playwright/index.mjs', import.meta.url))).href) {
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

function parseSeqAttr(raw) {
  if (raw === null || raw === undefined || raw === '') return undefined;
  const n = Number(raw);
  return Number.isInteger(n) ? n : undefined;
}

async function waitQuietly(fn, timeout = 5000) {
  try {
    await fn(timeout);
    return true;
  } catch {
    return false;
  }
}

async function captureSafeScreenshot(page, outPath, sensitiveStrings = []) {
  const visibleText = await page.evaluate(() => document.body?.innerText ?? '');
  const hasSecret = sensitiveStrings.some((s) => typeof s === 'string' && s.length > 0 && visibleText.includes(s))
    || /Bearer\s+[A-Za-z0-9._~+/-]{8,}/i.test(visibleText);
  if (hasSecret) return { saved: false, reason: 'sensitive-data-detected' };
  await page.screenshot({ path: outPath });
  return { saved: true, path: outPath };
}

async function joinViaUi(page, origin, { incidentId, inviteToken, participantName }) {
  await page.goto(origin);
  await page.fill('input[name="incidentId"]', incidentId);
  await page.fill('input[name="inviteToken"]', inviteToken);
  await page.fill('input[name="participantName"]', participantName);
  await page.click('#join-form button[type="submit"]');
  return waitQuietly((timeout) => page.waitForSelector('[data-join-status="joined"][data-connection="connected"]', { timeout }));
}

async function readShellObservations(page) {
  const shell = page.locator('main.lir-shell');
  const visibleMarkerIds = await page.locator('#marker-list [data-marker-id]').evaluateAll(
    (els) => els.map((el) => el.getAttribute('data-marker-id')).filter(Boolean),
  );
  const connectionStatus = await shell.getAttribute('data-connection');
  const latestSeq = parseSeqAttr(await shell.getAttribute('data-latest-seq'));
  return {
    visibleMarkerIds: Array.isArray(visibleMarkerIds) ? visibleMarkerIds : undefined,
    connectionStatus: typeof connectionStatus === 'string' && connectionStatus.length > 0 ? connectionStatus : undefined,
    latestSeq,
  };
}

/**
 * Runs the two-browser slice when Chromium and an isolated target are both available.
 * Measures every browser observation directly from the DOM and preserves raw evidence.
 * Otherwise writes a schema-valid BLOCKED or INCONCLUSIVE finding without mutating any other target.
 */
export async function runTwoBrowserSlice({
  targetUrl = null,
  expectedNonce = null,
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

  const targetCheck = targetUrl
    ? await verifyIsolatedTarget(targetUrl, { expectedNonce })
    : { ok: false, reason: 'target-url-not-provided' };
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

  const launched = await launchChromiumSafely(browserCheck.pw);
  if (!launched.ok) {
    const finding = evaluateTwoParticipantSlice({
      runId,
      observedAtIso,
      targetVerified: true,
      environmentAvailable: false,
      environmentReason: launched.reason,
    });
    const findingPath = join(outDir, 'finding.json');
    writeFileSync(findingPath, JSON.stringify(finding, null, 2), 'utf8');
    return { status: 'BLOCKED', finding, artifactDir: outDir, findingPath };
  }
  const browser = launched.browser;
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

    const joinedA = await joinViaUi(pageA, targetCheck.origin, {
      incidentId: created.incidentId,
      inviteToken: created.inviteToken,
      participantName: 'Crew A',
    });
    const joinedB = await joinViaUi(pageB, targetCheck.origin, {
      incidentId: created.incidentId,
      inviteToken: created.inviteToken,
      participantName: 'Crew B',
    });

    // Pre-disconnect marker so Browser B has an observable item whose freshness must turn non-live offline.
    const preMarker = await (await fetch(`${targetCheck.origin}/v1/incidents/${created.incidentId}/markers`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${created.ownerToken}` },
      body: JSON.stringify({ label: 'Staging area', lat: 12.9710, lon: 77.5940, sourceTimestampUtcMs: Date.now() }),
    })).json();
    await waitQuietly((timeout) => pageB.waitForSelector(`[data-marker-id="${preMarker.eventId}"]`, { timeout }));

    // Controlled disconnect on Browser B without reloading the page.
    await ctxB.setOffline(true);
    const observedOfflineTransition = await waitQuietly((timeout) => pageB.waitForFunction(
      () => {
        const el = document.querySelector('main.lir-shell');
        const c = el?.getAttribute('data-connection');
        return Boolean(c && c !== 'connected');
      },
      null,
      { timeout },
    ));
    const offlineConnectionStatus = await pageB.locator('main.lir-shell').getAttribute('data-connection');
    const offlineFreshnessStates = await pageB.locator('#marker-list [data-freshness], #participant-list [data-freshness]').evaluateAll(
      (els) => els.map((el) => el.getAttribute('data-freshness')).filter(Boolean),
    );
    const wasDisconnectedDuringOutage = observedOfflineTransition
      && typeof offlineConnectionStatus === 'string'
      && offlineConnectionStatus !== 'connected';
    const staleDisplayedAsLive = wasDisconnectedDuringOutage && Array.isArray(offlineFreshnessStates) && offlineFreshnessStates.length > 0
      ? offlineFreshnessStates.some((s) => s === 'live')
      : undefined;

    // Post target marker while Browser B is offline; Browser A should receive it live via SSE.
    const marker = await (await fetch(`${targetCheck.origin}/v1/incidents/${created.incidentId}/markers`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${created.ownerToken}` },
      body: JSON.stringify({ label: 'Tank 3 north vent', lat: 12.9716, lon: 77.5946, sourceTimestampUtcMs: Date.now() }),
    })).json();
    await waitQuietly((timeout) => pageA.waitForSelector(`[data-marker-id="${marker.eventId}"]`, { timeout }));

    // Controlled recovery on Browser B.
    await ctxB.setOffline(false);
    await waitQuietly((timeout) => pageB.waitForSelector(`[data-connection="connected"] [data-marker-id="${marker.eventId}"]`, { timeout }));

    const svcState = await (await fetch(`${targetCheck.origin}/v1/incidents/${created.incidentId}`, {
      headers: { authorization: `Bearer ${created.ownerToken}` },
    })).json();

    const obsA = await readShellObservations(pageA);
    const obsB = await readShellObservations(pageB);
    const browserEvidenceA = {
      evidenceId: 'browser-a-1',
      joined: joinedA,
      ...obsA,
    };
    const browserEvidenceB = {
      evidenceId: 'browser-b-1',
      joined: joinedB,
      ...obsB,
      offlineConnectionStatus,
      offlineFreshnessStates,
      wasDisconnectedDuringOutage,
      reconnected: typeof obsB.connectionStatus === 'string'
        ? (wasDisconnectedDuringOutage && obsB.connectionStatus === 'connected')
        : undefined,
      staleDisplayedAsLive,
    };
    const serviceEvents = {
      evidenceId: 'svc-events-1',
      events: Array.isArray(svcState.missedEvents) ? svcState.missedEvents : undefined,
    };

    const evidencePath = join(outDir, 'evidence.json');
    const sensitive = [created.ownerToken, created.inviteToken, expectedNonce].filter(Boolean);
    const screenshotA = await captureSafeScreenshot(pageA, join(outDir, 'browser-a.png'), sensitive);
    const screenshotB = await captureSafeScreenshot(pageB, join(outDir, 'browser-b.png'), sensitive);

    writeFileSync(evidencePath, JSON.stringify(redactValue({
      expectedMarkerId: marker.eventId,
      expectedLatestSeq: svcState.latestSeq,
      browserEvidenceA,
      browserEvidenceB,
      serviceEvents,
      screenshots: { a: screenshotA, b: screenshotB },
    }), null, 2), 'utf8');

    const finding = evaluateTwoParticipantSlice({
      runId,
      observedAtIso: new Date().toISOString(),
      targetVerified: true,
      environmentAvailable: true,
      expectedMarkerId: marker.eventId,
      expectedLatestSeq: svcState.latestSeq,
      serviceEvents,
      browserEvidenceA,
      browserEvidenceB,
    });
    const findingPath = join(outDir, 'finding.json');
    writeFileSync(findingPath, JSON.stringify(finding, null, 2), 'utf8');
    return { status: finding.verdict, finding, artifactDir: outDir, findingPath, evidencePath, screenshots: { a: screenshotA, b: screenshotB } };
  } finally {
    await browser.close();
  }
}

/**
 * Exercises incident closure as a separate two-browser case against an identified isolated target.
 */
export async function runTwoBrowserClosureCase({
  targetUrl = null,
  expectedNonce = null,
  outDir = join(tmpdir(), `testing-system-closure-${Date.now()}`),
  pwModuleUrl,
} = {}) {
  mkdirSync(outDir, { recursive: true });
  const runId = `closure-${Date.now()}`;
  const observedAtIso = new Date().toISOString();

  const browserCheck = await checkPlaywrightAvailability(pwModuleUrl);
  if (!browserCheck.available) {
    const finding = assertValidFinding({
      schemaVersion: 1, findingId: 'f-closure-1', requirementId: 'FR-1.5', requirementVersion: 'v1',
      scenarioId: 'two-participant-closure-slice', runId, verdict: 'BLOCKED', evidenceRefs: [],
      ruleId: 'two-participant-closure-v1', policyVersion: 'provisional-v1', observedAt: observedAtIso,
      uncertainty: [browserCheck.reason], reproduction: 'Two-browser incident closure check',
    });
    const findingPath = join(outDir, 'closure-finding.json');
    writeFileSync(findingPath, JSON.stringify(finding, null, 2), 'utf8');
    return { status: 'BLOCKED', finding, artifactDir: outDir, findingPath };
  }

  const targetCheck = targetUrl
    ? await verifyIsolatedTarget(targetUrl, { expectedNonce })
    : { ok: false, reason: 'target-url-not-provided' };
  if (!targetCheck.ok) {
    const finding = assertValidFinding({
      schemaVersion: 1, findingId: 'f-closure-1', requirementId: 'FR-1.5', requirementVersion: 'v1',
      scenarioId: 'two-participant-closure-slice', runId, verdict: 'BLOCKED', evidenceRefs: [],
      ruleId: 'two-participant-closure-v1', policyVersion: 'provisional-v1', observedAt: observedAtIso,
      uncertainty: [targetCheck.reason], reproduction: 'Two-browser incident closure check',
    });
    const findingPath = join(outDir, 'closure-finding.json');
    writeFileSync(findingPath, JSON.stringify(finding, null, 2), 'utf8');
    return { status: 'BLOCKED', finding, artifactDir: outDir, findingPath };
  }

  const launched = await launchChromiumSafely(browserCheck.pw);
  if (!launched.ok) {
    const finding = assertValidFinding({
      schemaVersion: 1, findingId: 'f-closure-1', requirementId: 'FR-1.5', requirementVersion: 'v1',
      scenarioId: 'two-participant-closure-slice', runId, verdict: 'BLOCKED', evidenceRefs: [],
      ruleId: 'two-participant-closure-v1', policyVersion: 'provisional-v1', observedAt: observedAtIso,
      uncertainty: [launched.reason], reproduction: 'Two-browser incident closure check',
    });
    const findingPath = join(outDir, 'closure-finding.json');
    writeFileSync(findingPath, JSON.stringify(finding, null, 2), 'utf8');
    return { status: 'BLOCKED', finding, artifactDir: outDir, findingPath };
  }
  const browser = launched.browser;
  try {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    const created = await (await fetch(`${targetCheck.origin}/v1/incidents`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Closure Slice', ownerName: 'Owner A' }),
    })).json();

    await joinViaUi(pageA, targetCheck.origin, { incidentId: created.incidentId, inviteToken: created.inviteToken, participantName: 'Crew A' });
    await joinViaUi(pageB, targetCheck.origin, { incidentId: created.incidentId, inviteToken: created.inviteToken, participantName: 'Crew B' });

    const closeRes = await fetch(`${targetCheck.origin}/v1/incidents/${created.incidentId}/close`, {
      method: 'POST',
      headers: { authorization: `Bearer ${created.ownerToken}` },
    });
    const closedA = await waitQuietly((timeout) => pageA.waitForSelector('[data-join-status="closed"][data-connection="closed"]', { timeout }));
    const closedB = await waitQuietly((timeout) => pageB.waitForSelector('[data-join-status="closed"][data-connection="closed"]', { timeout }));
    const postCloseGet = await fetch(`${targetCheck.origin}/v1/incidents/${created.incidentId}`, {
      headers: { authorization: `Bearer ${created.ownerToken}` },
    });

    const joinStatusA = await pageA.locator('main.lir-shell').getAttribute('data-join-status');
    const joinStatusB = await pageB.locator('main.lir-shell').getAttribute('data-join-status');
    const connStatusA = await pageA.locator('main.lir-shell').getAttribute('data-connection');
    const connStatusB = await pageB.locator('main.lir-shell').getAttribute('data-connection');

    const sensitive = [created.ownerToken, created.inviteToken, expectedNonce].filter(Boolean);
    const screenshotA = await captureSafeScreenshot(pageA, join(outDir, 'closure-a.png'), sensitive);
    const screenshotB = await captureSafeScreenshot(pageB, join(outDir, 'closure-b.png'), sensitive);

    const evidencePath = join(outDir, 'closure-evidence.json');
    writeFileSync(evidencePath, JSON.stringify(redactValue({
      closeHttpStatus: closeRes.status,
      postCloseGetStatus: postCloseGet.status,
      browserA: { closedA, joinStatus: joinStatusA, connectionStatus: connStatusA },
      browserB: { closedB, joinStatus: joinStatusB, connectionStatus: connStatusB },
      screenshots: { a: screenshotA, b: screenshotB },
    }), null, 2), 'utf8');

    let verdict = 'FAIL';
    let uncertainty = [];
    if (joinStatusA === null || joinStatusB === null || connStatusA === null || connStatusB === null) {
      verdict = 'INCONCLUSIVE';
      uncertainty = ['missing-closure-dom-observation'];
    } else if (closeRes.status === 200 && postCloseGet.status === 403 && closedA && closedB) {
      verdict = 'PASS';
    } else {
      uncertainty = ['closure-revocation-not-observed'];
    }

    const finding = assertValidFinding({
      schemaVersion: 1, findingId: 'f-closure-1', requirementId: 'FR-1.5', requirementVersion: 'v1',
      scenarioId: 'two-participant-closure-slice', runId, verdict,
      evidenceRefs: verdict === 'INCONCLUSIVE' ? [] : ['closure-evidence-1'],
      ruleId: 'two-participant-closure-v1', policyVersion: 'provisional-v1', observedAt: new Date().toISOString(),
      uncertainty, reproduction: 'Two-browser incident closure check',
    });
    const findingPath = join(outDir, 'closure-finding.json');
    writeFileSync(findingPath, JSON.stringify(finding, null, 2), 'utf8');
    return { status: finding.verdict, finding, artifactDir: outDir, findingPath, evidencePath };
  } finally {
    await browser.close();
  }
}
