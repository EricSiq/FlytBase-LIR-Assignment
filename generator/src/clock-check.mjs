// Valid for processes on one host sharing the OS wall clock. This measures
// observed wall-vs-monotonic drift, not an absolute UTC synchronization error.
export function measureClockDrift(streams) {
  let maxDriftMs = 0;
  for (const events of streams) {
    const usable = events.filter(e => Number.isFinite(e.tsUtcMs) && Number.isFinite(e.monoMs));
    if (usable.length < 2) return { ok: false, reason: 'insufficient-clock-samples' };
    const first = usable[0];
    for (const e of usable) {
      const drift = Math.abs((e.tsUtcMs - first.tsUtcMs) - (e.monoMs - first.monoMs));
      maxDriftMs = Math.max(maxDriftMs, drift);
    }
  }
  return { ok: true, maxDriftMs, uncertaintyMs: Math.ceil(maxDriftMs + 2), method: 'same-host-wall-monotonic-observed-drift-plus-2ms-v1' };
}
