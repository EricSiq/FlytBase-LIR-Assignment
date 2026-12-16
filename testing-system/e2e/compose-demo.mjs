import { randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

// Each invocation owns only its randomly named Compose project and ephemeral database.
const project = `lir-demo-${randomBytes(8).toString('hex')}`;
const composeFile = fileURLToPath(new URL('../../infrastructure/compose.demo.yml', import.meta.url));
const demoFile = fileURLToPath(new URL('./defect-investigator-demo.mjs', import.meta.url));
async function reservePort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}
const pgPort = await reservePort();
let kafkaPort = await reservePort();
while (kafkaPort === pgPort) kafkaPort = await reservePort();
const env = { ...process.env, LIR_PG_PORT: String(pgPort), LIR_KAFKA_PORT: String(kafkaPort) };
const args = ['compose', '-p', project, '-f', composeFile];
let attempted = false;
try {
  attempted = true;
  const up = spawnSync('docker', [...args, 'up', '-d', '--wait', '--wait-timeout', '180'], { env, stdio: 'inherit', timeout: 200000, windowsHide: true });
  if (up.error || up.status !== 0) throw new Error('compose-start-failed');
  const childEnv = { ...env, LIR_COMPOSE_DEMO: '1', LIR_COMPOSE_STORE_MODE: process.argv.includes('--async-store') ? 'postgres-async' : 'postgres', INCIDENT_PG_URL: `postgres://postgres:isolated-demo-only@127.0.0.1:${pgPort}/lir_test_compose`, INCIDENT_KAFKA_BROKER: `127.0.0.1:${kafkaPort}` };
  const child = spawn(process.execPath, [demoFile, ...(process.argv.includes('--serve') ? ['--serve'] : []), ...(process.argv.includes('--with-drones') ? ['--with-drones'] : [])], { env: childEnv, stdio: ['inherit', 'inherit', 'inherit', 'ipc'], windowsHide: true });
  let stopTimer;
  const forward = () => {
    if (!child.connected || stopTimer) return;
    child.send({ type: 'shutdown' }, (error) => { if (error) child.kill(); });
    stopTimer = setTimeout(() => child.kill(), 30000);
    stopTimer.unref();
  };
  process.once('SIGINT', forward);
  process.once('SIGTERM', forward);
  const onMessage = (message) => { if (message?.type === 'shutdown') forward(); };
  process.on('message', onMessage);
  const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', (status) => resolve(status)); });
  clearTimeout(stopTimer);
  process.removeListener('SIGINT', forward);
  process.removeListener('SIGTERM', forward);
  process.removeListener('message', onMessage);
  if (code !== 0) process.exitCode = 1;
} catch (error) {
  console.error(`Isolated Compose demo failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  if (attempted) {
    const down = spawnSync('docker', [...args, 'down', '--volumes', '--remove-orphans'], { env, stdio: 'inherit', timeout: 60000, windowsHide: true });
    if (down.error || down.status !== 0) { console.error(`Cleanup failed for owned Compose project ${project}.`); process.exitCode = 1; }
  }
}
