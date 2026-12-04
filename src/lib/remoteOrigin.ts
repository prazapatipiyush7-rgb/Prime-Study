const DEFAULT_REMOTE_SERVER_ORIGIN =
  'https://ais-pre-56m4nz6vyh3chjsyg2fovo-934600863350.asia-northeast1.run.app';

export function resolveRemoteServerOrigin(): string {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const stored = (window.localStorage.getItem('prime_study_server_url') || '').trim().replace(/\/+$/, '');
      if (stored && /^https:\/\//i.test(stored)) {
        return stored;
      }
    }
  } catch {
    // ignore storage access errors
  }

  const metaEnv =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env as Record<string, string | undefined>)
      : undefined;
  const envUrl = String(metaEnv?.VITE_APP_URL || '').trim().replace(/\/+$/, '');
  if (envUrl && /^https?:\/\//i.test(envUrl)) {
    return envUrl;
  }
  return DEFAULT_REMOTE_SERVER_ORIGIN;
}

let cachedProbe: { origin: string | null; checkedAt: number } | null = null;
let inflightProbe: Promise<string | null> | null = null;
const PROBE_TTL_MS = 20000;

export function resetRemoteServerProbeCache(): void {
  cachedProbe = null;
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', resetRemoteServerProbeCache);
}

/**
 * Verifies whether the configured remote backend origin serves live JSON APIs
 * (rejecting AI Studio cookie-gated 302 HTML redirects so APKs never fail on HTML).
 */
export async function probePublicBackendServer(force = false): Promise<string | null> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return null;
  }

  const now = Date.now();
  if (!force && cachedProbe && now - cachedProbe.checkedAt < PROBE_TTL_MS) {
    return cachedProbe.origin;
  }
  if (inflightProbe) {
    return inflightProbe;
  }

  const candidate = resolveRemoteServerOrigin();
  const run = (async (): Promise<string | null> => {
    const controller = new AbortController();
    const timer =
      typeof window !== 'undefined' ? window.setTimeout(() => controller.abort(), 3500) : null;
    try {
      const res = await fetch(`${candidate}/api/health?_t=${Date.now()}`, {
        method: 'GET',
        credentials: 'omit',
        cache: 'no-store',
        signal: controller.signal,
      });
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (!res.ok || !contentType.includes('application/json')) {
        cachedProbe = { origin: null, checkedAt: Date.now() };
        return null;
      }
      const json = (await res.json().catch(() => null)) as { ok?: boolean } | null;
      const validOrigin = json?.ok === true ? candidate : null;
      cachedProbe = { origin: validOrigin, checkedAt: Date.now() };
      return validOrigin;
    } catch {
      cachedProbe = { origin: null, checkedAt: Date.now() };
      return null;
    } finally {
      if (timer !== null && typeof window !== 'undefined') {
        window.clearTimeout(timer);
      }
    }
  })();

  inflightProbe = run;
  try {
    return await run;
  } finally {
    if (inflightProbe === run) {
      inflightProbe = null;
    }
  }
}
