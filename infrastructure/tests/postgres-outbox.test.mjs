import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 20000, stdio: ['pipe', 'pipe', 'pipe'] });

test('isolated PostgreSQL outbox preserves atomicity, idempotency and per-incident sequence', { timeout: 60000 }, async () => {
  const name = `lir-outbox-${randomBytes(8).toString('hex')}`;
  let owned = false;
  const sql = (query) => docker('exec', '-i', name, 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At', '-c', query).trim();
  try {
    docker('run', '-d', '--rm', '--name', name, '--network', 'none', '-e', 'POSTGRES_PASSWORD=isolated-test-only', 'postgis/postgis:16-3.4');
    owned = true;
    let ready = false;
    for (let i = 0; i < 60; i++) {
      try {
        const logs = docker('logs', name);
        if (logs.includes('PostgreSQL init process complete')) { docker('exec', name, 'pg_isready', '-U', 'postgres'); ready = true; break; }
      }
      catch { await new Promise((resolve) => setTimeout(resolve, 250)); }
    }
    assert.equal(ready, true, 'isolated database did not become ready');
    const migration = readFileSync(new URL('../postgres/001_demo_outbox.sql', import.meta.url), 'utf8');
    sql(migration);
    sql("INSERT INTO demo_incidents (incident_id) VALUES ('inc-1')");
    sql("BEGIN; SELECT demo_append_event('inc-1','rolled-back','marker_added','{}'); ROLLBACK;");
    assert.equal(sql('SELECT count(*) FROM demo_outbox'), '0');
    assert.equal(sql("SELECT demo_append_event('inc-1','evt-1','marker_added','{}')"), '1');
    assert.equal(sql("SELECT demo_append_event('inc-1','evt-1','marker_added','{}')"), '1');
    assert.throws(() => sql("SELECT demo_append_event('inc-1','evt-1','message_added','{}')"));
    assert.throws(() => sql("SELECT demo_append_event('inc-1','bad','marker_added','{\"token\":\"secret\"}')"));
    const query = (id) => exec('docker', ['exec', name, 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At', '-c', `SELECT demo_append_event('inc-1','${id}','marker_added','{}')`], { timeout: 20000 });
    const concurrent = await Promise.all([query('evt-2'), query('evt-3')]);
    assert.deepEqual(concurrent.map((r) => Number(r.stdout.trim())).sort(), [2, 3]);
    assert.equal(sql('SELECT count(*) FROM demo_events'), '3');
    assert.equal(sql('SELECT count(*) FROM demo_outbox'), '3');
    assert.throws(() => sql("SELECT demo_claim_event('consumer-1','inc-1',1)"));
    sql("BEGIN; SELECT demo_relay_one('inc-1'); ROLLBACK;");
    assert.equal(sql('SELECT count(*) FROM demo_delivery_queue'), '0');
    assert.equal(sql("SELECT demo_relay_one('inc-1')"), '1');
    assert.equal(sql("SELECT demo_relay_one('inc-1')"), '2');
    assert.equal(sql("SELECT demo_relay_one('inc-1')"), '3');
    assert.equal(sql("SELECT demo_relay_one('inc-1') IS NULL"), 't');
    assert.equal(sql('SELECT count(*) FROM demo_delivery_queue'), '3');
    assert.equal(sql("SELECT demo_claim_event('consumer-1','inc-1',1)"), 't');
    assert.equal(sql("SELECT demo_claim_event('consumer-1','inc-1',1)"), 'f');
    sql("BEGIN; SELECT demo_claim_event('consumer-1','inc-1',2); ROLLBACK;");
    assert.equal(sql("SELECT demo_claim_event('consumer-1','inc-1',2)"), 't');
  } finally {
    if (owned) docker('rm', '-f', name);
  }
});
