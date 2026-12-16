import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createIncidentServer } from '../../incident-service/src/server.mjs';
import { fetchIncidentState, joinIncident, postSharedMarker } from '../src/client.mjs';
import {
  PROVISIONAL_THRESHOLDS_MS,
  applyMarkerEvent,
  applyMessageEvent,
  applySnapshot,
  applyHistoryPage,
  computeItemFreshness,
  createInitialViewState,
  renderParticipantView,
  prioritizeAuthorizedMessages,
} from '../src/state.mjs';

test('incident elapsed time uses server snapshot and local monotonic duration, with explicit uncertainty', () => {
  const joined = applySnapshot(createInitialViewState(), { incidentId: 'inc', status: 'active', elapsedMsAtSnapshot: 61000 }, 500);
  const connected = { ...joined, connectionStatus: 'connected' };
  assert.match(renderParticipantView(connected, 1, 2500), /Incident: active at last snapshot\. Elapsed: 0h 01m 03s \(estimate from server snapshot\)/);
  assert.match(renderParticipantView({ ...connected, connectionStatus: 'reconnecting' }, 1, 9000), /Elapsed: 0h 01m 01s \(at last snapshot; connection interrupted\)/);
  assert.match(renderParticipantView(connected, 1, 400), /Elapsed: Unavailable/);
  const missing = applySnapshot(connected, { status: 'active' }, 1000);
  assert.match(renderParticipantView(missing, 1, 2000), /Elapsed: Unavailable/);
});

test('marker form keeps escaped draft values and requires a joined participant', () => {
  const view = { ...createInitialViewState(), markerDraft: { label: '<unsafe>', lat: '18.5', lon: '73.6' } };
  const idle = renderParticipantView(view);
  assert.doesNotMatch(idle, /id="marker-form"/);
  const joined = renderParticipantView({ ...view, joinStatus: 'joined' });
  assert.match(joined, /name="label"[^>]*value="&lt;unsafe&gt;"/);
  assert.match(joined, /name="lat"[^>]*min="-90"[^>]*max="90"/);
  assert.match(joined, /name="lon"[^>]*min="-180"[^>]*max="180"/);
  assert.match(joined, /role="status"/);
});

test('join and closure views retain the name without displaying incident data', () => {
  const view = { ...createInitialViewState(), incidentId: 'inc-1', participantName: '<Crew>', joinStatus: 'error' };
  const failed = renderParticipantView(view);
  assert.match(failed, /name="participantName"[^>]*value="&lt;Crew&gt;"/);
  assert.doesNotMatch(failed, /id="message-form"/);
  const closed = renderParticipantView({ ...view, joinStatus: 'closed', connectionStatus: 'closed' });
  assert.match(closed, /Incident closed\. Live access has ended/);
  assert.doesNotMatch(closed, /class="lir-grid"/);
  assert.match(closed, /id="join-form"/);
});

test('connection status distinguishes not joined from a lost incident connection', () => {
  const initial = renderParticipantView(createInitialViewState());
  assert.match(initial, /data-connection-badge="not-joined">Not joined/);
  const reconnecting = renderParticipantView({ ...createInitialViewState(), joinStatus: 'joined', connectionStatus: 'reconnecting' });
  assert.match(reconnecting, /data-connection-badge="reconnecting">Reconnecting/);
  assert.match(reconnecting, /class="connection-notice" role="status" >Connection lost/);
  const connected = renderParticipantView({ ...createInitialViewState(), joinStatus: 'joined', connectionStatus: 'connected' });
  assert.match(connected, /class="connection-notice" role="status" hidden/);
});

test('invalid stationary timestamp is never interpolated into markup', () => {
  const view = { ...createInitialViewState(), joinStatus: 'joined', connectionStatus: 'connected',
    participants: [{ participantId: 'part-1', name: 'Crew', lastPosition: { sourceTimestampUtcMs: 1000, receivedAtUtcMs: 1000, stationarySinceUtcMs: '<img src=x onerror=alert(1)>' } }] };
  const markup = renderParticipantView(view, 1200);
  assert.doesNotMatch(markup, /<img|stationary-since-/);
  view.participants[0].lastPosition.stationarySinceUtcMs = 1000;
  assert.match(renderParticipantView(view, 1200), /stationary-since-1000/);
});

