import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LABEL_POLICY_VERSION } from './contracts.mjs';
import { verifyAttemptChecksums } from './finalize-campaign.mjs';
import { readNdjson, reconcileStreams } from './reconciler.mjs';
import { freshnessDurations } from './freshness-duration.mjs';

export function isStress(faults) {
  if (faults.some(f => f.kind === 'socket-delay' && f.value > 3000 || f.kind === 'socket-drop' && f.value > 50)) return true;
  for (let i = 0; i < faults.length; i++) for (let j = i + 1; j < faults.length; j++) {
    const a = faults[i], b = faults[j];
    const ae = a.startSeconds + (a.durationSeconds ?? 0), be = b.startSeconds + (b.durationSeconds ?? 0);
    if (a.durationSeconds == null && b.durationSeconds == null) continue;
    // The worker executes equal-time actions in array order. An instantaneous
    // event listed first has happened before the timed fault is applied.
    if (a.durationSeconds == null && a.startSeconds > b.startSeconds && a.startSeconds < be) return true;
    if (b.durationSeconds == null && b.startSeconds >= a.startSeconds && b.startSeconds < ae) return true;
    if (a.durationSeconds != null && b.durationSeconds != null && Math.max(a.startSeconds, b.startSeconds) < Math.min(ae, be)) return true;
  }
  return false;
}

