// Private child of v5-pilot.mjs: one owned, loopback-only synthetic service per case.
import { createIncidentServer } from '../../incident-service/src/server.mjs';
import { runTwoBrowserSlice } from './two-browser-slice.mjs';
import { verifyIsolatedTarget } from '../src/target-guard.mjs';
import { evaluateTwoParticipantSlice } from '../src/checks-slice.mjs';
import { lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

let input = '';
for await (const chunk of process.stdin) input += chunk;
const { kind, outDir } = JSON.parse(input);
if (!['healthy', 'missing-marker', 'missing-evidence'].includes(kind) || typeof outDir !== 'string') throw new Error('invalid-case');
const parent = dirname(outDir);
if (!basename(parent).startsWith('lir-v5-pilot-') || basename(outDir) !== kind
  || realpathSync(dirname(parent)) !== realpathSync(tmpdir())
  || lstatSync(parent).isSymbolicLink() || lstatSync(outDir).isSymbolicLink()
  || realpathSync(outDir) !== join(realpathSync(parent), kind)) throw new Error('unsafe-pilot-output');
const service = createIncidentServer(kind === 'missing-marker' ? { INCIDENT_TEST_DEFECT: 'suppress-marker-for-part-3' } : {});
try {
  const addr = await service.start();
  const origin = `http://${addr.host}:${addr.port}`;
  // A wrong nonce must fail before any browser action; the correct nonce is held in-process.
  const wrong = await verifyIsolatedTarget(origin, { expectedNonce: '00000000000000000000000000000000' });
  const correct = await verifyIsolatedTarget(origin, { expectedNonce: service.targetNonce });
  if (wrong.ok || !correct.ok) throw new Error('target-guard-failed');
  const result = await runTwoBrowserSlice({ targetUrl: origin, expectedNonce: service.targetNonce, outDir });
  let verdict = result.status;
  if (kind === 'missing-evidence' && result.evidencePath) {
    const evidence = JSON.parse(readFileSync(result.evidencePath, 'utf8'));
    const finding = evaluateTwoParticipantSlice({
      runId: 'pilot-missing-evidence', observedAtIso: new Date().toISOString(), targetVerified: true,
      environmentAvailable: true, expectedMarkerId: evidence.expectedMarkerId,
      expectedLatestSeq: evidence.expectedLatestSeq, serviceEvents: evidence.serviceEvents,
      browserEvidenceA: evidence.browserEvidenceA, browserEvidenceB: null,
    });
    verdict = finding.verdict;
    writeFileSync(`${outDir}/omitted-evidence-finding.json`, JSON.stringify({
      description: 'Controlled evaluator input omission; original captured evidence is retained.', finding,
    }, null, 2), { flag: 'wx' });
  }
  process.stdout.write(JSON.stringify({ verdict, underlyingVerdict: result.status, evidenceCaptured: Boolean(result.evidencePath), targetGuard: 'passed' }));
} catch {
  process.stdout.write(JSON.stringify({ verdict: 'BLOCKED', reason: 'case-execution-failed' }));
  process.exitCode = 1;
} finally {
  await service.close();
}
