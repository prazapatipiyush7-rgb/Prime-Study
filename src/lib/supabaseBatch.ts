export type BatchEntityType = 'course' | 'material' | 'live_class' | 'test' | 'notification';

export interface CloudCourseRow {
  id: string;
  title: string;
  class_name: string;
  academic_session: string;
  description: string;
  banner_url: string;
  logo_url: string;
  price_label: string;
  access_key?: string;
  is_active?: number | boolean;
  created_at?: string;
  updated_at?: string;
}

export interface CloudMaterialRow {
  id: string;
  course_id: string;
  category: string;
  subject: string;
  title: string;
  description: string;
  teacher_name: string;
  file_url: string;
  video_url: string;
  thumbnail_url: string;
  duration_seconds: number;
  file_size_label: string;
  chapter_number: number;
  content_body: string;
  created_at: string;
}

export interface CloudLiveClassRow {
  id: string;
  course_id: string;
  title: string;
  subject: string;
  teacher_name: string;
  thumbnail_url: string;
  scheduled_start: string;
  scheduled_end: string;
  status_override: string;
  meeting_url: string;
  recording_url: string;
  duration_label: string;
  created_at: string;
}

export interface CloudTestRow {
  id: string;
  course_id: string;
  title: string;
  subject: string;
  description: string;
  thumbnail_url?: string;
  duration_minutes: number;
  total_marks: number;
  scheduled_date: string;
  questions_json: string;
  is_published: number | boolean;
  created_at: string;
}

export interface CloudNotificationRow {
  id: string;
  user_id: string | null;
  type: string;
  title: string;
  message: string;
  thumbnail_url?: string;
  target_screen: string;
  target_id: string;
  created_at: string;
}

export interface CloudFolderRow {
  id: string;
  course_id: string;
  category: string;
  parent_folder_id?: string;
  title: string;
  created_at: string;
}

export interface BatchPullPayload {
  courses: CloudCourseRow[];
  materials: CloudMaterialRow[];
  liveClasses: CloudLiveClassRow[];
  tests: CloudTestRow[];
  notifications: CloudNotificationRow[];
  folders: CloudFolderRow[];
}

interface BatchApiResponse {
  ok?: boolean;
  error?: string;
  message?: string;
  details?: string;
  hint?: string;
  publicUrl?: string;
  courses?: CloudCourseRow[];
  materials?: CloudMaterialRow[];
  liveClasses?: CloudLiveClassRow[];
  tests?: CloudTestRow[];
  notifications?: CloudNotificationRow[];
  folders?: CloudFolderRow[];
}

const DEFAULT_SUPABASE_BATCH_API_URL =
  'https://hpcjpczhqjsmygjuexzq.supabase.co/functions/v1/batch-api';

function readEnvString(...names: string[]): string {
  const procEnv =
    typeof process !== 'undefined' && process.env ? (process.env as Record<string, string | undefined>) : undefined;
  const metaEnv =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env as Record<string, string | undefined>)
      : undefined;

  for (const name of names) {
    const val = (procEnv?.[name] ?? metaEnv?.[name] ?? '').trim().replace(/^["']|["']$/g, '');
    if (val) return val;
  }
  return '';
}

export const SUPABASE_BATCH_API_URL = (() => {
  const raw = readEnvString('SUPABASE_BATCH_API_URL', 'VITE_SUPABASE_BATCH_API_URL');
  if (raw) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'https:' && parsed.pathname.includes('/functions/v1/')) {
        return parsed.toString();
      }
    } catch {
      // ignore invalid URL override
    }
  }
  return DEFAULT_SUPABASE_BATCH_API_URL;
})();

function resolveSupabasePublicKey(): string {
  const candidates = [
    readEnvString('VITE_SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_PUBLISHABLE_KEY'),
    readEnvString('VITE_SUPABASE_ANON_KEY', 'SUPABASE_ANON_KEY'),
  ].filter(Boolean);
  return candidates.find((k) => k.startsWith('sb_publishable_')) || candidates[0] || '';
}