test('two-participant slice renders join disable state, shared markers, and reconnect convergence', async () => {
  const srv = createIncidentServer({});
  const { host, port } = await srv.start();
  const baseUrl = `http://${host}:${port}`;

  try {
    const created = await (await fetch(`${baseUrl}/v1/incidents`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Industrial Fire', ownerName: 'Ops' }),
    })).json();

    let view = createInitialViewState();
    view = { ...view, joinStatus: 'joining', incidentId: created.incidentId };
    assert.match(renderParticipantView(view), /<button type="submit" disabled>Join Incident<\/button>/);

    const joined = await joinIncident(baseUrl, {
      incidentId: created.incidentId,
      inviteToken: created.inviteToken,
      participantName: 'Fire Lead',
    });
    view = { ...view, participantId: joined.participantId, connectionStatus: 'connected' };

    const snap1 = await fetchIncidentState(baseUrl, { incidentId: created.incidentId, token: joined.participantToken });
    view = applySnapshot(view, snap1);
    assert.equal(view.joinStatus, 'joined');

    // Simulate disconnect: viewer connectionStatus = disconnected -> items must not look live.
    view = { ...view, connectionStatus: 'disconnected' };
    const discHtml = renderParticipantView(view, Date.now());
    assert.match(discHtml, /data-connection-badge="disconnected"/);
    assert.doesNotMatch(discHtml, /data-freshness="live"/);

    // Owner posts marker while participant is disconnected.
    const marker = await postSharedMarker(baseUrl, {
      incidentId: created.incidentId,
      token: created.ownerToken,
      label: 'Tank 3 north vent',
      lat: 12.9716,
      lon: 77.5946,
      clientEventId: 'ui-m-1',
    });

    // Participant reconnects with sinceSeq and converges.
    const catchup = await fetchIncidentState(baseUrl, {
      incidentId: created.incidentId,
      token: joined.participantToken,
      sinceSeq: view.latestSeq,
    });
    view = { ...view, connectionStatus: 'connected' };
    for (const ev of catchup.missedEvents) {
      if (ev.kind === 'marker_added') view = applyMarkerEvent(view, { ...ev.payload, seq: ev.seq });
    }
    const reconHtml = renderParticipantView(view, Date.now());
    assert.match(reconHtml, /data-connection-badge="connected"/);
    assert.match(reconHtml, /Tank 3 north vent/);
    assert.match(reconHtml, new RegExp(`data-marker-id="${marker.eventId}" data-freshness="live"`));
  } finally {
    await srv.close();
  }
});

test('stale, disconnected, unavailable, and unknown items never appear live', () => {
  const t0 = 100000;
  assert.equal(computeItemFreshness({ lastUpdateUtcMs: t0, connectionStatus: 'connected', nowUtcMs: t0 + 1000 }).state, 'live');
  assert.equal(computeItemFreshness({
    lastUpdateUtcMs: t0,
    connectionStatus: 'connected',
    nowUtcMs: t0 + PROVISIONAL_THRESHOLDS_MS.liveMaxAgeMs + 1,
  }).state, 'delayed');
  assert.equal(computeItemFreshness({
    lastUpdateUtcMs: t0,
    connectionStatus: 'connected',
    nowUtcMs: t0 + PROVISIONAL_THRESHOLDS_MS.delayedMaxAgeMs + 1,
  }).state, 'stale');
  assert.equal(computeItemFreshness({ lastUpdateUtcMs: t0, connectionStatus: 'disconnected', nowUtcMs: t0 + 100 }).state, 'disconnected');
  assert.equal(computeItemFreshness({ lastUpdateUtcMs: null, connectionStatus: 'connected', nowUtcMs: t0 + 100 }).state, 'unavailable');
  assert.equal(computeItemFreshness({
    lastUpdateUtcMs: t0 + 5000,
    connectionStatus: 'connected',
    nowUtcMs: t0,
    uncertainty: 'source-clock-ahead',
  }).state, 'unknown');

  const view = {
    ...createInitialViewState(),
    joinStatus: 'joined',
    connectionStatus: 'connected',
    participants: [
      { participantId: 'p-1', name: 'Stationary Live', lastPosition: { sourceTimestampUtcMs: t0, receivedAtUtcMs: t0, stationarySinceUtcMs: t0 - 60000 } },
      { participantId: 'p-2', name: 'Silent Stale', lastPosition: { sourceTimestampUtcMs: t0 - 20000, receivedAtUtcMs: t0 - 20000 } },
    ],
    markers: [
      { eventId: 'm-old', actorId: 'p-2', label: 'Old pin', geometry: { lat: 12.9, lon: 77.5 }, createdAtUtcMs: t0 - 20000, receivedAtUtcMs: t0 - 20000 },
    ],
  };
  const html = renderParticipantView(view, t0 + 1000);
  assert.match(html, /data-participant-id="p-1" data-freshness="live"/);
  assert.match(html, /stationary-since-/);
  assert.match(html, /data-participant-id="p-2" data-freshness="stale"/);
  assert.match(html, /data-marker-id="m-old" data-freshness="stale"/);
});

