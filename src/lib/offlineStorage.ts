const OFFLINE_CACHE_NAME = 'abhay-batch-offline-files-v1';

export async function cacheMaterialOffline(pdfUrl: string): Promise<boolean> {
  if (typeof window === 'undefined' || !('caches' in window)) return false;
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
  if (typeof window === 'undefined' || !('caches' in window)) return null;
  try {
    const cache = await window.caches.open(OFFLINE_CACHE_NAME);
    const match = await cache.match(pdfUrl);
    if (!match) return null;
    const blob = await match.blob();
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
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
