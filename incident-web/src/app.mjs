import { createSyntheticVideoPlayer } from './synthetic-video-player.mjs';
import { acknowledgeMessage, confirmMessage, connectIncidentStream, fetchIncidentHistory, fetchIncidentState, joinIncident, postSharedMarker, sendMessage } from './client.mjs';
import { applyMarkerEvent, applyMessageEvent, applyMessageReceipt, applyMessageAcknowledgement, applySnapshot, applyHistoryPage, createInitialViewState, renderParticipantView } from './state.mjs';

const root = document.getElementById('app');
const samplePlayer = createSyntheticVideoPlayer({ panel: document.getElementById('synthetic-video-panel'), video: document.getElementById('synthetic-video'), status: document.getElementById('synthetic-video-status') });
let view = createInitialViewState();
let activeToken = null;
let streamController = null;
let reconnectTimer = null;
let freshnessTimer = null;
const receiptsInFlight = new Set();
const confirmedReceipts = new Set();
const receiptQueue = new Map();
const acknowledgementsInFlight = new Set();
const boundEvents = new WeakMap();
let interactionPatchPending = false;
function bindOnce(element, type, handler) {
  if (!element) return;
  let events = boundEvents.get(element);
  if (!events) { events = new Set(); boundEvents.set(element, events); }
  if (!events.has(type)) { events.add(type); element.addEventListener(type, handler); }
}
function stopFreshnessTimer() {
  if (freshnessTimer) clearInterval(freshnessTimer);
  freshnessTimer = null;
}

// Update around the focused control without detaching it; native selects and
// number-input editing state cannot be restored after replacing the node.
function patchAroundActive(current, replacement, active) {
  if (current === active) return;
  if (current.nodeType === 1 && replacement.nodeType === 1) {
    for (const attribute of [...current.attributes]) if (!replacement.hasAttribute(attribute.name)) current.removeAttribute(attribute.name);
    for (const attribute of replacement.attributes) if (current.getAttribute(attribute.name) !== attribute.value) current.setAttribute(attribute.name, attribute.value);
  }
  const oldChildren = [...current.childNodes];
  const newChildren = [...replacement.childNodes];
  const activeIndex = oldChildren.findIndex((node) => node === active || node.contains?.(active));
  if (activeIndex < 0 || !newChildren[activeIndex]
    || oldChildren[activeIndex].nodeType !== newChildren[activeIndex].nodeType
    || oldChildren[activeIndex].nodeName !== newChildren[activeIndex].nodeName) throw new Error('active-control-path-changed');
  for (let i = 0; i < Math.max(oldChildren.length, newChildren.length); i++) {
    if (i === activeIndex) patchAroundActive(oldChildren[i], newChildren[i], active);
    else if (!newChildren[i]) oldChildren[i]?.remove();
    else if (!oldChildren[i]) current.append(newChildren[i].cloneNode(true));
    else oldChildren[i].replaceWith(newChildren[i].cloneNode(true));
  }
}
root?.addEventListener('focusout', () => {
  if (interactionPatchPending) setTimeout(() => { if (interactionPatchPending) { interactionPatchPending = false; render(); } }, 0);
});
function drainReceipts() {
  while (receiptsInFlight.size < 4 && receiptQueue.size) {
    const [key, entry] = receiptQueue.entries().next().value;
    receiptQueue.delete(key);
    receiptsInFlight.add(key);
    acknowledgeMessage('', entry)
      .then(() => { if (activeToken === entry.token && view.incidentId === entry.incidentId) confirmedReceipts.add(key); })
      .catch(() => {}) // The next snapshot retries a failed receipt.
      .finally(() => { receiptsInFlight.delete(key); drainReceipts(); });
  }
}
function reportClientReceipt(message) {
  if (!activeToken || !view.incidentId || !view.participantId || !message?.eventId || message.actorId === view.participantId) return;
  if (message.audience !== 'all' && (!Array.isArray(message.audience) || !message.audience.includes(view.participantId))) return;
  const key = JSON.stringify([view.incidentId, view.participantId, message.eventId]);
  if (message.receivedByYou === true) { confirmedReceipts.add(key); return; }
  if (confirmedReceipts.has(key) || receiptsInFlight.has(key) || receiptQueue.has(key)) return;
  receiptQueue.set(key, { incidentId: view.incidentId, token: activeToken, messageId: message.eventId });
  drainReceipts();
}


