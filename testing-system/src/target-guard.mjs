import { timingSafeEqual } from 'node:crypto';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);
const RESERVED_PORTS = new Set([4000, 4010]);

function safeEqualStr(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a, 'utf8'), right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Verifies that targetUrl points to a loopback isolated-test synthetic instance owned by the caller
 * via a harness-held expectedNonce before any mutation.
 */
export async function verifyIsolatedTarget(targetUrl, { expectedNonce, fetchImpl = fetch } = {}) {
  if (typeof expectedNonce !== 'string' || expectedNonce.length < 16) {
    return { ok: false, reason: 'missing-expected-target-nonce' };
  }
  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return { ok: false, reason: 'target-url-invalid' };
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !LOOPBACK_HOSTS.has(parsed.hostname)) {
    return { ok: false, reason: 'target-not-loopback' };
  }
  const port = Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80));
  if (RESERVED_PORTS.has(port)) {
    return { ok: false, reason: `target-port-${port}-reserved` };
  }

  let res;
  try {
    res = await fetchImpl(`${parsed.origin}/healthz`);
  } catch (err) {
    return { ok: false, reason: `target-unreachable:${err?.message ?? 'error'}` };
  }
  if (!res.ok) return { ok: false, reason: `healthz-http-${res.status}` };

  let health;
  try {
    health = await res.json();
  } catch {
    return { ok: false, reason: 'healthz-invalid-json' };
  }
  if (health?.status !== 'ok' || health?.mode !== 'isolated-test' || health?.syntheticOnly !== true) {
    return { ok: false, reason: 'target-not-isolated-synthetic' };
  }
  if (!safeEqualStr(health?.targetNonce, expectedNonce)) {
    return { ok: false, reason: 'target-ownership-mismatch' };
  }
  return { ok: true, origin: parsed.origin, health };
}
