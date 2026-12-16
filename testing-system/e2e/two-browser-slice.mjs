import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { redactValue } from '../src/artifact-store.mjs';
import { evaluateTwoParticipantSlice } from '../src/checks-slice.mjs';
import { evaluateMapPlacementCase, evaluateOlderPositionCase, evaluateSliceOracleCase } from '../src/oracle-slice.mjs';
import { verifyIsolatedTarget } from '../src/target-guard.mjs';
import { assertValidFinding } from '../src/validate.mjs';

function writeBlockedFinding({
  outDir,
  fileName,
  findingId,
  requirementId,
  scenarioId,
  runId,
  ruleId,
  observedAtIso = new Date().toISOString(),
  reason,
  reproduction,
  verdict = 'BLOCKED',
}) {
  const finding = assertValidFinding({
    schemaVersion: 1,
    findingId,
    requirementId,
    requirementVersion: 'v1',
    scenarioId,
    runId,
    verdict,
    evidenceRefs: [],
    ruleId,
    policyVersion: 'provisional-v1',
    observedAt: observedAtIso,
    uncertainty: [reason],
    reproduction,
  });
  const findingPath = join(outDir, fileName);
  writeFileSync(findingPath, JSON.stringify(finding, null, 2), 'utf8');
  return { status: verdict, finding, artifactDir: outDir, findingPath, evidencePath: null };
}

async function launchChromiumSafely(pw) {
  try {
    return { ok: true, browser: await pw.chromium.launch(chromiumLaunchOptions()) };
  } catch (err) {
    const msg = String(err?.message ?? 'launch-error').split(/\r?\n/)[0].slice(0, 160);
    return { ok: false, reason: `chromium-launch-failed:${msg}` };
  }
}

// Optional local Chrome override for offline demo rehearsals. CI uses the
// Playwright-pinned browser unless explicitly configured.
export function chromiumLaunchOptions() {
  const executablePath = process.env.LIR_CHROMIUM_EXECUTABLE;
  return executablePath ? { headless: true, executablePath } : { headless: true };
}

/**
 * Checks if Playwright and its Chromium binary are available without mutating any target.
 */
