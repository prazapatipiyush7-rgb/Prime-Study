import { FolderItem, StudyMaterial } from '../types';
import { getAuthToken } from './api';
import { generateLocalPdfBlob, isNativeStandalone } from './localBackend';
import { probePublicBackendServer } from './remoteOrigin';
import { getGoogleDriveDownloadUrl } from './videoSource';

const OFFLINE_CACHE_NAME = 'prime-study-offline-files-v1';
const IDB_NAME = 'prime-study-offline-db';
const IDB_VERSION = 2;
const STORE_FILES = 'files';
const STORE_DOWNLOADS = 'downloads';
const STORE_FOLDERS = 'folders';

export interface DownloadProgress {
  receivedBytes: number;
  totalBytes: number;
  percent: number | null;
}

interface StoredFileRecord {
  url: string;
  blob: Blob;
  mimeType: string;
  sizeBytes: number;
  updatedAt: number;
}

function extractLocalMaterialId(pdfUrl: string): string | null {
  if (!pdfUrl.startsWith('/api/files/pdf/')) return null;
  const id = pdfUrl.replace('/api/files/pdf/', '').split('?')[0];
  return id || null;
}

export function formatBytesLabel(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function openOfflineDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_FILES)) {
          db.createObjectStore(STORE_FILES, { keyPath: 'url' });
        }
        if (!db.objectStoreNames.contains(STORE_DOWNLOADS)) {
          db.createObjectStore(STORE_DOWNLOADS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_FOLDERS)) {
          db.createObjectStore(STORE_FOLDERS, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function putIdbFile(url: string, blob: Blob, mimeType: string): Promise<void> {
  const db = await openOfflineDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_FILES, 'readwrite');
    const store = tx.objectStore(STORE_FILES);
    const rec: StoredFileRecord = {
      url,
      blob,
      mimeType: mimeType || blob.type || 'application/octet-stream',
      sizeBytes: blob.size,
      updatedAt: Date.now(),
    };
    store.put(rec);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

async function getIdbFile(url: string): Promise<StoredFileRecord | null> {
  const db = await openOfflineDb();
  if (!db) return null;
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_FILES, 'readonly');
    const store = tx.objectStore(STORE_FILES);
    const req = store.get(url);
    req.onsuccess = () => resolve((req.result as StoredFileRecord) || null);
    req.onerror = () => resolve(null);
  });
}

async function deleteIdbFile(url: string): Promise<void> {
  const db = await openOfflineDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_FILES, 'readwrite');
    tx.objectStore(STORE_FILES).delete(url);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

export async function saveOfflineDownloadRecord(item: StudyMaterial): Promise<void> {
  const db = await openOfflineDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_DOWNLOADS, 'readwrite');
    tx.objectStore(STORE_DOWNLOADS).put({
      ...item,
      is_downloaded: 1,
      downloaded_at: item.downloaded_at || new Date().toISOString(),
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

export async function saveOfflineDownloadsSnapshot(items: StudyMaterial[]): Promise<void> {
  const db = await openOfflineDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_DOWNLOADS, 'readwrite');
    const store = tx.objectStore(STORE_DOWNLOADS);
    store.clear();
    for (const item of items) {
      store.put({ ...item, is_downloaded: 1 });
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

export async function listOfflineDownloads(): Promise<StudyMaterial[]> {
  const db = await openOfflineDb();
  if (!db) return [];
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_DOWNLOADS, 'readonly');
    const req = tx.objectStore(STORE_DOWNLOADS).getAll();
    req.onsuccess = () => {
      const list = (req.result as StudyMaterial[]) || [];
      list.sort((a, b) => (b.downloaded_at || '').localeCompare(a.downloaded_at || ''));
      resolve(list);
    };
    req.onerror = () => resolve([]);
  });
}

export async function removeOfflineDownloadRecord(id: string): Promise<void> {
  const db = await openOfflineDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_DOWNLOADS, 'readwrite');
    tx.objectStore(STORE_DOWNLOADS).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

