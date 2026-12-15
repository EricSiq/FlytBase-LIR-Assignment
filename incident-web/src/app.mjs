import { connectIncidentStream, fetchIncidentState, joinIncident } from './client.mjs';
import { applyMarkerEvent, applySnapshot, createInitialViewState, renderParticipantView } from './state.mjs';

const root = document.getElementById('app');
let view = createInitialViewState();
let activeToken = null;
let streamController = null;
let reconnectTimer = null;
let freshnessTimer = null;

function stopStream() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (streamController) {
    streamController.abort();
    streamController = null;
  }
}

function scheduleReconnect() {
  if (reconnectTimer || !activeToken || view.joinStatus === 'closed') return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (navigator.onLine !== false) startStream();
  }, 250);
}

function startStream() {
  if (!activeToken || !view.incidentId || view.joinStatus === 'closed') return;
  stopStream();
  streamController = new AbortController();
  const { signal } = streamController;

  connectIncidentStream('', {
    incidentId: view.incidentId,
    token: activeToken,
    sinceSeq: view.latestSeq,
    signal,
    onOpen: () => {
      view = { ...view, connectionStatus: 'connected', error: null };
      render();
    },
    onEvent: (eventName, payload) => {
      if (eventName === 'snapshot') {
        view = applySnapshot(view, payload);
      } else if (eventName === 'marker_added') {
        view = applyMarkerEvent(view, payload);
      } else if (eventName === 'participant_joined' && payload?.participantId) {
        const exists = view.participants.some((p) => p.participantId === payload.participantId);
        view = {
          ...view,
          latestSeq: Math.max(view.latestSeq, payload.seq ?? 0),
          participants: exists ? view.participants : [...view.participants, payload],
        };
      } else if (eventName === 'closed' || eventName === 'incident_closed') {
        view = { ...view, joinStatus: 'closed', connectionStatus: 'closed' };
        stopStream();
      }
      render();
    },
    onError: () => {
      if (view.joinStatus === 'closed') return;
      view = { ...view, connectionStatus: 'reconnecting' };
      render();
      scheduleReconnect();
    },
  });
}

window.addEventListener('offline', () => {
  if (!activeToken || view.joinStatus === 'closed') return;
  stopStream();
  view = { ...view, connectionStatus: 'reconnecting' };
  render();
});

window.addEventListener('online', () => {
  if (!activeToken || view.joinStatus === 'closed') return;
  startStream();
});

function render() {
  if (!root) return;
  root.innerHTML = renderParticipantView(view, Date.now());
  const form = document.getElementById('join-form');
  form?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const data = new FormData(form);
    const incidentId = String(data.get('incidentId') ?? '').trim();
    const inviteToken = String(data.get('inviteToken') ?? '').trim();
    const participantName = String(data.get('participantName') ?? '').trim();
    view = { ...view, joinStatus: 'joining', incidentId, error: null };
    render();
    try {
      const joined = await joinIncident('', { incidentId, inviteToken, participantName });
      activeToken = joined.participantToken;
      view = { ...view, participantId: joined.participantId, connectionStatus: 'connected' };
      const snap = await fetchIncidentState('', { incidentId, token: activeToken, sinceSeq: view.latestSeq });
      view = applySnapshot(view, snap);
      if (!freshnessTimer) {
        freshnessTimer = setInterval(() => {
          if (view.joinStatus === 'joined') render();
        }, 1000);
      }
      startStream();
    } catch (err) {
      view = { ...view, joinStatus: 'error', connectionStatus: 'disconnected', error: err.message };
    }
    render();
  });
}

render();
