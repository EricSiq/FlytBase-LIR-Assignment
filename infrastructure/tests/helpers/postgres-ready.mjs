import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { performance } from 'node:perf_hooks';

const exec = promisify(execFile);

// The image starts a temporary socket-only server during initialization.
// Probe TCP so that only the final server can satisfy readiness.
export async function waitForPostgresContainer(name, { timeoutMs = 45000, probe, delay = sleep, now = () => performance.now() } = {}) {
  const check = probe ?? (() => exec('docker', ['exec', name, 'pg_isready', '-h', '127.0.0.1', '-p', '5432', '-U', 'postgres', '-d', 'postgres'], { timeout: 3000 }));
  const deadline = now() + timeoutMs;
  let lastError;
  while (now() < deadline) {
    try {
      await check();
      return;
    } catch (error) {
      lastError = error;
    }
    const remaining = deadline - now();
    if (remaining > 0) await delay(Math.min(250, remaining));
  }
  throw new Error(`PostgreSQL container ${name} did not accept TCP connections within ${timeoutMs}ms`, { cause: lastError });
}
