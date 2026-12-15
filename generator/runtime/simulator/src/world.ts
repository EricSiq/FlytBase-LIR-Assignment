import { DEVICES_TOPIC, topic } from '@cockpit/protocol';
import type { AddDroneRequest, Command, CommandAck, DeviceInfo, PublishMessage, SimSnapshot } from '@cockpit/protocol';
import { Dock, type Wind } from './dock.js';
import { Drone, type HoverWindow, type TurnEvent } from './drone.js';
import { destination } from './geo.js';
import { createRng, type Rng } from './rng.js';

export interface ScheduledCommand {
  atSimTime: number;
  type: Command['type'];
}

export interface DroneScenarioConfig {
  initialBattery?: number;
  heading?: number;
  cruiseSpeed?: number;
  hoverWindows?: HoverWindow[];
  turnSchedule?: TurnEvent[];
  scheduledCommands?: ScheduledCommand[];
  extraTelemetryFields?: Record<string, unknown>;
}

export interface CommandEvidence {
  deviceId: string;
  type: Command['type'];
  ok: boolean;
  error?: string;
  simTime: number;
  tsUtcMs: number;
}

export interface WorldOptions {
  orgId: string;
  drones: number;
  seed: number;
  speed: number;
  tickMs: number;
  home: { latitude: number; longitude: number };
  homeElevation: number;
  scenario?: { drones?: DroneScenarioConfig[] };
  onCommandEvidence?: (ev: CommandEvidence) => void;
}

const DOCK_SPACING_M = 150;

export class World {
  readonly drones = new Map<string, Drone>();
  readonly docks = new Map<string, Dock>();
  running = false;
  speed: number;
  tick = 0;
  simTime = 0;
  wind: Wind = { speed: 3, direction: 2 };

  private readonly rng: Rng;
  private readonly opts: WorldOptions;

  private nextIndex = 0;
  private devicesDirty = true;
  private scheduledByDrone = new Map<string, Array<ScheduledCommand & { done: boolean }>>();

  constructor(opts: WorldOptions) {
    this.opts = opts;
    this.speed = opts.speed;
    this.rng = createRng(opts.seed);
    const count = Math.max(0, Math.floor(opts.drones));
    for (let i = 0; i < count; i++) this.addDrone({}, opts.scenario?.drones?.[i]);
  }

  addDrone(req: AddDroneRequest = {}, scenarioCfg?: DroneScenarioConfig): { drone: DeviceInfo; dock: DeviceInfo } {
    const i = this.nextIndex++;
    const n = i + 1;
    const pos =
      typeof req.latitude === 'number' && typeof req.longitude === 'number'
        ? { latitude: req.latitude, longitude: req.longitude }
        : destination(this.opts.home, 90, DOCK_SPACING_M * i);
    const dockId = `dock-${n}`;
    const droneId = `drone-${n}`;
    const name = (req.name ?? '').trim() || `Drone ${n}`;
    const dock = new Dock({ id: dockId, name: `Dock ${n}`, droneId, location: { ...pos, altitude: this.opts.homeElevation } });
    const defaultHeading = Math.round((45 + i * 90 + this.rng() * 20 - 10) % 360);
    const drone = new Drone({
      id: droneId,
      name,
      dockId,
      home: pos,
      homeElevation: this.opts.homeElevation,
      heading: scenarioCfg?.heading ?? defaultHeading,
      initialBattery: scenarioCfg?.initialBattery,
      cruiseSpeed: scenarioCfg?.cruiseSpeed,
      hoverWindows: scenarioCfg?.hoverWindows,
      turnSchedule: scenarioCfg?.turnSchedule,
      extraTelemetryFields: scenarioCfg?.extraTelemetryFields,
    });
    if (scenarioCfg?.scheduledCommands?.length) {
      this.scheduledByDrone.set(
        droneId,
        scenarioCfg.scheduledCommands.map((c) => ({ ...c, done: false })),
      );
    }
    this.docks.set(dockId, dock);
    this.drones.set(droneId, drone);
    this.devicesDirty = true;
    return {
      drone: { id: droneId, type: 'drone', name, dockId },
      dock: { id: dockId, type: 'dock', name: dock.name, droneId },
    };
  }

  removeDrone(id: string): boolean {
    const drone = this.drones.get(id);
    if (!drone) return false;
    this.drones.delete(id);
    this.docks.delete(drone.dockId);
    this.devicesDirty = true;
    return true;
  }

