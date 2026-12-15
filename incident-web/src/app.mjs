import { fetchIncidentState, joinIncident } from './client.mjs';
import { applySnapshot, createInitialViewState, renderParticipantView } from './state.mjs';

const root = document.getElementById('app');
let view = createInitialViewState();
let activeToken = null;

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
    } catch (err) {
      view = { ...view, joinStatus: 'error', connectionStatus: 'disconnected', error: err.message };
    }
    render();
  });
}

render();
