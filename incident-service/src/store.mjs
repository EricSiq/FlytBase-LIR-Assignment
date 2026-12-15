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

  function saveAll(state) {
    assertSafeDataDir(dataDir, testRoot);
    writeFileSync(tmpPath, JSON.stringify(state, null, 2), 'utf8');
    renameSync(tmpPath, filePath);
  }

  return { loadAll, saveAll };
}
