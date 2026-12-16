import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = resolve(dirname(fileURLToPath(import.meta.url)), '../../ml-engine/service.py');

/** Launch and own a loopback-only toy service. No token or URL is exposed to browsers. */
export async function startToyMlService({ python = 'python' } = {}) {
  const token = randomBytes(32).toString('hex');
  const child = spawn(python, ['-B', script], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '' } });
  child.stdin.on('error', () => {});
  const port = await new Promise((resolvePort, reject) => {
    let output = '';
    const timer = setTimeout(() => fail(), 5000);
    function fail() { clearTimeout(timer); child.kill(); reject(new Error('ml-service-start-failed')); }
    child.once('error', fail);
    child.once('exit', fail);
    child.stdout.on('data', (data) => {
      output += data.toString();
      if (output.length > 1024) return fail();
      if (!output.includes('\n')) return;
      try {
        const value = JSON.parse(output.trim());
        if (!Number.isInteger(value.port) || value.port < 1 || value.port > 65535) return fail();
        clearTimeout(timer); child.removeListener('error', fail); child.removeListener('exit', fail); child.stdout.removeAllListeners('data');
        resolvePort(value.port);
      } catch { fail(); }
    });
    child.stdin.end(token + '\n');
  });
  child.on('error', () => {});
  return {
    isRunning() { return child.exitCode === null && child.signalCode === null && !child.killed; },
    async infer(request, { signal } = {}) {
      const response = await fetch(`http://127.0.0.1:${port}/v1/infer`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(request), signal });
      if (!response.ok) throw new Error('ml-service-unavailable');
      const reader = response.body?.getReader();
      if (!reader) throw new Error('invalid-ml-output');
      const chunks = [];
      let length = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > 16384) { await reader.cancel(); throw new Error('invalid-ml-output'); }
        chunks.push(value);
      }
      return JSON.parse(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString('utf8'));
    },
    async close() {
      if (child.exitCode !== null || child.signalCode !== null) return;
      await new Promise((resolveClose) => {
        const timer = setTimeout(resolveClose, 3000);
        child.once('exit', () => { clearTimeout(timer); resolveClose(); });
        child.kill();
      });
    },
  };
}