export function deriveV4(root) {
  const parent = join(root, 'output');
  const names = ['campaign-42', 'campaign-42-stress-ext', 'campaign-42-stress-supplement', 'campaign-42-stress-supplement-2'];
  const hash = b => createHash('sha256').update(b).digest('hex');
  const fileHash = p => hash(readFileSync(p));
  const inputs = names.map(name => {
    const dir = join(parent, name), bytes = readFileSync(join(dir, 'dataset-manifest.json'));
    const planBytes = readFileSync(join(dir, 'plan.json'));
    return { name, dir, sha256: hash(bytes), planSha256: hash(planBytes), manifest: JSON.parse(bytes), plan: JSON.parse(planBytes) };
  });
  for (let i = 0; i < inputs.length; i++) {
    const expected = [200, 14, 1, 1][i], m = inputs[i].manifest;
    if (m.acceptedCount !== expected || m.missingCount !== 0 || m.accepted.length !== expected) throw new Error(`incomplete-input:${inputs[i].name}`);
  }
  const suffix = randomUUID(), stage = join(parent, `campaign-42-v4-${suffix}.partial`), dest = stage.slice(0, -8);
  const codeFiles = ['src/reconciler.mjs', 'src/freshness.mjs', 'src/freshness-duration.mjs', 'src/contracts.mjs', 'src/derive-v4.mjs'];
  const codeHashes = Object.fromEntries(codeFiles.map(p => [p, fileHash(join(root, p))]));
  mkdirSync(stage);
  const ids = new Set(), seeds = new Set(), runs = [], evaluation = [], totals = {}, durationBreakdown = {}, faultDurationBreakdown = {};
  for (const input of inputs) for (const accepted of input.manifest.accepted) {
    if (!/^[a-z0-9-]+$/.test(accepted.runId) || !/^attempt-\d+$/.test(accepted.attemptId)) throw new Error('unsafe-run-identity');
    const run = input.plan.runs.find(r => r.id === accepted.runId);
    if (!run || ids.has(run.id) || seeds.has(run.seed)) throw new Error(`identity-or-seed-collision:${accepted.runId}`);
    ids.add(run.id); seeds.add(run.seed);
    const dir = join(input.dir, 'runs', accepted.runId, accepted.attemptId);
    if (fileHash(join(dir, 'checksums.sha256')) !== accepted.checksumsSha256) throw new Error(`source-checksum-manifest:${run.id}`);
    verifyAttemptChecksums(dir);
    const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    if (!m.clock?.ok || !Number.isFinite(m.clock.uncertaintyMs)) throw new Error(`missing-clock-evidence:${run.id}`);
    const sourceEvents = readNdjson(join(dir, 'source.ndjson')), backendEvents = readNdjson(join(dir, 'backend.ndjson')), clientEvents = readNdjson(join(dir, 'client.ndjson'));
    const observedFaults = backendEvents.filter(e => e.kind === 'fault_event' && e.event === 'applied').map(e => ({ kind: e.faultKind, startSeconds: e.tsUtcMs / 1000, ...(Number.isFinite(e.until) ? { durationSeconds: Math.max(0, (e.until - e.tsUtcMs) / 1000) } : {}), value: e.value }));
    const plannedStress = isStress(run.faults);
    const observedStress = isStress(observedFaults);
    if ((input.name !== 'campaign-42' || run.split === 'test-stress' && plannedStress) && !observedStress) throw new Error(`stress-not-confirmed-by-fault-events:${run.id}`);
    const { deliveryLabels, freshnessLabels } = reconcileStreams({ sourceEvents, backendEvents, clientEvents, recordingEndUtcMs: m.recordingEndUtcMs, drainEndUtcMs: m.drainEndUtcMs, clockUncertaintyMs: m.clock.uncertaintyMs });
    const split = input.name !== 'campaign-42' || run.split === 'test-stress' && plannedStress && observedStress ? 'test-stress-stronger' : run.split === 'test-stress' ? (run.faults.length ? 'test-stress-in-range' : 'test-stress-controls') : run.split;
    const aggregate = totals[split] ??= { runs: 0, outcomes: {}, unknownReasons: {}, freshnessDurationMs: {} };
    aggregate.runs++;
    for (const row of deliveryLabels) {
      aggregate.outcomes[row.outcome] = (aggregate.outcomes[row.outcome] ?? 0) + 1;
      if (row.outcome === 'unknown') aggregate.unknownReasons[row.reason] = (aggregate.unknownReasons[row.reason] ?? 0) + 1;
    }
    const durations = freshnessDurations(freshnessLabels, clientEvents, m.recordingStartUtcMs, m.recordingEndUtcMs);
    for (const [key, values] of Object.entries(durations)) {
      const topic = key.split('\0')[1], attr = topic === 'devices' ? 'devices' : topic.split('/').at(-1);
      const group = `${split}|${attr}|drones=${run.droneCount}`;
      const breakdown = durationBreakdown[group] ??= {};
      for (const [state, ms] of Object.entries(values)) {
        aggregate.freshnessDurationMs[state] = (aggregate.freshnessDurationMs[state] ?? 0) + ms;
        breakdown[state] = (breakdown[state] ?? 0) + ms;
        for (const kind of new Set(run.faults.map(f => f.kind).concat(run.faults.length ? [] : ['none']))) {
          const fg = faultDurationBreakdown[`${split}|${kind}`] ??= {};
          fg[state] = (fg[state] ?? 0) + ms;
        }
      }
    }
    const data = [...deliveryLabels, ...freshnessLabels].map(x => JSON.stringify(x)).join('\n') + '\n';
    const filename = `${run.id}.ndjson`;
    writeFileSync(join(stage, filename), data, { flag: 'wx', mode: 0o600 });
    runs.push({ runId: run.id, split, source: input.name, sourceAttempt: accepted.attemptId, sourceChecksumsSha256: accepted.checksumsSha256, labelsFile: filename, labelsSha256: hash(data), droneCount: run.droneCount, clockUncertaintyMs: m.clock.uncertaintyMs, durationByClientTopicMs: durations });
    evaluation.push({ runId: run.id, seed: run.seed, faultSchedule: run.faults, scenarioActions: run.scenarioActions ?? [] });
    if (runs.length % 25 === 0) console.log(`Derived ${runs.length}/216 runs`);
  }
  if (totals['test-stress-stronger']?.runs !== 20) throw new Error('stress-coverage-not-20');
  const evalBytes = JSON.stringify({ visibility: 'evaluation-only-do-not-provide-to-verdict-component', records: evaluation, faultDurationBreakdown }, null, 2) + '\n';
  writeFileSync(join(stage, 'evaluation-private.json'), evalBytes, { flag: 'wx', mode: 0o600 });
  const result = { schemaVersion: 1, labelPolicyVersion: LABEL_POLICY_VERSION, createdAtUtc: new Date().toISOString(), status: 'research-only-not-release-approved', sources: inputs.map(x => ({ name: x.name, manifestSha256: x.sha256, planSha256: x.planSha256 })), codeHashes, totals, durationBreakdown, runs, evaluationMetadataSha256: hash(evalBytes), limitations: ['No independent human review has been recorded.', 'Original run generator code versions are not fully attributable.', 'Clock uncertainty is an observed estimate, not a demonstrated hard bound.', 'Scenario-family isolation cannot be proven for the original campaign.', 'Video and browser behavior are not represented by telemetry labels.', 'Evaluation metadata is separated by file, but access isolation from an agent is not enforced.'] };
  writeFileSync(join(stage, 'manifest.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  renameSync(stage, dest);
  return { output: dest, totals };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) console.log(JSON.stringify(deriveV4(resolve(dirname(fileURLToPath(import.meta.url)), '..')), null, 2));
