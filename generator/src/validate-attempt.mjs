import { eventIdentityKey, validateEventIdentity, validateRecordBase } from './contracts.mjs';

// Reject incomplete evidence instead of treating the existence of a log as proof.
export function validateAttempt({ run, sourceEvents, backendEvents, clientEvents, recordingStartUtcMs, recordingEndUtcMs, drainEndUtcMs, requiredDrainMs }) {
  const errors = [];
  for (const [name, events] of Object.entries({ source: sourceEvents, backend: backendEvents, client: clientEvents })) {
    if (!events.length) errors.push(`${name}-empty`);
    for (const event of events) {
      const error = validateRecordBase(event);
      if (error) errors.push(`${name}-${error}`);
    }
  }
  const ids = new Set();
  const seqs = new Map();
  for (const event of sourceEvents.filter(e => e.kind === 'source_emit')) {
    const id = event.identity;
    const error = validateEventIdentity(id);
    if (error || id.runId !== run.id) { errors.push(error ?? 'source-run-mismatch'); continue; }
    const key = eventIdentityKey(id);
    if (ids.has(key)) errors.push('duplicate-source-identity');
    ids.add(key);
    const scope = JSON.stringify([id.runId, id.sourceEpoch, id.sourceId, id.deviceId, id.topic]);
    const prior = seqs.get(scope);
    if (prior === undefined && id.sequence !== 0) errors.push('source-sequence-start-nonzero');
    if (prior !== undefined && id.sequence !== prior + 1) errors.push('source-sequence-gap');
    seqs.set(scope, id.sequence);
  }
  if (!ids.size) errors.push('no-source-events');
  if (run.durationSeconds >= 10) {
    for (let i = 1; i <= run.droneCount; i++) {
      const gpCount = sourceEvents.filter(e => e.kind === 'source_emit' && e.identity?.deviceId === `drone-${i}` && e.identity?.topic.endsWith('/global_position')).length;
      if (gpCount < Math.floor(run.durationSeconds * 1.5)) errors.push(`source-cadence-low:drone-${i}`);
    }
  }
  for (const event of clientEvents.filter(e => e.kind === 'client_receive' && e.identity)) {
    if (!ids.has(eventIdentityKey(event.identity))) errors.push('client-identity-not-in-source');
  }
  if (!clientEvents.some(e => e.kind === 'client_receive' && e.identity && ids.has(eventIdentityKey(e.identity)))) errors.push('no-matched-client-receipts');
  for (let i = 1; i <= run.droneCount; i++) {
    const topicNames = ['heartbeat', 'global_position', 'attitude', 'battery', 'flight_status', 'alerts', 'video'].map(a => `flytbase/drone-${i}/telemetry/${a}`).concat(['heartbeat', 'dock'].map(a => `flytbase/dock-${i}/telemetry/${a}`));
    for (const topic of topicNames) {
      if (!clientEvents.some(e => e.kind === 'client_subscribe' && e.topic === topic)) errors.push(`missing-subscription:${topic}`);
    }
    for (const command of run.drones?.[i - 1]?.scheduledCommands ?? []) {
      if (command.atSimTime >= run.durationSeconds) continue;
      const ack = sourceEvents.find(e => e.kind === 'command_ack' && e.deviceId === `drone-${i}` && e.commandType === command.type && e.simTime >= command.atSimTime);
      if (!ack) errors.push(`missing-command-ack:drone-${i}:${command.type}`);
      else if (!ack.ok) {
        const autoLanded =
          command.type === 'land' &&
          ack.error === 'not_in_air' &&
          sourceEvents.some(
            (e) =>
              e.kind === 'source_emit' &&
              e.identity?.deviceId === `drone-${i}` &&
              e.identity?.topic.endsWith('/alerts') &&
              e.payload?.code === 'CRITICAL_BATTERY',
          );
        if (!autoLanded) errors.push(`failed-command:drone-${i}:${command.type}:${ack.error}`);
      }
    }
    const extra = run.drones?.[i - 1]?.extraTelemetryFields;
    if (extra) {
      const matching = sourceEvents.some(e => e.kind === 'source_emit' && e.identity?.deviceId === `drone-${i}` && e.identity?.topic.endsWith('/global_position') && Object.entries(extra).every(([key, value]) => JSON.stringify(e.payload?.[key]) === JSON.stringify(value)));
      if (!matching) errors.push(`extra-telemetry-not-observed:drone-${i}`);
    }
    const cfg = run.drones?.[i - 1];
    if (cfg && run.durationSeconds >= 30) {
      if (!cfg.scheduledCommands?.length) {
        const nonStandby = sourceEvents.some(e => e.kind === 'source_emit' && e.identity?.deviceId === `drone-${i}` && e.identity?.topic.endsWith('/flight_status') && e.payload?.flight_status !== 'standby');
        if (nonStandby) errors.push(`grounded-drone-moved:drone-${i}`);
      } else if (cfg.hoverWindows?.length) {
        const w = cfg.hoverWindows[0];
        if (w.endSimTime <= run.durationSeconds - 2) {
          const hovered = sourceEvents.some(e => e.kind === 'source_emit' && e.identity?.deviceId === `drone-${i}` && e.identity?.topic.endsWith('/global_position') && e.tsUtcMs >= recordingStartUtcMs + (w.startSimTime + 1) * 1000 && e.tsUtcMs <= recordingStartUtcMs + w.endSimTime * 1000 && e.payload?.speed?.horizontal === 0);
          if (!hovered) errors.push(`hover-not-observed:drone-${i}`);
        }
      }
      if (cfg.turnSchedule?.length) {
        const t = cfg.turnSchedule[0];
        if (t.atSimTime + 2 <= run.durationSeconds) {
          const turned = sourceEvents.some(e => e.kind === 'source_emit' && e.identity?.deviceId === `drone-${i}` && e.identity?.topic.endsWith('/attitude') && e.tsUtcMs >= recordingStartUtcMs + (t.atSimTime + 1) * 1000 && Math.round(e.payload?.yaw) === Math.round(t.heading));
          if (!turned) errors.push(`turn-not-observed:drone-${i}`);
        }
      }
      if (cfg.initialBattery <= 20 && cfg.scheduledCommands?.some(c => c.type === 'takeoff')) {
        const warned = sourceEvents.some(e => e.kind === 'source_emit' && e.identity?.deviceId === `drone-${i}` && e.identity?.topic.endsWith('/alerts') && e.payload?.code === 'LOW_BATTERY');
        if (!warned) errors.push(`low-battery-alert-missing:drone-${i}`);
      }
    }
  }
  if (!clientEvents.some(e => e.kind === 'client_subscribe' && e.topic === 'devices')) errors.push('missing-subscription:devices');
  for (const fault of run.faults ?? []) {
    const match = backendEvents.find(e => e.kind === 'fault_event' && e.event === 'applied' && e.faultKind === fault.kind && e.tsUtcMs >= recordingStartUtcMs + fault.startSeconds * 1000 && e.tsUtcMs <= recordingStartUtcMs + fault.startSeconds * 1000 + 3000 && (fault.value === undefined || e.value === fault.value));
    if (!match) errors.push(`fault-not-observed-on-time:${fault.kind}`);
  }
  if (run.durationSeconds >= 20 && (run.faults?.length ?? 0) > 0) {
    const tailStart = recordingEndUtcMs - 5000;
    const lateFault = backendEvents.some(e => e.kind === 'fault_event' && e.event === 'applied' && e.tsUtcMs >= tailStart);
    const tailRecv = clientEvents.some(e => e.kind === 'client_receive' && e.tsUtcMs >= tailStart);
    if (lateFault) errors.push('clean-tail-fault-active');
    if (!tailRecv) errors.push('clean-tail-no-client-recovery');
  }
  if (!(recordingEndUtcMs > recordingStartUtcMs && drainEndUtcMs - recordingEndUtcMs >= requiredDrainMs)) errors.push('incomplete-recording-or-drain');
  return [...new Set(errors)];
}