export async function checkPlaywrightAvailability(pwModuleUrl = pathToFileURL(fileURLToPath(new URL('../../generator/node_modules/playwright/index.mjs', import.meta.url))).href) {
  try {
    const pw = await import(pwModuleUrl);
    const exePath = process.env.LIR_CHROMIUM_EXECUTABLE || pw.chromium.executablePath();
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
  const markerRows = await page.locator('#marker-list [data-marker-id]').evaluateAll(
    (els) => els.map((el) => ({ id: el.getAttribute('data-marker-id'), freshness: el.getAttribute('data-freshness') })).filter((r) => r.id),
  );
  const visibleMarkerIds = markerRows.map((r) => r.id);
  const markerFreshnessById = Object.fromEntries(markerRows.map((r) => [r.id, r.freshness]));
  const participantRows = await page.locator('[data-participant-id]').evaluateAll(
    (els) => els.map((el) => {
      const id = el.getAttribute('data-participant-id');
      const latRaw = el.getAttribute('data-position-lat');
      const lonRaw = el.getAttribute('data-position-lon');
      const seqRaw = el.getAttribute('data-position-seq');
      const tsRaw = el.getAttribute('data-position-ts');
      const lat = latRaw !== null && latRaw !== '' ? Number(latRaw) : null;
      const lon = lonRaw !== null && lonRaw !== '' ? Number(lonRaw) : null;
      const seq = seqRaw !== null && seqRaw !== '' ? Number(seqRaw) : null;
      const ts = tsRaw !== null && tsRaw !== '' ? Number(tsRaw) : null;
      return {
        id,
        position: Number.isFinite(lat) && Number.isFinite(lon) && Number.isInteger(seq)
          ? { lat, lon, seq, ts: Number.isFinite(ts) ? ts : null }
          : null,
      };
    }).filter((r) => r.id),
  );
  const participantPositionsById = Object.fromEntries(participantRows.map((r) => [r.id, r.position]));
  const connectionStatus = await shell.getAttribute('data-connection');
  const latestSeq = parseSeqAttr(await shell.getAttribute('data-latest-seq'));
  return {
    visibleMarkerIds: Array.isArray(visibleMarkerIds) ? visibleMarkerIds : undefined,
    markerFreshnessById,
    participantPositionsById,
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
    return writeBlockedFinding({
      outDir, fileName: 'closure-finding.json', findingId: 'f-closure-1', requirementId: 'FR-1.5',
      scenarioId: 'two-participant-closure-slice', runId, ruleId: 'two-participant-closure-v1',
      observedAtIso, reason: browserCheck.reason, reproduction: 'Two-browser incident closure check',
    });
  }

  const targetCheck = targetUrl
    ? await verifyIsolatedTarget(targetUrl, { expectedNonce })
    : { ok: false, reason: 'target-url-not-provided' };
  if (!targetCheck.ok) {
    return writeBlockedFinding({
      outDir, fileName: 'closure-finding.json', findingId: 'f-closure-1', requirementId: 'FR-1.5',
      scenarioId: 'two-participant-closure-slice', runId, ruleId: 'two-participant-closure-v1',
      observedAtIso, reason: targetCheck.reason, reproduction: 'Two-browser incident closure check',
    });
  }

  const launched = await launchChromiumSafely(browserCheck.pw);
  if (!launched.ok) {
    return writeBlockedFinding({
      outDir, fileName: 'closure-finding.json', findingId: 'f-closure-1', requirementId: 'FR-1.5',
      scenarioId: 'two-participant-closure-slice', runId, ruleId: 'two-participant-closure-v1',
      observedAtIso, reason: launched.reason, reproduction: 'Two-browser incident closure check',
    });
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

/**
 * Runs the two-browser stale-as-live-after-reconnect check against an isolated synthetic target.
 * Missing observations or missing clock-advance hook produce INCONCLUSIVE/BLOCKED, never PASS.
 */
export async function runTwoBrowserStaleReconnectCase({
  targetUrl = null,
  expectedNonce = null,
  advanceServerClockMs = null,
  clockAdvanceMs = 20000,
  outDir = join(tmpdir(), `testing-system-stale-${Date.now()}`),
  pwModuleUrl,
} = {}) {
  mkdirSync(outDir, { recursive: true });
  const runId = `stale-${Date.now()}`;
  const observedAtIso = new Date().toISOString();

  const browserCheck = await checkPlaywrightAvailability(pwModuleUrl);
  if (!browserCheck.available) {
    return writeBlockedFinding({
      outDir, fileName: 'stale-finding.json', findingId: 'f-stale-1', requirementId: 'FR-4.3',
      scenarioId: 'stale-as-live-after-reconnect', runId, ruleId: 'slice-oracle-v1',
      observedAtIso, reason: browserCheck.reason, reproduction: 'Browser unavailable',
    });
  }

  const targetCheck = await verifyIsolatedTarget(targetUrl, { expectedNonce });
  if (!targetCheck.ok) {
    return writeBlockedFinding({
      outDir, fileName: 'stale-finding.json', findingId: 'f-stale-1', requirementId: 'FR-4.3',
      scenarioId: 'stale-as-live-after-reconnect', runId, ruleId: 'slice-oracle-v1',
      observedAtIso, reason: targetCheck.reason, reproduction: 'Isolated target guard blocked',
    });
  }

  if (typeof advanceServerClockMs !== 'function') {
    return writeBlockedFinding({
      outDir, fileName: 'stale-finding.json', findingId: 'f-stale-1', requirementId: 'FR-4.3',
      scenarioId: 'stale-as-live-after-reconnect', runId, ruleId: 'slice-oracle-v1',
      observedAtIso, reason: 'missing-clock-advance-hook', verdict: 'INCONCLUSIVE',
      reproduction: 'Cannot establish stale age without synthetic clock hook',
    });
  }

  const launched = await launchChromiumSafely(browserCheck.pw);
  if (!launched.ok) {
    return writeBlockedFinding({
      outDir, fileName: 'stale-finding.json', findingId: 'f-stale-1', requirementId: 'FR-4.3',
      scenarioId: 'stale-as-live-after-reconnect', runId, ruleId: 'slice-oracle-v1',
      observedAtIso, reason: launched.reason, reproduction: 'Chromium launch blocked',
    });
  }

  const browser = launched.browser;
  try {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();
    await pageB.addInitScript(() => {
      const origNow = Date.now.bind(Date);
      window.__clockShiftMs = 0;
      Date.now = () => origNow() + window.__clockShiftMs;
    });

    const created = await (await fetch(`${targetCheck.origin}/v1/incidents`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Stale Reconnect Slice', ownerName: 'Owner A' }),
    })).json();

    await joinViaUi(pageA, targetCheck.origin, { incidentId: created.incidentId, inviteToken: created.inviteToken, participantName: 'Crew A' });
    await joinViaUi(pageB, targetCheck.origin, { incidentId: created.incidentId, inviteToken: created.inviteToken, participantName: 'Crew B' });

    const markerId = 'marker-stale-1';
    await fetch(`${targetCheck.origin}/v1/incidents/${created.incidentId}/markers`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${created.ownerToken}` },
      body: JSON.stringify({ clientEventId: markerId, label: 'Initial Hazard', lat: 12.9716, lon: 77.5946, sourceTimestampUtcMs: Date.now() }),
    });
    await waitQuietly((timeout) => pageB.waitForSelector(`[data-marker-id="${markerId}"]`, { timeout }));
    const preReconnectSnapshots = Number(await pageB.locator('main.lir-shell').getAttribute('data-snapshot-count') ?? 0);

    await ctxB.setOffline(true);
    await pageB.evaluate(() => window.dispatchEvent(new Event('offline')));
    await waitQuietly((timeout) => pageB.waitForSelector('[data-connection="reconnecting"]', { timeout }), 3000);

    advanceServerClockMs(clockAdvanceMs);
    await pageB.evaluate((ms) => { window.__clockShiftMs += ms; }, clockAdvanceMs);

    await ctxB.setOffline(false);
    await pageB.evaluate(() => window.dispatchEvent(new Event('online')));
    const reconnectedB = await waitQuietly((timeout) => pageB.waitForFunction(
      (prev) => {
        const el = document.querySelector('main.lir-shell');
        return el?.getAttribute('data-connection') === 'connected'
          && Number(el?.getAttribute('data-snapshot-count') ?? 0) > prev;
      },
      preReconnectSnapshots,
      { timeout },
    ));

    const browserEvidenceB = await readShellObservations(pageB);
    const observedAtUtcMs = await pageB.evaluate(() => Date.now());
    const serviceEvents = await (await fetch(`${targetCheck.origin}/v1/incidents/${created.incidentId}/history?sinceSeq=0`, {
      headers: { authorization: `Bearer ${created.ownerToken}` },
    })).json();
    const markerEv = (serviceEvents.events ?? []).find((e) => e.kind === 'marker_added' && e.payload?.eventId === markerId);
    const markerReceivedAtUtcMs = markerEv?.receivedAtUtcMs ?? null;
    const markerFreshness = browserEvidenceB.markerFreshnessById?.[markerId] ?? null;

    const evidencePath = join(outDir, 'stale-evidence.json');
    writeFileSync(evidencePath, JSON.stringify(redactValue({
      expectedMarkerId: markerId,
      expectedLatestSeq: serviceEvents.latestSeq,
      reconnectedB,
      markerReceivedAtUtcMs,
      observedAtUtcMs,
      browserEvidenceB,
      serviceEvents,
    }), null, 2), 'utf8');

    const finding = evaluateSliceOracleCase({
      findingId: 'f-stale-1',
      requirementId: 'FR-4.3',
      scenarioId: 'stale-as-live-after-reconnect',
      runId,
      observedAtIso: new Date().toISOString(),
      evidenceRef: 'stale-evidence-1',
      events: serviceEvents.events,
      targetSeq: serviceEvents.latestSeq,
      displayedState: markerFreshness,
      displayedSeq: browserEvidenceB.latestSeq,
      lastUpdateUtcMs: markerReceivedAtUtcMs,
      observedAtUtcMs,
      connectionStatus: browserEvidenceB.connectionStatus,
    });

    const findingPath = join(outDir, 'stale-finding.json');
    writeFileSync(findingPath, JSON.stringify(finding, null, 2), 'utf8');
    return { status: finding.verdict, finding, artifactDir: outDir, findingPath, evidencePath };
  } finally {
    await browser.close();
  }
}

/**
 * Runs a two-browser older-position-overwrites-newer-after-reconnect check against an isolated stack.
 */
export async function runTwoBrowserOlderPositionReconnectCase({
  targetUrl,
  expectedNonce,
  outDir = mkdtempSync(join(tmpdir(), 'testing-system-position-')),
  _deps = {},
} = {}) {
  mkdirSync(outDir, { recursive: true });
  const runId = `position-${randomBytes(8).toString('hex')}`;
  const checkDeps = _deps.checkPlaywrightAvailability ?? checkPlaywrightAvailability;
  const verifyTarget = _deps.verifyIsolatedTarget ?? verifyIsolatedTarget;
  const launchBrowser = _deps.launchChromiumSafely ?? launchChromiumSafely;

  const pwCheck = await checkDeps();
  if (!pwCheck.available) {
    return writeBlockedFinding({
      outDir,
      fileName: 'position-finding.json',
      findingId: 'f-position-blocked-1',
      requirementId: 'FR-2.2',
      scenarioId: 'two-participant-position-reconnect',
      runId,
      ruleId: 'slice-position-monotonic-v1',
      reason: pwCheck.reason,
      reproduction: 'two-browser older position reconnect requires Playwright Chromium',
    });
  }

  const targetCheck = await verifyTarget(targetUrl, { expectedNonce });
  if (!targetCheck.ok) {
    return writeBlockedFinding({
      outDir,
      fileName: 'position-finding.json',
      findingId: 'f-position-blocked-2',
      requirementId: 'FR-2.2',
      scenarioId: 'two-participant-position-reconnect',
      runId,
      ruleId: 'slice-position-monotonic-v1',
      reason: targetCheck.reason,
      reproduction: 'isolated target identity verification failed before position test',
    });
  }

  const launched = await launchBrowser(pwCheck.pw);
  if (!launched.ok) {
    return writeBlockedFinding({
      outDir,
      fileName: 'position-finding.json',
      findingId: 'f-position-blocked-3',
      requirementId: 'FR-2.2',
      scenarioId: 'two-participant-position-reconnect',
      runId,
      ruleId: 'slice-position-monotonic-v1',
      reason: launched.reason,
      reproduction: 'Playwright Chromium failed to launch in current environment',
    });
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
      body: JSON.stringify({ title: 'Position Monotonic Slice', ownerName: 'Owner A' }),
    })).json();

    const [joinResA] = await Promise.all([
      pageA.waitForResponse((r) => r.url().endsWith('/join') && r.request().method() === 'POST'),
      (async () => {
        await joinViaUi(pageA, targetCheck.origin, { incidentId: created.incidentId, inviteToken: created.inviteToken, participantName: 'Crew A' });
      })(),
    ]);
    const joinA = await joinResA.json();
    await joinViaUi(pageB, targetCheck.origin, { incidentId: created.incidentId, inviteToken: created.inviteToken, participantName: 'Crew B' });

    const baseTs = Date.now() - 2000;
    const posOldRes = await (await fetch(`${targetCheck.origin}/v1/incidents/${created.incidentId}/position`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${joinA.participantToken}` },
      body: JSON.stringify({ lat: 12.9710, lon: 77.5940, sourceTimestampUtcMs: baseTs, clientEventId: 'pos-old-1' }),
    })).json();
    const posNewRes = await (await fetch(`${targetCheck.origin}/v1/incidents/${created.incidentId}/position`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${joinA.participantToken}` },
      body: JSON.stringify({ lat: 12.9800, lon: 77.6100, sourceTimestampUtcMs: baseTs + 1000, clientEventId: 'pos-new-1' }),
    })).json();

    await waitQuietly((timeout) => pageB.waitForSelector(
      `[data-participant-id="${joinA.participantId}"][data-position-seq="${posNewRes.seq}"]`,
      { timeout },
    ));
    const preReconnectSnapshots = Number(await pageB.locator('main.lir-shell').getAttribute('data-snapshot-count') ?? 0);

    await ctxB.setOffline(true);
    await pageB.evaluate(() => window.dispatchEvent(new Event('offline')));
    await waitQuietly((timeout) => pageB.waitForSelector('[data-connection="reconnecting"]', { timeout }), 3000);

    await ctxB.setOffline(false);
    await pageB.evaluate(() => window.dispatchEvent(new Event('online')));
    const reconnectedB = await waitQuietly((timeout) => pageB.waitForFunction(
      (prev) => {
        const el = document.querySelector('main.lir-shell');
        return el?.getAttribute('data-connection') === 'connected'
          && Number(el?.getAttribute('data-snapshot-count') ?? 0) > prev;
      },
      preReconnectSnapshots,
      { timeout },
    ));

    const browserEvidenceB = await readShellObservations(pageB);
    const displayedPosition = browserEvidenceB.participantPositionsById?.[joinA.participantId] ?? null;
    const expectedLatestPosition = {
      lat: posNewRes.payload.lat,
      lon: posNewRes.payload.lon,
      seq: posNewRes.seq,
    };

    const serviceHistory = await (await fetch(`${targetCheck.origin}/v1/incidents/${created.incidentId}/history?sinceSeq=0`, {
      headers: { authorization: `Bearer ${created.ownerToken}` },
    })).json();

    const evidencePath = join(outDir, 'position-evidence.json');
    writeFileSync(evidencePath, JSON.stringify(redactValue({
      participantId: joinA.participantId,
      posOld: { seq: posOldRes.seq, lat: posOldRes.payload.lat, lon: posOldRes.payload.lon },
      expectedLatestPosition,
      reconnectedB,
      displayedPosition,
      browserEvidenceB,
      serviceHistory,
    }), null, 2), 'utf8');

    const finding = evaluateOlderPositionCase({
      findingId: 'f-position-1',
      requirementId: 'FR-2.2',
      scenarioId: 'two-participant-position-reconnect',
      runId,
      observedAtIso: new Date().toISOString(),
      evidenceRef: 'position-evidence-1',
      expectedLatestPosition,
      displayedPosition,
      reconnected: reconnectedB,
    });

    const findingPath = join(outDir, 'position-finding.json');
    writeFileSync(findingPath, JSON.stringify(finding, null, 2), 'utf8');
    return { status: finding.verdict, finding, artifactDir: outDir, findingPath, evidencePath };
  } finally {
    await browser.close();
  }
}

/**
 * Runs a two-browser T4.3 map coordinate & selected-entity check against an isolated stack.
 */
export async function runTwoBrowserMapSliceCase({
  targetUrl,
  expectedNonce,
  outDir = mkdtempSync(join(tmpdir(), 'testing-system-map-')),
  _deps = {},
} = {}) {
  mkdirSync(outDir, { recursive: true });
  const runId = 'run-two-browser-map-1';
  const checkDeps = _deps.checkPlaywrightAvailability ?? checkPlaywrightAvailability;
  const verifyTarget = _deps.verifyIsolatedTarget ?? verifyIsolatedTarget;
  const launchBrowser = _deps.launchChromiumSafely ?? launchChromiumSafely;

  const pwCheck = await checkDeps();
  if (!pwCheck.available) {
    return writeBlockedFinding({
      outDir,
      fileName: 'map-finding.json',
      findingId: 'f-map-blocked-1',
      requirementId: 'FR-2.3',
      scenarioId: 'map-coordinate-attribution',
      runId,
      ruleId: 'slice-map-crs-v1',
      reason: pwCheck.reason,
      reproduction: 'two-browser map check requires Playwright Chromium',
    });
  }

  const targetCheck = await verifyTarget(targetUrl, { expectedNonce });
  if (!targetCheck.ok) {
    return writeBlockedFinding({
      outDir,
      fileName: 'map-finding.json',
      findingId: 'f-map-blocked-2',
      requirementId: 'FR-2.3',
      scenarioId: 'map-coordinate-attribution',
      runId,
      ruleId: 'slice-map-crs-v1',
      reason: targetCheck.reason,
      reproduction: 'isolated target identity verification failed before map test',
    });
  }

  const launched = await launchBrowser(pwCheck.pw);
  if (!launched.ok) {
    return writeBlockedFinding({
      outDir,
      fileName: 'map-finding.json',
      findingId: 'f-map-blocked-3',
      requirementId: 'FR-2.3',
      scenarioId: 'map-coordinate-attribution',
      runId,
      ruleId: 'slice-map-crs-v1',
      reason: launched.reason,
      reproduction: 'Playwright Chromium failed to launch in current environment',
    });
  }

  const browser = launched.browser;
  try {
    const pageA = await (await browser.newContext()).newPage();
    const pageB = await (await browser.newContext()).newPage();

    const created = await (await fetch(`${targetCheck.origin}/v1/incidents`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Map Slice', ownerName: 'Owner A' }),
    })).json();

    const [joinResA] = await Promise.all([
      pageA.waitForResponse((r) => r.url().endsWith('/join') && r.request().method() === 'POST'),
      (async () => {
        await joinViaUi(pageA, targetCheck.origin, { incidentId: created.incidentId, inviteToken: created.inviteToken, participantName: 'Crew A' });
      })(),
    ]);
    const joinA = await joinResA.json();
    await joinViaUi(pageB, targetCheck.origin, { incidentId: created.incidentId, inviteToken: created.inviteToken, participantName: 'Crew B' });

    const ts = Date.now() - 1000;
    const expected = { entityId: joinA.participantId, lat: 12.9756, lon: 77.6012, timestampUtcMs: ts };
    await fetch(`${targetCheck.origin}/v1/incidents/${created.incidentId}/position`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${joinA.participantToken}` },
      body: JSON.stringify({ lat: expected.lat, lon: expected.lon, sourceTimestampUtcMs: expected.timestampUtcMs, clientEventId: 'map-pos-1' }),
    });

    await waitQuietly((timeout) => pageB.waitForSelector(
      `#map-panel[data-selected-entity-id="${joinA.participantId}"]`,
      { timeout },
    ));

    const observed = await pageB.locator('#map-panel').evaluate((el) => ({
      coordinateSystem: el.getAttribute('data-crs'),
      entityId: el.getAttribute('data-selected-entity-id'),
      lat: Number(el.getAttribute('data-selected-lat')),
      lon: Number(el.getAttribute('data-selected-lon')),
      timestampUtcMs: Number(el.getAttribute('data-selected-ts')),
      sourcePrecision: Number(el.getAttribute('data-source-precision')),
      toleranceApproved: el.getAttribute('data-tolerance-approved') === 'true',
    }));

    const evidencePath = join(outDir, 'map-evidence.json');
    writeFileSync(evidencePath, JSON.stringify(redactValue({
      expected,
      observed,
      videoStatus: 'INCOMPLETE-media-service-unavailable',
    }), null, 2), 'utf8');

    const finding = evaluateMapPlacementCase({
      findingId: 'f-map-1',
      requirementId: 'FR-2.3',
      scenarioId: 'map-coordinate-attribution',
      runId,
      observedAtIso: new Date().toISOString(),
      evidenceRef: 'map-evidence-1',
      expected,
      observed,
    });

    const findingPath = join(outDir, 'map-finding.json');
    writeFileSync(findingPath, JSON.stringify(finding, null, 2), 'utf8');
    return { status: finding.verdict, finding, artifactDir: outDir, findingPath, evidencePath };
  } finally {
    await browser.close();
  }
}
