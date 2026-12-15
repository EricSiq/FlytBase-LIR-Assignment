import {
  MAP_CONTRACT_V1,
  PROVISIONAL_THRESHOLDS_MS,
  computeFreshnessState,
} from '../../shared-contracts/src/validate.mjs';

export const computeItemFreshness = computeFreshnessState;
export { MAP_CONTRACT_V1, PROVISIONAL_THRESHOLDS_MS };

/** Synthetic source and service share a local wall clock; viewer clock is provisional. */
export function computeSyntheticTopicFreshness(topic, connectionStatus, nowUtcMs) {
  if (connectionStatus !== 'connected') return computeItemFreshness({ connectionStatus, nowUtcMs });
  if (!topic) return { state: 'unavailable', reason: 'no-update-recorded' };
  const { sourceTsUtcMs, observedAtUtcMs } = topic;
  if (!Number.isSafeInteger(sourceTsUtcMs) || sourceTsUtcMs < 0
    || !Number.isSafeInteger(observedAtUtcMs) || observedAtUtcMs < 0
    || sourceTsUtcMs > observedAtUtcMs || observedAtUtcMs > nowUtcMs) {
    return { state: 'unknown', reason: 'clock-or-timestamp-uncertain' };
  }
  return computeItemFreshness({ lastUpdateUtcMs: sourceTsUtcMs, connectionStatus, nowUtcMs });
}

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
    snapshotCount: 0,
    participants: [],
    droneTelemetry: null,
    selectedDroneId: null,
    markers: [],
    messages: [],
    markerDraft: { label: '', lat: '', lon: '', requestId: null },
    markerSending: false,
    markerStatus: '',
    messageDraft: { body: '', audience: 'all', urgency: 'normal' },
    messageSending: false,
    messageStatus: '',
    historyEvents: [],
    historyCursor: 0,
    historyHasMore: null,
    historyStatus: 'idle',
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
    snapshotCount: (state.snapshotCount ?? 0) + 1,
    participants: Array.isArray(snapshot.participants) ? snapshot.participants : state.participants,
    droneTelemetry: Object.hasOwn(snapshot, 'droneTelemetry') ? snapshot.droneTelemetry : state.droneTelemetry,
    markers: Array.isArray(snapshot.markers) ? snapshot.markers : state.markers,
    messages: Array.isArray(snapshot.messages) ? snapshot.messages : state.messages,
    error: null,
  };
}

/** Adds one server-authorized page without skipping or rewriting previously displayed events. */
export function applyHistoryPage(state, page) {
  if (!page || page.incidentId !== state.incidentId || page.readOnly !== true || !Array.isArray(page.events)
    || typeof page.hasMore !== 'boolean') throw new Error('invalid-history-page');
  let cursor = state.historyCursor;
  for (const event of page.events) {
    if (!event || event.incidentId !== state.incidentId) throw new Error('invalid-history-scope');
    if (!Number.isSafeInteger(event.seq) || event.seq <= cursor) throw new Error('invalid-history-order');
    cursor = event.seq;
  }
  if (page.hasMore && page.events.length === 0) throw new Error('invalid-history-page');
  return { ...state, historyEvents: [...state.historyEvents, ...page.events], historyCursor: cursor,
    historyHasMore: page.hasMore, historyStatus: 'ready' };
}

export function applyMarkerEvent(state, marker) {
  if (!marker || state.markers.some((m) => m.eventId === marker.eventId)) return state;
  return {
    ...state,
    latestSeq: Math.max(state.latestSeq, marker.seq ?? 0),
    markers: [...state.markers, marker],
  };
}

export function applyMessageEvent(state, message) {
  if (!message || (state.messages ?? []).some((m) => m.eventId === message.eventId)) return state;
  return {
    ...state,
    latestSeq: Math.max(state.latestSeq, message.seq ?? 0),
    messages: [...(state.messages ?? []), message],
  };
}

export function applyMessageReceipt(state, receipt) {
  if (!receipt || typeof receipt.messageId !== 'string' || typeof receipt.recipientId !== 'string') return state;
  return {
    ...state,
    latestSeq: Math.max(state.latestSeq, receipt.seq ?? 0),
    messages: state.messages.map((m) => m.eventId === receipt.messageId && m.actorId === state.participantId && m.delivery?.recipientIds?.includes(receipt.recipientId)
      ? { ...m, delivery: { ...m.delivery, received: { ...m.delivery.received, [receipt.recipientId]: receipt.receivedAtUtcMs } } }
      : m),
  };
}

