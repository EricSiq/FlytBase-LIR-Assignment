import { AsyncLocalStorage } from 'node:async_hooks';
import { startDemoSpan, spanTraceparent } from './telemetry.mjs';

const storage = new AsyncLocalStorage();

// Generate a fresh local context; inbound headers are intentionally not trusted.
export function withRequestTrace(response, operation) {
  const span = startDemoSpan('incident.request');
  const traceparent = spanTraceparent(span);
  response.setHeader('traceparent', traceparent);
  let ended = false;
  const end = () => { if (!ended) { ended = true; span.end(); } };
  response.once('finish', end);
  response.once('close', end);
  return storage.run(traceparent, operation);
}

export function currentRequestTrace() { return storage.getStore() ?? null; }
