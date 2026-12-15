import { World } from '../../generator/runtime/simulator/src/world.js';

const sourceId = process.argv[2];
if (!/^[a-zA-Z0-9-]{1,80}$/.test(sourceId ?? '')) process.exit(2);
const world = new World({ orgId: 'flytbase', drones: 2, seed: 42, speed: 1, tickMs: 500,
  home: { latitude: 18.5613, longitude: 73.6944 }, homeElevation: 560,
  scenario: { drones: [{ scheduledCommands: [{ atSimTime: 1, type: 'takeoff' }] }, {}] } });
world.start();
const seq = new Map<string, number>();
const timer = setInterval(() => {
  for (const message of world.step()) {
    const match = /^flytbase\/(drone-[1-8])\/telemetry\/(global_position|battery|flight_status)$/.exec(message.topic);
    if (!match) continue;
    const key = `${match[1]}/${match[2]}`;
    const sequence = (seq.get(key) ?? 0) + 1;
    seq.set(key, sequence);
    process.stdout.write(`${JSON.stringify({ schemaVersion: 1, sourceId, sourceEpoch: 0, deviceId: match[1], attribute: match[2], sequence, sourceTsUtcMs: Date.now(), payload: message.payload })}\n`);
  }
}, 500);
process.on('SIGTERM', () => { clearInterval(timer); process.exit(0); });
