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
};

export function createInitialInvestigatorState() {
  return {
    incidentId: '',
    status: 'idle', // idle | loading | empty | ready | error
    error: null,
    findings: [],
    evidenceDetails: {},
  };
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
      ? `<span class="badge badge-live" data-source-kind="imported-test-artifact">Source: Imported test artifact</span><br /><span class="scope-note">Integrity: Local SHA-256 verified bytes only (unauthenticated provenance; run <code>${escapeHtml(entry?.importMetadata?.runId ?? f.runId)}</code>, manifest <code>${escapeHtml(String(entry?.importMetadata?.manifestSha256 ?? '').slice(0, 12))}</code>)</span>`
      : `<span class="badge badge-unknown" data-source-kind="manual-summary">Source: Manual owner summary</span><br /><span class="scope-note">Unverified summary (no manifest or digest check)</span>`;
    const detailsMap = state.evidenceDetails ?? {};
    const artifactListHtml = verifiedArtifacts.length > 0
      ? `<div class="scope-note">Verified local artifacts: ${verifiedArtifacts.map((a) => {
        const key = `${f.findingId}::${a.refId}`;
        const detail = detailsMap[key];
        const expanded = Boolean(detail?.expanded);
        return `<code>${escapeHtml(a.name)}</code> (<code>${escapeHtml(String(a.sha256).slice(0, 12))}</code>) <button type="button" class="evidence-toggle-btn" data-finding-id="${escapeHtml(f.findingId)}" data-ref-id="${escapeHtml(a.refId)}" aria-expanded="${expanded ? 'true' : 'false'}">${expanded ? `Hide evidence: ${escapeHtml(a.refId)}` : `Inspect evidence: ${escapeHtml(a.refId)}`}</button>${renderEvidenceDrilldown(f.findingId, a.refId, detail)}`;
      }).join(' ')}</div>`
      : '';
    if (items.length > 0 || missing.length > 0) {
      evidenceHtml = (items.length ? `<p class="scope-note">Owner-supplied summaries; not verified against artifact content.</p><ul>${items.map((item) => `<li><code>${escapeHtml(item.refId)}</code>: ${escapeHtml(item.summary)}</li>`).join('')}</ul>` : '')
        + artifactListHtml
        + (missing.length ? `<p class="uncertainty">Evidence details unavailable from service for refs: ${missing.map((r) => `<code>${escapeHtml(r)}</code>`).join(', ')}</p>` : '');
    } else {
      evidenceHtml = `${artifactListHtml}<p class="uncertainty">No evidence references recorded.</p>`;
    }
    return `<tr>
      <td><code>${escapeHtml(f.findingId)}</code><br /><span class="scope-note">${escapeHtml(f.requirementId)} (${escapeHtml(f.ruleId)})</span><br />${sourceHtml}</td>
      <td><span class="badge ${badgeClass}" data-verdict="${escapeHtml(verdict)}">Verdict: ${escapeHtml(verdict)}</span></td>
      <td>${uncertainty}</td>
      <td>${evidenceHtml}</td>
    </tr>`;
  }).join('');

  const comparable = state.findings.filter((entry) => entry.sourceKind === 'imported-test-artifact' && entry.importMetadata?.verifiedArtifacts?.length);
  const options = (selected) => comparable.map(({ finding }) => `<option value="${escapeHtml(finding.findingId)}" ${finding.findingId === selected ? 'selected' : ''}>${escapeHtml(finding.requirementId)} — ${escapeHtml(finding.verdict)} — ${escapeHtml(finding.findingId)}</option>`).join('');
  const comparison = state.comparison;
  const comparisonHtml = comparable.length >= 2 ? `<section class="finding-comparison" aria-labelledby="comparison-heading">
    <h3 id="comparison-heading">Compare findings</h3>
    <p>Select two imported findings for the same requirement. These are separate synthetic runs; matching requirements alone do not establish an independently controlled pair.</p>
    <form id="comparison-form"><label>First finding <select name="left" required><option value="">Choose a finding</option>${options(state.comparisonSelection?.left)}</select></label>
    <label>Second finding <select name="right" required><option value="">Choose a finding</option>${options(state.comparisonSelection?.right)}</select></label>
    <button type="submit" ${comparison?.status === 'loading' ? 'disabled' : ''}>${comparison?.status === 'loading' ? 'Loading evidence...' : 'Compare evidence'}</button></form>
    ${comparison?.status === 'loading' ? '<p role="status">Loading evidence for comparison...</p>' : ''}
    ${comparison?.status === 'error' ? `<p role="alert">${escapeHtml(comparison.error)}</p>` : ''}
    ${comparison?.status === 'ready' ? `<div class="comparison-columns" aria-live="polite">${comparison.entries.map(({ finding, evidence }) => `<section><h4>${escapeHtml(finding.verdict)}: ${escapeHtml(finding.findingId)}</h4><p>${escapeHtml(finding.requirementId)} · run ${escapeHtml(finding.runId)} · evidence ${escapeHtml(evidence.refId)}</p>${renderEvidenceObservationSummary(evidence.parsed) || '<p>Comparable observations unavailable in this artifact.</p>'}<p class="scope-note">Locally verified bytes; provenance is not authenticated.</p></section>`).join('')}</div>` : ''}
    </section>` : '';

  return `
    <h2 id="investigator-heading">Investigator findings (synthetic, owner-scoped)</h2>
    <p class="scope-note">Synthetic research findings only. Imported test artifacts verify local SHA-256 byte integrity against a run manifest (not independently authenticated provenance); manual summaries have no artifact verification. No model score, explanation, chart, or real-time operational claim is available in this view.</p>
    <form id="investigator-form" class="investigator-form">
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
      ${comparisonHtml}
      <div class="investigator-table-wrap">
        <table id="investigator-table" class="investigator-table">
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
    ` : ''}
  `;
}

export function mountInvestigatorView({ container, fetchFindings, fetchEvidence = null }) {
  if (!container) return { setIncidentId: () => {} };
  let state = createInitialInvestigatorState();
  let lastTokenValue = '';
  let requestGeneration = 0;
  let comparisonGeneration = 0;

  const render = (focusTarget = null) => {
    const incidentInput = container.querySelector('#investigator-incident-id');
    const tokenInput = container.querySelector('#investigator-token');
    if (incidentInput) state = { ...state, incidentId: incidentInput.value };
    if (tokenInput) lastTokenValue = tokenInput.value;
    container.innerHTML = renderInvestigatorHtml(state);
    const restoredToken = container.querySelector('#investigator-token');
    if (restoredToken && lastTokenValue) restoredToken.value = lastTokenValue;
    const form = container.querySelector('#investigator-form');
    for (const input of form?.querySelectorAll('input') ?? []) {
      input.addEventListener('input', () => {
        requestGeneration += 1;
        comparisonGeneration += 1;
        state = { ...state, status: 'idle', error: null, findings: [], evidenceDetails: {}, comparison: null, comparisonSelection: null };
        container.querySelector('.investigator-table-wrap')?.remove();
        container.querySelector('.finding-comparison')?.remove();
        const status = container.querySelector('#investigator-status');
        if (status) { status.textContent = 'Credentials changed. Load findings again.'; status.setAttribute('role', 'status'); }
        const button = container.querySelector('#investigator-load-btn');
        if (button) { button.disabled = false; button.textContent = 'Load synthetic findings'; }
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
        render(focusSel);
      });
    }
    if (focusTarget) {
      const targetBtn = Array.from(container.querySelectorAll('.evidence-toggle-btn'))
        .find((b) => b.dataset.findingId === focusTarget.findingId && b.dataset.refId === focusTarget.refId);
      targetBtn?.focus();
    }
    const comparisonForm = container.querySelector('#comparison-form');
    for (const select of comparisonForm?.querySelectorAll('select') ?? []) {
      select.addEventListener('change', () => {
        state = { ...state, comparisonSelection: { ...state.comparisonSelection, [select.name]: select.value } };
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
        render();
        return;
      }
      const incidentId = container.querySelector('#investigator-incident-id')?.value.trim();
      const token = container.querySelector('#investigator-token')?.value.trim();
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
      render();
    });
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
      comparisonGeneration += 1;
      state = { ...state, incidentId: idVal, status: 'loading', error: null, findings: [], evidenceDetails: {}, comparison: null, comparisonSelection: null };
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
      render();
    });
  };

  render();
  return {
    setIncidentId(id) {
      if (typeof id === 'string' && id && !state.incidentId) {
        state = { ...state, incidentId: id };
        render();
      }
    },
  };
}
