import type { UiBundleConfig } from '../types.ts';
import { pullBatchContent } from './supabaseBatch.ts';

function isSafeHttpsUrl(raw: string): boolean {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function normalizeUiBundleRecord(raw: Record<string, unknown> | null | undefined): UiBundleConfig | null {
  if (!raw) return null;
  const version = String(raw.version ?? '').trim();
  const bundleUrl = String(raw.bundle_url ?? raw.bundleUrl ?? '').trim();
  const formatRaw = String(raw.bundle_format ?? raw.bundleFormat ?? 'zip').trim().toLowerCase();
  const bundleFormat: 'zip' | 'json' = formatRaw === 'json' ? 'json' : 'zip';
  const sha256 = String(raw.sha256 ?? '').trim();
  const sizeBytes = Number(raw.size_bytes ?? raw.sizeBytes ?? 0) || 0;
  const notes = String(raw.notes ?? raw.release_notes ?? '').trim();
  const publishedAt = String(raw.published_at ?? raw.publishedAt ?? raw.updated_at ?? new Date().toISOString());

  if (!version || !bundleUrl || !isSafeHttpsUrl(bundleUrl)) {
    return null;
  }

  return {
    id: String(raw.id || 'latest'),
    version,
    bundle_url: bundleUrl,
    bundle_format: bundleFormat,
    sha256,
    size_bytes: sizeBytes,
    notes,
    published_at: publishedAt,
  };
}

export async function fetchLatestUiBundleFromSupabase(forceRefresh = false): Promise<UiBundleConfig | null> {
  try {
    const cloud = await pullBatchContent(forceRefresh);
    const metaRow = (cloud.notifications || []).find(
      (n) =>
        n.type === 'entity_meta_sync' &&
        (n.target_id === 'ui_bundle_latest' || n.id === 'meta_ui_bundle_latest')
    );
    if (!metaRow?.message) return null;
    const parsed = JSON.parse(metaRow.message) as Record<string, unknown>;
    return normalizeUiBundleRecord(parsed);
  } catch {
    return null;
  }
}
