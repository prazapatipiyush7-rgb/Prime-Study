import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { db } from './db.ts';
import { createZipBuffer, type ZipEntryInput } from './zip.ts';
import {
  deleteBatchEntity,
  invalidateBatchPullCache,
  pullBatchContent,
  uploadBatchFile,
  upsertBatchEntity,
} from '../src/lib/supabaseBatch.ts';
import {
  SUPABASE_PROJECT_URL,
  deleteEntityMetaDirectFromSupabase,
  getSupabasePublicAnonKey,
  syncEntityMetaDirectToSupabase,
} from '../src/lib/supabaseClient.ts';
import { normalizeUiBundleRecord } from '../src/lib/uiBundle.ts';
import type { UiBundleConfig } from '../src/types.ts';

const execFileAsync = promisify(execFile);

const SETTINGS_KEY = 'live_ui_bundle_json';
const LAST_SYNCED_SHA_KEY = 'live_ui_bundle_last_sha256';
const META_ID = 'meta_ui_bundle_latest';
const TARGET_ID = 'ui_bundle_latest';
const MAX_IMAGE_ASSET_BYTES = 1.5 * 1024 * 1024;
const MAX_NON_CORE_IMAGE_TOTAL_BYTES = 3.2 * 1024 * 1024;

function isDebugScreenshotOrExcludedAsset(relName: string): boolean {
  const base = path.basename(relName);
  return (
    /^Screenshot_.*\.jpg$/i.test(base) ||
    /^IMG_20261204_.*\.jpg$/i.test(base) ||
    /^IMG_20261130_.*\.jpg$/i.test(base) ||
    /^Untitled_document__.*\.pdf$/i.test(base)
  );
}

function walkUiFilesRecursive(baseDir: string, currentDir: string, out: Array<{ rel: string; full: string; size: number; isCore: boolean }>): void {
  if (!fs.existsSync(currentDir) || !fs.statSync(currentDir).isDirectory()) return;
  for (const name of fs.readdirSync(currentDir)) {
    const full = path.join(currentDir, name);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      walkUiFilesRecursive(baseDir, full, out);
      continue;
    }
    if (!stat.isFile()) continue;
    const rel = path.relative(baseDir, full).replace(/\\/g, '/');
    if (isDebugScreenshotOrExcludedAsset(rel)) continue;
    const isCore = /\.(js|css|svg|json|woff2?)$/i.test(name);
    const isImage = /\.(png|jpe?g|webp)$/i.test(name);
    if (!isCore && !isImage) continue;
    if (!isCore && stat.size > MAX_IMAGE_ASSET_BYTES) continue;
    out.push({ rel, full, size: stat.size, isCore });
  }
}

function collectUiBundleEntries(distDir: string): ZipEntryInput[] {
  const indexHtmlPath = path.join(distDir, 'index.html');
  if (!fs.existsSync(indexHtmlPath)) {
    throw new Error('Compiled UI build (dist/index.html) not found. Run npm run build first.');
  }

  const entries: ZipEntryInput[] = [];
  let imageBytes = 0;

  const rootFiles = ['index.html', 'offline.html', 'manifest.webmanifest', 'manifest.json', 'sw-push.js'];
  for (const rel of rootFiles) {
    const full = path.join(distDir, rel);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      entries.push({ name: rel, content: fs.readFileSync(full) });
    }
  }

  const assetCandidates: Array<{ rel: string; full: string; size: number; isCore: boolean }> = [];
  walkUiFilesRecursive(distDir, path.join(distDir, 'assets'), assetCandidates);
  walkUiFilesRecursive(distDir, path.join(distDir, 'src', 'assets'), assetCandidates);

  // Prioritize core code bundles (js/css/svg/json/woff2) unconditionally before images
  assetCandidates.sort((a, b) => {
    if (a.isCore !== b.isCore) return a.isCore ? -1 : 1;
    return a.rel.localeCompare(b.rel);
  });

  for (const item of assetCandidates) {
    if (!item.isCore) {
      if (imageBytes + item.size > MAX_NON_CORE_IMAGE_TOTAL_BYTES) continue;
      imageBytes += item.size;
    }
    entries.push({ name: item.rel, content: fs.readFileSync(item.full) });
  }

  if (!entries.some((e) => e.name.startsWith('assets/') && e.name.endsWith('.js'))) {
    throw new Error('Compiled UI JS bundle missing in dist/assets.');
  }

  entries.sort((a, b) => a.name.localeCompare(b.name));
  return entries;
}

