export type ResolvedVideoSource =
  | { kind: 'none' }
  | { kind: 'youtube'; embedUrl: string; sourceUrl: string }
  | { kind: 'gdrive'; embedUrl: string; sourceUrl: string }
  | { kind: 'hls'; streamUrl: string; sourceUrl: string }
  | { kind: 'direct_video'; streamUrl: string; sourceUrl: string }
  | { kind: 'external_iframe'; embedUrl: string; sourceUrl: string };

const DIRECT_VIDEO_EXT_RE = /\.(mp4|webm|ogg|ogv|mov|m4v|mkv)$/i;

export function normalizeExternalOrLocalUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (
    trimmed.startsWith('/') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('internal-lesson://')
  ) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

function extractYouTubeEmbedUrl(parsed: URL): string | null {
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const parts = parsed.pathname.split('/').filter(Boolean);

  if (host === 'youtu.be') {
    const id = parts[0];
    if (id) return `https://www.youtube.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0`;
  }

  if (
    host === 'youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'music.youtube.com' ||
    host === 'youtube-nocookie.com'
  ) {
    const vParam = parsed.searchParams.get('v');
    if (vParam) {
      return `https://www.youtube.com/embed/${encodeURIComponent(vParam)}?autoplay=1&rel=0`;
    }

    if ((parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live' || parts[0] === 'v') && parts[1]) {
      return `https://www.youtube.com/embed/${encodeURIComponent(parts[1])}?autoplay=1&rel=0`;
    }

    const listParam = parsed.searchParams.get('list');
    if (parts[0] === 'playlist' && listParam) {
      return `https://www.youtube.com/embed/videoseries?list=${encodeURIComponent(listParam)}&autoplay=1`;
    }
  }

  return null;
}

export function extractGoogleDriveFileId(rawUrl?: string | null): string | null {
  const cleaned = (rawUrl || '').trim();
  if (!cleaned) return null;
  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'https://localhost';
    const parsed = new URL(normalizeExternalOrLocalUrl(cleaned), base);
    const host = parsed.hostname.toLowerCase();
    if (host !== 'drive.google.com' && host !== 'docs.google.com') return null;

    const fileMatch = parsed.pathname.match(/\/file\/d\/([A-Za-z0-9_-]+)/);
    if (fileMatch?.[1]) return fileMatch[1];

    const idParam = parsed.searchParams.get('id');
    if (idParam) return idParam;
  } catch {
    return null;
  }
  return null;
}

export function getGoogleDriveDownloadUrl(rawUrl?: string | null): string | null {
  const fileId = extractGoogleDriveFileId(rawUrl);
  return fileId ? `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}` : null;
}

function extractGoogleDriveEmbedUrl(parsed: URL): string | null {
  const host = parsed.hostname.toLowerCase();
  if (host !== 'drive.google.com' && host !== 'docs.google.com') return null;

  const fileMatch = parsed.pathname.match(/\/file\/d\/([A-Za-z0-9_-]+)/);
  if (fileMatch?.[1]) {
    return `https://drive.google.com/file/d/${encodeURIComponent(fileMatch[1])}/preview`;
  }

  const idParam = parsed.searchParams.get('id');
  if (idParam) {
    return `https://drive.google.com/file/d/${encodeURIComponent(idParam)}/preview`;
  }

  return null;
}

export function resolveVideoSource(rawUrl?: string | null): ResolvedVideoSource {
  const cleaned = (rawUrl || '').trim();
  if (!cleaned || cleaned.startsWith('internal-lesson://')) {
    return { kind: 'none' };
  }

  const normalized = normalizeExternalOrLocalUrl(cleaned);

  // Locally uploaded server streams or data/blob URLs
  if (normalized.startsWith('data:application/vnd.apple.mpegurl') || normalized.startsWith('data:application/x-mpegurl')) {
    return { kind: 'hls', streamUrl: normalized, sourceUrl: normalized };
  }
  if (
    normalized.startsWith('data:video/') ||
    normalized.startsWith('blob:') ||
    normalized.startsWith('/api/files/upload/')
  ) {
    if (/\.m3u8(?:$|[/?#])/i.test(normalized)) {
      return { kind: 'hls', streamUrl: normalized, sourceUrl: normalized };
    }
    return { kind: 'direct_video', streamUrl: normalized, sourceUrl: normalized };
  }

  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'https://localhost';
    const parsed = new URL(normalized, base);
    const pathname = parsed.pathname || '';

    const ytEmbed = extractYouTubeEmbedUrl(parsed);
    if (ytEmbed) {
      return { kind: 'youtube', embedUrl: ytEmbed, sourceUrl: parsed.toString() };
    }

    const driveEmbed = extractGoogleDriveEmbedUrl(parsed);
    if (driveEmbed) {
      return { kind: 'gdrive', embedUrl: driveEmbed, sourceUrl: parsed.toString() };
    }

    if (/\.m3u8(?:$|[/?#])/i.test(pathname) || /\.m3u8(?:$|[&#])/i.test(parsed.search)) {
      return { kind: 'hls', streamUrl: parsed.toString(), sourceUrl: parsed.toString() };
    }

    if (DIRECT_VIDEO_EXT_RE.test(pathname)) {
      return { kind: 'direct_video', streamUrl: parsed.toString(), sourceUrl: parsed.toString() };
    }

    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return { kind: 'external_iframe', embedUrl: parsed.toString(), sourceUrl: parsed.toString() };
    }
  } catch {
    if (/\.m3u8(?:$|[/?#])/i.test(normalized)) {
      return { kind: 'hls', streamUrl: normalized, sourceUrl: normalized };
    }
    if (DIRECT_VIDEO_EXT_RE.test(normalized.split(/[?#]/)[0])) {
      return { kind: 'direct_video', streamUrl: normalized, sourceUrl: normalized };
    }
  }

  return { kind: 'none' };
}
