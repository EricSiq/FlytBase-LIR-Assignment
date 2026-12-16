import { randomBytes, timingSafeEqual } from 'node:crypto';
import { accessSync, constants, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertSafeDataDir, loadConfig } from './config.mjs';
import { createIncidentManager } from './incidents.mjs';
import { createIncidentStore } from './store.mjs';
import { createPostgresIncidentStore } from './postgres-store.mjs';
import { createPostgresManagerStore } from './postgres-manager-store.mjs';
import { createSyntheticDroneSource } from './drone-source.mjs';
import { createSyntheticVideoSamples } from './synthetic-video.mjs';
import { createScopedController } from '../../testing-system/src/controller.mjs';
import { createEvidenceAdvisoryHandler, validToyInferenceResult } from '../../testing-system/src/ml-evidence-broker.mjs';
import { startToyMlService } from '../../testing-system/src/ml-service.mjs';
import { createWorkerBackedReplay } from './synthetic-replay.mjs';
import { createDemoStreaming } from './outbox-stream.mjs';
import { withRequestTrace } from './request-trace.mjs';
import { createObservationRegistry } from './observation-registry.mjs';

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
export function createIncidentServer(rawEnv = process.env, { videoFactory = createSyntheticVideoSamples, enableDemoJoinPresets = false, demoJoinIncident = null, demoOwnerPreset = null, mlServiceFactory = startToyMlService, streamingFactory = createDemoStreaming, replayWorkerLauncher } = {}) {
  const config = loadConfig(rawEnv);
  const targetNonce = rawEnv.INCIDENT_TARGET_NONCE || randomBytes(16).toString('hex');
  const store = rawEnv.INCIDENT_STORE_MODE === 'postgres-async' && rawEnv.INCIDENT_PG_ALLOW_ISOLATED === '1'
    ? createPostgresManagerStore(rawEnv.INCIDENT_PG_URL)
    : rawEnv.INCIDENT_STORE_MODE === 'postgres' && rawEnv.INCIDENT_PG_ALLOW_ISOLATED === '1'
    ? createPostgresIncidentStore(rawEnv.INCIDENT_PG_URL)
    : rawEnv.INCIDENT_STORE_MODE === undefined || rawEnv.INCIDENT_STORE_MODE === 'json'
      ? createIncidentStore(config.dataDir, config.testRoot)
      : (() => { throw new Error('invalid-incident-store-mode'); })();
  let clockOffsetMs = 0;
  const nowMs = () => Date.now() + clockOffsetMs;
  let droneSource = null;
  let syntheticVideos = null;
  const observationRegistry = createObservationRegistry();
  const manager = createIncidentManager(store, { defectMode: rawEnv.INCIDENT_TEST_DEFECT || null, nowMs, getDroneTelemetry: () => droneSource?.snapshot() ?? null, observePosition: (incidentId, participantId) => observationRegistry.record(incidentId, participantId) });
  let demoJoinPresets = null;
  let demoJoinPresetsTask = null;
  let ready = false;
  let boundPort = null;
  let startup = null;
  let closing = false;
  let evidenceAdvisoryRunning = false;
  let toyExampleRunning = false;
  let toyMlService = null;
  const syntheticReplays = new Map();
  let stream = null, streamTimer = null, streamTask = null, streamState = 'disabled';
  const streamingEnabled = ['postgres', 'postgres-async'].includes(rawEnv.INCIDENT_STORE_MODE) && typeof rawEnv.INCIDENT_KAFKA_BROKER === 'string' && rawEnv.INCIDENT_KAFKA_BROKER.length > 0;
  function componentStatus() {
    return {
      toyMl: rawEnv.INCIDENT_TOY_ML_ENABLED !== '1' ? 'disabled' : !ready ? 'starting' : toyMlService?.isRunning() ? 'process-running-unverified' : 'unavailable',
      auditRelay: streamingEnabled && streamState === 'disabled' ? 'starting' : streamState,
      auditConsumer: stream?.consumerLifecycle() ?? 'unknown',
    };
  }

  async function tickStreaming() {
    if (streamTask) return;
    streamTask = (async () => {
      try {
        if (stream?.quarantineFull() && !(await stream.hasQuarantineCapacity())) {
          streamState = 'quarantine-full';
          return;
        }
        if (stream && !stream.consumerHealthy()) {
          const failed = stream;
          stream = null;
          await failed.close().catch(() => {});
        }
        if (!stream) {
          const candidate = streamingFactory({ postgresUrl: rawEnv.INCIDENT_PG_URL, broker: rawEnv.INCIDENT_KAFKA_BROKER });
          try { await candidate.connect(); await candidate.startConsumer(); stream = candidate; }
          catch (error) { await candidate.close().catch(() => {}); throw error; }
        }
        await stream.relayOnce();
        streamState = 'relay-operational';
      } catch {
        streamState = 'unavailable';
        if (stream) { const failed = stream; stream = null; await failed.close().catch(() => {}); }
      }
    })();
    try { await streamTask; } finally { streamTask = null; }
  }

  function cleanupOwnedDir() {
    if (config.ownedTempDir) {
      rmSync(config.dataDir, { recursive: true, force: true });
    }
  }

  const server = createServer((req, res) => withRequestTrace(res, async () => {
    try {
    if (closing) return sendJson(res, 503, { error: 'service-stopping' });
    const parsedUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    const path = parsedUrl.pathname;
    if (store.asyncTransactions && ready && !store.isLeaseValid() && path !== '/healthz' && path !== '/readyz') return sendJson(res, 503, { error: 'incident-persistence-unavailable' });
    const observationMatch = /^\/v1\/incidents\/([A-Za-z0-9._-]{1,80})\/observation-windows(?:\/([A-Za-z0-9._-]{1,80})\/advisory)?$/.exec(path);
    if (observationMatch) {
      if (rawEnv.INCIDENT_TOY_ML_ENABLED !== '1') return sendJson(res, 404, { error: 'not-found' });
      const incidentId = observationMatch[1], evidenceId = observationMatch[2];
      if ((!evidenceId && req.method !== 'POST') || (evidenceId && req.method !== 'GET')) return sendJson(res, 405, { error: 'method-not-allowed' });
      const token = readBearerToken(req);
      const auth = manager.getFindings(incidentId, token);
      if (auth.status !== 200) return sendJson(res, auth.status, auth.body);
      if (!evidenceId) {
        const body = await readJsonBody(req);
        if (!body.ok) return sendJson(res, body.status, { error: body.error });
        const recheck = manager.getFindings(incidentId, token);
        if (recheck.status !== 200) return sendJson(res, recheck.status, recheck.body);
        if (Object.keys(body.value).length !== 2 || typeof body.value.participantId !== 'string' || body.value.topic !== 'position') return sendJson(res, 400, { error: 'invalid-observation-request' });
        const record = observationRegistry.issue(incidentId, body.value.participantId);
        if (!record) return sendJson(res, 409, { error: 'insufficient-server-observations' });
        return sendJson(res, 201, { schemaVersion: 1, incidentId, evidenceId: record.evidenceId, window: record.window,
          source: 'server-recorded-position-receipts', observationTiming: 'after-position-commit', deviceIdentity: 'authenticated-session-alias-not-hardware',
          sequenceMeaning: 'server-receipt-order-not-source-continuity', researchOnly: true, durable: false });
      }
      const record = observationRegistry.get(incidentId, evidenceId);
      if (!record) return sendJson(res, 404, { error: 'observation-window-not-found' });
      if (evidenceAdvisoryRunning) return sendJson(res, 429, { error: 'toy-advisory-busy' });
      evidenceAdvisoryRunning = true;
      try {
        const { window } = record;
        const controller = createScopedController({ budget: { maxToolCalls: 1, maxModelCalls: 0, maxWallClockMs: 5000, maxArtifactBytes: 16384 }, scope: { runIds: [window.runId], evidenceIds: [evidenceId] }, handlers: { rank_observation_windows: createEvidenceAdvisoryHandler({ runId: window.runId, evidenceId, artifact: window, infer: toyMlService?.infer, authorizedObservationScope: { participantId: window.participantId, deviceId: window.deviceId, topic: window.topic } }) } });
        const outcome = await controller.invoke('rank_observation_windows', { runId: window.runId, evidenceId }, { callTimeoutMs: 4000 });
        const recheck = manager.getFindings(incidentId, token);
        if (recheck.status !== 200) return sendJson(res, recheck.status, recheck.body);
        if (!observationRegistry.get(incidentId, evidenceId)) return sendJson(res, 404, { error: 'observation-window-not-found' });
        if (!outcome.ok) return sendJson(res, 503, { error: 'advisory-unavailable' });
        return sendJson(res, 200, { schemaVersion: 1, incidentId, runId: window.runId, evidenceId, source: 'server-recorded-position-receipts', observationTiming: 'after-position-commit', deviceIdentity: 'authenticated-session-alias-not-hardware', sequenceMeaning: 'server-receipt-order-not-source-continuity', ...outcome.data });
      } catch { return sendJson(res, 503, { error: 'advisory-unavailable' }); }
      finally { evidenceAdvisoryRunning = false; }
    }
    const evaluationMatch = /^\/v1\/incidents\/([A-Za-z0-9._-]{1,80})\/evaluation-status$/.exec(path);
    if (evaluationMatch) {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'method-not-allowed' });
      const auth = manager.getFindings(evaluationMatch[1], readBearerToken(req));
      if (auth.status !== 200) return sendJson(res, auth.status, auth.body);
      return sendJson(res, 200, { schemaVersion: 1, status: 'BLOCKED', reason: 'approved-held-out-evaluation-unavailable', datasetStatus: 'unapproved', blindEvaluationStatus: 'BLOCKED', baselines: [] });
    }
    const streamMatch = /^\/v1\/incidents\/([A-Za-z0-9._-]{1,80})\/audit-stream-status$/.exec(path);
    if (streamMatch) {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'method-not-allowed' });
      const auth = manager.getFindings(streamMatch[1], readBearerToken(req));
      if (auth.status !== 200) return sendJson(res, auth.status, auth.body);
      if (!stream) return sendJson(res, 200, { relayStatus: streamState, consumerStatus: 'unknown', counts: null, components: componentStatus() });
      try {
        const [counts, recentAudit, backlog] = await Promise.all([stream.status(streamMatch[1]), stream.recentAudit(streamMatch[1]), stream.backlog(streamMatch[1])]);
        const recheck = manager.getFindings(streamMatch[1], readBearerToken(req));
        if (recheck.status !== 200) return sendJson(res, recheck.status, recheck.body);
        return sendJson(res, 200, { relayStatus: streamState, consumerStatus: 'not-independently-verified', counts, recentAudit, backlog, components: componentStatus() });
      }
      catch {
        const recheck = manager.getFindings(streamMatch[1], readBearerToken(req));
        if (recheck.status !== 200) return sendJson(res, recheck.status, recheck.body);
        return sendJson(res, 200, { relayStatus: 'unavailable', consumerStatus: 'unknown', counts: null, components: { ...componentStatus(), auditRelay: 'unavailable', auditConsumer: 'unknown' } });
      }
    }
    const replayMatch = /^\/v1\/incidents\/([A-Za-z0-9._-]{1,80})\/synthetic-replay$/.exec(path);
    if (replayMatch) {
      if (rawEnv.INCIDENT_SYNTHETIC_REPLAY !== '1') return sendJson(res, 404, { error: 'not-found' });
      if (!['GET', 'POST'].includes(req.method)) return sendJson(res, 405, { error: 'method-not-allowed' });
      const auth = manager.getFindings(replayMatch[1], readBearerToken(req));
      if (auth.status !== 200) return sendJson(res, auth.status, auth.body);
      if (!syntheticReplays.has(replayMatch[1])) {
        if (syntheticReplays.size >= 100) syntheticReplays.delete(syntheticReplays.keys().next().value);
        syntheticReplays.set(replayMatch[1], createWorkerBackedReplay({ launchWorker: replayWorkerLauncher }));
      }
      const replay = syntheticReplays.get(replayMatch[1]);
      if (req.method === 'GET') {
        const result = await replay.snapshot();
        const recheck = manager.getFindings(replayMatch[1], readBearerToken(req));
        if (recheck.status !== 200) return sendJson(res, recheck.status, recheck.body);
        return sendJson(res, result.status, result.body);
      }
      const body = await readJsonBody(req);
      if (!body.ok) return sendJson(res, body.status, { error: body.error });
      const recheck = manager.getFindings(replayMatch[1], readBearerToken(req));
      if (recheck.status !== 200) return sendJson(res, recheck.status, recheck.body);
      if (!Object.keys(body.value).every((key) => ['action', 'speed'].includes(key)) || (body.value.action !== 'speed' && Object.hasOwn(body.value, 'speed'))) return sendJson(res, 400, { error: 'invalid-replay-control' });
      let result;
      try { result = await replay.control(body.value.action, body.value.speed); }
      catch { return sendJson(res, 400, { error: 'invalid-replay-control' }); }
      const postRecheck = manager.getFindings(replayMatch[1], readBearerToken(req));
      if (postRecheck.status !== 200) return sendJson(res, postRecheck.status, postRecheck.body);
      return sendJson(res, result.status, result.body);
    }
    const advisoryMatch = /^\/v1\/incidents\/([A-Za-z0-9._-]{1,80})\/findings\/([A-Za-z0-9._-]{1,80})\/evidence\/([A-Za-z0-9._-]{1,80})\/advisory$/.exec(path);
    if (advisoryMatch) {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'method-not-allowed' });
      if (rawEnv.INCIDENT_TOY_ML_ENABLED !== '1') return sendJson(res, 404, { error: 'not-found' });
      const evidence = manager.getFindingEvidence(advisoryMatch[1], readBearerToken(req), advisoryMatch[2], advisoryMatch[3]);
      if (evidence.status !== 200) return sendJson(res, evidence.status, evidence.body);
      if (evidenceAdvisoryRunning) return sendJson(res, 429, { error: 'toy-advisory-busy' });
      evidenceAdvisoryRunning = true;
      try {
        const { runId, refId, parsed } = evidence.body;
        const controller = createScopedController({ budget: { maxToolCalls: 1, maxModelCalls: 0, maxWallClockMs: 5000, maxArtifactBytes: 16384 }, scope: { runIds: [runId], evidenceIds: [refId] }, handlers: { rank_observation_windows: createEvidenceAdvisoryHandler({ runId, evidenceId: refId, artifact: parsed, infer: toyMlService?.infer }) } });
        const outcome = await controller.invoke('rank_observation_windows', { runId, evidenceId: refId }, { callTimeoutMs: 4000 });
        if (!outcome.ok) return sendJson(res, 503, { error: 'advisory-unavailable' });
        const recheck = manager.getFindingEvidence(advisoryMatch[1], readBearerToken(req), advisoryMatch[2], advisoryMatch[3]);
        if (recheck.status !== 200) return sendJson(res, recheck.status, recheck.body);
        if (recheck.body.sha256 !== evidence.body.sha256) return sendJson(res, 409, { error: 'evidence-changed' });
        return sendJson(res, 200, { findingId: advisoryMatch[2], runId, ...outcome.data });
      } catch { return sendJson(res, 503, { error: 'advisory-unavailable' }); }
      finally { evidenceAdvisoryRunning = false; }
    }
    const toyMatch = /^\/v1\/incidents\/([A-Za-z0-9._-]{1,80})\/toy-advisory$/.exec(path);
    if (toyMatch) {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'method-not-allowed' });
      if (rawEnv.INCIDENT_TOY_ML_ENABLED !== '1') return sendJson(res, 404, { error: 'not-found' });
      const auth = manager.getFindings(toyMatch[1], readBearerToken(req));
      if (auth.status !== 200) return sendJson(res, auth.status, auth.body);
      if (toyExampleRunning) return sendJson(res, 429, { error: 'toy-advisory-busy' });
      toyExampleRunning = true;
      try {
        if (!toyMlService) throw new Error('toy-service-unavailable');
        const window = { schemaVersion: 1, kind: 'toy-observation-window', runId: 'toy-run', participantId: 'toy-crew', deviceId: 'toy-drone', topic: 'marker', clockDomain: 'single-process-monotonic-ms', windowStartMs: 0, windowEndMs: 1600, observations: [{ offsetMs: 1000, sequence: 1 }, { offsetMs: 1200, sequence: 2 }, { offsetMs: 1400, sequence: 3 }] };
        const result = await toyMlService.infer({ schemaVersion: 1, window }, { signal: AbortSignal.timeout(4000) });
        if (!validToyInferenceResult(result, { ok: true, window })) throw new Error('invalid-toy-result');
        const recheck = manager.getFindings(toyMatch[1], readBearerToken(req));
        if (recheck.status !== 200) return sendJson(res, recheck.status, recheck.body);
        return sendJson(res, 200, { fixtureOnly: true, result });
      } catch {
        return sendJson(res, 503, { error: 'toy-advisory-unavailable' });
      } finally {
        toyExampleRunning = false;
      }
    }
    if (req.method === 'GET' && STATIC_UI_FILES.has(path)) {
      const asset = STATIC_UI_FILES.get(path);
      let bytes = readFileSync(asset.path);
      if (path === '/' && enableDemoJoinPresets) {
        bytes = Buffer.from(bytes.toString('utf8').replace('name="demo-join-presets" content="disabled"', 'name="demo-join-presets" content="enabled"'));
      }
      if (path === '/' && enableDemoJoinPresets && demoOwnerPreset) {
        bytes = Buffer.from(bytes.toString('utf8').replace('name="demo-owner-preset" content="disabled"', 'name="demo-owner-preset" content="enabled"'));
      }
      res.writeHead(200, { 'content-type': asset.type, 'content-length': bytes.length, 'cache-control': 'no-store' });
      res.end(bytes);
      return;
    }
    if (req.method === 'GET' && path === '/healthz') {
      return sendJson(res, 200, { status: 'ok', mode: config.envMode, syntheticOnly: config.syntheticOnly, port: boundPort, targetNonce });
    }
    if (req.method === 'GET' && path === '/readyz') {
      const serviceReady = ready && (!store.asyncTransactions || store.isLeaseValid());
      return sendJson(res, serviceReady ? 200 : 503, { status: serviceReady ? 'ready' : 'not-ready', mode: config.envMode, syntheticOnly: config.syntheticOnly, port: boundPort, components: componentStatus() });
    }
    if (req.method === 'POST' && path === '/demo/owner-preset' && enableDemoJoinPresets && demoOwnerPreset) {
      const host = `127.0.0.1:${boundPort}`;
      const supplied = Buffer.from(String(req.headers['x-demo-owner-code'] ?? ''));
      const expected = Buffer.from(String(demoOwnerPreset.code ?? ''));
      if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== `http://${host}`) ||
          !expected.length || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
        return sendJson(res, 403, { error: 'demo-request-refused' });
      }
      const { incidentId, ownerToken } = demoOwnerPreset;
      if (!incidentId || !ownerToken) return sendJson(res, 503, { error: 'demo-owner-unavailable' });
      demoOwnerPreset.code = '';
      return sendJson(res, 200, { incidentId, ownerToken });
    }
    if (req.method === 'GET' && path === '/demo/join-presets' && enableDemoJoinPresets) {
      const allowedHost = `127.0.0.1:${boundPort}`;
      if (req.headers.host !== allowedHost || req.headers['x-demo-request'] !== '1' || (req.headers.origin && req.headers.origin !== `http://${allowedHost}`)) {
        return sendJson(res, 403, { error: 'demo-request-refused' });
      }
      if (!demoJoinPresets) {
        // Concurrent browser tabs must share one incident, including with async storage.
        demoJoinPresetsTask ??= (async () => {
          let incident = demoJoinIncident;
          if (!incident) {
            const created = await manager.createIncident({ title: 'Synthetic incident demo', ownerName: 'Demo coordinator' });
            if (created.status !== 201) return null;
            incident = created.body;
          }
          const { incidentId, inviteToken } = incident;
          if (typeof incidentId !== 'string' || typeof inviteToken !== 'string' || !incidentId || !inviteToken) return null;
          return ['Crew A', 'Crew B', 'Drone operator'].map((name) => ({ label: name, participantName: name, incidentId, inviteToken }));
        })();
        try { demoJoinPresets = await demoJoinPresetsTask; }
        finally { demoJoinPresetsTask = null; }
        if (!demoJoinPresets) return sendJson(res, 503, { error: 'demo-incident-unavailable' });
      }
      return sendJson(res, 200, { presets: demoJoinPresets });
    }
    if (req.method === 'POST' && path === '/v1/incidents') {
      const body = await readJsonBody(req);
      if (!body.ok) return sendJson(res, body.status, { error: body.error });
      const out = await manager.createIncident(body.value);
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
      const out = await manager.acknowledgeMessage(receiptMatch[1], readBearerToken(req), receiptMatch[2], receiptMatch[3]);
      return sendJson(res, out.status, out.body);
    }

    const evidenceMatch = /^\/v1\/incidents\/([A-Za-z0-9._-]{1,80})\/findings\/([A-Za-z0-9._-]{1,80})\/evidence\/([A-Za-z0-9._-]{1,80})$/.exec(path);
    if (evidenceMatch) {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'method-not-allowed' });
      const out = manager.getFindingEvidence(evidenceMatch[1], readBearerToken(req), evidenceMatch[2], evidenceMatch[3]);
      return sendJson(res, out.status, out.body);
    }

    const reviewMatch = /^\/v1\/incidents\/([A-Za-z0-9._-]{1,80})\/findings\/([A-Za-z0-9._-]{1,80})\/review$/.exec(path);
    if (reviewMatch) {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'method-not-allowed' });
      const body = await readJsonBody(req);
      if (!body.ok) return sendJson(res, body.status, { error: body.error });
      const out = await manager.reviewFinding(reviewMatch[1], readBearerToken(req), reviewMatch[2], body.value);
      return sendJson(res, out.status, out.body);
    }

    const incMatch = /^\/v1\/incidents\/([A-Za-z0-9._-]{1,80})(?:\/(join|close|stream|markers|messages|position|history|findings))?$/.exec(path);
    if (!incMatch) return sendJson(res, 404, { error: 'not-found' });

    const [, incidentId, action] = incMatch;
    if (req.method === 'POST' && action === 'join') {
      const body = await readJsonBody(req);
      if (!body.ok) return sendJson(res, body.status, { error: body.error });
      const out = await manager.joinIncident(incidentId, body.value);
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
      const out = await manager.updatePosition(incidentId, token, body.value);
      return sendJson(res, out.status, out.body);
    }
    if (req.method === 'POST' && action === 'markers') {
      const body = await readJsonBody(req);
      if (!body.ok) return sendJson(res, body.status, { error: body.error });
      const out = await manager.addMarker(incidentId, token, body.value);
      return sendJson(res, out.status, out.body);
    }
    if (req.method === 'POST' && action === 'messages') {
      const body = await readJsonBody(req);
      if (!body.ok) return sendJson(res, body.status, { error: body.error });
      const out = await manager.addMessage(incidentId, token, body.value);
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
        const out = await manager.addFinding(incidentId, token, body.value);
        return sendJson(res, out.status, out.body);
      }
      return sendJson(res, 405, { error: 'method-not-allowed' });
    }
    if (req.method === 'POST' && action === 'close') {
      const out = await manager.closeIncident(incidentId, token);
      if (out.status === 200) syntheticReplays.delete(incidentId);
      return sendJson(res, out.status, out.body);
    }

    return sendJson(res, 404, { error: 'not-found' });
    } catch {
      if (res.headersSent) res.destroy();
      else sendJson(res, 500, { error: 'internal-service-error' });
    }
  }));

  async function startInternal() {
    try {
      closing = false;
      assertSafeDataDir(config.dataDir, config.testRoot);
      mkdirSync(config.dataDir, { recursive: true });
      assertSafeDataDir(config.dataDir, config.testRoot);
      accessSync(config.dataDir, constants.W_OK);
      if (rawEnv.INCIDENT_STORE_MODE === 'postgres') store.loadAll();
      if (rawEnv.INCIDENT_STORE_MODE === 'postgres-async') {
        // Bootstrap only the existing outbox schema; legacy snapshots are never imported.
        createPostgresIncidentStore(rawEnv.INCIDENT_PG_URL).loadAll();
        manager.initialize(await store.loadAll());
      }
      if (rawEnv.INCIDENT_TOY_ML_ENABLED === '1') {
        try { toyMlService = await mlServiceFactory(); } catch { toyMlService = null; }
      }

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
      if (streamingEnabled) { streamState = 'connecting'; streamTimer = setInterval(() => { void tickStreaming(); }, 1000); streamTimer.unref(); void tickStreaming(); }
      ready = true;
      return { host: config.host, port: boundPort };
    } catch (err) {
      ready = false;
      if (streamTimer) clearInterval(streamTimer);
      if (streamTask) await streamTask;
      try { await stream?.close(); } catch {}
      stream = null;
      try { await droneSource?.close(); } catch { /* Preserve original startup error. */ }
      try { await toyMlService?.close(); } catch { /* Preserve original startup error. */ }
      try { await store.close?.(); } catch { /* Preserve original startup error. */ }
      toyMlService = null;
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
    closing = true;
    ready = false;
    if (streamTimer) { clearInterval(streamTimer); streamTimer = null; }
    if (streamTask) await streamTask;
    try { await stream?.close(); } catch {}
    stream = null;
    manager.closeAllStreams();
    try {
      if (server.listening) {
        await new Promise((resolve, reject) => {
          server.close((err) => (err ? reject(err) : resolve()));
          server.closeIdleConnections?.();
          server.closeAllConnections?.();
        });
      }
      await droneSource?.close();
      await toyMlService?.close();
      await manager.drain();
      await store.close?.();
      toyMlService = null;
      droneSource = null;
      syntheticVideos = null;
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
