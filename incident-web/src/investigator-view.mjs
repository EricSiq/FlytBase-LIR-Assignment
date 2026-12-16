function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const VERDICT_CLASS = {
  PASS: 'badge-live',
  FAIL: 'badge-stale',
  INCONCLUSIVE: 'badge-delayed',
  BLOCKED: 'badge-unavailable',
};

const ERROR_MESSAGES = {
  'missing-token': 'Owner or investigator token is required.',
  'invalid-token': 'Token was rejected for this incident.',
  'owner-role-required': 'Access denied: participant tokens cannot inspect investigator findings; an owner token is required.',
  'cross-incident-access-denied': 'Access denied: token belongs to a different incident.',
  'incident-closed': 'Findings unavailable: this incident is closed.',
  'evidence-artifact-not-found': 'Evidence artifact was not found for this finding.',
  'evidence-digest-mismatch': 'Evidence integrity check failed: stored bytes do not match recorded SHA-256 digest.',
  'finding-not-found': 'Finding was not found in this incident.',
  'review-id-conflict': 'This review request ID was already used for different content. Reload findings before continuing.',
};

export function createInitialInvestigatorState() {
  return {
    incidentId: '',
    status: 'idle', // idle | loading | empty | ready | error
    error: null,
    findings: [],
    evidenceDetails: {},
    evaluationReport: null,
  };
}

function formatOptionalNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : 'Missing';
}

function renderContributionChartAndTable(advisory, { caption, evidenceRefLabel }) {
  if (!advisory || typeof advisory !== 'object') return '';
  const modelVersion = escapeHtml(advisory.modelVersion ?? 'unknown');
  const provenance = escapeHtml(advisory.evidenceProvenance ?? 'unverified');
  const header = `<p><strong>Model ${modelVersion}</strong> · Evidence ref: <code>${escapeHtml(evidenceRefLabel)}</code> · Provenance: <code>${provenance}</code> · <strong>Uncalibrated score; contributions use raw log-odds, not operational confidence.</strong></p>`;
  if (advisory.abstained) {
    return `<div class="advisory-panel" role="status">${header}<p><span class="badge badge-delayed">Abstained</span> abstained (<code>${escapeHtml(advisory.abstentionReason ?? 'unspecified')}</code>). Deterministic verdict unchanged.</p></div>`;
  }
  const rows = Array.isArray(advisory.featureContributions) ? advisory.featureContributions : [];
  const validContribs = rows.map((r) => r?.contribution).filter((c) => typeof c === 'number' && Number.isFinite(c));
  const maxAbs = Math.max(0.01, ...validContribs.map((c) => Math.abs(c)));
  const rowHeight = 28;
  const svgHeight = Math.max(48, 24 + rows.length * rowHeight);
  const zeroX = 390;
  const maxBarWidth = 100;
  const barsSvg = rows.length > 0 ? `<figure class="chart-figure"><figcaption>Signed raw log-odds contributions (baseline ${escapeHtml(formatOptionalNumber(advisory.baselineScore))}; uncalibrated)</figcaption><svg viewBox="0 0 560 ${svgHeight}" role="img" aria-label="Signed raw log-odds feature contribution bar chart for ${modelVersion}"><line x1="${zeroX}" y1="8" x2="${zeroX}" y2="${svgHeight - 8}" stroke="#6b7f96" stroke-width="1" /><text x="${zeroX}" y="${svgHeight - 2}" text-anchor="middle" fill="#bdcad6" font-size="10">0 (baseline)</text>${rows.map((item, idx) => {
    const y = 12 + idx * rowHeight;
    const contrib = item?.contribution;
    const validContrib = typeof contrib === 'number' && Number.isFinite(contrib);
    const barW = validContrib ? Math.max(2, Math.round((Math.abs(contrib) / maxAbs) * maxBarWidth)) : 0;
    const barX = validContrib ? (contrib < 0 ? zeroX - barW : zeroX) : zeroX;
    const fill = validContrib ? (contrib < 0 ? '#e07a5f' : '#52b788') : '#40516b';
    const fullLabel = String(item?.feature ?? 'unknown');
    const labelText = escapeHtml(fullLabel.length > 24 ? fullLabel.slice(0, 21) + '...' : fullLabel);
    const valText = validContrib ? `${contrib >= 0 ? '+' : ''}${contrib.toFixed(4).replace(/\.?0+$/, '') || '0'}` : 'Missing';
    return `<text x="6" y="${y + 13}" fill="#dce7f6" font-size="11"><title>${escapeHtml(fullLabel)}</title>${labelText}</text>${validContrib ? `<rect x="${barX}" y="${y + 2}" width="${barW}" height="14" rx="2" fill="${fill}" />` : ''}<text x="${validContrib && contrib < 0 ? barX - 6 : barX + barW + 6}" y="${y + 13}" text-anchor="${validContrib && contrib < 0 ? 'end' : 'start'}" fill="#edf2fa" font-size="11">${escapeHtml(valText)}</text>`;
  }).join('')}</svg></figure>` : '';
  const tableHtml = rows.length > 0 ? `<div class="investigator-table-wrap"><table class="contribution-table"><caption>${escapeHtml(caption)}</caption><thead><tr><th scope="col">Feature</th><th scope="col">Value</th><th scope="col">Signed contribution (raw log-odds)</th></tr></thead><tbody>${rows.map((x) => `<tr><td>${escapeHtml(x?.feature ?? 'unknown')}</td><td>${escapeHtml(formatOptionalNumber(x?.value))}</td><td>${escapeHtml(formatOptionalNumber(x?.contribution))}</td></tr>`).join('')}</tbody></table></div>` : '<p class="scope-note">No feature contributions returned.</p>';
  return `<div class="advisory-panel" role="status">${header}<p>Research-only uncalibrated toy score: <strong>${escapeHtml(formatOptionalNumber(advisory.score))}</strong> (baseline ${escapeHtml(formatOptionalNumber(advisory.baselineScore))}). Deterministic verdict remains separate and unchanged.</p>${barsSvg}${tableHtml}</div>`;
}

function renderAuditPipelineSummary(auditData) {
  const counts = auditData?.counts;
  const awaiting = auditData?.backlog?.publishedAwaitingConsumer;
  const items = [
    ['Persisted (outbox)', counts ? counts.total : 'Unavailable'],
    ['Pending', counts ? counts.pending : 'Unavailable'],
    ['Consumed', counts ? counts.consumed : 'Unavailable'],
    ['Awaiting consumer', typeof awaiting === 'number' ? awaiting : 'Unavailable'],
  ];
  return `<ul class="audit-pipeline" aria-label="Audit pipeline counts">${items.map(([label, val]) => `<li><span>${escapeHtml(label)}</span><strong>${escapeHtml(val)}</strong></li>`).join('')}</ul>`;
}

function renderReplayChartAndTable(samples) {
  if (!Array.isArray(samples) || samples.length === 0) return '<p>No valid replay points available.</p>';
  const sorted = [...samples].sort((a, b) => a.offsetMs - b.offsetMs);
  const minOffset = sorted[0].offsetMs;
  const maxOffset = sorted.at(-1).offsetMs;
  const lats = sorted.map((s) => s.lat).filter((v) => typeof v === 'number' && Number.isFinite(v));
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  let lastLabelX = -Infinity;
  const pointsSvg = sorted.map((s, index) => {
    const x = maxOffset <= minOffset ? 260 : 48 + Math.round(((s.offsetMs - minOffset) / (maxOffset - minOffset)) * 420);
    const y = maxLat <= minLat ? 58 : 96 - Math.round(((s.lat - minLat) / (maxLat - minLat)) * 62);
    const showLabel = index === 0 || (index === sorted.length - 1 ? x - lastLabelX >= 45 : x - lastLabelX >= 65 && 468 - x >= 65);
    if (showLabel) lastLabelX = x;
    const labelX = Math.max(55, Math.min(462, x));
    return `<circle cx="${x}" cy="${y}" r="5" fill="#92c9ff" stroke="#0b1220" stroke-width="1.5"><title>offset ${escapeHtml(s.offsetMs)} ms, lat ${escapeHtml(s.lat)}, lon ${escapeHtml(s.lon)}</title></circle>${showLabel ? `<text x="${labelX}" y="${y - 10}" text-anchor="middle" fill="#dce7f6" font-size="10">${escapeHtml(s.offsetMs)}ms</text>` : ''}`;
  }).join('');
  const chart = `<figure class="chart-figure"><figcaption>Latitude in WGS84 degrees against relative offset in milliseconds (<code>relative-replay</code>, UTC unknown). Discrete synthetic samples only; gaps are not interpolated.</figcaption><svg viewBox="0 0 520 124" role="img" aria-label="Relative-time synthetic replay scatter plot without interpolation"><line x1="44" y1="100" x2="480" y2="100" stroke="#6b7f96" stroke-width="1" /><line x1="44" y1="16" x2="44" y2="100" stroke="#6b7f96" stroke-width="1" /><text x="260" y="118" text-anchor="middle" fill="#bdcad6" font-size="10">Relative offset (ms, UTC unknown)</text>${pointsSvg}</svg></figure>`;
  const table = `<div class="investigator-table-wrap"><table><caption>Generated samples reached so far (not a flight log)</caption><thead><tr><th scope="col">Relative offset (ms)</th><th scope="col">Latitude (WGS84 degrees)</th><th scope="col">Longitude (WGS84 degrees)</th><th scope="col">Evidence ref</th><th scope="col">Source &amp; clock</th></tr></thead><tbody>${sorted.map((s) => `<tr><td>${escapeHtml(s.offsetMs)}</td><td>${escapeHtml(s.lat)}</td><td>${escapeHtml(s.lon)}</td><td>${escapeHtml(s.evidenceRef)}</td><td>synthetic · relative-replay (UTC unknown)</td></tr>`).join('')}</tbody></table></div>`;
  return `${chart}${table}`;
}

