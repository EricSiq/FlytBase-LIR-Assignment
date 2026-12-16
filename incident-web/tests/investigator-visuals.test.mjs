import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialInvestigatorState, renderInvestigatorHtml } from '../src/investigator-view.mjs';

test('contribution chart and synchronized table render signed log-odds and preserve missing values', () => {
  const html = renderInvestigatorHtml({
    ...createInitialInvestigatorState(),
    incidentId: 'inc-1',
    status: 'ready',
    findings: [
      {
        finding: { findingId: 'f-1', requirementId: 'FR-4.3', ruleId: 'rule-2', verdict: 'FAIL', evidenceRefs: ['ev-1'], uncertainty: [] },
        evidenceItems: [],
        sourceKind: 'imported-test-artifact',
        importMetadata: { runId: 'run-1', manifestSha256: 'a'.repeat(64), verifiedArtifacts: [{ refId: 'ev-1', name: 'ev-1.json', sha256: 'b'.repeat(64), bytes: 12 }] },
      },
    ],
    toyAdvisory: {
      status: 'ready',
      data: {
        fixtureOnly: true,
        result: {
          modelVersion: 'toy-logistic-v1',
          evidenceProvenance: 'caller-asserted-unverified',
          abstained: false,
          score: 0.72,
          baselineScore: 0.15,
          featureContributions: [
            { feature: 'interArrivalP95Ms', value: 1250, contribution: 0.95 },
            { feature: 'observedSeqGapsCount', value: null, contribution: -0.42 },
            { feature: 'lastObservedAgeMs', value: undefined, contribution: null },
          ],
        },
      },
    },
  });

  assert.ok(html.includes('1. Compare'));
  assert.ok(html.includes('4. Review gates'));
  assert.ok(html.includes('class="governance-drawer"'));
  assert.ok(html.includes('Signed raw log-odds feature contribution bar chart for toy-logistic-v1'));
  assert.ok(html.includes('Uncalibrated score; contributions use raw log-odds, not operational confidence.'));
  assert.ok(html.includes('fill="#52b788"'));
  assert.ok(html.includes('fill="#e07a5f"'));
  assert.ok(html.includes('<td>interArrivalP95Ms</td><td>1250</td><td>0.95</td>'));
  assert.ok(html.includes('<td>observedSeqGapsCount</td><td>Missing</td><td>-0.42</td>'));
  assert.ok(html.includes('<td>lastObservedAgeMs</td><td>Missing</td><td>Missing</td>'));
});

test('audit pipeline and synthetic replay chart render authorized points without interpolation and show unavailable states', () => {
  const html = renderInvestigatorHtml({
    ...createInitialInvestigatorState(),
    incidentId: 'inc-1',
    status: 'ready',
    findings: [{ finding: { findingId: 'f-1', requirementId: 'FR-4.3', ruleId: 'r-1', verdict: 'PASS', evidenceRefs: [], uncertainty: [] }, evidenceItems: [] }],
    auditStatus: {
      status: 'ready',
      data: {
        relayStatus: 'unavailable',
        consumerStatus: 'unknown',
        counts: null,
        components: { toyMl: 'unavailable', auditConsumer: 'unknown' },
      },
    },
    syntheticReplay: {
      status: 'ready',
      data: { sourceType: 'synthetic', fixtureId: 'synthetic-demo-track-1', clockDomain: 'relative-replay', sourceUtcMs: null, clockUncertaintyMs: null, coordinateSystem: 'WGS84', coordinateUnits: 'degrees', workerStatus: 'ready', positionMs: 3000, playing: false, speed: 1, points: [{ offsetMs: 0, lat: 12.9716, lon: 77.5946, evidenceRef: 'ev-1' }, { offsetMs: 3000, lat: 12.9718, lon: 77.5948, evidenceRef: 'ev-2' }] },
    },
  });

  assert.ok(html.includes('Persisted (outbox)</span><strong>Unavailable</strong>'));
  assert.ok(html.includes('does not guarantee delivery'));
  assert.ok(html.includes('Synthetic fixture (synthetic-demo-track-1)'));
  assert.ok(html.includes('WGS84 (degrees)'));
  assert.ok(html.includes('worker ready'));
  assert.ok(html.includes('fixture IDs are not stored evidence artifacts'));
  assert.ok(html.includes('Relative-time synthetic replay scatter plot without interpolation'));
  assert.ok(html.includes('gaps are not interpolated'));
  assert.ok(!html.includes('<polyline'));
  assert.ok(html.includes('<td>0</td><td>12.9716</td><td>77.5946</td>'));
  assert.ok(html.includes('<td>3000</td><td>12.9718</td><td>77.5948</td>'));
});