export function applyMessageAcknowledgement(state, ack) {
  if (!ack || typeof ack.messageId !== 'string' || typeof ack.recipientId !== 'string') return state;
  return {
    ...state,
    latestSeq: Math.max(state.latestSeq, ack.seq ?? 0),
    messages: state.messages.map((m) => {
      if (m.eventId !== ack.messageId) return m;
      if (m.actorId === state.participantId && m.delivery?.recipientIds?.includes(ack.recipientId)) {
        return { ...m, delivery: { ...m.delivery, acknowledged: { ...m.delivery.acknowledged, [ack.recipientId]: ack.receivedAtUtcMs } } };
      }
      return ack.recipientId === state.participantId ? { ...m, acknowledgedByYou: true } : m;
    }),
  };
}

/** Presentation only: caller supplies messages already authorized by the service. */
export function prioritizeAuthorizedMessages(messages, participantId) {
  const priority = (message) => {
    if (typeof participantId === 'string' && message.actorId !== participantId
      && Array.isArray(message.audience) && message.audience.includes(participantId)) return 0;
    if (message.audience === 'all' && message.urgency === 'urgent') return 1;
    return 2;
  };
  return (Array.isArray(messages) ? messages : []).map((message, index) => ({ message, index }))
    .sort((a, b) => priority(a.message) - priority(b.message)
      || (Number.isSafeInteger(b.message.seq) ? b.message.seq : -1) - (Number.isSafeInteger(a.message.seq) ? a.message.seq : -1)
      || a.index - b.index)
    .map(({ message }) => ({ message, relevance: ['Addressed to you', 'Urgent incident-wide', 'Other authorized update'][priority(message)] }));
}

function safeUtcLabel(timestamp) {
  if (!Number.isSafeInteger(timestamp) || timestamp < 0 || timestamp > 8640000000000000) return 'time unknown';
  return new Date(timestamp).toISOString();
}