export async function saveOfflineFoldersSnapshot(key: string, folders: FolderItem[]): Promise<void> {
  const db = await openOfflineDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_FOLDERS, 'readwrite');
    tx.objectStore(STORE_FOLDERS).put({
      key,
      folders,
      updatedAt: Date.now(),
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

export async function listOfflineFolders(key: string): Promise<FolderItem[]> {
  const db = await openOfflineDb();
  if (!db) return [];
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_FOLDERS, 'readonly');
    const req = tx.objectStore(STORE_FOLDERS).get(key);
    req.onsuccess = () => {
      const res = req.result as { folders?: FolderItem[] } | undefined;
      resolve(Array.isArray(res?.folders) ? res.folders : []);
    };
    req.onerror = () => resolve([]);
  });
}

export interface AndroidStorageBridge {
  saveFileToDownloads?: (base64Data: string, fileName: string, mimeType: string) => boolean;
  openFileWithDefaultViewer?: (base64Data: string, fileName: string, mimeType: string) => boolean;
  openUrlWithDefaultViewer?: (url: string, fileName: string, mimeType: string) => boolean;
  openInBrowser?: (url: string) => void;
  downloadFileToDevice?: (url: string, fileName: string, mimeType: string) => void;
  requestAppPermissions?: () => void;
  getPermissionStatus?: () => string;
}

export function getAndroidStorageBridge(): AndroidStorageBridge | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { AndroidBridge?: AndroidStorageBridge };
  return w.AndroidBridge || null;
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to encode downloaded file.'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('File read error.'));
    reader.readAsDataURL(blob);
  });
}

export async function triggerDeviceBlobSave(blob: Blob, fileName: string): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const bridge = getAndroidStorageBridge();
  if (bridge?.saveFileToDownloads && blob.size > 0 && blob.size <= 14 * 1024 * 1024) {
    try {
      const dataUrl = await blobToBase64(blob);
      const saved = bridge.saveFileToDownloads(dataUrl, fileName, blob.type || 'application/octet-stream');
      if (saved) return;
    } catch {
      // fallback to browser anchor download if bridge fails
    }
  }
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 8000);
}