export function readLocalUiBundleConfig(): UiBundleConfig | null {
  try {
    const row = db
      .prepare('SELECT value FROM app_settings WHERE key = ?')
      .get(SETTINGS_KEY) as { value?: string } | undefined;
    if (!row?.value) return null;
    const parsed = JSON.parse(row.value) as Record<string, unknown>;
    return normalizeUiBundleRecord(parsed);
  } catch {
    return null;
  }
}

export function writeLocalUiBundleConfig(config: UiBundleConfig | null): void {
  try {
    if (!config) {
      db.prepare('DELETE FROM app_settings WHERE key = ?').run(SETTINGS_KEY);
      return;
    }
    db.prepare(
      `INSERT INTO app_settings (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(SETTINGS_KEY, JSON.stringify(config), new Date().toISOString());
  } catch {
    // ignore SQLite write failure
  }
}

export async function getLatestUiBundleConfig(forceRefresh = false): Promise<UiBundleConfig | null> {
  try {
    const cloud = await pullBatchContent(forceRefresh);
    const metaRow = (cloud.notifications || []).find(
      (n) => n.type === 'entity_meta_sync' && (n.target_id === TARGET_ID || n.id === META_ID)
    );
    if (metaRow?.message) {
      const parsed = JSON.parse(metaRow.message) as Record<string, unknown>;
      const normalized = normalizeUiBundleRecord(parsed);
      if (normalized) {
        writeLocalUiBundleConfig(normalized);
        return normalized;
      }
    }
  } catch {
    // fall back to local cache
  }
  return readLocalUiBundleConfig();
}

export async function publishCurrentDistUiToSupabase(options: {
  cloudPasscode: string;
  version?: string;
  notes?: string;
  distDir?: string;
}): Promise<{ bundle: UiBundleConfig; savedToCloudSync: boolean; storageLabel: string }> {
  const distDir = options.distDir || path.resolve(process.cwd(), 'dist');
  const entries = collectUiBundleEntries(distDir);
  const zipBuf = createZipBuffer(entries);
  return publishUiZipBufferToSupabase({
    cloudPasscode: options.cloudPasscode,
    version: options.version,
    notes: options.notes,
    zipBuf,
    entries,
  });
}

export async function publishUiZipBufferToSupabase(options: {
  cloudPasscode: string;
  version?: string;
  notes?: string;
  zipBuf?: Buffer;
  entries?: ZipEntryInput[];
  bundleUrl?: string;
  sha256?: string;
  sizeBytes?: number;
}): Promise<{ bundle: UiBundleConfig; savedToCloudSync: boolean; storageLabel: string }> {
  const now = new Date();
  const autoVersion = `${now.getUTCFullYear()}.${String(now.getUTCMonth() + 1).padStart(2, '0')}.${String(now.getUTCDate()).padStart(2, '0')}.${String(now.getUTCHours()).padStart(2, '0')}${String(now.getUTCMinutes()).padStart(2, '0')}${String(now.getUTCSeconds()).padStart(2, '0')}`;
  const version = String(options.version || autoVersion).trim().slice(0, 48) || autoVersion;
  const notes = String(options.notes || 'Live UI update synced via Supabase').trim().slice(0, 500);
  const publishedAt = now.toISOString();

  const passcode = String(options.cloudPasscode || '').trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const storageKey = serviceKey || getSupabasePublicAnonKey();

  let bundleUrl = String(options.bundleUrl || '').trim();
  let bundleFormat: 'zip' | 'json' = 'zip';
  let storageLabel = bundleUrl ? 'Direct UI Bundle URL' : '';
  const zipBuf = options.zipBuf;
  let finalSha256 = String(options.sha256 || '').trim() || (zipBuf ? crypto.createHash('sha256').update(zipBuf).digest('hex') : '');
  let finalSizeBytes = Number(options.sizeBytes || (zipBuf ? zipBuf.length : 0)) || 0;
  const sha256 = finalSha256;

  // 1. Try batch-api upload_file with .zip (most reliable when cloudPasscode is set)
  if (!bundleUrl && zipBuf && passcode && zipBuf.length <= 4.1 * 1024 * 1024) {
    try {
      const dataUrl = `data:application/zip;base64,${zipBuf.toString('base64')}`;
      const uploaded = await uploadBatchFile(passcode, dataUrl, `ui_bundle_${version}`, `ui_bundle_${version}.zip`);
      bundleUrl = uploaded.publicUrl;
      bundleFormat = 'zip';
      storageLabel = 'Supabase Storage (Cloud ZIP)';
    } catch {
      // Some Supabase Storage buckets restrict MIME types to text/plain or images; fallback to text/plain JSON bundle
      if (options.entries && options.entries.length > 0) {
        try {
          const jsonPayload = Buffer.from(
            JSON.stringify({
              format: 'prime-study-ui-v1',
              version,
              files: options.entries.map((e) => ({
                name: e.name,
                base64: (typeof e.content === 'string' ? Buffer.from(e.content, 'utf8') : e.content).toString('base64'),
              })),
            }),
            'utf8'
          );
          if (jsonPayload.length <= 4.1 * 1024 * 1024) {
            const textDataUrl = `data:text/plain;base64,${jsonPayload.toString('base64')}`;
            const uploadedText = await uploadBatchFile(
              passcode,
              textDataUrl,
              `ui_bundle_${version}`,
              `ui_bundle_${version}.txt`
            );
            bundleUrl = uploadedText.publicUrl;
            bundleFormat = 'json';
            finalSha256 = crypto.createHash('sha256').update(jsonPayload).digest('hex');
            finalSizeBytes = jsonPayload.length;
            storageLabel = 'Supabase Storage (Cloud Bundle)';
          }
        } catch {
          // continue to direct storage fallback
        }
      }
    }
  }

  // 2. Fallback to direct Supabase Storage bucket upload
  if (!bundleUrl && zipBuf && storageKey) {
    const objectPath = `ui-bundles/ui_bundle_${version.replace(/[^a-zA-Z0-9._-]/g, '_')}.zip`;
    for (const bucket of ['app-updates', 'batch-files', 'public']) {
      try {
        const upRes = await fetch(`${SUPABASE_PROJECT_URL}/storage/v1/object/${bucket}/${objectPath}`, {
          method: 'POST',
          headers: {
            apikey: storageKey,
            Authorization: `Bearer ${storageKey}`,
            'Content-Type': 'application/zip',
            'x-upsert': 'true',
          },
          body: new Uint8Array(zipBuf),
        });
        if (upRes.ok) {
          bundleUrl = `${SUPABASE_PROJECT_URL}/storage/v1/object/public/${bucket}/${objectPath}`;
          bundleFormat = 'zip';
          storageLabel = `Supabase Storage (${bucket})`;
          break;
        }
      } catch {
        // try next bucket
      }
    }
  }

  if (!bundleUrl) {
    throw new Error(
      'Unable to upload the UI bundle to Supabase Storage. Ensure the Server Admin Passcode is verified and Supabase Storage is reachable.'
    );
  }

  const bundle: UiBundleConfig = {
    id: 'latest',
    version,
    bundle_url: bundleUrl,
    bundle_format: bundleFormat,
    sha256: finalSha256,
    size_bytes: finalSizeBytes,
    notes,
    published_at: publishedAt,
  };

  let savedToCloudSync = false;
  const metaPayload = {
    kind: 'ui_bundle',
    id: 'latest',
    version: bundle.version,
    bundle_url: bundle.bundle_url,
    bundle_format: bundle.bundle_format,
    sha256: bundle.sha256,
    size_bytes: bundle.size_bytes,
    notes: bundle.notes,
    published_at: bundle.published_at,
  };

  if (passcode) {
    try {
      await upsertBatchEntity(passcode, 'notification', {
        id: META_ID,
        user_id: '__entity_meta__',
        type: 'entity_meta_sync',
        title: `Live UI v${bundle.version}`,
        message: JSON.stringify(metaPayload),
        target_screen: 'admin',
        target_id: TARGET_ID,
        created_at: bundle.published_at,
      });
      savedToCloudSync = true;
      invalidateBatchPullCache();
    } catch {
      savedToCloudSync = false;
    }
  }

  if (!savedToCloudSync) {
    savedToCloudSync = await syncEntityMetaDirectToSupabase({
      id: META_ID,
      title: `Live UI v${bundle.version}`,
      payload: metaPayload,
      targetId: TARGET_ID,
      createdAt: bundle.published_at,
    });
  }

  if (!savedToCloudSync) {
    throw new Error('Uploaded UI bundle to Supabase Storage, but failed to save UI manifest metadata to Supabase.');
  }

  writeLocalUiBundleConfig(bundle);
  writeLastSyncedUiSha(sha256);
  return { bundle, savedToCloudSync, storageLabel };
}

function readLastSyncedUiSha(): string {
  try {
    const row = db
      .prepare('SELECT value FROM app_settings WHERE key = ?')
      .get(LAST_SYNCED_SHA_KEY) as { value?: string } | undefined;
    return row?.value ? String(row.value).trim() : '';
  } catch {
    return '';
  }
}

function writeLastSyncedUiSha(sha: string | null): void {
  try {
    if (!sha) {
      db.prepare('DELETE FROM app_settings WHERE key = ?').run(LAST_SYNCED_SHA_KEY);
      return;
    }
    db.prepare(
      `INSERT INTO app_settings (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(LAST_SYNCED_SHA_KEY, sha, new Date().toISOString());
  } catch {
    // ignore SQLite write failure
  }
}

function getLatestMtimeMs(targetPath: string): number {
  if (!fs.existsSync(targetPath)) return 0;
  try {
    const stat = fs.statSync(targetPath);
    if (stat.isFile()) return stat.mtimeMs;
    if (!stat.isDirectory()) return 0;
    let latest = stat.mtimeMs;
    for (const entry of fs.readdirSync(targetPath)) {
      if (entry === 'node_modules' || entry === 'dist' || entry === '.git') continue;
      const m = getLatestMtimeMs(path.join(targetPath, entry));
      if (m > latest) latest = m;
    }
    return latest;
  } catch {
    return 0;
  }
}

function isDistMissingOrStale(distDir: string): boolean {
  const indexHtmlPath = path.join(distDir, 'index.html');
  if (!fs.existsSync(indexHtmlPath)) return true;
  const srcDir = path.resolve(process.cwd(), 'src');
  if (!fs.existsSync(srcDir)) return false;
  try {
    const distMtime = fs.statSync(indexHtmlPath).mtimeMs;
    const latestSourceMtime = Math.max(
      getLatestMtimeMs(srcDir),
      getLatestMtimeMs(path.resolve(process.cwd(), 'index.html')),
      getLatestMtimeMs(path.resolve(process.cwd(), 'public', 'manifest.webmanifest'))
    );
    return latestSourceMtime > distMtime + 500;
  } catch {
    return false;
  }
}

let inflightAutoUiSync: Promise<{
  synced: boolean;
  skipped?: string;
  bundle?: UiBundleConfig | null;
  storageLabel?: string;
}> | null = null;

export async function syncDistUiBundleToSupabaseIfChanged(
  options: {
    cloudPasscode?: string;
    rebuildIfStale?: boolean;
    force?: boolean;
    version?: string;
    notes?: string;
    distDir?: string;
  } = {}
): Promise<{ synced: boolean; skipped?: string; bundle?: UiBundleConfig | null; storageLabel?: string }> {
  if (inflightAutoUiSync) {
    if (!options.force) {
      return inflightAutoUiSync;
    }
    await inflightAutoUiSync.catch(() => null);
  }

  const run = async (): Promise<{ synced: boolean; skipped?: string; bundle?: UiBundleConfig | null; storageLabel?: string }> => {
    const distDir = options.distDir || path.resolve(process.cwd(), 'dist');
    const srcDir = path.resolve(process.cwd(), 'src');
    const needsRebuild = Boolean(options.force) || (Boolean(options.rebuildIfStale) && isDistMissingOrStale(distDir));
    if (needsRebuild && fs.existsSync(srcDir)) {
      const bin = process.platform === 'win32' ? 'npx.cmd' : 'npx';
      try {
        await execFileAsync(bin, ['vite', 'build'], {
          cwd: process.cwd(),
          timeout: 120_000,
          maxBuffer: 10 * 1024 * 1024,
        });
      } catch (buildErr) {
        const msg = buildErr instanceof Error ? buildErr.message : String(buildErr);
        const stderr = (buildErr as { stderr?: string })?.stderr || '';
        if (!options.force && /Found another Vite build process/i.test(`${msg}\n${stderr}`)) {
          return { synced: false, skipped: 'build_in_progress', bundle: readLocalUiBundleConfig() };
        }
        throw buildErr;
      }
    }

    if (!fs.existsSync(path.join(distDir, 'index.html'))) {
      return { synced: false, skipped: 'dist_missing', bundle: readLocalUiBundleConfig() };
    }

    const passcode = String(options.cloudPasscode || '').trim();
    const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    const storageKey = serviceKey || getSupabasePublicAnonKey();
    if (!passcode && !storageKey) {
      return { synced: false, skipped: 'no_cloud_credentials', bundle: readLocalUiBundleConfig() };
    }

    const entries = collectUiBundleEntries(distDir);
    const zipBuf = createZipBuffer(entries);
    const currentZipSha = crypto.createHash('sha256').update(zipBuf).digest('hex');

    const remoteBundle = await getLatestUiBundleConfig(false).catch(() => null);
    const lastSyncedSha = readLastSyncedUiSha();
    if (
      !options.force &&
      remoteBundle &&
      (remoteBundle.sha256 === currentZipSha || (lastSyncedSha && lastSyncedSha === currentZipSha))
    ) {
      return { synced: false, skipped: 'up_to_date', bundle: remoteBundle };
    }

    const res = await publishUiZipBufferToSupabase({
      cloudPasscode: passcode,
      version: options.version,
      notes: options.notes || 'Auto-synced latest UI bundle to Supabase',
      zipBuf,
      entries,
    });
    return { synced: true, bundle: res.bundle, storageLabel: res.storageLabel };
  };

  const p = run().finally(() => {
    if (inflightAutoUiSync === p) {
      inflightAutoUiSync = null;
    }
  });
  inflightAutoUiSync = p;
  return p;
}

export async function clearPublishedUiBundleFromSupabase(cloudPasscode: string): Promise<boolean> {
  writeLocalUiBundleConfig(null);
  writeLastSyncedUiSha(null);
  let deleted = false;
  if (cloudPasscode) {
    try {
      await deleteBatchEntity(cloudPasscode, 'notification', META_ID);
      invalidateBatchPullCache();
      deleted = true;
    } catch {
      deleted = false;
    }
  }
  if (!deleted) {
    deleted = await deleteEntityMetaDirectFromSupabase(META_ID);
  }
  return deleted;
}
