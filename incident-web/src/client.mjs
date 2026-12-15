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
