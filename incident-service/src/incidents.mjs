import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  CONTRACT_VERSION,
  PROVISIONAL_THRESHOLDS_MS,
  assertIncidentScope,
  computeSourceFreshness,
  isMessageVisibleTo,
  validateFreshnessView,
  validateMarkerEvent,
  validateMessageEvent,
} from '../../shared-contracts/src/validate.mjs';
import { validateFinding } from '../../testing-system/src/validate.mjs';

const ID_RE = /^[A-Za-z0-9._-]{1,80}$/;
const SHA256_RE = /^[a-f0-9]{64}$/;
const MAX_IMPORT_MANIFEST_BYTES = 262144;
const MAX_IMPORT_ARTIFACTS = 32;
const MAX_IMPORT_ARTIFACT_BYTES = 65536;

function sha256Hex(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function verifyImportedTestArtifact(incidentId, finding, importArtifact) {
  if (!importArtifact || typeof importArtifact !== 'object' || Array.isArray(importArtifact)) {
    return { ok: false, status: 400, error: 'missing-import-artifact' };
  }
  const { manifestRaw, expectedManifestSha256, artifacts } = importArtifact;
  if (typeof manifestRaw !== 'string' || !manifestRaw.trim() || Buffer.byteLength(manifestRaw, 'utf8') > MAX_IMPORT_MANIFEST_BYTES) {
    return { ok: false, status: 400, error: 'invalid-import-manifest' };
  }
  if (typeof expectedManifestSha256 !== 'string' || !SHA256_RE.test(expectedManifestSha256)) {
    return { ok: false, status: 400, error: 'invalid-expected-manifest-digest' };
  }
  const manifestSha256 = sha256Hex(manifestRaw);
  if (manifestSha256 !== expectedManifestSha256) {
    return { ok: false, status: 400, error: 'manifest-digest-mismatch' };
  }
  let manifest;
  try {
    manifest = JSON.parse(manifestRaw);
  } catch {
    return { ok: false, status: 400, error: 'invalid-import-manifest' };
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)
    || manifest.schemaVersion !== 1 || manifest.status !== 'FINALIZED'
    || !Array.isArray(manifest.artifacts) || !Array.isArray(manifest.findings)) {
    return { ok: false, status: 400, error: 'invalid-import-manifest' };
  }
  if (typeof manifest.incidentId !== 'string' || manifest.incidentId !== incidentId) {
    return { ok: false, status: 403, error: 'cross-incident-artifact-rejected' };
  }
  if (typeof manifest.runId !== 'string' || manifest.runId !== finding.runId) {
    return { ok: false, status: 400, error: 'cross-run-artifact-rejected' };
  }
  const expectedFindingSha = sha256Hex(JSON.stringify(finding));
  const matchingFindings = manifest.findings.filter((f) => f && f.findingId === finding.findingId);
  if (matchingFindings.length > 1 || new Set(finding.evidenceRefs).size !== finding.evidenceRefs.length) {
    return { ok: false, status: 400, error: 'ambiguous-import-manifest' };
  }
  const manifestFinding = matchingFindings[0];
  if (!manifestFinding || manifestFinding.verdict !== finding.verdict
    || manifestFinding.requirementId !== finding.requirementId
    || manifestFinding.findingSha256 !== expectedFindingSha) {
    return { ok: false, status: 400, error: 'finding-manifest-mismatch' };
  }
  if (!Array.isArray(artifacts) || artifacts.length > MAX_IMPORT_ARTIFACTS) {
    return { ok: false, status: 400, error: 'invalid-imported-artifacts' };
  }
  const suppliedByRef = new Map();
  for (const item of artifacts) {
    if (!item || typeof item !== 'object' || Array.isArray(item)
      || typeof item.evidenceRef !== 'string' || !ID_RE.test(item.evidenceRef)
      || typeof item.name !== 'string' || !item.name.trim()
      || typeof item.rawJson !== 'string' || Buffer.byteLength(item.rawJson, 'utf8') > MAX_IMPORT_ARTIFACT_BYTES
      || suppliedByRef.has(item.evidenceRef)) {
      return { ok: false, status: 400, error: 'invalid-imported-artifact' };
    }
    suppliedByRef.set(item.evidenceRef, item);
  }
  const allowedRefs = new Set(finding.evidenceRefs);
  for (const refId of suppliedByRef.keys()) {
    if (!allowedRefs.has(refId)) {
      return { ok: false, status: 400, error: 'unreferenced-imported-artifact' };
    }
  }
  const verifiedArtifacts = [];
  const importedEvidenceBlobs = Object.create(null);
  for (const refId of finding.evidenceRefs) {
    const matchingArtifacts = manifest.artifacts.filter((a) => a && a.evidenceRef === refId);
    if (matchingArtifacts.length > 1) return { ok: false, status: 400, error: 'ambiguous-import-manifest' };
    const entry = matchingArtifacts[0];
    if (!entry || typeof entry.sha256 !== 'string' || !SHA256_RE.test(entry.sha256) || !Number.isSafeInteger(entry.bytes)) {
      return { ok: false, status: 400, error: 'missing-manifest-artifact' };
    }
    const supplied = suppliedByRef.get(refId);
    if (!supplied || supplied.name !== entry.name) {
      return { ok: false, status: 400, error: 'missing-imported-artifact' };
    }
    const actualBytes = Buffer.byteLength(supplied.rawJson, 'utf8');
    const actualSha = sha256Hex(supplied.rawJson);
    if (actualBytes !== entry.bytes || actualSha !== entry.sha256) {
      return { ok: false, status: 400, error: 'artifact-digest-mismatch' };
    }
    try {
      JSON.parse(supplied.rawJson);
    } catch {
      return { ok: false, status: 400, error: 'invalid-imported-artifact' };
    }
    verifiedArtifacts.push({ refId, name: entry.name, sha256: actualSha, bytes: actualBytes });
    importedEvidenceBlobs[refId] = { refId, name: entry.name, sha256: actualSha, bytes: actualBytes, rawJson: supplied.rawJson };
  }
  return {
    ok: true,
    importMetadata: {
      runId: manifest.runId,
      manifestSha256,
      verifiedArtifacts,
    },
    importedEvidenceBlobs,
  };
}