test('responsive desktop and mobile shell includes viewport and breakpoint rules', () => {
  const html = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1"/);
  assert.match(html, /@media \(min-width: 768px\)/);
});

test('accessible messaging panel renders urgent, targeted, and client-receipt disclosures', () => {
  let view = { ...createInitialViewState(), joinStatus: 'joined', connectionStatus: 'connected', participantId: 'part-2' };
  view = applyMessageEvent(view, {
    eventId: 'msg-1', actorId: 'part-1', createdAtUtcMs: 1000, audience: ['part-2'], urgency: 'urgent', body: 'Evacuate east bay', seq: 2,
  });
  view = applyMessageEvent(view, {
    eventId: 'msg-1', actorId: 'part-1', createdAtUtcMs: 1000, audience: ['part-2'], urgency: 'urgent', body: 'Evacuate east bay', seq: 2,
  });
  assert.equal(view.messages.length, 1);
  const html = renderParticipantView(view, 2000);
  assert.match(html, /aria-live="polite"/);
  assert.match(html, /role="status">URGENT</);
  assert.match(html, /neither proves comprehension or action/);
});

test('map coordinate view renders CRS, selected entity, precision, unapproved tolerance, and incomplete video disclosures', () => {
  const view = applySnapshot(createInitialViewState(), {
    incidentId: 'inc-1',
    latestSeq: 2,
    participants: [
      { participantId: 'part-2', name: 'Crew A', lastPosition: { lat: 12.9756, lon: 77.6012, sourceTimestampUtcMs: 5000, receivedAtUtcMs: 5000, seq: 2 } },
    ],
  });
  const html = renderParticipantView({ ...view, connectionStatus: 'connected' }, 6000);
  assert.match(html, /id="map-panel"/);
  assert.match(html, /data-crs="WGS84"/);
  assert.match(html, /data-selected-entity-id="part-2"/);
  assert.match(html, /data-source-precision="4"/);
  assert.match(html, /data-tolerance-approved="false"/);
  assert.match(html, /Video feed \(T2\.6\/T4\.4\): incomplete\/unavailable/);
  assert.match(html, /id="video-panel"[^>]*data-video-status="unavailable"[^>]*data-frame-progress="unknown"/);
  assert.match(html, /Real drone feed unavailable/);
});

