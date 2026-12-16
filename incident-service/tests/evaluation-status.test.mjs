import test from 'node:test';
import assert from 'node:assert/strict';
import { createIncidentServer } from '../src/server.mjs';

test('evaluation status remains blocked and owner scoped', async () => {
  const server = createIncidentServer({});
  try {
    const address = await server.start();
    const base = `http://${address.host}:${address.port}`;
    const create = async (title) => (await (await fetch(`${base}/v1/incidents`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title, ownerName: 'Owner' }) })).json());
    const first = await create('First');
    const second = await create('Second');
    const participant = await (await fetch(`${base}/v1/incidents/${first.incidentId}/join`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ inviteToken: first.inviteToken, participantName: 'Crew' }) })).json();
    const url = `${base}/v1/incidents/${first.incidentId}/evaluation-status`;
    assert.equal((await fetch(url)).status, 401);
    for (const token of [second.ownerToken, participant.participantToken]) assert.equal((await fetch(url, { headers: { authorization: `Bearer ${token}` } })).status, 403);
    const response = await fetch(url, { headers: { authorization: `Bearer ${first.ownerToken}` } });
    assert.deepEqual(await response.json(), { schemaVersion: 1, status: 'BLOCKED', reason: 'approved-held-out-evaluation-unavailable', datasetStatus: 'unapproved', blindEvaluationStatus: 'BLOCKED', baselines: [] });
  } finally { await server.close(); }
});