async function callBatchApi(
  payload: Record<string, unknown>,
  options: { adminPasscode?: string; timeoutMs?: number } = {}
): Promise<BatchApiResponse> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 15000);
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    const publicKey = resolveSupabasePublicKey();
    if (publicKey) {
      headers.apikey = publicKey;
      if (publicKey.startsWith('eyJ')) {
        headers.Authorization = `Bearer ${publicKey}`;
      }
    }
    if (options.adminPasscode) {
      headers['x-admin-passcode'] = options.adminPasscode;
    }

    const response = await fetch(SUPABASE_BATCH_API_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const rawText = await response.text();
    let parsed: BatchApiResponse = {};
    try {
      parsed = JSON.parse(rawText) as BatchApiResponse;
    } catch {
      throw new Error(`Supabase sync returned an invalid response (HTTP ${response.status}).`);
    }

    if (!response.ok || parsed.ok === false) {
      if (response.status === 413) {
        throw new Error(
          'Uploaded file is too large for direct cloud upload (max ~4 MB). Please paste a direct File/Video URL instead.'
        );
      }
      const errMsg = [parsed.error, parsed.message, parsed.details, parsed.hint]
        .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
        .join(' — ');
      throw new Error(errMsg || `Supabase request failed (HTTP ${response.status}).`);
    }

    return parsed;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Supabase request timed out. Please check your internet connection.');
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

let cachedPull: { data: BatchPullPayload; timestamp: number } | null = null;
let inflightPull: Promise<BatchPullPayload> | null = null;
const PULL_CACHE_TTL_MS = 1000;

export function invalidateBatchPullCache(): void {
  cachedPull = null;
  inflightPull = null;
}

export async function pullBatchContent(forceRefresh = false): Promise<BatchPullPayload> {
  const now = Date.now();
  if (!forceRefresh && cachedPull && now - cachedPull.timestamp < PULL_CACHE_TTL_MS) {
    return cachedPull.data;
  }
  if (inflightPull) {
    return inflightPull;
  }

  const run = (async (): Promise<BatchPullPayload> => {
    const res = await callBatchApi({ action: 'pull' }, { timeoutMs: 15000 });
    const data: BatchPullPayload = {
      courses: Array.isArray(res.courses) ? res.courses : [],
      materials: Array.isArray(res.materials) ? res.materials : [],
      liveClasses: Array.isArray(res.liveClasses) ? res.liveClasses : [],
      tests: Array.isArray(res.tests) ? res.tests : [],
      notifications: Array.isArray(res.notifications) ? res.notifications : [],
      folders: Array.isArray(res.folders) ? res.folders : [],
    };
    cachedPull = { data, timestamp: Date.now() };
    return data;
  })();

  inflightPull = run;
  try {
    return await run;
  } finally {
    if (inflightPull === run) {
      inflightPull = null;
    }
  }
}

export async function verifyBatchAdminPasscode(passcode: string): Promise<void> {
  const trimmed = String(passcode || '').trim();
  if (!trimmed) {
    throw new Error('Server Admin Passcode is required.');
  }
  await callBatchApi({ action: 'verify_admin', passcode: trimmed }, { adminPasscode: trimmed, timeoutMs: 10000 });
}

export async function upsertBatchEntity(
  passcode: string,
  entity: BatchEntityType,
  record: Record<string, unknown>
): Promise<void> {
  const sanitizedRecord =
    entity === 'notification' && 'thumbnail_url' in record
      ? (({ thumbnail_url: _omitted, ...rest }) => rest)(record)
      : entity === 'material'
        ? {
            id: record.id,
            course_id: record.course_id,
            category: record.category,
            subject: record.subject,
            title: record.title,
            description: record.description,
            teacher_name: record.teacher_name,
            file_url: record.file_url,
            video_url: record.video_url,
            thumbnail_url: record.thumbnail_url,
            duration_seconds: record.duration_seconds,
            file_size_label: record.file_size_label,
            chapter_number: record.chapter_number,
            content_body: record.content_body,
            created_at: record.created_at,
          }
        : entity === 'test'
          ? {
              id: record.id,
              course_id: record.course_id,
              title: record.title,
              subject: record.subject,
              description: record.description,
              duration_minutes: record.duration_minutes,
              total_marks: record.total_marks,
              scheduled_date: record.scheduled_date,
              questions_json: record.questions_json,
              is_published: record.is_published,
              created_at: record.created_at,
            }
          : record;
  await callBatchApi(
    {
      action: 'upsert',
      entity,
      record: sanitizedRecord,
    },
    { adminPasscode: passcode, timeoutMs: 15000 }
  );
  invalidateBatchPullCache();
}

export async function deleteBatchEntity(passcode: string, entity: BatchEntityType, id: string): Promise<void> {
  await callBatchApi(
    {
      action: 'delete',
      entity,
      id,
    },
    { adminPasscode: passcode, timeoutMs: 12000 }
  );
  invalidateBatchPullCache();
}

const MAX_CLOUD_ASSET_BYTES = 50 * 1024 * 1024;
const DIRECT_BATCH_API_SAFE_BYTES = 4.2 * 1024 * 1024;

function resolveSupabaseOriginUrl(): string {
  try {
    const u = new URL(SUPABASE_BATCH_API_URL);
    return u.origin;
  } catch {
    return 'https://hpcjpczhqjsmygjuexzq.supabase.co';
  }
}

function parseDataUrlAsset(
  dataUrl: string,
  baseFilename: string,
  originalFilename?: string
): {
  contentType: string;
  cleanBase64: string;
  sizeBytes: number;
  targetFilename: string;
} {
  const match = dataUrl.match(/^data:([^;,]*)?(?:;[^,]*)?;base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) {
    throw new Error('Invalid uploaded file format.');
  }
  const contentType = (match[1] || 'application/octet-stream').trim().toLowerCase();
  const cleanBase64 = match[2].replace(/\s+/g, '');
  const padding = cleanBase64.endsWith('==') ? 2 : cleanBase64.endsWith('=') ? 1 : 0;
  const sizeBytes = Math.max(0, Math.floor((cleanBase64.length * 3) / 4) - padding);

  const extMap: Record<string, string> = {
    'application/pdf': 'pdf',
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'video/quicktime': 'mov',
    'video/x-m4v': 'm4v',
    'video/ogg': 'ogg',
    'video/x-matroska': 'mkv',
    'text/plain': 'txt',
    'text/csv': 'csv',
    'application/zip': 'zip',
    'application/x-zip-compressed': 'zip',
    'application/msword': 'doc',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
    'application/vnd.ms-powerpoint': 'ppt',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
    'application/vnd.ms-excel': 'xls',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
    'application/vnd.android.package-archive': 'apk',
  };
  const origExtMatch = originalFilename?.trim().match(/\.([a-zA-Z0-9]{1,8})$/);
  const origExt = origExtMatch ? origExtMatch[1].toLowerCase() : '';
  const mimeSub = contentType.split('/')[1]?.replace(/[^a-zA-Z0-9]/g, '') || '';
  const ext = extMap[contentType] || origExt || (mimeSub && mimeSub !== 'octetstream' ? mimeSub : 'bin');
  const safeBase = baseFilename.replace(/[^a-zA-Z0-9_-]/g, '_') || 'asset';
  return {
    contentType,
    cleanBase64,
    sizeBytes,
    targetFilename: `${safeBase}_${Date.now()}.${ext}`,
  };
}

function decodeBase64ToBytes(cleanBase64: string): Uint8Array<ArrayBuffer> {
  const binaryStr =
    typeof atob === 'function'
      ? atob(cleanBase64)
      : Buffer.from(cleanBase64, 'base64').toString('binary');
  const buf = new ArrayBuffer(binaryStr.length);
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < binaryStr.length; i += 1) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  return bytes;
}

