import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { normalizeTelemetry } from '../../shared-contracts/src/validate.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const TSX_LOADER = pathToFileURL(resolve(HERE, '../../generator/runtime/node_modules/tsx/dist/loader.mjs')).href;
const SOURCE = resolve(HERE, 'synthetic-world.ts');
const ID = /^drone-[1-8]$/;
const TOPICS = new Set(['global_position', 'battery', 'flight_status']);
const MAX_LINE_BYTES = 16384;

/** Bounded accumulator for a single owned source. Sequence ordering is per device/topic. */
export function createTelemetryAccumulator({ sourceId, sourceEpoch = 0, nowMs = Date.now } = {}) {
  if (typeof sourceId !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(sourceId)) throw new Error('invalid-source-id');
  if (!Number.isSafeInteger(sourceEpoch) || sourceEpoch < 0) throw new Error('invalid-source-epoch');
  const devices = new Map();
  let status = 'starting';
  let rejected = 0;
  function reject() { rejected += 1; return false; }
  function ingest(event) {
    if (!event || typeof event !== 'object' || Array.isArray(event) || event.schemaVersion !== 1
      || event.sourceId !== sourceId || event.sourceEpoch !== sourceEpoch
      || typeof event.deviceId !== 'string' || !ID.test(event.deviceId) || !TOPICS.has(event.attribute)
      || !Number.isSafeInteger(event.sequence) || event.sequence < 0
      || !Number.isSafeInteger(event.sourceTsUtcMs) || event.sourceTsUtcMs < 0
      || !event.payload || typeof event.payload !== 'object' || Array.isArray(event.payload)) return reject();
    let serialized;
    try { serialized = JSON.stringify(event.payload); } catch { return reject(); }
    if (typeof serialized !== 'string' || Buffer.byteLength(serialized) > MAX_LINE_BYTES) return reject();
    const payload = JSON.parse(serialized);
    if (event.attribute === 'global_position') {
      const pos = payload.position;
      if (!normalizeTelemetry({ deviceId: event.deviceId, sourceTimestampUtcMs: event.sourceTsUtcMs, sequence: event.sequence,
        position: { lat: pos?.latitude, lon: pos?.longitude, altMeters: pos?.height } }).ok) return reject();
    } else if (event.attribute === 'battery' && (!Number.isFinite(payload.percent) || payload.percent < 0 || payload.percent > 100)) return reject();
    else if (event.attribute === 'flight_status' && !['standby', 'taking_off', 'in_flight', 'landing'].includes(payload.flight_status)) return reject();
    const current = devices.get(event.deviceId) ?? { deviceId: event.deviceId, topics: {} };
    if (current.topics[event.attribute] && event.sequence <= current.topics[event.attribute].sequence) return reject();
    const observedAtUtcMs = nowMs();
    if (!Number.isSafeInteger(observedAtUtcMs) || observedAtUtcMs < 0) return reject();
    current.topics[event.attribute] = { sourceId, sourceEpoch, sequence: event.sequence, sourceTsUtcMs: event.sourceTsUtcMs, observedAtUtcMs, payload };
    devices.set(event.deviceId, current);
    status = 'connected';
    return true;
  }
  return {
    ingest,
    disconnect: () => { status = 'disconnected'; },
    snapshot: () => JSON.parse(JSON.stringify({ schemaVersion: 1, sourceId, sourceEpoch, status, rejected, devices: [...devices.values()] })),
  };
}

/** Launches only the repository's copied simulator world, with no network/control endpoint. */
export function createSyntheticDroneSource({ onUpdate = () => {}, nowMs = Date.now } = {}) {
  const sourceId = `local-${randomBytes(12).toString('hex')}`;
  const accumulator = createTelemetryAccumulator({ sourceId, nowMs });
  let child = null;
  let closed = false;
  let exited = false;
  let updateTimer = null;
  let buffer = '';
  const notify = () => { if (!updateTimer) updateTimer = setTimeout(() => { updateTimer = null; onUpdate(accumulator.snapshot()); }, 50); };
  return {
    snapshot: accumulator.snapshot,
    start() {
      if (child || closed) throw new Error('source-already-started-or-closed');
      const env = { PATH: process.env.PATH ?? '', SYSTEMROOT: process.env.SYSTEMROOT ?? '', TEMP: process.env.TEMP ?? '', TMP: process.env.TMP ?? '' };
      child = spawn(process.execPath, ['--import', TSX_LOADER, SOURCE, sourceId], { env, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        buffer += chunk;
        if (Buffer.byteLength(buffer) > MAX_LINE_BYTES * 16) { buffer = ''; child.kill(); return; }
        let i;
        while ((i = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, i); buffer = buffer.slice(i + 1);
          if (Buffer.byteLength(line) > MAX_LINE_BYTES) continue;
          try { if (accumulator.ingest(JSON.parse(line))) notify(); } catch { /* invalid source record */ }
        }
      });
      const disconnected = () => { if (exited) return; exited = true; accumulator.disconnect(); notify(); };
      child.once('error', disconnected);
      child.once('close', disconnected);
    },
    async close() {
      closed = true;
      if (updateTimer) { clearTimeout(updateTimer); updateTimer = null; }
      if (!child || exited || child.exitCode !== null || child.signalCode !== null) { accumulator.disconnect(); return; }
      await new Promise((resolveClose) => { child.once('close', resolveClose); child.kill(); });
      if (updateTimer) { clearTimeout(updateTimer); updateTimer = null; }
    },
  };
}