function renderEvaluationSection(report) {
  const status = report?.data && ['ready', 'loading'].includes(report.status) ? report.data?.status : null;
  const baselines = report?.data && ['ready', 'loading'].includes(report.status) && Array.isArray(report.data?.baselines) ? report.data.baselines : [];
  const tableHtml = baselines.length > 0 ? `<div class="investigator-table-wrap"><table class="evaluation-table"><caption>Authorized evaluation baseline comparison</caption><thead><tr><th scope="col">Baseline / Model</th><th scope="col">Scenario family</th><th scope="col">Cases</th><th scope="col">TP</th><th scope="col">FP</th><th scope="col">TN</th><th scope="col">FN</th><th scope="col">Abstained</th></tr></thead><tbody>${baselines.map((r) => `<tr><td>${escapeHtml(r.model)}</td><td>${escapeHtml(r.family)}</td><td>${escapeHtml(r.cases)}</td><td>${escapeHtml(r.tp)}</td><td>${escapeHtml(r.fp)}</td><td>${escapeHtml(r.tn)}</td><td>${escapeHtml(r.fn)}</td><td>${escapeHtml(r.abstained)}</td></tr>`).join('')}</tbody></table></div>` : '';
  return `<section class="sub-panel" aria-labelledby="evaluation-heading"><h3 id="evaluation-heading">Evaluation &amp; baseline comparison</h3><p>Independent held-out evaluation requires approved data and labels.</p><button type="button" class="eval-status-btn" ${report?.status === 'loading' ? 'disabled' : ''}>Check evaluation status</button>${!report || report.status === 'idle' ? '<p role="status">Not queried yet. Check the evaluation release gate.</p>' : ''}${report?.status === 'error' ? '<p role="alert">Evaluation status unavailable.</p>' : ''}${status === 'BLOCKED' ? `<p role="status"><strong>Evaluation: BLOCKED</strong> &middot; ${escapeHtml(report.data.reason)} &middot; Dataset ${escapeHtml(report.data.datasetStatus)} &middot; Blind evaluation ${escapeHtml(report.data.blindEvaluationStatus)}.</p>` : ''}${tableHtml}</section>`;
}

function renderEvidenceObservationSummary(parsed) {
  if (!parsed || typeof parsed !== 'object') return '';
  const items = [];
  const shown = (value) => value === null || value === undefined ? 'not recorded' : escapeHtml(value);
  if (parsed.expectedMarkerId) {
    items.push(`Expected marker: <code>${escapeHtml(parsed.expectedMarkerId)}</code> (latest seq <code>${escapeHtml(parsed.expectedLatestSeq)}</code>)`);
  }
  if (parsed.browserEvidenceA) {
    const visible = Array.isArray(parsed.browserEvidenceA.visibleMarkerIds) && typeof parsed.expectedMarkerId === 'string'
      ? parsed.browserEvidenceA.visibleMarkerIds.includes(parsed.expectedMarkerId) : parsed.browserEvidenceA.visible;
    items.push(`Browser A: visible=${shown(visible)}, seq=${shown(parsed.browserEvidenceA.latestSeq)}, reconnected=${shown(parsed.browserEvidenceA.reconnected)}`);
  }
  if (parsed.browserEvidenceB) {
    const visible = Array.isArray(parsed.browserEvidenceB.visibleMarkerIds) && typeof parsed.expectedMarkerId === 'string'
      ? parsed.browserEvidenceB.visibleMarkerIds.includes(parsed.expectedMarkerId) : parsed.browserEvidenceB.visible;
    items.push(`Browser B: visible=${shown(visible)}, seq=${shown(parsed.browserEvidenceB.latestSeq)}, reconnected=${shown(parsed.browserEvidenceB.reconnected)}`);
  }
  if (Array.isArray(parsed.serviceEvents?.events)) {
    items.push(`Service events captured: ${escapeHtml(parsed.serviceEvents.events.length)}`);
  }
  if (parsed.expectedLatestPosition) {
    items.push(`Expected latest position: seq=${escapeHtml(parsed.expectedLatestPosition.seq)} (${escapeHtml(parsed.expectedLatestPosition.lat)}, ${escapeHtml(parsed.expectedLatestPosition.lon)})`);
  }
  if (parsed.displayedPosition) {
    items.push(`Browser B displayed position: seq=${escapeHtml(parsed.displayedPosition.seq)} (${escapeHtml(parsed.displayedPosition.lat)}, ${escapeHtml(parsed.displayedPosition.lon)})`);
  } else if (parsed.expectedLatestPosition) {
    items.push('Browser B displayed position: not recorded');
  }
  if (typeof parsed.reconnectedB === 'boolean') {
    items.push(`Browser B reconnected: ${escapeHtml(parsed.reconnectedB)}`);
  }
  if (items.length === 0) return '';
  return `<ul class="evidence-observations">${items.map((row) => `<li>${row}</li>`).join('')}</ul>`;
}

function renderServiceEventTimeline(parsed) {
  const events = parsed?.serviceEvents?.events;
  if (!Array.isArray(events)) return '<p class="scope-note">Service event sequence not recorded in this artifact.</p>';
  if (!events.length) return '<p class="scope-note">No service events recorded in this artifact.</p>';
  const value = (v) => (typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v))) ? escapeHtml(v) : 'Not recorded';
  const rows = events.slice(0, 50).map((event) => `<tr><td>${value(event?.seq)}</td><td>${value(event?.kind)}</td><td>${value(event?.eventId)}</td><td>${value(event?.sourceTimestampUtcMs)}</td><td>${value(event?.receivedAtUtcMs)}</td></tr>`).join('');
  return `<div class="investigator-table-wrap"><table class="evidence-timeline"><caption>Recorded service events, in artifact order (first ${Math.min(events.length, 50)} of ${events.length})</caption><thead><tr><th scope="col">Sequence</th><th scope="col">Event</th><th scope="col">Event ID</th><th scope="col">Source time (UTC ms)</th><th scope="col">Received time (UTC ms)</th></tr></thead><tbody>${rows}</tbody></table></div><p class="scope-note">Times and sequence are recorded values; clock bounds and cross-source ordering are not established. ${events.length > 50 ? 'Additional events are available in the raw JSON below.' : ''}</p>`;
}

function renderEvidenceDrilldown(findingId, refId, detail) {
  if (!detail?.expanded) return '';
  if (detail.status === 'loading') {
    return `<div class="evidence-drilldown" data-finding-id="${escapeHtml(findingId)}" data-ref-id="${escapeHtml(refId)}"><p class="scope-note" role="status" aria-live="polite">Loading verified artifact bytes for <code>${escapeHtml(refId)}</code>...</p></div>`;
  }
  if (detail.status === 'error') {
    const msg = ERROR_MESSAGES[detail.error] ?? `Unable to load evidence (${detail.error}).`;
    return `<div class="evidence-drilldown" data-finding-id="${escapeHtml(findingId)}" data-ref-id="${escapeHtml(refId)}"><p class="error-banner" role="alert">${escapeHtml(msg)}</p></div>`;
  }
  if (detail.status === 'ready' && detail.data) {
    const d = detail.data;
    const rawText = typeof d.rawJson === 'string' ? d.rawJson : JSON.stringify(d.parsed ?? {}, null, 2);
    return `
      <div class="evidence-drilldown" data-finding-id="${escapeHtml(findingId)}" data-ref-id="${escapeHtml(refId)}">
        <p class="scope-note">Artifact <code>${escapeHtml(d.name)}</code> (${escapeHtml(d.bytes)} bytes, SHA-256 <code>${escapeHtml(d.sha256)}</code> — local byte integrity verified; provenance unauthenticated).</p>
        ${renderEvidenceObservationSummary(d.parsed)}
        ${renderServiceEventTimeline(d.parsed)}
        <button type="button" class="evidence-advisory-btn" data-finding-id="${escapeHtml(findingId)}" data-ref-id="${escapeHtml(refId)}" ${detail.advisory?.status === 'loading' ? 'disabled' : ''}>${detail.advisory?.status === 'loading' ? 'Checking evidence...' : 'Check ML eligibility'}</button>
        ${detail.advisory?.status === 'ready' ? renderContributionChartAndTable(detail.advisory.data, { caption: 'Unverified synthetic window contributions', evidenceRefLabel: refId }) : ''}
        ${detail.advisory?.status === 'error' ? '<p role="alert">Evidence advisory unavailable; deterministic finding unchanged.</p>' : ''}
        <pre class="evidence-json">${escapeHtml(rawText)}</pre>
      </div>
    `;
  }
  return '';
}

