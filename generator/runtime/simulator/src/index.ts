import { config } from './config.js';
import { createControlServer } from './control-server.js';
import { SourceEvidenceWriter } from './evidence.js';
import { Publisher } from './publisher.js';
import { World } from './world.js';

const evidence = config.evidencePath ? new SourceEvidenceWriter(config.evidencePath) : undefined;
const scenario = config.scenarioJson ? JSON.parse(config.scenarioJson) : undefined;

const world = new World({
  orgId: config.orgId,
  drones: config.drones,
  seed: config.seed,
  speed: config.speed,
  tickMs: config.tickMs,
  home: { latitude: config.homeLat, longitude: config.homeLon },
  homeElevation: config.homeElevation,
  scenario,
  onCommandEvidence: (ev) => {
    evidence?.write({
      schemaVersion: 1,
      kind: 'command_ack',
      tsUtcMs: ev.tsUtcMs,
      monoMs: Math.round(performance.now() * 1000) / 1000,
      runId: config.runId,
      sourceId: config.sourceId,
      deviceId: ev.deviceId,
      commandType: ev.type,
      ok: ev.ok,
      error: ev.error ?? null,
      simTime: ev.simTime,
    });
  },
});

const publisher = new Publisher(config.backendUrl, config.simSharedSecret, {
  runId: config.runId,
  sourceId: config.sourceId,
  evidence,
});
const control = createControlServer(world, () => ({ logLoss: publisher.logLoss }));

control.listen(config.controlPort, () => {
  const address = control.address();
  if (address && typeof address !== 'string') console.log(`GENERATOR_LISTEN_PORT=${address.port}`);
  console.log(`[simulator] control API on :${config.controlPort}`);
});

if (config.autostart) world.start();

const devices = world
  .devices()
  .map((d) => `${d.id} (${d.name})`)
  .join(', ');
console.log(`[simulator] org=${config.orgId} seed=${config.seed} speed=${config.speed}x tick=${config.tickMs}ms running=${world.running}`);
console.log(`[simulator] devices: ${devices}`);

const timer = setInterval(() => {
  const messages = world.step();
  const devices = world.takeDevicesMessage(publisher.takeJustConnected());
  if (devices) messages.push(devices);
  publisher.publish(messages);
}, config.tickMs);

const shutdown = async () => {
  clearInterval(timer);
  await publisher.close();
  control.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
