import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { CLIENT_EVENTS, SIM_EVENTS } from '@cockpit/protocol';
import type { Command, CommandAck, PublishMessage, TelemetryMeta } from '@cockpit/protocol';
import type { RetainedStore } from './retained.js';
import type { FaultController } from '../control/faults.js';

export interface BackendEventRecord {
  schemaVersion: 1;
  kind:
    | 'backend_receive'
    | 'backend_decision'
    | 'retained_update'
    | 'backend_emit'
    | 'client_connect'
    | 'client_disconnect'
    | 'client_subscribe'
    | 'client_unsubscribe'
    | 'fault_event';
  tsUtcMs: number;
  monoMs: number;
  topic?: string;
  clientId?: string;
  identity?: TelemetryMeta | null;
  action?: 'drop' | 'delay' | 'forward';
  delayBaseMs?: number;
  delayActualMs?: number;
  retainedReplay?: boolean;
  reason?: string;
}

export interface SocketDeps {
  simSharedSecret: string;
  corsOrigin: string[];
  retained: RetainedStore;
  onCommand: (cmd: Command) => Promise<CommandAck>;
  onSimStatus: (connected: boolean) => void;
  /** Set after construction so the controller can kick sockets through the hub. */
  faults?: () => FaultController | undefined;
  onEvent?: (ev: BackendEventRecord) => void;
}

export interface SocketHub {
  io: Server;
  publish: (msg: PublishMessage) => void;
  kickClients: () => void;
  kickSimulator: () => void;
}

export function attachSocket(httpServer: HttpServer, deps: SocketDeps): SocketHub {
  const origin = deps.corsOrigin.includes('*') ? '*' : deps.corsOrigin;
  const io = new Server(httpServer, { cors: { origin } });

  const faults = () => deps.faults?.();

  const emitEvent = (ev: Omit<BackendEventRecord, 'schemaVersion' | 'tsUtcMs' | 'monoMs'>) => {
    deps.onEvent?.({
      schemaVersion: 1,
      tsUtcMs: Date.now(),
      monoMs: Math.round(performance.now() * 1000) / 1000,
      ...ev,
    } as BackendEventRecord);
  };

  const publish = (msg: PublishMessage) => {
    const identity = msg._meta ?? null;
    emitEvent({ kind: 'backend_receive', topic: msg.topic, identity });

    const f = faults();
    if (f?.shouldDrop(msg.topic)) {
      emitEvent({ kind: 'backend_decision', topic: msg.topic, identity, action: 'drop' });
      return;
    }
    if (!msg.topic.endsWith('/alerts')) {
      deps.retained.set(msg.topic, msg.payload, msg._meta);
      emitEvent({ kind: 'retained_update', topic: msg.topic, identity });
    }
    const { baseMs, actualMs } = f?.delayDecision() ?? { baseMs: 0, actualMs: 0 };
    emitEvent({
      kind: 'backend_decision',
      topic: msg.topic,
      identity,
      action: actualMs > 0 ? 'delay' : 'forward',
      delayBaseMs: baseMs,
      delayActualMs: actualMs,
    });
    const emit = () => {
      if (msg._meta) io.of('/').to(msg.topic).emit(msg.topic, msg.payload, msg._meta);
      else io.of('/').to(msg.topic).emit(msg.topic, msg.payload);
      emitEvent({
        kind: 'backend_emit',
        topic: msg.topic,
        identity,
        retainedReplay: false,
        delayBaseMs: baseMs,
        delayActualMs: actualMs,
      });
    };
    if (actualMs > 0) setTimeout(emit, actualMs);
    else emit();
  };

  io.of('/').use((_socket, next) => {
    if (faults()?.socketRefused()) return next(new Error('unavailable'));
    next();
  });

  io.of('/').on('connection', (socket) => {
    const authClientId = socket.handshake.auth?.clientId;
    const clientId = typeof authClientId === 'string' && authClientId.length > 0 ? authClientId : socket.id;
    emitEvent({ kind: 'client_connect', clientId });

    socket.on(CLIENT_EVENTS.SUBSCRIBE, ({ topic }: { topic: string }) => {
      if (typeof topic !== 'string') return;
      socket.join(topic);
      emitEvent({ kind: 'client_subscribe', clientId, topic });
      const last = deps.retained.get(topic);
      if (last !== undefined) {
        const meta = deps.retained.getMeta(topic);
        if (meta) socket.emit(topic, last, meta);
        else socket.emit(topic, last);
        emitEvent({
          kind: 'backend_emit',
          topic,
          clientId,
          identity: meta ?? null,
          retainedReplay: true,
        });
      }
    });

    socket.on(CLIENT_EVENTS.UNSUBSCRIBE, ({ topic }: { topic: string }) => {
      if (typeof topic !== 'string') return;
      socket.leave(topic);
      emitEvent({ kind: 'client_unsubscribe', clientId, topic });
    });

    socket.on('disconnect', (reason) => {
      emitEvent({ kind: 'client_disconnect', clientId, reason });
    });

    socket.on(CLIENT_EVENTS.COMMAND, async (cmd: Command, ack?: (a: CommandAck) => void) => {
      const reply = (a: CommandAck) => ack?.(a);
      if (!cmd || typeof cmd.deviceId !== 'string' || typeof cmd.type !== 'string') {
        return reply({ ok: false, error: 'invalid command' });
      }
      reply(await deps.onCommand(cmd));
    });
  });

  const sim = io.of('/sim');
  sim.use((socket, next) => {
    if (socket.handshake.auth?.secret !== deps.simSharedSecret) return next(new Error('unauthorized'));
    if (faults()?.simRefused()) return next(new Error('unavailable'));
    next();
  });
  sim.on('connection', (socket) => {
    deps.onSimStatus(true);
    socket.on(SIM_EVENTS.PUBLISH, (msg: PublishMessage) => {
      if (msg && typeof msg.topic === 'string') publish(msg);
    });
    socket.on('disconnect', () => deps.onSimStatus(sim.sockets.size > 0));
  });

  return {
    io,
    publish,
    kickClients: () => io.of('/').disconnectSockets(true),
    kickSimulator: () => sim.disconnectSockets(true),
  };
}
