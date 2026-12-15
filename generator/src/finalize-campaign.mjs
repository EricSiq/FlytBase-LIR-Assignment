import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LABEL_POLICY_VERSION, SCHEMA_VERSION } from './contracts.mjs';
import { CampaignLedger } from './ledger.mjs';
import { validatePlan } from './planner.mjs';

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

export function verifyAttemptChecksums(attemptDir) {
  const lines = readFileSync(join(attemptDir, 'checksums.sha256'), 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean);
  for (const line of lines) {
    const [expected, file] = line.split(/\s{2}/);
    const actual = sha256File(join(attemptDir, file));
    if (actual !== expected) throw new Error(`Checksum mismatch in ${attemptDir}/${file}`);
  }
}

export function finalizeCampaign(campaignDir, { requireFull200 = true } = {}) {
  const plan = JSON.parse(readFileSync(join(campaignDir, 'plan.json'), 'utf8'));
  if (requireFull200) validatePlan(plan);

  const ledger = new CampaignLedger(join(campaignDir, 'ledger.ndjson'));
  const accepted = [];
  const missing = [];

  for (const run of plan.runs) {
    const win = ledger.acceptedAttempt(run.id);
    if (!win) {
      missing.push(run.id);
      continue;
    }
    const attemptDir = join(campaignDir, 'runs', run.id, win.attemptId);
    verifyAttemptChecksums(attemptDir);
    const validation = JSON.parse(readFileSync(join(attemptDir, 'validation.json'), 'utf8'));
    if (!validation.valid) throw new Error(`Accepted attempt ${run.id}/${win.attemptId} marked invalid`);
    const attemptManifest = JSON.parse(readFileSync(join(attemptDir, 'manifest.json'), 'utf8'));
    if (attemptManifest.labelPolicyVersion !== LABEL_POLICY_VERSION) throw new Error(`Accepted attempt ${run.id}/${win.attemptId} uses label policy ${attemptManifest.labelPolicyVersion}; expected ${LABEL_POLICY_VERSION}`);

    accepted.push({
      runId: run.id,
      split: run.split,
      attemptId: win.attemptId,
      checksumsSha256: sha256File(join(attemptDir, 'checksums.sha256')),
      counts: validation.counts,
      outcomes: validation.outcomes,
    });
  }

  if (requireFull200 && missing.length > 0) {
    throw new Error(`Campaign incomplete: ${missing.length} runs missing FINALIZED attempts`);
  }

  const splitCounts = {};
  const outcomeCounts = {};
  const faultCounts = {};
  for (const entry of accepted) {
    splitCounts[entry.split] = (splitCounts[entry.split] ?? 0) + 1;
    for (const [name, count] of Object.entries(entry.outcomes ?? {})) outcomeCounts[name] = (outcomeCounts[name] ?? 0) + count;
    for (const fault of plan.runs.find(r => r.id === entry.runId).faults ?? []) faultCounts[fault.kind] = (faultCounts[fault.kind] ?? 0) + 1;
  }
  if (requireFull200) for (const [split, expected] of Object.entries({ train: 120, validation: 40, 'test-in-range': 20, 'test-stress': 20 })) {
    if (splitCounts[split] !== expected) throw new Error(`accepted split ${split} count mismatch`);
  }

  const datasetManifest = {
    schemaVersion: SCHEMA_VERSION,
    labelPolicyVersion: LABEL_POLICY_VERSION,
    createdAtUtc: new Date().toISOString(),
    masterSeed: plan.masterSeed,
    acceptedCount: accepted.length,
    missingCount: missing.length,
    splitCounts,
    faultCounts,
    outcomeCounts,
    accepted,
  };
  writeFileSync(join(campaignDir, 'dataset-manifest.json'), `${JSON.stringify(datasetManifest, null, 2)}\n`, {
    mode: 0o600,
  });
  return datasetManifest;
}