test('map plots authorized positions with escaped labels and a coordinate fallback', () => {
  const view = { ...createInitialViewState(), joinStatus: 'joined', connectionStatus: 'connected',
    participants: [{ participantId: 'p-1', name: '<Crew>', lastPosition: { lat: 12.9756, lon: 77.6012, sourceTimestampUtcMs: 5000, receivedAtUtcMs: 5000 } }] };
  const html = renderParticipantView(view, 6000);
  assert.match(html, /tile\.openstreetmap\.org\/15\//);
  assert.match(html, /Participant: &lt;Crew&gt;/);
  assert.match(html, /Entities in map view/);
  assert.match(html, /id="map-selection"/);
  assert.doesNotMatch(html, /Participant: <Crew>/);
  const noPosition = renderParticipantView({ ...view, participants: [] }, 6000);
  assert.match(noPosition, /Map unavailable until a position is selected/);
  assert.doesNotMatch(noPosition, /tile\.openstreetmap\.org/);
});


test('message draft remains escaped and unavailable recipients cannot silently become broadcast', () => {
  const view = { ...createInitialViewState(), joinStatus: 'joined', participantId: 'part-2', messageDraft: { body: '<script>alert(1)</script>', audience: 'part-3', urgency: 'urgent' } };
  const html = renderParticipantView(view);
  assert.match(html, /value="&lt;script&gt;alert\(1\)&lt;\/script&gt;"/);
  assert.match(html, /Selected recipient unavailable/);
  assert.match(html, /<button type="submit" disabled>Send Message<\/button>/);
});


test('need-to-know ordering labels direct and urgent messages without removing authorized items', () => {
  const messages = [
    { eventId: 'normal', actorId: 'part-1', audience: 'all', urgency: 'normal', seq: 8 },
    { eventId: 'urgent', actorId: 'part-1', audience: 'all', urgency: 'urgent', seq: 4 },
    { eventId: 'direct', actorId: 'part-1', audience: ['part-2'], urgency: 'normal', seq: 1 },
    { eventId: 'own', actorId: 'part-2', audience: ['part-3'], urgency: 'urgent', seq: 9 },
    { eventId: 'direct-new', actorId: 'part-3', audience: ['part-2'], urgency: 'normal', seq: 6 },
  ];
  const ordered = prioritizeAuthorizedMessages(messages, 'part-2');
  assert.deepEqual(ordered.map((item) => item.message.eventId), ['direct-new', 'direct', 'urgent', 'own', 'normal']);
  assert.deepEqual(ordered.map((item) => item.relevance), ['Addressed to you', 'Addressed to you', 'Urgent incident-wide', 'Other authorized update', 'Other authorized update']);
  assert.equal(messages[0].eventId, 'normal');
  assert.equal(prioritizeAuthorizedMessages(messages, null).length, messages.length);
});

test('incident briefing retains qualifiers, escapes text and warns when disconnected', () => {
  const view = { ...createInitialViewState(), joinStatus: 'joined', connectionStatus: 'reconnecting', participantId: 'part-2',
    markers: [{ eventId: 'm1', seq: 1, label: '<possible leak>', actorId: 'part-1', createdAtUtcMs: 1000, receivedAtUtcMs: 1000, uncertainty: 'unverified report' }],
    messages: [{ eventId: 'msg1', seq: 2, actorId: 'part-1', audience: 'all', urgency: 'urgent', body: 'Stay clear', createdAtUtcMs: 1000 }] };
  const html = renderParticipantView(view, 50000);
  assert.match(html, /id="incident-briefing"/);
  assert.match(html, /&lt;possible leak&gt;/);
  assert.match(html, /uncertainty: unverified report/);
  assert.match(html, /Connection is not live/);
  assert.match(html, /not a complete timeline/);
  assert.match(html, /href="#message-list"/);
  assert.match(renderParticipantView({ ...view, markers: [], messages: [] }, 50000), /does not establish that the area is safe/);
});

test('synthetic drone selection aligns coordinate view and disconnected freshness', () => {
  const pos = (lat, lon) => ({ observedAtUtcMs: 1000, sourceTsUtcMs: 1000, sequence: 1, payload: { position: { latitude: lat, longitude: lon } } });
  const state = { ...createInitialViewState(), joinStatus: 'joined', connectionStatus: 'connected', selectedDroneId: 'drone-2',
    droneTelemetry: { status: 'connected', devices: [ { deviceId: 'drone-1', topics: { global_position: pos(1, 2) } }, { deviceId: 'drone-2', topics: { global_position: pos(3, 4) } } ] } };
  const connected = renderParticipantView(state, 1200);
  assert.match(connected, /id="map-panel"[^>]*data-selected-entity-id="drone-2"[^>]*data-selected-lat="3"/);
  assert.match(connected, /Selected: <strong>drone-2<\/strong>/);
  assert.match(connected, /Position: 3.00000, 4.00000; state live/);
  assert.match(renderParticipantView({ ...state, connectionStatus: 'disconnected' }, 1200), /Position: 3.00000, 4.00000; state disconnected/);
  assert.match(renderParticipantView({ ...state, droneTelemetry: { ...state.droneTelemetry, status: 'disconnected' } }, 1200), /Position: 3.00000, 4.00000; state disconnected/);
});

test('fresh receipt cannot make an old or clock-uncertain synthetic position live', () => {
  const state = { ...createInitialViewState(), joinStatus: 'joined', connectionStatus: 'connected', selectedDroneId: 'drone-1',
    droneTelemetry: { status: 'connected', devices: [{ deviceId: 'drone-1', topics: { global_position: {
      sourceTsUtcMs: 1000, observedAtUtcMs: 20000, payload: { position: { latitude: 1, longitude: 2 } },
    } } }] } };
  assert.match(renderParticipantView(state, 20100), /Position: 1.00000, 2.00000; state stale/);
  state.droneTelemetry.devices[0].topics.global_position.sourceTsUtcMs = 21000;
  assert.match(renderParticipantView(state, 20100), /Position: 1.00000, 2.00000; state unknown/);
  delete state.droneTelemetry.devices[0].topics.global_position.sourceTsUtcMs;
  assert.match(renderParticipantView(state, 20100), /Position: 1.00000, 2.00000; state unknown/);
  assert.match(renderParticipantView({ ...state, connectionStatus: 'disconnected' }, 20100), /Position: 1.00000, 2.00000; state disconnected/);
});


test('a missing selected drone does not silently switch the coordinate view to another entity', () => {
  const state = { ...createInitialViewState(), joinStatus: 'joined', connectionStatus: 'connected', selectedDroneId: 'drone-2',
    droneTelemetry: { status: 'connected', devices: [{ deviceId: 'drone-1', topics: { global_position: { observedAtUtcMs: 1000, sourceTsUtcMs: 1000, payload: { position: { latitude: 1, longitude: 2 } } } } }] },
    participants: [{ participantId: 'part-1', name: 'Owner', lastPosition: { lat: 5, lon: 6 } }] };
  const html = renderParticipantView(state, 1200);
  assert.match(html, /Selected drone unavailable/);
  assert.match(html, /id="map-panel"[^>]*data-selected-entity-id=""/);
  assert.doesNotMatch(html, /data-selected-entity-id="drone-1"/);
});


test('history pages enforce incident scope and monotonic cursors', () => {
  const initial = { ...createInitialViewState(), incidentId: 'inc-1', joinStatus: 'joined' };
  const first = applyHistoryPage(initial, { incidentId: 'inc-1', readOnly: true, hasMore: true, events: [{ incidentId: 'inc-1', seq: 2, kind: 'message_added', actorId: 'part-1', payload: { body: '<unsafe>' } }] });
  const second = applyHistoryPage(first, { incidentId: 'inc-1', readOnly: true, hasMore: false, events: [{ incidentId: 'inc-1', seq: 5, kind: 'marker_added', actorId: 'part-1', payload: { label: 'marker' } }] });
  assert.equal(second.historyCursor, 5);
  assert.equal(second.historyEvents.length, 2);
  assert.match(renderParticipantView(second), /&lt;unsafe&gt;/);
  assert.throws(() => applyHistoryPage(second, { incidentId: 'inc-2', readOnly: true, hasMore: false, events: [] }), /invalid-history-page/);
  assert.throws(() => applyHistoryPage(second, { incidentId: 'inc-1', readOnly: true, hasMore: false, events: [{ incidentId: 'inc-1', seq: 5 }] }), /invalid-history-order/);
  assert.throws(() => applyHistoryPage(second, { incidentId: 'inc-1', readOnly: true, hasMore: true, events: [] }), /invalid-history-page/);
  assert.throws(() => applyHistoryPage(second, { incidentId: 'inc-1', readOnly: true, hasMore: false, events: [{ incidentId: 'inc-2', seq: 6 }] }), /invalid-history-scope/);
});
