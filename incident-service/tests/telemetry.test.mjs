import test from 'node:test';
import assert from 'node:assert/strict';
import { startDemoSpan, spanTraceparent, getDemoSpans } from '../src/telemetry.mjs';

test('local OpenTelemetry spans retain bounded redacted parentage', async () => {
  const request = startDemoSpan('incident.request');
  const requestContext = spanTraceparent(request);
  const persist = startDemoSpan('incident.persist', requestContext);
  const context = persist.spanContext();
  persist.end(); request.end();
  await new Promise((resolve) => setImmediate(resolve));
  const records = getDemoSpans();
  const row = records.find((item) => item.spanId === context.spanId);
  assert.equal(row.parentSpanId, request.spanContext().spanId);
  assert.deepEqual(Object.keys(row).sort(), ['name', 'parentSpanId', 'spanId', 'traceId']);
  assert.throws(() => startDemoSpan('user-supplied-secret'), /invalid-span-name/);
  for (let i = 0; i < 520; i++) startDemoSpan('incident.request').end();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(getDemoSpans().length, 512);
});
