import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('demo launcher starts on loopback and shuts down on quit', async () => {
  const script = fileURLToPath(new URL('../src/demo.mjs', import.meta.url));
  const child = spawn(process.execPath, [script], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let output = '';
  let errorOutput = '';
  child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { errorOutput += chunk; });
  const exited = new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', (code) => resolve(code)); });
  try {
    const deadline = Date.now() + 15000;
    while (!/Local demo: http:\/\/127\.0\.0\.1:\d+/.test(output) && Date.now() < deadline && child.exitCode === null) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const address = output.match(/Local demo: (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
    assert.ok(address, `demo did not start: ${errorOutput}`);
    assert.equal((await fetch(`${address}/readyz`)).status, 200);
    assert.equal((await fetch(`${address}/demo/join-presets`)).status, 403);
    assert.equal((await fetch(`${address}/demo/join-presets`, { headers: { 'x-demo-request': '1', origin: 'https://example.com' } })).status, 403);
    const [response, concurrent] = await Promise.all(Array.from({ length: 2 }, () =>
      fetch(`${address}/demo/join-presets`, { headers: { 'x-demo-request': '1' } })));
    assert.equal(response.status, 200);
    const { presets } = await response.json();
    assert.equal(concurrent.status, 200);
    assert.deepEqual(await concurrent.json(), { presets });
    assert.equal(presets.length, 3);
    assert.equal(new Set(presets.map((p) => p.incidentId)).size, 1);
    assert.equal(new Set(presets.map((p) => p.participantName)).size, 3);
    const joined = await fetch(`${address}/v1/incidents/${presets[1].incidentId}/join`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(presets[1]) });
    assert.equal(joined.status, 201);
    assert.match(output, /Synthetic fleet and prerecorded sample only/);
    child.stdin.write('quit\n');
    assert.equal(await exited, 0);
    assert.match(output, /Demo stopped/);
    await assert.rejects(() => fetch(`${address}/readyz`));
  } finally { if (child.exitCode === null) child.kill(); }
});
