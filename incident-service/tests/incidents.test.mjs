import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { getOwnedTestRoot } from '../src/config.mjs';
import { createIncidentServer } from '../src/server.mjs';

async function postJson(url, body, token) {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

test('two-participant incident lifecycle: create, invite/join, shared marker stream, and closure revocation', async () => {
  const srv = createIncidentServer({});
  const { host, port } = await srv.start();
  const base = `http://${host}:${port}`;

  try {
    const created = await postJson(`${base}/v1/incidents`, { title: 'Warehouse Fire', ownerName: 'Ops Lead' });
    assert.equal(created.status, 201);
    const { incidentId, ownerToken, inviteToken } = created.body;
    assert.ok(ownerToken.length >= 32 && inviteToken.length >= 32);

    const joined = await postJson(`${base}/v1/incidents/${incidentId}/join`, {
      inviteToken,
      participantName: 'Fire Chief',
    });
    assert.equal(joined.status, 201);
    const { participantId, participantToken } = joined.body;
    assert.equal(participantId, 'part-2');

    // Open SSE stream for participant and verify snapshot + live marker + closure termination.
    const streamRes = await fetch(`${base}/v1/incidents/${incidentId}/stream`, {
      headers: { authorization: `Bearer ${participantToken}` },
    });
    assert.equal(streamRes.status, 200);
    const reader = streamRes.body.getReader();
    const decoder = new TextDecoder();
    let sseText = '';
    const readUntil = async (needle) => {
      while (!sseText.includes(needle)) {
        const { value, done } = await reader.read();
        if (done) break;
        sseText += decoder.decode(value, { stream: true });
      }
      assert.ok(sseText.includes(needle), `expected "${needle}" in SSE stream`);
    };

    await readUntil('event: snapshot');
    assert.ok(sseText.includes('Fire Chief'));

    const markerRes = await postJson(
      `${base}/v1/incidents/${incidentId}/markers`,
      { label: 'Tank 3 north vent', lat: 12.9716, lon: 77.5946 },
      ownerToken,
    );
    assert.equal(markerRes.status, 201);
    await readUntil('event: marker_added');
    assert.ok(sseText.includes('Tank 3 north vent'));

    const viewRes = await fetch(`${base}/v1/incidents/${incidentId}`, {
      headers: { authorization: `Bearer ${participantToken}` },
    });
    assert.equal(viewRes.status, 200);
    const view = await viewRes.json();
    assert.equal(view.participants.length, 2);
    assert.equal(view.markers.length, 1);

    // Non-owner cannot close.
    const badClose = await postJson(`${base}/v1/incidents/${incidentId}/close`, {}, participantToken);
    assert.equal(badClose.status, 403);
    assert.equal(badClose.body.error, 'owner-role-required');

    // Owner closes -> active SSE stream terminates and live access is revoked.
    const closed = await postJson(`${base}/v1/incidents/${incidentId}/close`, {}, ownerToken);
    assert.equal(closed.status, 200);
    assert.equal(closed.body.status, 'closed');
    await readUntil('event: closed');
    const tail = await reader.read();
    assert.equal(tail.done, true);

    for (const req of [
      fetch(`${base}/v1/incidents/${incidentId}`, { headers: { authorization: `Bearer ${participantToken}` } }),
      fetch(`${base}/v1/incidents/${incidentId}/stream`, { headers: { authorization: `Bearer ${participantToken}` } }),
      fetch(`${base}/v1/incidents/${incidentId}`, { headers: { authorization: `Bearer ${ownerToken}` } }),
    ]) {
      const r = await req;
      assert.equal(r.status, 403);
      assert.equal((await r.json()).error, 'incident-closed');
    }

    const postCloseJoin = await postJson(`${base}/v1/incidents/${incidentId}/join`, {
      inviteToken,
      participantName: 'Late Outsider',
    });
    assert.equal(postCloseJoin.status, 403);
    assert.equal(postCloseJoin.body.error, 'incident-closed');

    const postCloseMarker = await postJson(
      `${base}/v1/incidents/${incidentId}/markers`,
      { label: 'After close', lat: 12.97, lon: 77.59 },
      ownerToken,
    );
    assert.equal(postCloseMarker.status, 403);
  } finally {
    await srv.close();
  }
});

test('enforces unauthorized, cross-incident, invite-scope, and malformed-input checks', async () => {
  const srv = createIncidentServer({});
  const { host, port } = await srv.start();
  const base = `http://${host}:${port}`;

  try {
    const incA = (await postJson(`${base}/v1/incidents`, { title: 'Incident A', ownerName: 'Owner A' })).body;
    const incB = (await postJson(`${base}/v1/incidents`, { title: 'Incident B', ownerName: 'Owner B' })).body;

    // Missing or invalid token -> 401 (including nonexistent incidentId to prevent probing).
    const noAuth = await fetch(`${base}/v1/incidents/${incA.incidentId}`);
    assert.equal(noAuth.status, 401);
    const badAuth = await fetch(`${base}/v1/incidents/${incA.incidentId}`, {
      headers: { authorization: 'Bearer invalid-token-value-123456' },
    });
    assert.equal(badAuth.status, 401);
    const probeNonExistent = await fetch(`${base}/v1/incidents/inc-does-not-exist`, {
      headers: { authorization: 'Bearer invalid-token-value-123456' },
    });
    assert.equal(probeNonExistent.status, 401);

    // Server-side join deduplication on clientEventId prevents duplicate roster entries.
    const j1 = await postJson(`${base}/v1/incidents/${incA.incidentId}/join`, {
      inviteToken: incA.inviteToken,
      participantName: 'Crew Retry',
      clientEventId: 'join-req-1',
    });
    const j2 = await postJson(`${base}/v1/incidents/${incA.incidentId}/join`, {
      inviteToken: incA.inviteToken,
      participantName: 'Crew Retry',
      clientEventId: 'join-req-1',
    });
    assert.equal(j1.status, 201);
    assert.equal(j2.status, 200);
    assert.equal(j2.body.deduplicated, true);
    assert.equal(j2.body.participantId, j1.body.participantId);
    assert.equal(j2.body.participantToken, j1.body.participantToken);

    const recoveredRead = await fetch(`${base}/v1/incidents/${incA.incidentId}`, {
      headers: { authorization: `Bearer ${j2.body.participantToken}` },
    });
    assert.equal(recoveredRead.status, 200);

    const joinConflict = await postJson(`${base}/v1/incidents/${incA.incidentId}/join`, {
      inviteToken: incA.inviteToken,
      participantName: 'Different Person',
      clientEventId: 'join-req-1',
    });
    assert.equal(joinConflict.status, 409);

    // Cross-incident invite token -> 403.
    const crossJoin = await postJson(`${base}/v1/incidents/${incB.incidentId}/join`, {
      inviteToken: incA.inviteToken,
      participantName: 'Intruder',
    });
    assert.equal(crossJoin.status, 403);
    assert.equal(crossJoin.body.error, 'invite-scope-denied');

    // Cross-incident read, stream, marker, close -> 403.
    const crossGet = await fetch(`${base}/v1/incidents/${incB.incidentId}`, {
      headers: { authorization: `Bearer ${incA.ownerToken}` },
    });
    assert.equal(crossGet.status, 403);
    assert.equal((await crossGet.json()).error, 'cross-incident-access-denied');

    const crossStream = await fetch(`${base}/v1/incidents/${incB.incidentId}/stream`, {
      headers: { authorization: `Bearer ${incA.ownerToken}` },
    });
    assert.equal(crossStream.status, 403);

    const crossMarker = await postJson(
      `${base}/v1/incidents/${incB.incidentId}/markers`,
      { label: 'Cross', lat: 12.97, lon: 77.59 },
      incA.ownerToken,
    );
    assert.equal(crossMarker.status, 403);

    const crossClose = await postJson(`${base}/v1/incidents/${incB.incidentId}/close`, {}, incA.ownerToken);
    assert.equal(crossClose.status, 403);

    // Body spoofing another incidentId -> 403.
    const spoofed = await postJson(
      `${base}/v1/incidents/${incA.incidentId}/markers`,
      { incidentId: incB.incidentId, label: 'Spoof', lat: 12.97, lon: 77.59 },
      incA.ownerToken,
    );
    assert.equal(spoofed.status, 403);

    // Malformed marker geometry -> 400.
    const badMarker = await postJson(
      `${base}/v1/incidents/${incA.incidentId}/markers`,
      { label: 'Bad', lat: 999, lon: 77.59 },
      incA.ownerToken,
    );
    assert.equal(badMarker.status, 400);
  } finally {
    await srv.close();
  }
});

test('persists closed state across server restart in isolated test storage', async () => {
  const testRoot = getOwnedTestRoot();
  const dataDir = mkdtempSync(join(testRoot, 'persist-'));
  const srv1 = createIncidentServer({ INCIDENT_DATA_DIR: dataDir });
  let srv2;

  try {
    const a1 = await srv1.start();
    const created = await postJson(`http://${a1.host}:${a1.port}/v1/incidents`, {
      title: 'Restart Check',
      ownerName: 'Owner',
    });
    const { incidentId, ownerToken, inviteToken } = created.body;
    const joined = await postJson(`http://${a1.host}:${a1.port}/v1/incidents/${incidentId}/join`, {
      inviteToken,
      participantName: 'Crew 1',
    });
    assert.equal(joined.status, 201);
    await postJson(`http://${a1.host}:${a1.port}/v1/incidents/${incidentId}/close`, {}, ownerToken);
    await srv1.close();

    srv2 = createIncidentServer({ INCIDENT_DATA_DIR: dataDir });
    const a2 = await srv2.start();
    const afterRestart = await fetch(`http://${a2.host}:${a2.port}/v1/incidents/${incidentId}`, {
      headers: { authorization: `Bearer ${joined.body.participantToken}` },
    });
    assert.equal(afterRestart.status, 403);
    assert.equal((await afterRestart.json()).error, 'incident-closed');
  } finally {
    await srv1.close();
    await srv2?.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('late-join catch-up and read-only incident history enforce authorization, write rejection, and closure', async () => {
  const srv = createIncidentServer({});
  const { host, port } = await srv.start();
  const base = `http://${host}:${port}`;

  try {
    const incA = (await postJson(`${base}/v1/incidents`, { title: 'History A', ownerName: 'Owner A' })).body;
    const incB = (await postJson(`${base}/v1/incidents`, { title: 'History B', ownerName: 'Owner B' })).body;

    // Owner A posts a position and a marker before the late joiner arrives.
    const posRes = await postJson(`${base}/v1/incidents/${incA.incidentId}/position`, {
      lat: 12.9716,
      lon: 77.5946,
      sourceTimestampUtcMs: Date.now(),
    }, incA.ownerToken);
    assert.equal(posRes.status, 201);
    const markerRes = await postJson(`${base}/v1/incidents/${incA.incidentId}/markers`, {
      label: 'Pre-join hazard',
      lat: 12.9720,
      lon: 77.5950,
    }, incA.ownerToken);
    assert.equal(markerRes.status, 201);

    // Late joiner joins and catches up via snapshot + read-only history.
    const lateJoin = await postJson(`${base}/v1/incidents/${incA.incidentId}/join`, {
      inviteToken: incA.inviteToken,
      participantName: 'Late Responder',
    });
    assert.equal(lateJoin.status, 201);
    const lateToken = lateJoin.body.participantToken;

    const histRes = await fetch(`${base}/v1/incidents/${incA.incidentId}/history?sinceSeq=0&limit=10`, {
      headers: { authorization: `Bearer ${lateToken}` },
    });
    assert.equal(histRes.status, 200);
    const hist = await histRes.json();
    assert.equal(hist.readOnly, true);
    assert.equal(hist.markers.length, 1);
    assert.equal(hist.markers[0].label, 'Pre-join hazard');
    assert.ok(hist.events.some((e) => e.kind === 'participant_position'));
    assert.ok(hist.events.some((e) => e.kind === 'marker_added'));
    assert.ok(hist.events.some((e) => e.kind === 'participant_joined'));

    // Write rejection on read-only history endpoint.
    const writeHist = await postJson(`${base}/v1/incidents/${incA.incidentId}/history`, { fake: true }, lateToken);
    assert.equal(writeHist.status, 405);
    assert.equal(writeHist.body.error, 'read-only-history');

    // Cross-incident denial on history endpoint.
    const crossHist = await fetch(`${base}/v1/incidents/${incA.incidentId}/history`, {
      headers: { authorization: `Bearer ${incB.ownerToken}` },
    });
    assert.equal(crossHist.status, 403);
    assert.equal((await crossHist.json()).error, 'cross-incident-access-denied');

    // Closure revokes history access too (post-closure reviewer policy remains unresolved).
    await postJson(`${base}/v1/incidents/${incA.incidentId}/close`, {}, incA.ownerToken);
    const postCloseHist = await fetch(`${base}/v1/incidents/${incA.incidentId}/history`, {
      headers: { authorization: `Bearer ${lateToken}` },
    });
    assert.equal(postCloseHist.status, 403);
    assert.equal((await postCloseHist.json()).error, 'incident-closed');

    const outsiderCloseHist = await fetch(`${base}/v1/incidents/${incA.incidentId}/history`, {
      headers: { authorization: `Bearer ${incB.ownerToken}` },
    });
    assert.equal(outsiderCloseHist.status, 403);
  } finally {
    await srv.close();
  }
});

test('advanceClockMs consistently drives join, position, marker, and freshness evaluations', async () => {
  const srv = createIncidentServer({});
  try {
    const { host, port } = await srv.start();
    const base = `http://${host}:${port}`;
    const created = await postJson(`${base}/v1/incidents`, { title: 'Clock Check', ownerName: 'Owner' });
    const { incidentId, ownerToken, inviteToken } = created.body;
    const joined = await postJson(`${base}/v1/incidents/${incidentId}/join`, { inviteToken, participantName: 'Crew 1' });
    const pToken = joined.body.participantToken;

    const pos = await postJson(`${base}/v1/incidents/${incidentId}/position`, { lat: 12.97, lon: 77.59, sourceTimestampUtcMs: Date.now() }, pToken);
    assert.equal(pos.status, 201);
    srv.advanceClockMs(20000);
    const snap = await (await fetch(`${base}/v1/incidents/${incidentId}`, {
      headers: { authorization: `Bearer ${ownerToken}` },
    })).json();
    const crew = snap.participants.find((p) => p.participantId === joined.body.participantId);
    assert.equal(crew.freshness.state, 'stale');
  } finally {
    await srv.close();
  }
});

test('authorized participant-to-participant and incident-wide messaging enforces audience, reconnect, cross-incident, and persistence', async () => {
  const testRoot = getOwnedTestRoot();
  const dataDir = mkdtempSync(join(testRoot, 'msg-persist-'));
  const srv1 = createIncidentServer({ INCIDENT_DATA_DIR: dataDir });
  let srv2;
  try {
    const a1 = await srv1.start();
    const base1 = `http://${a1.host}:${a1.port}`;
    const incA = (await postJson(`${base1}/v1/incidents`, { title: 'Msg A', ownerName: 'Owner A' })).body;
    const incB = (await postJson(`${base1}/v1/incidents`, { title: 'Msg B', ownerName: 'Owner B' })).body;
    const p2 = (await postJson(`${base1}/v1/incidents/${incA.incidentId}/join`, { inviteToken: incA.inviteToken, participantName: 'Crew 2' })).body;
    const p3 = (await postJson(`${base1}/v1/incidents/${incA.incidentId}/join`, { inviteToken: incA.inviteToken, participantName: 'Crew 3' })).body;

    // Broadcast + targeted message.
    const broadcastRes = await postJson(`${base1}/v1/incidents/${incA.incidentId}/messages`, {
      body: 'Pull back from east wall', audience: 'all', urgency: 'urgent', clientEventId: 'msg-all-1',
    }, incA.ownerToken);
    assert.equal(broadcastRes.status, 201);
    assert.deepEqual(broadcastRes.body.delivery.recipientIds, [p2.participantId, p3.participantId]);
    assert.deepEqual(broadcastRes.body.delivery.received, {});

    const directRes = await postJson(`${base1}/v1/incidents/${incA.incidentId}/messages`, {
      body: 'Crew 2 check valve 4', audience: [p2.participantId], urgency: 'normal', clientEventId: 'msg-p2-1',
    }, incA.ownerToken);
    assert.equal(directRes.status, 201);

    // The same client id from another sender must not collapse distinct messages in the UI.
    const collision = await postJson(`${base1}/v1/incidents/${incA.incidentId}/messages`, {
      body: 'Distinct sender event', audience: [incA.participantId ?? 'part-1'], clientEventId: 'msg-p2-1',
    }, p2.participantToken);
    assert.equal(collision.status, 201);
    assert.notEqual(collision.body.eventId, directRes.body.eventId);

    // Unsupported mediaType & unknown audience & cross-incident rejections.
    const mediaRej = await postJson(`${base1}/v1/incidents/${incA.incidentId}/messages`, {
      body: 'photo', mediaType: 'image/png',
    }, p2.participantToken);
    assert.equal(mediaRej.status, 400);
    assert.equal(mediaRej.body.error, 'unsupported-message-type');

    const unknownAud = await postJson(`${base1}/v1/incidents/${incA.incidentId}/messages`, {
      body: 'hi', audience: ['part-999'],
    }, p2.participantToken);
    assert.equal(unknownAud.status, 400);

    const crossPost = await postJson(`${base1}/v1/incidents/${incA.incidentId}/messages`, {
      body: 'intruder',
    }, incB.ownerToken);
    assert.equal(crossPost.status, 403);

    // Audience filtering on GET /incidents/:id (reconnect catch-up) and GET /history.
    const stateP2 = await (await fetch(`${base1}/v1/incidents/${incA.incidentId}?sinceSeq=0`, {
      headers: { authorization: `Bearer ${p2.participantToken}` },
    })).json();
    const stateP3 = await (await fetch(`${base1}/v1/incidents/${incA.incidentId}?sinceSeq=0`, {
      headers: { authorization: `Bearer ${p3.participantToken}` },
    })).json();
    assert.equal(stateP2.messages.length, 3);
    assert.equal(stateP3.messages.length, 1);
    assert.equal(stateP3.messages[0].eventId, broadcastRes.body.eventId);
    assert.equal(stateP3.missedEvents.some((e) => e.payload?.eventId === directRes.body.eventId), false);

    const histP3 = await (await fetch(`${base1}/v1/incidents/${incA.incidentId}/history?sinceSeq=0`, {
      headers: { authorization: `Bearer ${p3.participantToken}` },
    })).json();
    assert.equal(histP3.events.some((e) => e.payload?.eventId === directRes.body.eventId), false);

    // Persistence across restart + closure write denial.
    await srv1.close();
    srv2 = createIncidentServer({ INCIDENT_DATA_DIR: dataDir });
    const a2 = await srv2.start();
    const base2 = `http://${a2.host}:${a2.port}`;
    const afterRestartP2 = await (await fetch(`${base2}/v1/incidents/${incA.incidentId}`, {
      headers: { authorization: `Bearer ${p2.participantToken}` },
    })).json();
    assert.equal(afterRestartP2.messages.length, 3);

    await postJson(`${base2}/v1/incidents/${incA.incidentId}/close`, {}, incA.ownerToken);
    const afterClose = await postJson(`${base2}/v1/incidents/${incA.incidentId}/messages`, { body: 'late' }, p2.participantToken);
    assert.equal(afterClose.status, 403);
  } finally {
    await srv1.close();
    if (srv2) await srv2.close();
  }
});


test('client receipt is scoped, idempotent, and retained across restart', async () => {
  const testRoot = getOwnedTestRoot();
  const dataDir = mkdtempSync(join(testRoot, 'receipt-persist-'));
  const first = createIncidentServer({ INCIDENT_DATA_DIR: dataDir });
  let second;
  try {
    const { host, port } = await first.start();
    const origin = `http://${host}:${port}`;
    const incident = (await postJson(`${origin}/v1/incidents`, { title: 'Receipt', ownerName: 'Owner' })).body;
    const other = (await postJson(`${origin}/v1/incidents`, { title: 'Other', ownerName: 'Other owner' })).body;
    const a = (await postJson(`${origin}/v1/incidents/${incident.incidentId}/join`, { inviteToken: incident.inviteToken, participantName: 'A' })).body;
    const b = (await postJson(`${origin}/v1/incidents/${incident.incidentId}/join`, { inviteToken: incident.inviteToken, participantName: 'B' })).body;
    const sent = await postJson(`${origin}/v1/incidents/${incident.incidentId}/messages`, { body: 'Check the gate', audience: [a.participantId] }, incident.ownerToken);
    const receiptPath = `${origin}/v1/incidents/${incident.incidentId}/messages/${sent.body.eventId}/receipt`;
    assert.equal((await postJson(receiptPath, {}, b.participantToken)).status, 404);
    assert.equal((await postJson(receiptPath, {}, other.ownerToken)).status, 403);
    assert.equal((await postJson(receiptPath, {}, incident.ownerToken)).status, 404);
    const late = (await postJson(`${origin}/v1/incidents/${incident.incidentId}/join`, { inviteToken: incident.inviteToken, participantName: 'Late' })).body;
    assert.equal((await postJson(receiptPath, {}, late.participantToken)).status, 404);
    const receipt = await postJson(receiptPath, {}, a.participantToken);
    assert.equal(receipt.status, 201);
    assert.equal((await postJson(receiptPath, {}, a.participantToken)).body.deduplicated, true);
    const ackPath = `${origin}/v1/incidents/${incident.incidentId}/messages/${sent.body.eventId}/acknowledgement`;
    assert.equal((await postJson(ackPath, {}, b.participantToken)).status, 404);
    assert.equal((await postJson(ackPath, {}, other.ownerToken)).status, 403);
    assert.equal((await postJson(ackPath, {}, incident.ownerToken)).status, 404);
    assert.equal((await postJson(ackPath, {}, a.participantToken)).status, 201);
    assert.equal((await postJson(ackPath, {}, a.participantToken)).body.deduplicated, true);
    const senderState = await (await fetch(`${origin}/v1/incidents/${incident.incidentId}`, { headers: { authorization: `Bearer ${incident.ownerToken}` } })).json();
    const recipientState = await (await fetch(`${origin}/v1/incidents/${incident.incidentId}`, { headers: { authorization: `Bearer ${a.participantToken}` } })).json();
    const outsiderState = await (await fetch(`${origin}/v1/incidents/${incident.incidentId}`, { headers: { authorization: `Bearer ${b.participantToken}` } })).json();
    assert.ok(Number.isFinite(senderState.messages[0].delivery.received[a.participantId]));
    assert.ok(Number.isFinite(senderState.messages[0].delivery.acknowledged[a.participantId]));
    assert.equal(recipientState.messages[0].delivery, undefined);
    assert.equal(recipientState.messages[0].receivedByYou, true);
    assert.equal(recipientState.messages[0].acknowledgedByYou, true);
    assert.equal(outsiderState.messages.length, 0);
    assert.equal(outsiderState.missedEvents.some((e) => e.kind === 'message_receipt' || e.kind === 'message_acknowledgement'), false);
    await first.close();
    second = createIncidentServer({ INCIDENT_DATA_DIR: dataDir });
    const addr = await second.start();
    const after = await (await fetch(`http://${addr.host}:${addr.port}/v1/incidents/${incident.incidentId}`, { headers: { authorization: `Bearer ${incident.ownerToken}` } })).json();
    assert.ok(Number.isFinite(after.messages[0].delivery.received[a.participantId]));
    assert.ok(Number.isFinite(after.messages[0].delivery.acknowledged[a.participantId]));
    await postJson(`http://${addr.host}:${addr.port}/v1/incidents/${incident.incidentId}/close`, {}, incident.ownerToken);
    assert.equal((await postJson(`http://${addr.host}:${addr.port}/v1/incidents/${incident.incidentId}/messages/${sent.body.eventId}/receipt`, {}, a.participantToken)).status, 403);
  } finally { await first.close(); if (second) await second.close(); }
});
