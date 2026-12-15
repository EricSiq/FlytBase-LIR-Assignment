import { readFileSync } from 'node:fs';
import {
  DRAIN_GRACE_MS,
  EVENT_DRIVEN_TOPICS,
  LABEL_POLICY_VERSION,
  LIVE_THRESHOLD_MS,
  MAX_DELAY_MS,
  STALE_MULTIPLIER,
  TOPIC_INTERVAL_MS,
  eventIdentityKey,
} from './contracts.mjs';
import { freshness } from './freshness.mjs';

export function readNdjson(filePath) {
  const raw = readFileSync(filePath, 'utf8').trim();
  if (!raw) return [];
  return raw.split('\n').map((line) => JSON.parse(line));
}

function topicAttr(topic) {
  if (topic === 'devices') return 'devices';
  const parts = topic.split('/');
  return parts.length === 4 ? parts[3] : topic;
}

/**
 * Reconciles source, backend, and client observation streams into:
 * 1) Per-event, per-client delivery labels (`delivered` | `confirmed_dropped` | `unknown`)
 * 2) Per-(client, topic) stateful freshness timeline transitions
 */
export function reconcileStreams({
  sourceEvents,
  backendEvents,
  clientEvents,
  recordingEndUtcMs,
  drainEndUtcMs,
  maxDelayMs = MAX_DELAY_MS,
  drainGraceMs = DRAIN_GRACE_MS,
  clockUncertaintyMs = 0,
  liveThresholdMs = LIVE_THRESHOLD_MS,
}) {
  const backendDrops = new Map();
  const backendReplays = new Set(); // key: `${clientId}|${identityKey}`

  for (const ev of backendEvents) {
    if (!ev.identity) continue;
    const key = eventIdentityKey(ev.identity);
    if (ev.kind === 'backend_decision' && ev.action === 'drop') backendDrops.set(key, ev.tsUtcMs);
    if (ev.kind === 'backend_emit' && ev.retainedReplay && ev.clientId) {
      backendReplays.add(`${ev.clientId}|${key}`);
    }
  }

  // Group client events by clientId
  const clients = new Set();
  const clientReceives = new Map(); // `${clientId}|${identityKey}` -> array of client_receive
  const clientTimelineEvents = new Map(); // clientId -> sorted events

  for (const ev of clientEvents) {
    if (!ev.clientId) continue;
    clients.add(ev.clientId);
    if (!clientTimelineEvents.has(ev.clientId)) clientTimelineEvents.set(ev.clientId, []);
    clientTimelineEvents.get(ev.clientId).push(ev);
    if (ev.kind === 'client_receive' && ev.identity) {
      const k = `${ev.clientId}|${eventIdentityKey(ev.identity)}`;
      if (!clientReceives.has(k)) clientReceives.set(k, []);
      clientReceives.get(k).push(ev);
    }
  }
  for (const list of clientTimelineEvents.values()) list.sort((a, b) => a.tsUtcMs - b.tsUtcMs);

  // Determine ordering in receive order, not source-log order.
  const outOfOrderKeys = new Set();
  for (const [clientId, events] of clientTimelineEvents) {
    const maxByScope = new Map();
    for (const ev of events) {
      if (ev.kind !== 'client_receive' || !ev.identity) continue;
      const id = ev.identity;
      const scope = `${id.runId}|${id.sourceEpoch}|${id.sourceId}|${id.deviceId}|${id.topic}`;
      const prior = maxByScope.get(scope) ?? -1;
      if (id.sequence < prior) outOfOrderKeys.add(`${clientId}|${eventIdentityKey(id)}`);
      maxByScope.set(scope, Math.max(prior, id.sequence));
    }
  }

  const clientIds = [...clients].sort();
  const deliveryLabels = [];

  for (const src of sourceEvents) {
    if (src.kind !== 'source_emit' || !src.identity) continue;
    const id = src.identity;
    const key = eventIdentityKey(id);
    const attr = topicAttr(id.topic);
    const isEventDriven = EVENT_DRIVEN_TOPICS.has(attr);

    for (const clientId of clientIds) {
      const ck = `${clientId}|${key}`;
      const recvs = (clientReceives.get(ck) ?? []).slice().sort((a, b) => a.tsUtcMs - b.tsUtcMs);
      const retainedReplay = backendReplays.has(ck);

      if (recvs.length > 0) {
        const duplicate = recvs.length > 1;
        const outOfOrder = outOfOrderKeys.has(ck);
        const measuredLatency = recvs[0].tsUtcMs - id.sourceTsUtcMs;

        deliveryLabels.push({
          labelPolicyVersion: LABEL_POLICY_VERSION,
          kind: 'delivery_label',
          clientId,
          identity: id,
          outcome: 'delivered',
          duplicate,
          outOfOrder,
          retainedReplay,
          receiveCount: recvs.length,
          firstReceiveTsUtcMs: recvs[0].tsUtcMs,
          latencyMs: measuredLatency >= 0 ? measuredLatency : null,
          rawLatencyMs: measuredLatency,
          latencyUncertaintyMs: clockUncertaintyMs,
          latencyStatus: measuredLatency < 0 ? 'clock-order-uncertain' : 'observed-with-uncertainty',
        });
        continue;
      }

      if (src.published === false && src.dropReason === 'sim_disconnected') {
        deliveryLabels.push({
          labelPolicyVersion: LABEL_POLICY_VERSION,
          kind: 'delivery_label',
          clientId,
          identity: id,
          outcome: 'unknown',
          reason: 'sim_disconnected',
          duplicate: false,
          outOfOrder: false,
          retainedReplay: false,
        });
        continue;
      }

      if (backendDrops.has(key)) {
        const dropAt = backendDrops.get(key);
        let connected = false, subscribed = false;
        for (const e of clientTimelineEvents.get(clientId) ?? []) {
          if (e.tsUtcMs > dropAt) break;
          if (e.kind === 'client_connect') connected = true;
          if (e.kind === 'client_disconnect') { connected = false; subscribed = false; }
          if (e.kind === 'client_subscribe' && e.topic === id.topic) subscribed = true;
          if (e.kind === 'client_unsubscribe' && e.topic === id.topic) subscribed = false;
        }
        deliveryLabels.push({
          labelPolicyVersion: LABEL_POLICY_VERSION,
          kind: 'delivery_label',
          clientId,
          identity: id,
          outcome: connected && subscribed ? 'confirmed_dropped' : 'unknown',
          reason: connected && subscribed ? 'backend_drop' : 'backend_drop_client_not_observed',
          duplicate: false,
          outOfOrder: false,
          retainedReplay: false,
        });
        continue;
      }

      const sufficientDrain =
        Number.isFinite(drainEndUtcMs) &&
        Number.isFinite(recordingEndUtcMs) &&
        drainEndUtcMs >= id.sourceTsUtcMs + maxDelayMs + drainGraceMs;

      const emitted = backendEvents.find(ev => ev.kind === 'backend_emit' && !ev.retainedReplay && ev.identity && eventIdentityKey(ev.identity) === key);
      const history = clientTimelineEvents.get(clientId) ?? [];
      let connected = null;
      let subscribed = false;
      let lastChangeAt = null;
      if (emitted) for (const ev of history) {
        if (ev.tsUtcMs > emitted.tsUtcMs) break;
        if (ev.kind === 'client_connect') { connected = true; lastChangeAt = ev.tsUtcMs; }
        if (ev.kind === 'client_disconnect') { connected = false; subscribed = false; lastChangeAt = ev.tsUtcMs; }
        if (ev.topic === id.topic && ev.kind === 'client_subscribe') { subscribed = true; lastChangeAt = ev.tsUtcMs; }
        if (ev.topic === id.topic && ev.kind === 'client_unsubscribe') { subscribed = false; lastChangeAt = ev.tsUtcMs; }
      }
      const certainAtEmit = lastChangeAt === null || emitted.tsUtcMs - lastChangeAt > clockUncertaintyMs;
      deliveryLabels.push({
        labelPolicyVersion: LABEL_POLICY_VERSION,
        kind: 'delivery_label',
        clientId,
        identity: id,
        outcome: 'unknown',
        reason: emitted && !certainAtEmit ? 'connection-or-subscription-timing-uncertain' : connected === false ? 'client-disconnected-at-backend-emit' : emitted && connected && !subscribed ? 'client-not-subscribed-at-backend-emit' : isEventDriven
          ? 'event-topic-unobserved'
          : sufficientDrain
            ? 'unobserved-missing'
            : 'insufficient-drain',
        duplicate: false,
        outOfOrder: false,
        retainedReplay: false,
      });
    }
  }

  // Stateful freshness timeline per (clientId, topic)
  const freshnessLabels = [];
  const endTs = Number.isFinite(drainEndUtcMs) ? drainEndUtcMs : recordingEndUtcMs;

  for (const clientId of clientIds) {
    const events = clientTimelineEvents.get(clientId) ?? [];
    const topics = new Set(events.filter((e) => e.topic).map((e) => e.topic));

    for (const topic of [...topics].sort()) {
      const attr = topicAttr(topic);
      const isEventDriven = EVENT_DRIVEN_TOPICS.has(attr);
      const intervalMs = TOPIC_INTERVAL_MS[attr] ?? 1000;
      const staleThresholdMs = intervalMs * STALE_MULTIPLIER;

      let connected = false;
      let lastSourceTs = null;
      const deviceId = topic.split('/').length === 4 ? topic.split('/')[1] : null;
      let unavailable = false;
      let inventoryHighWater = null;
      let prevState = '__init__';
      let prevReason = null;

      const emitTransition = (tsUtcMs, state, reason) => {
        const nextReason = reason ?? null;
        if (state === prevState && nextReason === prevReason) return;
        prevState = state;
        prevReason = nextReason;
        freshnessLabels.push({
          labelPolicyVersion: LABEL_POLICY_VERSION,
          kind: 'freshness_label',
          clientId,
          topic,
          tsUtcMs,
          state,
          reason: nextReason,
        });
      };

      const checkSilenceCrossings = (fromTs, toTs) => {
        if (!connected || unavailable || lastSourceTs === null || isEventDriven) return;
        // Emit both ends of each uncertainty interval. Checking only the
        // nominal threshold can leave a topic unknown forever after silence.
        const crossings = [liveThresholdMs, staleThresholdMs]
          .flatMap(threshold => [threshold - clockUncertaintyMs + 1, threshold + clockUncertaintyMs + 1])
          .map(offset => lastSourceTs + Math.max(0, offset))
          .sort((a, b) => a - b);
        for (const t of crossings) {
          if (t > fromTs && t <= toTs) {
            const res = freshness({
              available: true,
              connected: true,
              ageMs: t - lastSourceTs,
              intervalMs,
              liveThresholdMs,
              clockUncertaintyMs,
            });
            emitTransition(t, res.state, res.reason);
          }
        }
      };

      let cursorTs = events[0]?.tsUtcMs ?? 0;
      for (const ev of events) {
        const inventory = deviceId && ev.kind === 'client_receive' && ev.topic === 'devices' && Array.isArray(ev.payload);
        if (ev.kind !== 'client_connect' && ev.kind !== 'client_disconnect' && ev.topic !== topic && !inventory) continue;
        checkSilenceCrossings(cursorTs, ev.tsUtcMs);
        cursorTs = ev.tsUtcMs;

        if (inventory) {
          const identity = ev.identity;
          if (!identity || !Number.isInteger(identity.sequence) || !Number.isInteger(identity.sourceEpoch)) continue;
          if (inventoryHighWater && identity.sourceId === inventoryHighWater.sourceId && (identity.sourceEpoch < inventoryHighWater.sourceEpoch || (identity.sourceEpoch === inventoryHighWater.sourceEpoch && identity.sequence <= inventoryHighWater.sequence))) continue;
          inventoryHighWater = identity;
          const present = ev.payload.some(item => item && item.id === deviceId);
          if (!present) {
            unavailable = true;
            lastSourceTs = null;
            emitTransition(ev.tsUtcMs, 'unavailable', 'device-absent-from-inventory');
          } else if (unavailable) {
            unavailable = false;
            emitTransition(ev.tsUtcMs, connected ? null : 'disconnected', connected ? 'awaiting-first-observation' : 'client-disconnected');
          }
        } else if (ev.kind === 'client_connect') {
          connected = true;
          if (unavailable) {
            emitTransition(ev.tsUtcMs, 'unavailable', 'device-absent-from-inventory');
          } else if (lastSourceTs === null) {
            emitTransition(ev.tsUtcMs, null, 'awaiting-first-observation');
          } else if (isEventDriven) {
            emitTransition(ev.tsUtcMs, 'live', null);
          } else {
            const res = freshness({
              available: true,
              connected: true,
              ageMs: ev.tsUtcMs - lastSourceTs,
              intervalMs,
              liveThresholdMs,
              clockUncertaintyMs,
            });
            emitTransition(ev.tsUtcMs, res.state, res.reason);
          }
        } else if (ev.kind === 'client_disconnect') {
          connected = false;
          emitTransition(ev.tsUtcMs, unavailable ? 'unavailable' : 'disconnected', unavailable ? 'device-absent-from-inventory' : (ev.reason ?? 'client-disconnected'));
        } else if (ev.kind === 'client_receive') {
          if (unavailable) continue;
          const srcTs = ev.identity?.sourceTsUtcMs ?? ev.tsUtcMs;
          if (lastSourceTs === null || srcTs > lastSourceTs) lastSourceTs = srcTs;
          if (isEventDriven) {
            emitTransition(ev.tsUtcMs, connected ? 'live' : 'disconnected', null);
          } else {
            const res = freshness({
              available: true,
              connected,
              ageMs: ev.tsUtcMs - lastSourceTs,
              intervalMs,
              liveThresholdMs,
              clockUncertaintyMs,
            });
            emitTransition(ev.tsUtcMs, res.state, res.reason);
          }
        }
      }
      if (Number.isFinite(endTs) && endTs > cursorTs) {
        checkSilenceCrossings(cursorTs, endTs);
      }
    }
  }

  return { deliveryLabels, freshnessLabels };
}
