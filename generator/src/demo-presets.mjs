// Presets derive their device setup and values from the seeded campaign plan.
export const DEMO_PRESETS = Object.freeze([
  { id: 'delay', title: 'Delayed telemetry', kinds: ['socket-delay'], story: 'Observe whether delayed drone positions are identified as old.' },
  { id: 'drop', title: 'Intermittent telemetry loss', kinds: ['socket-drop'], story: 'Observe freshness when some telemetry messages are dropped.' },
  { id: 'kick', title: 'Viewer disconnected', kinds: ['socket-kick'], story: 'Observe viewer reconnection and retained data.' },
  { id: 'refuse', title: 'Reconnect refused', kinds: ['socket-refuse'], story: 'Observe the viewer while reconnect attempts are refused.' },
  { id: 'offline', title: 'Simulator offline', kinds: ['sim-offline'], story: 'Observe source loss and recovery separately from the viewer connection.' },
  { id: 'combined', title: 'Delay and loss together', kinds: ['socket-delay', 'socket-drop'], story: 'Observe uncertainty under overlapping delay and loss.' },
]);

export function createDemoRun(plan, id) {
  const preset = DEMO_PRESETS.find((item) => item.id === id);
  if (!preset) throw new Error('unknown-demo-preset');
  const matching = plan.runs.find((run) => preset.kinds.every((kind) => run.faults.some((fault) => fault.kind === kind)));
  if (!matching) throw new Error('preset-not-in-plan');
  return { ...matching, id: `demo-${preset.id}`, durationSeconds: 35,
    faults: preset.kinds.map((kind) => {
      const original = matching.faults.find((fault) => fault.kind === kind);
      return { ...original, startSeconds: 5, ...(kind === 'socket-kick' ? {} : { durationSeconds: 10 }) };
    }), tags: [] };
}
