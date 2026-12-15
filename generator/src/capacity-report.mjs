import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

function percentile(values, q) {
  if (!values.length) return null;
  values.sort((a, b) => a - b);
  return values[Math.min(values.length - 1, Math.ceil(values.length * q) - 1)];
}
export function capacityReport(dir, elapsedMs, hostTelemetry = null) {
  const manifest = JSON.parse(readFileSync(join(dir, 'dataset-manifest.json'), 'utf8'));
  const latency = [];
  let unknown = 0, labels = 0;
  const clocks = [];
  for (const item of manifest.accepted) {
    const attempt = join(dir, 'runs', item.runId, item.attemptId);
    const runManifest = JSON.parse(readFileSync(join(attempt, 'manifest.json'), 'utf8'));
    clocks.push(runManifest.clock?.uncertaintyMs ?? null);
    for (const line of readFileSync(join(attempt, 'labels.ndjson'), 'utf8').split('\n').filter(Boolean)) {
      const row = JSON.parse(line);
      if (row.kind !== 'delivery_label') continue;
      labels++;
      if (row.outcome === 'unknown') unknown++;
      if (Number.isFinite(row.latencyMs)) latency.push(row.latencyMs);
    }
  }
  const report = {
    elapsedMs,
    acceptedRuns: manifest.acceptedCount,
    missingRuns: manifest.missingCount,
    deliveryLabels: labels,
    unknownRate: labels ? unknown / labels : null,
    latencyMs: { p50: percentile(latency, .5), p95: percentile(latency, .95), p99: percentile(latency, .99) },
    clockUncertaintyMs: clocks,
    hostTelemetry,
  };
  writeFileSync(join(dir, 'capacity-report.json'), `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  return report;
}
