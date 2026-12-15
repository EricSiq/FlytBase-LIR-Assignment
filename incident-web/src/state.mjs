import {
  PROVISIONAL_THRESHOLDS_MS,
  computeFreshnessState,
} from '../../shared-contracts/src/validate.mjs';

export const computeItemFreshness = computeFreshnessState;
export { PROVISIONAL_THRESHOLDS_MS };

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function createInitialViewState() {
  return {
    joinStatus: 'idle', // idle | joining | joined | closed | error
    connectionStatus: 'disconnected', // connected | reconnecting | disconnected | closed
    incidentId: null,
    title: '',
    participantId: null,
    latestSeq: 0,
    participants: [],
    markers: [],
    error: null,
  };
}

export function applySnapshot(state, snapshot) {
  return {
    ...state,
    joinStatus: snapshot.status === 'closed' ? 'closed' : 'joined',
    incidentId: snapshot.incidentId ?? state.incidentId,
    title: snapshot.title ?? state.title,
    latestSeq: Math.max(state.latestSeq, snapshot.latestSeq ?? 0),
    participants: Array.isArray(snapshot.participants) ? snapshot.participants : state.participants,
    markers: Array.isArray(snapshot.markers) ? snapshot.markers : state.markers,
    error: null,
  };
}

export function applyMarkerEvent(state, marker) {
  if (!marker || state.markers.some((m) => m.eventId === marker.eventId)) return state;
  return {
    ...state,
    latestSeq: Math.max(state.latestSeq, marker.seq ?? 0),
    markers: [...state.markers, marker],
  };
}

/**
 * Renders a small, responsive desktop/mobile participant view with explicit connection & freshness states.
 */
export function renderParticipantView(state, nowUtcMs = Date.now()) {
  const joinDisabled = state.joinStatus === 'joining' || state.joinStatus === 'joined' ? 'disabled' : '';
  const participantItems = state.participants.map((p) => {
    const f = computeItemFreshness({
      lastUpdateUtcMs: p.lastPosition?.receivedAtUtcMs ?? null,
      connectionStatus: state.connectionStatus,
      nowUtcMs,
      uncertainty: p.lastPosition?.uncertainty ?? null,
    });
    const stationaryNote = p.lastPosition?.stationarySinceUtcMs && f.state === 'live'
      ? ` <span class="badge-stationary">stationary-since-${p.lastPosition.stationarySinceUtcMs}</span>`
      : '';
    const uncertaintyNote = f.reason ? ` <span class="uncertainty">(${escapeHtml(f.reason)})</span>` : '';
    return `<li data-participant-id="${escapeHtml(p.participantId)}" data-freshness="${escapeHtml(f.state)}">
      <strong>${escapeHtml(p.name)}</strong>
      <span class="badge badge-${escapeHtml(f.state)}">${escapeHtml(f.state)}</span>${stationaryNote}${uncertaintyNote}
    </li>`;
  }).join('');

  const markerItems = state.markers.map((m) => {
    const f = computeItemFreshness({
      lastUpdateUtcMs: m.receivedAtUtcMs ?? m.createdAtUtcMs ?? null,
      connectionStatus: state.connectionStatus,
      nowUtcMs,
      uncertainty: m.uncertainty ?? null,
    });
    const uncertaintyNote = m.uncertainty ? ` <span class="uncertainty">(${escapeHtml(m.uncertainty)})</span>` : '';
    return `<li data-marker-id="${escapeHtml(m.eventId)}" data-freshness="${escapeHtml(f.state)}">
      <strong>${escapeHtml(m.label)}</strong>
      <span>(${Number(m.geometry?.lat).toFixed(4)}, ${Number(m.geometry?.lon).toFixed(4)})</span>
      <span>by ${escapeHtml(m.actorId)}</span>
      <span class="badge badge-${escapeHtml(f.state)}">${escapeHtml(f.state)}</span>${uncertaintyNote}
    </li>`;
  }).join('');

  return `<main class="lir-shell" data-connection="${escapeHtml(state.connectionStatus)}" data-join-status="${escapeHtml(state.joinStatus)}" data-latest-seq="${Number(state.latestSeq) || 0}">
  <header class="lir-header">
    <h1>${escapeHtml(state.title || 'Live Incident Response')}</h1>
    <span class="conn-badge" data-connection-badge="${escapeHtml(state.connectionStatus)}">${escapeHtml(state.connectionStatus)}</span>
  </header>
  ${state.error ? `<p class="error-banner" role="alert">${escapeHtml(state.error)}</p>` : ''}
  <section class="lir-join">
    <form id="join-form">
      <input name="incidentId" placeholder="Incident ID" value="${escapeHtml(state.incidentId || '')}" />
      <input name="inviteToken" type="password" placeholder="Invite Token" />
      <input name="participantName" placeholder="Your Name" />
      <button type="submit" ${joinDisabled}>Join Incident</button>
    </form>
  </section>
  <div class="lir-grid">
    <section class="lir-panel">
      <h2>Participants</h2>
      <ul id="participant-list">${participantItems || '<li>No participants</li>'}</ul>
    </section>
    <section class="lir-panel">
      <h2>Shared Markers</h2>
      <ul id="marker-list">${markerItems || '<li>No shared markers</li>'}</ul>
    </section>
  </div>
</main>`;
}
