import {
  MAP_CONTRACT_V1,
  PROVISIONAL_THRESHOLDS_MS,
  computeFreshnessState,
  computeSourceFreshness,
} from '../../shared-contracts/src/validate.mjs';
import { DEMO_PRESETS } from '../../generator/src/demo-presets.mjs';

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
    incidentElapsedMsAtSnapshot: null,
    snapshotReceivedMonotonicMs: null,
    participantId: null,
    participantName: '',
    copyStatus: '',
    demoPreset: '',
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

export function applySnapshot(state, snapshot, receivedMonotonicMs = null) {
  return {
    ...state,
    joinStatus: snapshot.status === 'closed' ? 'closed' : 'joined',
    incidentId: snapshot.incidentId ?? state.incidentId,
    title: snapshot.title ?? state.title,
    incidentElapsedMsAtSnapshot: Number.isSafeInteger(snapshot.elapsedMsAtSnapshot) && snapshot.elapsedMsAtSnapshot >= 0 ? snapshot.elapsedMsAtSnapshot : null,
    snapshotReceivedMonotonicMs: Number.isFinite(receivedMonotonicMs) && receivedMonotonicMs >= 0 ? receivedMonotonicMs : null,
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
export function renderIncidentBriefing(state, nowUtcMs, nowMonotonicMs = null) {
  if (state.joinStatus !== 'joined') return '';
  const newest = (items) => [...items].sort((a, b) => (Number.isSafeInteger(b.seq) ? b.seq : -1) - (Number.isSafeInteger(a.seq) ? a.seq : -1));
  const markers = newest(state.markers ?? []).slice(0, 3);
  const urgent = newest((state.messages ?? []).filter((m) => m.urgency === 'urgent')).slice(0, 3);
  const markerRows = markers.map((m) => {
    const freshness = computeSourceFreshness({ sourceTimestampUtcMs: m.createdAtUtcMs, receivedAtUtcMs: m.receivedAtUtcMs, connectionStatus: state.connectionStatus, nowUtcMs, uncertainty: m.uncertainty ?? null });
    const qualifier = m.uncertainty ? `; uncertainty: ${escapeHtml(m.uncertainty)}` : '';
    return `<li>${escapeHtml(m.label)} - by ${escapeHtml(m.actorId)}; source time ${escapeHtml(safeUtcLabel(m.createdAtUtcMs))}; state ${escapeHtml(freshness.state)}${qualifier}</li>`;
  }).join('');
  const urgentRows = urgent.map((m) => `<li>${escapeHtml(m.body)} - by ${escapeHtml(m.actorId)}; source time ${escapeHtml(safeUtcLabel(m.createdAtUtcMs))}${m.uncertainty ? `; uncertainty: ${escapeHtml(m.uncertainty)}` : ''}</li>`).join('');
  const connectivity = state.connectionStatus === 'connected' ? 'Connected at last observation.' : 'Connection is not live; displayed information may be old.';
  const base = state.incidentElapsedMsAtSnapshot;
  const receipt = state.snapshotReceivedMonotonicMs;
  const validClock = Number.isSafeInteger(base) && base >= 0 && Number.isFinite(receipt) && receipt >= 0 && Number.isFinite(nowMonotonicMs) && nowMonotonicMs >= receipt;
  const elapsedSeconds = validClock ? Math.floor((base + (state.connectionStatus === 'connected' ? nowMonotonicMs - receipt : 0)) / 1000) : null;
  const elapsed = elapsedSeconds === null ? 'Unavailable' : `${Math.floor(elapsedSeconds / 3600)}h ${String(Math.floor(elapsedSeconds / 60) % 60).padStart(2, '0')}m ${String(elapsedSeconds % 60).padStart(2, '0')}s`;
  return `<section class="lir-panel" id="incident-briefing" aria-labelledby="briefing-heading">
    <div class="briefing-context">
    <h2 id="briefing-heading">Incident briefing</h2>
    <p id="incident-status-summary">Incident: active at last snapshot. Elapsed: ${escapeHtml(elapsed)}${elapsedSeconds === null ? '' : state.connectionStatus === 'connected' ? ' (estimate from server snapshot)' : ' (at last snapshot; connection interrupted)'}.</p>
    <p>Snapshot of authorized information, not a complete timeline. ${escapeHtml(connectivity)}</p>
    <p>Participants listed: ${Array.isArray(state.participants) ? state.participants.length : 0}. Drone telemetry and video availability are not established by this briefing.</p>
    </div>
    <div class="briefing-section">
    <h3>Recent shared markers</h3><ul>${markerRows || '<li>No markers in this snapshot; this does not establish that the area is safe.</li>'}</ul>
    <p><a href="#marker-list">View all shared markers</a></p>
    </div>
    <div class="briefing-section">
    <h3>Recent urgent messages</h3><ul>${urgentRows || '<li>No urgent messages in this authorized snapshot.</li>'}</ul>
    <p><a href="#message-list">View all authorized messages</a> · <a href="#incident-history">Open incident timeline</a></p>
    </div>
  </section>`;
}

/**
 * Renders a small, responsive desktop/mobile participant view with explicit connection & freshness states.
 */
export function renderParticipantView(state, nowUtcMs = Date.now(), nowMonotonicMs = null) {
  const joinDisabled = state.joinStatus === 'joining' || state.joinStatus === 'joined' ? 'disabled' : '';
  const participantItems = state.participants.map((p) => {
    const f = computeSourceFreshness({
      sourceTimestampUtcMs: p.lastPosition?.sourceTimestampUtcMs ?? null,
      receivedAtUtcMs: p.lastPosition?.receivedAtUtcMs ?? null,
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
    const posTimes = pos ? ` <span class="uncertainty">Source: ${escapeHtml(safeUtcLabel(pos.sourceTimestampUtcMs))}; received: ${escapeHtml(safeUtcLabel(pos.receivedAtUtcMs))}.</span>` : '';
    return `<li data-participant-id="${escapeHtml(p.participantId)}" data-freshness="${escapeHtml(f.state)}"${posAttrs}>
      <strong>${escapeHtml(p.name)}</strong>${posNote}
      <span class="badge badge-${escapeHtml(f.state)}">${escapeHtml(f.state)}</span>${stationaryNote}${uncertaintyNote}${posTimes}
    </li>`;
  }).join('');

  const markerItems = state.markers.map((m) => {
    const f = computeSourceFreshness({
      sourceTimestampUtcMs: m.createdAtUtcMs,
      receivedAtUtcMs: m.receivedAtUtcMs,
      connectionStatus: state.connectionStatus,
      nowUtcMs,
      uncertainty: m.uncertainty ?? null,
    });
    const notes = [...new Set([f.reason, m.uncertainty].filter(Boolean))];
    const uncertaintyNote = notes.length ? ` <span class="uncertainty">(${notes.map(escapeHtml).join('; ')})</span>` : '';
    return `<li data-marker-id="${escapeHtml(m.eventId)}" data-freshness="${escapeHtml(f.state)}">
      <strong>${escapeHtml(m.label)}</strong>
      <span>(${Number(m.geometry?.lat).toFixed(4)}, ${Number(m.geometry?.lon).toFixed(4)})</span>
      <span>by ${escapeHtml(m.actorId)}</span>
      <span class="badge badge-${escapeHtml(f.state)}">${escapeHtml(f.state)}</span>${uncertaintyNote}
      <span class="uncertainty">Source: ${escapeHtml(safeUtcLabel(m.createdAtUtcMs))}; received: ${escapeHtml(safeUtcLabel(m.receivedAtUtcMs))}.</span>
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
    ? `<p class="drone-selected">Selected: <strong>${escapeHtml(selectedDrone.deviceId)}</strong></p>
       <div class="telemetry-readout">
       <p class="telemetry-position">Position: ${position && Number.isFinite(position.latitude) && Number.isFinite(position.longitude) ? `${Number(position.latitude).toFixed(5)}, ${Number(position.longitude).toFixed(5)}` : 'not yet observed'}; state ${escapeHtml(topicState(positionTopic))}<span class="telemetry-time">Source time ${escapeHtml(safeUtcLabel(positionTopic?.sourceTsUtcMs))}; observed ${escapeHtml(safeUtcLabel(positionTopic?.observedAtUtcMs))}</span></p>
       <p>Battery: <strong>${Number.isFinite(selectedDrone.topics?.battery?.payload?.percent) ? `${selectedDrone.topics.battery.payload.percent}%` : 'not yet observed'}</strong>; state ${escapeHtml(topicState(selectedDrone.topics?.battery))}</p>
       <p>Flight status: <strong>${escapeHtml(selectedDrone.topics?.flight_status?.payload?.flight_status ?? 'not yet observed')}</strong>; state ${escapeHtml(topicState(selectedDrone.topics?.flight_status))}</p>
       </div>`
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

  // A fixed zoom prevents an automatically fitted view from implying that all
  // incident entities are visible. The coordinate fallback remains authoritative.
  const mapMarkup = (() => {
    if (!selectedEntity || state.joinStatus !== 'joined') return '<p class="map-empty">Map unavailable until a position is selected. Coordinates remain available below.</p>';
    const z = 15, world = 256 * (2 ** z), width = 768, height = 320;
    const project = (lat, lon) => {
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 85.05112878 || Math.abs(lon) > 180) return null;
      const sin = Math.sin(lat * Math.PI / 180);
      return { x: (lon + 180) / 360 * world, y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * world };
    };
    const center = project(selectedEntity.lat, selectedEntity.lon);
    if (!center) return '<p class="map-empty">This position cannot be shown on the map projection. Use the coordinates below.</p>';
    const left = center.x - width / 2, top = center.y - height / 2;
    let tiles = '';
    for (let x = Math.floor(left / 256); x <= Math.floor((left + width) / 256); x++) {
      for (let y = Math.floor(top / 256); y <= Math.floor((top + height) / 256); y++) {
        if (y < 0 || y >= 2 ** z) continue;
        const tileX = ((x % (2 ** z)) + (2 ** z)) % (2 ** z);
        tiles += `<image href="https://tile.openstreetmap.org/${z}/${tileX}/${y}.png" x="${x * 256 - left}" y="${y * 256 - top}" width="256" height="256" />`;
      }
    }
    const entities = [
      ...drones.map((d) => ({ kind: 'Drone', label: d.deviceId, lat: d.topics?.global_position?.payload?.position?.latitude, lon: d.topics?.global_position?.payload?.position?.longitude, freshness: topicState(d.topics?.global_position), time: d.topics?.global_position?.sourceTsUtcMs, source: d.topics?.global_position?.sourceId })),
      ...(state.participants ?? []).map((p) => ({ kind: 'Participant', label: p.name, lat: p.lastPosition?.lat, lon: p.lastPosition?.lon, freshness: computeSourceFreshness({ sourceTimestampUtcMs: p.lastPosition?.sourceTimestampUtcMs, receivedAtUtcMs: p.lastPosition?.receivedAtUtcMs, connectionStatus: state.connectionStatus, nowUtcMs, uncertainty: p.lastPosition?.uncertainty }).state, time: p.lastPosition?.sourceTimestampUtcMs, source: p.participantId })),
      ...(state.markers ?? []).map((m) => ({ kind: 'Marker', label: m.label, lat: m.geometry?.lat, lon: m.geometry?.lon, freshness: computeSourceFreshness({ sourceTimestampUtcMs: m.createdAtUtcMs, receivedAtUtcMs: m.receivedAtUtcMs, connectionStatus: state.connectionStatus, nowUtcMs, uncertainty: m.uncertainty }).state, time: m.createdAtUtcMs, source: m.actorId })),
    ];
    const visibleEntities = [];
    const points = entities.map((entity) => {
      const point = project(entity.lat, entity.lon);
      if (!point) return '';
      let dx = point.x - center.x;
      if (dx > world / 2) dx -= world;
      if (dx < -world / 2) dx += world;
      const x = width / 2 + dx, y = height / 2 + point.y - center.y;
      if (x < 12 || x > width - 12 || y < 12 || y > height - 12) return '';
      visibleEntities.push(entity);
      const symbol = entity.kind === 'Drone' ? 'D' : entity.kind === 'Participant' ? 'P' : 'M';
      return `<g transform="translate(${x.toFixed(2)} ${y.toFixed(2)})"><title>${escapeHtml(entity.kind)}: ${escapeHtml(entity.label)}</title><circle r="11" class="map-point map-${entity.kind.toLowerCase()}"/><text class="map-point-symbol" text-anchor="middle" dy=".35em">${symbol}</text></g>`;
    }).join('');
    const legend = visibleEntities.map((e) => `<li><strong>${escapeHtml(e.kind)}: ${escapeHtml(e.label)}</strong> — ${escapeHtml(e.freshness)}; source ${escapeHtml(e.source ?? 'unknown')}; time ${escapeHtml(safeUtcLabel(e.time))}</li>`).join('');
    return `<div class="map-frame"><p class="map-tile-fallback">Map tiles may be unavailable. Use the coordinates below.</p><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Map centered on ${escapeHtml(selectedEntity.label)}. D means drone, P participant, M shared marker. Not all incident entities may be visible.">${tiles}${points}</svg></div><p class="map-attribution">Map tiles © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>. Fixed zoom; symbols may overlap or fall outside this view. Tile requests disclose the displayed map area to OpenStreetMap.</p><ul class="map-legend" aria-label="Entities in map view">${legend || '<li>No plotted entities in view.</li>'}</ul>`;
  })();

  const msgDisabled = state.joinStatus !== 'joined' ? 'disabled' : '';
  const draft = state.messageDraft ?? { body: '', audience: 'all', urgency: 'normal' };
  const audienceAvailable = draft.audience === 'all' || state.participants.some((p) => p.participantId !== state.participantId && p.participantId === draft.audience);
  const sendDisabled = state.joinStatus !== 'joined' || state.messageSending || !audienceAvailable ? 'disabled' : '';
  const badgeState = state.joinStatus === 'joining' ? 'joining'
    : state.joinStatus === 'closed' ? 'closed'
      : state.joinStatus !== 'joined' ? 'not-joined' : state.connectionStatus;
  const badgeLabel = { 'not-joined': 'Not joined', joining: 'Joining', connected: 'Connected', reconnecting: 'Reconnecting', disconnected: 'Disconnected', closed: 'Incident closed' }[badgeState] ?? 'Connection unknown';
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
    <h1>${escapeHtml(state.title || 'Responder workspace')}</h1>
    ${state.joinStatus === 'joined' ? `<div class="header-actions"><span>Incident ID: ${escapeHtml(state.incidentId)}</span> <button type="button" id="copy-incident-id">Copy incident ID</button><span id="copy-status" role="status">${escapeHtml(state.copyStatus ?? '')}</span></div>` : ''}
    <span class="conn-badge" data-connection-badge="${escapeHtml(badgeState)}">${escapeHtml(badgeLabel)}</span>
  </header>
  <p class="error-banner" role="alert" ${state.error ? '' : 'hidden'}>${escapeHtml(state.error ?? '')}</p>
  ${state.joinStatus === 'closed' ? '<p class="closure-banner" role="status">Incident closed. Live access has ended; start or join a new incident.</p>' : ''}
  <p class="connection-notice" role="status" ${state.joinStatus === 'joined' && state.connectionStatus !== 'connected' ? '' : 'hidden'}>Connection lost. Showing last known information while the app tries to reconnect; individual updates may be out of date.</p>
  <section class="lir-join" aria-label="Join an incident" ${state.joinStatus === 'joined' ? 'hidden' : ''}>
    <h2>Join a local incident</h2>
    <p class="scope-note">Synthetic prototype — not for operational use.</p>
    <p class="scope-note">Choose a demo participant below, or enter an incident ID and invite token.</p>
    <div id="quick-join-presets" hidden><label>Demo participant <select id="quick-join-select"><option value="">Manual entry</option></select></label><button id="quick-join-fill" type="button">Fill participant details</button><p id="quick-join-status" class="scope-note" role="status" aria-live="polite">Synthetic demo credentials are temporary and shared by these participants.</p></div>
    <form id="join-form">
      <label>Incident ID <input name="incidentId" placeholder="Incident ID" autocomplete="off" value="${escapeHtml(state.incidentId || '')}" /></label>
      <label>Invite token <input name="inviteToken" type="password" placeholder="Invite token" autocomplete="off" /></label>
      <label>Your name <input name="participantName" placeholder="Your name" autocomplete="name" value="${escapeHtml(state.participantName ?? '')}" /></label>
      <button type="submit" ${joinDisabled}>Join Incident</button>
    </form>
  </section>
  ${state.joinStatus === 'joined' ? `<div class="lir-grid">
    ${renderIncidentBriefing(state, nowUtcMs, nowMonotonicMs)}
    <section class="lir-panel" id="map-panel" aria-labelledby="map-heading" data-crs="${escapeHtml(MAP_CONTRACT_V1.coordinateSystem)}" data-source-precision="${escapeHtml(MAP_CONTRACT_V1.sourcePrecisionDecimals)}" data-provisional-tolerance-deg="${escapeHtml(MAP_CONTRACT_V1.provisionalToleranceDeg)}" data-tolerance-approved="${escapeHtml(MAP_CONTRACT_V1.toleranceApproved)}"${mapAttrs}>
      <h2 id="map-heading">Incident map and coordinates</h2>
      ${mapMarkup}
      ${selectedEntity
        ? `<p id="map-selection">Selected: <strong>${escapeHtml(selectedEntity.label)}</strong> (${escapeHtml(selectedEntity.id)}) at (${Number(selectedEntity.lat).toFixed(MAP_CONTRACT_V1.sourcePrecisionDecimals)}, ${Number(selectedEntity.lon).toFixed(MAP_CONTRACT_V1.sourcePrecisionDecimals)}) · source time ${escapeHtml(safeUtcLabel(selectedEntity.ts))}</p>`
        : '<p id="map-selection">No coordinate entity selected.</p>'}
      <p class="scope-note">CRS: ${escapeHtml(MAP_CONTRACT_V1.coordinateSystem)} · Precision: ${escapeHtml(MAP_CONTRACT_V1.sourcePrecisionDecimals)} dp · Provisional tolerance: ${escapeHtml(MAP_CONTRACT_V1.provisionalToleranceDeg)} deg (unapproved) · Video feed (T2.6/T4.4): incomplete/unavailable.</p>
    </section>

    <section class="lir-panel">
      <h2>Participants</h2>
      <p class="scope-note">Position freshness compares source and receipt times using provisional local-clock assumptions.</p>
      <ul id="participant-list">${participantItems || '<li>No participants</li>'}</ul>
    </section>
    <section class="lir-panel">
      <h2>Shared Markers</h2>
      <details class="demo-presets" ${state.demoPreset ? 'open' : ''}><summary>Prefill a synthetic demo</summary>
        <p>Choose a story to fill the marker and message drafts. Nothing is sent automatically.</p>
        <label>Demo story <select id="demo-preset"><option value="">Choose a scenario</option>${DEMO_PRESETS.map((p) => `<option value="${escapeHtml(p.id)}" ${state.demoPreset === p.id ? 'selected' : ''}>${escapeHtml(p.title)}</option>`).join('')}</select></label>
        ${state.demoPreset ? `<p>${escapeHtml(DEMO_PRESETS.find((p) => p.id === state.demoPreset)?.story ?? '')}</p><p class="scope-note">Run <code>node generator/src/demo-preset.mjs ${escapeHtml(state.demoPreset)}</code> from the repository root to inject this fault in a separate synthetic generator runtime. It does not affect this incident view.</p>` : ''}
        <button type="button" id="prefill-demo" ${state.demoPreset ? '' : 'disabled'}>Fill drafts</button>
      </details>
      <form id="marker-form">
        <label>Marker label <input name="label" maxlength="200" required value="${escapeHtml(state.markerDraft?.label ?? '')}" ${state.joinStatus !== 'joined' || state.markerSending ? 'disabled' : ''} /></label>
        <label>Latitude <input name="lat" type="number" min="-90" max="90" step="any" placeholder="18.5613" required value="${escapeHtml(state.markerDraft?.lat ?? '')}" ${state.joinStatus !== 'joined' || state.markerSending ? 'disabled' : ''} /></label>
        <label>Longitude <input name="lon" type="number" min="-180" max="180" step="any" placeholder="73.6944" required value="${escapeHtml(state.markerDraft?.lon ?? '')}" ${state.joinStatus !== 'joined' || state.markerSending ? 'disabled' : ''} /></label>
        <button type="submit" ${state.joinStatus !== 'joined' || state.markerSending ? 'disabled' : ''}>${state.markerSending ? 'Sharing...' : 'Share marker'}</button>
      </form>
      <p id="marker-status" role="status">${escapeHtml(state.markerStatus ?? '')}</p>
      <p class="scope-note">Point coordinates are entered manually in WGS84. Confirm location accuracy before sharing. Freshness uses provisional source and receipt times.</p>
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
      <p class="scope-note">Messages addressed to you appear first, followed by urgent and other updates. Newest appears first within each group.</p>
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
    <section class="lir-panel" id="drone-panel">
      <h2>Simulated drones</h2>
      ${drones.length ? `<label>Select drone <select id="drone-selection" aria-label="Select drone">${droneOptions}</select></label>` : ''}
      ${droneDetails}
      <p class="scope-note">Synthetic shared test fleet; source ${escapeHtml(fleet?.status ?? 'unavailable')}. Freshness uses source time and assumes a shared local clock; thresholds are provisional. Real drone video is unavailable.</p>
    </section>
    <section class="lir-panel" id="video-panel" aria-labelledby="video-heading" data-video-status="unavailable" data-feed-id="" data-decoded-frames="" data-frame-progress="unknown">
      <h2 id="video-heading">Live camera feed (unavailable)</h2>
      <p id="video-status-text">Real drone feed unavailable. A synthetic video sample is shown below when enabled.</p>
      <p class="scope-note">A prerecorded sample is not a live feed; status badges or unchanged pixels cannot establish live or frozen video.</p>
    </section>
  </div>` : ''}
</main>`;
}