export function renderInvestigatorHtml(state) {
  const statusText = state.status === 'loading'
    ? 'Loading authorized synthetic findings...'
    : state.status === 'empty'
      ? 'No synthetic findings recorded for this incident.'
      : state.status === 'ready'
        ? `Loaded ${state.findings.length} synthetic finding(s).`
        : state.status === 'error'
          ? (ERROR_MESSAGES[state.error] ?? `Unable to load findings (${state.error}).`)
          : 'Enter an incident ID and owner token to inspect synthetic testing findings.';

  const rows = state.findings.map((entry) => {
    const f = entry?.finding ?? {};
    const verdict = ['PASS', 'FAIL', 'INCONCLUSIVE', 'BLOCKED'].includes(f.verdict) ? f.verdict : 'INCONCLUSIVE';
    const badgeClass = VERDICT_CLASS[verdict] ?? 'badge-unknown';
    const uncertainty = Array.isArray(f.uncertainty) && f.uncertainty.length > 0
      ? f.uncertainty.map((u) => escapeHtml(u)).join('; ')
      : 'None recorded';
    const items = Array.isArray(entry?.evidenceItems) ? entry.evidenceItems : [];
    const refs = Array.isArray(f.evidenceRefs) ? f.evidenceRefs : [];
    let evidenceHtml;
    const provided = new Set(items.map((item) => item.refId));
    const missing = refs.filter((ref) => !provided.has(ref));
    const isImported = entry?.sourceKind === 'imported-test-artifact';
    const verifiedArtifacts = Array.isArray(entry?.importMetadata?.verifiedArtifacts) ? entry.importMetadata.verifiedArtifacts : [];
    const sourceHtml = isImported
      ? `<span class="source-label" data-source-kind="imported-test-artifact">Source: Imported test artifact</span><details class="artifact-provenance"><summary>Integrity details</summary><p>Local SHA-256 verified bytes only (unauthenticated provenance).</p><p>Run <code>${escapeHtml(entry?.importMetadata?.runId ?? f.runId)}</code><br />Manifest <code>${escapeHtml(String(entry?.importMetadata?.manifestSha256 ?? '').slice(0, 12))}</code></p></details>`
      : `<span class="badge badge-unknown" data-source-kind="manual-summary">Source: Manual owner summary</span><br /><span class="scope-note">Unverified summary (no manifest or digest check)</span>`;
    const detailsMap = state.evidenceDetails ?? {};
    const artifactListHtml = verifiedArtifacts.length > 0
      ? `<div class="artifact-list">${verifiedArtifacts.map((a) => {
        const key = `${f.findingId}::${a.refId}`;
        const detail = detailsMap[key];
        const expanded = Boolean(detail?.expanded);
        return `<div class="artifact-item"><div class="artifact-item-header"><span><code>${escapeHtml(a.name)}</code><small>SHA-256 ${escapeHtml(String(a.sha256).slice(0, 12))}</small></span><button type="button" class="evidence-toggle-btn" data-finding-id="${escapeHtml(f.findingId)}" data-ref-id="${escapeHtml(a.refId)}" aria-expanded="${expanded ? 'true' : 'false'}">${expanded ? `Hide evidence: ${escapeHtml(a.refId)}` : `Inspect evidence: ${escapeHtml(a.refId)}`}</button></div>${renderEvidenceDrilldown(f.findingId, a.refId, detail)}</div>`;
      }).join(' ')}</div>`
      : '';
    if (items.length > 0 || missing.length > 0) {
      evidenceHtml = (items.length ? `<details class="evidence-summaries"><summary>Owner-supplied summaries</summary><p class="scope-note">These summaries are not verified against artifact content.</p><ul>${items.map((item) => `<li><code>${escapeHtml(item.refId)}</code>: ${escapeHtml(item.summary)}</li>`).join('')}</ul></details>` : '')
        + artifactListHtml
        + (missing.length ? `<p class="uncertainty">Evidence details unavailable from service for refs: ${missing.map((r) => `<code>${escapeHtml(r)}</code>`).join(', ')}</p>` : '');
    } else {
      evidenceHtml = `${artifactListHtml}<p class="uncertainty">No evidence references recorded.</p>`;
    }
    const reviews = Array.isArray(entry?.humanReviews) ? entry.humanReviews : [];
    const reviewStatus = state.reviewStatusByFinding?.[f.findingId];
    const draft = reviewStatus?.draft ?? {};
    const recorded = (value) => typeof value === 'string' && value.trim() ? escapeHtml(value) : 'Not recorded';
    const findingContext = `<details class="finding-context"><summary>Finding context and reproduction</summary><p class="scope-note">Recorded in the submitted finding; reproduction text may be a scenario description rather than executable steps.</p><dl><dt>Scenario</dt><dd>${recorded(f.scenarioId)}</dd><dt>Run</dt><dd>${recorded(f.runId)}</dd><dt>Rule</dt><dd>${recorded(f.ruleId)}</dd><dt>Policy</dt><dd>${recorded(f.policyVersion)}</dd><dt>Observed at</dt><dd>${recorded(f.observedAt)}</dd><dt>Reproduction</dt><dd>${recorded(f.reproduction)}</dd></dl></details>`;
    const reviewsHtml = `
      ${reviews.length ? `<div class="scope-note"><strong>Owner review notes (non-destructive; not independent two-reviewer adjudication):</strong><p>Reviewer names are owner-supplied; timestamps use the server clock.</p><ul>${reviews.map((r) => `<li><span class="badge badge-unknown">${escapeHtml(r.disposition)}</span> <strong>${escapeHtml(r.reviewerLabel)}</strong>: ${escapeHtml(r.note)}${Number.isFinite(r.reviewedAtUtcMs) && !Number.isNaN(new Date(r.reviewedAtUtcMs).getTime()) ? ` <time datetime="${new Date(r.reviewedAtUtcMs).toISOString()}">${new Date(r.reviewedAtUtcMs).toISOString()}</time>` : ''}</li>`).join('')}</ul></div>` : ''}
      <details class="review-box" ${reviewStatus?.open ? 'open' : ''}>
        <summary>Record human review</summary>
        <form class="review-form" data-finding-id="${escapeHtml(f.findingId)}">
          <label>Disposition
            <select name="disposition" required ${reviewStatus?.submitting ? 'disabled' : ''}>
              <option value="confirmed" ${draft.disposition === 'confirmed' ? 'selected' : ''}>confirmed</option>
              <option value="disputed" ${draft.disposition === 'disputed' ? 'selected' : ''}>disputed</option>
              <option value="needs-follow-up" ${draft.disposition === 'needs-follow-up' ? 'selected' : ''}>needs-follow-up</option>
            </select>
          </label>
          <label>Reviewer
            <input name="reviewerLabel" type="text" maxlength="80" placeholder="Owner / reviewer" value="${escapeHtml(draft.reviewerLabel ?? '')}" ${reviewStatus?.submitting ? 'disabled' : ''} />
          </label>
          <label>Review note
            <input name="note" type="text" required maxlength="500" placeholder="Observation or dispute reason" value="${escapeHtml(draft.note ?? '')}" ${reviewStatus?.submitting ? 'disabled' : ''} />
          </label>
          <button type="submit" ${reviewStatus?.submitting ? 'disabled' : ''}>${reviewStatus?.submitting ? 'Saving...' : 'Save review note'}</button>
          ${reviewStatus?.error ? `<p class="error-banner" role="alert">${escapeHtml(ERROR_MESSAGES[reviewStatus.error] ?? `Unable to save review (${reviewStatus.error}).`)} Retrying this unchanged draft uses the same request ID.</p>` : ''}
          ${reviewStatus?.saved ? '<p role="status">Review note saved.</p>' : ''}
        </form>
      </details>
    `;
    return `<tr class="finding-card">
      <td class="finding-identity"><span class="finding-requirement">${escapeHtml(f.requirementId)}</span><code>${escapeHtml(f.findingId)}</code><span class="finding-source">${sourceHtml}</span>${findingContext}</td>
      <td class="finding-verdict"><span class="badge ${badgeClass}" data-verdict="${escapeHtml(verdict)}">Verdict: ${escapeHtml(verdict)}</span><span class="scope-note">Deterministic</span></td>
      <td class="finding-uncertainty">${uncertainty === 'None recorded' ? '' : `<strong>Uncertainty</strong> · ${uncertainty}`}</td>
      <td class="finding-evidence"><h4>Evidence</h4>${evidenceHtml}<div class="finding-review"><h4>Human review</h4>${reviewsHtml}</div></td>
    </tr>`;
  }).join('');

  const comparable = state.findings.filter((entry) => entry.sourceKind === 'imported-test-artifact' && entry.importMetadata?.verifiedArtifacts?.length);
  const options = (selected) => comparable.map(({ finding }) => `<option value="${escapeHtml(finding.findingId)}" ${finding.findingId === selected ? 'selected' : ''}>${escapeHtml(finding.requirementId)} — ${escapeHtml(finding.verdict)} — ${escapeHtml(finding.findingId)}</option>`).join('');
  const comparison = state.comparison;
  const toy = state.toyAdvisory;
  const toyResult = toy?.data?.result;
  const replay = state.syntheticReplay;
  const audit = state.auditStatus;
  const auditHtml = `<section class="sub-panel" aria-labelledby="audit-stream-heading"><h3 id="audit-stream-heading">Audit stream status</h3><p>Counts reflect this incident's committed outbox and audit rows; consumer health is not independently verified. A connected or joined consumer does not guarantee delivery.</p><button type="button" class="audit-status-btn" ${audit?.status === 'loading' ? 'disabled' : ''}>Check audit stream</button>${!audit || audit.status === 'idle' ? '<p role="status">Not queried yet. Check committed outbox and consumer counts.</p>' : ''}${audit?.status === 'error' ? '<p role="alert">Audit status unavailable.</p>' : ''}${audit?.data && ['ready', 'loading'].includes(audit.status) ? `${renderAuditPipelineSummary(audit.data)}<p role="status">Relay: ${escapeHtml(audit.data.relayStatus)}; ${audit.data.counts ? `outbox ${escapeHtml(audit.data.counts.total)}, pending ${escapeHtml(audit.data.counts.pending)}, consumed ${escapeHtml(audit.data.counts.consumed)}` : 'counts unavailable'}.</p>${audit.data.backlog ? `<p>Published awaiting consumer: ${escapeHtml(audit.data.backlog.publishedAwaitingConsumer)}; oldest publication: ${audit.data.backlog.oldestPublishedAt ? escapeHtml(audit.data.backlog.oldestPublishedAt) : 'none'}. Counts are separate snapshots.</p>` : ''}${audit.data.components ? `<p>Toy ML: ${escapeHtml(audit.data.components.toyMl)}; consumer: ${escapeHtml(audit.data.components.auditConsumer)}. Process and connection states are not end-to-end health checks.</p>` : ''}${Array.isArray(audit.data.recentAudit) && audit.data.recentAudit.length ? `<div class="investigator-table-wrap"><table><caption>Recent consumed audit events (latest 20)</caption><thead><tr><th scope="col">Outbox ID</th><th scope="col">Category</th><th scope="col">Incident sequence</th><th scope="col">Request trace context</th><th scope="col">Consumed at (UTC)</th></tr></thead><tbody>${audit.data.recentAudit.map((event) => `<tr><td>${escapeHtml(event.outboxId)}</td><td>${escapeHtml(event.category)}</td><td>${event.incidentSeq == null ? 'Not applicable' : escapeHtml(event.incidentSeq)}</td><td>${event.traceparent ? escapeHtml(event.traceparent) : 'Not recorded'}</td><td>${escapeHtml(event.processedAt)}</td></tr>`).join('')}</tbody></table></div>` : ''}` : ''}</section>`;
  const replayContractValid = replay?.data?.sourceType === 'synthetic' && replay?.data?.clockDomain === 'relative-replay' && replay?.data?.sourceUtcMs === null && replay?.data?.clockUncertaintyMs === null && replay?.data?.workerStatus !== 'unavailable';
  const replaySamples = replayContractValid && Array.isArray(replay?.data?.points)
    ? replay.data.points.filter((p) => p && Number.isSafeInteger(p.offsetMs) && p.offsetMs >= 0 && Number.isFinite(p.lat) && p.lat >= -90 && p.lat <= 90 && Number.isFinite(p.lon) && p.lon >= -180 && p.lon <= 180 && typeof p.evidenceRef === 'string' && /^[A-Za-z0-9._-]{1,64}$(?![\s\S])/.test(p.evidenceRef) && p.evidenceRef !== '.' && !p.evidenceRef.includes('..'))
    : [];
  const replaySourceLabel = replay?.data?.fixtureId ? `Synthetic fixture (${escapeHtml(replay.data.fixtureId)})` : 'Synthetic fixture';
  const replayCoordLabel = `${escapeHtml(replay?.data?.coordinateSystem ?? 'WGS84')} (${escapeHtml(replay?.data?.coordinateUnits ?? 'degrees')})`;
  const replayWorkerLabel = escapeHtml(replay?.data?.workerStatus ?? 'ready');
  const replayHtml = `<section class="sub-panel" aria-labelledby="synthetic-replay-heading"><h3 id="synthetic-replay-heading">Generated synthetic replay</h3><p>Generated coordinates, not a flight log or live aircraft. Relative time only; fixture IDs are not stored evidence artifacts.</p><div role="group" aria-label="Synthetic replay controls">${['play', 'pause', 'restart', 'refresh'].map((action) => `<button type="button" class="synthetic-replay-btn" data-action="${action}" ${['play', 'pause'].includes(action) ? `aria-pressed="${Boolean(replay?.data?.playing) ? action === 'play' : action === 'pause'}"` : ''} ${replay?.status === 'loading' ? 'disabled' : ''}>${action === 'refresh' ? 'Refresh' : action[0].toUpperCase() + action.slice(1)}</button>`).join(' ')} ${[0.5, 1, 2].map((speed) => `<button type="button" class="synthetic-replay-btn" data-action="speed" data-speed="${speed}" aria-pressed="${(replay?.data?.speed ?? 1) === speed}" ${replay?.status === 'loading' ? 'disabled' : ''}>${speed}x speed</button>`).join(' ')}</div>${!replay || replay.status === 'idle' ? '<p role="status">Not loaded yet. Select Play or Refresh to load generated samples.</p>' : ''}${replay?.status === 'loading' ? '<p role="status">Updating synthetic replay...</p>' : ''}<div class="replay-output">${replay?.status === 'error' || (replay?.status === 'ready' && !replayContractValid) ? `<p role="alert">Synthetic replay worker unavailable${replay?.error ? ` (${escapeHtml(replay.error)})` : ' or source/clock metadata invalid'}.</p>` : ''}${replay?.data && ['ready', 'loading'].includes(replay.status) && replayContractValid ? `<p role="status">${replay.data.playing ? 'Playing' : 'Paused'}; relative ${escapeHtml(replay.data.positionMs)} ms; speed ${escapeHtml(replay.data.speed)}x; UTC unknown; ${replaySourceLabel}; ${replayCoordLabel}; worker ${replayWorkerLabel}.</p>${renderReplayChartAndTable(replaySamples)}` : ''}</div></section>`;
  const toyHtml = `<section class="sub-panel" aria-labelledby="toy-advisory-heading"><h3 id="toy-advisory-heading">Toy ML demonstration</h3><div class="fixture-banner">Fixed hand-created fixture, not this incident or finding. Toy-trained, uncalibrated and research-only; clock bounds are fixture assumptions. No operational prediction or accuracy claim.</div><button type="button" class="toy-advisory-btn" ${toy?.status === 'loading' ? 'disabled' : ''}>${toy?.status === 'loading' ? 'Running toy example...' : 'Run toy example'}</button>${!toy || toy.status === 'idle' ? '<p role="status">Not run yet. Run the fixed fixture to inspect contributions.</p>' : ''}${toy?.status === 'error' ? '<p role="alert">Toy example unavailable. Findings remain unchanged.</p>' : ''}${toy?.data && ['ready', 'loading'].includes(toy.status) ? renderContributionChartAndTable(toyResult, { caption: 'Fixture feature contributions', evidenceRefLabel: 'Fixed hand-created fixture (not this incident)' }) : ''}<p>Finding-specific advisory: ordinary captured artifacts abstain when the observation window or clock basis is unverified.</p></section>`;
  const evaluationHtml = renderEvaluationSection(state.evaluationReport);
  const position = state.positionReceipt;
  const positionHtml = `<section class="sub-panel" aria-labelledby="position-receipt-heading"><h3 id="position-receipt-heading">Position receipt advisory</h3><p>Owner-scoped, process-local and non-durable. The device ID is a local authenticated-session alias, not hardware identity. Timestamps are measured after the position write commits, not at packet arrival. Sequence is server-assigned receipt order, not source continuity. Toy-trained, uncalibrated research only; not a deterministic finding or device assessment.</p><form class="position-receipt-form"><label>Incident participant ID <input name="participantId" required maxlength="64" value="${escapeHtml(position?.participantId ?? '')}" placeholder="e.g. part-1" /></label><button type="submit" ${position?.status === 'loading' ? 'disabled' : ''}>${position?.status === 'loading' ? 'Capturing receipts...' : 'Capture position receipts'}</button></form><form class="position-existing-form"><label>Existing receipt evidence ID <input name="evidenceId" required maxlength="64" placeholder="obs-..." /></label><button type="submit">Check existing receipt advisory</button></form><p>Each window is an as-of capture; later receipts are excluded.</p>${position?.status === 'error' ? `<p role="alert">${position.error === 'insufficient-server-observations' ? 'At least two recent committed position receipts are required.' : `Position receipt request unavailable (${escapeHtml(position.error)}).`}</p>` : ''}${position?.status === 'ready' ? `<p role="status">Evidence <code>${escapeHtml(position.window.evidenceId)}</code> · run <code>${escapeHtml(position.window.window?.runId ?? position.advisory?.data?.runId ?? 'not returned')}</code> · ${position.window.window?.observations ? `${escapeHtml(position.window.window.observations.length)} server receipts.` : 'Existing capture; receipt count not returned.'}</p><button type="button" class="position-advisory-btn" ${position.advisory?.status === 'loading' ? 'disabled' : ''}>Check receipt advisory</button>${position.advisory?.status === 'error' ? '<p role="alert">Receipt advisory unavailable; the deterministic finding is unchanged.</p>' : ''}${position.advisory?.status === 'ready' ? renderContributionChartAndTable(position.advisory.data, { caption: 'Position receipt advisory contributions', evidenceRefLabel: position.window.evidenceId }) : ''}` : ''}</section>`;
  const comparisonHtml = comparable.length >= 2 ? `<section class="finding-comparison" aria-labelledby="comparison-heading">
    <h3 id="comparison-heading">1. Defect catcher · Compare findings</h3>
    <p>Select two imported findings for the same requirement. These are separate synthetic runs; matching requirements alone do not establish an independently controlled pair.</p>
    <form id="comparison-form"><label>First finding <select name="left" required><option value="">Choose a finding</option>${options(state.comparisonSelection?.left)}</select></label>
    <label>Second finding <select name="right" required><option value="">Choose a finding</option>${options(state.comparisonSelection?.right)}</select></label>
    <button type="submit" ${comparison?.status === 'loading' ? 'disabled' : ''}>${comparison?.status === 'loading' ? 'Loading evidence...' : 'Compare evidence'}</button></form>
    ${comparison?.status === 'loading' ? '<p role="status">Loading evidence for comparison...</p>' : ''}
    ${comparison?.status === 'error' ? `<p role="alert">${escapeHtml(comparison.error)}</p>` : ''}
    ${comparison?.status === 'ready' ? `<div class="comparison-columns" aria-live="polite">${comparison.entries.map(({ finding, evidence }) => `<section><h4>${escapeHtml(finding.verdict)}: ${escapeHtml(finding.findingId)}</h4><p>${escapeHtml(finding.requirementId)} · run ${escapeHtml(finding.runId)} · evidence ${escapeHtml(evidence.refId)}</p>${renderEvidenceObservationSummary(evidence.parsed) || '<p>Comparable observations unavailable in this artifact.</p>'}<p class="scope-note">Locally verified bytes; provenance is not authenticated.</p></section>`).join('')}</div>` : ''}
    </section>` : '';

  return `
    <div class="workbench-intro"><h2 id="investigator-heading">Investigator &amp; QA workbench</h2><span class="provenance-pill">Synthetic · owner-scoped · research only</span></div>
    <p class="scope-note">Inspect deterministic findings and their evidence. Imported artifacts provide local SHA-256 byte integrity only; provenance is unauthenticated. Finding-specific advisories abstain when observation scope or clock evidence is unverified. The separate toy example is uncalibrated. No operational or real-time claim is made.</p>
    <form id="investigator-form" class="investigator-form">
      <div id="demo-owner-fill" hidden>
        <label>Private demo access code <input id="demo-owner-code" type="password" autocomplete="off" placeholder="Code from demo terminal" /></label>
        <button id="demo-owner-fill-btn" type="button">Prefill demo owner details</button>
        <p id="demo-owner-fill-status" role="status" aria-live="polite"></p>
      </div>
      <label>Finding target ID
        <input id="investigator-incident-id" name="incidentId" type="text" required value="${escapeHtml(state.incidentId)}" placeholder="inc-..." />
      </label>
      <label>Owner / investigator token
        <input id="investigator-token" name="token" type="password" required autocomplete="off" placeholder="Owner bearer token" />
      </label>
      <button id="investigator-load-btn" type="submit" ${state.status === 'loading' ? 'disabled' : ''}>${state.status === 'loading' ? 'Loading...' : 'Load synthetic findings'}</button>
    </form>
    <p id="investigator-status" class="${state.status === 'error' ? 'error-banner' : 'scope-note'}" role="${state.status === 'error' ? 'alert' : 'status'}" aria-live="polite">${escapeHtml(statusText)}</p>
    ${state.status === 'ready' ? `
      <ol class="journey-stages" aria-label="Investigator review stages">
        <li>1. Compare</li><li>2. Inspect evidence</li><li>3. Explore advisory &amp; replay</li><li>4. Review gates</li>
      </ol>
      <p class="scope-note">${['PASS', 'FAIL', 'INCONCLUSIVE', 'BLOCKED'].map((verdict) => `${verdict}: ${state.findings.filter((entry) => entry.finding.verdict === verdict).length}`).join(' · ')}</p>
      ${comparisonHtml}
      ${!comparisonHtml ? '<p class="scope-note">No comparable imported pair is available. Inspect the individual findings below.</p>' : ''}
      <section class="workbench-step" aria-labelledby="evidence-step-heading">
      <h3 id="evidence-step-heading">2. Findings &amp; verified evidence</h3>
      <p class="scope-note">Expand an imported artifact to inspect recorded observations, service events and escaped JSON. Review notes leave the original finding unchanged.</p>
      <div class="investigator-table-wrap">
        <table id="investigator-table" class="investigator-table" role="table">
          <caption>Authorized synthetic testing findings for incident <code>${escapeHtml(state.incidentId)}</code></caption>
          <thead>
            <tr>
              <th scope="col">Finding &amp; Requirement</th>
              <th scope="col">Verdict</th>
              <th scope="col">Uncertainty</th>
              <th scope="col">Authorized Evidence</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      </section>
      <section class="workbench-step" aria-labelledby="explore-step-heading">
      <h3 id="explore-step-heading">3. Advisory &amp; synthetic replay</h3>
      <div class="investigator-panels">
      ${toyHtml}
      ${replayHtml}
      </div>
      </section>
      <details class="governance-drawer">
      <summary>4. Governance, audit &amp; release gates</summary>
      <p class="scope-note">Inspect audit delivery, receipt scope and evaluation status. Release and blind-evaluation claims require independent approval.</p>
      <div class="investigator-panels">
      ${positionHtml}
      ${auditHtml}
      ${evaluationHtml}
      </div>
      </details>
    ` : ''}
  `;
}

