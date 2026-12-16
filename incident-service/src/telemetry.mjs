import * as api from '@opentelemetry/api';
import * as sdk from '@opentelemetry/sdk-trace';

// Bounded in-process exporter: only allowlisted names and IDs, no attributes,
// payloads, paths, credentials, coordinates or exception text are retained.
const spans = [];
const exporter = {
  export(items, done) {
    for (const span of items) {
      spans.push({ name: span.name, traceId: span.spanContext().traceId, spanId: span.spanContext().spanId, parentSpanId: span.parentSpanContext?.spanId ?? null });
      if (spans.length > 512) spans.shift();
    }
    done({ code: 0 });
  },
  async shutdown() {},
};
const provider = new sdk.TracerProvider({ spanProcessors: [new sdk.SimpleSpanProcessor({ exporter })] });
const tracer = provider.getTracer('lir-isolated-demo', '1');
const allowed = new Set(['incident.request', 'incident.persist', 'outbox.relay', 'audit.consume']);

export function startDemoSpan(name, parentTraceparent = null) {
  if (!allowed.has(name)) throw new Error('invalid-span-name');
  let context = api.ROOT_CONTEXT;
  const match = typeof parentTraceparent === 'string' && /^00-([a-f0-9]{32})-([a-f0-9]{16})-01$/.exec(parentTraceparent);
  if (match && !/^0+$/.test(match[1]) && !/^0+$/.test(match[2])) context = api.trace.setSpanContext(context, { traceId: match[1], spanId: match[2], traceFlags: api.TraceFlags.SAMPLED, isRemote: true });
  return tracer.startSpan(name, {}, context);
}

export function spanTraceparent(span) {
  const ctx = span.spanContext();
  return `00-${ctx.traceId}-${ctx.spanId}-01`;
}

export function getDemoSpans() { return spans.map((span) => ({ ...span })); }
