import { getAuthToken } from './api';
import { isNativeStandalone } from './localBackend';
import { loadCloudAdminPasscode } from './persistentSession';
import { probePublicBackendServer, resolveRemoteServerOrigin } from './remoteOrigin';
import { uploadBatchFile } from './supabaseBatch';
import { getSupabaseClient } from './supabaseClient';

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const DIRECT_EDGE_SAFE_BYTES = 3.6 * 1024 * 1024;
const CHUNK_SIZE_BYTES = 4 * 1024 * 1024;
const STORAGE_CANDIDATE_BUCKETS = ['batch-files', 'public', 'app-updates'] as const;

export interface AdminUploadResult {
  publicUrl: string;
  sizeBytes: number;
  contentType: string;
  fileSizeLabel: string;
}

function inferContentTypeFromFile(file: File): string {
  const raw = (file.type || '').trim().toLowerCase();
  if (raw) return raw;
  const extMatch = file.name.trim().match(/\.([a-zA-Z0-9]{1,8})$/);
  const ext = extMatch ? extMatch[1].toLowerCase() : '';
  const map: Record<string, string> = {
    pdf: 'application/pdf',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    mp4: 'video/mp4',
    webm: 'video/webm',
    mov: 'video/quicktime',
    m4v: 'video/x-m4v',
    mkv: 'video/x-matroska',
    m3u8: 'application/vnd.apple.mpegurl',
    txt: 'text/plain',
    csv: 'text/csv',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ppt: 'application/vnd.ms-powerpoint',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    zip: 'application/zip',
  };
  return map[ext] || 'application/octet-stream';
}

function buildFileSizeLabel(sizeBytes: number, contentType: string, filename: string): string {
  const isVideo =
    contentType.startsWith('video/') || /\.(mp4|webm|mov|m4v|mkv|m3u8)(\?|$)/i.test(filename);
  const mb = Math.max(0.1, Number((sizeBytes / (1024 * 1024)).toFixed(1)));
  return `${mb} MB ${isVideo ? 'Video' : 'File'}`;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Unable to read selected file.'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('Unable to read selected file.'));
    reader.readAsDataURL(file);
  });
}

export async function uploadAdminFileWithChunkFallback(
  file: File,
  options?: {
    onProgress?: (pct: number) => void;
  }
): Promise<AdminUploadResult> {
  if (!file || file.size === 0) {
    throw new Error('Selected file is empty.');
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('Uploaded file must be under 50 MB.');
  }

  const contentType = inferContentTypeFromFile(file);
  const fileSizeLabel = buildFileSizeLabel(file.size, contentType, file.name);
  const safeBase = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'asset';
  const objectPath = `materials/${Date.now()}_${Math.random().toString(36).slice(2, 6)}_${safeBase}`;

  options?.onProgress?.(10);

  // 1. Direct Supabase Storage upload (bypasses server proxy payload limits completely)
  const client = getSupabaseClient();
  if (client) {
    for (const bucket of STORAGE_CANDIDATE_BUCKETS) {
      try {
        const { error } = await client.storage.from(bucket).upload(objectPath, file, {
          cacheControl: '3600',
          contentType,
          upsert: true,
        });
        if (!error) {
          const { data } = client.storage.from(bucket).getPublicUrl(objectPath);
          if (data?.publicUrl) {
            options?.onProgress?.(100);
            return {
              publicUrl: data.publicUrl,
              sizeBytes: file.size,
              contentType,
              fileSizeLabel,
            };
          }
        }
      } catch {
        // try next bucket or fallback route
      }
    }
  }

  // 2. Supabase Edge Function upload for smaller files (<= 3.6 MB binary) when admin passcode is verified
  const cloudPasscode = await loadCloudAdminPasscode().catch(() => '');
  if (cloudPasscode && file.size <= DIRECT_EDGE_SAFE_BYTES) {
    try {
      options?.onProgress?.(35);
      const dataUrl = await readFileAsDataUrl(file);
      const uploaded = await uploadBatchFile(cloudPasscode, dataUrl, safeBase, file.name);
      options?.onProgress?.(100);
      return {
        publicUrl: uploaded.publicUrl,
        sizeBytes: uploaded.sizeBytes || file.size,
        contentType: uploaded.contentType || contentType,
        fileSizeLabel,
      };
    } catch {
      // fall through to chunked binary upload
    }
  }

  // 3. Chunked binary upload (4 MB chunks) to /api/admin/upload-chunk (never hits 32 MB proxy 413 limits)
  const nativeMode = isNativeStandalone();
  let uploadUrl = '/api/admin/upload-chunk';
  let credentialsMode: RequestCredentials = 'include';
  if (nativeMode) {
    const publicOrigin = (await probePublicBackendServer().catch(() => null)) || resolveRemoteServerOrigin();
    uploadUrl = `${publicOrigin}/api/admin/upload-chunk`;
    credentialsMode = 'omit';
  }

  const token = getAuthToken();
  if (nativeMode && !cloudPasscode && (!token || token.startsWith('mem_'))) {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('prime-study-admin-reverify'));
    }
    throw new Error('Admin session expired. Please verify your Server Admin Passcode to continue.');
  }

  const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE_BYTES));
  const uploadId = `up_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

  for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex += 1) {
    const start = chunkIndex * CHUNK_SIZE_BYTES;
    const end = Math.min(file.size, start + CHUNK_SIZE_BYTES);
    const slice = file.slice(start, end);

    const headers: Record<string, string> = {
      'Content-Type': 'application/octet-stream',
      'X-Requested-With': 'PRIME-STUDY-APP',
      'X-Upload-Id': uploadId,
      'X-Chunk-Index': String(chunkIndex),
      'X-Total-Chunks': String(totalChunks),
      'X-File-Name': encodeURIComponent(file.name),
      'X-File-Mime': contentType,
    };
    if (token && !token.startsWith('mem_')) {
      headers.Authorization = `Bearer ${token}`;
    }
    if (cloudPasscode) {
      headers['X-Admin-Passcode'] = cloudPasscode;
    }

    let res: Response;
    try {
      res = await fetch(uploadUrl, {
        method: 'POST',
        credentials: credentialsMode,
        headers,
        body: slice,
      });
    } catch {
      throw new Error(
        'Network error while uploading file chunk. Check your internet connection and retry.'
      );
    }

    const resType = res.headers.get('content-type') || '';
    const parsed = resType.includes('application/json')
      ? ((await res.json().catch(() => ({}))) as {
          success?: boolean;
          done?: boolean;
          publicUrl?: string;
          sizeBytes?: number;
          contentType?: string;
          error?: string;
          code?: string;
        })
      : {};

    if (!res.ok) {
      if ((res.status === 401 || parsed.code === 'ADMIN_CLOUD_SESSION_EXPIRED') && typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('prime-study-admin-reverify', {
            detail: {
              message: parsed.error || 'Admin session expired. Please verify your Server Admin Passcode to continue.',
            },
          })
        );
      }
      throw new Error(parsed.error || `File upload failed (HTTP ${res.status}).`);
    }

    const pct = Math.min(99, Math.round(((chunkIndex + 1) / totalChunks) * 100));
    options?.onProgress?.(pct);

    if (chunkIndex === totalChunks - 1) {
      if (!parsed.publicUrl) {
        throw new Error('Server did not return a file URL after upload completed.');
      }
      options?.onProgress?.(100);
      return {
        publicUrl: parsed.publicUrl,
        sizeBytes: parsed.sizeBytes || file.size,
        contentType: parsed.contentType || contentType,
        fileSizeLabel,
      };
    }
  }

  throw new Error('Unable to complete file upload.');
}
