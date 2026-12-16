import test from 'node:test';
import assert from 'node:assert/strict';
import { createIncidentServer } from '../src/server.mjs';

test('owner prefill requires an explicitly enabled private demo code', async () => {
  const preset = { code: 'private-test-code', incidentId: 'inc-test', ownerToken: 'private-owner-token' };
  for (const enabled of [false, true]) {
    const server = createIncidentServer({}, { enableDemoJoinPresets: enabled, demoOwnerPreset: preset });
    try {
      const { host, port } = await server.start();
      const base = `http://${host}:${port}`;
      const request = (headers = {}) => fetch(`${base}/demo/owner-preset`, { method: 'POST', headers });
      assert.equal((await request()).status, enabled ? 403 : 404);
      assert.equal((await request({ 'x-demo-owner-code': preset.code, origin: 'https://example.com' })).status, enabled ? 403 : 404);
      const response = await request({ 'x-demo-owner-code': preset.code });
      assert.equal(response.status, enabled ? 200 : 404);
      if (enabled) {
        assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.deepEqual(await response.json(), { incidentId: preset.incidentId, ownerToken: preset.ownerToken });
      }
      const html = await (await fetch(base)).text();
      assert.ok(!html.includes(preset.ownerToken));
      assert.ok(!html.includes('private-test-code'));
    } finally { await server.close(); }
  }
});
