// Independent point-in-time reference. No production labeler imports.
export function referenceAt(events, topic, at, uncertainty = 0) {
  let connected = false, available = true, latest = null, inventory = null;
  const id = topic.split('/')[1];
  for (const e of [...events].sort((a, b) => a.tsUtcMs - b.tsUtcMs)) {
    if (e.tsUtcMs > at) break;
    if (e.kind === 'client_connect') connected = true;
    else if (e.kind === 'client_disconnect') connected = false;
    else if (e.kind === 'client_receive' && e.topic === 'devices' && Array.isArray(e.payload) && e.identity) {
      const n = e.identity;
      if (inventory && n.sourceId === inventory.sourceId && (n.sourceEpoch < inventory.sourceEpoch || n.sourceEpoch === inventory.sourceEpoch && n.sequence <= inventory.sequence)) continue;
      inventory = n;
      const present = e.payload.some(x => x?.id === id);
      if (!present) { available = false; latest = null; }
      else if (!available) { available = true; latest = null; }
    } else if (e.kind === 'client_receive' && e.topic === topic && available) {
      const stamp = e.identity?.sourceTsUtcMs ?? e.tsUtcMs;
      latest = latest === null ? stamp : Math.max(latest, stamp);
    }
  }
  if (!available) return 'unavailable';
  if (!connected) return 'disconnected';
  if (latest === null) return null;
  const age = at - latest;
  if (age + uncertainty < 0) return null;
  const min = Math.max(0, age - uncertainty), max = age + uncertainty;
  const state = x => x > 3000 ? 'stale' : x > 1000 ? 'delayed' : 'live';
  return state(min) === state(max) ? state(min) : null;
}
