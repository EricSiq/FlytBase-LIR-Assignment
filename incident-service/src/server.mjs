import { randomBytes } from 'node:crypto';
import { accessSync, constants, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertSafeDataDir, loadConfig } from './config.mjs';
import { createIncidentManager } from './incidents.mjs';
import { createIncidentStore } from './store.mjs';
import { createSyntheticDroneSource } from './drone-source.mjs';
import { createSyntheticVideoSamples } from './synthetic-video.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const STATIC_UI_FILES = new Map([
  ['/', { path: join(REPO_ROOT, 'incident-web/src/index.html'), type: 'text/html; charset=utf-8' }],
  ['/src/app.mjs', { path: join(REPO_ROOT, 'incident-web/src/app.mjs'), type: 'application/javascript; charset=utf-8' }],
  ['/src/client.mjs', { path: join(REPO_ROOT, 'incident-web/src/client.mjs'), type: 'application/javascript; charset=utf-8' }],
  ['/src/synthetic-video-player.mjs', { path: join(REPO_ROOT, 'incident-web/src/synthetic-video-player.mjs'), type: 'application/javascript; charset=utf-8' }],
  ['/src/investigator-view.mjs', { path: join(REPO_ROOT, 'incident-web/src/investigator-view.mjs'), type: 'application/javascript; charset=utf-8' }],
  ['/src/state.mjs', { path: join(REPO_ROOT, 'incident-web/src/state.mjs'), type: 'application/javascript; charset=utf-8' }],
  ['/generator/src/demo-presets.mjs', { path: join(REPO_ROOT, 'generator/src/demo-presets.mjs'), type: 'application/javascript; charset=utf-8' }],
  ['/shared-contracts/src/validate.mjs', { path: join(REPO_ROOT, 'shared-contracts/src/validate.mjs'), type: 'application/javascript; charset=utf-8' }],
]);

const MAX_BODY_BYTES = 16384;

function sendJson(res, statusCode, body) {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  });
  res.end(payload);
}

function readBearerToken(req) {
  const auth = req.headers.authorization;
  if (typeof auth !== 'string') return null;
  const match = /^Bearer\s+([A-Za-z0-9._~+/-]{16,256})$/.exec(auth.trim());
  return match ? match[1] : null;
}

async function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) return { ok: false, status: 413, error: 'payload-too-large' };
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return { ok: false, status: 400, error: 'empty-body' };
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, status: 400, error: 'invalid-json' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, status: 400, error: 'json-object-required' };
  }
  return { ok: true, value: parsed };
}

/**
 * Creates an isolated, loopback-only incident-service HTTP/SSE server.
 */
