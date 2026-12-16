import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialInvestigatorState, renderInvestigatorHtml } from '../src/investigator-view.mjs';

test('renderInvestigatorHtml renders idle, loading, empty, error, and 4-verdict semantic states without model scores', () => {
  const idleHtml = renderInvestigatorHtml(createInitialInvestigatorState());
  assert.ok(idleHtml.includes('observation scope or clock evidence is unverified'));
  assert.ok(idleHtml.includes('No operational or real-time claim'));
  assert.ok(idleHtml.includes('type="password"'));
  assert.ok(idleHtml.includes('local SHA-256 byte integrity'));

  const loadingHtml = renderInvestigatorHtml({ ...createInitialInvestigatorState(), status: 'loading' });
  assert.ok(loadingHtml.includes('Loading authorized synthetic findings...'));
  assert.ok(loadingHtml.includes('disabled'));

  const emptyHtml = renderInvestigatorHtml({ ...createInitialInvestigatorState(), incidentId: 'inc-1', status: 'empty' });
  assert.ok(emptyHtml.includes('No synthetic findings recorded for this incident.'));

  const errHtml = renderInvestigatorHtml({ ...createInitialInvestigatorState(), incidentId: 'inc-1', status: 'error', error: 'cross-incident-access-denied' });
  assert.ok(errHtml.includes('role="alert"'));
  assert.ok(errHtml.includes('token belongs to a different incident'));

  const readyHtml = renderInvestigatorHtml({
    incidentId: 'inc-1',
    status: 'ready',
    error: null,
    findings: [
      {
        finding: { findingId: 'f-1', requirementId: 'T4.1', ruleId: 'r-1', verdict: 'PASS', evidenceRefs: ['ev-1', 'ev-missing'], uncertainty: [], scenarioId: 'marker-reconnect', runId: 'run-1', policyVersion: 'v1', observedAt: '2026-12-16T09:00:00Z', reproduction: 'Inspect <script> marker' },
        evidenceItems: [{ refId: 'ev-1', summary: 'Matched marker.' }],
        sourceKind: 'imported-test-artifact',
        importMetadata: { runId: 'run-1', manifestSha256: 'a'.repeat(64), verifiedArtifacts: [{ refId: 'ev-1', name: 'ev-1.json', sha256: 'b'.repeat(64), bytes: 12 }] },
      },
      { finding: { findingId: 'f-2', requirementId: 'T4.2', ruleId: 'r-2', verdict: 'FAIL', evidenceRefs: ['ev-2'], uncertainty: [] }, evidenceItems: [], sourceKind: 'manual-summary' },
      { finding: { findingId: 'f-3', requirementId: 'T4.3', ruleId: 'r-3', verdict: 'INCONCLUSIVE', evidenceRefs: [], uncertainty: ['Missing clock bound'] }, evidenceItems: [] },
      { finding: { findingId: 'f-4', requirementId: 'T5.3', ruleId: 'r-4', verdict: 'BLOCKED', evidenceRefs: [], uncertainty: ['OS isolation blocked'] }, evidenceItems: [] },
    ],
  });
  assert.ok(readyHtml.includes('<th scope="col">Verdict</th>'));
  assert.ok(readyHtml.includes('<caption>Authorized synthetic testing findings'));
  assert.ok(readyHtml.includes('Imported test artifact'));
  assert.ok(readyHtml.includes('Local SHA-256 verified bytes only (unauthenticated provenance)'));
  assert.ok(readyHtml.includes('class="finding-card"'));
  assert.ok(readyHtml.includes('class="artifact-list"'));
  assert.ok(readyHtml.includes('Source: Manual owner summary'));
  assert.ok(readyHtml.includes('Verdict: PASS'));
  assert.ok(readyHtml.includes('Verdict: FAIL'));
  assert.ok(readyHtml.includes('Verdict: INCONCLUSIVE'));
  assert.ok(readyHtml.includes('Verdict: BLOCKED'));
  assert.ok(readyHtml.includes('Inspect evidence: ev-1'));
  assert.ok(readyHtml.includes('aria-expanded="false"'));
  assert.ok(readyHtml.includes('Matched marker.'));
  assert.ok(readyHtml.includes('not verified against artifact content'));
  assert.ok(readyHtml.includes('<code>ev-missing</code>'));
  assert.ok(readyHtml.includes('Evidence details unavailable from service for refs:'));
  assert.ok(readyHtml.includes('Missing clock bound'));
  assert.ok(readyHtml.includes('Finding context and reproduction'));
  assert.ok(readyHtml.includes('marker-reconnect'));
  assert.ok(readyHtml.includes('Inspect &lt;script&gt; marker'));
  assert.ok(readyHtml.includes('Not recorded'));

  const drillHtml = renderInvestigatorHtml({
    incidentId: 'inc-1',
    status: 'ready',
    error: null,
    findings: [
      {
        finding: { findingId: 'f-1', requirementId: 'T4.1', ruleId: 'r-1', verdict: 'FAIL', evidenceRefs: ['ev-1'], uncertainty: [] },
        evidenceItems: [{ refId: 'ev-1', summary: 'Owner summary.' }],
        sourceKind: 'imported-test-artifact',
        importMetadata: { runId: 'run-1', manifestSha256: 'a'.repeat(64), verifiedArtifacts: [{ refId: 'ev-1', name: 'ev-1.json', sha256: 'b'.repeat(64), bytes: 42 }] },
      },
    ],
    evidenceDetails: {
      'f-1::ev-1': {
        expanded: true,
        status: 'ready',
        error: null,
        data: {
          name: 'ev-1.json',
          bytes: 42,
          sha256: 'b'.repeat(64),
          rawJson: '{"note":"<script>alert(1)</script>"}',
          parsed: { expectedMarkerId: 'evt-1', expectedLatestSeq: 4, browserEvidenceB: { visible: false, latestSeq: 3, reconnected: true } },
        },
      },
    },
  });
  assert.ok(drillHtml.includes('Hide evidence: ev-1'));
  assert.ok(drillHtml.includes('aria-expanded="true"'));
  assert.ok(drillHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!drillHtml.includes('<script>alert(1)</script>'));
  assert.ok(drillHtml.includes('Browser B: visible=false, seq=3, reconnected=true'));

  const errDrillHtml = renderInvestigatorHtml({
    incidentId: 'inc-1',
    status: 'ready',
    error: null,
    findings: [
      {
        finding: { findingId: 'f-1', requirementId: 'T4.1', ruleId: 'r-1', verdict: 'FAIL', evidenceRefs: ['ev-1'], uncertainty: [] },
        evidenceItems: [],
        sourceKind: 'imported-test-artifact',
        importMetadata: { runId: 'run-1', manifestSha256: 'a'.repeat(64), verifiedArtifacts: [{ refId: 'ev-1', name: 'ev-1.json', sha256: 'b'.repeat(64), bytes: 42 }] },
      },
    ],
    evidenceDetails: {
      'f-1::ev-1': { expanded: true, status: 'error', error: 'evidence-digest-mismatch', data: null },
    },
  });
  assert.ok(errDrillHtml.includes('stored bytes do not match recorded SHA-256 digest'));

  const reviewHtml = renderInvestigatorHtml({
    incidentId: 'inc-1',
    status: 'ready',
    error: null,
    findings: [
      {
        finding: { findingId: 'f-1', requirementId: 'T4.1', ruleId: 'r-1', verdict: 'FAIL', evidenceRefs: [], uncertainty: ['Unreviewed timing'] },
        evidenceItems: [],
        humanReviews: [{ reviewId: 'rev-1', disposition: 'needs-follow-up', reviewerLabel: 'Owner <A>', note: 'Check <b>trace</b>' }],
      },
    ],
  });
  assert.ok(reviewHtml.includes('Record human review'));
  assert.ok(reviewHtml.includes('Owner &lt;A&gt;'));
  assert.ok(reviewHtml.includes('Check &lt;b&gt;trace&lt;/b&gt;'));
  assert.ok(reviewHtml.includes('not independent two-reviewer adjudication'));
  const timelineHtml = renderInvestigatorHtml({
    incidentId: 'inc-1', status: 'ready', findings: [{ finding: { findingId: 'f-1', evidenceRefs: ['ev-1'] }, sourceKind: 'imported-test-artifact', importMetadata: { verifiedArtifacts: [{ refId: 'ev-1' }] } }],
    evidenceDetails: { 'f-1::ev-1': { expanded: true, status: 'ready', data: { parsed: { serviceEvents: { events: Array.from({ length: 51 }, (_, seq) => ({ seq, kind: '<script>', eventId: 'ev', sourceTimestampUtcMs: null })) } } } } },
  });
  assert.ok(timelineHtml.includes('first 50 of 51'));
  assert.ok(timelineHtml.includes('&lt;script&gt;'));
  assert.ok(!timelineHtml.includes('<script>'));
  assert.ok(timelineHtml.includes('Additional events are available in the raw JSON'));
  assert.ok(timelineHtml.includes('Not recorded'));
});
