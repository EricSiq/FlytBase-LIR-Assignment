import { createSyntheticVideoPlayer } from './synthetic-video-player.mjs';
import { mountInvestigatorView } from './investigator-view.mjs';
import { acknowledgeMessage, confirmMessage, connectIncidentStream, fetchFindingEvidence, fetchIncidentFindings, fetchIncidentHistory, fetchIncidentState, fetchToyAdvisory, fetchEvidenceAdvisory, fetchAuditStreamStatus, fetchEvaluationStatus, createPositionReceiptWindow, fetchPositionReceiptAdvisory, joinIncident, postSharedMarker, requestSyntheticReplay, sendMessage, submitFindingReview } from './client.mjs';
import { applyMarkerEvent, applyMessageEvent, applyMessageReceipt, applyMessageAcknowledgement, applySnapshot, applyHistoryPage, createInitialViewState, renderParticipantView } from './state.mjs';
import { DEMO_PRESETS } from '../../generator/src/demo-presets.mjs';

const root = document.getElementById('app');
// Workspace navigation is outside the frequently re-rendered responder view.
// Switching views preserves in-progress forms and never changes authorization.
const workspaceTabs = [
  { tab: document.getElementById('responder-tab'), panel: document.getElementById('responder-workspace') },
  { tab: document.getElementById('investigator-tab'), panel: document.getElementById('investigator-workspace') },
];
function selectWorkspace(index, focus = false) {
  workspaceTabs.forEach(({ tab, panel }, i) => {
    const selected = i === index;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    panel.hidden = !selected;
    if (selected && focus) tab.focus();
  });
}
workspaceTabs.forEach(({ tab }, index) => {
  tab.addEventListener('click', (event) => { event.preventDefault(); selectWorkspace(index); });
  tab.addEventListener('keydown', (event) => {
    if (event.key === ' ') { event.preventDefault(); selectWorkspace(index, true); return; }
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? 1
      : ['ArrowLeft', 'ArrowRight'].includes(event.key) ? 1 - index : null;
    if (next === null) return;
    event.preventDefault();
    selectWorkspace(next, true);
  });
});
const investigatorView = mountInvestigatorView({
  container: document.getElementById('investigator-view'),
  fetchFindings: fetchIncidentFindings,
  fetchEvidence: fetchFindingEvidence,
  submitReview: submitFindingReview,
  fetchToyAdvisory,
  fetchEvidenceAdvisory,
  requestSyntheticReplay,
  fetchAuditStreamStatus,
  fetchEvaluationStatus,
  createPositionReceiptWindow,
  fetchPositionReceiptAdvisory,
});
// A demo link may prefill the public incident ID. Never read credentials
// from the URL, and leave the owner token blank.
function applyIncidentLink() {
  const params = new URLSearchParams(location.hash.slice(1));
  const ownerCode = params.get('demoOwner');
  if (ownerCode) {
    params.delete('demoOwner');
    history.replaceState(null, '', location.pathname + location.search + (params.size ? '#' + params.toString() : ''));
  }
  const linkedIncident = params.get('incident');
  if (linkedIncident && /^inc-[a-f0-9]{16}$/.test(linkedIncident)) {
    investigatorView.setIncidentId(linkedIncident, { replace: true });
    selectWorkspace(1);
  }
  if (ownerCode && document.querySelector('meta[name="demo-owner-preset"]')?.content === 'enabled') {
    selectWorkspace(1);
    void investigatorView.loadDemoOwner(ownerCode).catch(() => {
      const status = document.getElementById('demo-owner-fill-status');
      if (status) status.textContent = 'Private demo link expired. Use a fresh link from the demo terminal.';
    });
  }
}
applyIncidentLink();
window.addEventListener('hashchange', applyIncidentLink);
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
let quickJoinPresets = [];
let quickJoinSelection = '';
let quickJoinInitialized = false;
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
  if (current === active) {
    // Keep the live value and editing state while applying the rendered control state.
    for (const attribute of [...current.attributes]) {
      if (attribute.name !== 'value' && !replacement.hasAttribute(attribute.name)) current.removeAttribute(attribute.name);
    }
    for (const attribute of replacement.attributes) {
      if (attribute.name !== 'value' && current.getAttribute(attribute.name) !== attribute.value) current.setAttribute(attribute.name, attribute.value);
    }
    if (current.tagName === 'SELECT') {
      const selected = current.value;
      const desired = [...replacement.options];
      for (let i = 0; i < desired.length; i++) {
        let option = current.options[i];
        if (!option) { option = document.createElement('option'); current.add(option); }
        option.value = desired[i].value;
        option.textContent = desired[i].textContent;
        option.disabled = desired[i].disabled;
      }
      while (current.options.length > desired.length) current.remove(current.options.length - 1);
      if ([...current.options].some((option) => option.value === selected && !option.disabled)) current.value = selected;
      else current.value = replacement.value;
    }
    return;
  }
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
        view = applySnapshot(view, payload, performance.now());
        investigatorView.setIncidentId(view.incidentId);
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
  const presetOpen = root.querySelector('.demo-presets')?.open ?? false;
  const active = document.activeElement;
  const focusedForm = ['message-form', 'marker-form'].includes(active?.form?.id) ? active.form.id : null;
  const focusedName = focusedForm ? active.name : null;
  const focusedAcknowledgement = active?.dataset?.ackMessage ?? null;
  const focusedDroneSelection = active?.id === 'drone-selection';
  const focusedHistory = active?.id === 'history-load';
  const selection = ['body', 'label'].includes(focusedName) ? [active.selectionStart, active.selectionEnd] : null;
  const markup = renderParticipantView(view, Date.now(), performance.now());
  if (view.joinStatus === 'joined' && root.contains(active) && ['INPUT', 'SELECT'].includes(active?.tagName)) {
    const template = document.createElement('template');
    template.innerHTML = markup;
    try { patchAroundActive(root, template.content, active); interactionPatchPending = true; }
    catch { root.innerHTML = markup; interactionPatchPending = false; }
  } else { root.innerHTML = markup; interactionPatchPending = false; }
  const presetPanel = root.querySelector('.demo-presets');
  if (presetPanel) presetPanel.open = presetOpen;
  samplePlayer.sync(view, activeToken);
  bindOnce(document.getElementById('copy-incident-id'), 'click', async () => {
    const incidentId = view.incidentId;
    let copyStatus;
    try { await navigator.clipboard.writeText(incidentId); copyStatus = 'Incident ID copied.'; }
    catch { copyStatus = 'Could not copy. Select the incident ID above.'; }
    if (view.joinStatus === 'joined' && view.incidentId === incidentId) { view = { ...view, copyStatus }; render(); }
  });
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
  bindOnce(document.getElementById('demo-preset'), 'change', (event) => {
    view = { ...view, demoPreset: event.target.value };
    render();
  });
  bindOnce(document.getElementById('prefill-demo'), 'click', () => {
    const preset = DEMO_PRESETS.find((item) => item.id === view.demoPreset);
    if (!preset || view.markerSending || view.messageSending) return;
    view = { ...view,
      markerDraft: { label: `Synthetic staging area: ${preset.title}`, lat: '18.5613', lon: '73.6944', requestId: null },
      messageDraft: { body: `Synthetic demo: ${preset.story}`, audience: 'all', urgency: 'normal' },
      markerStatus: 'Demo drafts filled. Review before sharing.', messageStatus: '' };
    render();
  });
  const form = document.getElementById('join-form');
  const quickPanel = document.getElementById('quick-join-presets');
  const quickSelect = document.getElementById('quick-join-select');
  if (quickPanel && quickSelect && form && quickJoinPresets.length && view.joinStatus !== 'joined') {
    quickPanel.hidden = false;
    quickJoinPresets.forEach((preset, index) => {
      const option = document.createElement('option');
      option.value = String(index);
      option.textContent = preset.label;
      quickSelect.append(option);
    });
    quickSelect.value = quickJoinSelection;
    const fillDemoParticipant = () => {
      const preset = quickJoinPresets[Number(quickJoinSelection)];
      if (quickJoinSelection === '' || !preset) return;
      form.elements.incidentId.value = preset.incidentId;
      form.elements.inviteToken.value = preset.inviteToken;
      form.elements.participantName.value = preset.participantName;
      const status = document.getElementById('quick-join-status');
      if (status) status.textContent = `Details filled for ${preset.label}. Review them, then join the incident.`;
    };
    bindOnce(quickSelect, 'change', () => {
      quickJoinSelection = quickSelect.value;
      const fill = document.getElementById('quick-join-fill');
      if (fill) fill.disabled = quickJoinSelection === '';
      fillDemoParticipant();
    });
    const fill = document.getElementById('quick-join-fill');
    if (fill) fill.disabled = quickJoinSelection === '';
    bindOnce(fill, 'click', fillDemoParticipant);
    if (!quickJoinInitialized && !form.elements.incidentId.value && !form.elements.inviteToken.value && !form.elements.participantName.value) {
      quickJoinInitialized = true;
      quickJoinSelection = '0';
      quickSelect.value = quickJoinSelection;
      quickSelect.dispatchEvent(new Event('change'));
    }
  }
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
    view = { ...createInitialViewState(), joinStatus: 'joining', incidentId, participantName };
    render();
    try {
      const joined = await joinIncident('', { incidentId, inviteToken, participantName });
      activeToken = joined.participantToken;
      view = { ...view, participantId: joined.participantId, connectionStatus: 'connected' };
      const snap = await fetchIncidentState('', { incidentId, token: activeToken, sinceSeq: view.latestSeq });
      view = applySnapshot(view, snap, performance.now());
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
      const unchanged = view.markerDraft.label === draft.label && view.markerDraft.lat === draft.lat && view.markerDraft.lon === draft.lon;
      if (unchanged && document.activeElement?.form?.id === 'marker-form') document.activeElement.value = '';
      view = { ...view, markerDraft: unchanged ? { label: '', lat: '', lon: '', requestId: null } : view.markerDraft, markerSending: false, markerStatus: 'Marker accepted by server.' };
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
    const incidentId = view.incidentId, token = activeToken;
    view = { ...view, messageSending: true, messageStatus: 'Sending...' };
    render();
    try {
      const sent = await sendMessage('', {
        incidentId,
        token,
        body,
        audience: aud === 'all' ? 'all' : [aud],
        urgency,
      });
      if (activeToken !== token || view.incidentId !== incidentId || view.joinStatus !== 'joined') return;
      view = applyMessageEvent(view, sent);
      const current = view.messageDraft;
      const unchanged = current.body === submitted.body && current.audience === submitted.audience && current.urgency === submitted.urgency;
      if (unchanged && document.activeElement?.form?.id === 'message-form' && document.activeElement.name === 'body') document.activeElement.value = '';
      view = { ...view, messageDraft: unchanged ? { ...current, body: '' } : current, messageStatus: 'Accepted by server; delivery is not confirmed.', messageSending: false };
    } catch {
      if (activeToken !== token || view.incidentId !== incidentId || view.joinStatus !== 'joined') return;
      view = { ...view, messageSending: false, messageStatus: 'Send failed or could not be confirmed. Draft preserved; check before retrying.' };
    }
    render();
  });
}

render();
if (document.querySelector('meta[name="demo-join-presets"]')?.content === 'enabled') fetch('/demo/join-presets', { headers: { 'x-demo-request': '1' }, cache: 'no-store' })
  .then((response) => response.ok ? response.json() : null)
  .then((data) => {
    if (!Array.isArray(data?.presets) || view.joinStatus !== 'idle') return;
    quickJoinPresets = data.presets.filter((preset) => ['label', 'participantName', 'incidentId', 'inviteToken'].every((key) => typeof preset?.[key] === 'string'));
    // Don't replace a form while someone is entering their own credentials.
    if (quickJoinPresets.length && !document.getElementById('join-form')?.contains(document.activeElement)) render();
  }).catch(() => {});