export async function downloadFileWithProgress(
  url: string,
  options?: {
    onProgress?: (progress: DownloadProgress) => void;
    fallbackMimeType?: string;
    triggerDeviceSave?: boolean;
    fileName?: string;
    rejectHtml?: boolean;
  }
): Promise<{ blob: Blob; sizeBytes: number; sizeLabel: string; mimeType: string }> {
  if (typeof window === 'undefined') {
    throw new Error('Downloads are only supported in the browser.');
  }
  const onProgress = options?.onProgress;
  const localId = extractLocalMaterialId(url);
  const nativeStandalone = isNativeStandalone();
  const publicOrigin = nativeStandalone ? await probePublicBackendServer() : null;

  if (nativeStandalone && localId && !publicOrigin) {
    const blob = generateLocalPdfBlob(localId);
    onProgress?.({ receivedBytes: blob.size, totalBytes: blob.size, percent: 100 });
    await putIdbFile(url, blob, 'application/pdf');
    if ('caches' in window) {
      const cache = await window.caches.open(OFFLINE_CACHE_NAME).catch(() => null);
      await cache?.put(
        url,
        new Response(blob, { status: 200, headers: { 'Content-Type': 'application/pdf' } })
      );
    }
    if (options?.triggerDeviceSave && options.fileName) {
      await triggerDeviceBlobSave(blob, options.fileName);
    }
    return {
      blob,
      sizeBytes: blob.size,
      sizeLabel: formatBytesLabel(blob.size),
      mimeType: 'application/pdf',
    };
  }

  const token = getAuthToken();
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;

  const resolveApiFetchUrl = (rawPath: string): string => {
    if (rawPath.startsWith('/') && nativeStandalone && publicOrigin) {
      return `${publicOrigin}${rawPath}`;
    }
    return rawPath;
  };

  const fetchTarget = async (
    targetUrl: string,
    includeCredentials: boolean,
    includeAuthHeader: boolean
  ): Promise<Response> => {
    const res = await fetch(targetUrl, {
      credentials: includeCredentials ? 'include' : 'omit',
      headers: includeAuthHeader && token ? headers : undefined,
    });
    if (!res.ok) {
      throw new Error(`File request failed (HTTP ${res.status})`);
    }
    return res;
  };

  const rawTargetUrl = getGoogleDriveDownloadUrl(url) || url;
  if (rawTargetUrl.startsWith('/api/') && nativeStandalone && !publicOrigin) {
    throw new Error('Server connection required to open or download this file.');
  }

  const downloadTargetUrl = resolveApiFetchUrl(rawTargetUrl);
  const isOwnBackend =
    rawTargetUrl.startsWith('/') ||
    downloadTargetUrl.startsWith(window.location.origin) ||
    Boolean(publicOrigin && downloadTargetUrl.startsWith(publicOrigin));
  const isExternal = /^https?:\/\//i.test(downloadTargetUrl) && !isOwnBackend;

  let response: Response;
  try {
    response = await fetchTarget(downloadTargetUrl, !isExternal && !nativeStandalone, isOwnBackend);
  } catch (err) {
    if (isExternal) {
      if (nativeStandalone && !publicOrigin) {
        throw err instanceof Error ? err : new Error('Server connection required to open this file.');
      }
      const proxyPath = `/api/files/proxy-download?url=${encodeURIComponent(downloadTargetUrl)}`;
      const proxyUrl = resolveApiFetchUrl(proxyPath);
      response = await fetchTarget(proxyUrl, !nativeStandalone, true);
    } else {
      throw err instanceof Error ? err : new Error('Network error while loading file.');
    }
  }

  const rawMimeHeader = (response.headers.get('content-type') || '').toLowerCase();
  const shouldRejectHtml = Boolean(options?.rejectHtml || isOwnBackend || downloadTargetUrl.includes('/api/files/'));
  if (rawMimeHeader.includes('text/html') && shouldRejectHtml) {
    const htmlErr = new Error('This resource returned a webpage instead of a direct file.') as Error & {
      isHtmlResponse?: boolean;
    };
    htmlErr.isHtmlResponse = true;
    throw htmlErr;
  }

  const mimeType = response.headers.get('content-type') || options?.fallbackMimeType || 'application/octet-stream';
  const contentLengthHeader = response.headers.get('content-length');
  const totalBytes = contentLengthHeader ? Number(contentLengthHeader) : 0;

  let blob: Blob;
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let receivedBytes = 0;

    onProgress?.({ receivedBytes: 0, totalBytes, percent: totalBytes > 0 ? 0 : null });

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        const copy = new Uint8Array(new ArrayBuffer(value.byteLength));
        copy.set(value);
        chunks.push(copy);
        receivedBytes += value.byteLength;
        const percent = totalBytes > 0 ? Math.min(99, Math.round((receivedBytes / totalBytes) * 100)) : null;
        onProgress?.({ receivedBytes, totalBytes, percent });
      }
    }

    blob = new Blob(chunks, { type: mimeType });
    onProgress?.({
      receivedBytes: blob.size,
      totalBytes: totalBytes || blob.size,
      percent: 100,
    });
  } else {
    blob = await response.blob();
    onProgress?.({ receivedBytes: blob.size, totalBytes: blob.size, percent: 100 });
  }

  await putIdbFile(url, blob, mimeType);
  if ('caches' in window) {
    try {
      const cache = await window.caches.open(OFFLINE_CACHE_NAME);
      await cache.put(
        url,
        new Response(blob, {
          status: 200,
          headers: { 'Content-Type': mimeType, 'Content-Length': String(blob.size) },
        })
      );
    } catch {
      // Cache API optional fallback; IndexedDB holds full blob
    }
  }

  if (options?.triggerDeviceSave && options.fileName) {
    const bridge = getAndroidStorageBridge();
    if (bridge?.downloadFileToDevice && blob.size > 14 * 1024 * 1024 && /^https?:\/\//i.test(downloadTargetUrl)) {
      bridge.downloadFileToDevice(downloadTargetUrl, options.fileName, mimeType);
    } else {
      await triggerDeviceBlobSave(blob, options.fileName);
    }
  }

  return {
    blob,
    sizeBytes: blob.size,
    sizeLabel: formatBytesLabel(blob.size),
    mimeType,
  };
}

