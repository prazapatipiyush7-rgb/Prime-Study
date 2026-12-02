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

export function resolveNativeApkDownloadUrl(rawUrl: string, version = ''): string {
  const trimmed = String(rawUrl || '').trim();
  if (!isSafeApkDownloadUrl(trimmed)) return '';

  const fileName = extractApkFileName(trimmed, version);

  if (trimmed.startsWith('/api/files/upload/')) {
    const sep = trimmed.includes('?') ? '&' : '?';
    let next = trimmed;
    if (!next.includes('download=1')) {
      next = `${next}${sep}download=1`;
    }
    if (!next.includes('name=')) {
      next = `${next}&name=${encodeURIComponent(fileName)}`;
    }
    return next;
  }

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();

    // Supabase Storage public object URLs ignore cross-origin <a download> unless ?download=<filename> is appended
    if (host.endsWith('.supabase.co') && parsed.pathname.includes('/storage/v1/object/public/')) {
      if (!parsed.searchParams.has('download')) {
        parsed.searchParams.set('download', fileName);
      }
      return parsed.toString();
    }

    // Google Drive view/open URLs -> direct download endpoint
    if (host === 'drive.google.com') {
      const fileMatch = parsed.pathname.match(/\/file\/d\/([^/]+)/);
      const fileId = fileMatch?.[1] || parsed.searchParams.get('id');
      if (fileId) {
        return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`;
      }
    }

    // Dropbox share URLs -> direct download
    if (host.endsWith('dropbox.com') && parsed.searchParams.get('dl') !== '1') {
      parsed.searchParams.set('dl', '1');
      return parsed.toString();
    }
  } catch {
    // keep trimmed URL if parsing fails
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

export function isNativeAndroidWebView(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as {
    AndroidBridge?: unknown;
    Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string };
  };
  if (w.AndroidBridge) return true;
  if (w.Capacitor?.isNativePlatform?.()) return true;
  if (w.Capacitor?.getPlatform?.() === 'android') return true;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  return /; wv\)/i.test(ua);
}
