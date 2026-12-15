/**
 * Minimal fetch/SSE client for the isolated two-participant vertical slice.
 */
export async function joinIncident(baseUrl, { incidentId, inviteToken, participantName }) {
  const res = await fetch(`${baseUrl}/v1/incidents/${encodeURIComponent(incidentId)}/join`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ inviteToken, participantName }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || `join-failed-${res.status}`);
  return body;
}

export async function fetchIncidentState(baseUrl, { incidentId, token, sinceSeq = 0 }) {
  const res = await fetch(`${baseUrl}/v1/incidents/${encodeURIComponent(incidentId)}?sinceSeq=${sinceSeq}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || `fetch-failed-${res.status}`);
  return body;
}

export async function fetchIncidentHistory(baseUrl, { incidentId, token, sinceSeq = 0, limit = 100 }) {
  const res = await fetch(`${baseUrl}/v1/incidents/${encodeURIComponent(incidentId)}/history?sinceSeq=${sinceSeq}&limit=${limit}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || `history-failed-${res.status}`);
  return body;
}

export async function postSharedMarker(baseUrl, { incidentId, token, label, lat, lon, clientEventId }) {
  const res = await fetch(`${baseUrl}/v1/incidents/${encodeURIComponent(incidentId)}/markers`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ label, lat, lon, sourceTimestampUtcMs: Date.now(), clientEventId }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || `marker-failed-${res.status}`);
  return body;
}

/**
 * Connects to the authenticated SSE stream using fetch streaming and dispatches parsed events.
 */
export async function connectIncidentStream(
  baseUrl,
  { incidentId, token, sinceSeq = 0, signal, onOpen, onEvent, onError },
) {
  try {
    const res = await fetch(
      `${baseUrl}/v1/incidents/${encodeURIComponent(incidentId)}/stream?sinceSeq=${encodeURIComponent(sinceSeq)}`,
      { headers: { authorization: `Bearer ${token}` }, signal },
    );
    if (!res.ok || !res.body) throw new Error(`stream-failed-${res.status}`);
    onOpen?.();

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replaceAll('\r\n', '\n');
      let sepIdx;
      while ((sepIdx = buffer.indexOf('\n\n')) !== -1) {
        const frame = buffer.slice(0, sepIdx);
        buffer = buffer.slice(sepIdx + 2);
        let eventName = 'message';
        const dataLines = [];
        for (const line of frame.split('\n')) {
          if (line.startsWith('event:')) eventName = line.slice(6).trim();
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
        }
        if (dataLines.length > 0) {
          onEvent?.(eventName, JSON.parse(dataLines.join('\n')));
        }
      }
    }
    if (!signal?.aborted) onError?.(new Error('stream-ended'));
  } catch (err) {
    if (!signal?.aborted) onError?.(err);
  }
}
