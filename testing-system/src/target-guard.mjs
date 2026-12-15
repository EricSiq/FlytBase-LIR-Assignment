const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);
const RESERVED_PORTS = new Set([4000, 4010]);

/**
 * Verifies that targetUrl points to a loopback isolated-test synthetic instance before any mutation.
 */
export async function verifyIsolatedTarget(targetUrl, fetchImpl = fetch) {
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
  return { ok: true, origin: parsed.origin, health };
}
