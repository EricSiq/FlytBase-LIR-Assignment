import type { TelemetryMeta } from '@cockpit/protocol';

export class RetainedStore {
  private byTopic = new Map<string, unknown>();
  private metaByTopic = new Map<string, TelemetryMeta>();

  set(topic: string, payload: unknown, meta?: TelemetryMeta): void {
    this.byTopic.set(topic, payload);
    if (meta) this.metaByTopic.set(topic, meta);
    else this.metaByTopic.delete(topic);
  }

  get(topic: string): unknown {
    return this.byTopic.get(topic);
  }

  getMeta(topic: string): TelemetryMeta | undefined {
    return this.metaByTopic.get(topic);
  }

  clear(): void {
    this.byTopic.clear();
    this.metaByTopic.clear();
  }
}