function stopStream() {
  receiptQueue.clear();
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
        for (const message of view.messages) reportClientReceipt(message);
      } else if (eventName === 'drone_telemetry') {
        view = { ...view, droneTelemetry: payload };
      } else if (eventName === 'marker_added') {
        view = applyMarkerEvent(view, payload);
      } else if (eventName === 'message_added') {
        view = applyMessageEvent(view, payload);
        reportClientReceipt(payload);
      } else if (eventName === 'message_receipt') {
        view = applyMessageReceipt(view, payload);
      } else if (eventName === 'message_acknowledgement') {
        view = applyMessageAcknowledgement(view, payload);
      } else if (eventName === 'participant_position' && payload?.actorId && payload?.payload) {
        view = {
          ...view,
          latestSeq: Math.max(view.latestSeq, payload.seq ?? 0),
          participants: view.participants.map((p) => {
            if (p.participantId !== payload.actorId) return p;
            const prevSeq = p.lastPosition?.seq ?? 0;
            if ((payload.seq ?? 0) < prevSeq) return p;
            return { ...p, lastPosition: { ...payload.payload, seq: payload.seq } };
          }),
        };
      } else if (eventName === 'participant_joined' && payload?.participantId) {
        const exists = view.participants.some((p) => p.participantId === payload.participantId);
        view = {
          ...view,
          latestSeq: Math.max(view.latestSeq, payload.seq ?? 0),
          participants: exists ? view.participants : [...view.participants, payload],
        };
      } else if (eventName === 'closed' || eventName === 'incident_closed') {
        const incidentId = view.incidentId;
        stopStream();
        stopFreshnessTimer();
        confirmedReceipts.clear();
        activeToken = null;
        view = { ...createInitialViewState(), incidentId, joinStatus: 'closed', connectionStatus: 'closed' };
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
  if (!activeToken || view.joinStatus !== 'joined') return;
  startStream();
});

