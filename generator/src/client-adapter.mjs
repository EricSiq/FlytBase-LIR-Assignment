import { io } from 'socket.io-client';
import { BoundedNdjsonWriter, SCHEMA_VERSION } from './contracts.mjs';

/**
 * Headless socket.io client observation adapter. Records connect/disconnect/error,
 * subscribe/unsubscribe, and received telemetry events with monotonic & UTC timestamps
 * without altering reconnection behavior.
 */
export function createClientAdapter({
  backendUrl,
  orgId = 'flytbase',
  clientId = 'collector-1',
  topics = [],
  outputPath,
  maxBuffered = 4096,
}) {
  const writer = new BoundedNdjsonWriter(outputPath, maxBuffered);
  const subscriptions = new Set(topics);
  let reconnectTimer = null;
  let closed = false;

  const log = (kind, extra = {}) => {
    writer.write({
      schemaVersion: SCHEMA_VERSION,
      kind,
      tsUtcMs: Date.now(),
      monoMs: Math.round(performance.now() * 1000) / 1000,
      clientId,
      ...extra,
    });
  };

  const socket = io(backendUrl, {
    auth: { 'org-id': orgId, clientId },
    reconnection: true,
    reconnectionDelay: 100,
    reconnectionDelayMax: 1000,
    transports: ['websocket'],
  });

  const scheduleReconnect = (delayMs) => {
    if (closed || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!closed && !socket.connected) socket.connect();
    }, delayMs);
  };

  socket.on('connect', () => {
    log('client_connect');
    for (const topic of subscriptions) {
      socket.emit('Subscribe', { topic });
      log('client_subscribe', { topic });
    }
  });

  socket.on('disconnect', (reason) => {
    log('client_disconnect', { reason });
    if (reason === 'io server disconnect') scheduleReconnect(150);
  });

  socket.on('connect_error', (err) => {
    log('client_connect_error', { reason: err.message });
    if (!socket.active) scheduleReconnect(250);
  });

  socket.onAny((topic, payload, meta) => {
    if (!subscriptions.has(topic)) return;
    log('client_receive', {
      topic,
      identity: meta ?? null,
      payload,
    });
  });

  return {
    get connected() {
      return socket.connected;
    },
    get logLoss() {
      return writer.logLoss;
    },
    get lossReason() {
      return writer.lossReason;
    },
    subscribe(topic) {
      subscriptions.add(topic);
      if (socket.connected) {
        socket.emit('Subscribe', { topic });
        log('client_subscribe', { topic });
      }
    },
    unsubscribe(topic) {
      subscriptions.delete(topic);
      if (socket.connected) {
        socket.emit('Unsubscribe', { topic });
        log('client_unsubscribe', { topic });
      }
    },
    async close() {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      socket.close();
      await writer.close();
    },
  };
}
