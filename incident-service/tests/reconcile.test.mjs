import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createIncidentServer } from '../src/server.mjs';

async function postJson(url, body, token) {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

test('two sessions preserve source/time context, uncertainty, and strict event ordering', async () => {
  const srv = createIncidentServer({});
  const { host, port } = await srv.start();
  const base = `http://${host}:${port}`;

  try {
    const created = await postJson(`${base}/v1/incidents`, { title: 'Park Search', ownerName: 'Coordinator' });
    const { incidentId, ownerToken, inviteToken } = created.body;
    const joined = await postJson(`${base}/v1/incidents/${incidentId}/join`, {
      inviteToken,
      participantName: 'Searcher 1',
    });
    const { participantToken } = joined.body;

    // Position with missing sourceTimestampUtcMs -> uncertainty recorded honestly.
    const posNoTs = await postJson(
      `${base}/v1/incidents/${incidentId}/position`,
      { lat: 12.971, lon: 77.594, clientEventId: 'pos-1' },
      participantToken,
    );
    assert.equal(posNoTs.status, 201);
    assert.equal(posNoTs.body.uncertainty, 'source-timestamp-missing');
    assert.equal(posNoTs.body.actorId, 'part-2');
    assert.ok(Number.isSafeInteger(posNoTs.body.receivedAtUtcMs));

    // Marker with future source clock -> skew uncertainty recorded.
    const futureTs = Date.now() + 5000;
    const markerRes = await postJson(
      `${base}/v1/incidents/${incidentId}/markers`,
      { label: 'North trailhead', lat: 12.975, lon: 77.599, sourceTimestampUtcMs: futureTs, clientEventId: 'm-1' },
      ownerToken,
    );
    assert.equal(markerRes.status, 201);
    assert.match(markerRes.body.uncertainty, /^source-clock-ahead-by-\d+ms$/);
    assert.equal(markerRes.body.createdAtUtcMs, futureTs);

    const view = await (await fetch(`${base}/v1/incidents/${incidentId}`, {
      headers: { authorization: `Bearer ${participantToken}` },
    })).json();
    assert.equal(view.latestSeq, 3);
    assert.deepEqual(view.missedEvents.map((e) => e.seq), [1, 2, 3]);
    assert.equal(view.participants[1].freshness.state, 'unavailable'); // Product contract has five states; uncertainty is explicit.
    assert.equal(view.participants[1].freshness.uncertainty, 'source-timestamp-missing');
    assert.equal(view.participants[0].freshness.state, 'unavailable');
  } finally {
    await srv.close();
  }
});

test('deduplicates repeated position and marker events idempotently', async () => {
  const srv = createIncidentServer({});
  const { host, port } = await srv.start();
  const base = `http://${host}:${port}`;

  try {
    const { incidentId, ownerToken, inviteToken } = (await postJson(`${base}/v1/incidents`, {
      title: 'Dedup Check',
      ownerName: 'Owner',
    })).body;
    const { participantToken } = (await postJson(`${base}/v1/incidents/${incidentId}/join`, {
      inviteToken,
      participantName: 'Crew',
    })).body;

    const p1 = await postJson(`${base}/v1/incidents/${incidentId}/position`, {
      lat: 12.9, lon: 77.5, sourceTimestampUtcMs: Date.now(), clientEventId: 'dup-pos-1',
    }, participantToken);
    const p2 = await postJson(`${base}/v1/incidents/${incidentId}/position`, {
      lat: 12.9, lon: 77.5, sourceTimestampUtcMs: Date.now(), clientEventId: 'dup-pos-1',
    }, participantToken);
    assert.equal(p1.status, 201);
    assert.equal(p1.body.deduplicated, false);
    assert.equal(p2.status, 200);
    assert.equal(p2.body.deduplicated, true);
    assert.equal(p2.body.seq, p1.body.seq);

    const m1 = await postJson(`${base}/v1/incidents/${incidentId}/markers`, {
      label: 'Gate', lat: 12.91, lon: 77.51, clientEventId: 'dup-m-1',
    }, ownerToken);
    const m2 = await postJson(`${base}/v1/incidents/${incidentId}/markers`, {
      label: 'Gate', lat: 12.91, lon: 77.51, clientEventId: 'dup-m-1',
    }, ownerToken);
    assert.equal(m1.status, 201);
    assert.equal(m2.status, 200);
    assert.equal(m2.body.deduplicated, true);
    assert.equal(m2.body.seq, m1.body.seq);

    const view = await (await fetch(`${base}/v1/incidents/${incidentId}`, {
      headers: { authorization: `Bearer ${ownerToken}` },
    })).json();
    assert.equal(view.markers.length, 1);
    assert.equal(view.latestSeq, 3);
  } finally {
    await srv.close();
  }
});

test('reconciles missed ordered events after disconnect/reconnect and enforces incident isolation', async () => {
  const srv = createIncidentServer({});
  const { host, port } = await srv.start();
  const base = `http://${host}:${port}`;

  try {
    const incA = (await postJson(`${base}/v1/incidents`, { title: 'Inc A', ownerName: 'Owner A' })).body;
    const incB = (await postJson(`${base}/v1/incidents`, { title: 'Inc B', ownerName: 'Owner B' })).body;
    const { participantToken } = (await postJson(`${base}/v1/incidents/${incA.incidentId}/join`, {
      inviteToken: incA.inviteToken,
      participantName: 'Crew A',
    })).body;

    // Participant opens SSE at seq=1, then disconnects.
    const s1 = await fetch(`${base}/v1/incidents/${incA.incidentId}/stream`, {
      headers: { authorization: `Bearer ${participantToken}` },
    });
    const r1 = s1.body.getReader();
    await r1.read();
    await r1.cancel();

    // While disconnected, Owner A posts position (seq=2) and marker (seq=3).
    await postJson(`${base}/v1/incidents/${incA.incidentId}/position`, {
      lat: 12.95, lon: 77.55, sourceTimestampUtcMs: Date.now(), clientEventId: 'owner-pos',
    }, incA.ownerToken);
    await postJson(`${base}/v1/incidents/${incA.incidentId}/markers`, {
      label: 'Staging', lat: 12.96, lon: 77.56, sourceTimestampUtcMs: Date.now(), clientEventId: 'owner-m',
    }, incA.ownerToken);

    // Reconnect via GET ?sinceSeq=1.
    const catchup = await (await fetch(`${base}/v1/incidents/${incA.incidentId}?sinceSeq=1`, {
      headers: { authorization: `Bearer ${participantToken}` },
    })).json();
    assert.deepEqual(catchup.missedEvents.map((e) => e.seq), [2, 3]);
    assert.equal(catchup.latestSeq, 3);

    // Reconnect via SSE with Last-Event-ID: 1.
    const s2 = await fetch(`${base}/v1/incidents/${incA.incidentId}/stream`, {
      headers: { authorization: `Bearer ${participantToken}`, 'last-event-id': '1' },
    });
    const r2 = s2.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    while (!buf.includes('event: snapshot')) {
      const { value, done } = await r2.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
    }
    await r2.cancel();
    assert.ok(buf.includes('id: 2\nevent: participant_position'));
    assert.ok(buf.includes('id: 3\nevent: marker_added'));
    assert.ok(buf.includes('"latestSeq":3'));

    // Invalid sinceSeq -> 400; cross-incident position -> 403.
    const badSeq = await fetch(`${base}/v1/incidents/${incA.incidentId}?sinceSeq=-1`, {
      headers: { authorization: `Bearer ${participantToken}` },
    });
    assert.equal(badSeq.status, 400);

    const crossPos = await postJson(`${base}/v1/incidents/${incB.incidentId}/position`, {
      lat: 12.9, lon: 77.5,
    }, participantToken);
    assert.equal(crossPos.status, 403);
    assert.equal(crossPos.body.error, 'cross-incident-access-denied');
  } finally {
    await srv.close();
  }
});
