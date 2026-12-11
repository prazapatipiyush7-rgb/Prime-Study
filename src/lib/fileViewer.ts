import { StudyMaterial } from '../types';
import { isNativeStandalone } from './localBackend';
import {
  blobToBase64,
  createStudySummaryPdfBlob,
  downloadFileWithProgress,
  DownloadProgress,
  formatBytesLabel,
  getAndroidStorageBridge,
  getOfflineCachedBlob,
} from './offlineStorage';
import { probePublicBackendServer } from './remoteOrigin';

const MIME_BY_EXT: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  txt: 'text/plain',
  csv: 'text/csv',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  zip: 'application/zip',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
};

const EXT_BY_MIME: Array<[string, string]> = [
  ['application/pdf', 'pdf'],
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif'],
  ['image/svg+xml', 'svg'],
  ['text/plain', 'txt'],
  ['text/csv', 'csv'],
  ['application/msword', 'doc'],
  ['wordprocessingml.document', 'docx'],
  ['application/vnd.ms-powerpoint', 'ppt'],
  ['presentationml.presentation', 'pptx'],
  ['application/vnd.ms-excel', 'xls'],
  ['spreadsheetml.sheet', 'xlsx'],
  ['application/zip', 'zip'],
  ['video/mp4', 'mp4'],
  ['audio/mpeg', 'mp3'],
];

export type ResolvedFileForViewer =
  | {
      kind: 'blob';
      blob: Blob;
      blobUrl: string;
      fileName: string;
      mimeType: string;
      ext: string;
      sizeBytes: number;
      sizeLabel: string;
      sourceUrl: string;
    }
  | {
      kind: 'external_url';
      openUrl: string;
      fileName: string;
      mimeType: string;
      ext: string;
      sourceUrl: string;
    };

export type DefaultViewerLaunchResult = {
  opened: boolean;
  method: 'android_intent' | 'android_browser' | 'anchor_tab' | 'fallback';
  message?: string;
};

export function isAndroidWebView(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (isNativeStandalone()) return true;
  const ua = navigator.userAgent || '';
  return /\bAndroid\b/i.test(ua) && /\bwv\b|Version\/\d+/i.test(ua);
}

function cleanBaseName(rawName?: string): string {
  const cleaned = (rawName || 'study_file')
    .trim()
    .replace(/[^a-zA-Z0-9._ -]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 64);
  return cleaned || 'study_file';
}

