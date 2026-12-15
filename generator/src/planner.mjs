import { createHash } from 'node:crypto';
import { PLAN_VERSION } from './contracts.mjs';

export { PLAN_VERSION };

const FAULT_KINDS = ['socket-delay', 'socket-drop', 'socket-kick', 'socket-refuse', 'sim-offline'];
const SPLITS = [
  { name: 'train', count: 120, healthy: 36, stress: false },
  { name: 'validation', count: 40, healthy: 12, stress: false },
  { name: 'test-in-range', count: 20, healthy: 6, stress: false },
  { name: 'test-stress', count: 20, healthy: 6, stress: true },
];

function seedFor(master, split, runId) {
  return createHash('sha256').update(`${master}:${split}:${runId}`).digest().readUInt32BE(0);
}

function rng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let x = state;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled(items, random) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function buildDrones(droneCount, random, index) {
  const drones = [];
  for (let d = 0; d < droneCount; d++) {
    const grounded = d === droneCount - 1 && droneCount > 1 && index % 4 === 0;
    const lowBatteryCase = d === 0 && index % 7 === 0;
    const initialBattery = lowBatteryCase
      ? 10 + Math.floor(random() * 15)
      : 25 + Math.floor(random() * 76);
    const heading = Math.floor(random() * 360);
    const cruiseSpeed = grounded ? 0 : Math.round((2 + random() * 8) * 10) / 10;
    const takeoffAt = 2 + Math.floor(random() * 10);
    const landAt = takeoffAt + 40 + Math.floor(random() * 45);
    const scheduledCommands = grounded
      ? []
      : [
          { atSimTime: takeoffAt, type: 'takeoff' },
          ...(landAt < 105 ? [{ atSimTime: landAt, type: 'land' }] : []),
        ];
    const hoverWindows = grounded
      ? []
      : [{ startSimTime: takeoffAt + 15, endSimTime: takeoffAt + 22 }];
    const turnSchedule = grounded
      ? []
      : [{ atSimTime: takeoffAt + 25, heading: (heading + 90) % 360 }];

    drones.push({
      initialBattery,
      heading,
      cruiseSpeed,
      hoverWindows,
      turnSchedule,
      scheduledCommands,
      ...(d === 0 && index % 10 === 0 ? { extraTelemetryFields: { custom_payload_v: 1, sensor_ok: true } } : {}),
    });
  }
  return drones;
}

export function createPlan(masterSeed) {
  if (!Number.isSafeInteger(masterSeed) || masterSeed < 0) {
    throw new Error('master seed must be a non-negative safe integer');
  }

  const runs = [];
  for (const splitCfg of SPLITS) {
    const splitRand = rng(seedFor(masterSeed, splitCfg.name, 'split-quota'));
    const faultyCount = splitCfg.count - splitCfg.healthy;

    // Exact balanced quota for healthy vs each fault family
    const faultQueue = [];
    for (let k = 0; k < faultyCount; k++) faultQueue.push(FAULT_KINDS[k % FAULT_KINDS.length]);
    const assignments = shuffled(
      [...Array(splitCfg.healthy).fill(null), ...faultQueue],
      splitRand,
    );

    for (let i = 0; i < splitCfg.count; i++) {
      const id = `${splitCfg.name}-${String(i + 1).padStart(3, '0')}`;
      const seed = seedFor(masterSeed, splitCfg.name, id);
      const random = rng(seed);
      const kind = assignments[i];
      const stress = splitCfg.stress;

      const makeFault = (type, startSec) => {
        const maxDur = Math.min(30, 110 - startSec);
        const durationSeconds = type === 'socket-kick' ? undefined : Math.min(maxDur, 5 + Math.floor(random() * 26));
        const value =
          type === 'socket-delay'
            ? (i % 9 === 0 ? 980 + Math.floor(random() * 60) : Math.round(200 + random() * (stress ? 4800 : 2800)))
            : type === 'socket-drop'
              ? Math.round(5 + random() * (stress ? 65 : 45))
              : undefined;
        return {
          kind: type,
          startSeconds: startSec,
          ...(durationSeconds !== undefined ? { durationSeconds } : {}),
          ...(value !== undefined ? { value } : {}),
        };
      };

      const start = 20 + Math.floor(random() * 41);
      const faults = kind === null ? [] : [makeFault(kind, start)];
      if (stress && kind !== null && i % 2 === 1) {
        const secondKind = FAULT_KINDS[(FAULT_KINDS.indexOf(kind) + 1) % FAULT_KINDS.length];
        const overlapStart = Math.min(80, start + Math.floor(random() * 10));
        faults.push(makeFault(secondKind, overlapStart));
      }

      const droneCount = 1 + (i % 8);
      const tags = [];
      if (kind === null) tags.push('healthy');
      if (i % 10 === 0) tags.push('late-subscription', 'extra-fields');
      if (faults.some((f) => f.kind === 'socket-delay' && f.value >= 950 && f.value <= 1050)) tags.push('freshness-boundary');
      if (i > 0 && i % 15 === 0) tags.push('repeat-nondeterminism-probe');

      runs.push({
        id,
        split: splitCfg.name,
        seed,
        droneCount,
        durationSeconds: 120,
        faults,
        drones: buildDrones(droneCount, random, i),
        tags,
      });
    }
  }

  const plan = {
    schemaVersion: PLAN_VERSION,
    rng: 'mulberry32-v1',
    seedDerivation: 'sha256-split-prefixed-32-bits-v2',
    masterSeed,
    runs,
  };
  validatePlan(plan);
  return plan;
}

export function validatePlan(plan) {
  if (!plan || plan.schemaVersion !== PLAN_VERSION) throw new Error('invalid plan schemaVersion');
  if (!Array.isArray(plan.runs) || plan.runs.length !== 200) throw new Error('plan must contain 200 runs');

  const ids = new Set();
  const seedsBySplit = new Map();
  for (const s of SPLITS) {
    const splitRuns = plan.runs.filter((r) => r.split === s.name);
    if (splitRuns.length !== s.count) throw new Error(`split ${s.name} count mismatch`);
    const healthyCount = splitRuns.filter((r) => r.faults.length === 0).length;
    if (healthyCount !== s.healthy) throw new Error(`split ${s.name} healthy count mismatch: ${healthyCount}`);
    seedsBySplit.set(s.name, new Set(splitRuns.map((r) => r.seed)));
  }

  for (const run of plan.runs) {
    if (ids.has(run.id)) throw new Error(`duplicate run id: ${run.id}`);
    ids.add(run.id);
    if (run.droneCount < 1 || run.droneCount > 8) throw new Error(`invalid droneCount in ${run.id}`);
    if (!Array.isArray(run.drones) || run.drones.length !== run.droneCount) throw new Error(`drone config mismatch in ${run.id}`);
    for (const f of run.faults) {
      if (f.startSeconds < 20 || f.startSeconds > 80) throw new Error(`fault start out of range in ${run.id}`);
      if (f.startSeconds + (f.durationSeconds ?? 0) > 110) throw new Error(`clean tail violated in ${run.id}`);
      if (f.kind === 'socket-delay' && (f.value < 200 || f.value > (run.split === 'test-stress' ? 5000 : 3000))) {
        throw new Error(`delay value out of range in ${run.id}`);
      }
      if (f.kind === 'socket-drop' && (f.value < 5 || f.value > (run.split === 'test-stress' ? 70 : 50))) {
        throw new Error(`drop value out of range in ${run.id}`);
      }
    }
  }
  return true;
}
