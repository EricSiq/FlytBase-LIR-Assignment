// Duration is attributed while subscription intent persists, including disconnects.
// The labels are transition records, not independent fixed-interval samples.
export function freshnessDurations(labels, clientEvents, start, end) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) throw new Error('invalid-observation-window');
  const out = {};
  const topics = new Set(labels.filter(x => x.kind === 'freshness_label').map(x => `${x.clientId}\0${x.topic}`));
  for (const key of topics) {
    const [clientId, topic] = key.split('\0');
    const events = [
      ...clientEvents.filter(x => x.clientId === clientId && (x.kind === 'client_connect' || x.kind === 'client_disconnect' || (x.topic === topic && ['client_subscribe', 'client_unsubscribe'].includes(x.kind)))).map(x => ({ ...x, order: 0 })),
      ...labels.filter(x => x.kind === 'freshness_label' && x.clientId === clientId && x.topic === topic).map(x => ({ ...x, order: 1 })),
    ].sort((a,b) => a.tsUtcMs - b.tsUtcMs || a.order - b.order);
    let connected = false, subscribed = false, state = 'unknown', cursor = start;
    const durations = { live: 0, delayed: 0, stale: 0, disconnected: 0, unavailable: 0, unknown: 0 };
    const accumulate = t => { const boundary = Math.min(end, Math.max(start, t)); if (boundary > cursor && subscribed) durations[state === 'unavailable' ? state : connected ? state : 'disconnected'] += boundary - cursor; cursor = Math.max(cursor, boundary); };
    for (const e of events) {
      if (e.tsUtcMs > end) break;
      accumulate(e.tsUtcMs);
      if (e.kind === 'client_connect') connected = true;
      else if (e.kind === 'client_disconnect') connected = false;
      else if (e.kind === 'client_subscribe') subscribed = true;
      else if (e.kind === 'client_unsubscribe') subscribed = false;
      else if (e.kind === 'freshness_label') state = e.state ?? 'unknown';
    }
    accumulate(end);
    out[key] = durations;
  }
  return out;
}
