import { io, type Socket } from 'socket.io-client';
import { parseTopic, SIM_EVENTS } from '@cockpit/protocol';
import type { PublishMessage, TelemetryMeta } from '@cockpit/protocol';
import type { SourceEvidenceWriter } from './evidence.js';

export interface PublisherOptions {
  runId?: string;
  sourceId?: string;
  evidence?: SourceEvidenceWriter;
}

export class Publisher {
  private socket: Socket;
  private readonly runId: string;
  private readonly sourceId: string;
  private readonly evidence?: SourceEvidenceWriter;
  private sourceEpoch = 1;
  private sequences = new Map<string, number>();

  constructor(backendUrl: string, secret: string, opts: PublisherOptions = {}) {
    this.runId = opts.runId ?? 'default';
    this.sourceId = opts.sourceId ?? 'sim-1';
    this.evidence = opts.evidence;
    this.socket = io(`${backendUrl}/sim`, {
      auth: { secret },
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      transports: ['websocket'],
    });
    this.socket.on('connect', () => {
      this.justConnected = true;
      console.log(`[simulator] connected to backend ${backendUrl}/sim`);
    });
    this.socket.on('disconnect', (reason) => {
      console.log(`[simulator] disconnected from backend: ${reason}`);
      // socket.io does not auto-reconnect after a server-side disconnect (fault injection, restarts).
      if (reason === 'io server disconnect') setTimeout(() => this.socket.connect(), 1000);
    });
    let lastErr = '';
    this.socket.on('connect_error', (err) => {
      if (err.message !== lastErr) {
        lastErr = err.message;
        console.warn(`[simulator] backend connect error: ${err.message} (retrying)`);
      }
      // Middleware rejections (backend refusing the simulator) do not auto-retry.
      if (!this.socket.active) setTimeout(() => this.socket.connected || this.socket.connect(), 2000);
    });
  }

  justConnected = false;

  /** True once after each (re)connect; used to re-send retained-style state. */
  takeJustConnected(): boolean {
    const v = this.justConnected;
    this.justConnected = false;
    return v;
  }

  get connected(): boolean {
    return this.socket.connected;
  }

  get logLoss(): boolean {
    return this.evidence?.logLoss ?? false;
  }

  bumpEpoch(): void {
    this.sourceEpoch += 1;
    this.sequences.clear();
  }

  publish(messages: PublishMessage[]): void {
    const isConnected = this.socket.connected;
    for (const m of messages) {
      const parsed = parseTopic(m.topic);
      const deviceId = parsed?.deviceId ?? 'system';
      const seqKey = `${deviceId}|${m.topic}`;
      const sequence = this.sequences.get(seqKey) ?? 0;
      this.sequences.set(seqKey, sequence + 1);

      const meta: TelemetryMeta = {
        schemaVersion: 1,
        runId: this.runId,
        sourceEpoch: this.sourceEpoch,
        sourceId: this.sourceId,
        deviceId,
        topic: m.topic,
        sequence,
        sourceTsUtcMs: Date.now(),
      };

      this.evidence?.write({
        schemaVersion: 1,
        kind: 'source_emit',
        tsUtcMs: meta.sourceTsUtcMs,
        monoMs: Math.round(performance.now() * 1000) / 1000,
        identity: meta,
        published: isConnected,
        dropReason: isConnected ? null : 'sim_disconnected',
        payload: m.payload,
      });

      if (isConnected) this.socket.emit(SIM_EVENTS.PUBLISH, { ...m, _meta: meta });
    }
  }

  async close(): Promise<void> {
    this.socket.close();
    await this.evidence?.close();
  }
}
