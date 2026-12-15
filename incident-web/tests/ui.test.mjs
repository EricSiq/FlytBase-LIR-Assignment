import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createIncidentServer } from '../../incident-service/src/server.mjs';
import { fetchIncidentState, joinIncident, postSharedMarker } from '../src/client.mjs';
import {
  PROVISIONAL_THRESHOLDS_MS,
  applyMarkerEvent,
  applySnapshot,
  computeItemFreshness,
  createInitialViewState,
  renderParticipantView,
} from '../src/state.mjs';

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
      { participantId: 'p-1', name: 'Stationary Live', lastPosition: { receivedAtUtcMs: t0, stationarySinceUtcMs: t0 - 600000 } },
      { participantId: 'p-2', name: 'Silent Stale', lastPosition: { receivedAtUtcMs: t0 - 20000 } },
    ],
    markers: [
      { eventId: 'm-old', actorId: 'p-2', label: 'Old pin', geometry: { lat: 12.9, lon: 77.5 }, receivedAtUtcMs: t0 - 20000 },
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