test('replay never fabricates an evidence reference or renders invalid coordinates', () => {
  const base = { ...createInitialInvestigatorState(), incidentId: 'inc-1', status: 'ready', findings: [], syntheticReplay: { status: 'ready', data: { sample: { offsetMs: 0, lat: 1, lon: 2 }, positionMs: 0, speed: 1 } } };
  assert.ok(!renderInvestigatorHtml(base).includes('synthetic-sample'));
  base.syntheticReplay.data.points = [{ offsetMs: 0, lat: 91, lon: 2, evidenceRef: 'bad' }, { offsetMs: 1, lat: 1, lon: 2, evidenceRef: '../bad' }];
  assert.ok(!renderInvestigatorHtml(base).includes('Relative-time synthetic replay scatter plot'));
  const unavailableWorker = { ...createInitialInvestigatorState(), incidentId: 'inc-1', status: 'ready', findings: [], syntheticReplay: { status: 'ready', data: { sourceType: 'synthetic', clockDomain: 'relative-replay', sourceUtcMs: null, clockUncertaintyMs: null, workerStatus: 'unavailable', points: [] } } };
  assert.ok(renderInvestigatorHtml(unavailableWorker).includes('Synthetic replay worker unavailable'));
});

test('evaluation section displays server blocked status without fabricated metrics or mojibake', () => {
  const html = renderInvestigatorHtml({ ...createInitialInvestigatorState(), incidentId: 'inc-1', status: 'ready', findings: [], evaluationReport: { status: 'ready', data: { status: 'BLOCKED', reason: 'approved-held-out-evaluation-unavailable', datasetStatus: 'unapproved', blindEvaluationStatus: 'BLOCKED', baselines: [] } } });
  assert.ok(html.includes('Evaluation: BLOCKED'));
  assert.ok(!html.includes('\uFFFD'));
  assert.ok(!html.includes('evaluation-table'));

  const errHtml = renderInvestigatorHtml({ ...createInitialInvestigatorState(), incidentId: 'inc-1', status: 'ready', findings: [], evaluationReport: { status: 'error' }, syntheticReplay: { status: 'error', error: 'replay-worker-unavailable' } });
  assert.ok(errHtml.includes('Evaluation status unavailable.'));
  assert.ok(errHtml.includes('Synthetic replay worker unavailable (replay-worker-unavailable).'));

  const baselinesHtml = renderInvestigatorHtml({
    ...createInitialInvestigatorState(),
    incidentId: 'inc-1',
    status: 'ready',
    findings: [],
    evaluationReport: {
      status: 'ready',
      data: {
        status: 'BLOCKED',
        reason: 'approved-held-out-evaluation-unavailable',
        datasetStatus: 'unapproved',
        blindEvaluationStatus: 'BLOCKED',
        baselines: [{ model: 'deterministic-rule', family: 'marker-missing', cases: 4, tp: 2, fp: 0, tn: 2, fn: 0, abstained: 0 }],
      },
    },
  });
  assert.ok(baselinesHtml.includes('evaluation-table'));
  assert.ok(baselinesHtml.includes('<td>deterministic-rule</td><td>marker-missing</td><td>4</td>'));

  const singlePointHtml = renderInvestigatorHtml({
    ...createInitialInvestigatorState(),
    incidentId: 'inc-1',
    status: 'ready',
    findings: [],
    syntheticReplay: { status: 'ready', data: { sourceType: 'synthetic', clockDomain: 'relative-replay', sourceUtcMs: null, clockUncertaintyMs: null, positionMs: 0, playing: false, speed: 1, points: [{ offsetMs: 0, lat: 12.9716, lon: 77.5946, evidenceRef: 'ev-1' }] } },
  });
  assert.ok(singlePointHtml.includes('<circle cx="260" cy="58"'));

  const emptyContribHtml = renderInvestigatorHtml({
    ...createInitialInvestigatorState(),
    incidentId: 'inc-1',
    status: 'ready',
    findings: [],
    toyAdvisory: { status: 'ready', data: { fixtureOnly: true, result: { modelVersion: 'toy-logistic-v1', abstained: false, score: 0.5, baselineScore: 0.5, featureContributions: [] } } },
  });
  assert.ok(emptyContribHtml.includes('No feature contributions returned.'));
});
