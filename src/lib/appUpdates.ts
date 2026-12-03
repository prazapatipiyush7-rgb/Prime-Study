import { AppUpdateConfig } from '../types';
import { getAuthToken } from './api';
import { isSafeApkDownloadUrl, resolveNativeApkDownloadUrl } from './appVersion';
import { pullBatchContent } from './supabaseBatch';
import { getSupabaseClient } from './supabaseClient';

const SUPABASE_APK_BUCKETS = ['app-updates', 'batch-files', 'public'];

function isStandaloneCapacitorOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } };
  return Boolean(win.Capacitor?.isNativePlatform?.() || window.location.protocol === 'capacitor:');
}

function normalizeRemoteAppUpdateRow(raw: Record<string, unknown> | null | undefined): AppUpdateConfig | null {
  if (!raw) return null;
  const version = String(raw.version ?? raw.latest_version ?? '').trim();
  const apkUrl = String(raw.apk_url ?? raw.apkUrl ?? raw.download_url ?? '').trim();
  const releaseNotes = String(raw.release_notes ?? raw.releaseNotes ?? raw.whats_new ?? '').trim();
  const enablePopup =
    raw.enable_popup === true ||
    raw.enable_popup === 1 ||
    raw.enablePopup === true ||
    String(raw.enable_popup ?? '').toLowerCase() === 'true';
  const forceUpdate =
    raw.force_update === true ||
    raw.force_update === 1 ||
    raw.forceUpdate === true ||
    String(raw.force_update ?? '').toLowerCase() === 'true';
  const updatedAt = String(raw.updated_at ?? raw.updatedAt ?? raw.created_at ?? new Date().toISOString());

  if (!version && !apkUrl) return null;
  return {
    id: String(raw.id || 'latest'),
    version,
    release_notes: releaseNotes,
    apk_url: isSafeApkDownloadUrl(apkUrl) ? apkUrl : '',
    enable_popup: Boolean(enablePopup),
    force_update: Boolean(forceUpdate),
    updated_at: updatedAt,
  };
}

export async function fetchLatestAppUpdate(options?: {
  forceRefresh?: boolean;
}): Promise<{ update: AppUpdateConfig | null; source: 'supabase_table' | 'supabase_cloud' | 'server' | 'none' }> {
  const client = getSupabaseClient();
  if (client) {
    try {
      const { data, error } = await client
        .from('app_updates')
        .select('*')
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!error && data) {
        const normalized = normalizeRemoteAppUpdateRow(data as Record<string, unknown>);
        if (normalized) {
          return { update: normalized, source: 'supabase_table' };
        }
      }
    } catch {
      // Fall back to batch cloud metadata / server endpoint if app_updates table isn't created yet
    }
  }

  try {
    const cloud = await pullBatchContent(Boolean(options?.forceRefresh));
    const metaRow = (cloud.notifications || []).find(
      (n) => n.type === 'entity_meta_sync' && (n.target_id === 'app_update_latest' || n.id === 'meta_app_update_latest')
    );
    if (metaRow?.message) {
      const parsed = JSON.parse(metaRow.message) as Record<string, unknown>;
      const normalized = normalizeRemoteAppUpdateRow(parsed);
      if (normalized) {
        return { update: normalized, source: 'supabase_cloud' };
      }
    }
  } catch {
    // ignore and check API fallback
  }

  try {
    const token = getAuthToken();
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch('/api/app-update', { credentials: 'include', headers });
    if (res.ok) {
      const json = (await res.json()) as { update?: Record<string, unknown> | null };
      const normalized = normalizeRemoteAppUpdateRow(json.update);
      if (normalized) {
        return { update: normalized, source: 'server' };
      }
    }
  } catch {
    // ignore offline error
  }

  return { update: null, source: 'none' };
}

export async function saveAppUpdateDirectToSupabaseTable(config: {
  version: string;
  releaseNotes: string;
  apkUrl: string;
  enablePopup: boolean;
  forceUpdate: boolean;
}): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  try {
    const nowIso = new Date().toISOString();
    const { error } = await client.from('app_updates').upsert(
      {
        id: 'latest',
        version: config.version.trim(),
        release_notes: config.releaseNotes.trim(),
        apk_url: config.apkUrl.trim(),
        enable_popup: config.enablePopup,
        force_update: config.forceUpdate,
        updated_at: nowIso,
      },
      { onConflict: 'id' }
    );
    return !error;
  } catch {
    return false;
  }
}

export async function deleteAppUpdateDirectFromSupabaseTable(): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  try {
    const { error } = await client.from('app_updates').delete().neq('id', '__nonexistent__');
    return !error;
  } catch {
    return false;
  }
}

export async function uploadApkToSupabaseStorageOrServer(
  file: File
): Promise<{ publicUrl: string; storageLabel: string }> {
  const lower = file.name.toLowerCase();
  if (!lower.endsWith('.apk') && file.type !== 'application/vnd.android.package-archive') {
    throw new Error('Please select a valid .apk file.');
  }

  const safeOriginal = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.apk$/i, '') || 'prime_study';
  const objectPath = `apks/${safeOriginal}_${Date.now()}.apk`;

  // 1. Try direct upload to a public Supabase Storage bucket
  const client = getSupabaseClient();
  if (client) {
    for (const bucket of SUPABASE_APK_BUCKETS) {
      try {
        const { error } = await client.storage.from(bucket).upload(objectPath, file, {
          cacheControl: '3600',
          contentType: 'application/vnd.android.package-archive',
          upsert: true,
        });
        if (!error) {
          const { data } = client.storage.from(bucket).getPublicUrl(objectPath);
          if (data?.publicUrl) {
            return {
              publicUrl: resolveNativeApkDownloadUrl(data.publicUrl) || data.publicUrl,
              storageLabel: `Supabase Storage (${bucket})`,
            };
          }
        }
      } catch {
        // try next bucket or server route
      }
    }
  }

  if (isStandaloneCapacitorOrigin()) {
    throw new Error(
      'Direct Supabase Storage upload could not write to "app-updates" bucket. Create a public "app-updates" bucket in Supabase Storage (with upload policy) or upload from the web Admin Portal / paste a direct HTTPS .apk link below.'
    );
  }

  // 2. Fallback to authenticated Admin Server Upload (handles up to 100 MB APKs & server-side Supabase Storage upload)
  const token = getAuthToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/vnd.android.package-archive',
    'X-Requested-With': 'PRIME-STUDY-APP',
    'X-Apk-Filename': `${safeOriginal}.apk`,
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch('/api/admin/app-update/upload-apk', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: file,
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? ((await res.json().catch(() => ({}))) as {
        error?: string;
        publicUrl?: string;
        storageLabel?: string;
        code?: string;
      })
    : {};

  if (!res.ok || !data.publicUrl) {
    if (res.status === 401 || data.code === 'ADMIN_CLOUD_SESSION_EXPIRED') {
      window.dispatchEvent(new CustomEvent('prime-study-admin-reverify'));
    }
    throw new Error(data.error || `APK upload failed (HTTP ${res.status}).`);
  }

  return {
    publicUrl: resolveNativeApkDownloadUrl(data.publicUrl) || data.publicUrl,
    storageLabel: data.storageLabel || 'Cloud Server Storage',
  };
}