  /** Returns the devices message once after any add/remove (and on first call). */
  takeDevicesMessage(force = false): PublishMessage | null {
    if (!this.devicesDirty && !force) return null;
    this.devicesDirty = false;
    return { topic: DEVICES_TOPIC, payload: this.devices() };
  }

  start(): void {
    this.running = true;
  }

  stop(): void {
    this.running = false;
  }

  reset(): void {
    this.running = false;
    this.tick = 0;
    this.simTime = 0;
    this.wind = { speed: 3, direction: 2 };
    for (const d of this.drones.values()) d.reset();
    for (const d of this.docks.values()) d.reset();
    for (const cmds of this.scheduledByDrone.values()) {
      for (const c of cmds) c.done = false;
    }
  }

  setSpeed(n: number): void {
    if (Number.isFinite(n) && n > 0) this.speed = n;
  }

  command(cmd: Command): CommandAck {
    const drone = this.drones.get(cmd.deviceId);
    const ack = !drone ? { ok: false, error: 'unknown device' } : drone.command(cmd);
    this.opts.onCommandEvidence?.({
      deviceId: cmd.deviceId,
      type: cmd.type,
      ok: ack.ok,
      error: ack.error,
      simTime: this.simTime,
      tsUtcMs: Date.now(),
    });
    return ack;
  }

  devices(): DeviceInfo[] {
    const out: DeviceInfo[] = [];
    for (const d of this.docks.values()) out.push({ id: d.id, type: 'dock', name: d.name, droneId: d.droneId });
    for (const d of this.drones.values()) out.push({ id: d.id, type: 'drone', name: d.name, dockId: d.dockId });
    return out;
  }

  snapshot(): SimSnapshot {
    const drones: SimSnapshot['drones'] = {};
    for (const d of this.drones.values()) drones[d.id] = d.snapshot();
    return { running: this.running, speed: this.speed, tick: this.tick, drones };
  }

  step(): PublishMessage[] {
    if (!this.running) return [];
    const dt = (this.opts.tickMs * this.speed) / 1000;
    this.tick += 1;
    this.simTime += dt;
    this.updateWind(dt);

    const now = Date.now();
    const slow = this.tick % 2 === 0;
    const out: PublishMessage[] = [];
    const t = (deviceId: string, attr: Parameters<typeof topic>[2]) => topic(this.opts.orgId, deviceId, attr);

    for (const drone of this.drones.values()) {
      const cmds = this.scheduledByDrone.get(drone.id);
      if (cmds) {
        for (const c of cmds) {
          if (!c.done && this.simTime >= c.atSimTime) {
            c.done = true;
            this.command({ deviceId: drone.id, type: c.type });
          }
        }
      }
      drone.tick(dt);
      const posPayload = drone.extraTelemetryFields
        ? { ...drone.globalPosition(now), ...drone.extraTelemetryFields }
        : drone.globalPosition(now);
      out.push({ topic: t(drone.id, 'global_position'), payload: posPayload });
      out.push({ topic: t(drone.id, 'attitude'), payload: drone.attitude() });
      if (slow) {
        out.push({ topic: t(drone.id, 'heartbeat'), payload: drone.heartbeat(now) });
        out.push({ topic: t(drone.id, 'battery'), payload: drone.batteryPayload() });
        out.push({ topic: t(drone.id, 'flight_status'), payload: drone.flightStatus() });
      }
      for (const alert of drone.drainAlerts()) out.push({ topic: t(drone.id, 'alerts'), payload: alert });
    }

    for (const dock of this.docks.values()) {
      const drone = this.drones.get(dock.droneId);
      dock.tick(dt, drone?.inAir ?? false);
      if (slow) {
        out.push({ topic: t(dock.id, 'heartbeat'), payload: dock.heartbeat(now) });
        out.push({ topic: t(dock.id, 'dock'), payload: dock.payload(this.wind) });
      }
    }

    return out;
  }

  private updateWind(dt: number): void {
    const speed = this.wind.speed + (this.rng() - 0.5) * 0.4 * dt;
    this.wind.speed = Math.min(8, Math.max(0, speed));
    if (this.rng() < 0.02 * dt) {
      const dir = this.wind.direction + (this.rng() < 0.5 ? -1 : 1);
      this.wind.direction = ((dir - 1 + 8) % 8) + 1;
    }
  }
}