function render() {
  if (!root) return;
  const active = document.activeElement;
  const focusedForm = ['message-form', 'marker-form'].includes(active?.form?.id) ? active.form.id : null;
  const focusedName = focusedForm ? active.name : null;
  const focusedAcknowledgement = active?.dataset?.ackMessage ?? null;
  const focusedDroneSelection = active?.id === 'drone-selection';
  const focusedHistory = active?.id === 'history-load';
  const selection = ['body', 'label'].includes(focusedName) ? [active.selectionStart, active.selectionEnd] : null;
  const markup = renderParticipantView(view, Date.now());
  if (view.joinStatus === 'joined' && root.contains(active) && ['INPUT', 'SELECT'].includes(active?.tagName)) {
    const template = document.createElement('template');
    template.innerHTML = markup;
    try { patchAroundActive(root, template.content, active); interactionPatchPending = true; }
    catch { root.innerHTML = markup; interactionPatchPending = false; }
  } else { root.innerHTML = markup; interactionPatchPending = false; }
  samplePlayer.sync(view, activeToken);
  if (focusedDroneSelection) root.querySelector('#drone-selection')?.focus({ preventScroll: true });
  if (focusedHistory) root.querySelector('#history-load')?.focus({ preventScroll: true });
  if (focusedAcknowledgement) {
    const replacement = [...root.querySelectorAll('[data-ack-message]')].find((el) => el.dataset.ackMessage === focusedAcknowledgement);
    replacement?.focus({ preventScroll: true });
  }
  if (focusedName) {
    const replacement = root.querySelector(`#${focusedForm} [name="${focusedName}"]`);
    replacement?.focus({ preventScroll: true });
    if (selection && replacement?.setSelectionRange) replacement.setSelectionRange(...selection);
  }
  bindOnce(document.getElementById('drone-selection'), 'change', (event) => {
    view = { ...view, selectedDroneId: event.target.value };
    render();
  });
  const form = document.getElementById('join-form');
  bindOnce(form, 'submit', async (ev) => {
    ev.preventDefault();
    if (view.joinStatus === 'joined' || view.joinStatus === 'joining') return;
    const data = new FormData(form);
    const incidentId = String(data.get('incidentId') ?? '').trim();
    const inviteToken = String(data.get('inviteToken') ?? '').trim();
    const participantName = String(data.get('participantName') ?? '').trim();
    stopStream();
    stopFreshnessTimer();
    confirmedReceipts.clear();
    activeToken = null;
    view = { ...createInitialViewState(), joinStatus: 'joining', incidentId };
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
      stopStream();
      stopFreshnessTimer();
      activeToken = null;
      view = { ...view, joinStatus: 'error', connectionStatus: 'disconnected', error: err.message };
    }
    render();
  });

  bindOnce(document.getElementById('history-load'), 'click', async () => {
    if (!activeToken || !view.incidentId || view.joinStatus !== 'joined' || view.historyStatus === 'loading') return;
    const incidentId = view.incidentId;
    const token = activeToken;
    const cursor = view.historyCursor;
    view = { ...view, historyStatus: 'loading' };
    render();
    try {
      const page = await fetchIncidentHistory('', { incidentId, token, sinceSeq: cursor, limit: 50 });
      if (activeToken !== token || view.incidentId !== incidentId || view.joinStatus !== 'joined') return;
      view = applyHistoryPage(view, page);
    } catch {
      if (activeToken !== token || view.incidentId !== incidentId || view.joinStatus !== 'joined') return;
      view = { ...view, historyStatus: 'error' };
    }
    render();
  });

  const markerForm = document.getElementById('marker-form');
  for (const field of markerForm?.querySelectorAll('[name]') ?? []) {
    bindOnce(field, 'input', () => {
      view = { ...view, markerDraft: { ...view.markerDraft, [field.name]: field.value, requestId: null }, markerStatus: '' };
    });
  }
  bindOnce(markerForm, 'submit', async (ev) => {
    ev.preventDefault();
    if (!activeToken || !view.incidentId || view.joinStatus !== 'joined' || view.markerSending) return;
    const draft = view.markerDraft;
    const lat = Number(draft.lat); const lon = Number(draft.lon); const label = draft.label.trim();
    if (!label || !draft.lat.trim() || !draft.lon.trim() || !Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) {
      view = { ...view, markerStatus: 'Enter a label and valid latitude and longitude.' }; render(); return;
    }
    const incidentId = view.incidentId; const token = activeToken;
    const requestId = draft.requestId ?? crypto.randomUUID();
    view = { ...view, markerDraft: { ...draft, requestId }, markerSending: true, markerStatus: 'Sharing...' };
    render();
    try {
      const marker = await postSharedMarker('', { incidentId, token, label, lat, lon, clientEventId: requestId });
      if (activeToken !== token || view.incidentId !== incidentId || view.joinStatus !== 'joined') return;
      view = applyMarkerEvent(view, marker);
      view = { ...view, markerDraft: { label: '', lat: '', lon: '', requestId: null }, markerSending: false, markerStatus: 'Marker accepted by server.' };
    } catch {
      if (activeToken !== token || view.incidentId !== incidentId || view.joinStatus !== 'joined') return;
      view = { ...view, markerSending: false, markerStatus: 'Share could not be confirmed. Draft preserved; retry safely when connected.' };
    }
    render();
  });

  for (const button of root.querySelectorAll('[data-ack-message]')) {
    bindOnce(button, 'click', async () => {
      const messageId = button.dataset.ackMessage;
      const incidentId = view.incidentId; const token = activeToken;
      const ackKey = JSON.stringify([incidentId, token, messageId]);
      if (!token || !incidentId || view.joinStatus !== 'joined' || !messageId || acknowledgementsInFlight.has(ackKey)) return;
      acknowledgementsInFlight.add(ackKey);
      button.disabled = true;
      try {
        await confirmMessage('', { incidentId, token, messageId });
        if (activeToken !== token || view.incidentId !== incidentId || view.joinStatus !== 'joined') return;
        view = { ...view, messages: view.messages.map((m) => m.eventId === messageId ? { ...m, acknowledgedByYou: true } : m), messageStatus: 'Acknowledgement recorded.' };
      } catch {
        if (activeToken !== token || view.incidentId !== incidentId || view.joinStatus !== 'joined') return;
        view = { ...view, messageStatus: 'Acknowledgement could not be confirmed. Retry when connected.' };
      } finally {
        acknowledgementsInFlight.delete(ackKey);
        render();
      }
    });
  }
  const msgForm = document.getElementById('message-form');
  for (const field of msgForm?.querySelectorAll('[name]') ?? []) {
    bindOnce(field, 'input', () => {
      view = { ...view, messageDraft: { ...view.messageDraft, [field.name]: field.value }, messageStatus: '' };
    });
    if (field.tagName === 'SELECT') bindOnce(field, 'change', () => {
      view = { ...view, messageDraft: { ...view.messageDraft, [field.name]: field.value }, messageStatus: '' };
    });
  }
  bindOnce(msgForm, 'submit', async (ev) => {
    ev.preventDefault();
    if (!activeToken || !view.incidentId || view.joinStatus !== 'joined' || view.messageSending) return;
    const data = new FormData(msgForm);
    const body = String(data.get('body') ?? '').trim();
    const aud = String(data.get('audience') ?? 'all');
    const urgency = String(data.get('urgency') ?? 'normal');
    if (!body) return;
    const submitted = { body: String(data.get('body') ?? ''), audience: aud, urgency };
    view = { ...view, messageSending: true, messageStatus: 'Sending...' };
    render();
    try {
      const sent = await sendMessage('', {
        incidentId: view.incidentId,
        token: activeToken,
        body,
        audience: aud === 'all' ? 'all' : [aud],
        urgency,
      });
      view = applyMessageEvent(view, sent);
      const current = view.messageDraft;
      const unchanged = current.body === submitted.body && current.audience === submitted.audience && current.urgency === submitted.urgency;
      view = { ...view, messageDraft: unchanged ? { ...current, body: '' } : current, messageStatus: 'Accepted by server; delivery is not confirmed.', messageSending: false };
    } catch {
      view = { ...view, messageSending: false, messageStatus: 'Send failed or could not be confirmed. Draft preserved; check before retrying.' };
    }
    render();
  });
}

render();
