import { createIncidentServer } from './server.mjs';

// A local-only demonstration: no external endpoints or production environment.
const service = createIncidentServer({ INCIDENT_ENABLE_SYNTHETIC_DRONES: 'true', INCIDENT_ENABLE_SYNTHETIC_VIDEO: 'true' }, { enableDemoJoinPresets: true });
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  try { await service.close(); process.stdout.write('Demo stopped.\n'); process.exitCode = 0; }
  catch { process.stderr.write('Demo cleanup failed.\n'); process.exitCode = 1; }
  process.stdin.pause();
}
process.on('SIGINT', () => { void stop(); });
process.on('SIGTERM', () => { void stop(); });
try {
  const address = await service.start();
  process.stdout.write(`Local demo: http://${address.host}:${address.port}\n`);
  process.stdout.write('Synthetic fleet and prerecorded sample only. See DEMO_RUNBOOK.md to create an incident.\n');
  process.stdout.write('Type quit and press Enter, or press Ctrl+C, to stop.\n');
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (input) => { if (input.trim().toLowerCase() === 'quit') void stop(); });
  process.stdin.resume();
} catch {
  process.stderr.write('Demo could not start. Check local dependencies and port availability.\n');
  await service.close().catch(() => {});
  process.exitCode = 1;
}