/** Deterministic summary over the already-authorized snapshot; not a complete history. */
export function renderIncidentBriefing(state, nowUtcMs) {
  if (state.joinStatus !== 'joined') return '';
  const newest = (items) => [...items].sort((a, b) => (Number.isSafeInteger(b.seq) ? b.seq : -1) - (Number.isSafeInteger(a.seq) ? a.seq : -1));
  const markers = newest(state.markers ?? []).slice(0, 3);
  const urgent = newest((state.messages ?? []).filter((m) => m.urgency === 'urgent')).slice(0, 3);
  const markerRows = markers.map((m) => {
    const freshness = computeItemFreshness({ lastUpdateUtcMs: m.receivedAtUtcMs ?? m.createdAtUtcMs ?? null, connectionStatus: state.connectionStatus, nowUtcMs, uncertainty: m.uncertainty ?? null });
    const qualifier = m.uncertainty ? `; uncertainty: ${escapeHtml(m.uncertainty)}` : '';
    return `<li>${escapeHtml(m.label)} - by ${escapeHtml(m.actorId)}; source time ${escapeHtml(safeUtcLabel(m.createdAtUtcMs))}; state ${escapeHtml(freshness.state)}${qualifier}</li>`;
  }).join('');
  const urgentRows = urgent.map((m) => `<li>${escapeHtml(m.body)} - by ${escapeHtml(m.actorId)}; source time ${escapeHtml(safeUtcLabel(m.createdAtUtcMs))}${m.uncertainty ? `; uncertainty: ${escapeHtml(m.uncertainty)}` : ''}</li>`).join('');
  const connectivity = state.connectionStatus === 'connected' ? 'Connected at last observation.' : 'Connection is not live; displayed information may be old.';
  return `<section class="lir-panel" id="incident-briefing" aria-labelledby="briefing-heading">
    <h2 id="briefing-heading">Incident briefing</h2>
    <p>Snapshot of authorized information, not a complete timeline. ${escapeHtml(connectivity)}</p>
    <p>Participants listed: ${Array.isArray(state.participants) ? state.participants.length : 0}. Drone telemetry and video availability are not established by this briefing.</p>
    <h3>Recent shared markers</h3><ul>${markerRows || '<li>No markers in this snapshot; this does not establish that the area is safe.</li>'}</ul>
    <p><a href="#marker-list">View all shared markers</a></p>
    <h3>Recent urgent messages</h3><ul>${urgentRows || '<li>No urgent messages in this authorized snapshot.</li>'}</ul>
    <p><a href="#message-list">View all authorized messages</a> · <a href="#incident-history">Open incident timeline</a></p>
  </section>`;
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
    const stationaryNote = Number.isSafeInteger(p.lastPosition?.stationarySinceUtcMs) && p.lastPosition.stationarySinceUtcMs >= 0 && f.state === 'live'
      ? ` <span class="badge-stationary">stationary-since-${escapeHtml(p.lastPosition.stationarySinceUtcMs)}</span>`
      : '';
    const uncertaintyNote = f.reason ? ` <span class="uncertainty">(${escapeHtml(f.reason)})</span>` : '';
    const pos = p.lastPosition;
    const posAttrs = pos && Number.isFinite(pos.lat) && Number.isFinite(pos.lon)
      ? ` data-position-lat="${escapeHtml(pos.lat)}" data-position-lon="${escapeHtml(pos.lon)}" data-position-seq="${escapeHtml(pos.seq ?? '')}" data-position-ts="${escapeHtml(pos.sourceTimestampUtcMs ?? '')}"`
      : '';
    const posNote = pos && Number.isFinite(pos.lat) && Number.isFinite(pos.lon)
      ? ` <span class="position">(${Number(pos.lat).toFixed(4)}, ${Number(pos.lon).toFixed(4)})</span>`
      : '';
    return `<li data-participant-id="${escapeHtml(p.participantId)}" data-freshness="${escapeHtml(f.state)}"${posAttrs}>
      <strong>${escapeHtml(p.name)}</strong>${posNote}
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

  const fleet = state.droneTelemetry;
  const drones = Array.isArray(fleet?.devices) ? fleet.devices : [];
  const selectedDrone = state.selectedDroneId ? (drones.find((d) => d.deviceId === state.selectedDroneId) ?? null) : (drones[0] ?? null);
  const missingSelectedDrone = Boolean(state.selectedDroneId && !selectedDrone);
  const positionTopic = selectedDrone?.topics?.global_position;
  const position = positionTopic?.payload?.position;
  const sourceConnection = state.connectionStatus === 'connected' && fleet?.status === 'connected' ? 'connected' : 'disconnected';
  const topicState = (topic) => topic
    ? computeSyntheticTopicFreshness(topic, sourceConnection, nowUtcMs).state
    : 'not yet observed';
  const droneOptions = `${missingSelectedDrone ? `<option value="${escapeHtml(state.selectedDroneId)}" selected disabled>Selected drone unavailable</option>` : ''}${drones.map((d) => `<option value="${escapeHtml(d.deviceId)}" ${d.deviceId === selectedDrone?.deviceId ? 'selected' : ''}>${escapeHtml(d.deviceId)}</option>`).join('')}`;
  const droneDetails = selectedDrone
    ? `<p>Selected: <strong>${escapeHtml(selectedDrone.deviceId)}</strong></p>
       <p>Position: ${position && Number.isFinite(position.latitude) && Number.isFinite(position.longitude) ? `${Number(position.latitude).toFixed(5)}, ${Number(position.longitude).toFixed(5)}` : 'not yet observed'}; state ${escapeHtml(topicState(positionTopic))}; source time ${escapeHtml(safeUtcLabel(positionTopic?.sourceTsUtcMs))}; observed ${escapeHtml(safeUtcLabel(positionTopic?.observedAtUtcMs))}</p>
       <p>Battery: ${Number.isFinite(selectedDrone.topics?.battery?.payload?.percent) ? `${selectedDrone.topics.battery.payload.percent}%` : 'not yet observed'}; state ${escapeHtml(topicState(selectedDrone.topics?.battery))}</p>
       <p>Flight status: ${escapeHtml(selectedDrone.topics?.flight_status?.payload?.flight_status ?? 'not yet observed')}; state ${escapeHtml(topicState(selectedDrone.topics?.flight_status))}</p>`
    : missingSelectedDrone ? '<p>Selected drone unavailable; choose another drone to change selection.</p>' : '<p>No synthetic drone telemetry observed.</p>';

  const selectedParticipant = (state.participants ?? []).find(
    (p) => p.lastPosition && Number.isFinite(p.lastPosition.lat) && Number.isFinite(p.lastPosition.lon),
  );
  const selectedMarker = !selectedParticipant
    ? (state.markers ?? []).find((m) => Number.isFinite(m.geometry?.lat) && Number.isFinite(m.geometry?.lon))
    : null;
  const selectedEntity = selectedDrone || missingSelectedDrone
    ? (position && Number.isFinite(position.latitude) && Number.isFinite(position.longitude) ? { id: selectedDrone.deviceId, label: selectedDrone.deviceId, lat: position.latitude, lon: position.longitude, ts: positionTopic.sourceTsUtcMs } : null)
    : selectedParticipant
    ? {
      id: selectedParticipant.participantId,
      label: selectedParticipant.name,
      lat: selectedParticipant.lastPosition.lat,
      lon: selectedParticipant.lastPosition.lon,
      ts: selectedParticipant.lastPosition.sourceTimestampUtcMs ?? selectedParticipant.lastPosition.receivedAtUtcMs ?? null,
    }
    : selectedMarker
      ? {
        id: selectedMarker.eventId,
        label: selectedMarker.label,
        lat: selectedMarker.geometry.lat,
        lon: selectedMarker.geometry.lon,
        ts: selectedMarker.createdAtUtcMs ?? selectedMarker.receivedAtUtcMs ?? null,
      }
      : null;
  const mapAttrs = selectedEntity
    ? ` data-selected-entity-id="${escapeHtml(selectedEntity.id)}" data-selected-lat="${escapeHtml(selectedEntity.lat)}" data-selected-lon="${escapeHtml(selectedEntity.lon)}" data-selected-ts="${escapeHtml(selectedEntity.ts ?? '')}"`
    : ' data-selected-entity-id=""';

  const msgDisabled = state.joinStatus !== 'joined' ? 'disabled' : '';
  const draft = state.messageDraft ?? { body: '', audience: 'all', urgency: 'normal' };
  const audienceAvailable = draft.audience === 'all' || state.participants.some((p) => p.participantId !== state.participantId && p.participantId === draft.audience);
  const sendDisabled = state.joinStatus !== 'joined' || state.messageSending || !audienceAvailable ? 'disabled' : '';
  const missingAudience = !audienceAvailable ? [`<option value="${escapeHtml(draft.audience)}" selected disabled>Selected recipient unavailable</option>`] : [];
  const audienceOptions = [...missingAudience, `<option value="all" ${draft.audience === 'all' ? 'selected' : ''}>All participants</option>`]
    .concat(state.participants
      .filter((p) => p.participantId !== state.participantId)
      .map((p) => `<option value="${escapeHtml(p.participantId)}" ${draft.audience === p.participantId ? 'selected' : ''}>${escapeHtml(p.name)} (${escapeHtml(p.participantId)})</option>`))
    .join('');

  const messageItems = prioritizeAuthorizedMessages(state.messages, state.participantId).map(({ message: m, relevance }) => {
    const audienceLabel = m.audience === 'all' ? 'all' : `to ${Array.isArray(m.audience) ? m.audience.join(', ') : ''}`;
    const expected = m.actorId === state.participantId && Array.isArray(m.delivery?.recipientIds) ? m.delivery.recipientIds : null;
    const received = expected ? expected.filter((id) => Object.hasOwn(m.delivery.received ?? {}, id)).length : 0;
    const acknowledged = expected ? expected.filter((id) => Object.hasOwn(m.delivery.acknowledged ?? {}, id)).length : 0;
    const receiptNote = expected ? ` <span class="delivery-status">Client receipt: ${received}/${expected.length}; participant acknowledgement: ${acknowledged}/${expected.length}.</span>` : '';
    const ackAction = m.acknowledgementEligible ? (m.acknowledgedByYou ? ' <span>Acknowledged by you.</span>' : ` <button type="button" data-ack-message="${escapeHtml(m.eventId)}" ${state.joinStatus !== 'joined' ? 'disabled' : ''}>Acknowledge message</button>`) : '';
    const urgentTag = m.urgency === 'urgent' ? ' <strong class="badge badge-urgent" role="status">URGENT</strong>' : '';
    const timeLabel = safeUtcLabel(m.createdAtUtcMs);
    return `<li data-message-id="${escapeHtml(m.eventId)}" data-urgency="${escapeHtml(m.urgency)}" data-audience="${escapeHtml(audienceLabel)}">
      <strong>${escapeHtml(m.actorId)}</strong> (${escapeHtml(audienceLabel)}, ${escapeHtml(timeLabel)})${urgentTag} <span class="relevance-reason">${escapeHtml(relevance)}</span>:
      <span>${escapeHtml(m.body)}</span>${receiptNote}${ackAction}
    </li>`;
  }).join('');

  const historyRows = (state.historyEvents ?? []).map((event) => {
    const detail = event.kind === 'message_added' ? event.payload?.body
      : event.kind === 'marker_added' ? event.payload?.label
      : event.kind === 'participant_position' && Number.isFinite(event.payload?.lat) && Number.isFinite(event.payload?.lon)
        ? `Position ${event.payload.lat}, ${event.payload.lon}` : '';
    const uncertainty = event.uncertainty ? `; uncertainty: ${escapeHtml(event.uncertainty)}` : '';
    return `<li data-history-seq="${escapeHtml(event.seq)}"><strong>${escapeHtml(event.kind ?? 'unknown event')}</strong> by ${escapeHtml(event.actorId ?? 'unknown')}; source ${escapeHtml(safeUtcLabel(event.sourceTimestampUtcMs))}; recorded ${escapeHtml(safeUtcLabel(event.receivedAtUtcMs))}${uncertainty}${detail ? ` - ${escapeHtml(detail)}` : ''}</li>`;
  }).join('');
  const historyMessage = state.historyStatus === 'loading' ? 'Loading authorized events...'
    : state.historyStatus === 'error' ? 'Timeline could not be loaded; previously loaded events are retained. Try again.'
      : state.historyStatus === 'ready' && state.historyHasMore ? 'More authorized events are available.'
        : state.historyStatus === 'ready' ? 'Caught up with the authorized events returned. Check again for newer events.'
          : 'Load recorded events for this active incident.';
  const historyButton = state.historyStatus === 'loading' ? 'Loading...'
    : state.historyStatus === 'ready' && state.historyHasMore ? 'Load more events'
      : state.historyStatus === 'ready' ? 'Check for newer events' : 'Load incident timeline';

  return `<main class="lir-shell" data-connection="${escapeHtml(state.connectionStatus)}" data-join-status="${escapeHtml(state.joinStatus)}" data-latest-seq="${Number(state.latestSeq) || 0}" data-snapshot-count="${Number(state.snapshotCount) || 0}">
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
    ${renderIncidentBriefing(state, nowUtcMs)}
    <section class="lir-panel">
      <h2>Participants</h2>
      <ul id="participant-list">${participantItems || '<li>No participants</li>'}</ul>
    </section>
    <section class="lir-panel" id="drone-panel">
      <h2>Simulated drones</h2>
      ${drones.length ? `<label>Select drone <select id="drone-selection" aria-label="Select drone">${droneOptions}</select></label>` : ''}
      ${droneDetails}
      <p class="scope-note">Synthetic shared test fleet; source ${escapeHtml(fleet?.status ?? 'unavailable')}. Freshness uses source time and assumes a shared local clock; thresholds are provisional. Real drone video is unavailable.</p>
    </section>
    <section class="lir-panel">
      <h2>Shared Markers</h2>
      <form id="marker-form">
        <label>Marker label <input name="label" maxlength="200" required value="${escapeHtml(state.markerDraft?.label ?? '')}" ${state.joinStatus !== 'joined' || state.markerSending ? 'disabled' : ''} /></label>
        <label>Latitude <input name="lat" type="number" min="-90" max="90" step="any" required value="${escapeHtml(state.markerDraft?.lat ?? '')}" ${state.joinStatus !== 'joined' || state.markerSending ? 'disabled' : ''} /></label>
        <label>Longitude <input name="lon" type="number" min="-180" max="180" step="any" required value="${escapeHtml(state.markerDraft?.lon ?? '')}" ${state.joinStatus !== 'joined' || state.markerSending ? 'disabled' : ''} /></label>
        <button type="submit" ${state.joinStatus !== 'joined' || state.markerSending ? 'disabled' : ''}>${state.markerSending ? 'Sharing...' : 'Share marker'}</button>
      </form>
      <p id="marker-status" role="status">${escapeHtml(state.markerStatus ?? '')}</p>
      <p class="scope-note">Point coordinates are entered manually in WGS84. Confirm location accuracy before sharing.</p>
      <ul id="marker-list">${markerItems || '<li>No shared markers</li>'}</ul>
    </section>
    <section class="lir-panel" aria-labelledby="messages-heading">
      <h2 id="messages-heading">Messages</h2>
      <form id="message-form">
        <label>Audience <select name="audience" aria-label="Message audience" ${msgDisabled}>${audienceOptions}</select></label>
        <label>Urgency <select name="urgency" aria-label="Message urgency" ${msgDisabled}><option value="normal" ${draft.urgency === 'normal' ? 'selected' : ''}>normal</option><option value="urgent" ${draft.urgency === 'urgent' ? 'selected' : ''}>urgent</option></select></label>
        <input name="body" aria-label="Message text" placeholder="Share text update..." maxlength="1000" value="${escapeHtml(draft.body)}" ${msgDisabled} />
        <button type="submit" ${sendDisabled}>${state.messageSending ? 'Sending...' : 'Send Message'}</button>
      </form>
      <p id="message-status" role="status">${escapeHtml(!audienceAvailable ? 'Selected recipient is unavailable; choose an audience before sending.' : state.messageStatus ?? '')}</p>
      <p class="scope-note">Showing all authorized messages: addressed to you, then urgent incident-wide, then other updates; newest sequence first within each group.</p>
      <ul id="message-list" aria-live="polite">${messageItems || '<li>No messages</li>'}</ul>
      <p class="scope-note">Client receipt is reported by the app. Acknowledgement is an explicit participant action; neither proves comprehension or action. Media attachments are not implemented.</p>
    </section>
    <section class="lir-panel" id="incident-history" aria-labelledby="history-heading">
      <h2 id="history-heading">Incident timeline</h2>
      <p>Read-only events visible to your incident membership. Device telemetry and closed-incident review are not included.</p>
      <p id="history-status" role="status">${escapeHtml(historyMessage)}</p>
      <button id="history-load" type="button" ${state.joinStatus !== 'joined' || state.historyStatus === 'loading' ? 'disabled' : ''}>${historyButton}</button>
      <ol id="history-list">${historyRows}</ol>
    </section>
    <section class="lir-panel" id="map-panel" aria-labelledby="map-heading" data-crs="${escapeHtml(MAP_CONTRACT_V1.coordinateSystem)}" data-source-precision="${escapeHtml(MAP_CONTRACT_V1.sourcePrecisionDecimals)}" data-provisional-tolerance-deg="${escapeHtml(MAP_CONTRACT_V1.provisionalToleranceDeg)}" data-tolerance-approved="${escapeHtml(MAP_CONTRACT_V1.toleranceApproved)}"${mapAttrs}>
      <h2 id="map-heading">Map Coordinate View</h2>
      ${selectedEntity
        ? `<p id="map-selection">Selected: <strong>${escapeHtml(selectedEntity.label)}</strong> (${escapeHtml(selectedEntity.id)}) at (${Number(selectedEntity.lat).toFixed(MAP_CONTRACT_V1.sourcePrecisionDecimals)}, ${Number(selectedEntity.lon).toFixed(MAP_CONTRACT_V1.sourcePrecisionDecimals)}) · ts ${escapeHtml(selectedEntity.ts ?? 'unknown')}</p>`
        : '<p id="map-selection">No coordinate entity selected.</p>'}
      <p class="scope-note">CRS: ${escapeHtml(MAP_CONTRACT_V1.coordinateSystem)} · Precision: ${escapeHtml(MAP_CONTRACT_V1.sourcePrecisionDecimals)} dp · Provisional tolerance: ${escapeHtml(MAP_CONTRACT_V1.provisionalToleranceDeg)} deg (unapproved) · Video feed (T2.6/T4.4): incomplete/unavailable.</p>
    </section>
    <section class="lir-panel" id="video-panel" aria-labelledby="video-heading" data-video-status="unavailable" data-feed-id="" data-decoded-frames="" data-frame-progress="unknown">
      <h2 id="video-heading">Live camera feed (unavailable)</h2>
      <p id="video-status-text">Real drone feed unavailable. A separate prerecorded synthetic sample may be shown below when enabled.</p>
      <p class="scope-note">A prerecorded sample is not a live feed; status badges or unchanged pixels cannot establish live or frozen video.</p>
    </section>
  </div>
</main>`;
}
