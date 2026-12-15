import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { CampaignLedger } from '../src/ledger.mjs';
import { runAttempt } from '../src/worker.mjs';
import { finalizeCampaign } from '../src/finalize-campaign.mjs';

const repoRoot = resolve(
  process.env.FLYTBASE_REPO_ROOT ??
    resolve(dirname(fileURLToPath(import.meta.url)), '../runtime'),
);

test('CampaignLedger selects lowest FINALIZED attempt deterministically', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fb-ledger-'));
  try {
    const ledger = new CampaignLedger(join(dir, 'ledger.ndjson'));
    ledger.record({ runId: 'r1', attemptId: 'attempt-001', state: 'INVALID' });
    ledger.record({ runId: 'r1', attemptId: 'attempt-002', state: 'FINALIZED' });
    ledger.record({ runId: 'r1', attemptId: 'attempt-003', state: 'FINALIZED' });
    assert.equal(ledger.acceptedAttempt('r1')?.attemptId, 'attempt-002');
    assert.ok(ledger.finalizedRunIds().has('r1'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('independent runtime runs two workers using OS-assigned ports', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fb-dynamic-'));
  const runtime = resolve(dirname(fileURLToPath(import.meta.url)), '../runtime');
  try {
    const results = await Promise.all([1, 2].map(i => runAttempt({
      repoRoot: runtime, campaignDir: dir, run: { id: `dynamic-${i}`, split: 'train', seed: i, droneCount: 1, durationSeconds: 2, faults: [], drones: [{}] },
      attemptId: 'attempt-001', workerId: `w-${i}`, dynamicPorts: true, drainMs: 1500,
    })));
    for (const result of results) assert.equal(result.status, 'FINALIZED', JSON.stringify(result));
    const ports = results.map(result => JSON.parse(readFileSync(join(result.attemptDir, 'health.ndjson'), 'utf8').split('\n').find(Boolean)));
    assert.notEqual(ports[0].backendPort, ports[1].backendPort);
    assert.notEqual(ports[0].simPort, ports[1].simPort);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('isolated device removal produces observed unavailable state', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fb-removal-'));
  const runtime = resolve(dirname(fileURLToPath(import.meta.url)), '../runtime');
  try {
    const res = await runAttempt({ repoRoot: runtime, campaignDir: dir, attemptId: 'attempt-001', workerId: 'w-removal', dynamicPorts: true, drainMs: 1500,
      run: { id: 'remove-test', split: 'test', seed: 32, droneCount: 2, durationSeconds: 6, faults: [], drones: [{}, {}], scenarioActions: [{ kind: 'remove-drone', deviceId: 'drone-2', atSeconds: 2 }] } });
    assert.equal(res.status, 'FINALIZED', JSON.stringify(res));
    const rows = readFileSync(join(res.attemptDir, 'labels.ndjson'), 'utf8').trim().split('\n').map(JSON.parse);
    assert.ok(rows.some(r => r.kind === 'freshness_label' && r.state === 'unavailable' && r.topic.startsWith('flytbase/drone-2/')));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('isolated worker executes a real end-to-end run, verifies readiness/health/drain, and finalizes checksummed artifacts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fb-worker-e2e-'));
  try {
    const run = {
      id: 'e2e-001',
      split: 'train',
      seed: 42,
      droneCount: 2,
      durationSeconds: 3,
      faults: [{ kind: 'socket-drop', startSeconds: 1, durationSeconds: 1, value: 50 }],
      drones: [
        { initialBattery: 90, heading: 45, cruiseSpeed: 5, scheduledCommands: [{ atSimTime: 0.5, type: 'takeoff' }] },
        { initialBattery: 100, heading: 180, cruiseSpeed: 0, scheduledCommands: [] },
      ],
    };

    const states = [];
    const res = await runAttempt({
      repoRoot,
      campaignDir: dir,
      run,
      attemptId: 'attempt-001',
      workerId: 'w-e2e',
      healthIntervalMs: 1000,
      drainMs: 1500,
      onState: (s) => states.push(s),
    });

    assert.equal(res.status, 'FINALIZED', `Worker failed: ${res.reason}`);
    assert.deepEqual(states, ['STARTING', 'READY', 'RECORDING', 'DRAINING', 'VALIDATING', 'FINALIZED']);

    for (const f of ['source.ndjson', 'backend.ndjson', 'client.ndjson', 'health.ndjson', 'labels.ndjson', 'validation.json', 'manifest.json', 'checksums.sha256']) {
      assert.ok(existsSync(join(res.attemptDir, f)), `missing artifact ${f}`);
    }

    const plan = { schemaVersion: 2, masterSeed: 42, runs: [run] };
    const { writeFileSync } = await import('node:fs');
    writeFileSync(join(dir, 'plan.json'), JSON.stringify(plan));
    const ledger = new CampaignLedger(join(dir, 'ledger.ndjson'));
    ledger.record({ runId: run.id, attemptId: 'attempt-001', state: 'FINALIZED' });

    const dm = finalizeCampaign(dir, { requireFull200: false });
    assert.equal(dm.acceptedCount, 1);
    assert.ok(readFileSync(join(res.attemptDir, 'labels.ndjson'), 'utf8').length > 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