function escapePdfString(text: string): string {
  return text
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function wrapPdfTextLine(line: string, maxChars = 84): string[] {
  const cleaned = String(line || '').replace(/\r/g, '').trim();
  if (!cleaned) return [''];
  const words = cleaned.split(/\s+/);
  const out: string[] = [];
  let cur = '';
  for (const w of words) {
    if (!cur) {
      cur = w;
    } else if (cur.length + 1 + w.length <= maxChars) {
      cur = `${cur} ${w}`;
    } else {
      out.push(cur);
      cur = w;
    }
  }
  if (cur) out.push(cur);
  return out;
}

export function createStudySummaryPdfBlob(title: string, rawLines: string[]): Blob {
  const safeLines: string[] = [title || 'Prime Study Document', ''];
  for (const l of rawLines) {
    safeLines.push(...wrapPdfTextLine(l));
  }
  const maxLinesPerPage = 44;
  const pages: string[][] = [];
  for (let i = 0; i < safeLines.length; i += maxLinesPerPage) {
    pages.push(safeLines.slice(i, i + maxLinesPerPage));
  }
  if (pages.length === 0) pages.push(['Prime Study']);

  // Build valid multi-page PDF
  const objects: string[] = [];
  const pageCount = pages.length;
  // Obj 1: Catalog, Obj 2: Pages, Obj 3: Font
  const fontObjNum = 3;
  const firstPageObjNum = 4;
  const pageObjNums: number[] = [];
  const contentObjNums: number[] = [];

  for (let i = 0; i < pageCount; i++) {
    pageObjNums.push(firstPageObjNum + i * 2);
    contentObjNums.push(firstPageObjNum + i * 2 + 1);
  }

  objects[1] = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj';
  objects[2] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageCount} >>\nendobj`;
  objects[3] = '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj';

  for (let i = 0; i < pageCount; i++) {
    const pObj = pageObjNums[i];
    const cObj = contentObjNums[i];
    const lines = pages[i];
    const ops: string[] = ['BT', '/F1 11 Tf', '50 760 Td', '15 TL'];
    lines.forEach((ln, idx) => {
      const prefix = idx === 0 ? '' : 'T* ';
      ops.push(`${prefix}(${escapePdfString(ln)}) Tj`);
    });
    ops.push('ET');
    const stream = ops.join('\n');
    objects[pObj] = `${pObj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontObjNum} 0 R >> >> /Contents ${cObj} 0 R >>\nendobj`;
    objects[cObj] = `${cObj} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj`;
  }

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let i = 1; i < objects.length; i++) {
    offsets[i] = pdf.length;
    pdf += `${objects[i]}\n`;
  }
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;

  return new Blob([pdf], { type: 'application/pdf' });
}

export async function cacheGeneratedBlobOffline(
  virtualUrl: string,
  blob: Blob,
  options?: { triggerDeviceSave?: boolean; fileName?: string }
): Promise<{ sizeBytes: number; sizeLabel: string; mimeType: string }> {
  const mimeType = blob.type || 'application/pdf';
  await putIdbFile(virtualUrl, blob, mimeType);
  if (typeof window !== 'undefined' && 'caches' in window) {
    try {
      const cache = await window.caches.open(OFFLINE_CACHE_NAME);
      await cache.put(
        virtualUrl,
        new Response(blob, {
          status: 200,
          headers: { 'Content-Type': mimeType, 'Content-Length': String(blob.size) },
        })
      );
    } catch {
      // ignore Cache API errors
    }
  }
  if (options?.triggerDeviceSave && options.fileName) {
    await triggerDeviceBlobSave(blob, options.fileName);
  }
  return {
    sizeBytes: blob.size,
    sizeLabel: formatBytesLabel(blob.size),
    mimeType,
  };
}

export async function cacheMaterialOffline(pdfUrl: string): Promise<boolean> {
  try {
    await downloadFileWithProgress(pdfUrl);
    return true;
  } catch {
    return false;
  }
}

export async function hasOfflineCachedFile(url: string): Promise<boolean> {
  if (typeof window === 'undefined' || !url) return false;
  const idb = await getIdbFile(url);
  if (idb?.blob) return true;
  if ('caches' in window) {
    try {
      const cache = await window.caches.open(OFFLINE_CACHE_NAME);
      const match = await cache.match(url);
      if (match) return true;
    } catch {
      // ignore
    }
  }
  return false;
}

export async function getOfflineCachedBlob(
  fileUrl: string
): Promise<{ blob: Blob; mimeType: string } | null> {
  if (typeof window === 'undefined' || !fileUrl) return null;
  const idb = await getIdbFile(fileUrl);
  if (idb?.blob && !String(idb.mimeType || idb.blob.type || '').toLowerCase().includes('text/html')) {
    return {
      blob: idb.blob,
      mimeType: idb.mimeType || idb.blob.type || 'application/octet-stream',
    };
  }
  if ('caches' in window) {
    try {
      const cache = await window.caches.open(OFFLINE_CACHE_NAME);
      const match = await cache.match(fileUrl);
      if (match) {
        const blob = await match.blob();
        const mimeType = (blob.type || match.headers.get('content-type') || 'application/octet-stream').toLowerCase();
        if (!mimeType.includes('text/html')) {
          await putIdbFile(fileUrl, blob, mimeType).catch(() => {});
          return { blob, mimeType };
        }
      }
    } catch {
      // fall through
    }
  }
  const localId = extractLocalMaterialId(fileUrl);
  if (isNativeStandalone() && localId) {
    return { blob: generateLocalPdfBlob(localId), mimeType: 'application/pdf' };
  }
  return null;
}

export async function getOfflineCachedBlobUrl(fileUrl: string): Promise<string | null> {
  const cached = await getOfflineCachedBlob(fileUrl);
  return cached ? URL.createObjectURL(cached.blob) : null;
}

export async function removeOfflineCachedFile(fileUrl: string): Promise<void> {
  if (typeof window === 'undefined') return;
  await deleteIdbFile(fileUrl);
  if ('caches' in window) {
    try {
      const cache = await window.caches.open(OFFLINE_CACHE_NAME);
      await cache.delete(fileUrl);
    } catch {
      // ignore
    }
  }
}

export async function getDeviceStoragePermissionStatus(): Promise<'granted' | 'denied' | 'unsupported'> {
  const bridge = getAndroidStorageBridge();
  if (bridge?.getPermissionStatus) {
    try {
      const parsed = JSON.parse(bridge.getPermissionStatus()) as { storage?: string };
      return parsed.storage === 'granted' ? 'granted' : 'denied';
    } catch {
      return 'denied';
    }
  }
  if (typeof navigator === 'undefined' || !navigator.storage?.persisted) {
    return 'unsupported';
  }
  try {
    const persisted = await navigator.storage.persisted();
    return persisted ? 'granted' : 'denied';
  } catch {
    return 'denied';
  }
}

export async function requestPersistentDeviceStorage(): Promise<'granted' | 'denied' | 'unsupported'> {
  const bridge = getAndroidStorageBridge();
  if (bridge?.requestAppPermissions) {
    bridge.requestAppPermissions();
  }
  let webRes: 'granted' | 'denied' | 'unsupported' = 'unsupported';
  if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
    try {
      const already = await navigator.storage.persisted?.();
      if (already) {
        webRes = 'granted';
      } else {
        const granted = await navigator.storage.persist();
        webRes = granted ? 'granted' : 'denied';
      }
    } catch {
      webRes = 'denied';
    }
  }
  if (bridge?.getPermissionStatus) {
    try {
      const parsed = JSON.parse(bridge.getPermissionStatus()) as { storage?: string };
      return parsed.storage === 'granted' ? 'granted' : 'denied';
    } catch {
      return webRes;
    }
  }
  return webRes;
}