export function createIncidentServer(rawEnv = process.env, { videoFactory = createSyntheticVideoSamples, enableDemoJoinPresets = false } = {}) {
  const config = loadConfig(rawEnv);
  const targetNonce = rawEnv.INCIDENT_TARGET_NONCE || randomBytes(16).toString('hex');
  const store = createIncidentStore(config.dataDir, config.testRoot);
  let clockOffsetMs = 0;
  const nowMs = () => Date.now() + clockOffsetMs;
  let droneSource = null;
  let syntheticVideos = null;
  const manager = createIncidentManager(store, { defectMode: rawEnv.INCIDENT_TEST_DEFECT || null, nowMs, getDroneTelemetry: () => droneSource?.snapshot() ?? null });
  let demoJoinPresets = null;
  let ready = false;
  let boundPort = null;
  let startup = null;

  function cleanupOwnedDir() {
    if (config.ownedTempDir) {
      rmSync(config.dataDir, { recursive: true, force: true });
    }
  }

  const server = createServer(async (req, res) => {
    try {
    const parsedUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    const path = parsedUrl.pathname;
    if (req.method === 'GET' && STATIC_UI_FILES.has(path)) {
      const asset = STATIC_UI_FILES.get(path);
      const bytes = readFileSync(asset.path);
      res.writeHead(200, { 'content-type': asset.type, 'content-length': bytes.length, 'cache-control': 'no-store' });
      res.end(bytes);
      return;
    }
    if (req.method === 'GET' && path === '/healthz') {
      return sendJson(res, 200, { status: 'ok', mode: config.envMode, syntheticOnly: config.syntheticOnly, port: boundPort, targetNonce });
    }
    if (req.method === 'GET' && path === '/readyz') {
      return sendJson(res, ready ? 200 : 503, { status: ready ? 'ready' : 'not-ready', mode: config.envMode, syntheticOnly: config.syntheticOnly, port: boundPort });
    }
    if (req.method === 'GET' && path === '/demo/join-presets' && enableDemoJoinPresets) {
      const allowedHost = `127.0.0.1:${boundPort}`;
      if (req.headers.host !== allowedHost || req.headers['x-demo-request'] !== '1' || (req.headers.origin && req.headers.origin !== `http://${allowedHost}`)) {
        return sendJson(res, 403, { error: 'demo-request-refused' });
      }
      if (!demoJoinPresets) {
        const created = manager.createIncident({ title: 'Synthetic incident demo', ownerName: 'Demo coordinator' });
        if (created.status !== 201) return sendJson(res, 503, { error: 'demo-incident-unavailable' });
        const { incidentId, inviteToken } = created.body;
        demoJoinPresets = ['Crew A', 'Crew B', 'Drone operator'].map((name) => ({ label: name, participantName: name, incidentId, inviteToken }));
      }
      return sendJson(res, 200, { presets: demoJoinPresets });
    }
    if (req.method === 'POST' && path === '/v1/incidents') {
      const body = await readJsonBody(req);
      if (!body.ok) return sendJson(res, body.status, { error: body.error });
      const out = manager.createIncident(body.value);
      return sendJson(res, out.status, out.body);
    }

    const videoMatch = /^\/v1\/incidents\/([A-Za-z0-9._-]{1,80})\/synthetic-video\/(drone-[12])$/.exec(path);
    if (videoMatch && req.method === 'GET') {
      const auth = manager.getIncident(videoMatch[1], readBearerToken(req));
      if (auth.status !== 200) return sendJson(res, auth.status, auth.body);
      const sample = syntheticVideos?.get(videoMatch[2]);
      if (!sample) return sendJson(res, 503, { error: 'synthetic-video-unavailable' });
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': sample.length, 'cache-control': 'no-store', 'x-synthetic-drone-id': videoMatch[2], 'x-content-type-options': 'nosniff' });
      res.end(sample);
      return;
    }

    const receiptMatch = /^\/v1\/incidents\/([A-Za-z0-9._-]{1,80})\/messages\/([A-Za-z0-9._-]{1,80})\/(receipt|acknowledgement)$/.exec(path);
    if (receiptMatch && req.method === 'POST') {
      const out = manager.acknowledgeMessage(receiptMatch[1], readBearerToken(req), receiptMatch[2], receiptMatch[3]);
      return sendJson(res, out.status, out.body);
    }

    const evidenceMatch = /^\/v1\/incidents\/([A-Za-z0-9._-]{1,80})\/findings\/([A-Za-z0-9._-]{1,80})\/evidence\/([A-Za-z0-9._-]{1,80})$/.exec(path);
    if (evidenceMatch) {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'method-not-allowed' });
      const out = manager.getFindingEvidence(evidenceMatch[1], readBearerToken(req), evidenceMatch[2], evidenceMatch[3]);
      return sendJson(res, out.status, out.body);
    }

    const incMatch = /^\/v1\/incidents\/([A-Za-z0-9._-]{1,80})(?:\/(join|close|stream|markers|messages|position|history|findings))?$/.exec(path);
    if (!incMatch) return sendJson(res, 404, { error: 'not-found' });

    const [, incidentId, action] = incMatch;
    if (req.method === 'POST' && action === 'join') {
      const body = await readJsonBody(req);
      if (!body.ok) return sendJson(res, body.status, { error: body.error });
      const out = manager.joinIncident(incidentId, body.value);
      return sendJson(res, out.status, out.body);
    }

    const token = readBearerToken(req);
    const sinceSeq = parsedUrl.searchParams.get('sinceSeq') ?? req.headers['last-event-id'] ?? null;
    if (req.method === 'GET' && !action) {
      const out = manager.getIncident(incidentId, token, sinceSeq);
      return sendJson(res, out.status, out.body);
    }
    if (action === 'history') {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'read-only-history' });
      const out = manager.getHistory(incidentId, token, sinceSeq, parsedUrl.searchParams.get('limit'));
      return sendJson(res, out.status, out.body);
    }
    if (req.method === 'GET' && action === 'stream') {
      const errOut = manager.openStream(incidentId, token, sinceSeq, req, res);
      if (errOut) return sendJson(res, errOut.status, errOut.body);
      return;
    }
    if (req.method === 'POST' && action === 'position') {
      const body = await readJsonBody(req);
      if (!body.ok) return sendJson(res, body.status, { error: body.error });
      const out = manager.updatePosition(incidentId, token, body.value);
      return sendJson(res, out.status, out.body);
    }
    if (req.method === 'POST' && action === 'markers') {
      const body = await readJsonBody(req);
      if (!body.ok) return sendJson(res, body.status, { error: body.error });
      const out = manager.addMarker(incidentId, token, body.value);
      return sendJson(res, out.status, out.body);
    }
    if (req.method === 'POST' && action === 'messages') {
      const body = await readJsonBody(req);
      if (!body.ok) return sendJson(res, body.status, { error: body.error });
      const out = manager.addMessage(incidentId, token, body.value);
      return sendJson(res, out.status, out.body);
    }
    if (action === 'findings') {
      if (req.method === 'GET') {
        const out = manager.getFindings(incidentId, token);
        return sendJson(res, out.status, out.body);
      }
      if (req.method === 'POST') {
        const body = await readJsonBody(req, 131072);
        if (!body.ok) return sendJson(res, body.status, { error: body.error });
        const out = manager.addFinding(incidentId, token, body.value);
        return sendJson(res, out.status, out.body);
      }
      return sendJson(res, 405, { error: 'method-not-allowed' });
    }
    if (req.method === 'POST' && action === 'close') {
      const out = manager.closeIncident(incidentId, token);
      return sendJson(res, out.status, out.body);
    }

    return sendJson(res, 404, { error: 'not-found' });
    } catch {
      if (res.headersSent) res.destroy();
      else sendJson(res, 500, { error: 'internal-service-error' });
    }
  });

  async function startInternal() {
    try {
      assertSafeDataDir(config.dataDir, config.testRoot);
      mkdirSync(config.dataDir, { recursive: true });
      assertSafeDataDir(config.dataDir, config.testRoot);
      accessSync(config.dataDir, constants.W_OK);

      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(config.port, config.host, () => {
          server.off('error', reject);
          const addr = server.address();
          boundPort = typeof addr === 'object' && addr ? addr.port : config.port;
          resolve();
        });
      });
      if (config.syntheticVideoEnabled) syntheticVideos = await videoFactory();
      if (config.syntheticDronesEnabled) {
        droneSource = createSyntheticDroneSource({ onUpdate: (snapshot) => manager.publishDroneTelemetry(snapshot) });
        droneSource.start();
      }
      ready = true;
      return { host: config.host, port: boundPort };
    } catch (err) {
      ready = false;
      try { await droneSource?.close(); } catch { /* Preserve original startup error. */ }
      droneSource = null;
      syntheticVideos = null;
      if (server.listening) await new Promise((resolve) => server.close(() => resolve()));
      boundPort = null;
      cleanupOwnedDir();
      throw err;
    }
  }

  async function start() {
    if (startup) return startup;
    if (ready) return { host: config.host, port: boundPort };
    startup = startInternal();
    try { return await startup; } finally { startup = null; }
  }

  async function close() {
    if (startup) { try { await startup; } catch { /* Failed startup performs its own cleanup. */ } }
    ready = false;
    manager.closeAllStreams();
    try {
      await droneSource?.close();
      droneSource = null;
      syntheticVideos = null;
      if (server.listening) {
        await new Promise((resolve, reject) => {
          server.close((err) => (err ? reject(err) : resolve()));
          server.closeIdleConnections?.();
          server.closeAllConnections?.();
        });
      }
    } finally {
      boundPort = null;
      cleanupOwnedDir();
    }
  }

  return {
    config,
    targetNonce,
    start,
    close,
    isReady: () => ready,
    address: () => (boundPort === null ? null : { host: config.host, port: boundPort }),
    advanceClockMs: (ms) => { clockOffsetMs += Number(ms) || 0; },
  };
}