function extractExtFromPath(urlOrName?: string): string {
  if (!urlOrName) return '';
  try {
    const queryNameMatch = urlOrName.match(/[?&]name=([^&#]+)/i);
    if (queryNameMatch?.[1]) {
      const decodedName = decodeURIComponent(queryNameMatch[1]);
      const m = decodedName.match(/\.([a-zA-Z0-9]{2,5})$/);
      if (m?.[1]) return m[1].toLowerCase();
    }
  } catch {
    // ignore malformed encoding
  }
  const pathOnly = urlOrName.split(/[?#]/)[0];
  const m = pathOnly.match(/\.([a-zA-Z0-9]{2,5})$/);
  return m?.[1] ? m[1].toLowerCase() : '';
}

function extFromMime(mimeType?: string): string {
  const lower = (mimeType || '').split(';')[0].trim().toLowerCase();
  if (!lower) return '';
  for (const [needle, ext] of EXT_BY_MIME) {
    if (lower.includes(needle)) return ext;
  }
  return '';
}

export function inferFileExtensionAndMime(
  url?: string,
  fileName?: string,
  mimeType?: string
): { ext: string; mimeType: string; cleanFileName: string } {
  const urlExt = extractExtFromPath(url);
  const nameExt = extractExtFromPath(fileName);
  const mimeExt = extFromMime(mimeType);
  const ext = nameExt || urlExt || mimeExt || 'pdf';

  const cleanMimeInput = (mimeType || '').split(';')[0].trim().toLowerCase();
  const resolvedMime =
    cleanMimeInput && cleanMimeInput !== 'application/octet-stream'
      ? cleanMimeInput
      : MIME_BY_EXT[ext] || 'application/octet-stream';

  const base = cleanBaseName(fileName);
  const hasExt = new RegExp(`\\.${ext}$`, 'i').test(base);
  const cleanFileName = hasExt ? base : `${base}.${ext}`;

  return { ext, mimeType: resolvedMime, cleanFileName };
}

function buildMaterialSummaryBlob(material: StudyMaterial): Blob {
  const lines = [
    `Subject: ${material.subject || 'General'} | Chapter ${material.chapter_number || 1}`,
    material.teacher_name ? `Educator: ${material.teacher_name}` : '',
    '',
    material.description || '',
    '',
    ...(material.content_body || '').split('\n').filter(Boolean),
  ].filter((x, idx) => idx === 0 || Boolean(x) || idx < 4);
  return createStudySummaryPdfBlob(material.title || 'Prime Study Document', lines);
}

export async function resolveFileForDefaultViewer(params: {
  url?: string;
  fileName?: string;
  mimeType?: string;
  material?: StudyMaterial;
  onProgress?: (progress: DownloadProgress) => void;
}): Promise<ResolvedFileForViewer> {
  const { material, onProgress } = params;
  const rawUrl = (params.url || material?.file_url || '').trim();
  const displayTitle = params.fileName || material?.title || 'document';

  // Case 1: Material without external file URL (or internal-lesson://) -> generate summary PDF blob directly
  if (
    material &&
    (!rawUrl || rawUrl.startsWith('internal-lesson://')) &&
    (material.content_body || material.description || isNativeStandalone())
  ) {
    const blob = buildMaterialSummaryBlob(material);
    const meta = inferFileExtensionAndMime('', displayTitle, 'application/pdf');
    return {
      kind: 'blob',
      blob,
      blobUrl: URL.createObjectURL(blob),
      fileName: meta.cleanFileName,
      mimeType: 'application/pdf',
      ext: 'pdf',
      sizeBytes: blob.size,
      sizeLabel: formatBytesLabel(blob.size),
      sourceUrl: `/api/files/pdf/${material.id}`,
    };
  }

  const targetUrl = rawUrl || (material ? `/api/files/pdf/${material.id}` : '');
  if (!targetUrl) {
    throw new Error('No file link is available for this item.');
  }

  // Case 2: Inline base64 data URL
  if (targetUrl.startsWith('data:')) {
    const res = await fetch(targetUrl);
    const blob = await res.blob();
    const meta = inferFileExtensionAndMime('', displayTitle, params.mimeType || blob.type);
    return {
      kind: 'blob',
      blob,
      blobUrl: URL.createObjectURL(blob),
      fileName: meta.cleanFileName,
      mimeType: meta.mimeType,
      ext: meta.ext,
      sizeBytes: blob.size,
      sizeLabel: formatBytesLabel(blob.size),
      sourceUrl: targetUrl,
    };
  }

  // Case 3: Existing offline cache (IndexedDB / Cache API)
  const cached = await getOfflineCachedBlob(targetUrl);
  if (cached && cached.blob.size > 0) {
    // If cached blob came from generateLocalPdfBlob on native standalone without content, prefer rich summary if material exists
    const isMaterialPdfEndpoint = targetUrl.startsWith('/api/files/pdf/');
    const blob =
      isNativeStandalone() && isMaterialPdfEndpoint && material && (material.content_body || material.description)
        ? buildMaterialSummaryBlob(material)
        : cached.blob;
    const meta = inferFileExtensionAndMime(targetUrl, displayTitle, cached.mimeType || params.mimeType);
    return {
      kind: 'blob',
      blob,
      blobUrl: URL.createObjectURL(blob),
      fileName: meta.cleanFileName,
      mimeType: meta.mimeType,
      ext: meta.ext,
      sizeBytes: blob.size,
      sizeLabel: formatBytesLabel(blob.size),
      sourceUrl: targetUrl,
    };
  }

  // Case 4: Native standalone offline summary PDF fallback if backend unreachable
  if (isNativeStandalone() && targetUrl.startsWith('/api/files/pdf/') && material) {
    const publicOrigin = await probePublicBackendServer();
    if (!publicOrigin) {
      const blob = buildMaterialSummaryBlob(material);
      const meta = inferFileExtensionAndMime(targetUrl, displayTitle, 'application/pdf');
      return {
        kind: 'blob',
        blob,
        blobUrl: URL.createObjectURL(blob),
        fileName: meta.cleanFileName,
        mimeType: 'application/pdf',
        ext: 'pdf',
        sizeBytes: blob.size,
        sizeLabel: formatBytesLabel(blob.size),
        sourceUrl: targetUrl,
      };
    }
  }

  // Case 5: Fetch live bytes with auth & proxy fallback (and reject HTML responses)
  try {
    const inferred = inferFileExtensionAndMime(targetUrl, displayTitle, params.mimeType || material?.mime_type);
    const downloaded = await downloadFileWithProgress(targetUrl, {
      fallbackMimeType: inferred.mimeType,
      triggerDeviceSave: false,
      fileName: inferred.cleanFileName,
      rejectHtml: true,
      onProgress,
    });
    const finalMeta = inferFileExtensionAndMime(
      targetUrl,
      displayTitle,
      downloaded.mimeType || inferred.mimeType
    );
    return {
      kind: 'blob',
      blob: downloaded.blob,
      blobUrl: URL.createObjectURL(downloaded.blob),
      fileName: finalMeta.cleanFileName,
      mimeType: finalMeta.mimeType,
      ext: finalMeta.ext,
      sizeBytes: downloaded.sizeBytes,
      sizeLabel: downloaded.sizeLabel || formatBytesLabel(downloaded.sizeBytes),
      sourceUrl: targetUrl,
    };
  } catch (err) {
    const isHtml = Boolean((err as { isHtmlResponse?: boolean } | null)?.isHtmlResponse);
    if (isHtml && /^https?:\/\//i.test(targetUrl)) {
      const meta = inferFileExtensionAndMime(targetUrl, displayTitle, params.mimeType);
      return {
        kind: 'external_url',
        openUrl: targetUrl,
        fileName: meta.cleanFileName,
        mimeType: meta.mimeType,
        ext: meta.ext,
        sourceUrl: targetUrl,
      };
    }
    // If remote URL cannot be proxied/fetched by client due to CORS/auth/redirect, allow opening externally
    if (/^https?:\/\//i.test(targetUrl) && !targetUrl.includes('/api/files/')) {
      const meta = inferFileExtensionAndMime(targetUrl, displayTitle, params.mimeType);
      return {
        kind: 'external_url',
        openUrl: targetUrl,
        fileName: meta.cleanFileName,
        mimeType: meta.mimeType,
        ext: meta.ext,
        sourceUrl: targetUrl,
      };
    }
    throw err instanceof Error ? err : new Error('Unable to open this file.');
  }
}

function triggerAnchorTabOpen(href: string): void {
  if (typeof document === 'undefined') return;
  const a = document.createElement('a');
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export async function launchInDefaultFileViewer(
  resolved: ResolvedFileForViewer
): Promise<DefaultViewerLaunchResult> {
  const bridge = getAndroidStorageBridge();

  if (resolved.kind === 'blob') {
    if (bridge?.openFileWithDefaultViewer && resolved.blob.size > 0 && resolved.blob.size <= 14 * 1024 * 1024) {
      try {
        const dataUrl = await blobToBase64(resolved.blob);
        const launched = bridge.openFileWithDefaultViewer(dataUrl, resolved.fileName, resolved.mimeType);
        if (launched) {
          return {
            opened: true,
            method: 'android_intent',
            message: 'Opened in your device’s default file viewer.',
          };
        }
      } catch {
        // fall through to other strategies
      }
    }

    if (bridge?.openUrlWithDefaultViewer && /^https?:\/\//i.test(resolved.sourceUrl)) {
      try {
        const launched = bridge.openUrlWithDefaultViewer(
          resolved.sourceUrl,
          resolved.fileName,
          resolved.mimeType
        );
        if (launched) {
          return {
            opened: true,
            method: 'android_intent',
            message: 'Opening in your device’s default file viewer...',
          };
        }
      } catch {
        // fall through
      }
    }

    // Fallback for older installed APKs without openFileWithDefaultViewer
    if (bridge?.openInBrowser && /^https?:\/\//i.test(resolved.sourceUrl)) {
      try {
        bridge.openInBrowser(resolved.sourceUrl);
        return {
          opened: true,
          method: 'android_browser',
          message: 'Opened externally via your device viewer.',
        };
      } catch {
        // fall through
      }
    }

    // Standard Web / Mobile Browser: open blob URL in default viewer tab (no window.open)
    if (!isNativeStandalone()) {
      triggerAnchorTabOpen(resolved.blobUrl);
      return {
        opened: true,
        method: 'anchor_tab',
        message: 'If your browser blocked the new tab, tap "Open in Default File Viewer" below.',
      };
    }

    return {
      opened: false,
      method: 'fallback',
      message: 'Tap "Open in Default File Viewer" or "Download" below to view this file.',
    };
  }

  // external_url
  if (bridge?.openUrlWithDefaultViewer) {
    try {
      const launched = bridge.openUrlWithDefaultViewer(
        resolved.openUrl,
        resolved.fileName,
        resolved.mimeType
      );
      if (launched) {
        return {
          opened: true,
          method: 'android_intent',
          message: 'Opened in your device’s default viewer.',
        };
      }
    } catch {
      // fall through
    }
  }

  if (bridge?.openInBrowser) {
    try {
      bridge.openInBrowser(resolved.openUrl);
      return {
        opened: true,
        method: 'android_browser',
        message: 'Opened in external viewer.',
      };
    } catch {
      // fall through
    }
  }

  triggerAnchorTabOpen(resolved.openUrl);
  return {
    opened: true,
    method: 'anchor_tab',
    message: 'If the viewer tab did not open automatically, tap "Open in Default File Viewer" below.',
  };
}
