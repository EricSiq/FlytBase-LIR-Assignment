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
