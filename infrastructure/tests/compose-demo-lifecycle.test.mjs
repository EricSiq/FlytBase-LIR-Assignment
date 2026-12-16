import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

test('interactive Compose demo shuts down its service and removes owned temporary data', { timeout: 180000 }, async () => {
  const launcher = fileURLToPath(new URL('../../testing-system/e2e/compose-demo.mjs', import.meta.url));
  const child = spawn(process.execPath, [launcher, '--serve'], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true });
  let output = '', root, stopping = false;
  const done = new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', (code, signal) => resolve({ code, signal })); });
  const capture = (data) => {
    output += data.toString();
    if (output.length > 100000) output = output.slice(-100000);
    const match = /Temporary data dir \(cleaned on exit\): ([^\r\n]+)/.exec(output);
    if (match && output.includes('Press Ctrl+C') && !stopping) {
      root = match[1].trim();
      stopping = true;
      child.send({ type: 'shutdown' });
    }
  };
  child.stdout.on('data', capture);
  child.stderr.on('data', capture);
  const timer = setTimeout(() => child.kill(), 165000);
  try {
    const result = await done;
    assert.equal(result.code, 0, `launcher exited ${result.code ?? result.signal}`);
    assert.ok(root, 'interactive launcher did not reach readiness');
    assert.match(output, /Participant invite token \(synthetic demo only\): [A-Za-z0-9._-]+/);
    assert.equal(existsSync(root), false, 'owned temporary data was not removed');
    assert.match(output, /Network lir-demo-[a-f0-9]+_default Removed/);
  } finally { clearTimeout(timer); if (child.exitCode === null && child.signalCode === null) child.kill(); }
});
