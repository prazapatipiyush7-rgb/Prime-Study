export const CURRENT_APP_VERSION = '1.0.0';

function parseSemverParts(version: string): number[] {
  const cleaned = String(version || '')
    .trim()
    .replace(/^v/i, '')
    .split('-')[0]
    .split('+')[0];
  if (!cleaned) return [0, 0, 0];
  const parts = cleaned.split('.').map((p) => {
    const n = Number.parseInt(p.replace(/[^\d]/g, ''), 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  });
  while (parts.length < 3) parts.push(0);
  return parts.slice(0, 4);
}

/**
 * Returns 1 if remoteVersion > currentVersion, 0 if equal, -1 if older.
 */
export function compareAppVersions(remoteVersion: string, currentVersion = CURRENT_APP_VERSION): number {
  const a = parseSemverParts(remoteVersion);
  const b = parseSemverParts(currentVersion);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (av > bv) return 1;
    if (av < bv) return -1;
  }
  return 0;
}

export function isSafeApkDownloadUrl(rawUrl: string): boolean {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/api/files/')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function resolveNativeApkDownloadUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!isSafeApkDownloadUrl(trimmed)) return '';
  if (trimmed.startsWith('/api/files/upload/') && !trimmed.includes('download=1')) {
    return trimmed.includes('?') ? `${trimmed}&download=1` : `${trimmed}?download=1`;
  }
  return trimmed;
}

export function extractApkFileName(apkUrl: string, version: string): string {
  const cleanVer = String(version || 'latest').replace(/[^a-zA-Z0-9._-]/g, '');
  try {
    const pathPart = apkUrl.split('?')[0].split('#')[0];
    const lastSeg = pathPart.split('/').pop() || '';
    if (lastSeg.toLowerCase().endsWith('.apk')) {
      return lastSeg.replace(/[^a-zA-Z0-9._-]/g, '_');
    }
  } catch {
    // ignore
  }
  return `Prime-Study-v${cleanVer}.apk`;
}