export async function uploadBatchFile(
  passcode: string,
  dataUrl: string,
  baseFilename: string,
  originalFilename?: string
): Promise<{ publicUrl: string; sizeBytes: number; contentType: string }> {
  const { contentType, cleanBase64, sizeBytes, targetFilename } = parseDataUrlAsset(
    dataUrl,
    baseFilename,
    originalFilename
  );

  if (sizeBytes > DIRECT_BATCH_API_SAFE_BYTES) {
    throw new Error('File exceeds single edge upload payload; using large-file storage upload.');
  }

  const res = await callBatchApi(
    {
      action: 'upload_file',
      filename: targetFilename,
      contentType,
      base64: cleanBase64,
    },
    { adminPasscode: passcode, timeoutMs: 30000 }
  );

  if (!res.publicUrl) {
    throw new Error('Cloud storage did not return a public file URL.');
  }

  return { publicUrl: res.publicUrl, sizeBytes, contentType };
}

export async function uploadLargeBatchAsset(
  passcode: string,
  dataUrl: string,
  baseFilename: string,
  originalFilename?: string,
  fallbackServerOrigin?: string
): Promise<{ publicUrl: string; sizeBytes: number; contentType: string }> {
  const { contentType, cleanBase64, sizeBytes, targetFilename } = parseDataUrlAsset(
    dataUrl,
    baseFilename,
    originalFilename
  );

  if (sizeBytes > MAX_CLOUD_ASSET_BYTES) {
    throw new Error('Uploaded file exceeds the 50 MB limit. Please compress it or paste a direct URL.');
  }

  if (sizeBytes <= DIRECT_BATCH_API_SAFE_BYTES && passcode) {
    try {
      return await uploadBatchFile(passcode, dataUrl, baseFilename, originalFilename);
    } catch {
      // fall through to Supabase Storage / binary server upload
    }
  }

  const fileBytes = decodeBase64ToBytes(cleanBase64);
  const supabaseOrigin = resolveSupabaseOriginUrl();
  const publicKey = resolveSupabasePublicKey();
  const objectPath = `materials/${targetFilename}`;

  if (publicKey) {
    const candidateBuckets = ['batch-files', 'public', 'app-updates'];
    for (const bucket of candidateBuckets) {
      try {
        const storageHeaders: Record<string, string> = {
          apikey: publicKey,
          'Content-Type': contentType,
          'x-upsert': 'true',
        };
        if (publicKey.startsWith('eyJ')) {
          storageHeaders.Authorization = `Bearer ${publicKey}`;
        }
        const uploadRes = await fetch(
          `${supabaseOrigin}/storage/v1/object/${bucket}/${objectPath}`,
          {
            method: 'POST',
            headers: storageHeaders,
            body: fileBytes,
          }
        );
        if (uploadRes.ok) {
          return {
            publicUrl: `${supabaseOrigin}/storage/v1/object/public/${bucket}/${objectPath}`,
            sizeBytes,
            contentType,
          };
        }
      } catch {
        // try next bucket
      }
    }
  }

  if (fallbackServerOrigin) {
    const serverHeaders: Record<string, string> = {
      'Content-Type': contentType,
      'X-File-Name': targetFilename,
    };
    if (passcode) {
      serverHeaders['X-Admin-Passcode'] = passcode;
    }
    const serverRes = await fetch(`${fallbackServerOrigin.replace(/\/+$/, '')}/api/admin/upload-file`, {
      method: 'POST',
      headers: serverHeaders,
      body: fileBytes,
    });
    const parsed = (await serverRes.json().catch(() => ({}))) as { publicUrl?: string; error?: string };
    if (serverRes.ok && parsed.publicUrl) {
      return { publicUrl: parsed.publicUrl, sizeBytes, contentType };
    }
    if (parsed.error) {
      throw new Error(parsed.error);
    }
  }

  throw new Error(
    'Unable to upload file over 4.5 MB to cloud storage. Check that the public server is online or paste a direct file URL.'
  );
}