export function mountInvestigatorView({ container, fetchFindings, fetchEvidence = null, submitReview = null, fetchToyAdvisory = null, fetchEvidenceAdvisory = null, requestSyntheticReplay = null, fetchAuditStreamStatus = null, fetchEvaluationStatus = null, createPositionReceiptWindow = null, fetchPositionReceiptAdvisory = null }) {
  if (!container) return { setIncidentId: () => {} };
  let state = createInitialInvestigatorState();
  let lastTokenValue = '';
  let requestGeneration = 0;
  let replayGeneration = 0;
  let comparisonGeneration = 0;
  let positionGeneration = 0;
  let replayTimer = null;
  async function loadDemoOwner(code) {
    if (document.querySelector('meta[name="demo-owner-preset"]')?.content !== 'enabled' || !code) return false;
    const response = await fetch('/demo/owner-preset', { method: 'POST', headers: { 'x-demo-owner-code': code }, cache: 'no-store' });
    if (!response.ok) throw new Error('demo-owner-unavailable');
    const preset = await response.json();
    if (typeof preset.incidentId !== 'string' || typeof preset.ownerToken !== 'string') throw new Error('invalid-demo-owner');
    const incident = container.querySelector('#investigator-incident-id');
    const token = container.querySelector('#investigator-token');
    const form = container.querySelector('#investigator-form');
    if (!incident || !token || !form) return false;
    incident.value = preset.incidentId;
    token.value = preset.ownerToken;
    incident.dispatchEvent(new Event('input', { bubbles: true }));
    lastTokenValue = preset.ownerToken;
    state = { ...state, incidentId: preset.incidentId };
    form.requestSubmit();
    return true;
  }
  const stopReplayTimer = () => {
    replayGeneration++;
    if (replayTimer) { clearTimeout(replayTimer); replayTimer = null; }
  };
  // Polling updates only the replay output. Keep other panels, controls and
  // their DOM nodes intact while the user reads evidence or edits a review.
  const patchReplayOutput = () => {
    const output = container.querySelector('.replay-output');
    if (!output) return;
    const template = document.createElement('template');
    template.innerHTML = renderInvestigatorHtml(state);
    const next = template.content.querySelector('.replay-output');
    if (!next) return;
    const scroll = output.querySelector('.investigator-table-wrap')?.scrollLeft ?? 0;
    output.replaceChildren(...next.childNodes);
    const table = output.querySelector('.investigator-table-wrap');
    if (table) table.scrollLeft = scroll;
    for (const button of container.querySelectorAll('.synthetic-replay-btn[aria-pressed]')) {
      const { action, speed } = button.dataset;
      const data = state.syntheticReplay?.data;
      const pressed = action === 'speed' ? Number(speed) === (data?.speed ?? 1)
        : action === 'play' ? Boolean(data?.playing) : !data?.playing;
      button.setAttribute('aria-pressed', String(pressed));
    }
  };
  const scheduleReplayPoll = (generation, incidentId, token) => {
    stopReplayTimer();
    if (typeof requestSyntheticReplay !== 'function') return;
    const pollReplayGen = ++replayGeneration;
    replayTimer = setTimeout(async () => {
      replayTimer = null;
      if (generation !== requestGeneration || pollReplayGen !== replayGeneration || !container.isConnected) return;
      try {
        const data = await requestSyntheticReplay('', { incidentId, token });
        if (generation !== requestGeneration || pollReplayGen !== replayGeneration || !container.isConnected) return;
        state = { ...state, syntheticReplay: { status: 'ready', data } };
        patchReplayOutput();
        if (data?.playing) scheduleReplayPoll(generation, incidentId, token);
      } catch (err) {
        if (generation !== requestGeneration || pollReplayGen !== replayGeneration || !container.isConnected) return;
        state = { ...state, syntheticReplay: { status: 'error', error: err?.message || 'synthetic-replay-unavailable' } };
        patchReplayOutput();
      }
    }, 1000);
  };
  // Async renders must not steal focus if the user moved to another control.
  const focusIfUnmoved = (target) => {
    const active = document.activeElement;
    if (active === document.body) return target;
    if (typeof target === 'string' && active?.matches(target)) return target;
    if (target && typeof target === 'object' && active?.dataset?.findingId === target.findingId && active?.dataset?.refId === target.refId) return target;
    return null;
  };

  const render = (focusTarget = null) => {
    // Preserve the control the user moved to while a request was pending. Build a
    // structural path without interpolating user-provided IDs into a selector.
    const active = document.activeElement;
    let focusPath = null, selection = null, focusSignature = null;
    if (active && container.contains(active)) {
      const parts = [];
      for (let node = active; node && node !== container; node = node.parentElement) {
        const siblings = Array.from(node.parentElement?.children ?? []).filter((item) => item.tagName === node.tagName);
        parts.unshift(`${node.tagName.toLowerCase()}:nth-of-type(${siblings.indexOf(node) + 1})`);
      }
      focusPath = parts.join(' > ');
      focusSignature = [active.tagName, active.id, active.getAttribute('name'), active.className, active.getAttribute('data-finding-id'), active.getAttribute('data-ref-id'), active.getAttribute('data-action'), active.getAttribute('data-speed')];
      if (typeof active.selectionStart === 'number') selection = [active.selectionStart, active.selectionEnd, active.selectionDirection];
    }
    const incidentInput = container.querySelector('#investigator-incident-id');
    const tokenInput = container.querySelector('#investigator-token');
    if (incidentInput) state = { ...state, incidentId: incidentInput.value };
    if (tokenInput) lastTokenValue = tokenInput.value;
    const openContexts = [...container.querySelectorAll('.finding-context')].map((node) => node.open);
    const governanceOpen = container.querySelector('.governance-drawer')?.open ?? false;
    const scrollPositions = [...container.querySelectorAll('.evidence-json, .investigator-table-wrap')].map((node) => [node.scrollLeft, node.scrollTop]);
    container.innerHTML = renderInvestigatorHtml(state);
    const governance = container.querySelector('.governance-drawer');
    if (governance) governance.open = governanceOpen;
    container.querySelectorAll('.finding-context').forEach((node, index) => { if (openContexts[index]) node.open = true; });
    container.querySelectorAll('.evidence-json, .investigator-table-wrap').forEach((node, index) => {
      if (scrollPositions[index]) node.scrollTo(...scrollPositions[index]);
    });
    const restoredToken = container.querySelector('#investigator-token');
    if (restoredToken && lastTokenValue) restoredToken.value = lastTokenValue;
    const form = container.querySelector('#investigator-form');
    const demoFill = container.querySelector('#demo-owner-fill');
    if (demoFill && document.querySelector('meta[name="demo-owner-preset"]')?.content === 'enabled') {
      demoFill.hidden = false;
      const code = demoFill.querySelector('#demo-owner-code');
      const button = demoFill.querySelector('#demo-owner-fill-btn');
      const status = demoFill.querySelector('#demo-owner-fill-status');
      button.addEventListener('click', async () => {
        if (!code.value.trim()) { status.textContent = 'Enter the private code printed in the demo terminal.'; return; }
        button.disabled = true;
        try {
          await loadDemoOwner(code.value.trim());
        } catch { status.textContent = 'Demo details unavailable. Check the private code in the terminal.'; }
        finally { button.disabled = false; }
      });
    }
    for (const input of form?.querySelectorAll('input') ?? []) {
      if (input.id === 'demo-owner-code') continue;
      input.addEventListener('input', () => {
        stopReplayTimer();
        requestGeneration += 1;
        comparisonGeneration += 1;
        positionGeneration += 1;
        lastTokenValue = container.querySelector('#investigator-token')?.value ?? '';
        state = { ...state, status: 'idle', error: null, findings: [], evidenceDetails: {}, comparison: null, comparisonSelection: null, reviewStatusByFinding: {}, toyAdvisory: null, syntheticReplay: null, auditStatus: null, evaluationReport: null, positionReceipt: null };
        container.querySelectorAll('.workbench-step, .governance-drawer').forEach((node) => node.remove());
        container.querySelector('.journey-stages')?.remove();
        container.querySelector('.finding-comparison')?.remove();
        container.querySelector('section[aria-labelledby="toy-advisory-heading"]')?.remove();
        container.querySelector('section[aria-labelledby="synthetic-replay-heading"]')?.remove();
        container.querySelector('section[aria-labelledby="audit-stream-heading"]')?.remove();
        container.querySelector('section[aria-labelledby="evaluation-heading"]')?.remove();
        container.querySelector('section[aria-labelledby="position-receipt-heading"]')?.remove();
        const status = container.querySelector('#investigator-status');
        if (status) { status.textContent = 'Credentials changed. Load findings again.'; status.setAttribute('role', 'status'); }
        const button = container.querySelector('#investigator-load-btn');
        if (button) { button.disabled = false; button.textContent = 'Load synthetic findings'; }
      });
    }
    container.querySelector('.position-receipt-form')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const participantId = String(new FormData(event.currentTarget).get('participantId') ?? '').trim();
      const incidentId = container.querySelector('#investigator-incident-id')?.value.trim() || state.incidentId;
      const token = container.querySelector('#investigator-token')?.value.trim() || lastTokenValue;
      const generation = requestGeneration, positionRequest = ++positionGeneration;
      state = { ...state, positionReceipt: { status: 'loading', participantId } }; render();
      try {
        if (typeof createPositionReceiptWindow !== 'function') throw new Error('unavailable');
        const window = await createPositionReceiptWindow('', { incidentId, token, participantId });
        if (generation !== requestGeneration || positionRequest !== positionGeneration) return;
        state = { ...state, positionReceipt: { status: 'ready', participantId, window } };
      } catch (error) { if (generation !== requestGeneration || positionRequest !== positionGeneration) return; state = { ...state, positionReceipt: { status: 'error', participantId, error: error?.message || 'unavailable' } }; }
      render(focusIfUnmoved('.position-receipt-form button'));
    });
    const checkPosition = async (evidenceId) => {
      const generation = requestGeneration, positionRequest = ++positionGeneration;
      const incidentId = container.querySelector('#investigator-incident-id')?.value.trim() || state.incidentId;
      const token = container.querySelector('#investigator-token')?.value.trim() || lastTokenValue;
      const current = state.positionReceipt;
      const window = current?.window?.evidenceId === evidenceId ? current.window : { evidenceId };
      state = { ...state, positionReceipt: { status: 'ready', participantId: current?.participantId ?? '', window, advisory: { status: 'loading' } } }; render();
      try {
        if (typeof fetchPositionReceiptAdvisory !== 'function') throw new Error('unavailable');
        const data = await fetchPositionReceiptAdvisory('', { incidentId, token, evidenceId });
        if (generation !== requestGeneration || positionRequest !== positionGeneration) return;
        state = { ...state, positionReceipt: { ...state.positionReceipt, advisory: { status: 'ready', data } } };
      } catch { if (generation !== requestGeneration || positionRequest !== positionGeneration) return; state = { ...state, positionReceipt: { ...state.positionReceipt, advisory: { status: 'error' } } }; }
      render(focusIfUnmoved('.position-advisory-btn'));
    };
    container.querySelector('.position-existing-form')?.addEventListener('submit', (event) => { event.preventDefault(); const evidenceId = String(new FormData(event.currentTarget).get('evidenceId') ?? '').trim(); if (evidenceId) void checkPosition(evidenceId); });
    container.querySelector('.position-advisory-btn')?.addEventListener('click', () => { if (state.positionReceipt?.window?.evidenceId) void checkPosition(state.positionReceipt.window.evidenceId); });
    container.querySelector('.audit-status-btn')?.addEventListener('click', async () => {
      const generation = requestGeneration;
      const incidentId = container.querySelector('#investigator-incident-id')?.value.trim() || state.incidentId;
      const token = container.querySelector('#investigator-token')?.value.trim() || lastTokenValue;
      state = { ...state, auditStatus: { ...state.auditStatus, status: 'loading' } }; render();
      try {
        if (typeof fetchAuditStreamStatus !== 'function') throw new Error('unavailable');
        const data = await fetchAuditStreamStatus('', { incidentId, token });
        if (generation !== requestGeneration) return;
        state = { ...state, auditStatus: { status: 'ready', data } };
      } catch { if (generation !== requestGeneration) return; state = { ...state, auditStatus: { status: 'error' } }; }
      render(focusIfUnmoved('.audit-status-btn'));
    });
    for (const button of container.querySelectorAll('.synthetic-replay-btn')) {
      button.addEventListener('click', async () => {
        stopReplayTimer();
        const generation = requestGeneration, myReplayGen = ++replayGeneration, action = button.dataset.action, speedAttr = button.dataset.speed;
        const incidentId = container.querySelector('#investigator-incident-id')?.value.trim() || state.incidentId;
        const token = container.querySelector('#investigator-token')?.value.trim() || lastTokenValue;
        state = { ...state, syntheticReplay: { ...state.syntheticReplay, status: 'loading' } }; render();
        try {
          if (typeof requestSyntheticReplay !== 'function') throw new Error('unavailable');
          const data = await requestSyntheticReplay('', { incidentId, token, action: action === 'refresh' ? null : action, speed: action === 'speed' ? Number(speedAttr) : undefined });
          if (generation !== requestGeneration || myReplayGen !== replayGeneration) return;
          state = { ...state, syntheticReplay: { status: 'ready', data } };
          if (data?.playing) scheduleReplayPoll(generation, incidentId, token);
        } catch (err) { if (generation !== requestGeneration || myReplayGen !== replayGeneration) return; state = { ...state, syntheticReplay: { status: 'error', error: err?.message || 'synthetic-replay-unavailable' } }; }
        render(focusIfUnmoved(speedAttr ? `.synthetic-replay-btn[data-action="${action}"][data-speed="${speedAttr}"]` : `.synthetic-replay-btn[data-action="${action}"]`));
      });
    }
    container.querySelector('.eval-status-btn')?.addEventListener('click', async () => {
      const generation = requestGeneration;
      const incidentId = container.querySelector('#investigator-incident-id')?.value.trim() || state.incidentId;
      const token = container.querySelector('#investigator-token')?.value.trim() || lastTokenValue;
      state = { ...state, evaluationReport: { ...state.evaluationReport, status: 'loading' } }; render();
      try {
        if (typeof fetchEvaluationStatus !== 'function') throw new Error('unavailable');
        const data = await fetchEvaluationStatus('', { incidentId, token });
        if (generation !== requestGeneration) return;
        state = { ...state, evaluationReport: { status: 'ready', data } };
      } catch { if (generation !== requestGeneration) return; state = { ...state, evaluationReport: { status: 'error' } }; }
      render(focusIfUnmoved('.eval-status-btn'));
    });
    container.querySelector('.toy-advisory-btn')?.addEventListener('click', async () => {
      const generation = requestGeneration;
      const incidentId = container.querySelector('#investigator-incident-id')?.value.trim() || state.incidentId;
      const token = container.querySelector('#investigator-token')?.value.trim() || lastTokenValue;
      state = { ...state, toyAdvisory: { ...state.toyAdvisory, status: 'loading' } };
      render();
      try {
        if (typeof fetchToyAdvisory !== 'function') throw new Error('unavailable');
        const data = await fetchToyAdvisory('', { incidentId, token });
        if (generation !== requestGeneration) return;
        state = { ...state, toyAdvisory: { status: 'ready', data } };
      } catch {
        if (generation !== requestGeneration) return;
        state = { ...state, toyAdvisory: { status: 'error' } };
      }
      render(focusIfUnmoved('.toy-advisory-btn'));
    });
    for (const btn of container.querySelectorAll('.evidence-advisory-btn')) {
      btn.addEventListener('click', async () => {
        const { findingId, refId } = btn.dataset;
        const key = `${findingId}::${refId}`;
        const generation = requestGeneration;
        const incidentId = container.querySelector('#investigator-incident-id')?.value.trim() || state.incidentId;
        const token = container.querySelector('#investigator-token')?.value.trim() || lastTokenValue;
        const setAdvisory = (advisory) => { const current = state.evidenceDetails?.[key]; if (current) state = { ...state, evidenceDetails: { ...state.evidenceDetails, [key]: { ...current, advisory } } }; };
        setAdvisory({ status: 'loading' }); render();
        try {
          if (typeof fetchEvidenceAdvisory !== 'function') throw new Error('unavailable');
          const data = await fetchEvidenceAdvisory('', { incidentId, token, findingId, refId });
          if (generation !== requestGeneration) return;
          setAdvisory({ status: 'ready', data });
        } catch {
          if (generation !== requestGeneration) return;
          setAdvisory({ status: 'error' });
        }
        render(focusIfUnmoved({ findingId, refId, advisory: true }));
      });
    }
    for (const btn of container.querySelectorAll('.evidence-toggle-btn')) {
      btn.addEventListener('click', async () => {
        const findingId = btn.dataset.findingId ?? '';
        const refId = btn.dataset.refId ?? '';
        if (!findingId || !refId) return;
        const key = `${findingId}::${refId}`;
        const existing = state.evidenceDetails?.[key];
        const focusSel = { findingId, refId };
        if (existing?.expanded) {
          state = { ...state, evidenceDetails: { ...state.evidenceDetails, [key]: { ...existing, expanded: false } } };
          render(focusSel);
          return;
        }
        if (existing?.status === 'ready' && existing.data) {
          state = { ...state, evidenceDetails: { ...state.evidenceDetails, [key]: { ...existing, expanded: true } } };
          render(focusSel);
          return;
        }
        if (typeof fetchEvidence !== 'function') {
          state = { ...state, evidenceDetails: { ...state.evidenceDetails, [key]: { expanded: true, status: 'error', error: 'evidence-artifact-not-found', data: null } } };
          render(focusSel);
          return;
        }
        const idVal = container.querySelector('#investigator-incident-id')?.value.trim() || state.incidentId;
        const tokVal = container.querySelector('#investigator-token')?.value.trim() || lastTokenValue;
        const generation = requestGeneration;
        state = { ...state, evidenceDetails: { ...state.evidenceDetails, [key]: { expanded: true, status: 'loading', error: null, data: null } } };
        render(focusSel);
        try {
          const data = await fetchEvidence('', { incidentId: idVal, token: tokVal, findingId, refId });
          if (generation !== requestGeneration) return;
          const expanded = state.evidenceDetails?.[key]?.expanded === true;
          state = { ...state, evidenceDetails: { ...state.evidenceDetails, [key]: { expanded, status: 'ready', error: null, data } } };
        } catch (err) {
          if (generation !== requestGeneration) return;
          const expanded = state.evidenceDetails?.[key]?.expanded === true;
          state = { ...state, evidenceDetails: { ...state.evidenceDetails, [key]: { expanded, status: 'error', error: err?.message || 'evidence-artifact-not-found', data: null } } };
        }
        render(focusIfUnmoved(focusSel));
      });
    }
    const preserved = focusPath ? container.querySelector(`:scope > ${focusPath}`) : null;
    const sameControl = preserved && JSON.stringify([preserved.tagName, preserved.id, preserved.getAttribute('name'), preserved.className, preserved.getAttribute('data-finding-id'), preserved.getAttribute('data-ref-id'), preserved.getAttribute('data-action'), preserved.getAttribute('data-speed')]) === JSON.stringify(focusSignature);
    if (sameControl && !preserved.disabled && typeof preserved.focus === 'function') {
      preserved.focus();
      if (selection && typeof preserved.setSelectionRange === 'function') preserved.setSelectionRange(...selection);
    } else if (typeof focusTarget === 'string') {
      container.querySelector(focusTarget)?.focus();
    } else if (focusTarget) {
      const targetBtn = Array.from(container.querySelectorAll(focusTarget.advisory ? '.evidence-advisory-btn' : '.evidence-toggle-btn'))
        .find((b) => b.dataset.findingId === focusTarget.findingId && b.dataset.refId === focusTarget.refId);
      targetBtn?.focus();
    }
    const comparisonForm = container.querySelector('#comparison-form');
    for (const select of comparisonForm?.querySelectorAll('select') ?? []) {
      select.addEventListener('change', () => {
      comparisonGeneration += 1;
        state = { ...state, comparison: null, comparisonSelection: { ...state.comparisonSelection, [select.name]: select.value } };
        container.querySelector('.comparison-columns')?.remove();
        container.querySelector('.finding-comparison [role="alert"]')?.remove();
        container.querySelector('.finding-comparison [role="status"]')?.remove();
        const compareButton = comparisonForm.querySelector('button[type="submit"]');
        if (compareButton) { compareButton.disabled = false; compareButton.textContent = 'Compare evidence'; }
      });
    }
    comparisonForm?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const selection = new FormData(event.currentTarget);
      const left = state.findings.find((item) => item.finding?.findingId === selection.get('left'));
      const right = state.findings.find((item) => item.finding?.findingId === selection.get('right'));
      const generation = ++comparisonGeneration;
      if (!left || !right || left === right || left.finding.requirementId !== right.finding.requirementId) {
        state = { ...state, comparison: { status: 'error', error: 'Choose two different imported findings for the same requirement.' } };
        render(focusIfUnmoved('#comparison-form button[type="submit"]'));
        return;
      }
      const incidentId = container.querySelector('#investigator-incident-id')?.value.trim() || state.incidentId;
      const token = container.querySelector('#investigator-token')?.value.trim() || lastTokenValue;
      const scopeGeneration = requestGeneration;
      state = { ...state, comparison: { status: 'loading' } };
      render();
      try {
        if (typeof fetchEvidence !== 'function') throw new Error('evidence unavailable');
        const entries = await Promise.all([left, right].map(async ({ finding, importMetadata }) => ({
          finding, evidence: await fetchEvidence('', { incidentId, token, findingId: finding.findingId, refId: importMetadata.verifiedArtifacts[0].refId }),
        })));
        if (scopeGeneration !== requestGeneration || generation !== comparisonGeneration) return;
        state = { ...state, comparison: { status: 'ready', entries } };
      } catch {
        if (scopeGeneration !== requestGeneration || generation !== comparisonGeneration) return;
        state = { ...state, comparison: { status: 'error', error: 'Evidence could not be loaded or failed its integrity check.' } };
      }
      render(focusIfUnmoved('#comparison-form button[type="submit"]'));
    });
    for (const reviewForm of container.querySelectorAll('.review-form')) {
      const findingId = reviewForm.dataset.findingId ?? '';
      const box = reviewForm.closest('.review-box');
      box?.addEventListener('toggle', () => {
        if (!box.isConnected || !findingId) return;
        const current = state.reviewStatusByFinding?.[findingId] ?? {};
        state = { ...state, reviewStatusByFinding: { ...state.reviewStatusByFinding, [findingId]: { ...current, open: box.open } } };
      });
      const rememberDraft = () => {
        const data = new FormData(reviewForm);
        const current = state.reviewStatusByFinding?.[findingId] ?? {};
        const draft = { disposition: String(data.get('disposition') ?? 'confirmed'), reviewerLabel: String(data.get('reviewerLabel') ?? ''), note: String(data.get('note') ?? '') };
        const previous = current.draft;
        const unchanged = previous && draft.disposition === previous.disposition && draft.reviewerLabel.trim() === previous.reviewerLabel.trim() && draft.note.trim() === previous.note.trim();
        state = { ...state, reviewStatusByFinding: { ...state.reviewStatusByFinding, [findingId]: { ...current, open: true, saved: false, clientReviewId: unchanged ? current.clientReviewId : null, draft } } };
      };
      reviewForm.addEventListener('input', rememberDraft);
      reviewForm.addEventListener('change', rememberDraft);
      reviewForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const findingId = reviewForm.dataset.findingId ?? '';
        if (!findingId || typeof submitReview !== 'function') return;
        const formData = new FormData(reviewForm);
        const disposition = String(formData.get('disposition') ?? 'confirmed');
        const reviewerLabel = String(formData.get('reviewerLabel') ?? '').trim();
        const note = String(formData.get('note') ?? '').trim();
        if (!note) return;
        const incidentId = container.querySelector('#investigator-incident-id')?.value.trim() || state.incidentId;
        const token = container.querySelector('#investigator-token')?.value.trim() || lastTokenValue;
        const generation = requestGeneration;
        const draft = { disposition, reviewerLabel, note };
        const clientReviewId = state.reviewStatusByFinding?.[findingId]?.clientReviewId ?? crypto.randomUUID();
        state = { ...state, reviewStatusByFinding: { ...state.reviewStatusByFinding, [findingId]: { submitting: true, error: null, draft, open: true, clientReviewId } } };
        render();
        try {
          const updated = await submitReview('', { incidentId, token, findingId, disposition, note, reviewerLabel, clientReviewId });
          if (generation !== requestGeneration) return;
          state = {
            ...state,
            findings: state.findings.map((item) => item.finding?.findingId === findingId ? { ...item, humanReviews: updated.humanReviews ?? item.humanReviews } : item),
            reviewStatusByFinding: { ...state.reviewStatusByFinding, [findingId]: { submitting: false, error: null, saved: true, open: true } },
          };
        } catch (err) {
          if (generation !== requestGeneration) return;
          state = {
            ...state,
            reviewStatusByFinding: { ...state.reviewStatusByFinding, [findingId]: { submitting: false, error: err?.message || 'review-failed', draft, open: true, clientReviewId } },
          };
        }
        render(focusIfUnmoved(`.review-form[data-finding-id="${findingId}"] button[type="submit"]`));
      });
    }
    form?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const idVal = container.querySelector('#investigator-incident-id')?.value.trim() ?? '';
      const tokVal = container.querySelector('#investigator-token')?.value.trim() ?? '';
      lastTokenValue = tokVal;
      if (!idVal || !tokVal) {
        state = { ...state, incidentId: idVal, status: 'error', error: !tokVal ? 'missing-token' : 'missing-incident-id', findings: [], evidenceDetails: {} };
        render();
        return;
      }
      stopReplayTimer();
      comparisonGeneration += 1;
      state = { ...state, positionReceipt: null, incidentId: idVal, status: 'loading', error: null, findings: [], evidenceDetails: {}, comparison: null, comparisonSelection: null, reviewStatusByFinding: {}, toyAdvisory: null, syntheticReplay: null, auditStatus: null, evaluationReport: null };
      const generation = ++requestGeneration;
      render();
      try {
        const res = await fetchFindings('', { incidentId: idVal, token: tokVal });
        if (generation !== requestGeneration) return;
        const findings = Array.isArray(res?.findings) ? res.findings : [];
        state = {
          ...state,
          incidentId: idVal,
          status: findings.length === 0 ? 'empty' : 'ready',
          error: null,
          findings,
          comparisonSelection: (() => {
            const candidates = findings.filter((item) => item.sourceKind === 'imported-test-artifact' && item.importMetadata?.verifiedArtifacts?.length);
            const pass = candidates.find((item) => item.finding?.verdict === 'PASS' && candidates.some((other) => other.finding?.verdict === 'FAIL' && other.finding.requirementId === item.finding.requirementId));
            const fail = pass && candidates.find((item) => item.finding?.verdict === 'FAIL' && item.finding.requirementId === pass.finding.requirementId);
            return pass && fail ? { left: pass.finding.findingId, right: fail.finding.findingId } : null;
          })(),
          evidenceDetails: {},
        };
      } catch (err) {
        if (generation !== requestGeneration) return;
        state = {
          ...state,
          incidentId: idVal,
          status: 'error',
          error: err?.message || 'findings-unavailable',
          findings: [],
          evidenceDetails: {},
        };
      }
      render(focusIfUnmoved('#investigator-load-btn'));
    });
  };

  render();
  return {
    loadDemoOwner,
    setIncidentId(id, { replace = false } = {}) {
      if (typeof id === 'string' && id && (!state.incidentId || (replace && state.incidentId !== id))) {
        if (replace) {
          stopReplayTimer();
          requestGeneration++;
          comparisonGeneration++;
          positionGeneration++;
          lastTokenValue = '';
          const token = container.querySelector('#investigator-token');
          if (token) token.value = '';
          state = createInitialInvestigatorState();
        }
        const input = container.querySelector('#investigator-incident-id');
        if (input) input.value = id;
        state = { ...state, incidentId: id };
        render();
      }
    },
  };
}
