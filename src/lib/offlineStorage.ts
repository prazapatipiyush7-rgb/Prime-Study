import { generateLocalPdfBlob, isNativeStandalone } from './localBackend';

const OFFLINE_CACHE_NAME = 'abhay-batch-offline-files-v1';

function extractLocalMaterialId(pdfUrl: string): string | null {
  if (!pdfUrl.startsWith('/api/files/pdf/')) return null;
  const id = pdfUrl.replace('/api/files/pdf/', '').split('?')[0];
  return id || null;
}

export async function cacheMaterialOffline(pdfUrl: string): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  const localId = extractLocalMaterialId(pdfUrl);
  if (isNativeStandalone() && localId) {
    try {
      if ('caches' in window) {
        const cache = await window.caches.open(OFFLINE_CACHE_NAME);
        const blob = generateLocalPdfBlob(localId);
        await cache.put(
          pdfUrl,
          new Response(blob, { status: 200, headers: { 'Content-Type': 'application/pdf' } })
        );
      }
      return true;
    } catch {
      return true;
    }
  }
  if (!('caches' in window)) return false;
  try {
    const cache = await window.caches.open(OFFLINE_CACHE_NAME);
    const response = await fetch(pdfUrl, { credentials: 'include' });
    if (!response.ok) return false;
    await cache.put(pdfUrl, response.clone());
    return true;
  } catch {
    return false;
  }
}

export async function getOfflineCachedBlobUrl(pdfUrl: string): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  if ('caches' in window) {
    try {
      const cache = await window.caches.open(OFFLINE_CACHE_NAME);
      const match = await cache.match(pdfUrl);
      if (match) {
        const blob = await match.blob();
        return URL.createObjectURL(blob);
      }
    } catch {
      // fall through
    }
  }
  const localId = extractLocalMaterialId(pdfUrl);
  if (isNativeStandalone() && localId) {
    return URL.createObjectURL(generateLocalPdfBlob(localId));
  }
  return null;
}

export async function removeOfflineCachedFile(pdfUrl: string): Promise<void> {
  if (typeof window === 'undefined' || !('caches' in window)) return;
  try {
    const cache = await window.caches.open(OFFLINE_CACHE_NAME);
    await cache.delete(pdfUrl);
  } catch {
    // ignore
  }
}
