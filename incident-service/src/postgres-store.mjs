import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { currentRequestTrace } from './request-trace.mjs';
import { startDemoSpan } from './telemetry.mjs';

const worker = fileURLToPath(new URL('./postgres-store-worker.mjs', import.meta.url));

/** Opt-in local synthetic demo store. Synchronous bridge preserves manager rollback semantics. */
export function validateIsolatedPostgresUrl(connectionString) {
  let parsed;
  try { parsed = new URL(connectionString); } catch { throw new Error('invalid-isolated-postgres-url'); }
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname) || !/^\/lir_test_[a-z0-9_]{1,40}$/.test(parsed.pathname) || parsed.search || parsed.hash || ['4000', '4010'].includes(parsed.port)) throw new Error('invalid-isolated-postgres-url');
}

export function createPostgresIncidentStore(connectionString) {
  validateIsolatedPostgresUrl(connectionString);
  let revision = null;
  function call(request) {
    const child = spawnSync(process.execPath, [worker], { input: JSON.stringify(request), encoding: 'utf8', timeout: 6000, maxBuffer: 24_000_000, windowsHide: true, env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', LIR_PG_URL: connectionString } });
    if (child.error || child.status !== 0) throw new Error('postgres-store-failed');
    return JSON.parse(child.stdout);
  }
  return {
    loadAll() { const value = call({ op: 'init' }); revision = value.revision; return value.state; },
    saveAll(state) { if (revision === null) throw new Error('postgres-store-not-initialized'); const parent = currentRequestTrace(); const span = startDemoSpan('incident.persist', parent); try { revision = call({ op: 'save', revision, state, traceparent: parent }).revision; } finally { span.end(); } },
  };
}