function parseSinceSeq(raw, fallback = 0) {
  if (raw === null || raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 0 ? value : null;
}

function makeToken() {
  return randomBytes(24).toString('base64url');
}

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

function safeHexEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function resolveTimestampWithUncertainty(rawSourceTs, nowUtcMs, explicitUncertainty) {
  const notes = [];
  if (typeof explicitUncertainty === 'string' && explicitUncertainty.trim()) {
    notes.push(explicitUncertainty.trim());
  }
  if (rawSourceTs === undefined || rawSourceTs === null) {
    notes.push('source-timestamp-missing');
    return { sourceTimestampUtcMs: nowUtcMs, uncertainty: notes.join('; ') };
  }
  if (!Number.isSafeInteger(rawSourceTs) || rawSourceTs < 0) {
    return { error: 'invalid-source-timestamp' };
  }
  if (rawSourceTs > nowUtcMs + 1000) {
    notes.push(`source-clock-ahead-by-${rawSourceTs - nowUtcMs}ms`);
  }
  return { sourceTimestampUtcMs: rawSourceTs, uncertainty: notes.length ? notes.join('; ') : null };
}

function computeParticipantFreshness(participant, nowUtcMs) {
  const f = computeSourceFreshness({
    sourceTimestampUtcMs: participant.lastPosition?.sourceTimestampUtcMs ?? null,
    receivedAtUtcMs: participant.lastPosition?.receivedAtUtcMs ?? null,
    connectionStatus: 'connected',
    nowUtcMs,
    uncertainty: participant.lastPosition?.uncertainty ?? null,
  });
  const view = {
    schemaVersion: CONTRACT_VERSION,
    deviceId: participant.participantId,
    state: f.state === 'unknown' ? 'unavailable' : f.state,
    policyVersion: PROVISIONAL_THRESHOLDS_MS.policyVersion,
    observedAtUtcMs: nowUtcMs,
    lastUpdateUtcMs: participant.lastPosition?.receivedAtUtcMs ?? null,
    uncertainty: f.reason ?? null,
  };
  validateFreshnessView(view);
  return view;
}

/**
 * Manages isolated incident lifecycle, durable ordered events, deduplication, and reconnect reconciliation.
 */
export function createIncidentManager(store, { defectMode = null, nowMs = () => Date.now(), getDroneTelemetry = () => null, observePosition = () => {} } = {}) {
  const subscribers = new Map(); // incidentId -> Set<{ res, role, participantId }>
  let cachedState = null;
  const dedupIndex = new Map(); // incidentId -> Map<dedupKey, event>
  const joinRetryTokens = new Map(); // `${incidentId}:join:${clientEventId}` -> participantToken
  let pendingEffects = null;
  let persistedDraft = false;
  let mutationQueue = Promise.resolve();

  class PersistenceFailure extends Error {}
  function persist(state) {
    if (store.asyncTransactions) { persistedDraft = true; return; }
    try { store.saveAll(state); } catch { throw new PersistenceFailure('incident-persistence-failed'); }
  }
  function rebuildIndex(state) {
    dedupIndex.clear();
    for (const inc of Object.values(state.incidents ?? {})) {
      dedupIndex.set(inc.incidentId, new Map((inc.events ?? []).filter((event) => event.dedupKey).map((event) => [event.dedupKey, event])));
    }
  }
  function restoreTokens(tokens) {
    joinRetryTokens.clear();
    for (const [key, value] of tokens) joinRetryTokens.set(key, value);
  }
  function transactional(operation) {
    if (store.asyncTransactions) return (...args) => {
      const run = async () => {
        const before = getState();
        const beforeTokens = new Map(joinRetryTokens);
        const draft = structuredClone(before);
        const effects = [];
        let result, nextTokens, mustPersist;
        cachedState = draft;
        rebuildIndex(draft);
        pendingEffects = effects;
        persistedDraft = false;
        try {
          result = operation(...args);
          mustPersist = persistedDraft;
          nextTokens = new Map(joinRetryTokens);
        } finally {
          pendingEffects = null;
          cachedState = before;
          rebuildIndex(before);
          restoreTokens(beforeTokens);
        }
        if (!mustPersist) return result;
        try { await store.saveTransition(before, draft); }
        catch { return { status: 503, body: { error: 'incident-persistence-failed' } }; }
        cachedState = draft;
        rebuildIndex(draft);
        restoreTokens(nextTokens);
        for (const effect of effects) { try { effect(); } catch { /* committed writes cannot be rolled back for a disconnected subscriber */ } }
        return result;
      };
      const result = mutationQueue.then(run);
      mutationQueue = result.catch(() => {});
      return result;
    };
    return (...args) => {
      const before = structuredClone(getState());
      const retryTokensBefore = new Map(joinRetryTokens);
      try { return operation(...args); }
      catch (error) {
        if (!(error instanceof PersistenceFailure)) throw error;
        cachedState = before;
        dedupIndex.clear();
        for (const inc of Object.values(before.incidents ?? {})) {
          dedupIndex.set(inc.incidentId, new Map((inc.events ?? []).filter((event) => event.dedupKey).map((event) => [event.dedupKey, event])));
        }
        joinRetryTokens.clear();
        for (const [key, value] of retryTokensBefore) joinRetryTokens.set(key, value);
        return { status: 503, body: { error: 'incident-persistence-failed' } };
      }
    };
  }

  function getState() {
    if (!cachedState) {
      cachedState = store.loadAll();
      for (const inc of Object.values(cachedState.incidents ?? {})) {
        const idx = new Map();
        for (const ev of inc.events ?? []) {
          if (ev.dedupKey) idx.set(ev.dedupKey, ev);
        }
        dedupIndex.set(inc.incidentId, idx);
      }
    }
    return cachedState;
  }

  function getSubscribers(incidentId) {
    let set = subscribers.get(incidentId);
    if (!set) {
      set = new Set();
      subscribers.set(incidentId, set);
    }
    return set;
  }

  function isMarkerSuppressedFor(incident, participantId, eventId) {
    if (defectMode !== 'suppress-marker-for-part-3' || participantId !== 'part-3') return false;
    return (incident?.markers?.length ?? 0) > 1 && eventId !== incident.markers[0]?.eventId;
  }

  function visibleMarkersFor(incident, participantId, sinceSeq = null) {
    if (defectMode === 'stale-as-live-after-reconnect' && sinceSeq !== null && sinceSeq > 0) {
      const rewrittenAt = nowMs();
      return incident.markers.map((m) => ({ ...m, createdAtUtcMs: rewrittenAt, receivedAtUtcMs: rewrittenAt }));
    }
    if (defectMode !== 'suppress-marker-for-part-3' || participantId !== 'part-3') return incident.markers;
    return incident.markers.slice(0, 1);
  }

  function filterVisibleEvent(ev, participantId) {
    if (ev?.kind === 'message_receipt' || ev?.kind === 'message_acknowledgement') return ev.payload?.senderId === participantId || ev.payload?.recipientId === participantId;
    if (ev?.kind === 'message_added') return isMessageVisibleTo(ev.payload, participantId);
    return true;
  }

  function broadcast(incidentId, eventName, data, seq) {
    if (pendingEffects) { pendingEffects.push(() => broadcast(incidentId, eventName, data, seq)); return; }
    const idLine = Number.isInteger(seq) ? `id: ${seq}\n` : '';
    const inc = getState().incidents[incidentId];
    for (const sub of getSubscribers(incidentId)) {
      if (eventName === 'marker_added' && isMarkerSuppressedFor(inc, sub.participantId, data?.eventId)) continue;
      if (eventName === 'message_added' && !isMessageVisibleTo(data, sub.participantId)) continue;
      if (['message_receipt', 'message_acknowledgement'].includes(eventName) && data.senderId !== sub.participantId && data.recipientId !== sub.participantId) continue;
      const visible = eventName === 'message_added' ? messageForViewer(data, sub.participantId) : data;
      if (!sub.res.writableEnded) sub.res.write(`${idLine}event: ${eventName}\ndata: ${JSON.stringify(visible)}\n\n`);
    }
  }

  // Receipt details are visible only to the original sender, never to unrelated recipients.
  function messageForViewer(message, participantId) {
    const { delivery, ...publicMessage } = message;
    if (!delivery) return publicMessage;
    if (message.actorId === participantId) return { ...publicMessage, delivery };
    if (!delivery.recipientIds.includes(participantId)) return publicMessage;
    return { ...publicMessage, acknowledgementEligible: true, receivedByYou: Object.hasOwn(delivery.received ?? {}, participantId), acknowledgedByYou: Object.hasOwn(delivery.acknowledged ?? {}, participantId) };
  }

  function closeAllSubscribers(incidentId, reason) {
    if (pendingEffects) { pendingEffects.push(() => closeAllSubscribers(incidentId, reason)); return; }
    const set = subscribers.get(incidentId);
    if (!set) return;
    const payload = `event: closed\ndata: ${JSON.stringify({ incidentId, reason })}\n\n`;
    for (const sub of set) {
      if (!sub.res.writableEnded) {
        sub.res.write(payload);
        sub.res.end();
      }
    }
    set.clear();
  }

  function appendEvent(inc, { kind, actorId, clientEventId, sourceTimestampUtcMs, receivedAtUtcMs, uncertainty, payload }) {
    inc.nextSeq = (inc.nextSeq ?? 0) + 1;
    const entry = {
      seq: inc.nextSeq,
      eventId: clientEventId ?? `evt-${randomBytes(6).toString('hex')}`,
      dedupKey: clientEventId ? `${actorId}:${kind}:${clientEventId}` : null,
      incidentId: inc.incidentId,
      kind,
      actorId,
      sourceTimestampUtcMs,
      receivedAtUtcMs,
      uncertainty: uncertainty ?? null,
      payload: structuredClone(payload),
    };
    inc.events = inc.events ?? [];
    inc.events.push(entry);
    if (entry.dedupKey) {
      let idx = dedupIndex.get(inc.incidentId);
      if (!idx) {
        idx = new Map();
        dedupIndex.set(inc.incidentId, idx);
      }
      idx.set(entry.dedupKey, entry);
    }
    return entry;
  }

  function findDuplicate(inc, actorId, kind, clientEventId) {
    if (!clientEventId) return null;
    const key = `${actorId}:${kind}:${clientEventId}`;
    return dedupIndex.get(inc.incidentId)?.get(key) ?? null;
  }

  function createIncident({ title, ownerName }) {
    if (typeof title !== 'string' || title.trim().length < 1 || title.trim().length > 120) {
      return { status: 400, body: { error: 'invalid-title' } };
    }
    if (typeof ownerName !== 'string' || ownerName.trim().length < 1 || ownerName.trim().length > 80) {
      return { status: 400, body: { error: 'invalid-owner-name' } };
    }

    const state = getState();
    const incidentId = `inc-${randomBytes(8).toString('hex')}`;
    const ownerId = 'part-1';
    const ownerToken = makeToken();
    const inviteToken = makeToken();
    const now = nowMs();

    state.incidents[incidentId] = {
      schemaVersion: CONTRACT_VERSION,
      incidentId,
      title: title.trim(),
      status: 'active',
      createdAtUtcMs: now,
      closedAtUtcMs: null,
      nextSeq: 0,
      inviteTokenHash: hashToken(inviteToken),
      participants: [
        { participantId: ownerId, name: ownerName.trim(), role: 'owner', joinedAtUtcMs: now, lastPosition: null },
      ],
      tokens: [
        { tokenHash: hashToken(ownerToken), participantId: ownerId, role: 'owner' },
      ],
      markers: [],
      messages: [],
      events: [],
    };
    persist(state);

    return {
      status: 201,
      body: {
        schemaVersion: CONTRACT_VERSION,
        incidentId,
        status: 'active',
        createdAtUtcMs: now,
        ownerId,
        ownerToken,
        inviteToken,
      },
    };
  }

  function joinIncident(incidentId, { inviteToken, participantName, clientEventId = null }) {
    if (typeof inviteToken !== 'string' || inviteToken.length < 16) {
      return { status: 401, body: { error: 'invalid-invite-token' } };
    }
    if (typeof participantName !== 'string' || participantName.trim().length < 1 || participantName.trim().length > 80) {
      return { status: 400, body: { error: 'invalid-participant-name' } };
    }
    if (clientEventId !== null && (typeof clientEventId !== 'string' || !ID_RE.test(clientEventId))) {
      return { status: 400, body: { error: 'invalid-client-event-id' } };
    }

    const state = getState();
    const inc = state.incidents[incidentId];
    if (!inc) return { status: 403, body: { error: 'invite-scope-denied' } };

    const presentedHash = hashToken(inviteToken);
    if (!safeHexEqual(presentedHash, inc.inviteTokenHash)) {
      return { status: 403, body: { error: 'invite-scope-denied' } };
    }
    if (inc.status !== 'active') {
      return { status: 403, body: { error: 'incident-closed' } };
    }

    const existingJoin = findDuplicate(inc, 'invite', 'participant_joined', clientEventId);
    if (existingJoin) {
      if (existingJoin.payload.name !== participantName.trim()) {
        return { status: 409, body: { error: 'client-event-id-conflict' } };
      }
      const recoveredToken = joinRetryTokens.get(`${incidentId}:join:${clientEventId}`) ?? null;
      if (!recoveredToken) return { status: 409, body: { error: 'join-retry-token-unavailable' } };
      return {
        status: 200,
        body: {
          schemaVersion: CONTRACT_VERSION,
          incidentId,
          participantId: existingJoin.payload.participantId,
          participantToken: recoveredToken,
          role: 'participant',
          status: inc.status,
          deduplicated: true,
        },
      };
    }

    const participantId = `part-${inc.participants.length + 1}`;
    const participantToken = makeToken();
    const now = nowMs();
    const participant = {
      participantId,
      name: participantName.trim(),
      role: 'participant',
      joinedAtUtcMs: now,
      lastPosition: null,
    };

    inc.participants.push(participant);
    inc.tokens.push({ tokenHash: hashToken(participantToken), participantId, role: 'participant' });
    if (clientEventId) {
      joinRetryTokens.set(`${incidentId}:join:${clientEventId}`, participantToken);
    }
    const ev = appendEvent(inc, {
      kind: 'participant_joined',
      actorId: 'invite',
      clientEventId,
      sourceTimestampUtcMs: now,
      receivedAtUtcMs: now,
      uncertainty: null,
      payload: participant,
    });
    persist(state);
    broadcast(incidentId, 'participant_joined', { ...participant, seq: ev.seq }, ev.seq);

    return {
      status: 201,
      body: {
        schemaVersion: CONTRACT_VERSION,
        incidentId,
        participantId,
        participantToken,
        role: 'participant',
        status: inc.status,
        deduplicated: false,
      },
    };
  }

  function authenticate(incidentId, bearerToken) {
    if (!bearerToken) return { ok: false, status: 401, error: 'missing-token' };
    const state = getState();
    const presentedHash = hashToken(bearerToken);

    const target = state.incidents[incidentId];
    const match = target?.tokens.find((t) => safeHexEqual(presentedHash, t.tokenHash));
    if (match) return { ok: true, state, incident: target, session: match };

    const belongsElsewhere = Object.values(state.incidents).some(
      (other) => other.incidentId !== incidentId && other.tokens.some((t) => safeHexEqual(presentedHash, t.tokenHash)),
    );
    return belongsElsewhere
      ? { ok: false, status: 403, error: 'cross-incident-access-denied' }
      : { ok: false, status: 401, error: 'invalid-token' };
  }

  function getIncident(incidentId, bearerToken, sinceSeqRaw = null) {
    const auth = authenticate(incidentId, bearerToken);
    if (!auth.ok) return { status: auth.status, body: { error: auth.error } };
    if (auth.incident.status !== 'active') return { status: 403, body: { error: 'incident-closed' } };

    const sinceSeq = parseSinceSeq(sinceSeqRaw);
    if (sinceSeq === null) return { status: 400, body: { error: 'invalid-since-seq' } };

    const now = nowMs();
    const participants = auth.incident.participants.map((p) => ({
      ...p,
      freshness: computeParticipantFreshness(p, now),
    }));
    const missedEvents = (auth.incident.events ?? []).filter((e) => e.seq > sinceSeq && filterVisibleEvent(e, auth.session.participantId));
    const messages = (auth.incident.messages ?? []).filter((m) => isMessageVisibleTo(m, auth.session.participantId)).map((m) => messageForViewer(m, auth.session.participantId));

    return {
      status: 200,
      body: {
        schemaVersion: CONTRACT_VERSION,
        incidentId: auth.incident.incidentId,
        title: auth.incident.title,
        status: auth.incident.status,
        createdAtUtcMs: auth.incident.createdAtUtcMs,
        elapsedMsAtSnapshot: Number.isSafeInteger(now) && Number.isSafeInteger(auth.incident.createdAtUtcMs) && now >= auth.incident.createdAtUtcMs ? now - auth.incident.createdAtUtcMs : null,
        latestSeq: auth.incident.nextSeq ?? 0,
        participants,
        markers: auth.incident.markers,
        messages,
        droneTelemetry: getDroneTelemetry(),
        missedEvents,
      },
    };
  }

  function getHistory(incidentId, bearerToken, sinceSeqRaw = null, limitRaw = null) {
    const auth = authenticate(incidentId, bearerToken);
    if (!auth.ok) return { status: auth.status, body: { error: auth.error } };
    if (auth.incident.status !== 'active') return { status: 403, body: { error: 'incident-closed' } };

    const sinceSeq = parseSinceSeq(sinceSeqRaw);
    if (sinceSeq === null) return { status: 400, body: { error: 'invalid-since-seq' } };

    let limit = 100;
    if (limitRaw !== null && limitRaw !== undefined && limitRaw !== '') {
      limit = Number(limitRaw);
      if (!Number.isInteger(limit) || limit < 1 || limit > 500) return { status: 400, body: { error: 'invalid-limit' } };
    }

    const filtered = (auth.incident.events ?? []).filter((e) => e.seq > sinceSeq && filterVisibleEvent(e, auth.session.participantId));
    const events = filtered.slice(0, limit);
    const messages = (auth.incident.messages ?? []).filter((m) => isMessageVisibleTo(m, auth.session.participantId)).map((m) => messageForViewer(m, auth.session.participantId));
    const now = nowMs();
    return {
      status: 200,
      body: {
        schemaVersion: CONTRACT_VERSION,
        incidentId: auth.incident.incidentId,
        title: auth.incident.title,
        status: auth.incident.status,
        readOnly: true,
        latestSeq: auth.incident.nextSeq ?? 0,
        totalMatchingEvents: filtered.length,
        hasMore: filtered.length > limit,
        events,
        messages,
        participants: auth.incident.participants.map((p) => ({
          ...p,
          freshness: computeParticipantFreshness(p, now),
        })),
        markers: auth.incident.markers,
      },
    };
  }

  function updatePosition(incidentId, bearerToken, rawPos) {
    const auth = authenticate(incidentId, bearerToken);
    if (!auth.ok) return { status: auth.status, body: { error: auth.error } };
    if (auth.incident.status !== 'active') return { status: 403, body: { error: 'incident-closed' } };
    if (rawPos?.incidentId && rawPos.incidentId !== incidentId) {
      return { status: 403, body: { error: 'cross-incident-access-denied' } };
    }

    const clientEventId = rawPos?.clientEventId ?? null;
    if (clientEventId !== null && (typeof clientEventId !== 'string' || !ID_RE.test(clientEventId))) {
      return { status: 400, body: { error: 'invalid-client-event-id' } };
    }
    const existing = findDuplicate(auth.incident, auth.session.participantId, 'participant_position', clientEventId);
    if (existing) {
      return { status: 200, body: { ...existing, deduplicated: true } };
    }

    const { lat, lon } = rawPos ?? {};
    if (typeof lat !== 'number' || !Number.isFinite(lat) || lat < -90 || lat > 90
      || typeof lon !== 'number' || !Number.isFinite(lon) || lon < -180 || lon > 180) {
      return { status: 400, body: { error: 'invalid-position' } };
    }

    const now = nowMs();
    const tsCheck = resolveTimestampWithUncertainty(rawPos?.sourceTimestampUtcMs, now, rawPos?.uncertainty);
    if (tsCheck.error) return { status: 400, body: { error: tsCheck.error } };

    const posRecord = {
      participantId: auth.session.participantId,
      lat,
      lon,
      sourceTimestampUtcMs: tsCheck.sourceTimestampUtcMs,
      receivedAtUtcMs: now,
      uncertainty: tsCheck.uncertainty,
    };

    const participant = auth.incident.participants.find((p) => p.participantId === auth.session.participantId);
    const ev = appendEvent(auth.incident, {
      kind: 'participant_position',
      actorId: auth.session.participantId,
      clientEventId,
      sourceTimestampUtcMs: tsCheck.sourceTimestampUtcMs,
      receivedAtUtcMs: now,
      uncertainty: tsCheck.uncertainty,
      payload: posRecord,
    });
    participant.lastPosition = { ...posRecord, seq: ev.seq };
    persist(auth.state);
    if (pendingEffects) pendingEffects.push(() => observePosition(incidentId, auth.session.participantId));
    else observePosition(incidentId, auth.session.participantId);
    broadcast(incidentId, 'participant_position', ev, ev.seq);

    return { status: 201, body: { ...ev, deduplicated: false } };
  }

  function addMarker(incidentId, bearerToken, rawMarker) {
    const auth = authenticate(incidentId, bearerToken);
    if (!auth.ok) return { status: auth.status, body: { error: auth.error } };
    if (auth.incident.status !== 'active') return { status: 403, body: { error: 'incident-closed' } };

    const clientEventId = rawMarker?.clientEventId ?? null;
    if (clientEventId !== null && (typeof clientEventId !== 'string' || !ID_RE.test(clientEventId))) {
      return { status: 400, body: { error: 'invalid-client-event-id' } };
    }
    const existing = findDuplicate(auth.incident, auth.session.participantId, 'marker_added', clientEventId);
    if (existing) {
      return { status: 200, body: { ...existing.payload, seq: existing.seq, deduplicated: true } };
    }

    const now = nowMs();
    const tsCheck = resolveTimestampWithUncertainty(rawMarker?.sourceTimestampUtcMs, now, rawMarker?.uncertainty);
    if (tsCheck.error) return { status: 400, body: { error: tsCheck.error } };

    const candidate = {
      schemaVersion: CONTRACT_VERSION,
      incidentId: rawMarker?.incidentId ?? incidentId,
      eventId: clientEventId ?? `evt-${randomBytes(6).toString('hex')}`,
      actorId: auth.session.participantId,
      createdAtUtcMs: tsCheck.sourceTimestampUtcMs,
      audience: 'all',
      label: rawMarker?.label,
      geometry: { kind: 'point', lat: rawMarker?.lat, lon: rawMarker?.lon },
      uncertainty: tsCheck.uncertainty,
    };

    const scopeCheck = assertIncidentScope(candidate, incidentId);
    if (!scopeCheck.ok) return { status: 403, body: { error: scopeCheck.error } };

    const valid = validateMarkerEvent(candidate);
    if (!valid.ok) return { status: 400, body: { error: valid.error } };

    const ev = appendEvent(auth.incident, {
      kind: 'marker_added',
      actorId: auth.session.participantId,
      clientEventId,
      sourceTimestampUtcMs: tsCheck.sourceTimestampUtcMs,
      receivedAtUtcMs: now,
      uncertainty: tsCheck.uncertainty,
      payload: { ...valid.value, receivedAtUtcMs: now },
    });
    const storedMarker = { ...valid.value, seq: ev.seq, receivedAtUtcMs: now };
    auth.incident.markers.push(storedMarker);
    persist(auth.state);
    broadcast(incidentId, 'marker_added', storedMarker, ev.seq);

    return { status: 201, body: { ...storedMarker, deduplicated: false } };
  }

  function addMessage(incidentId, bearerToken, rawMsg) {
    const auth = authenticate(incidentId, bearerToken);
    if (!auth.ok) return { status: auth.status, body: { error: auth.error } };
    if (auth.incident.status !== 'active') return { status: 403, body: { error: 'incident-closed' } };
    if (rawMsg?.mediaType !== undefined || rawMsg?.attachments !== undefined) {
      return { status: 400, body: { error: 'unsupported-message-type' } };
    }

    const clientEventId = rawMsg?.clientEventId ?? null;
    if (clientEventId !== null && (typeof clientEventId !== 'string' || !ID_RE.test(clientEventId))) {
      return { status: 400, body: { error: 'invalid-client-event-id' } };
    }
    const existing = findDuplicate(auth.incident, auth.session.participantId, 'message_added', clientEventId);
    if (existing) {
      const stored = (auth.incident.messages ?? []).find((m) => m.seq === existing.seq);
      return { status: 200, body: { ...messageForViewer(stored ?? existing.payload, auth.session.participantId), seq: existing.seq, deduplicated: true } };
    }

    const audience = rawMsg?.audience ?? 'all';
    if (Array.isArray(audience)) {
      const knownIds = new Set((auth.incident.participants ?? []).map((p) => p.participantId));
      if (!audience.every((id) => typeof id === 'string' && knownIds.has(id))) {
        return { status: 400, body: { error: 'unknown-audience-participant' } };
      }
    }

    const now = nowMs();
    const tsCheck = resolveTimestampWithUncertainty(rawMsg?.sourceTimestampUtcMs, now, rawMsg?.uncertainty);
    if (tsCheck.error) return { status: 400, body: { error: tsCheck.error } };

    const candidate = {
      schemaVersion: CONTRACT_VERSION,
      incidentId: rawMsg?.incidentId ?? incidentId,
      eventId: `msg-${randomBytes(12).toString('hex')}`,
      actorId: auth.session.participantId,
      createdAtUtcMs: tsCheck.sourceTimestampUtcMs,
      audience,
      urgency: rawMsg?.urgency ?? 'normal',
      body: rawMsg?.body,
      uncertainty: tsCheck.uncertainty,
    };

    const scopeCheck = assertIncidentScope(candidate, incidentId);
    if (!scopeCheck.ok) return { status: 403, body: { error: scopeCheck.error } };

    const valid = validateMessageEvent(candidate);
    if (!valid.ok) return { status: 400, body: { error: valid.error } };

    const ev = appendEvent(auth.incident, {
      kind: 'message_added',
      actorId: auth.session.participantId,
      clientEventId,
      sourceTimestampUtcMs: tsCheck.sourceTimestampUtcMs,
      receivedAtUtcMs: now,
      uncertainty: tsCheck.uncertainty,
      payload: { ...valid.value, receivedAtUtcMs: now },
    });
    const recipientIds = (audience === 'all' ? auth.incident.participants.map((p) => p.participantId) : [...new Set(audience)]).filter((id) => id !== auth.session.participantId);
    const storedMsg = { ...valid.value, seq: ev.seq, receivedAtUtcMs: now, delivery: { recipientIds, received: {}, acknowledged: {} } };
    if (!Array.isArray(auth.incident.messages)) auth.incident.messages = [];
    auth.incident.messages.push(storedMsg);
    persist(auth.state);
    broadcast(incidentId, 'message_added', storedMsg, ev.seq);

    return { status: 201, body: { ...messageForViewer(storedMsg, auth.session.participantId), deduplicated: false } };
  }

  function acknowledgeMessage(incidentId, bearerToken, messageId, kind = 'receipt') {
    const auth = authenticate(incidentId, bearerToken);
    if (!auth.ok) return { status: auth.status, body: { error: auth.error } };
    if (auth.incident.status !== 'active') return { status: 403, body: { error: 'incident-closed' } };
    const message = (auth.incident.messages ?? []).find((m) => m.eventId === messageId);
    const recipientId = auth.session.participantId;
    if (!message || !message.delivery?.recipientIds?.includes(recipientId)) return { status: 404, body: { error: 'message-not-found' } };
    if (!['receipt', 'acknowledgement'].includes(kind)) return { status: 400, body: { error: 'invalid-acknowledgement-kind' } };
    const isReceipt = kind === 'receipt';
    const field = isReceipt ? 'received' : 'acknowledged';
    const status = isReceipt ? 'client-receipt-recorded' : 'participant-acknowledgement-recorded';
    message.delivery[field] ??= {};
    if (Object.hasOwn(message.delivery[field], recipientId)) return { status: 200, body: { status, deduplicated: true } };
    const now = nowMs();
    message.delivery[field][recipientId] = now;
    const payload = { messageId, senderId: message.actorId, recipientId, receivedAtUtcMs: now };
    const eventKind = isReceipt ? 'message_receipt' : 'message_acknowledgement';
    const event = appendEvent(auth.incident, { kind: eventKind, actorId: recipientId, clientEventId: null, sourceTimestampUtcMs: now, receivedAtUtcMs: now, uncertainty: null, payload });
    persist(auth.state);
    broadcast(incidentId, eventKind, { ...payload, seq: event.seq }, event.seq);
    return { status: 201, body: { status, deduplicated: false } };
  }

  function addFinding(incidentId, bearerToken, body) {
    const auth = authenticate(incidentId, bearerToken);
    if (!auth.ok) return { status: auth.status, body: { error: auth.error } };
    if (auth.session.role !== 'owner') return { status: 403, body: { error: 'owner-role-required' } };
    if (auth.incident.status !== 'active') return { status: 403, body: { error: 'incident-closed' } };
    const validated = validateFinding(body?.finding);
    if (!validated.ok) return { status: 400, body: { error: validated.error } };
    const finding = validated.value;
    const rawItems = body?.evidenceItems === undefined ? [] : body.evidenceItems;
    if (!Array.isArray(rawItems) || rawItems.length > 100) {
      return { status: 400, body: { error: 'invalid-evidence-items' } };
    }
    const allowedRefs = new Set(finding.evidenceRefs);
    const seenRefs = new Set();
    const evidenceItems = [];
    for (const item of rawItems) {
      if (!item || typeof item !== 'object' || Array.isArray(item)
        || typeof item.refId !== 'string' || !allowedRefs.has(item.refId) || seenRefs.has(item.refId)
        || typeof item.summary !== 'string' || !item.summary.trim() || item.summary.length > 500) {
        return { status: 400, body: { error: 'invalid-evidence-item' } };
      }
      seenRefs.add(item.refId);
      evidenceItems.push({ refId: item.refId, summary: item.summary.trim() });
    }
    const rawSourceKind = body?.sourceKind;
    if (rawSourceKind !== undefined && rawSourceKind !== 'manual-summary' && rawSourceKind !== 'imported-test-artifact') {
      return { status: 400, body: { error: 'invalid-source-kind' } };
    }
    const isImported = rawSourceKind === 'imported-test-artifact' || body?.importArtifact !== undefined;
    let importMetadata = null;
    let importedEvidenceBlobs = null;
    if (isImported) {
      const verified = verifyImportedTestArtifact(incidentId, finding, body?.importArtifact);
      if (!verified.ok) return { status: verified.status, body: { error: verified.error } };
      importMetadata = verified.importMetadata;
      importedEvidenceBlobs = verified.importedEvidenceBlobs;
    }
    auth.incident.findings ??= [];
    if (auth.incident.findings.some((entry) => entry.finding.findingId === finding.findingId)) {
      return { status: 409, body: { error: 'duplicate-finding-id' } };
    }
    const record = {
      finding,
      evidenceItems,
      sourceKind: isImported ? 'imported-test-artifact' : 'manual-summary',
      integrityStatus: isImported ? 'local-sha256-verified-bytes-only' : 'unverified-manual-summary',
      provenanceStatus: isImported ? 'unauthenticated-local-integrity-only' : 'unauthenticated-owner-summary',
      ...(importMetadata ? { importMetadata } : {}),
      ...(importedEvidenceBlobs ? { importedEvidenceBlobs } : {}),
      recordedAtUtcMs: nowMs(),
    };
    auth.incident.findings.push(record);
    persist(auth.state);
    const { importedEvidenceBlobs: _omitted, ...publicRecord } = record;
    return { status: 201, body: { incidentId, ...publicRecord } };
  }

  function getFindings(incidentId, bearerToken) {
    const auth = authenticate(incidentId, bearerToken);
    if (!auth.ok) return { status: auth.status, body: { error: auth.error } };
    if (auth.session.role !== 'owner') return { status: 403, body: { error: 'owner-role-required' } };
    if (auth.incident.status !== 'active') return { status: 403, body: { error: 'incident-closed' } };
    const findings = (auth.incident.findings ?? []).map(({ importedEvidenceBlobs: _omitted, ...rest }) => rest);
    return {
      status: 200,
      body: {
        incidentId,
        readOnly: true,
        syntheticOnly: true,
        findings,
      },
    };
  }

  function getFindingEvidence(incidentId, bearerToken, findingId, refId) {
    const auth = authenticate(incidentId, bearerToken);
    if (!auth.ok) return { status: auth.status, body: { error: auth.error } };
    if (auth.session.role !== 'owner') return { status: 403, body: { error: 'owner-role-required' } };
    if (auth.incident.status !== 'active') return { status: 403, body: { error: 'incident-closed' } };
    if (typeof findingId !== 'string' || !ID_RE.test(findingId) || typeof refId !== 'string' || !ID_RE.test(refId)) {
      return { status: 400, body: { error: 'invalid-evidence-ref' } };
    }
    const record = (auth.incident.findings ?? []).find((entry) => entry?.finding?.findingId === findingId);
    if (!record) return { status: 404, body: { error: 'finding-not-found' } };
    const refs = Array.isArray(record.finding?.evidenceRefs) ? record.finding.evidenceRefs : [];
    const blob = record.importedEvidenceBlobs && Object.hasOwn(record.importedEvidenceBlobs, refId)
      ? record.importedEvidenceBlobs[refId] : null;
    const meta = record.importMetadata?.verifiedArtifacts?.find((a) => a.refId === refId);
    if (!refs.includes(refId) || !blob || !meta) {
      return { status: 404, body: { error: 'evidence-artifact-not-found' } };
    }
    if (typeof blob.rawJson !== 'string') {
      return { status: 409, body: { error: 'evidence-digest-mismatch' } };
    }
    const actualBytes = Buffer.byteLength(blob.rawJson, 'utf8');
    if (actualBytes > MAX_IMPORT_ARTIFACT_BYTES || actualBytes !== meta.bytes || sha256Hex(blob.rawJson) !== meta.sha256) {
      return { status: 409, body: { error: 'evidence-digest-mismatch' } };
    }
    let parsed;
    try {
      parsed = JSON.parse(blob.rawJson);
    } catch {
      return { status: 409, body: { error: 'evidence-digest-mismatch' } };
    }
    return {
      status: 200,
      body: {
        incidentId,
        findingId,
        runId: record.finding.runId,
        refId,
        name: meta.name,
        sha256: meta.sha256,
        bytes: meta.bytes,
        integrityStatus: 'local-sha256-verified-bytes-only',
        provenanceStatus: 'unauthenticated-local-integrity-only',
        rawJson: blob.rawJson,
        parsed,
      },
    };
  }

  function reviewFinding(incidentId, bearerToken, findingId, body) {
    const auth = authenticate(incidentId, bearerToken);
    if (!auth.ok) return { status: auth.status, body: { error: auth.error } };
    if (auth.session.role !== 'owner') return { status: 403, body: { error: 'owner-role-required' } };
    if (auth.incident.status !== 'active') return { status: 403, body: { error: 'incident-closed' } };
    if (typeof findingId !== 'string' || !ID_RE.test(findingId)) {
      return { status: 400, body: { error: 'invalid-finding-id' } };
    }
    const record = (auth.incident.findings ?? []).find((entry) => entry?.finding?.findingId === findingId);
    if (!record) return { status: 404, body: { error: 'finding-not-found' } };

    const disposition = body?.disposition;
    if (disposition !== 'confirmed' && disposition !== 'disputed' && disposition !== 'needs-follow-up') {
      return { status: 400, body: { error: 'invalid-review-disposition' } };
    }
    const note = typeof body?.note === 'string' ? body.note.trim() : '';
    if (!note || note.length > 500) {
      return { status: 400, body: { error: 'invalid-review-note' } };
    }
    const reviewerLabel = typeof body?.reviewerLabel === 'string' && body.reviewerLabel.trim()
      ? body.reviewerLabel.trim().slice(0, 80)
      : 'Owner';
    const clientReviewId = body?.clientReviewId ?? null;
    if (clientReviewId !== null && (typeof clientReviewId !== 'string' || !ID_RE.test(clientReviewId))) {
      return { status: 400, body: { error: 'invalid-client-review-id' } };
    }

    record.humanReviews ??= [];
    const previous = clientReviewId && record.humanReviews.find((item) => item.clientReviewId === clientReviewId);
    if (previous) {
      if (previous.disposition !== disposition || previous.note !== note || previous.reviewerLabel !== reviewerLabel) {
        return { status: 409, body: { error: 'review-id-conflict' } };
      }
      const { importedEvidenceBlobs: _omitted, ...publicRecord } = record;
      return { status: 200, body: { incidentId, review: previous, ...publicRecord, duplicate: true } };
    }
    const review = {
      reviewId: `rev-${randomBytes(6).toString('hex')}`,
      ...(clientReviewId ? { clientReviewId } : {}),
      disposition,
      note,
      reviewerLabel,
      reviewedAtUtcMs: nowMs(),
    };
    record.humanReviews.push(review);
    persist(auth.state);
    const { importedEvidenceBlobs: _omitted, ...publicRecord } = record;
    return { status: 201, body: { incidentId, review, ...publicRecord } };
  }

  function closeIncident(incidentId, bearerToken) {
    const auth = authenticate(incidentId, bearerToken);
    if (!auth.ok) return { status: auth.status, body: { error: auth.error } };
    if (auth.session.role !== 'owner') return { status: 403, body: { error: 'owner-role-required' } };
    if (auth.incident.status === 'closed') {
      return { status: 200, body: { incidentId, status: 'closed', closedAtUtcMs: auth.incident.closedAtUtcMs } };
    }

    const now = nowMs();
    auth.incident.status = 'closed';
    auth.incident.closedAtUtcMs = now;
    appendEvent(auth.incident, {
      kind: 'incident_closed',
      actorId: auth.session.participantId,
      clientEventId: null,
      sourceTimestampUtcMs: now,
      receivedAtUtcMs: now,
      uncertainty: null,
      payload: { closedAtUtcMs: now },
    });
    persist(auth.state);
    closeAllSubscribers(incidentId, 'incident-closed');

    return { status: 200, body: { incidentId, status: 'closed', closedAtUtcMs: now } };
  }

  function openStream(incidentId, bearerToken, sinceSeqRaw, req, res) {
    const auth = authenticate(incidentId, bearerToken);
    if (!auth.ok) return { status: auth.status, body: { error: auth.error } };
    if (auth.incident.status !== 'active') return { status: 403, body: { error: 'incident-closed' } };

    let sinceSeq = null;
    if (sinceSeqRaw !== null && sinceSeqRaw !== undefined && sinceSeqRaw !== '') {
      const parsed = Number(sinceSeqRaw);
      if (!Number.isInteger(parsed) || parsed < 0) return { status: 400, body: { error: 'invalid-since-seq' } };
      sinceSeq = parsed;
    }

    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
    });
    const sub = { res, role: auth.session.role, participantId: auth.session.participantId };
    const set = getSubscribers(incidentId);
    set.add(sub);

    if (sinceSeq !== null) {
      for (const ev of (auth.incident.events ?? []).filter((e) => e.seq > sinceSeq && filterVisibleEvent(e, auth.session.participantId))) {
        if (ev.kind === 'marker_added' && isMarkerSuppressedFor(auth.incident, auth.session.participantId, ev.payload?.eventId)) continue;
        const payload = ['marker_added', 'message_added', 'message_receipt', 'message_acknowledgement'].includes(ev.kind) ? { ...ev.payload, seq: ev.seq } : ev;
        res.write(`id: ${ev.seq}\nevent: ${ev.kind}\ndata: ${JSON.stringify(payload)}\n\n`);
      }
    }

    const now = nowMs();
    const participants = auth.incident.participants.map((p) => {
      let participantView = p;
      // Intentional switchable T6.1 test defect: overwrite newer position with an older one on reconnect.
      if (defectMode === 'older-position-overwrites-newer' && sinceSeq !== null && sinceSeq > 0 && p.lastPosition) {
        const olderPos = (auth.incident.events ?? []).find(
          (e) => e.kind === 'participant_position' && e.actorId === p.participantId && e.seq < p.lastPosition.seq,
        );
        if (olderPos?.payload) {
          participantView = { ...p, lastPosition: { ...olderPos.payload, seq: olderPos.seq } };
        }
      }
      return { ...participantView, freshness: computeParticipantFreshness(participantView, now) };
    });
    res.write(`id: ${auth.incident.nextSeq ?? 0}\nevent: snapshot\ndata: ${JSON.stringify({
      incidentId: auth.incident.incidentId,
      status: auth.incident.status,
      elapsedMsAtSnapshot: Number.isSafeInteger(now) && Number.isSafeInteger(auth.incident.createdAtUtcMs) && now >= auth.incident.createdAtUtcMs ? now - auth.incident.createdAtUtcMs : null,
      latestSeq: auth.incident.nextSeq ?? 0,
      droneTelemetry: getDroneTelemetry(),
      participants,
      markers: visibleMarkersFor(auth.incident, auth.session.participantId, sinceSeq),
      messages: (auth.incident.messages ?? []).filter((m) => isMessageVisibleTo(m, auth.session.participantId)).map((m) => messageForViewer(m, auth.session.participantId)),
    })}\n\n`);

    req.on('close', () => set.delete(sub));
    return null;
  }

  // Ephemeral shared synthetic fleet updates are sent only to active incident subscribers.
  function publishDroneTelemetry(snapshot) {
    for (const incident of Object.values(getState().incidents ?? {})) {
      if (incident.status === 'active') broadcast(incident.incidentId, 'drone_telemetry', snapshot);
    }
  }

  function closeAllStreams() {
    for (const incidentId of subscribers.keys()) {
      closeAllSubscribers(incidentId, 'server-shutdown');
    }
  }

  return {
    initialize(state) { if (cachedState) throw new Error('incident-manager-already-initialized'); cachedState = state; rebuildIndex(state); },
    async drain() { await mutationQueue; },
    createIncident: transactional(createIncident),
    joinIncident: transactional(joinIncident),
    getIncident,
    getHistory,
    updatePosition: transactional(updatePosition),
    addMarker: transactional(addMarker),
    addMessage: transactional(addMessage),
    acknowledgeMessage: transactional(acknowledgeMessage),
    addFinding: transactional(addFinding),
    getFindings,
    getFindingEvidence,
    reviewFinding: transactional(reviewFinding),
    publishDroneTelemetry,
    closeIncident: transactional(closeIncident),
    openStream,
    closeAllStreams,
  };
}
