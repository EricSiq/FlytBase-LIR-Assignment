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

/** Fetches owner-authorized synthetic testing findings for one incident. */
export async function fetchIncidentFindings(baseUrl, { incidentId, token }) {
  const res = await fetch(`${baseUrl}/v1/incidents/${encodeURIComponent(incidentId)}/findings`, {
    headers: { authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || `findings-failed-${res.status}`);
  return body;
}

/** Fetches owner-authorized, SHA-256-reverified synthetic evidence bytes for one finding reference. */
export async function fetchFindingEvidence(baseUrl, { incidentId, token, findingId, refId }) {
  const res = await fetch(
    `${baseUrl}/v1/incidents/${encodeURIComponent(incidentId)}/findings/${encodeURIComponent(findingId)}/evidence/${encodeURIComponent(refId)}`,
    {
      headers: { authorization: `Bearer ${token}` },
      cache: 'no-store',
    },
  );
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || `evidence-failed-${res.status}`);
  return body;
}

/** Records a non-destructive owner review annotation on an existing synthetic finding. */
export async function fetchToyAdvisory(baseUrl, { incidentId, token }) {
  const res = await fetch(`${baseUrl}/v1/incidents/${encodeURIComponent(incidentId)}/toy-advisory`, { headers: { authorization: `Bearer ${token}` }, cache: 'no-store' });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || 'toy-advisory-unavailable');
  return body;
}

export async function fetchEvidenceAdvisory(baseUrl, { incidentId, token, findingId, refId }) {
  const res = await fetch(`${baseUrl}/v1/incidents/${encodeURIComponent(incidentId)}/findings/${encodeURIComponent(findingId)}/evidence/${encodeURIComponent(refId)}/advisory`, { headers: { authorization: `Bearer ${token}` }, cache: 'no-store' });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || 'advisory-unavailable');
  return body;
}

export async function requestSyntheticReplay(baseUrl, { incidentId, token, action, speed }) {
  const response = await fetch(`${baseUrl}/v1/incidents/${encodeURIComponent(incidentId)}/synthetic-replay`, action
    ? { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(action === 'speed' ? { action, speed } : { action }), cache: 'no-store' }
    : { headers: { authorization: `Bearer ${token}` }, cache: 'no-store' });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'synthetic-replay-unavailable');
  return body;
}

export async function fetchAuditStreamStatus(baseUrl, { incidentId, token }) {
  const response = await fetch(`${baseUrl}/v1/incidents/${encodeURIComponent(incidentId)}/audit-stream-status`, { headers: { authorization: `Bearer ${token}` }, cache: 'no-store' });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'audit-status-unavailable');
  return body;
}

export async function createPositionReceiptWindow(baseUrl, { incidentId, token, participantId }) {
  const response = await fetch(`${baseUrl}/v1/incidents/${encodeURIComponent(incidentId)}/observation-windows`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ participantId, topic: 'position' }), cache: 'no-store' });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'observation-unavailable');
  return body;
}

export async function fetchPositionReceiptAdvisory(baseUrl, { incidentId, token, evidenceId }) {
  const response = await fetch(`${baseUrl}/v1/incidents/${encodeURIComponent(incidentId)}/observation-windows/${encodeURIComponent(evidenceId)}/advisory`, { headers: { authorization: `Bearer ${token}` }, cache: 'no-store' });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'advisory-unavailable');
  return body;
}

export async function submitFindingReview(baseUrl, { incidentId, token, findingId, disposition, note, reviewerLabel, clientReviewId }) {
  const res = await fetch(
    `${baseUrl}/v1/incidents/${encodeURIComponent(incidentId)}/findings/${encodeURIComponent(findingId)}/review`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ disposition, note, reviewerLabel, clientReviewId }),
    },
  );
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || `review-failed-${res.status}`);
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

export async function sendMessage(baseUrl, { incidentId, token, body, audience = 'all', urgency = 'normal', clientEventId }) {
  const res = await fetch(`${baseUrl}/v1/incidents/${encodeURIComponent(incidentId)}/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ body, audience, urgency, sourceTimestampUtcMs: Date.now(), clientEventId }),
  });
  const payload = await res.json();
  if (!res.ok) throw new Error(payload.error || `message-failed-${res.status}`);
  return payload;
}

/** Records that this client received and parsed a message; it is not a read acknowledgement. */
export async function acknowledgeMessage(baseUrl, { incidentId, token, messageId }) {
  const res = await fetch(`${baseUrl}/v1/incidents/${encodeURIComponent(incidentId)}/messages/${encodeURIComponent(messageId)}/receipt`, {
    method: 'POST', headers: { authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`receipt-failed-${res.status}`);
  return res.json();
}

/** Explicit participant acknowledgement; does not imply comprehension or action. */
export async function confirmMessage(baseUrl, { incidentId, token, messageId }) {
  const res = await fetch(`${baseUrl}/v1/incidents/${encodeURIComponent(incidentId)}/messages/${encodeURIComponent(messageId)}/acknowledgement`, {
    method: 'POST', headers: { authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`acknowledgement-failed-${res.status}`);
  return res.json();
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

export async function fetchEvaluationStatus(baseUrl, { incidentId, token }) {
  const response = await fetch(`${baseUrl}/v1/incidents/${encodeURIComponent(incidentId)}/evaluation-status`, { headers: { authorization: `Bearer ${token}` }, cache: 'no-store' });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'evaluation-status-unavailable');
  return body;
}
