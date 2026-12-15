// Unknown is a dataset observation status, not a sixth product freshness state.
export { LABEL_POLICY_VERSION } from './contracts.mjs';

export function freshness({ available, connected, ageMs, intervalMs, liveThresholdMs = 1000, clockUncertaintyMs = 0 }) {
  if (available === false) return { state: 'unavailable' };
  if (available !== true) return { state: null, reason: 'availability-unknown' };
  if (connected === false) return { state: 'disconnected' };
  if (connected !== true) return { state: null, reason: 'connection-unknown' };
  if (![ageMs, intervalMs, liveThresholdMs, clockUncertaintyMs].every(Number.isFinite) || intervalMs <= 0 || liveThresholdMs < 0 || clockUncertaintyMs < 0) return { state: null, reason: 'insufficient-timing-evidence' };
  if (ageMs + clockUncertaintyMs < 0) return { state: null, reason: 'negative-clock-skew-exceeds-uncertainty' };
  const low = Math.max(0, ageMs - clockUncertaintyMs);
  const high = ageMs + clockUncertaintyMs;
  const classify = age => age > intervalMs * 3 ? 'stale' : age > liveThresholdMs ? 'delayed' : 'live';
  const a = classify(low), b = classify(high);
  return a === b ? { state: a } : { state: null, reason: 'clock-uncertainty-crosses-boundary' };
}
