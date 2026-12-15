import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertSafeDataDir } from './config.mjs';

/**
 * Local JSON store confined to config.dataDir for synthetic incident-lifecycle tests.
 */
export function createIncidentStore(dataDir, testRoot) {
  const filePath = join(dataDir, 'incidents.json');
  const tmpPath = join(dataDir, 'incidents.json.tmp');

  function loadAll() {
    assertSafeDataDir(dataDir, testRoot);
    if (!existsSync(filePath)) return { incidents: {} };
    return JSON.parse(readFileSync(filePath, 'utf8'));
  }

  const sleepBuf = new Int32Array(new SharedArrayBuffer(4));

  function saveAll(state) {
    assertSafeDataDir(dataDir, testRoot);
    const payload = JSON.stringify(state, null, 2);
    writeFileSync(tmpPath, payload, 'utf8');
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        renameSync(tmpPath, filePath);
        return;
      } catch (err) {
        if ((err?.code !== 'EPERM' && err?.code !== 'EBUSY') || attempt === 4) {
          throw err;
        }
        Atomics.wait(sleepBuf, 0, 0, 5);
      }
    }
  }

  return { loadAll, saveAll };
}
