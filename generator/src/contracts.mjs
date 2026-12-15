import { resolve, sep } from 'node:path';
import { createWriteStream } from 'node:fs';

export const SCHEMA_VERSION = 1;
export const PLAN_VERSION = 2;
export const LABEL_POLICY_VERSION = 4;

export const LIVE_THRESHOLD_MS = 1000;
export const STALE_MULTIPLIER = 3;
export const MAX_DELAY_MS = 7500;
export const DRAIN_GRACE_MS = 2500;
export const DEFAULT_CLOCK_UNCERTAINTY_LIMIT_MS = 50;

export const TOPIC_INTERVAL_MS = Object.freeze({
  global_position: 500,
  attitude: 500,
  heartbeat: 1000,
  battery: 1000,
  flight_status: 1000,
  dock: 1000,
});

export const EVENT_DRIVEN_TOPICS = new Set(['alerts', 'video', 'devices']);

export const RUN_STATES = ['PLANNED', 'STARTING', 'READY', 'RECORDING', 'DRAINING', 'VALIDATING', 'FINALIZED', 'INVALID'];
export const DELIVERY_OUTCOMES = ['delivered', 'confirmed_dropped', 'unknown'];
export const FRESHNESS_STATES = ['live', 'delayed', 'stale', 'disconnected', 'unavailable'];

export function eventIdentityKey(id) {
  return `${id.runId}|${id.sourceEpoch}|${id.sourceId}|${id.deviceId}|${id.topic}|${id.sequence}`;
}

export function validateEventIdentity(id) {
  if (!id || typeof id !== 'object') return 'missing-identity';
  for (const k of ['runId', 'sourceId', 'deviceId', 'topic']) {
    if (typeof id[k] !== 'string' || id[k].length === 0) return `invalid-${k}`;
  }
  if (!Number.isInteger(id.sourceEpoch) || id.sourceEpoch < 0) return 'invalid-sourceEpoch';
  if (!Number.isInteger(id.sequence) || id.sequence < 0) return 'invalid-sequence';
  return null;
}

export function validateRecordBase(rec) {
  if (!rec || typeof rec !== 'object') return 'not-an-object';
  if (rec.schemaVersion !== SCHEMA_VERSION) return 'unsupported-schemaVersion';
  if (typeof rec.kind !== 'string' || !rec.kind) return 'missing-kind';
  if (!Number.isFinite(rec.tsUtcMs) || rec.tsUtcMs < 0) return 'invalid-tsUtcMs';
  if (!Number.isFinite(rec.monoMs) || rec.monoMs < 0) return 'invalid-monoMs';
  return null;
}

/** Ensures `targetPath` stays strictly inside `rootDir` (prevents path traversal). */
export function safePathUnder(rootDir, targetPath) {
  const root = resolve(rootDir);
  const resolved = resolve(root, targetPath);
  if (resolved !== root && !resolved.startsWith(root + sep)) {
    throw new Error(`Path traversal rejected: ${targetPath}`);
  }
  return resolved;
}

/**
 * Bounded append-only NDJSON writer. Latches `logLoss = true` on buffer overflow
 * or stream error rather than silently dropping records.
 */
export class BoundedNdjsonWriter {
  constructor(filePath, maxBuffered = 4096) {
    this.filePath = filePath;
    this.maxBuffered = maxBuffered;
    this.buffered = 0;
    this.logLoss = false;
    this.lossReason = null;
    this.closed = false;
    this.stream = createWriteStream(filePath, { flags: 'a', mode: 0o600 });
    this.stream.on('error', (err) => {
      this.logLoss = true;
      this.lossReason = `write-error:${err.message}`;
    });
  }

  write(record) {
    if (this.closed || this.logLoss) return false;
    if (this.buffered >= this.maxBuffered) {
      this.logLoss = true;
      this.lossReason = 'buffer-overflow';
      return false;
    }
    const line = `${JSON.stringify(record)}\n`;
    this.buffered += 1;
    this.stream.write(line, () => { this.buffered -= 1; });
    return true;
  }

  close() {
    if (this.closed) return Promise.resolve();
    this.closed = true;
    return new Promise((resolveClose) => {
      this.stream.end(() => resolveClose());
    });
  }
}
