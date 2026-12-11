import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';
import { generateVAPIDKeys, sendNotification, setVapidDetails } from 'web-push';
import { db, UPLOADS_DIR, generateId, nextStudentCode, closeDatabase } from './server/db.ts';
import {
  buildValidPdfBuffer,
  clearSessionCookie,
  extractSession,
  hashPassword,
  isValidHttpOrLocalUrl,
  normalizeMobile,
  resolveSafeUploadPath,
  sealPortalPayload,
  setSessionCookie,
  signSessionToken,
  unsealPortalPayload,
  verifyCsrfIfCookieAuth,
  verifyPassword,
} from './server/security.ts';
import { createZipBuffer, type ZipEntryInput } from './server/zip.ts';
import {
  clearPublishedUiBundleFromSupabase,
  getLatestUiBundleConfig,
  publishCurrentDistUiToSupabase,
  publishUiZipBufferToSupabase,
  readLocalUiBundleConfig,
  syncDistUiBundleToSupabaseIfChanged,
} from './server/uiBundlePublisher.ts';
import {
  deleteBatchEntity,
  invalidateBatchPullCache,
  pullBatchContent,
  uploadBatchFile,
  upsertBatchEntity,
  verifyBatchAdminPasscode,
} from './src/lib/supabaseBatch.ts';
import {
  SUPABASE_PROJECT_URL,
  deleteEntityMetaDirectFromSupabase,
  fetchUserProfileFromSupabase,
  getSupabasePublicAnonKey,
  syncEntityMetaDirectToSupabase,
  syncStudentActivityDirectToSupabase,
  syncUserProfileToSupabase,
} from './src/lib/supabaseClient.ts';
import { CURRENT_APP_VERSION } from './src/lib/appVersion.ts';
import {
  cloneDefaultCourseModules,
  isValidCourseModuleSlug,
  normalizeCourseModules,
  parseCourseModulesJson,
} from './src/lib/courseModules.ts';

function readStoredCloudAdminPasscode(): string {
  try {
    const row = db
      .prepare("SELECT value FROM app_settings WHERE key = 'cloud_admin_passcode'")
      .get() as { value: string } | undefined;
    return row?.value ? String(row.value).trim() : '';
  } catch {
    return '';
  }
}

let activeCloudAdminPasscode = process.env.ADMIN_PASSCODE?.trim() || readStoredCloudAdminPasscode();
let inflightSqliteSync: Promise<void> | null = null;
let hasInitialBatchSqliteSync = false;

function resolveVapidSubject(rawSubject?: string): string {
  const candidate = (rawSubject || '').trim();
  if (candidate) {
    if (/^https?:\/\//i.test(candidate)) {
      try {
        new URL(candidate);
        return candidate;
      } catch {
        // invalid URL; fall back below
      }
    } else if (/^mailto:[^@\s]+@[^@\s]+\.[^@\s]+$/i.test(candidate)) {
      try {
        new URL(candidate);
        return candidate;
      } catch {
        // invalid mailto URL; fall back below
      }
    } else if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(candidate)) {
      return `mailto:${candidate}`;
    }
    console.warn('Invalid VAPID_SUBJECT provided; falling back to default mailto:support@primestudy.edu');
  }
  return 'mailto:support@primestudy.edu';
}

function applyVapidDetails(subject: string, publicKey: string, privateKey: string): boolean {
  try {
    setVapidDetails(subject, publicKey, privateKey);
    return true;
  } catch {
    try {
      setVapidDetails('mailto:support@primestudy.edu', publicKey, privateKey);
      return true;
    } catch {
      return false;
    }
  }
}

const VAPID_SUBJECT = resolveVapidSubject(process.env.VAPID_SUBJECT);
const HAS_ENV_VAPID = Boolean(process.env.VAPID_PUBLIC_KEY?.trim() && process.env.VAPID_PRIVATE_KEY?.trim());
const VAPID_FILE_PATH = path.resolve(path.dirname(UPLOADS_DIR), '.vapid_keys.json');

const VAPID_KEYS: { publicKey: string; privateKey: string } = (() => {
  const envPub = process.env.VAPID_PUBLIC_KEY?.trim();
  const envPriv = process.env.VAPID_PRIVATE_KEY?.trim();
  if (envPub && envPriv && applyVapidDetails(VAPID_SUBJECT, envPub, envPriv)) {
    return { publicKey: envPub, privateKey: envPriv };
  }
  const candidateFiles = Array.from(
    new Set([VAPID_FILE_PATH, path.resolve(process.cwd(), 'data', '.vapid_keys.json')])
  );
  for (const file of candidateFiles) {
    try {
      if (fs.existsSync(file)) {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as {
          publicKey?: string;
          privateKey?: string;
        };
        if (parsed.publicKey && parsed.privateKey && applyVapidDetails(VAPID_SUBJECT, parsed.publicKey, parsed.privateKey)) {
          return { publicKey: parsed.publicKey, privateKey: parsed.privateKey };
        }
      }
    } catch {
      // try next candidate
    }
  }
  const generated = generateVAPIDKeys();
  try {
    const dir = path.dirname(VAPID_FILE_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(VAPID_FILE_PATH, JSON.stringify(generated), { mode: 0o600 });
  } catch {
    // ignore write error on read-only path
  }
  applyVapidDetails(VAPID_SUBJECT, generated.publicKey, generated.privateKey);
  return generated;
})();

let fallbackBootVapidKeys: { publicKey: string; privateKey: string } | null = null;

function persistVapidKeysToDisk(keys: { publicKey: string; privateKey: string }): void {
  try {
    const dir = path.dirname(VAPID_FILE_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(VAPID_FILE_PATH, JSON.stringify(keys), { mode: 0o600 });
  } catch {
    // ignore
  }
}

const PUSH_SUBS_JSON = path.resolve(path.dirname(UPLOADS_DIR), 'push_subscriptions.json');
let pushVaultSyncTimer: ReturnType<typeof setTimeout> | null = null;
let pushVaultHydrated = false;

interface PersistedPushSubRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  user_agent?: string;
  created_at: string;
}

function derivePushVaultKey(passcode: string): Buffer {
  return crypto.createHash('sha256').update(`prime-study-push-vault-v1:${passcode}`).digest();
}

function encryptPushVaultPayload(passcode: string, data: unknown): string {
  const key = derivePushVaultKey(passcode);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({
    v: 1,
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ct: encrypted.toString('base64'),
  });
}

function decryptPushVaultPayload(
  passcode: string,
  rawMessage: string
): {
  vapid?: { publicKey?: string; privateKey?: string };
  subscriptions?: PersistedPushSubRow[];
} | null {
  try {
    const outer = JSON.parse(rawMessage) as { vault?: string; v?: number; iv?: string; tag?: string; ct?: string };
    const blob = outer.vault ? (JSON.parse(outer.vault) as { iv?: string; tag?: string; ct?: string }) : outer;
    if (!blob?.iv || !blob?.tag || !blob?.ct) return null;
    const key = derivePushVaultKey(passcode);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(blob.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(blob.tag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(blob.ct, 'base64')),
      decipher.final(),
    ]).toString('utf8');
    return JSON.parse(decrypted) as {
      vapid?: { publicKey?: string; privateKey?: string };
      subscriptions?: PersistedPushSubRow[];
    };
  } catch {
    return null;
  }
}

function mergePushSubscriptionsIntoDb(subs: PersistedPushSubRow[]): number {
  let added = 0;
  for (const s of subs) {
    if (!s?.endpoint || !s?.p256dh || !s?.auth || !s.endpoint.startsWith('https://')) continue;
    const existing = db.prepare('SELECT id FROM push_subscriptions WHERE endpoint = ?').get(s.endpoint);
    if (!existing) {
      db.prepare(
        'INSERT OR IGNORE INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(
        s.id || generateId('psh'),
        s.user_id || '',
        s.endpoint,
        s.p256dh,
        s.auth,
        s.user_agent || '',
        s.created_at || new Date().toISOString()
      );
      added += 1;
    }
  }
  return added;
}

async function syncPushVaultToCloud(passcodeOverride?: string): Promise<void> {
  const passcode = (passcodeOverride || getServerCloudAdminPasscode()).trim();
  if (!passcode) return;
  try {
    const subs = db
      .prepare('SELECT id, user_id, endpoint, p256dh, auth, user_agent, created_at FROM push_subscriptions')
      .all() as unknown as PersistedPushSubRow[];
    const vaultCipher = encryptPushVaultPayload(passcode, {
      vapid: { publicKey: VAPID_KEYS.publicKey, privateKey: VAPID_KEYS.privateKey },
      subscriptions: subs,
    });
    await upsertBatchEntity(passcode, 'notification', {
      id: 'meta_push_vault_v1',
      user_id: '__entity_meta__',
      type: 'entity_meta_sync',
      title: 'meta:push_vault:v1',
      message: JSON.stringify({ kind: 'push_vault', vault: vaultCipher }),
      target_screen: 'admin',
      target_id: 'push_vault_v1',
      created_at: new Date().toISOString(),
    });
  } catch {
    // non-fatal cloud vault sync failure
  }
}

function schedulePushVaultCloudSync(): void {
  if (!getServerCloudAdminPasscode()) return;
  if (pushVaultSyncTimer) {
    clearTimeout(pushVaultSyncTimer);
  }
  pushVaultSyncTimer = setTimeout(() => {
    pushVaultSyncTimer = null;
    void syncPushVaultToCloud();
  }, 1200);
}

async function hydratePushVaultFromCloud(passcodeOverride?: string, forcePull = false): Promise<void> {
  const passcode = (passcodeOverride || getServerCloudAdminPasscode()).trim();
  if (!passcode) return;
  try {
    const cloud = await pullBatchContent(forcePull);
    const vaultRow = cloud.notifications.find(
      (n) => n.id === 'meta_push_vault_v1' || (n.type === 'entity_meta_sync' && n.target_id === 'push_vault_v1')
    );
    if (!vaultRow?.message) {
      pushVaultHydrated = true;
      await syncPushVaultToCloud(passcode);
      return;
    }
    const decoded = decryptPushVaultPayload(passcode, vaultRow.message);
    if (!decoded) return;

    let mergedCount = 0;
    if (Array.isArray(decoded.subscriptions) && decoded.subscriptions.length > 0) {
      mergedCount = mergePushSubscriptionsIntoDb(decoded.subscriptions);
      if (mergedCount > 0) {
        savePersistedPushSubscriptions(false);
      }
    }

    if (
      !HAS_ENV_VAPID &&
      decoded.vapid?.publicKey &&
      decoded.vapid?.privateKey &&
      decoded.vapid.publicKey !== VAPID_KEYS.publicKey
    ) {
      const previous = { publicKey: VAPID_KEYS.publicKey, privateKey: VAPID_KEYS.privateKey };
      if (applyVapidDetails(VAPID_SUBJECT, decoded.vapid.publicKey, decoded.vapid.privateKey)) {
        fallbackBootVapidKeys = previous;
        VAPID_KEYS.publicKey = decoded.vapid.publicKey;
        VAPID_KEYS.privateKey = decoded.vapid.privateKey;
        persistVapidKeysToDisk(VAPID_KEYS);
      }
    }
    pushVaultHydrated = true;
  } catch {
    // non-fatal vault hydration failure
  }
}

function getServerCloudAdminPasscode(): string {
  if (!activeCloudAdminPasscode) {
    activeCloudAdminPasscode = readStoredCloudAdminPasscode();
  }
  return process.env.ADMIN_PASSCODE?.trim() || activeCloudAdminPasscode;
}

function setServerCloudAdminPasscode(passcode: string): void {
  const clean = String(passcode || '').trim();
  if (!clean) return;
  activeCloudAdminPasscode = clean;
  try {
    db.prepare(
      `INSERT INTO app_settings (key, value, updated_at)
       VALUES ('cloud_admin_passcode', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(clean, new Date().toISOString());
  } catch {
    // ignore non-fatal SQLite settings write failure
  }
  if (!pushVaultHydrated) {
    void hydratePushVaultFromCloud(clean, false);
  }
}

function loadPersistedPushSubscriptions(): void {
  try {
    const dir = path.dirname(PUSH_SUBS_JSON);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(PUSH_SUBS_JSON)) {
      const subs = JSON.parse(fs.readFileSync(PUSH_SUBS_JSON, 'utf8')) as PersistedPushSubRow[];
      if (Array.isArray(subs)) {
        mergePushSubscriptionsIntoDb(subs);
      }
    }
  } catch {
    // ignore
  }
}

function savePersistedPushSubscriptions(syncCloud = true): void {
  try {
    const dir = path.dirname(PUSH_SUBS_JSON);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const all = db.prepare('SELECT id, user_id, endpoint, p256dh, auth, user_agent, created_at FROM push_subscriptions').all();
    fs.writeFileSync(PUSH_SUBS_JSON, JSON.stringify(all, null, 2), { mode: 0o600 });
  } catch {
    // ignore
  }
  if (syncCloud) {
    schedulePushVaultCloudSync();
  }
}

async function deliverSingleWebPush(
  sub: { id: string; endpoint: string; p256dh: string; auth: string },
  message: string,
  topic?: string
): Promise<'sent' | 'deleted' | 'failed'> {
  const subscription = {
    endpoint: sub.endpoint,
    keys: { p256dh: sub.p256dh, auth: sub.auth },
  };
  const safeTopic = topic ? topic.replace(/[^a-zA-Z0-9\-_]/g, '').slice(0, 32) : undefined;
  const baseOptions = {
    TTL: 60 * 60 * 24 * 7,
    urgency: 'high' as const,
    timeout: 7000,
    ...(safeTopic ? { topic: safeTopic } : {}),
  };

  try {
    await sendNotification(subscription, message, baseOptions);
    return 'sent';
  } catch (err: unknown) {
    const statusCode =
      err && typeof err === 'object' && 'statusCode' in err ? Number((err as { statusCode?: unknown }).statusCode) : 0;
    if ((statusCode === 401 || statusCode === 403) && fallbackBootVapidKeys) {
      try {
        await sendNotification(subscription, message, {
          ...baseOptions,
          vapidDetails: {
            subject: VAPID_SUBJECT,
            publicKey: fallbackBootVapidKeys.publicKey,
            privateKey: fallbackBootVapidKeys.privateKey,
          },
        });
        return 'sent';
      } catch (retryErr: unknown) {
        const retryCode =
          retryErr && typeof retryErr === 'object' && 'statusCode' in retryErr
            ? Number((retryErr as { statusCode?: unknown }).statusCode)
            : 0;
        if (retryCode === 400 || retryCode === 401 || retryCode === 403 || retryCode === 404 || retryCode === 410) {
          db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(sub.id);
          return 'deleted';
        }
        return 'failed';
      }
    }
    if (statusCode === 400 || statusCode === 401 || statusCode === 403 || statusCode === 404 || statusCode === 410) {
      db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(sub.id);
      return 'deleted';
    }
    return 'failed';
  }
}

async function sendPushToAllSubscribers(payload: {
  title: string;
  body: string;
  image?: string;
  tag?: string;
  targetScreen?: string;
  targetId?: string;
}): Promise<{ sent: number; deleted: number; total: number }> {
  const passcode = getServerCloudAdminPasscode();
  if (passcode && !pushVaultHydrated) {
    await hydratePushVaultFromCloud(passcode, false);
  }
  const subs = db
    .prepare('SELECT id, endpoint, p256dh, auth FROM push_subscriptions')
    .all() as Array<{ id: string; endpoint: string; p256dh: string; auth: string }>;
  if (subs.length === 0) return { sent: 0, deleted: 0, total: 0 };

  const safeImage =
    payload.image && (payload.image.startsWith('http://') || payload.image.startsWith('https://') || payload.image.startsWith('/'))
      ? payload.image
      : undefined;
  const targetScreen = payload.targetScreen || 'home';
  const targetId = payload.targetId || '';
  const targetQuery = new URLSearchParams();
  if (targetScreen) targetQuery.set('targetScreen', targetScreen);
  if (targetId) targetQuery.set('targetId', targetId);

  const message = JSON.stringify({
    title: payload.title,
    body: payload.body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    image: safeImage,
    tag: payload.tag || `prime-study-${Date.now()}`,
    data: {
      targetScreen,
      targetId,
      url: targetQuery.toString() ? `/?${targetQuery.toString()}` : '/',
    },
  });

  const results = await Promise.all(
    subs.map((sub) => deliverSingleWebPush(sub, message, payload.tag))
  );
  const sent = results.filter((r) => r === 'sent').length;
  const deleted = results.filter((r) => r === 'deleted').length;
  if (deleted > 0) {
    savePersistedPushSubscriptions(true);
  }
  return { sent, deleted, total: subs.length };
}

async function sendPushToUser(
  userId: string,
  payload: {
    title: string;
    body: string;
    tag?: string;
    targetScreen?: string;
    targetId?: string;
  }
): Promise<void> {
  const passcode = getServerCloudAdminPasscode();
  if (passcode && !pushVaultHydrated) {
    await hydratePushVaultFromCloud(passcode, false);
  }
  const subs = db
    .prepare('SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?')
    .all(userId) as Array<{ id: string; endpoint: string; p256dh: string; auth: string }>;
  if (subs.length === 0) return;

  const targetScreen = payload.targetScreen || 'help_support';
  const targetId = payload.targetId || '';
  const targetQuery = new URLSearchParams();
  if (targetScreen) targetQuery.set('targetScreen', targetScreen);
  if (targetId) targetQuery.set('targetId', targetId);

  const message = JSON.stringify({
    title: payload.title,
    body: payload.body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: payload.tag || `prime-study-reply-${Date.now()}`,
    data: {
      targetScreen,
      targetId,
      url: targetQuery.toString() ? `/?${targetQuery.toString()}` : '/',
    },
  });

  const results = await Promise.all(
    subs.map((sub) => deliverSingleWebPush(sub, message, payload.tag))
  );
  if (results.some((r) => r === 'deleted')) {
    savePersistedPushSubscriptions(true);
  }
}

const DEFAULT_COURSE_TITLE = '10th Abhay Batch 2027';
const DEFAULT_COURSE_BANNER = '/assets/aistudio/7275359_125_abhay_10th_banner_app_2026_cd7af1a2.png';

function normalizeBrandText(value: unknown): string {
  const raw = String(value ?? '');
  if (/10th\s+Abhay\s+Batch\s+2027/i.test(raw)) {
    return raw;
  }
  return raw
    .replace(/ABHAY\s+BATCH/gi, 'Prime Study')
    .replace(/Abhay\s+Batch/gi, 'Prime Study');
}

function normalizeStudentBatchName(value: unknown): string {
  const raw = String(value ?? '').trim();
  if (!raw || /^prime\s*study$/i.test(raw)) {
    return 'Abhay Batch';
  }
  return raw;
}

function normalizeCourseTitle(value: unknown, courseId?: unknown): string {
  const raw = String(value ?? '').trim();
  if (
    courseId === 'crs_2241258512c60d3e' ||
    !raw ||
    raw === 'Prime Study Class 10th' ||
    /^ABHAY\s+BATCH$/i.test(raw)
  ) {
    return DEFAULT_COURSE_TITLE;
  }
  return raw;
}

function normalizeCourseBanner(value: unknown): string {
  const raw = String(value ?? '').trim();
  return raw || DEFAULT_COURSE_BANNER;
}

function normalizePriceLabel(value: unknown, accessKey?: string): string {
  if (accessKey !== undefined && !String(accessKey).trim()) {
    return 'Free Course';
  }
  const s = String(value ?? '').trim();
  if (!s || /^included$/i.test(s)) {
    return accessKey && String(accessKey).trim() ? 'Purchase' : 'Free Course';
  }
  return s;
}

const STUDENT_PRESENCE_TIMEOUT_MS = 25_000;

function isStudentCurrentlyOnline(status: unknown, updatedAt: unknown): boolean {
  if (String(status || '').trim().toLowerCase() !== 'active') return false;
  const ts = Date.parse(String(updatedAt || ''));
  if (Number.isNaN(ts)) return false;
  return Date.now() - ts <= STUDENT_PRESENCE_TIMEOUT_MS;
}

interface StudentActivitySnapshot {
  student: {
    id: string;
    student_code: string;
    full_name: string;
    mobile: string;
    email: string;
    avatar_url?: string;
    class_name: string;
    batch_name: string;
    is_active: number;
    batch_unlocked?: number;
    unlocked_course_ids?: string[];
    active_session_token?: string;
    presence_status?: string;
    presence_activity?: string;
    presence_updated_at?: string;
    created_at: string;
  };
  watchedLectures: Array<{
    material_id: string;
    title: string;
    subject: string;
    teacher_name: string;
    chapter_number: number;
    watched_seconds: number;
    duration_seconds: number;
    progress_percent: number;
    completed: boolean;
    last_accessed_at: string;
  }>;
  testAttempts: Array<{
    id: string;
    test_id: string;
    test_title: string;
    subject: string;
    answers_json?: string;
    score: number;
    total_marks: number;
    percentage: number;
    correct_count: number;
    wrong_count: number;
    time_taken_seconds: number;
    submitted_at: string;
  }>;
  completedDpps: Array<{
    material_id: string;
    title: string;
    subject: string;
    chapter_number: number;
    completed_at: string;
  }>;
  supportTickets?: Array<{
    id: string;
    user_id: string;
    subject: string;
    message: string;
    status: string;
    admin_reply: string;
    replied_at: string;
    resolved_at: string;
    created_at: string;
    updated_at: string;
  }>;
  purchases?: Array<{
    id: string;
    course_id: string;
    order_code: string;
    amount_inr: number;
    status: string;
    purchased_at: string;
  }>;
  downloads?: Array<{
    id: string;
    material_id: string;
    item_type: string;
    course_id: string;
    category: string;
    subject: string;
    title: string;
    description: string;
    file_url: string;
    video_url: string;
    thumbnail_url: string;
    file_size_label: string;
    mime_type: string;
    parent_id: string;
    folder_id: string;
    downloaded_at: string;
  }>;
  certificates?: Array<{
    id: string;
    course_id: string;
    title: string;
    certificate_code: string;
    issued_at: string;
  }>;
  liveClassReminders?: Array<{
    live_class_id: string;
    created_at: string;
  }>;
  readNotificationIds?: string[];
  syncedAt: string;
}

function buildStudentActivitySnapshot(userId: string): StudentActivitySnapshot | null {
  const user = db
    .prepare(
      `SELECT id, student_code, full_name, mobile, email, avatar_url, class_name, batch_name, is_active, batch_unlocked, active_session_token,
        COALESCE(presence_status, 'inactive') as presence_status,
        COALESCE(presence_activity, '') as presence_activity,
        COALESCE(presence_updated_at, '') as presence_updated_at,
        created_at
       FROM users WHERE id = ? AND role = 'student'`
    )
    .get(userId) as StudentActivitySnapshot['student'] | undefined;
  if (!user) return null;

  const unlockRows = db
    .prepare('SELECT course_id FROM course_unlocks WHERE user_id = ?')
    .all(userId) as Array<{ course_id: string }>;
  const unlockedCourseIds = unlockRows.map((r) => r.course_id);

  const lectureRows = db
    .prepare(
      `SELECT sp.material_id, m.title, m.subject, m.teacher_name, m.chapter_number,
        sp.watched_seconds,
        CASE WHEN sp.duration_seconds > 0 THEN sp.duration_seconds ELSE m.duration_seconds END as duration_seconds,
        sp.completed, sp.last_accessed_at
       FROM student_progress sp
       JOIN study_materials m ON m.id = sp.material_id
       WHERE sp.user_id = ? AND m.category = 'lectures' AND (sp.watched_seconds > 0 OR sp.completed = 1)
       ORDER BY sp.last_accessed_at DESC`
    )
    .all(userId) as Array<{
    material_id: string;
    title: string;
    subject: string;
    teacher_name: string;
    chapter_number: number;
    watched_seconds: number;
    duration_seconds: number;
    completed: number;
    last_accessed_at: string;
  }>;

  const watchedLectures = lectureRows.map((r) => {
    const dur = Number(r.duration_seconds || 0);
    const watched = Number(r.watched_seconds || 0);
    const pct = dur > 0 ? Math.min(100, Math.round((watched / dur) * 100)) : r.completed === 1 ? 100 : 0;
    return {
      material_id: r.material_id,
      title: r.title,
      subject: r.subject,
      teacher_name: r.teacher_name || '',
      chapter_number: Number(r.chapter_number || 1),
      watched_seconds: watched,
      duration_seconds: dur,
      progress_percent: pct,
      completed: r.completed === 1,
      last_accessed_at: r.last_accessed_at,
    };
  });

  const attemptRows = db
    .prepare(
      `SELECT ta.id, ta.test_id, COALESCE(t.title, 'Test') as test_title, COALESCE(t.subject, '') as subject,
        ta.answers_json, ta.score, ta.total_marks, ta.correct_count, ta.wrong_count, ta.time_taken_seconds, ta.submitted_at
       FROM test_attempts ta
       LEFT JOIN tests t ON t.id = ta.test_id
       WHERE ta.user_id = ?
       ORDER BY ta.submitted_at DESC`
    )
    .all(userId) as Array<{
    id: string;
    test_id: string;
    test_title: string;
    subject: string;
    answers_json: string;
    score: number;
    total_marks: number;
    correct_count: number;
    wrong_count: number;
    time_taken_seconds: number;
    submitted_at: string;
  }>;

  const testAttempts = attemptRows.map((a) => ({
    id: a.id,
    test_id: a.test_id,
    test_title: a.test_title,
    subject: a.subject,
    answers_json: a.answers_json || '{}',
    score: Number(a.score || 0),
    total_marks: Number(a.total_marks || 0),
    percentage: a.total_marks > 0 ? Math.round((a.score / a.total_marks) * 100) : 0,
    correct_count: Number(a.correct_count || 0),
    wrong_count: Number(a.wrong_count || 0),
    time_taken_seconds: Number(a.time_taken_seconds || 0),
    submitted_at: a.submitted_at,
  }));

  const dppRows = db
    .prepare(
      `SELECT sp.material_id, m.title, m.subject, m.chapter_number, sp.last_accessed_at as completed_at
       FROM student_progress sp
       JOIN study_materials m ON m.id = sp.material_id
       WHERE sp.user_id = ? AND m.category = 'dpps' AND sp.dpp_completed = 1
       ORDER BY sp.last_accessed_at DESC`
    )
    .all(userId) as Array<{
    material_id: string;
    title: string;
    subject: string;
    chapter_number: number;
    completed_at: string;
  }>;

  const completedDpps = dppRows.map((d) => ({
    material_id: d.material_id,
    title: d.title,
    subject: d.subject,
    chapter_number: Number(d.chapter_number || 1),
    completed_at: d.completed_at,
  }));

  const ticketRows = db
    .prepare(
      `SELECT id, user_id, subject, message, status,
        COALESCE(admin_reply, '') as admin_reply,
        COALESCE(replied_at, '') as replied_at,
        COALESCE(resolved_at, '') as resolved_at,
        created_at,
        COALESCE(NULLIF(updated_at, ''), created_at) as updated_at
       FROM support_tickets
       WHERE user_id = ?
       ORDER BY created_at DESC`
    )
    .all(userId) as Array<{
    id: string;
    user_id: string;
    subject: string;
    message: string;
    status: string;
    admin_reply: string;
    replied_at: string;
    resolved_at: string;
    created_at: string;
    updated_at: string;
  }>;

  const purchaseRows = db
    .prepare(
      `SELECT id, course_id, order_code, amount_inr, status, purchased_at
       FROM purchases
       WHERE user_id = ?
       ORDER BY purchased_at DESC`
    )
    .all(userId) as Array<{
    id: string;
    course_id: string;
    order_code: string;
    amount_inr: number;
    status: string;
    purchased_at: string;
  }>;

  const downloadRows = db
    .prepare(
      `SELECT id, material_id, item_type, course_id, category, subject, title, description, file_url, video_url, thumbnail_url, file_size_label, mime_type, parent_id, folder_id, downloaded_at
       FROM downloads
       WHERE user_id = ?
       ORDER BY downloaded_at DESC`
    )
    .all(userId) as Array<{
    id: string;
    material_id: string;
    item_type: string;
    course_id: string;
    category: string;
    subject: string;
    title: string;
    description: string;
    file_url: string;
    video_url: string;
    thumbnail_url: string;
    file_size_label: string;
    mime_type: string;
    parent_id: string;
    folder_id: string;
    downloaded_at: string;
  }>;

  const certificateRows = db
    .prepare(
      `SELECT id, course_id, title, certificate_code, issued_at
       FROM certificates
       WHERE user_id = ?
       ORDER BY issued_at DESC`
    )
    .all(userId) as Array<{
    id: string;
    course_id: string;
    title: string;
    certificate_code: string;
    issued_at: string;
  }>;

  const reminderRows = db
    .prepare(
      `SELECT live_class_id, created_at
       FROM live_class_reminders
       WHERE user_id = ?
       ORDER BY created_at DESC`
    )
    .all(userId) as Array<{
    live_class_id: string;
    created_at: string;
  }>;

  const readNotifRows = db
    .prepare('SELECT notification_id FROM notification_reads WHERE user_id = ?')
    .all(userId) as Array<{ notification_id: string }>;

  return {
    student: {
      ...user,
      avatar_url: user.avatar_url || '',
      batch_name: normalizeStudentBatchName(user.batch_name),
      unlocked_course_ids: unlockedCourseIds,
    },
    watchedLectures,
    testAttempts,
    completedDpps,
    supportTickets: ticketRows,
    purchases: purchaseRows,
    downloads: downloadRows,
    certificates: certificateRows,
    liveClassReminders: reminderRows,
    readNotificationIds: readNotifRows.map((r) => r.notification_id),
    syncedAt: new Date().toISOString(),
  };
}

async function syncSingleStudentToSupabase(userId: string): Promise<boolean> {
  const snapshot = buildStudentActivitySnapshot(userId);
  if (!snapshot) return false;

  await syncUserProfileToSupabase({
    id: snapshot.student.id,
    student_code: snapshot.student.student_code,
    full_name: snapshot.student.full_name,
    mobile: snapshot.student.mobile,
    email: snapshot.student.email,
    avatar_url: snapshot.student.avatar_url || '',
    role: 'student',
    class_name: snapshot.student.class_name,
    batch_name: snapshot.student.batch_name,
    is_active: snapshot.student.is_active === 1,
    batch_unlocked: snapshot.student.batch_unlocked === 1,
    active_session_token: snapshot.student.active_session_token || '',
    updated_at: snapshot.syncedAt,
  }).catch(() => false);

  const passcode = getServerCloudAdminPasscode();
  if (!passcode) {
    return syncStudentActivityDirectToSupabase(snapshot).catch(() => false);
  }
  await upsertBatchEntity(passcode, 'notification', {
    id: `stu_act_${userId}`,
    user_id: '__student_activity__',
    type: 'student_activity_sync',
    title: snapshot.student.full_name,
    message: JSON.stringify(snapshot),
    target_screen: 'admin',
    target_id: userId,
    created_at: snapshot.syncedAt,
  });
  return true;
}

async function syncStudentWithTimeout(userId: string, timeoutMs = 2500): Promise<void> {
  await Promise.race([
    syncSingleStudentToSupabase(userId).catch(() => false),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
}

async function resolveCloudStudentAuthState(
  mobile: string,
  localUserId?: string
): Promise<{
  isActive?: boolean;
  activeSessionToken?: string;
  batchUnlocked?: boolean;
  unlockedCourseIds: string[];
  avatarUrl?: string;
  cloudUserId?: string;
  fullName?: string;
  email?: string;
  studentCode?: string;
  syncedAt?: string;
}> {
  const [remoteProfile, cloud] = await Promise.all([
    fetchUserProfileFromSupabase(localUserId || '', mobile).catch(() => null),
    pullBatchContent(true).catch(() => null),
  ]);

  let newestSnapshot: StudentActivitySnapshot | null = null;
  if (cloud?.notifications) {
    const matches: StudentActivitySnapshot[] = [];
    for (const row of cloud.notifications) {
      if (row.type !== 'student_activity_sync') continue;
      try {
        const parsed = JSON.parse(row.message) as StudentActivitySnapshot;
        if (
          parsed?.student &&
          (parsed.student.mobile === mobile || (localUserId && parsed.student.id === localUserId))
        ) {
          matches.push(parsed);
        }
      } catch {
        // skip invalid snapshot
      }
    }
    matches.sort((a, b) => (b.syncedAt || '').localeCompare(a.syncedAt || ''));
    if (matches.length > 0) {
      newestSnapshot = matches[0];
    }
  }

  const profileUpdated = remoteProfile?.updated_at || '';
  const snapSynced = newestSnapshot?.syncedAt || '';

  let isActive: boolean | undefined;
  if (remoteProfile?.is_active !== undefined && (!snapSynced || profileUpdated >= snapSynced)) {
    isActive = remoteProfile.is_active !== false;
  } else if (newestSnapshot?.student && newestSnapshot.student.is_active !== undefined) {
    isActive = newestSnapshot.student.is_active !== 0;
  } else if (remoteProfile?.is_active !== undefined) {
    isActive = remoteProfile.is_active !== false;
  }

  let activeSessionToken: string | undefined;
  if (remoteProfile?.active_session_token && (!snapSynced || profileUpdated >= snapSynced)) {
    activeSessionToken = remoteProfile.active_session_token;
  } else if (newestSnapshot?.student?.active_session_token) {
    activeSessionToken = newestSnapshot.student.active_session_token;
  } else if (remoteProfile?.active_session_token) {
    activeSessionToken = remoteProfile.active_session_token;
  }

  const batchUnlocked =
    Boolean(remoteProfile?.batch_unlocked) || newestSnapshot?.student?.batch_unlocked === 1 || undefined;

  return {
    isActive,
    activeSessionToken,
    batchUnlocked,
    unlockedCourseIds: Array.isArray(newestSnapshot?.student?.unlocked_course_ids)
      ? newestSnapshot!.student.unlocked_course_ids!
      : [],
    avatarUrl: remoteProfile?.avatar_url || newestSnapshot?.student?.avatar_url || '',
    cloudUserId: newestSnapshot?.student?.id || remoteProfile?.id || '',
    fullName: newestSnapshot?.student?.full_name || '',
    email: newestSnapshot?.student?.email || '',
    studentCode: newestSnapshot?.student?.student_code || '',
    syncedAt: profileUpdated >= snapSynced ? profileUpdated : snapSynced,
  };
}

const ADMIN_OWNER_ID = 'adm_prime_owner';

function isAdminUserRow(u: { role?: string; mobile?: string } | undefined | null): boolean {
  return Boolean(u && (u.role === 'admin' || u.mobile === '9999999999'));
}

function ensureActiveAdminRow(preferredId?: string): AuthenticatedRequest['authUser'] {
  let adminRow = db.prepare("SELECT * FROM users WHERE role = 'admin' LIMIT 1").get() as
    | AuthenticatedRequest['authUser']
    | undefined;
  if (!adminRow) {
    const nowIso = new Date().toISOString();
    const targetId = preferredId && preferredId.startsWith('adm_') ? preferredId : ADMIN_OWNER_ID;
    const passcodeSeed = getServerCloudAdminPasscode() || crypto.randomBytes(16).toString('hex');
    db.prepare(`
      INSERT OR IGNORE INTO users (id, student_code, full_name, mobile, email, password_hash, role, avatar_url, class_name, batch_name, is_active, batch_unlocked, created_at, updated_at)
      VALUES (?, ?, 'Prime Study Administrator', '9999999999', '', ?, 'admin', '', '10th', 'Abhay Batch', 1, 1, ?, ?)
    `).run(targetId, nextStudentCode(), hashPassword(passcodeSeed), nowIso, nowIso);
    adminRow = db.prepare("SELECT * FROM users WHERE role = 'admin' LIMIT 1").get() as AuthenticatedRequest['authUser'];
  } else if (adminRow.is_active !== 1) {
    db.prepare('UPDATE users SET is_active = 1, updated_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      adminRow.id
    );
    adminRow = { ...adminRow, is_active: 1 };
  }
  return adminRow!;
}

function mergeRemoteStudentSnapshotIntoSqlite(snapshot: StudentActivitySnapshot): void {
  if (!snapshot?.student?.id || !snapshot?.student?.mobile) return;
  const st = snapshot.student;
  if (st.mobile === '9999999999' || st.id === ADMIN_OWNER_ID) return;
  const nowIso = new Date().toISOString();

  const existingById = db
    .prepare(
      'SELECT id, updated_at, is_active, batch_unlocked, active_session_token, avatar_url, presence_status, presence_activity, presence_updated_at FROM users WHERE id = ?'
    )
    .get(st.id) as
    | {
        id: string;
        updated_at: string;
        is_active: number;
        batch_unlocked: number;
        active_session_token: string;
        avatar_url: string;
        presence_status: string;
        presence_activity: string;
        presence_updated_at: string;
      }
    | undefined;
  const existingByMobile = db
    .prepare(
      "SELECT id, updated_at, is_active, batch_unlocked, active_session_token, avatar_url, presence_status, presence_activity, presence_updated_at FROM users WHERE mobile = ? AND role = 'student'"
    )
    .get(st.mobile) as
    | {
        id: string;
        updated_at: string;
        is_active: number;
        batch_unlocked: number;
        active_session_token: string;
        avatar_url: string;
        presence_status: string;
        presence_activity: string;
        presence_updated_at: string;
      }
    | undefined;

  const existingRecord = existingById || existingByMobile;
  const targetUserId = existingRecord?.id || st.id;

  if (!existingRecord) {
    db.prepare(`
      INSERT INTO users (id, student_code, full_name, mobile, email, password_hash, role, avatar_url, class_name, batch_name, is_active, batch_unlocked, active_session_token, presence_status, presence_activity, presence_updated_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'student', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      targetUserId,
      st.student_code || nextStudentCode(),
      st.full_name || `Student ${st.mobile.slice(-4)}`,
      st.mobile,
      st.email || '',
      hashPassword(crypto.randomBytes(16).toString('hex')),
      st.avatar_url || '',
      st.class_name || '10th',
      normalizeStudentBatchName(st.batch_name),
      st.is_active === 0 ? 0 : 1,
      st.batch_unlocked === 1 ? 1 : 0,
      st.active_session_token || '',
      st.presence_status === 'active' ? 'active' : 'inactive',
      st.presence_activity || '',
      st.presence_updated_at || '',
      st.created_at || nowIso,
      snapshot.syncedAt || nowIso
    );
  } else {
    const nextUnlocked = existingRecord.batch_unlocked === 1 || st.batch_unlocked === 1 ? 1 : 0;
    const remoteNewer = Boolean(snapshot.syncedAt && snapshot.syncedAt >= (existingRecord.updated_at || ''));
    const nextIsActive =
      remoteNewer && st.is_active !== undefined ? (st.is_active === 0 ? 0 : 1) : existingRecord.is_active;
    const nextSessionToken =
      remoteNewer && st.active_session_token ? st.active_session_token : existingRecord.active_session_token || '';
    const nextAvatar =
      st.avatar_url && (!existingRecord.avatar_url || remoteNewer) ? st.avatar_url : existingRecord.avatar_url || '';
    const incomingPresenceUpdatedAt = String(st.presence_updated_at || '');
    const remotePresenceNewer = Boolean(
      incomingPresenceUpdatedAt &&
        (!existingRecord.presence_updated_at || incomingPresenceUpdatedAt >= existingRecord.presence_updated_at)
    );
    const nextPresenceStatus = remotePresenceNewer
      ? st.presence_status === 'active'
        ? 'active'
        : 'inactive'
      : existingRecord.presence_status || 'inactive';
    const nextPresenceActivity = remotePresenceNewer
      ? st.presence_status === 'active'
        ? String(st.presence_activity || '')
        : ''
      : existingRecord.presence_activity || '';
    const nextPresenceUpdatedAt = remotePresenceNewer
      ? incomingPresenceUpdatedAt
      : existingRecord.presence_updated_at || '';
    if (
      nextUnlocked !== existingRecord.batch_unlocked ||
      nextIsActive !== existingRecord.is_active ||
      nextSessionToken !== existingRecord.active_session_token ||
      nextAvatar !== (existingRecord.avatar_url || '') ||
      nextPresenceStatus !== (existingRecord.presence_status || 'inactive') ||
      nextPresenceActivity !== (existingRecord.presence_activity || '') ||
      nextPresenceUpdatedAt !== (existingRecord.presence_updated_at || '')
    ) {
      db.prepare(
        'UPDATE users SET is_active = ?, batch_unlocked = ?, active_session_token = ?, avatar_url = ?, presence_status = ?, presence_activity = ?, presence_updated_at = ?, updated_at = ? WHERE id = ?'
      ).run(
        nextIsActive,
        nextUnlocked,
        nextSessionToken,
        nextAvatar,
        nextPresenceStatus,
        nextPresenceActivity,
        nextPresenceUpdatedAt,
        remoteNewer ? snapshot.syncedAt : existingRecord.updated_at,
        targetUserId
      );
    }
  }

  for (const cid of st.unlocked_course_ids || []) {
    if (cid) {
      db.prepare('INSERT OR IGNORE INTO course_unlocks (user_id, course_id, unlocked_at) VALUES (?, ?, ?)').run(
        targetUserId,
        cid,
        snapshot.syncedAt || nowIso
      );
    }
  }

  for (const lec of snapshot.watchedLectures || []) {
    const matExists = db.prepare('SELECT id FROM study_materials WHERE id = ?').get(lec.material_id);
    if (!matExists) continue;
    const existingProg = db
      .prepare('SELECT id, watched_seconds, duration_seconds, completed FROM student_progress WHERE user_id = ? AND material_id = ?')
      .get(targetUserId, lec.material_id) as
      | { id: string; watched_seconds: number; duration_seconds: number; completed: number }
      | undefined;
    if (existingProg) {
      db.prepare(`
        UPDATE student_progress
        SET watched_seconds = ?, duration_seconds = ?, completed = ?, last_accessed_at = ?
        WHERE id = ?
      `).run(
        Math.max(existingProg.watched_seconds, Number(lec.watched_seconds || 0)),
        Math.max(existingProg.duration_seconds, Number(lec.duration_seconds || 0)),
        existingProg.completed === 1 || lec.completed ? 1 : 0,
        lec.last_accessed_at > '' ? lec.last_accessed_at : nowIso,
        existingProg.id
      );
    } else {
      db.prepare(`
        INSERT INTO student_progress (id, user_id, material_id, watched_seconds, duration_seconds, completed, dpp_completed, last_accessed_at)
        VALUES (?, ?, ?, ?, ?, ?, 0, ?)
      `).run(
        generateId('prog'),
        targetUserId,
        lec.material_id,
        Number(lec.watched_seconds || 0),
        Number(lec.duration_seconds || 0),
        lec.completed ? 1 : 0,
        lec.last_accessed_at || nowIso
      );
    }
  }

  for (const dpp of snapshot.completedDpps || []) {
    const matExists = db.prepare('SELECT id FROM study_materials WHERE id = ?').get(dpp.material_id);
    if (!matExists) continue;
    const existingProg = db
      .prepare('SELECT id, dpp_completed FROM student_progress WHERE user_id = ? AND material_id = ?')
      .get(targetUserId, dpp.material_id) as { id: string; dpp_completed: number } | undefined;
    if (existingProg) {
      db.prepare('UPDATE student_progress SET dpp_completed = 1 WHERE id = ?').run(existingProg.id);
    } else {
      db.prepare(`
        INSERT INTO student_progress (id, user_id, material_id, watched_seconds, duration_seconds, completed, dpp_completed, last_accessed_at)
        VALUES (?, ?, ?, 0, 0, 0, 1, ?)
      `).run(generateId('prog'), targetUserId, dpp.material_id, dpp.completed_at || nowIso);
    }
  }

  for (const att of snapshot.testAttempts || []) {
    const existingAtt = db.prepare('SELECT id FROM test_attempts WHERE id = ?').get(att.id);
    const testExists = db.prepare('SELECT id FROM tests WHERE id = ?').get(att.test_id);
    if (!existingAtt && testExists) {
      db.prepare(`
        INSERT INTO test_attempts (id, test_id, user_id, answers_json, score, total_marks, correct_count, wrong_count, time_taken_seconds, submitted_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        att.id,
        att.test_id,
        targetUserId,
        att.answers_json || '{}',
        Number(att.score || 0),
        Number(att.total_marks || 0),
        Number(att.correct_count || 0),
        Number(att.wrong_count || 0),
        Number(att.time_taken_seconds || 0),
        att.submitted_at || nowIso
      );
    }
  }

  for (const tkt of snapshot.supportTickets || []) {
    if (!tkt?.id) continue;
    upsertMergedSupportTicket(targetUserId, tkt);
  }

  for (const pur of snapshot.purchases || []) {
    if (!pur?.course_id) continue;
    const exists = db
      .prepare('SELECT id FROM purchases WHERE user_id = ? AND course_id = ?')
      .get(targetUserId, pur.course_id);
    if (!exists) {
      db.prepare(
        `INSERT INTO purchases (id, user_id, course_id, order_code, amount_inr, status, purchased_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        pur.id || generateId('pur'),
        targetUserId,
        pur.course_id,
        pur.order_code || `KEY-${st.student_code || 'STU'}`,
        Number(pur.amount_inr || 999),
        pur.status || 'Unlocked',
        pur.purchased_at || nowIso
      );
    }
  }

  for (const cert of snapshot.certificates || []) {
    if (!cert?.title) continue;
    const exists = db
      .prepare('SELECT id FROM certificates WHERE user_id = ? AND (id = ? OR title = ?)')
      .get(targetUserId, cert.id || '', cert.title);
    if (!exists) {
      db.prepare(
        `INSERT INTO certificates (id, user_id, course_id, title, certificate_code, issued_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        cert.id || generateId('cert'),
        targetUserId,
        cert.course_id || '',
        cert.title,
        cert.certificate_code || `PRM-CERT-${Date.now().toString().slice(-6)}`,
        cert.issued_at || nowIso
      );
    }
  }

  const shouldMirrorFullState = !existingRecord || Boolean(snapshot.syncedAt && snapshot.syncedAt > (existingRecord.updated_at || ''));
  if (Array.isArray(snapshot.downloads)) {
    if (shouldMirrorFullState) {
      db.prepare('DELETE FROM downloads WHERE user_id = ?').run(targetUserId);
    }
    const insertDownload = db.prepare(
      `INSERT INTO downloads (id, user_id, material_id, item_type, course_id, category, subject, title, description, file_url, video_url, thumbnail_url, file_size_label, mime_type, parent_id, folder_id, downloaded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, material_id) DO NOTHING`
    );
    for (const dl of snapshot.downloads) {
      if (!dl?.material_id) continue;
      insertDownload.run(
        dl.id || generateId('dl'),
        targetUserId,
        dl.material_id,
        dl.item_type || 'material',
        dl.course_id || '',
        dl.category || 'dpps',
        dl.subject || 'General',
        dl.title || 'Study Material',
        dl.description || '',
        dl.file_url || '',
        dl.video_url || '',
        dl.thumbnail_url || '',
        dl.file_size_label || '',
        dl.mime_type || '',
        dl.parent_id || '',
        dl.folder_id || '',
        dl.downloaded_at || nowIso
      );
    }
  }

  if (Array.isArray(snapshot.liveClassReminders)) {
    if (shouldMirrorFullState) {
      db.prepare('DELETE FROM live_class_reminders WHERE user_id = ?').run(targetUserId);
    }
    const insertReminder = db.prepare(
      'INSERT OR IGNORE INTO live_class_reminders (id, live_class_id, user_id, created_at) VALUES (?, ?, ?, ?)'
    );
    for (const rem of snapshot.liveClassReminders) {
      if (!rem?.live_class_id) continue;
      insertReminder.run(generateId('rem'), rem.live_class_id, targetUserId, rem.created_at || nowIso);
    }
  }

  if (Array.isArray(snapshot.readNotificationIds)) {
    const insertRead = db.prepare(
      'INSERT OR IGNORE INTO notification_reads (notification_id, user_id, read_at) VALUES (?, ?, ?)'
    );
    for (const nid of snapshot.readNotificationIds) {
      if (nid) {
        insertRead.run(nid, targetUserId, snapshot.syncedAt || nowIso);
      }
    }
  }
}

function upsertMergedSupportTicket(
  targetUserId: string,
  incoming: {
    id: string;
    subject?: unknown;
    message?: unknown;
    status?: unknown;
    admin_reply?: unknown;
    replied_at?: unknown;
    resolved_at?: unknown;
    created_at?: unknown;
    updated_at?: unknown;
  }
): void {
  const id = String(incoming.id || '').trim();
  if (!id) return;
  const nowIso = new Date().toISOString();
  const inReply = String(incoming.admin_reply || '');
  const inStatusRaw = String(incoming.status || 'Open');
  const inStatus = ['Open', 'Replied', 'Resolved'].includes(inStatusRaw) ? inStatusRaw : 'Open';
  const inCreated = String(incoming.created_at || nowIso);
  const inUpdated = String(incoming.updated_at || inCreated);
  const inRepliedAt = String(incoming.replied_at || '');
  const inResolvedAt = String(incoming.resolved_at || '');

  const existing = db
    .prepare(
      `SELECT id, status, COALESCE(admin_reply, '') as admin_reply, COALESCE(replied_at, '') as replied_at,
        COALESCE(resolved_at, '') as resolved_at, COALESCE(NULLIF(updated_at, ''), created_at) as updated_at
       FROM support_tickets WHERE id = ?`
    )
    .get(id) as
    | { id: string; status: string; admin_reply: string; replied_at: string; resolved_at: string; updated_at: string }
    | undefined;

  if (!existing) {
    db.prepare(`
      INSERT INTO support_tickets (id, user_id, subject, message, status, admin_reply, replied_at, resolved_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      targetUserId,
      String(incoming.subject || 'Support Query').slice(0, 120),
      String(incoming.message || '').slice(0, 2000),
      inStatus,
      inReply.slice(0, 2000),
      inRepliedAt,
      inResolvedAt,
      inCreated,
      inUpdated
    );
    return;
  }

  const incomingHasMoreResolution =
    (Boolean(inReply) && !existing.admin_reply) || (inStatus === 'Resolved' && existing.status !== 'Resolved');
  const incomingIsNewerAndSafe =
    inUpdated > (existing.updated_at || '') && !(existing.admin_reply && !inReply);

  if (incomingHasMoreResolution || incomingIsNewerAndSafe) {
    const nextReply = inReply || existing.admin_reply;
    const nextStatus = inStatus === 'Open' && existing.status !== 'Open' ? existing.status : inStatus;
    db.prepare(`
      UPDATE support_tickets
      SET status = ?, admin_reply = ?, replied_at = ?, resolved_at = ?, updated_at = ?
      WHERE id = ?
    `).run(
      nextStatus,
      nextReply.slice(0, 2000),
      inRepliedAt || existing.replied_at,
      nextStatus === 'Resolved' ? inResolvedAt || existing.resolved_at || nowIso : existing.resolved_at,
      inUpdated > (existing.updated_at || '') ? inUpdated : existing.updated_at,
      existing.id
    );
  }
}

async function mergeSupportTicketsFromCloud(onlyUserId?: string): Promise<void> {
  try {
    const cloud = await pullBatchContent(true);
    for (const row of cloud.notifications) {
      if (row.type === 'student_activity_sync') {
        try {
          const parsed = JSON.parse(row.message) as StudentActivitySnapshot;
          if (!onlyUserId || parsed.student?.id === onlyUserId) {
            mergeRemoteStudentSnapshotIntoSqlite(parsed);
          }
        } catch {
          // ignore malformed sync
        }
      } else if (row.type === 'support_ticket_sync') {
        try {
          const parsed = JSON.parse(row.message) as {
            id?: string;
            user_id?: string;
            subject?: string;
            message?: string;
            status?: string;
            admin_reply?: string;
            replied_at?: string;
            resolved_at?: string;
            created_at?: string;
            updated_at?: string;
          };
          const ticketUserId = String(parsed.user_id || row.target_id || '');
          if (parsed.id && ticketUserId && (!onlyUserId || ticketUserId === onlyUserId)) {
            upsertMergedSupportTicket(ticketUserId, { ...parsed, id: parsed.id });
          }
        } catch {
          // ignore malformed sync
        }
      }
    }
  } catch {
    // non-fatal when offline/local
  }
}

async function syncAllStudentsWithSupabase(pushLocal = false): Promise<{
  cloudSynced: boolean;
  pushedCount: number;
  pulledCount: number;
  cloudSyncError?: string;
}> {
  let pulledCount = 0;
  let pushedCount = 0;
  try {
    await syncBatchContentToSqlite(true);
    const cloud = await pullBatchContent(false);
    const syncRows = cloud.notifications.filter((n) => n.type === 'student_activity_sync');
    for (const row of syncRows) {
      try {
        const parsed = JSON.parse(row.message) as StudentActivitySnapshot;
        mergeRemoteStudentSnapshotIntoSqlite(parsed);
        pulledCount += 1;
      } catch {
        // skip malformed sync record
      }
    }
    for (const row of cloud.notifications.filter((n) => n.type === 'support_ticket_sync')) {
      try {
        const parsed = JSON.parse(row.message) as {
          id?: string;
          user_id?: string;
          subject?: string;
          message?: string;
          status?: string;
          admin_reply?: string;
          replied_at?: string;
          resolved_at?: string;
          created_at?: string;
          updated_at?: string;
        };
        const ticketUserId = String(parsed.user_id || row.target_id || '');
        if (parsed.id && ticketUserId) {
          upsertMergedSupportTicket(ticketUserId, { ...parsed, id: parsed.id });
        }
      } catch {
        // skip malformed sync record
      }
    }

    const passcode = getServerCloudAdminPasscode();
    if (passcode && !pushVaultHydrated) {
      await hydratePushVaultFromCloud(passcode, false);
    }
    if (pushLocal && passcode) {
      const students = db.prepare("SELECT id FROM users WHERE role = 'student'").all() as Array<{ id: string }>;
      for (const s of students) {
        const pushed = await syncSingleStudentToSupabase(s.id);
        if (pushed) pushedCount += 1;
      }
    }
    return {
      cloudSynced: Boolean(passcode),
      pushedCount,
      pulledCount,
    };
  } catch (err) {
    return {
      cloudSynced: false,
      pushedCount,
      pulledCount,
      cloudSyncError: err instanceof Error ? err.message : 'Unable to sync student activity with Supabase.',
    };
  }
}

async function syncBatchContentToSqlite(forceRefresh = false): Promise<void> {
  if (inflightSqliteSync) {
    if (!forceRefresh) {
      return inflightSqliteSync;
    }
    await inflightSqliteSync.catch(() => {});
  }

  const runSync = async () => {
    const cloud = await pullBatchContent(forceRefresh);

    const courseMetaMap = new Map<string, { access_key?: string; modules_json?: string }>();
    const testMetaMap = new Map<
      string,
      {
        thumbnail_url?: string;
        folder_id?: string;
        external_url?: string;
        attachments?: Array<{ id: string; name: string; url: string; mimeType: string; sizeLabel?: string }>;
      }
    >();
    const notifMetaMap = new Map<string, { thumbnail_url?: string }>();
    const cloudMetaFolders: Array<{
      id: string;
      course_id: string;
      category: string;
      parent_folder_id: string;
      title: string;
      sort_order: number;
      created_at: string;
    }> = [];
    const materialMetaMap = new Map<
      string,
      {
        folder_id?: string;
        download_folder_id?: string;
        attached_note_id?: string;
        attached_note_title?: string;
        attached_note_file_url?: string;
      }
    >();

    let syncedAppUpdate: {
      id: string;
      version: string;
      release_notes: string;
      apk_url: string;
      enable_popup: boolean;
      force_update: boolean;
      updated_at: string;
    } | null = null;

    for (const n of cloud.notifications) {
      if (n.type === 'entity_meta_sync' && n.target_id && n.message) {
        try {
          const parsed = JSON.parse(n.message) as {
            kind?: string;
            entityType?: string;
            access_key?: string;
            modules?: unknown;
            thumbnail_url?: string;
            folder_id?: string;
            external_url?: string;
            attachments?: Array<{ id: string; name: string; url: string; mimeType: string; sizeLabel?: string }>;
            id?: string;
            course_id?: string;
            category?: string;
            parent_folder_id?: string;
            title?: string;
            sort_order?: number;
            created_at?: string;
            download_folder_id?: string;
            attached_note_id?: string;
            attached_note_title?: string;
            attached_note_file_url?: string;
            version?: string;
            release_notes?: string;
            apk_url?: string;
            enable_popup?: boolean;
            force_update?: boolean;
            updated_at?: string;
          };
          const metaKind = parsed.kind || parsed.entityType;
          if (metaKind === 'course') {
            const modulesJson = Array.isArray(parsed.modules)
              ? JSON.stringify(normalizeCourseModules(parsed.modules, { fallbackToDefaults: false }))
              : '';
            courseMetaMap.set(n.target_id, {
              access_key: parsed.access_key || '',
              modules_json: modulesJson,
            });
          } else if (metaKind === 'test') {
            testMetaMap.set(n.target_id, {
              thumbnail_url: parsed.thumbnail_url || '',
              folder_id: parsed.folder_id || '',
              external_url: parsed.external_url || '',
              attachments: Array.isArray(parsed.attachments) ? parsed.attachments : [],
            });
          } else if (metaKind === 'notification') {
            notifMetaMap.set(n.target_id, { thumbnail_url: parsed.thumbnail_url || '' });
          } else if (metaKind === 'folder' && parsed.title) {
            cloudMetaFolders.push({
              id: parsed.id || n.target_id,
              course_id: String(parsed.course_id || ''),
              category: String(parsed.category || ''),
              parent_folder_id: String(parsed.parent_folder_id || ''),
              title: String(parsed.title || ''),
              sort_order: typeof parsed.sort_order === 'number' && Number.isFinite(parsed.sort_order) ? parsed.sort_order : Number(parsed.sort_order || 0) || 0,
              created_at: String(parsed.created_at || n.created_at || new Date().toISOString()),
            });
          } else if (metaKind === 'material_meta') {
            materialMetaMap.set(n.target_id, {
              folder_id: String(parsed.folder_id || ''),
              download_folder_id: String(parsed.download_folder_id || ''),
              attached_note_id: String(parsed.attached_note_id || ''),
              attached_note_title: String(parsed.attached_note_title || ''),
              attached_note_file_url: String(parsed.attached_note_file_url || ''),
            });
          } else if (metaKind === 'app_update') {
            syncedAppUpdate = {
              id: 'latest',
              version: String(parsed.version || ''),
              release_notes: String(parsed.release_notes || ''),
              apk_url: String(parsed.apk_url || ''),
              enable_popup: Boolean(parsed.enable_popup),
              force_update: Boolean(parsed.force_update),
              updated_at: String(parsed.updated_at || n.created_at || new Date().toISOString()),
            };
          }
        } catch {
          // ignore malformed metadata row
        }
      }
    }

    db.exec('BEGIN');
    try {
      db.exec('DELETE FROM courses;');
      const upsertCourse = db.prepare(`
        INSERT OR REPLACE INTO courses (id, title, class_name, academic_session, description, banner_url, logo_url, price_label, access_key, modules_json, is_active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const c of cloud.courses) {
        const meta = courseMetaMap.get(String(c.id));
        const accessKey = String(meta?.access_key ?? c.access_key ?? '').trim();
        const modulesJson = meta?.modules_json || '';
        upsertCourse.run(
          String(c.id),
          normalizeCourseTitle(c.title, c.id),
          String(c.class_name || '10th'),
          String(c.academic_session || ''),
          String(c.description || ''),
          normalizeCourseBanner(c.banner_url),
          String(c.logo_url || ''),
          normalizePriceLabel(c.price_label, accessKey),
          accessKey,
          modulesJson,
          c.is_active === false || c.is_active === 0 ? 0 : 1,
          String(c.created_at || new Date().toISOString()),
          String(c.updated_at || c.created_at || new Date().toISOString())
        );
      }

      db.exec('DELETE FROM folders;');
      const upsertFolder = db.prepare(`
        INSERT OR REPLACE INTO folders (id, course_id, category, parent_folder_id, title, sort_order, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (const f of [...(cloud.folders || []), ...cloudMetaFolders]) {
        const rawOrder = (f as { sort_order?: unknown }).sort_order;
        const sortOrder = typeof rawOrder === 'number' && Number.isFinite(rawOrder) ? rawOrder : Number(rawOrder || 0) || 0;
        upsertFolder.run(
          String(f.id),
          String(f.course_id || ''),
          String(f.category || ''),
          String(f.parent_folder_id || ''),
          normalizeBrandText(f.title || ''),
          sortOrder,
          String(f.created_at || new Date().toISOString())
        );
      }

      db.exec('DELETE FROM study_materials;');
      const upsertMaterial = db.prepare(`
        INSERT OR REPLACE INTO study_materials (id, course_id, category, subject, title, description, teacher_name, file_url, video_url, thumbnail_url, duration_seconds, file_size_label, chapter_number, content_body, created_at, folder_id, download_folder_id, attached_note_id, attached_note_title, attached_note_file_url)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const m of cloud.materials as any[]) {
        const matId = String(m.id);
        const matMeta = materialMetaMap.get(matId);
        upsertMaterial.run(
          matId,
          String(m.course_id || ''),
          String(m.category || 'dpps'),
          String(m.subject || ''),
          normalizeBrandText(m.title || ''),
          normalizeBrandText(m.description || ''),
          String(m.teacher_name || ''),
          String(m.file_url || ''),
          String(m.video_url || ''),
          String(m.thumbnail_url || ''),
          Number(m.duration_seconds || 0),
          String(m.file_size_label || ''),
          Number(m.chapter_number || 1),
          normalizeBrandText(m.content_body || ''),
          String(m.created_at || new Date().toISOString()),
          String(matMeta?.folder_id ?? m.folder_id ?? ''),
          String(matMeta?.download_folder_id ?? m.download_folder_id ?? ''),
          String(matMeta?.attached_note_id ?? m.attached_note_id ?? ''),
          String(matMeta?.attached_note_title ?? m.attached_note_title ?? ''),
          String(matMeta?.attached_note_file_url ?? m.attached_note_file_url ?? '')
        );
      }

      db.exec('DELETE FROM live_classes;');
      const upsertLive = db.prepare(`
        INSERT OR REPLACE INTO live_classes (id, course_id, title, subject, teacher_name, thumbnail_url, scheduled_start, scheduled_end, status_override, meeting_url, recording_url, duration_label, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const lc of cloud.liveClasses) {
        upsertLive.run(
          String(lc.id),
          String(lc.course_id || ''),
          normalizeBrandText(lc.title || ''),
          String(lc.subject || ''),
          String(lc.teacher_name || ''),
          String(lc.thumbnail_url || ''),
          String(lc.scheduled_start || ''),
          String(lc.scheduled_end || ''),
          String(lc.status_override || 'auto'),
          String(lc.meeting_url || ''),
          String(lc.recording_url || ''),
          String(lc.duration_label || ''),
          String(lc.created_at || new Date().toISOString())
        );
      }

      db.exec('DELETE FROM tests;');
      const upsertTest = db.prepare(`
        INSERT OR REPLACE INTO tests (id, course_id, folder_id, title, subject, description, thumbnail_url, duration_minutes, total_marks, scheduled_date, questions_json, attachments_json, external_url, is_published, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const t of cloud.tests) {
        const qJson = typeof t.questions_json === 'string' ? t.questions_json : JSON.stringify(t.questions_json || []);
        const meta = testMetaMap.get(String(t.id));
        const thumbUrl = String(meta?.thumbnail_url ?? t.thumbnail_url ?? '').trim();
        const folderId = String(meta?.folder_id ?? (t as unknown as Record<string, unknown>).folder_id ?? '').trim();
        const externalUrl = String(meta?.external_url ?? (t as unknown as Record<string, unknown>).external_url ?? '').trim();
        const attachmentsJson = JSON.stringify(Array.isArray(meta?.attachments) ? meta.attachments : []);
        upsertTest.run(
          String(t.id),
          String(t.course_id || ''),
          folderId,
          normalizeBrandText(t.title || ''),
          String(t.subject || ''),
          normalizeBrandText(t.description || ''),
          thumbUrl,
          Number(t.duration_minutes || 30),
          Number(t.total_marks || 0),
          String(t.scheduled_date || ''),
          qJson,
          attachmentsJson,
          externalUrl,
          t.is_published === false || t.is_published === 0 ? 0 : 1,
          String(t.created_at || new Date().toISOString())
        );
      }

      db.exec('DELETE FROM notifications WHERE user_id IS NULL;');
      const broadcastNotifs = cloud.notifications.filter(
        (n) =>
          !n.user_id &&
          n.type !== 'student_activity_sync' &&
          n.type !== 'entity_meta_sync' &&
          n.type !== 'support_ticket_sync'
      );
      const upsertNotif = db.prepare(`
        INSERT OR REPLACE INTO notifications (id, user_id, type, title, message, thumbnail_url, target_screen, target_id, created_at)
        VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const n of broadcastNotifs) {
        const meta = notifMetaMap.get(String(n.id));
        const thumbUrl = String(meta?.thumbnail_url ?? n.thumbnail_url ?? '').trim();
        upsertNotif.run(
          String(n.id),
          String(n.type || 'announcement'),
          normalizeBrandText(n.title || ''),
          normalizeBrandText(n.message || ''),
          thumbUrl,
          String(n.target_screen || 'home'),
          String(n.target_id || ''),
          String(n.created_at || new Date().toISOString())
        );
      }

      if (syncedAppUpdate && (syncedAppUpdate.version || syncedAppUpdate.apk_url)) {
        db.prepare(`
          INSERT OR REPLACE INTO app_updates (id, version, release_notes, apk_url, enable_popup, force_update, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(
          'latest',
          syncedAppUpdate.version,
          syncedAppUpdate.release_notes,
          syncedAppUpdate.apk_url,
          syncedAppUpdate.enable_popup ? 1 : 0,
          syncedAppUpdate.force_update ? 1 : 0,
          syncedAppUpdate.updated_at
        );
      } else {
        db.exec('DELETE FROM app_updates;');
      }

      db.exec('COMMIT');
      hasInitialBatchSqliteSync = true;
    } catch (txErr) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore if transaction already closed
      }
      throw txErr;
    }
  };

  const promise = runSync().finally(() => {
    if (inflightSqliteSync === promise) {
      inflightSqliteSync = null;
    }
  });
  inflightSqliteSync = promise;
  return promise;
}

interface AuthenticatedRequest extends express.Request {
  sessionToken?: string;
  authUser?: {
    id: string;
    student_code: string;
    full_name: string;
    mobile: string;
    email: string;
    role: 'student' | 'admin';
    avatar_url: string;
    class_name: string;
    batch_name: string;
    is_active: number;
    batch_unlocked: number;
    active_session_token: string;
    presence_status?: string;
    presence_activity?: string;
    presence_updated_at?: string;
    created_at: string;
    updated_at: string;
  };
}

function getEffectiveLiveStatus(row: {
  scheduled_start: string;
  scheduled_end: string;
  status_override: string;
}): 'live' | 'upcoming' | 'completed' {
  if (row.status_override === 'live') return 'live';
  if (row.status_override === 'upcoming') return 'upcoming';
  if (row.status_override === 'completed') return 'completed';
  const now = Date.now();
  const start = Date.parse(row.scheduled_start);
  const end = Date.parse(row.scheduled_end);
  if (!Number.isNaN(start) && !Number.isNaN(end)) {
    if (now < start) return 'upcoming';
    if (now >= start && now <= end) return 'live';
    return 'completed';
  }
  return 'upcoming';
}

function getUnlockedCourseIdSet(userId: string): Set<string> {
  const rows = db.prepare('SELECT course_id FROM course_unlocks WHERE user_id = ?').all(userId) as Array<{
    course_id: string;
  }>;
  return new Set(rows.map((r) => r.course_id));
}

function isCourseUnlockedForUser(
  user: AuthenticatedRequest['authUser'] | undefined,
  courseId: string,
  courseAccessKey: string,
  unlockedSet: Set<string>
): boolean {
  if (!user) return false;
  if (user.role === 'admin') return true;
  const trimmedKey = String(courseAccessKey || '').trim();
  if (!trimmedKey) {
    // Courses without an admin-set access key are Free Courses open to all students
    return true;
  }
  const defaultKey = process.env.BATCH_ACCESS_KEY?.trim() || 'PRIMESTUDY999+';
  if (unlockedSet.has(courseId)) return true;
  if (trimmedKey === defaultKey && user.batch_unlocked === 1) return true;
  return false;
}

function getCourseLockMapForUser(user: AuthenticatedRequest['authUser']): {
  unlockedSet: Set<string>;
  coursesById: Map<string, { id: string; access_key: string }>;
} {
  const unlockedSet = user ? getUnlockedCourseIdSet(user.id) : new Set<string>();
  const allCourses = db.prepare('SELECT id, access_key FROM courses WHERE is_active = 1').all() as Array<{
    id: string;
    access_key: string;
  }>;
  const coursesById = new Map<string, { id: string; access_key: string }>();
  for (const c of allCourses) {
    coursesById.set(c.id, c);
  }
  return { unlockedSet, coursesById };
}

function isEntityUnlockedForUser(
  user: AuthenticatedRequest['authUser'] | undefined,
  courseId: string,
  unlockedSet: Set<string>,
  coursesById: Map<string, { id: string; access_key: string }>
): boolean {
  if (!user) return false;
  if (user.role === 'admin') return true;
  const cid = String(courseId || '').trim();
  if (cid && coursesById.has(cid)) {
    const c = coursesById.get(cid)!;
    return isCourseUnlockedForUser(user, c.id, c.access_key, unlockedSet);
  }
  if (user.batch_unlocked === 1) return true;
  return unlockedSet.size > 0;
}

function sanitizeUser(row: AuthenticatedRequest['authUser']) {
  if (!row) return null;
  const unlockedIds = Array.from(getUnlockedCourseIdSet(row.id));
  return {
    id: row.id,
    studentCode: row.student_code,
    fullName: row.full_name,
    mobile: row.mobile,
    email: row.email || '',
    role: row.role,
    avatarUrl: row.avatar_url || '',
    className: row.class_name,
    batchName: normalizeStudentBatchName(row.batch_name),
    isActive: row.is_active === 1,
    batchUnlocked: row.role === 'admin' || row.batch_unlocked === 1 || unlockedIds.length > 0,
    unlockedCourseIds: unlockedIds,
    activeSessionToken: row.active_session_token || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function isUserBatchUnlocked(user: AuthenticatedRequest['authUser'] | undefined): boolean {
  if (!user) return false;
  if (user.role === 'admin' || user.batch_unlocked === 1) return true;
  return getUnlockedCourseIdSet(user.id).size > 0;
}

function requireAuth(req: AuthenticatedRequest, res: express.Response, next: express.NextFunction): void {
  const session = extractSession(req);
  if (!session) {
    res.status(401).json({ error: 'Authentication required. Please log in.', code: 'AUTH_REQUIRED' });
    return;
  }
  let user = db.prepare('SELECT * FROM users WHERE id = ?').get(session.userId) as
    | AuthenticatedRequest['authUser']
    | undefined;
  if (!user && session.role === 'admin') {
    user = ensureActiveAdminRow(session.userId);
  }
  if (!user) {
    clearSessionCookie(res);
    res.status(401).json({
      error: 'Session expired. Please log in again.',
      code: 'SESSION_EXPIRED',
    });
    return;
  }
  if (isAdminUserRow(user)) {
    if (user.is_active !== 1) {
      db.prepare('UPDATE users SET is_active = 1, updated_at = ? WHERE id = ?').run(
        new Date().toISOString(),
        user.id
      );
      user = { ...user, is_active: 1 };
    }
  } else if (user.is_active !== 1) {
    res.status(403).json({
      error: 'Your account has been suspended by an administrator.',
      code: 'ACCOUNT_SUSPENDED',
      suspended: true,
    });
    return;
  }
  if (
    user.role === 'student' &&
    user.active_session_token &&
    session.sessionToken &&
    session.sessionToken !== user.active_session_token
  ) {
    clearSessionCookie(res);
    res.status(401).json({
      error: 'You have been logged out because your account was signed in on another device.',
      code: 'SESSION_REPLACED',
    });
    return;
  }
  req.sessionToken = session.sessionToken;
  req.authUser = user;
  next();
}

function requireAdmin(req: AuthenticatedRequest, res: express.Response, next: express.NextFunction): void {
  requireAuth(req, res, () => {
    if (req.authUser?.role !== 'admin') {
      res.status(403).json({ error: 'Administrator privileges required.' });
      return;
    }
    next();
  });
}

function isAllowedNativeOrAppOrigin(origin: string): boolean {
  if (!origin) return false;
  if (
    origin === 'capacitor://localhost' ||
    origin === 'ionic://localhost' ||
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
  ) {
    return true;
  }
  const appUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (appUrl) {
    try {
      if (new URL(origin).origin === new URL(appUrl).origin) return true;
    } catch {
      // ignore invalid APP_URL
    }
  }
  return false;
}

function applyApiCorsHeaders(req: express.Request, res: express.Response): void {
  const origin = String(req.headers.origin || '').trim();
  if (!origin || !isAllowedNativeOrAppOrigin(origin)) return;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Requested-With, X-Apk-Filename, X-File-Name, X-File-Mime, X-Upload-Id, X-Chunk-Index, X-Total-Chunks, X-Admin-Passcode'
  );
}

async function startServer() {
  loadPersistedPushSubscriptions();
  const app = express();
  app.set('trust proxy', 1);
  const jsonParser = express.json({ limit: '250mb' });
  const urlencodedParser = express.urlencoded({ limit: '250mb', extended: true });
  app.use((req, res, next) => {
    if (req.originalUrl.startsWith('/api/test-portal/s/')) {
      next();
      return;
    }
    jsonParser(req, res, next);
  });
  app.use((req, res, next) => {
    if (req.originalUrl.startsWith('/api/test-portal/s/')) {
      next();
      return;
    }
    urlencodedParser(req, res, next);
  });
  app.use('/api', (req, res, next) => {
    applyApiCorsHeaders(req, res);
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });
  app.use('/api', verifyCsrfIfCookieAuth);

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: Date.now() });
  });

  // ==================== WEB PUSH SUBSCRIPTIONS ====================
  app.get('/api/push/vapid-public-key', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json({ publicKey: VAPID_KEYS.publicKey });
  });

  app.post('/api/push/subscribe', requireAuth, (req: AuthenticatedRequest, res) => {
    const endpoint = String(req.body?.endpoint || '').trim();
    const p256dh = String(req.body?.keys?.p256dh || '').trim();
    const auth = String(req.body?.keys?.auth || '').trim();
    if (!endpoint || !p256dh || !auth || !endpoint.startsWith('https://')) {
      res.status(400).json({ error: 'Valid push subscription payload is required.' });
      return;
    }
    const existing = db
      .prepare('SELECT id FROM push_subscriptions WHERE endpoint = ?')
      .get(endpoint) as { id: string } | undefined;
    const nowIso = new Date().toISOString();
    const userAgent = String(req.headers['user-agent'] || '').slice(0, 200);
    if (existing) {
      db.prepare('UPDATE push_subscriptions SET user_id = ?, p256dh = ?, auth = ?, user_agent = ? WHERE id = ?').run(
        req.authUser!.id,
        p256dh,
        auth,
        userAgent,
        existing.id
      );
    } else {
      db.prepare(
        'INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(generateId('psh'), req.authUser!.id, endpoint, p256dh, auth, userAgent, nowIso);
    }
    savePersistedPushSubscriptions();
    res.json({ success: true });
  });

  app.delete('/api/push/unsubscribe', requireAuth, (req: AuthenticatedRequest, res) => {
    const endpoint = String(req.body?.endpoint || '').trim();
    if (endpoint) {
      db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?').run(
        endpoint,
        req.authUser!.id
      );
      savePersistedPushSubscriptions();
    }
    res.json({ success: true });
  });

  // ==================== AUTH ROUTES ====================
  function resolveSupabaseOtpEdgeUrl(): string {
    const fallback = 'https://hpcjpczhqjsmygjuexzq.supabase.co/functions/v1/hyper-function';
    for (const candidate of [process.env.SUPABASE_OTP_FUNCTION_URL, process.env.VITE_SUPABASE_OTP_FUNCTION_URL]) {
      const cleaned = typeof candidate === 'string' ? candidate.trim().replace(/^["']|["']$/g, '') : '';
      if (!cleaned) continue;
      try {
        const parsed = new URL(cleaned);
        if (parsed.protocol === 'https:' && parsed.pathname.includes('/functions/v1/')) {
          return parsed.toString();
        }
      } catch {
        // ignore invalid env override
      }
    }
    return fallback;
  }

  async function callSupabaseOtpEdge(payload: Record<string, string>): Promise<{ ok: boolean; status: string; details: string }> {
    const edgeUrl = resolveSupabaseOtpEdgeUrl();
    const keyCandidates = [
      process.env.SUPABASE_PUBLISHABLE_KEY,
      process.env.VITE_SUPABASE_PUBLISHABLE_KEY,
      process.env.SUPABASE_ANON_KEY,
      process.env.VITE_SUPABASE_ANON_KEY,
    ]
      .map((v) => (typeof v === 'string' ? v.trim().replace(/^["']|["']$/g, '') : ''))
      .filter(Boolean);
    const anonKey =
      keyCandidates.find((k) => k.startsWith('sb_publishable_') || k.startsWith('sb_secret_')) ||
      keyCandidates[0] ||
      '';
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (anonKey) {
        headers.apikey = anonKey;
        if (anonKey.startsWith('eyJ')) {
          headers.Authorization = `Bearer ${anonKey}`;
        }
      }

      const response = await fetch(edgeUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      const rawText = await response.text();
      let parsed: { Status?: unknown; Details?: unknown; message?: unknown; error?: unknown; msg?: unknown } = {};
      try {
        parsed = JSON.parse(rawText);
      } catch {
        return {
          ok: false,
          status: 'Error',
          details: `OTP service returned an invalid response (HTTP ${response.status}). Check your Supabase Edge Function URL.`,
        };
      }
      const status = typeof parsed.Status === 'string' ? parsed.Status : '';
      const details =
        (typeof parsed.Details === 'string' && parsed.Details.trim()) ||
        (typeof parsed.message === 'string' && parsed.message.trim()) ||
        (typeof parsed.error === 'string' && parsed.error.trim()) ||
        (typeof parsed.msg === 'string' && parsed.msg.trim()) ||
        '';
      return {
        ok: response.ok && status === 'Success',
        status,
        details,
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  app.post('/api/auth/request-otp', async (req, res) => {
    const mobile = normalizeMobile(req.body?.mobile);
    const purpose = String(req.body?.purpose || 'signup');
    if (!mobile) {
      res.status(400).json({ error: 'Please enter a valid 10-digit Indian mobile number.' });
      return;
    }
    if (purpose === 'change_mobile') {
      res.status(400).json({ error: 'Registered mobile number cannot be changed once registered.' });
      return;
    }
    if (!['signup', 'login', 'reset'].includes(purpose)) {
      res.status(400).json({ error: 'Invalid OTP purpose.' });
      return;
    }

    const existingUser = db.prepare('SELECT id, role, is_active FROM users WHERE mobile = ?').get(mobile) as
      | { id: string; role: string; is_active: number }
      | undefined;
    const isAdminMobileOrRole = mobile === '9999999999' || existingUser?.role === 'admin';
    const cloudState = isAdminMobileOrRole
      ? null
      : await resolveCloudStudentAuthState(mobile, existingUser?.id).catch(() => null);
    if (
      !isAdminMobileOrRole &&
      (cloudState?.isActive === false ||
        (existingUser && existingUser.is_active !== 1 && cloudState?.isActive !== true))
    ) {
      if (existingUser && cloudState?.isActive === false) {
        db.prepare('UPDATE users SET is_active = 0 WHERE id = ?').run(existingUser.id);
      }
      res.status(403).json({
        error: 'Your account has been suspended by an administrator.',
        code: 'ACCOUNT_SUSPENDED',
        suspended: true,
      });
      return;
    }
    if (purpose === 'reset' && !existingUser && !cloudState?.cloudUserId) {
      res.status(404).json({ error: 'No student account found with this mobile number.' });
      return;
    }

    try {
      const edgeRes = await callSupabaseOtpEdge({
        action: 'send',
        phone: mobile,
      });
      if (!edgeRes.ok || !edgeRes.details) {
        res.status(502).json({
          error: edgeRes.details || 'Failed to send OTP via SMS.',
        });
        return;
      }

      const sessionId = edgeRes.details;
      const expiresAt = Date.now() + 10 * 60 * 1000;
      const nowIso = new Date().toISOString();

      db.prepare('UPDATE otp_codes SET used = 1 WHERE mobile = ? AND purpose = ? AND used = 0').run(mobile, purpose);
      db.prepare(`
        INSERT INTO otp_codes (id, mobile, purpose, code_hash, expires_at, attempts, used, created_at)
        VALUES (?, ?, ?, ?, ?, 0, 0, ?)
      `).run(generateId('otp'), mobile, purpose, sessionId, expiresAt, nowIso);

      res.json({
        success: true,
        sessionId,
        message: 'We are calling on your mobile number now. Please answer the automated voice call to hear the 6 digit code.',
      });
    } catch (err) {
      const causeCode =
        err && typeof err === 'object' && 'cause' in err && err.cause && typeof err.cause === 'object' && 'code' in err.cause
          ? String((err.cause as { code?: unknown }).code || '')
          : '';
      const msg =
        err instanceof Error && err.name === 'AbortError'
          ? 'OTP gateway timed out. Please try again.'
          : causeCode
            ? `Unable to reach OTP service (${causeCode}). Check your Supabase Edge Function URL.`
            : 'Unable to reach OTP service. Please try again.';
      res.status(502).json({ error: msg });
    }
  });

  async function verifyAndConsumeOtp(
    mobile: string,
    purpose: string,
    otpInput: unknown,
    clientSessionId?: unknown
  ): Promise<{ ok: boolean; error?: string }> {
    const code = typeof otpInput === 'string' ? otpInput.trim() : '';
    if (!/^\d{4,6}$/.test(code)) {
      return { ok: false, error: 'Please enter the numeric OTP sent to your mobile.' };
    }
    const row = db
      .prepare('SELECT * FROM otp_codes WHERE mobile = ? AND purpose = ? AND used = 0 ORDER BY created_at DESC LIMIT 1')
      .get(mobile, purpose) as
      | { id: string; code_hash: string; expires_at: number; attempts: number }
      | undefined;
    if (!row || !row.code_hash) {
      return { ok: false, error: 'No active OTP session found. Please request a new OTP.' };
    }
    if (Date.now() > row.expires_at) {
      db.prepare('UPDATE otp_codes SET used = 1 WHERE id = ?').run(row.id);
      return { ok: false, error: 'OTP has expired. Please request a new OTP.' };
    }
    if (row.attempts >= 5) {
      db.prepare('UPDATE otp_codes SET used = 1 WHERE id = ?').run(row.id);
      return { ok: false, error: 'Too many failed OTP attempts. Please request a new OTP.' };
    }

    if (typeof clientSessionId === 'string' && clientSessionId.trim() !== '') {
      const submitted = clientSessionId.trim();
      const storedBuf = Buffer.from(row.code_hash, 'utf8');
      const submittedBuf = Buffer.from(submitted, 'utf8');
      if (storedBuf.length !== submittedBuf.length || !crypto.timingSafeEqual(storedBuf, submittedBuf)) {
        return { ok: false, error: 'OTP session expired or mismatched. Please request a new OTP.' };
      }
    }

    try {
      const verifyRes = await callSupabaseOtpEdge({
        action: 'verify',
        sessionId: row.code_hash,
        otp: code,
      });
      if (!verifyRes.ok) {
        db.prepare('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?').run(row.id);
        return {
          ok: false,
          error: verifyRes.details || 'Invalid or expired OTP.',
        };
      }
      db.prepare('UPDATE otp_codes SET used = 1 WHERE id = ?').run(row.id);
      return { ok: true };
    } catch {
      return { ok: false, error: 'Unable to verify OTP with SMS service. Please try again.' };
    }
  }

  app.post('/api/auth/signup', async (req, res) => {
    const fullName = String(req.body?.fullName || '').trim();
    const mobile = normalizeMobile(req.body?.mobile);
    const email = String(req.body?.email || '').trim().slice(0, 120);
    const password = String(req.body?.password || '');
    const otp = req.body?.otp;
    const sessionId = req.body?.sessionId;

    if (fullName.length < 2 || fullName.length > 80) {
      res.status(400).json({ error: 'Full name must be between 2 and 80 characters.' });
      return;
    }
    if (!mobile) {
      res.status(400).json({ error: 'Valid 10-digit mobile number is required.' });
      return;
    }
    if (password.length < 6 || password.length > 100) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }

    let existing = db.prepare('SELECT * FROM users WHERE mobile = ?').get(mobile) as
      | AuthenticatedRequest['authUser']
      | undefined;
    if (!existing) {
      await syncAllStudentsWithSupabase(false).catch(() => {});
      existing = db.prepare('SELECT * FROM users WHERE mobile = ?').get(mobile) as
        | AuthenticatedRequest['authUser']
        | undefined;
    }
    const cloudSignupState = await resolveCloudStudentAuthState(mobile, existing?.id).catch(() => null);
    if (
      cloudSignupState?.isActive === false ||
      (existing && existing.is_active !== 1 && cloudSignupState?.isActive !== true)
    ) {
      if (existing && cloudSignupState?.isActive === false) {
        db.prepare('UPDATE users SET is_active = 0 WHERE id = ?').run(existing.id);
      }
      res.status(403).json({
        error: 'Your account has been suspended by an administrator.',
        code: 'ACCOUNT_SUSPENDED',
        suspended: true,
      });
      return;
    }

    const otpCheck = await verifyAndConsumeOtp(mobile, 'signup', otp, sessionId);
    if (!otpCheck.ok) {
      res.status(400).json({ error: otpCheck.error });
      return;
    }

    const nowIso = new Date().toISOString();
    const passwordHash = hashPassword(password);
    const deviceSessionToken = crypto.randomUUID();
    let userId: string;

    if (existing) {
      userId = existing.id;
      const shouldReplaceName = !existing.full_name || /^Student\s+\d{4}$/.test(existing.full_name.trim());
      const nextFullName = shouldReplaceName ? fullName : existing.full_name;
      const nextEmail = existing.email || email;
      db.prepare(
        `UPDATE users
         SET full_name = ?, email = ?, password_hash = ?, active_session_token = ?, updated_at = ?
         WHERE id = ?`
      ).run(nextFullName, nextEmail, passwordHash, deviceSessionToken, nowIso, userId);

      // Restore unlocked status from Supabase if unlocked on another device
      const remoteProfile = await fetchUserProfileFromSupabase(userId, mobile).catch(() => null);
      if (remoteProfile?.batch_unlocked) {
        db.prepare('UPDATE users SET batch_unlocked = 1 WHERE id = ?').run(userId);
      }
      try {
        const cloud = await pullBatchContent(true);
        for (const row of cloud.notifications.filter((n) => n.type === 'student_activity_sync')) {
          const parsed = JSON.parse(row.message) as StudentActivitySnapshot;
          if (parsed.student?.mobile === mobile) {
            if (parsed.student?.batch_unlocked === 1) {
              db.prepare('UPDATE users SET batch_unlocked = 1 WHERE id = ?').run(userId);
            }
            for (const cid of parsed.student?.unlocked_course_ids || []) {
              if (cid) {
                db.prepare('INSERT OR IGNORE INTO course_unlocks (user_id, course_id, unlocked_at) VALUES (?, ?, ?)').run(
                  userId,
                  cid,
                  nowIso
                );
              }
            }
            break;
          }
        }
      } catch {
        // ignore cloud lookup warning
      }
    } else {
      userId = generateId('stu');
      const studentCode = nextStudentCode();
      db.prepare(`
        INSERT INTO users (id, student_code, full_name, mobile, email, password_hash, role, avatar_url, class_name, batch_name, is_active, batch_unlocked, active_session_token, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'student', '', '10th', 'Abhay Batch', 1, 0, ?, ?, ?)
      `).run(userId, studentCode, fullName, mobile, email, passwordHash, deviceSessionToken, nowIso, nowIso);

      // Welcome notification
      db.prepare(`
        INSERT INTO notifications (id, user_id, type, title, message, target_screen, target_id, created_at)
        VALUES (?, ?, 'announcement', ?, ?, 'home', '', ?)
      `).run(
        generateId('ntf'),
        userId,
        'Welcome to Prime Study',
        `Hello ${fullName}! Your student account (${studentCode}) is active. Enter your Access Key to unlock study resources.`,
        nowIso
      );
    }

    await syncStudentWithTimeout(userId);

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as AuthenticatedRequest['authUser'];
    const token = signSessionToken({ userId, role: user!.role, sessionToken: deviceSessionToken });
    setSessionCookie(res, token);
    res.status(existing ? 200 : 201).json({ user: sanitizeUser(user), token, sessionToken: deviceSessionToken });
  });

  app.post('/api/auth/login', async (req, res) => {
    const mobile = normalizeMobile(req.body?.mobile);
    const mode = String(req.body?.mode || 'password');
    const password = String(req.body?.password || '');
    const otp = req.body?.otp;
    const sessionId = req.body?.sessionId;

    if (!mobile) {
      res.status(400).json({ error: 'Please enter a valid 10-digit mobile number.' });
      return;
    }
    let user = db.prepare('SELECT * FROM users WHERE mobile = ?').get(mobile) as
      | (AuthenticatedRequest['authUser'] & { password_hash: string })
      | undefined;

    if (!user) {
      await syncAllStudentsWithSupabase(false).catch(() => {});
      user = db.prepare('SELECT * FROM users WHERE mobile = ?').get(mobile) as
        | (AuthenticatedRequest['authUser'] & { password_hash: string })
        | undefined;
    }

    const isAdminLoginUser = isAdminUserRow(user) || mobile === '9999999999';
    const cloudLoginState = isAdminLoginUser
      ? null
      : await resolveCloudStudentAuthState(mobile, user?.id).catch(() => null);
    if (user && isAdminLoginUser && user.is_active !== 1) {
      db.prepare('UPDATE users SET is_active = 1, updated_at = ? WHERE id = ?').run(
        new Date().toISOString(),
        user.id
      );
      user.is_active = 1;
    } else if (user && cloudLoginState) {
      const effectiveActive =
        cloudLoginState.isActive !== undefined && (!cloudLoginState.syncedAt || cloudLoginState.syncedAt >= user.updated_at)
          ? cloudLoginState.isActive
            ? 1
            : 0
          : user.is_active;
      if (effectiveActive !== user.is_active) {
        db.prepare('UPDATE users SET is_active = ?, updated_at = ? WHERE id = ?').run(
          effectiveActive,
          cloudLoginState.syncedAt || new Date().toISOString(),
          user.id
        );
        user.is_active = effectiveActive;
      }
    }

    if (mode === 'otp') {
      if (
        !isAdminLoginUser &&
        (cloudLoginState?.isActive === false || (user && user.is_active !== 1))
      ) {
        res.status(403).json({
          error: 'Your account has been suspended by an administrator.',
          code: 'ACCOUNT_SUSPENDED',
          suspended: true,
        });
        return;
      }
      const otpCheck = await verifyAndConsumeOtp(mobile, 'login', otp, sessionId);
      if (!otpCheck.ok) {
        res.status(401).json({ error: otpCheck.error });
        return;
      }
      if (!user) {
        const userId = cloudLoginState?.cloudUserId || generateId('stu');
        const studentCode = cloudLoginState?.studentCode || nextStudentCode();
        const nowIso = new Date().toISOString();
        const fullName = cloudLoginState?.fullName || `Student ${mobile.slice(-4)}`;
        const passwordHash = hashPassword(crypto.randomBytes(16).toString('hex'));

        db.prepare(`
          INSERT INTO users (id, student_code, full_name, mobile, email, password_hash, role, avatar_url, class_name, batch_name, is_active, batch_unlocked, active_session_token, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, 'student', ?, '10th', 'Abhay Batch', 1, ?, '', ?, ?)
        `).run(
          userId,
          studentCode,
          fullName,
          mobile,
          cloudLoginState?.email || '',
          passwordHash,
          cloudLoginState?.avatarUrl || '',
          cloudLoginState?.batchUnlocked ? 1 : 0,
          nowIso,
          nowIso
        );

        user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as AuthenticatedRequest['authUser'] & {
          password_hash: string;
        };
      }
    } else {
      if (!user) {
        res.status(401).json({ error: 'No account found for this mobile number.' });
        return;
      }
      if (!isAdminLoginUser && (user.is_active !== 1 || cloudLoginState?.isActive === false)) {
        res.status(403).json({
          error: 'Your account has been suspended by an administrator.',
          code: 'ACCOUNT_SUSPENDED',
          suspended: true,
        });
        return;
      }
      if (!password || !verifyPassword(password, user.password_hash)) {
        res.status(401).json({ error: 'Invalid mobile number or password.' });
        return;
      }
    }

    // Restore unlocked status from Supabase if student unlocked on another device
    if (user!.role === 'student' && user!.batch_unlocked !== 1) {
      const remoteProfile = await fetchUserProfileFromSupabase(user!.id, user!.mobile).catch(() => null);
      if (remoteProfile?.batch_unlocked) {
        db.prepare('UPDATE users SET batch_unlocked = 1 WHERE id = ?').run(user!.id);
      } else {
        try {
          const cloud = await pullBatchContent(true);
          for (const row of cloud.notifications.filter((n) => n.type === 'student_activity_sync')) {
            const parsed = JSON.parse(row.message) as StudentActivitySnapshot;
            if (parsed.student?.mobile === user!.mobile && parsed.student?.batch_unlocked === 1) {
              db.prepare('UPDATE users SET batch_unlocked = 1 WHERE id = ?').run(user!.id);
              break;
            }
          }
        } catch {
          // ignore
        }
      }
    }

    const deviceSessionToken = crypto.randomUUID();
    const updatedAtIso = new Date().toISOString();
    db.prepare('UPDATE users SET active_session_token = ?, updated_at = ? WHERE id = ?').run(
      deviceSessionToken,
      updatedAtIso,
      user!.id
    );
    const refreshedUser = db.prepare('SELECT * FROM users WHERE id = ?').get(user!.id) as AuthenticatedRequest['authUser'];

    if (refreshedUser?.role === 'student') {
      await syncStudentWithTimeout(refreshedUser.id);
    }

    const token = signSessionToken({ userId: refreshedUser!.id, role: refreshedUser!.role, sessionToken: deviceSessionToken });
    setSessionCookie(res, token);
    res.json({ user: sanitizeUser(refreshedUser), token, sessionToken: deviceSessionToken });
  });

  app.post('/api/auth/reset-password', async (req, res) => {
    const mobile = normalizeMobile(req.body?.mobile);
    const otp = req.body?.otp;
    const sessionId = req.body?.sessionId;
    const newPassword = String(req.body?.newPassword || '');

    if (!mobile) {
      res.status(400).json({ error: 'Valid 10-digit mobile number is required.' });
      return;
    }
    if (newPassword.length < 6 || newPassword.length > 100) {
      res.status(400).json({ error: 'New password must be at least 6 characters.' });
      return;
    }
    let user = db.prepare('SELECT id FROM users WHERE mobile = ?').get(mobile) as { id: string } | undefined;
    if (!user) {
      await syncAllStudentsWithSupabase(false).catch(() => {});
      user = db.prepare('SELECT id FROM users WHERE mobile = ?').get(mobile) as { id: string } | undefined;
    }
    if (!user) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const otpCheck = await verifyAndConsumeOtp(mobile, 'reset', otp, sessionId);
    if (!otpCheck.ok) {
      res.status(400).json({ error: otpCheck.error });
      return;
    }

    db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
      hashPassword(newPassword),
      new Date().toISOString(),
      user.id
    );
    res.json({ success: true, message: 'Password updated successfully. Please log in.' });
  });

  app.post('/api/auth/logout', (req, res) => {
    const session = extractSession(req);
    if (session?.userId && session.role === 'student') {
      const nowIso = new Date().toISOString();
      try {
        db.prepare(
          "UPDATE users SET presence_status = 'inactive', presence_activity = '', presence_updated_at = ? WHERE id = ?"
        ).run(nowIso, session.userId);
        void syncStudentWithTimeout(session.userId, 1500).catch(() => {});
      } catch {
        // ignore non-fatal logout presence update failure
      }
    }
    clearSessionCookie(res);
    res.json({ success: true });
  });

  const studentPresenceLastCloudSync = new Map<string, number>();

  app.post('/api/student/presence', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'student') {
      res.json({ success: true, ignored: true });
      return;
    }

    const rawStatus = String(req.body?.status || '').trim().toLowerCase();
    const nextStatus = rawStatus === 'active' ? 'active' : 'inactive';
    const nextActivity =
      nextStatus === 'active'
        ? String(req.body?.activity || 'Using App').trim().slice(0, 120) || 'Using App'
        : '';
    const nowIso = new Date().toISOString();

    const prevStatus = String(user.presence_status || 'inactive').toLowerCase();
    const prevActivity = String(user.presence_activity || '');

    db.prepare(
      'UPDATE users SET presence_status = ?, presence_activity = ?, presence_updated_at = ? WHERE id = ?'
    ).run(nextStatus, nextActivity, nowIso, user.id);

    const statusChanged = prevStatus !== nextStatus;
    const activityChanged = prevActivity !== nextActivity;
    const lastSync = studentPresenceLastCloudSync.get(user.id) || 0;
    const nowMs = Date.now();
    if (statusChanged || activityChanged || nowMs - lastSync >= 15_000) {
      studentPresenceLastCloudSync.set(user.id, nowMs);
      void syncStudentWithTimeout(user.id, 2000).catch(() => {});
    }

    res.json({
      success: true,
      status: nextStatus,
      activity: nextActivity,
      updatedAt: nowIso,
    });
  });

  async function verifySessionAndCloudState(
    req: express.Request,
    res: express.Response
  ): Promise<{ user: AuthenticatedRequest['authUser']; sessionToken: string } | null> {
    const session = extractSession(req);
    if (!session) {
      res.status(401).json({ error: 'Authentication required. Please log in.', code: 'AUTH_REQUIRED' });
      return null;
    }
    let current = db.prepare('SELECT * FROM users WHERE id = ?').get(session.userId) as
      | AuthenticatedRequest['authUser']
      | undefined;
    if (!current && session.role === 'admin') {
      current = ensureActiveAdminRow(session.userId);
    }
    if (!current) {
      clearSessionCookie(res);
      res.status(401).json({ error: 'Session expired. Please log in again.', code: 'SESSION_EXPIRED' });
      return null;
    }

    if (current.role === 'student' && current.mobile !== '9999999999') {
      const cloudState = await resolveCloudStudentAuthState(current.mobile, current.id).catch(() => null);
      if (cloudState) {
        const nowIso = new Date().toISOString();
        const remoteNewer = !cloudState.syncedAt || cloudState.syncedAt >= (current.updated_at || '');
        const nextUnlocked = cloudState.batchUnlocked || current.batch_unlocked === 1 ? 1 : 0;
        const nextIsActive =
          remoteNewer && cloudState.isActive !== undefined
            ? cloudState.isActive
              ? 1
              : 0
            : current.is_active;
        const nextSessionToken =
          remoteNewer && cloudState.activeSessionToken
            ? cloudState.activeSessionToken
            : current.active_session_token || '';

        if (
          nextUnlocked !== current.batch_unlocked ||
          nextIsActive !== current.is_active ||
          nextSessionToken !== current.active_session_token
        ) {
          db.prepare(
            'UPDATE users SET is_active = ?, batch_unlocked = ?, active_session_token = ?, updated_at = ? WHERE id = ?'
          ).run(
            nextIsActive,
            nextUnlocked,
            nextSessionToken,
            cloudState.syncedAt || nowIso,
            current.id
          );
        }
        for (const cid of cloudState.unlockedCourseIds) {
          if (cid) {
            db.prepare('INSERT OR IGNORE INTO course_unlocks (user_id, course_id, unlocked_at) VALUES (?, ?, ?)').run(
              current.id,
              cid,
              nowIso
            );
          }
        }
        current = db.prepare('SELECT * FROM users WHERE id = ?').get(current.id) as
          | AuthenticatedRequest['authUser']
          | undefined;
      }
    }

    if (!current) {
      clearSessionCookie(res);
      res.status(401).json({ error: 'Session expired. Please log in again.', code: 'SESSION_EXPIRED' });
      return null;
    }

    if (isAdminUserRow(current)) {
      if (current.is_active !== 1) {
        db.prepare('UPDATE users SET is_active = 1, updated_at = ? WHERE id = ?').run(
          new Date().toISOString(),
          current.id
        );
        current = { ...current, is_active: 1 };
      }
    } else if (current.is_active !== 1) {
      res.status(403).json({
        error: 'Your account has been suspended by an administrator.',
        code: 'ACCOUNT_SUSPENDED',
        suspended: true,
        valid: false,
        user: sanitizeUser(current),
      });
      return null;
    }

    if (
      current.role === 'student' &&
      current.active_session_token &&
      session.sessionToken &&
      session.sessionToken !== current.active_session_token
    ) {
      clearSessionCookie(res);
      res.status(401).json({
        error: 'You have been logged out because your account was signed in on another device.',
        code: 'SESSION_REPLACED',
      });
      return null;
    }

    return { user: current, sessionToken: session.sessionToken || '' };
  }

  app.get('/api/auth/me', async (req, res) => {
    const verified = await verifySessionAndCloudState(req, res);
    if (!verified) return;
    res.json({ user: sanitizeUser(verified.user) });
  });

  app.get('/api/auth/session-check', async (req, res) => {
    const verified = await verifySessionAndCloudState(req, res);
    if (!verified) return;
    res.json({ ok: true, valid: true, user: sanitizeUser(verified.user) });
  });

  app.post('/api/auth/check-suspension', async (req, res) => {
    const mobile = normalizeMobile(req.body?.mobile);
    if (!mobile) {
      res.status(400).json({ error: 'Valid 10-digit mobile number is required.' });
      return;
    }
    if (mobile === '9999999999') {
      res.json({ isActive: true });
      return;
    }
    const adminByMobile = db.prepare("SELECT id FROM users WHERE mobile = ? AND role = 'admin' LIMIT 1").get(mobile);
    if (adminByMobile) {
      res.json({ isActive: true });
      return;
    }
    const existing = db.prepare("SELECT id, is_active, updated_at FROM users WHERE mobile = ? AND role = 'student'").get(mobile) as
      | { id: string; is_active: number; updated_at: string }
      | undefined;
    const cloudState = await resolveCloudStudentAuthState(mobile, existing?.id).catch(() => null);
    let isActive = existing ? existing.is_active === 1 : true;
    if (cloudState && cloudState.isActive !== undefined) {
      if (!existing || !cloudState.syncedAt || cloudState.syncedAt >= (existing.updated_at || '')) {
        isActive = cloudState.isActive;
        if (existing) {
          db.prepare('UPDATE users SET is_active = ?, updated_at = ? WHERE id = ?').run(
            isActive ? 1 : 0,
            cloudState.syncedAt || new Date().toISOString(),
            existing.id
          );
        }
      }
    }
    res.json({ isActive });
  });

  app.post('/api/batch/unlock', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const accessKey = String(req.body?.accessKey || '').trim();
    const targetCourseId = String(req.body?.courseId || '').trim();
    const defaultKey = process.env.BATCH_ACCESS_KEY?.trim() || 'PRIMESTUDY999+';

    if (!accessKey) {
      res.status(400).json({ error: 'Please enter an Access Key.' });
      return;
    }

    const nowIso = new Date().toISOString();
    if (targetCourseId) {
      const course = db.prepare('SELECT id, title, access_key FROM courses WHERE id = ?').get(targetCourseId) as
        | { id: string; title: string; access_key: string }
        | undefined;
      if (!course) {
        res.status(404).json({ error: 'Course not found.' });
        return;
      }
      const expectedCourseKey = String(course.access_key || '').trim() || defaultKey;
      if (accessKey !== expectedCourseKey) {
        res.status(400).json({ error: `Invalid Access Key for ${course.title}. Please check your key and try again.` });
        return;
      }
      db.prepare('INSERT OR IGNORE INTO course_unlocks (user_id, course_id, unlocked_at) VALUES (?, ?, ?)').run(
        user.id,
        course.id,
        nowIso
      );
      if (!course.access_key || expectedCourseKey === defaultKey) {
        db.prepare('UPDATE users SET batch_unlocked = 1, updated_at = ? WHERE id = ?').run(nowIso, user.id);
      }
      const existingPurchase = db
        .prepare('SELECT id FROM purchases WHERE user_id = ? AND course_id = ?')
        .get(user.id, course.id);
      if (!existingPurchase) {
        db.prepare(`
          INSERT INTO purchases (id, user_id, course_id, order_code, amount_inr, status, purchased_at)
          VALUES (?, ?, ?, ?, 999, 'Unlocked', ?)
        `).run(generateId('pur'), user.id, course.id, `KEY-${user.student_code}`, nowIso);
      }
    } else {
      const matchingCourse = db
        .prepare("SELECT id, title FROM courses WHERE is_active = 1 AND TRIM(access_key) = ? LIMIT 1")
        .get(accessKey) as { id: string; title: string } | undefined;

      if (accessKey !== defaultKey && !matchingCourse) {
        res.status(400).json({ error: 'Invalid Access Key. Please check your key and try again.' });
        return;
      }

      if (matchingCourse && accessKey !== defaultKey) {
        db.prepare('INSERT OR IGNORE INTO course_unlocks (user_id, course_id, unlocked_at) VALUES (?, ?, ?)').run(
          user.id,
          matchingCourse.id,
          nowIso
        );
        const existingPurchase = db
          .prepare('SELECT id FROM purchases WHERE user_id = ? AND course_id = ?')
          .get(user.id, matchingCourse.id);
        if (!existingPurchase) {
          db.prepare(`
            INSERT INTO purchases (id, user_id, course_id, order_code, amount_inr, status, purchased_at)
            VALUES (?, ?, ?, ?, 999, 'Unlocked', ?)
          `).run(generateId('pur'), user.id, matchingCourse.id, `KEY-${user.student_code}`, nowIso);
        }
      } else {
        db.prepare('UPDATE users SET batch_unlocked = 1, updated_at = ? WHERE id = ?').run(nowIso, user.id);
        const activeCourses = db.prepare('SELECT id, access_key FROM courses WHERE is_active = 1 ORDER BY created_at ASC').all() as Array<{
          id: string;
          access_key: string;
        }>;
        for (const c of activeCourses) {
          if (!c.access_key || c.access_key === defaultKey) {
            db.prepare('INSERT OR IGNORE INTO course_unlocks (user_id, course_id, unlocked_at) VALUES (?, ?, ?)').run(
              user.id,
              c.id,
              nowIso
            );
          }
        }
        const firstCourse = activeCourses[0];
        if (firstCourse) {
          const existingPurchase = db
            .prepare('SELECT id FROM purchases WHERE user_id = ? AND course_id = ?')
            .get(user.id, firstCourse.id);
          if (!existingPurchase) {
            db.prepare(`
              INSERT INTO purchases (id, user_id, course_id, order_code, amount_inr, status, purchased_at)
              VALUES (?, ?, ?, ?, 999, 'Unlocked', ?)
            `).run(generateId('pur'), user.id, firstCourse.id, `KEY-${user.student_code}`, nowIso);
          }
        }
      }
    }

    await syncSingleStudentToSupabase(user.id).catch(() => {});

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as AuthenticatedRequest['authUser'];
    res.json({ success: true, user: sanitizeUser(updated) });
  });

  app.post('/api/courses/:id/unlock', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const accessKey = String(req.body?.accessKey || '').trim();
    const defaultKey = process.env.BATCH_ACCESS_KEY?.trim() || 'PRIMESTUDY999+';
    const course = db.prepare('SELECT id, title, access_key FROM courses WHERE id = ?').get(req.params.id) as
      | { id: string; title: string; access_key: string }
      | undefined;
    if (!course) {
      res.status(404).json({ error: 'Course not found.' });
      return;
    }
    const expectedKey = String(course.access_key || '').trim() || defaultKey;
    if (!accessKey || accessKey !== expectedKey) {
      res.status(400).json({ error: `Invalid Access Key for ${course.title}. Please check your key and try again.` });
      return;
    }

    const nowIso = new Date().toISOString();
    db.prepare('INSERT OR IGNORE INTO course_unlocks (user_id, course_id, unlocked_at) VALUES (?, ?, ?)').run(
      user.id,
      course.id,
      nowIso
    );
    if (!course.access_key || expectedKey === defaultKey) {
      db.prepare('UPDATE users SET batch_unlocked = 1, updated_at = ? WHERE id = ?').run(nowIso, user.id);
    }

    const existingPurchase = db
      .prepare('SELECT id FROM purchases WHERE user_id = ? AND course_id = ?')
      .get(user.id, course.id);
    if (!existingPurchase) {
      db.prepare(`
        INSERT INTO purchases (id, user_id, course_id, order_code, amount_inr, status, purchased_at)
        VALUES (?, ?, ?, ?, 999, 'Unlocked', ?)
      `).run(generateId('pur'), user.id, course.id, `KEY-${user.student_code}`, nowIso);
    }

    await syncSingleStudentToSupabase(user.id).catch(() => {});
    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as AuthenticatedRequest['authUser'];
    res.json({ success: true, user: sanitizeUser(updated) });
  });

  // ==================== PROFILE ROUTES ====================
  app.put('/api/profile', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const fullName = req.body?.fullName !== undefined ? String(req.body.fullName).trim() : user.full_name;
    let avatarUrl = req.body?.avatarUrl !== undefined ? String(req.body.avatarUrl).trim() : user.avatar_url;

    const submittedMobile = req.body?.newMobile ?? req.body?.mobile;
    if (
      submittedMobile !== undefined &&
      String(submittedMobile).trim() !== '' &&
      normalizeMobile(String(submittedMobile)) !== user.mobile
    ) {
      res.status(400).json({
        error: 'Registered mobile number cannot be changed. Only your name and profile picture can be updated.',
      });
      return;
    }

    if (fullName.length < 2 || fullName.length > 80) {
      res.status(400).json({ error: 'Full name must be between 2 and 80 characters.' });
      return;
    }

    // Handle uploaded base64 avatar image safely — prefer Supabase Storage for persistence
    if (avatarUrl.startsWith('data:image/')) {
      const match = avatarUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
      if (!match) {
        res.status(400).json({ error: 'Unsupported avatar image format.' });
        return;
      }
      const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
      const buffer = Buffer.from(match[2], 'base64');
      if (buffer.length > 5 * 1024 * 1024) {
        res.status(400).json({ error: 'Avatar image must be under 5 MB.' });
        return;
      }
      const filename = `avatar_${user.id}_${Date.now()}.${ext}`;
      const mime = `image/${ext === 'jpg' ? 'jpeg' : ext}`;
      const cloudPasscode = getServerCloudAdminPasscode();
      let uploadedAvatarUrl = '';
      if (cloudPasscode && buffer.length <= 4.2 * 1024 * 1024) {
        try {
          const uploaded = await uploadBatchFile(cloudPasscode, avatarUrl, `avatar_${user.id}`, filename);
          uploadedAvatarUrl = uploaded.publicUrl;
        } catch {
          // fallback to direct bucket / local upload below
        }
      }
      if (!uploadedAvatarUrl) {
        const stored = await persistUploadedBufferAsset(buffer, mime, `avatar_${user.id}`, req, filename);
        uploadedAvatarUrl = stored.publicUrl;
      }
      avatarUrl = uploadedAvatarUrl;
    } else if (avatarUrl && !isValidHttpOrLocalUrl(avatarUrl)) {
      res.status(400).json({ error: 'Invalid avatar URL.' });
      return;
    }

    const nowIso = new Date().toISOString();
    db.prepare(`
      UPDATE users SET full_name = ?, avatar_url = ?, updated_at = ? WHERE id = ?
    `).run(fullName, avatarUrl, nowIso, user.id);

    if (user.role === 'student') {
      await syncStudentWithTimeout(user.id);
    }

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as AuthenticatedRequest['authUser'];
    res.json({ user: sanitizeUser(updated) });
  });

  app.get('/api/profile/purchases', requireAuth, (req: AuthenticatedRequest, res) => {
    const rows = db
      .prepare(
        `SELECT p.*, c.title as course_title, c.class_name, c.academic_session,
          COALESCE(c.banner_url, '') as banner_url,
          COALESCE(c.description, '') as description
         FROM purchases p
         LEFT JOIN courses c ON c.id = p.course_id
         WHERE p.user_id = ?
         ORDER BY p.purchased_at DESC`
      )
      .all(req.authUser!.id);
    res.json({ purchases: rows });
  });

  app.get('/api/profile/certificates', requireAuth, (req: AuthenticatedRequest, res) => {
    const rows = db
      .prepare(
        `SELECT cert.*, c.title as course_title, c.class_name, c.academic_session
         FROM certificates cert
         LEFT JOIN courses c ON c.id = cert.course_id
         WHERE cert.user_id = ?
         ORDER BY cert.issued_at DESC`
      )
      .all(req.authUser!.id);
    res.json({ certificates: rows });
  });

  // ==================== COURSES & STUDY MATERIALS ====================
  app.get('/api/courses', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      await syncBatchContentToSqlite(req.query.refresh === '1');
      const rawCourses = db.prepare('SELECT * FROM courses WHERE is_active = 1 ORDER BY created_at ASC').all() as Array<
        Record<string, unknown> & { id: string; access_key: string; modules_json?: string }
      >;
      const isAdmin = req.authUser?.role === 'admin';
      const unlockedSet = getUnlockedCourseIdSet(req.authUser!.id);
      const courses = rawCourses.map((c) => {
        const keyStr = String(c.access_key || '').trim();
        const hasAccessKey = Boolean(keyStr);
        const isLocked = !isCourseUnlockedForUser(req.authUser, c.id, keyStr, unlockedSet);
        const modules = parseCourseModulesJson(c.modules_json);
        const { access_key: _hiddenKey, modules_json: _hiddenModulesJson, ...safeCourse } = c;
        return {
          ...safeCourse,
          price_label: hasAccessKey ? normalizePriceLabel(c.price_label, keyStr) : 'Free Course',
          has_access_key: hasAccessKey,
          is_locked: isLocked,
          modules,
          ...(isAdmin ? { access_key: keyStr } : {}),
        };
      });
      res.json({ courses });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load courses.' });
    }
  });

  app.get('/api/folders', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const forceRefresh = req.query.refresh === '1';
      if (forceRefresh || !hasInitialBatchSqliteSync) {
        await syncBatchContentToSqlite(forceRefresh).catch(() => {});
      } else {
        void syncBatchContentToSqlite(false).catch(() => {});
      }
      const courseId = typeof req.query.course_id === 'string' ? req.query.course_id.trim() : '';
      const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
      let sql = 'SELECT * FROM folders WHERE 1=1';
      const params: string[] = [];
      if (courseId) {
        sql += ' AND course_id = ?';
        params.push(courseId);
      }
      if (category) {
        sql += ' AND category = ?';
        params.push(category);
      }
      sql += ' ORDER BY sort_order ASC, created_at DESC';
      const folders = db.prepare(sql).all(...params);
      res.json({ folders });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load folders.' });
    }
  });

  app.post('/api/admin/folders', requireAdmin, async (req, res) => {
    try {
      const courseId = String(req.body?.courseId || 'general').trim().slice(0, 80);
      const category = String(req.body?.category || '').trim().slice(0, 60);
      const parentFolderId = String(req.body?.parentFolderId || '').trim().slice(0, 80);
      const title = String(req.body?.title || '').trim().slice(0, 120);
      if (!category || !title) {
        res.status(400).json({ error: 'Category and folder title are required.' });
        return;
      }
      const id = generateId('fld');
      const nowIso = new Date().toISOString();
      const minOrderRow = db
        .prepare(
          'SELECT MIN(sort_order) as min_order FROM folders WHERE course_id = ? AND category = ? AND parent_folder_id = ?'
        )
        .get(courseId, category, parentFolderId) as { min_order: number | null } | undefined;
      const sortOrder =
        typeof minOrderRow?.min_order === 'number' && Number.isFinite(minOrderRow.min_order)
          ? minOrderRow.min_order - 1
          : 0;
      db.prepare(`
        INSERT OR REPLACE INTO folders (id, course_id, category, parent_folder_id, title, sort_order, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(id, courseId, category, parentFolderId, title, sortOrder, nowIso);

      const cloudPasscode = getServerCloudAdminPasscode();
      const folderPayload = {
        kind: 'folder',
        id,
        course_id: courseId,
        category,
        parent_folder_id: parentFolderId,
        title,
        sort_order: sortOrder,
        created_at: nowIso,
      };
      let syncedCloud = false;
      if (cloudPasscode) {
        syncedCloud = await upsertBatchEntity(cloudPasscode, 'notification', {
          id: `meta_${id}`,
          user_id: '__entity_meta__',
          type: 'entity_meta_sync',
          title,
          message: JSON.stringify(folderPayload),
          target_screen: 'admin',
          target_id: id,
          created_at: nowIso,
        })
          .then(() => true)
          .catch(() => false);
      }
      if (!syncedCloud) {
        await syncEntityMetaDirectToSupabase({
          id: `meta_${id}`,
          title,
          payload: folderPayload,
          targetId: id,
          createdAt: nowIso,
        }).catch(() => false);
      }
      invalidateBatchPullCache();

      res.status(201).json({
        success: true,
        folder: {
          id,
          course_id: courseId,
          category,
          parent_folder_id: parentFolderId,
          title,
          sort_order: sortOrder,
          created_at: nowIso,
        },
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create folder.' });
    }
  });

  app.patch('/api/admin/folders/reorder', requireAdmin, async (req, res) => {
    try {
      const rawIds: unknown[] = Array.isArray(req.body?.orderedIds) ? req.body.orderedIds : [];
      const orderedIds: string[] = Array.from(
        new Set<string>(rawIds.map((val) => String(val || '').trim().slice(0, 80)).filter(Boolean))
      ).slice(0, 500);
      if (orderedIds.length === 0) {
        res.status(400).json({ error: 'orderedIds array is required.' });
        return;
      }

      const selectFolderStmt = db.prepare('SELECT * FROM folders WHERE id = ?');
      const updateOrderStmt = db.prepare('UPDATE folders SET sort_order = ? WHERE id = ?');
      const updatedFolders: Array<{
        id: string;
        course_id: string;
        category: string;
        parent_folder_id: string;
        title: string;
        sort_order: number;
        created_at: string;
      }> = [];

      db.exec('BEGIN');
      try {
        orderedIds.forEach((fid, idx) => {
          const existing = selectFolderStmt.get(fid) as
            | {
                id: string;
                course_id: string;
                category: string;
                parent_folder_id: string;
                title: string;
                sort_order?: number;
                created_at: string;
              }
            | undefined;
          if (!existing) return;
          updateOrderStmt.run(idx, fid);
          updatedFolders.push({
            id: existing.id,
            course_id: String(existing.course_id || ''),
            category: String(existing.category || ''),
            parent_folder_id: String(existing.parent_folder_id || ''),
            title: String(existing.title || ''),
            sort_order: idx,
            created_at: String(existing.created_at || new Date().toISOString()),
          });
        });
        db.exec('COMMIT');
      } catch (txErr) {
        db.exec('ROLLBACK');
        throw txErr;
      }

      const cloudPasscode = getServerCloudAdminPasscode();
      await Promise.all(
        updatedFolders.map(async (f) => {
          const folderPayload = {
            kind: 'folder',
            id: f.id,
            course_id: f.course_id,
            category: f.category,
            parent_folder_id: f.parent_folder_id,
            title: f.title,
            sort_order: f.sort_order,
            created_at: f.created_at,
          };
          let syncedCloud = false;
          if (cloudPasscode) {
            syncedCloud = await upsertBatchEntity(cloudPasscode, 'notification', {
              id: `meta_${f.id}`,
              user_id: '__entity_meta__',
              type: 'entity_meta_sync',
              title: f.title,
              message: JSON.stringify(folderPayload),
              target_screen: 'admin',
              target_id: f.id,
              created_at: f.created_at,
            })
              .then(() => true)
              .catch(() => false);
          }
          if (!syncedCloud) {
            await syncEntityMetaDirectToSupabase({
              id: `meta_${f.id}`,
              title: f.title,
              payload: folderPayload,
              targetId: f.id,
              createdAt: f.created_at,
            }).catch(() => false);
          }
        })
      );

      invalidateBatchPullCache();
      res.json({ success: true, folders: updatedFolders });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to reorder folders.' });
    }
  });

  app.delete('/api/admin/folders/:id', requireAdmin, async (req, res) => {
    try {
      const rootFolderId = String(req.params.id || '').trim();
      const allToDelete = new Set<string>([rootFolderId]);
      const queue = [rootFolderId];
      while (queue.length > 0) {
        const current = queue.shift()!;
        const children = db
          .prepare('SELECT id FROM folders WHERE parent_folder_id = ?')
          .all(current) as Array<{ id: string }>;
        for (const ch of children) {
          if (!allToDelete.has(ch.id)) {
            allToDelete.add(ch.id);
            queue.push(ch.id);
          }
        }
      }

      const cloudPasscode = getServerCloudAdminPasscode();
      for (const fid of allToDelete) {
        db.prepare("UPDATE study_materials SET folder_id = '' WHERE folder_id = ?").run(fid);
        db.prepare("UPDATE study_materials SET download_folder_id = '' WHERE download_folder_id = ?").run(fid);
        db.prepare("UPDATE downloads SET folder_id = '' WHERE folder_id = ?").run(fid);
        db.prepare("UPDATE tests SET folder_id = '' WHERE folder_id = ?").run(fid);
        db.prepare('DELETE FROM folders WHERE id = ?').run(fid);
        let deletedCloud = false;
        if (cloudPasscode) {
          deletedCloud = await deleteBatchEntity(cloudPasscode, 'notification', `meta_${fid}`)
            .then(() => true)
            .catch(() => false);
        }
        if (!deletedCloud) {
          await deleteEntityMetaDirectFromSupabase(`meta_${fid}`).catch(() => false);
        }
      }
      invalidateBatchPullCache();
      res.json({ success: true, deletedCount: allToDelete.size });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to delete folder.' });
    }
  });

  app.get('/api/materials', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      await syncBatchContentToSqlite(req.query.refresh === '1');
      const { unlockedSet, coursesById } = getCourseLockMapForUser(req.authUser!);
      const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
      const subject = typeof req.query.subject === 'string' ? req.query.subject.trim() : '';

      let sql = `
        SELECT m.*,
          COALESCE(sp.watched_seconds, 0) as watched_seconds,
          COALESCE(sp.completed, 0) as is_completed,
          COALESCE(sp.dpp_completed, 0) as is_dpp_completed,
          CASE WHEN d.id IS NOT NULL THEN 1 ELSE 0 END as is_downloaded
        FROM study_materials m
        LEFT JOIN student_progress sp ON sp.material_id = m.id AND sp.user_id = ?
        LEFT JOIN downloads d ON d.material_id = m.id AND d.user_id = ?
        WHERE 1=1
      `;
      const params: (string | number)[] = [req.authUser!.id, req.authUser!.id];

      if (category) {
        sql += ' AND m.category = ?';
        params.push(category);
      }
      if (subject && subject !== 'All') {
        sql += ' AND m.subject = ?';
        params.push(subject);
      }
      sql += ' ORDER BY m.created_at DESC, m.chapter_number DESC';

      const allMaterials = db.prepare(sql).all(...params) as Array<Record<string, unknown> & { course_id: string }>;
      const materials = allMaterials.filter((m) =>
        isEntityUnlockedForUser(req.authUser, m.course_id, unlockedSet, coursesById)
      );
      res.json({ materials, locked: !isUserBatchUnlocked(req.authUser) && materials.length === 0 });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load materials.' });
    }
  });

  app.get('/api/materials/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      let mat = db
        .prepare(
          `SELECT m.*,
            COALESCE(sp.watched_seconds, 0) as watched_seconds,
            COALESCE(sp.completed, 0) as is_completed,
            COALESCE(sp.dpp_completed, 0) as is_dpp_completed,
            CASE WHEN d.id IS NOT NULL THEN 1 ELSE 0 END as is_downloaded
           FROM study_materials m
           LEFT JOIN student_progress sp ON sp.material_id = m.id AND sp.user_id = ?
           LEFT JOIN downloads d ON d.material_id = m.id AND d.user_id = ?
           WHERE m.id = ?`
        )
        .get(req.authUser!.id, req.authUser!.id, req.params.id) as
        | (Record<string, unknown> & { course_id: string })
        | undefined;

      if (!mat) {
        await syncBatchContentToSqlite(true);
        mat = db
          .prepare(
            `SELECT m.*,
              COALESCE(sp.watched_seconds, 0) as watched_seconds,
              COALESCE(sp.completed, 0) as is_completed,
              COALESCE(sp.dpp_completed, 0) as is_dpp_completed,
              CASE WHEN d.id IS NOT NULL THEN 1 ELSE 0 END as is_downloaded
             FROM study_materials m
             LEFT JOIN student_progress sp ON sp.material_id = m.id AND sp.user_id = ?
             LEFT JOIN downloads d ON d.material_id = m.id AND d.user_id = ?
             WHERE m.id = ?`
          )
          .get(req.authUser!.id, req.authUser!.id, req.params.id) as
          | (Record<string, unknown> & { course_id: string })
          | undefined;
      }

      if (!mat) {
        res.status(404).json({ error: 'Study material not found.' });
        return;
      }
      const { unlockedSet, coursesById } = getCourseLockMapForUser(req.authUser!);
      if (!isEntityUnlockedForUser(req.authUser, mat.course_id, unlockedSet, coursesById)) {
        res.status(403).json({
          error: 'This course is locked. Please enter its Access Key to unlock study resources.',
          code: 'COURSE_LOCKED',
          courseId: mat.course_id,
        });
        return;
      }
      res.json({ material: mat });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load material.' });
    }
  });

  const FILE_MIME_BY_EXT: Record<string, string> = {
    '.mp4': 'video/mp4',
    '.m4v': 'video/mp4',
    '.webm': 'video/webm',
    '.ogg': 'video/ogg',
    '.ogv': 'video/ogg',
    '.mov': 'video/quicktime',
    '.mkv': 'video/x-matroska',
    '.m3u8': 'application/vnd.apple.mpegurl',
    '.pdf': 'application/pdf',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.txt': 'text/plain; charset=utf-8',
    '.csv': 'text/csv; charset=utf-8',
    '.doc': 'application/msword',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.ppt': 'application/vnd.ms-powerpoint',
    '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    '.xls': 'application/vnd.ms-excel',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.zip': 'application/zip',
    '.apk': 'application/vnd.android.package-archive',
  };

  // Serve safe uploaded files with proper MIME types and byte-range support
  app.get('/api/files/upload/:filename', (req, res) => {
    const safePath = resolveSafeUploadPath(UPLOADS_DIR, req.params.filename);
    if (!safePath || !fs.existsSync(safePath)) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    const ext = path.extname(safePath).toLowerCase();
    if (FILE_MIME_BY_EXT[ext]) {
      res.type(FILE_MIME_BY_EXT[ext]);
    }
    if (req.query.download === '1' || ext === '.apk') {
      const requestedName =
        typeof req.query.name === 'string' && req.query.name.trim()
          ? req.query.name.trim().replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 120)
          : path.basename(safePath);
      res.setHeader('Content-Disposition', `attachment; filename="${requestedName}"`);
    }
    res.setHeader('Accept-Ranges', 'bytes');
    res.sendFile(safePath);
  });

  // Serve real generated PDF for any study material
  app.get('/api/files/pdf/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const mat = db.prepare('SELECT * FROM study_materials WHERE id = ?').get(req.params.id) as
      | {
          id: string;
          course_id: string;
          title: string;
          subject: string;
          category: string;
          teacher_name: string;
          description: string;
          content_body: string;
          file_url: string;
        }
      | undefined;

    if (!mat) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    const { unlockedSet, coursesById } = getCourseLockMapForUser(req.authUser!);
    if (!isEntityUnlockedForUser(req.authUser, mat.course_id, unlockedSet, coursesById)) {
      res.status(403).json({
        error: 'This course is locked. Please enter its Access Key to unlock PDFs.',
        code: 'COURSE_LOCKED',
        courseId: mat.course_id,
      });
      return;
    }

    // If an actual uploaded file exists via /api/files/upload/, stream that file with accurate MIME type
    const uploadMarker = '/api/files/upload/';
    const markerIdx = mat.file_url ? mat.file_url.indexOf(uploadMarker) : -1;
    if (markerIdx !== -1) {
      const rawAfterMarker = mat.file_url.slice(markerIdx + uploadMarker.length);
      const rawFilename = rawAfterMarker.split(/[?#]/)[0];
      let decodedFilename = rawFilename;
      try {
        decodedFilename = decodeURIComponent(rawFilename);
      } catch {
        decodedFilename = rawFilename;
      }
      const safePath = resolveSafeUploadPath(UPLOADS_DIR, decodedFilename);
      if (safePath && fs.existsSync(safePath)) {
        const ext = path.extname(safePath).toLowerCase();
        const detectedMime = FILE_MIME_BY_EXT[ext] || 'application/octet-stream';
        const download = req.query.download === '1';
        const cleanTitle = mat.title.replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 64) || mat.id;
        const outName = ext && !cleanTitle.toLowerCase().endsWith(ext) ? `${cleanTitle}${ext}` : cleanTitle;
        res.setHeader('Content-Type', detectedMime);
        res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${outName}"`);
        res.sendFile(safePath);
        return;
      }
    }

    const bodyLines = (mat.content_body || mat.description || '').split('\n').filter(Boolean);
    const subtitleParts = [`Subject: ${mat.subject}`, `Category: ${mat.category.toUpperCase()}`];
    if (mat.teacher_name) subtitleParts.push(`Educator: ${mat.teacher_name}`);
    const pdfBuf = buildValidPdfBuffer(
      mat.title,
      subtitleParts.join(' | '),
      [mat.description, ...bodyLines]
    );
    const download = req.query.download === '1';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Length', String(pdfBuf.length));
    res.setHeader(
      'Content-Disposition',
      `${download ? 'attachment' : 'inline'}; filename="${mat.title.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48)}.pdf"`
    );
    res.send(pdfBuf);
  });

  // Safe authenticated streaming proxy for cross-origin study files & media downloads
  const isPrivateIp = (ip: string): boolean => {
    if (net.isIPv4(ip)) {
      const parts = ip.split('.').map(Number);
      if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
      if (parts[0] === 169 && parts[1] === 254) return true;
      if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
      if (parts[0] === 192 && parts[1] === 168) return true;
      if (parts[0] >= 224) return true;
      return false;
    }
    const lower = ip.toLowerCase();
    return (
      lower === '::1' ||
      lower === '::' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe80')
    );
  };

  app.get('/api/files/proxy-download', requireAuth, async (req: AuthenticatedRequest, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl) {
      res.status(400).json({ error: 'File URL is required.' });
      return;
    }
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      res.status(400).json({ error: 'Invalid URL.' });
      return;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      res.status(400).json({ error: 'Only HTTP/HTTPS URLs are supported.' });
      return;
    }
    const hostname = parsed.hostname.toLowerCase();
    if (hostname === 'localhost' || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
      res.status(403).json({ error: 'Blocked host.' });
      return;
    }
    try {
      const addrs = await dns.lookup(hostname, { all: true });
      if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) {
        res.status(403).json({ error: 'Blocked private host.' });
        return;
      }
    } catch {
      res.status(400).json({ error: 'Unable to resolve remote host.' });
      return;
    }

    try {
      const upstream = await fetch(parsed.toString(), {
        headers: { 'User-Agent': 'PrimeStudyApp/1.0' },
      });
      if (!upstream.ok || !upstream.body) {
        res.status(upstream.status || 502).json({ error: `Remote server returned ${upstream.status}` });
        return;
      }
      const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
      const contentLength = upstream.headers.get('content-length');
      res.setHeader('Content-Type', contentType);
      if (contentLength) {
        res.setHeader('Content-Length', contentLength);
      }
      res.setHeader('Cache-Control', 'private, max-age=300');
      const nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
      nodeStream.on('error', () => {
        if (!res.headersSent) res.status(502).end();
        else res.end();
      });
      nodeStream.pipe(res);
    } catch (err) {
      if (!res.headersSent) {
        res.status(502).json({ error: err instanceof Error ? err.message : 'Unable to stream remote file.' });
      }
    }
  });

  // ==================== TESTS (SINGLE UNIFIED SYSTEM) ====================
  app.get('/api/tests', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      await syncBatchContentToSqlite(req.query.refresh === '1');
      const { unlockedSet, coursesById } = getCourseLockMapForUser(req.authUser!);
      const rows = db
        .prepare(
          `SELECT t.*,
            (SELECT score FROM test_attempts ta WHERE ta.test_id = t.id AND ta.user_id = ? ORDER BY ta.submitted_at DESC LIMIT 1) as latest_score,
            (SELECT submitted_at FROM test_attempts ta WHERE ta.test_id = t.id AND ta.user_id = ? ORDER BY ta.submitted_at DESC LIMIT 1) as last_attempted_at,
            (SELECT COUNT(*) FROM test_attempts ta WHERE ta.test_id = t.id AND ta.user_id = ?) as attempt_count
           FROM tests t
           WHERE t.is_published = 1
           ORDER BY COALESCE(NULLIF(t.created_at, ''), t.scheduled_date) DESC, t.scheduled_date DESC`
        )
        .all(req.authUser!.id, req.authUser!.id, req.authUser!.id) as Array<{
        id: string;
        course_id: string;
        title: string;
        subject: string;
        description: string;
        thumbnail_url: string;
        duration_minutes: number;
        total_marks: number;
        scheduled_date: string;
        created_at?: string;
        questions_json: string;
        attachments_json?: string;
        latest_score: number | null;
        last_attempted_at: string | null;
        attempt_count: number;
      }>;

      const unlockedRows = rows.filter((t) =>
        isEntityUnlockedForUser(req.authUser, t.course_id, unlockedSet, coursesById)
      );

      const isAdmin = req.authUser?.role === 'admin';
      const tests = unlockedRows.map((t) => {
        let questionCount = 0;
        try {
          const parsed = JSON.parse(t.questions_json);
          questionCount = Array.isArray(parsed) ? parsed.length : 0;
        } catch {
          questionCount = 0;
        }
        let attachments: Array<{ id: string; name: string; url: string; mimeType: string; sizeLabel?: string }> = [];
        try {
          const parsedAtt = JSON.parse(t.attachments_json || '[]');
          if (Array.isArray(parsedAtt)) attachments = parsedAtt;
        } catch {
          attachments = [];
        }
        const rawExternalUrl = String((t as any).external_url || '').trim();
        return {
          id: t.id,
          course_id: t.course_id,
          folder_id: (t as any).folder_id || '',
          title: t.title,
          subject: t.subject,
          description: t.description,
          thumbnail_url: t.thumbnail_url || '',
          duration_minutes: t.duration_minutes,
          total_marks: t.total_marks,
          scheduled_date: t.scheduled_date,
          created_at: t.created_at || '',
          question_count: questionCount,
          attachments,
          external_url: isAdmin ? rawExternalUrl : '',
          has_external_url: Boolean(rawExternalUrl),
          latest_score: t.latest_score,
          last_attempted_at: t.last_attempted_at,
          attempt_count: t.attempt_count,
        };
      });

      res.json({ tests, locked: !isUserBatchUnlocked(req.authUser) && tests.length === 0 });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load tests.' });
    }
  });

  app.get('/api/tests/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      await syncBatchContentToSqlite(req.query.refresh === '1');
      const row = db.prepare('SELECT * FROM tests WHERE id = ?').get(req.params.id) as
        | {
            id: string;
            course_id: string;
            title: string;
            subject: string;
            description: string;
            thumbnail_url: string;
            duration_minutes: number;
            total_marks: number;
            scheduled_date: string;
            questions_json: string;
            attachments_json?: string;
          }
        | undefined;

      if (!row) {
        res.status(404).json({ error: 'Test not found.' });
        return;
      }

      const { unlockedSet, coursesById } = getCourseLockMapForUser(req.authUser!);
      if (!isEntityUnlockedForUser(req.authUser, row.course_id, unlockedSet, coursesById)) {
        res.status(403).json({
          error: 'This course is locked. Please enter its Access Key to attempt tests.',
          code: 'COURSE_LOCKED',
          courseId: row.course_id,
        });
        return;
      }

      const rawQuestions = JSON.parse(row.questions_json || '[]') as Array<{
        id: string;
        question: string;
        options: string[];
        correctIndex: number;
        marks: number;
        explanation?: string;
        imageUrl?: string;
        imageUrls?: string[];
      }>;
      let attachments: Array<{ id: string; name: string; url: string; mimeType: string; sizeLabel?: string }> = [];
      try {
        const parsedAtt = JSON.parse(row.attachments_json || '[]');
        if (Array.isArray(parsedAtt)) attachments = parsedAtt;
      } catch {
        attachments = [];
      }

      // Strip correctIndex for active student attempt unless admin
      const isAdmin = req.authUser?.role === 'admin';
      const questions = rawQuestions.map((q) => {
        const imgs =
          Array.isArray(q.imageUrls) && q.imageUrls.length > 0
            ? q.imageUrls.map((u) => String(u).trim()).filter(Boolean)
            : q.imageUrl && q.imageUrl.trim()
              ? [q.imageUrl.trim()]
              : [];
        return {
          id: q.id,
          question: q.question,
          options: q.options,
          marks: q.marks,
          ...(imgs[0] ? { imageUrl: imgs[0] } : {}),
          ...(imgs.length > 0 ? { imageUrls: imgs } : {}),
          ...(isAdmin ? { correctIndex: q.correctIndex, explanation: q.explanation } : {}),
        };
      });

      const attempts = db
        .prepare('SELECT * FROM test_attempts WHERE test_id = ? AND user_id = ? ORDER BY submitted_at DESC')
        .all(row.id, req.authUser!.id);

      res.json({
        test: {
          id: row.id,
          course_id: row.course_id,
          folder_id: (row as any).folder_id || '',
          title: row.title,
          subject: row.subject,
          description: row.description,
          thumbnail_url: row.thumbnail_url || '',
          duration_minutes: row.duration_minutes,
          total_marks: row.total_marks,
          scheduled_date: row.scheduled_date,
          questions,
          attachments,
          external_url: isAdmin ? String((row as any).external_url || '') : '',
          has_external_url: Boolean(String((row as any).external_url || '').trim()),
        },
        attempts,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load test.' });
    }
  });

  app.get('/api/tests/:id/result', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      await syncBatchContentToSqlite(req.query.refresh === '1');
      const row = db.prepare('SELECT * FROM tests WHERE id = ?').get(req.params.id) as
        | {
            id: string;
            course_id: string;
            title: string;
            subject: string;
            description: string;
            duration_minutes: number;
            total_marks: number;
            scheduled_date: string;
            questions_json: string;
            attachments_json?: string;
          }
        | undefined;

      if (!row) {
        res.status(404).json({ error: 'Test not found.' });
        return;
      }

      const { unlockedSet, coursesById } = getCourseLockMapForUser(req.authUser!);
      if (!isEntityUnlockedForUser(req.authUser, row.course_id, unlockedSet, coursesById)) {
        res.status(403).json({
          error: 'This course is locked. Please enter its Access Key to view test results.',
          code: 'COURSE_LOCKED',
          courseId: row.course_id,
        });
        return;
      }

      const latestAttempt = db
        .prepare('SELECT * FROM test_attempts WHERE test_id = ? AND user_id = ? ORDER BY submitted_at DESC LIMIT 1')
        .get(row.id, req.authUser!.id) as
        | {
            id: string;
            answers_json: string;
            score: number;
            total_marks: number;
            correct_count: number;
            wrong_count: number;
            time_taken_seconds: number;
            submitted_at: string;
          }
        | undefined;

      if (!latestAttempt) {
        res.status(404).json({ error: 'No completed attempt found for this test.' });
        return;
      }

      let parsedAnswers: Record<string, number> = {};
      try {
        parsedAnswers = (JSON.parse(latestAttempt.answers_json || '{}') || {}) as Record<string, number>;
      } catch {
        parsedAnswers = {};
      }

      const questions = JSON.parse(row.questions_json || '[]') as Array<{
        id: string;
        question: string;
        options: string[];
        correctIndex: number;
        marks: number;
        explanation?: string;
        imageUrl?: string;
        imageUrls?: string[];
      }>;
      let attachments: Array<{ id: string; name: string; url: string; mimeType: string; sizeLabel?: string }> = [];
      try {
        const parsedAtt = JSON.parse(row.attachments_json || '[]');
        if (Array.isArray(parsedAtt)) attachments = parsedAtt;
      } catch {
        attachments = [];
      }

      const breakdown = questions.map((q) => {
        const chosen = typeof parsedAnswers[q.id] === 'number' ? parsedAnswers[q.id] : -1;
        const isSkipped = chosen === -1;
        const isCorrect = !isSkipped && chosen === q.correctIndex;
        const imgs =
          Array.isArray(q.imageUrls) && q.imageUrls.length > 0
            ? q.imageUrls.map((u) => String(u).trim()).filter(Boolean)
            : q.imageUrl && q.imageUrl.trim()
              ? [q.imageUrl.trim()]
              : [];
        return {
          questionId: q.id,
          question: q.question,
          options: q.options,
          chosenIndex: chosen,
          correctIndex: q.correctIndex,
          isCorrect,
          isSkipped,
          marks: q.marks,
          explanation: q.explanation || '',
          imageUrl: imgs[0] || '',
          imageUrls: imgs,
        };
      });

      const totalQuestions = questions.length;
      const correctCount = Number(latestAttempt.correct_count || 0);
      const wrongCount = Number(latestAttempt.wrong_count || 0);
      const unattemptedCount = Math.max(0, totalQuestions - correctCount - wrongCount);
      const attemptedCount = correctCount + wrongCount;
      const totalMarks = Number(latestAttempt.total_marks || row.total_marks || 0);
      const score = Number(latestAttempt.score || 0);
      const percentage = totalMarks > 0 ? Math.round((score / totalMarks) * 1000) / 10 : 0;
      const accuracyPercent = attemptedCount > 0 ? Math.round((correctCount / attemptedCount) * 1000) / 10 : 0;

      const certTitle = `Merit Achievement — ${row.title}`;
      const existingCert = db
        .prepare('SELECT title, certificate_code FROM certificates WHERE user_id = ? AND title = ? LIMIT 1')
        .get(req.authUser!.id, certTitle) as { title: string; certificate_code: string } | undefined;

      res.json({
        test: {
          id: row.id,
          course_id: row.course_id,
          title: row.title,
          subject: row.subject,
          description: row.description,
          duration_minutes: row.duration_minutes,
          total_marks: row.total_marks,
          scheduled_date: row.scheduled_date,
          attachments,
        },
        attempt: {
          id: latestAttempt.id,
          score,
          total_marks: totalMarks,
          correct_count: correctCount,
          wrong_count: wrongCount,
          unattempted_count: unattemptedCount,
          total_questions: totalQuestions,
          percentage,
          accuracy_percent: accuracyPercent,
          time_taken_seconds: Number(latestAttempt.time_taken_seconds || 0),
          submitted_at: latestAttempt.submitted_at,
        },
        breakdown,
        newCertificate: existingCert || null,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load test result.' });
    }
  });

  app.post('/api/tests/:id/submit-external', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const row = db.prepare('SELECT * FROM tests WHERE id = ?').get(req.params.id) as
        | { id: string; course_id: string; total_marks: number; external_url?: string }
        | undefined;
      if (!row) {
        res.status(404).json({ error: 'Test not found.' });
        return;
      }
      const { unlockedSet, coursesById } = getCourseLockMapForUser(req.authUser!);
      if (!isEntityUnlockedForUser(req.authUser, row.course_id, unlockedSet, coursesById)) {
        res.status(403).json({
          error: 'This course is locked. Please enter its Access Key to submit tests.',
          code: 'COURSE_LOCKED',
          courseId: row.course_id,
        });
        return;
      }
      if (!String(row.external_url || '').trim()) {
        res.status(400).json({ error: 'This endpoint is only for external portal tests.' });
        return;
      }

      const timeTakenSeconds = Math.max(1, Math.min(18000, Number(req.body?.timeTakenSeconds || 60)));
      const nowIso = new Date().toISOString();
      const attemptId = generateId('att');
      db.prepare(`
        INSERT INTO test_attempts (id, test_id, user_id, answers_json, score, total_marks, correct_count, wrong_count, time_taken_seconds, submitted_at)
        VALUES (?, ?, ?, '{}', 0, ?, 0, 0, ?, ?)
      `).run(attemptId, row.id, req.authUser!.id, Number(row.total_marks || 0), timeTakenSeconds, nowIso);

      if (req.authUser!.role === 'student') {
        await syncStudentWithTimeout(req.authUser!.id);
      }

      res.json({ success: true, attemptId, submittedAt: nowIso });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to record test submission.' });
    }
  });

  // ==================== SECURE WEBSITE TEST PORTAL PROXY ====================
  const PORTAL_UA =
    'Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';
  const PORTAL_GENERIC_ERROR_MSG = 'There is an error in loading the test. Please try again.';

  interface TestPortalTokenPayload {
    tid: string;
    uid: string;
    orig: string;
    exp: number;
  }

  const resolveSafeExternalTarget = async (
    rawUrl: string
  ): Promise<{ ok: true; url: URL } | { ok: false; status: number; error: string }> => {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return { ok: false, status: 400, error: PORTAL_GENERIC_ERROR_MSG };
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { ok: false, status: 400, error: PORTAL_GENERIC_ERROR_MSG };
    }
    const hostname = parsed.hostname.toLowerCase();
    if (
      !hostname ||
      hostname === 'localhost' ||
      hostname.endsWith('.local') ||
      hostname.endsWith('.internal')
    ) {
      return { ok: false, status: 403, error: PORTAL_GENERIC_ERROR_MSG };
    }
    if (net.isIP(hostname) !== 0) {
      if (isPrivateIp(hostname)) {
        return { ok: false, status: 403, error: PORTAL_GENERIC_ERROR_MSG };
      }
      return { ok: true, url: parsed };
    }
    try {
      const addrs = await dns.lookup(hostname, { all: true });
      if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) {
        return { ok: false, status: 403, error: PORTAL_GENERIC_ERROR_MSG };
      }
      return { ok: true, url: parsed };
    } catch {
      return { ok: false, status: 502, error: PORTAL_GENERIC_ERROR_MSG };
    }
  };

  const fetchWithSsrfGuard = async (
    initialUrl: string,
    opts: {
      method?: string;
      headers?: Record<string, string>;
      body?: Uint8Array | null;
      timeoutMs?: number;
      maxRedirects?: number;
    } = {}
  ): Promise<{ response: globalThis.Response; finalUrl: URL }> => {
    const maxRedirects = opts.maxRedirects ?? 5;
    const timeoutMs = opts.timeoutMs ?? 15000;
    let currentUrl = initialUrl;
    let currentMethod = (opts.method || 'GET').toUpperCase();
    let currentBody = opts.body ?? null;

    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const targetCheck = await resolveSafeExternalTarget(currentUrl);
      if (!targetCheck.ok) {
        throw new Error(PORTAL_GENERIC_ERROR_MSG);
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let response: globalThis.Response;
      try {
        response = await fetch(targetCheck.url.toString(), {
          method: currentMethod,
          headers: opts.headers,
          body:
            currentMethod !== 'GET' && currentMethod !== 'HEAD' && currentBody
              ? (currentBody as unknown as BodyInit)
              : undefined,
          redirect: 'manual',
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }

      if (
        response.status === 301 ||
        response.status === 302 ||
        response.status === 303 ||
        response.status === 307 ||
        response.status === 308
      ) {
        const loc = response.headers.get('location');
        await response.body?.cancel().catch(() => {});
        if (!loc || hop === maxRedirects) {
          throw new Error(PORTAL_GENERIC_ERROR_MSG);
        }
        const resolvedRedirect = new URL(loc, targetCheck.url);
        if (response.status !== 307 && response.status !== 308) {
          currentMethod = 'GET';
          currentBody = null;
        }
        currentUrl = resolvedRedirect.toString();
        continue;
      }

      return { response, finalUrl: targetCheck.url };
    }

    throw new Error(PORTAL_GENERIC_ERROR_MSG);
  };

  const rewritePortalUrlValue = (
    rawValue: string,
    proxyPrefix: string,
    targetOrigin: string,
    baseUrl?: string
  ): string => {
    const trimmed = rawValue.trim();
    if (
      !trimmed ||
      trimmed.startsWith('#') ||
      trimmed.startsWith(proxyPrefix) ||
      /^(?:data:|blob:|javascript:|mailto:|tel:|about:)/i.test(trimmed)
    ) {
      return rawValue;
    }
    if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
      return `${proxyPrefix}${trimmed}`;
    }
    let targetHost = '';
    try {
      targetHost = new URL(targetOrigin).host.toLowerCase();
    } catch {
      targetHost = '';
    }
    if (trimmed.startsWith('//') && targetHost) {
      const withoutSlashes = trimmed.slice(2);
      const slashIdx = withoutSlashes.indexOf('/');
      const hostPart = (slashIdx === -1 ? withoutSlashes : withoutSlashes.slice(0, slashIdx)).toLowerCase();
      if (hostPart === targetHost) {
        const rest = slashIdx === -1 ? '/' : withoutSlashes.slice(slashIdx);
        return `${proxyPrefix}${rest}`;
      }
      return rawValue;
    }
    if (/^https?:\/\//i.test(trimmed)) {
      try {
        const parsed = new URL(trimmed);
        if (parsed.origin.toLowerCase() === targetOrigin.toLowerCase()) {
          return `${proxyPrefix}${parsed.pathname}${parsed.search}${parsed.hash}`;
        }
      } catch {
        return rawValue;
      }
      return rawValue;
    }
    if (baseUrl) {
      try {
        const resolved = new URL(trimmed, baseUrl);
        if (resolved.origin.toLowerCase() === targetOrigin.toLowerCase()) {
          return `${proxyPrefix}${resolved.pathname}${resolved.search}${resolved.hash}`;
        }
      } catch {
        // leave unparseable values unchanged
      }
    }
    return rawValue;
  };

  const rewritePortalCssUrls = (
    css: string,
    proxyPrefix: string,
    targetOrigin: string,
    baseUrl?: string
  ): string => {
    let out = css.replace(/url\(\s*(['"]?)([^)'"\s]+)\1\s*\)/gi, (full, quote, rawUrl) => {
      const nextUrl = rewritePortalUrlValue(rawUrl, proxyPrefix, targetOrigin, baseUrl);
      if (nextUrl === rawUrl) return full;
      return `url(${quote}${nextUrl}${quote})`;
    });
    out = out.replace(/@import\s+(['"])([^'"]+)\1/gi, (full, quote, rawUrl) => {
      const nextUrl = rewritePortalUrlValue(rawUrl, proxyPrefix, targetOrigin, baseUrl);
      if (nextUrl === rawUrl) return full;
      return `@import ${quote}${nextUrl}${quote}`;
    });
    return out;
  };

  const rewritePortalTagAttributes = (
    tag: string,
    proxyPrefix: string,
    targetOrigin: string,
    baseUrl?: string
  ): string => {
    let updated = tag.replace(
      /(\s(?:href|src|action|poster|data-src)\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi,
      (full, prefix, dqVal, sqVal) => {
        const quote = dqVal !== undefined ? '"' : "'";
        const rawVal = dqVal !== undefined ? dqVal : sqVal;
        const nextVal = rewritePortalUrlValue(rawVal, proxyPrefix, targetOrigin, baseUrl);
        if (nextVal === rawVal) return full;
        return `${prefix}${quote}${nextVal}${quote}`;
      }
    );
    updated = updated.replace(
      /(\ssrcset\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi,
      (full, prefix, dqVal, sqVal) => {
        const quote = dqVal !== undefined ? '"' : "'";
        const rawVal = dqVal !== undefined ? dqVal : sqVal;
        const rewrittenEntries = rawVal
          .split(',')
          .map((entry: string) => {
            const parts = entry.trim().split(/\s+/);
            if (!parts[0]) return entry;
            parts[0] = rewritePortalUrlValue(parts[0], proxyPrefix, targetOrigin, baseUrl);
            return parts.join(' ');
          })
          .join(', ');
        return `${prefix}${quote}${rewrittenEntries}${quote}`;
      }
    );
    if (/^<(?:a|form)[\s>]/i.test(updated)) {
      updated = updated.replace(/\starget\s*=\s*(?:"(?:_blank|_top|_parent)"|'(?:_blank|_top|_parent)'|(?:_blank|_top|_parent))/gi, ' target="_self"');
    }
    return updated;
  };

  const buildPortalBootstrapScript = (proxyPrefix: string, originalPathAndSearch: string, targetOrigin: string): string => {
    const safeP = JSON.stringify(proxyPrefix).replace(/</g, '\\u003c');
    const safeR = JSON.stringify(originalPathAndSearch || '/').replace(/</g, '\\u003c');
    const safeTO = JSON.stringify(targetOrigin || '').replace(/</g, '\\u003c');
    return `<script data-ps-portal="1">(function(){var P=${safeP};var R=${safeR};var TO=${safeTO}.toLowerCase();try{if(window.parent&&window.parent!==window){window.parent.postMessage({type:'ps_portal_ready'},'*');}}catch(e){}try{if(R&&typeof history!=='undefined'&&typeof history.replaceState==='function'){history.replaceState(history.state,'',R);}}catch(e){}try{if(typeof navigator!=='undefined'&&navigator.serviceWorker){var swNoop=function(){return Promise.resolve({unregister:function(){return Promise.resolve(true);},update:function(){return Promise.resolve();}});};try{navigator.serviceWorker.register=swNoop;}catch(e1){try{Object.defineProperty(navigator,'serviceWorker',{configurable:true,get:function(){return {register:swNoop,getRegistrations:function(){return Promise.resolve([]);},getRegistration:function(){return Promise.resolve(undefined);},ready:new Promise(function(){}),addEventListener:function(){},removeEventListener:function(){}};}});}catch(e2){}}}}catch(e){}function rw(u){if(typeof u!=='string')return u;var s=u.trim();if(!s||s.charAt(0)==='#'||/^(?:data:|blob:|javascript:|mailto:|tel:|about:)/i.test(s))return u;if(s===P||s.indexOf(P+'/')===0)return u;if(s.charAt(0)==='/'&&s.charAt(1)!=='/')return P+s;try{var b=(window.location&&window.location.href)?window.location.href:(window.location.origin+(R||'/'));var parsed=new URL(s,b);var pOr=parsed.origin.toLowerCase();if((pOr===window.location.origin.toLowerCase()||(TO&&pOr===TO))&&parsed.pathname!==P&&parsed.pathname.indexOf(P+'/')!==0){return P+parsed.pathname+parsed.search+parsed.hash;}}catch(e){}return u;}var origFetch=window.fetch;if(typeof origFetch==='function'){window.fetch=function(input,init){try{if(typeof input==='string'){input=rw(input);}else if(input&&typeof URL!=='undefined'&&input instanceof URL){input=rw(input.href);}else if(input&&typeof Request!=='undefined'&&input instanceof Request){var nu=rw(input.url);if(nu!==input.url){try{input=new Request(nu,input);}catch(reqErr){var nextInit=init?Object.assign({},init):{};if(!nextInit.method)nextInit.method=input.method;if(!nextInit.headers)nextInit.headers=input.headers;if(nextInit.body===undefined&&input.body!==undefined&&input.method!=='GET'&&input.method!=='HEAD'){nextInit.body=input.body;nextInit.duplex='half';}input=new Request(nu,nextInit);}}}}catch(e){}return origFetch.call(this,input,init);};}if(typeof XMLHttpRequest!=='undefined'&&XMLHttpRequest.prototype&&XMLHttpRequest.prototype.open){var origOpen=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,url){try{if(typeof url==='string'){arguments[1]=rw(url);}else if(url&&typeof URL!=='undefined'&&url instanceof URL){arguments[1]=rw(url.href);}}catch(e){}return origOpen.apply(this,arguments);};}if(typeof navigator!=='undefined'&&typeof navigator.sendBeacon==='function'){var origBeacon=navigator.sendBeacon.bind(navigator);navigator.sendBeacon=function(url,data){return origBeacon(typeof url==='string'?rw(url):url,data);};}var urlAttrs={src:1,href:1,action:1,poster:1,'data-src':1};if(typeof Element!=='undefined'&&Element.prototype&&Element.prototype.setAttribute){var origSet=Element.prototype.setAttribute;Element.prototype.setAttribute=function(n,v){try{if(typeof n==='string'&&urlAttrs[n.toLowerCase()]&&typeof v==='string'){v=rw(v);}}catch(e){}return origSet.call(this,n,v);};}function patchProp(proto,prop){try{if(!proto)return;var d=Object.getOwnPropertyDescriptor(proto,prop);if(!d||!d.set||!d.configurable)return;Object.defineProperty(proto,prop,{configurable:true,enumerable:d.enumerable,get:d.get,set:function(v){return d.set.call(this,typeof v==='string'?rw(v):v);}});}catch(e){}}if(typeof HTMLScriptElement!=='undefined')patchProp(HTMLScriptElement.prototype,'src');if(typeof HTMLLinkElement!=='undefined')patchProp(HTMLLinkElement.prototype,'href');if(typeof HTMLImageElement!=='undefined')patchProp(HTMLImageElement.prototype,'src');if(typeof HTMLSourceElement!=='undefined')patchProp(HTMLSourceElement.prototype,'src');if(typeof HTMLMediaElement!=='undefined')patchProp(HTMLMediaElement.prototype,'src');if(typeof HTMLAnchorElement!=='undefined')patchProp(HTMLAnchorElement.prototype,'href');if(typeof HTMLFormElement!=='undefined')patchProp(HTMLFormElement.prototype,'action');window.open=function(){return null;};try{document.addEventListener('contextmenu',function(ev){ev.preventDefault();},true);document.addEventListener('click',function(ev){var el=ev.target&&ev.target.closest?ev.target.closest('a[href]'):null;if(!el)return;var h=el.getAttribute('href')||'';if(!h||h.charAt(0)==='#'||/^javascript:/i.test(h))return;if(/^https?:\\/\\//i.test(h)){try{var lu=new URL(h);if(lu.origin!==window.location.origin&&(!TO||lu.origin.toLowerCase()!==TO)){ev.preventDefault();return;}}catch(e){ev.preventDefault();return;}}var rwHref=rw(h);if(rwHref!==h)el.setAttribute('href',rwHref);var tgt=(el.getAttribute('target')||'').toLowerCase();if(tgt==='_blank'||tgt==='_top'||tgt==='_parent')el.setAttribute('target','_self');},true);document.addEventListener('submit',function(ev){var f=ev.target;if(!f||!f.getAttribute)return;var a=f.getAttribute('action')||'';if(a){var rwa=rw(a);if(rwa!==a)f.setAttribute('action',rwa);}var ft=(f.getAttribute('target')||'').toLowerCase();if(ft==='_blank'||ft==='_top'||ft==='_parent')f.setAttribute('target','_self');},true);}catch(e){}})();</script>`;
  };

  const rewritePortalHtml = (
    html: string,
    proxyPrefix: string,
    targetOrigin: string,
    originalPathAndSearch: string,
    baseUrl?: string
  ): string => {
    const tokenized = html.replace(
      /(<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>|<[^>]+>)/gi,
      (segment) => {
        if (segment.startsWith('<!--')) {
          return segment;
        }
        if (/^<script\b/i.test(segment)) {
          const openEnd = segment.indexOf('>');
          if (openEnd === -1) return segment;
          const openTag = rewritePortalTagAttributes(segment.slice(0, openEnd + 1), proxyPrefix, targetOrigin, baseUrl).replace(
            /\sintegrity\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi,
            ''
          );
          let scriptBody = segment.slice(openEnd + 1);
          if (scriptBody.includes('anti-clone-ninja') || scriptBody.includes('window.top.location.replace')) {
            scriptBody = scriptBody
              .replace(/window\.top\.location\.replace\s*\([^)]*\)/g, 'void 0')
              .replace(/if\s*\(\s*!isAllowed\s*\)\s*\{\s*window\.location\.replace\s*\([^)]*\)\s*;?\s*\}/g, '');
          }
          return openTag + scriptBody;
        }
        if (/^<style\b/i.test(segment)) {
          const openEnd = segment.indexOf('>');
          const closeStart = segment.lastIndexOf('</');
          if (openEnd === -1 || closeStart <= openEnd) return segment;
          const openTag = segment.slice(0, openEnd + 1);
          const cssBody = rewritePortalCssUrls(segment.slice(openEnd + 1, closeStart), proxyPrefix, targetOrigin, baseUrl);
          return openTag + cssBody + segment.slice(closeStart);
        }
        if (/^<meta\b/i.test(segment)) {
          if (
            /\bhttp-equiv\s*=\s*(?:"(?:content-security-policy|x-frame-options|refresh)"|'(?:content-security-policy|x-frame-options|refresh)'|(?:content-security-policy|x-frame-options|refresh))/i.test(
              segment
            )
          ) {
            return '';
          }
          return rewritePortalTagAttributes(segment, proxyPrefix, targetOrigin, baseUrl);
        }
        return rewritePortalTagAttributes(segment, proxyPrefix, targetOrigin, baseUrl).replace(
          /\sintegrity\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi,
          ''
        );
      }
    );

    const bootstrap = buildPortalBootstrapScript(proxyPrefix, originalPathAndSearch, targetOrigin);
    if (/<head\b[^>]*>/i.test(tokenized)) {
      return tokenized.replace(/<head\b[^>]*>/i, (m) => `${m}${bootstrap}`);
    }
    if (/<html\b[^>]*>/i.test(tokenized)) {
      return tokenized.replace(/<html\b[^>]*>/i, (m) => `${m}<head>${bootstrap}</head>`);
    }
    return `${bootstrap}${tokenized}`;
  };

  const renderPortalErrorHtml = (): string => `<!doctype html>
<html lang="en" data-ps-portal-error="1">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>Test Loading Error</title>
<script>try{if(window.parent&&window.parent!==window){window.parent.postMessage({type:'ps_portal_error'},'*');}}catch(e){}</script>
<style>
  html,body{margin:0;padding:0;height:100%;font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a;display:flex;align-items:center;justify-content:center}
  .card{max-width:360px;margin:20px;padding:28px 22px;background:#fff;border:1px solid #e2e8f0;border-radius:16px;text-align:center;box-shadow:0 10px 25px rgba(15,23,42,.06)}
  h1{margin:0 0 8px;font-size:16px;font-weight:700}
  p{margin:0;font-size:13px;line-height:1.5;color:#475569}
</style>
</head>
<body data-ps-portal-error="1">
  <div class="card">
    <h1>Unable to Open Test</h1>
    <p>${PORTAL_GENERIC_ERROR_MSG}</p>
  </div>
</body>
</html>`;

  app.post('/api/tests/:id/portal-session', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      await syncBatchContentToSqlite(false);
      let row = db.prepare('SELECT * FROM tests WHERE id = ?').get(req.params.id) as
        | { id: string; course_id: string; external_url?: string }
        | undefined;
      if (!row || !String(row.external_url || '').trim()) {
        await syncBatchContentToSqlite(true);
        row = db.prepare('SELECT * FROM tests WHERE id = ?').get(req.params.id) as
          | { id: string; course_id: string; external_url?: string }
          | undefined;
      }
      if (!row) {
        res.status(404).json({ error: 'Test not found.' });
        return;
      }

      const { unlockedSet, coursesById } = getCourseLockMapForUser(req.authUser!);
      if (!isEntityUnlockedForUser(req.authUser, row.course_id, unlockedSet, coursesById)) {
        res.status(403).json({
          error: 'This course is locked. Please enter its Access Key to attempt tests.',
          code: 'COURSE_LOCKED',
          courseId: row.course_id,
        });
        return;
      }

      const rawUrl = String(row.external_url || '').trim();
      if (!rawUrl) {
        res.status(400).json({ error: 'This test does not have a website test portal configured.' });
        return;
      }

      const safeTarget = await resolveSafeExternalTarget(rawUrl);
      if (!safeTarget.ok) {
        res.status(safeTarget.status).json({ error: PORTAL_GENERIC_ERROR_MSG });
        return;
      }

      try {
        const { response: upstream, finalUrl } = await fetchWithSsrfGuard(safeTarget.url.toString(), {
          method: 'GET',
          timeoutMs: 12000,
          headers: {
            'User-Agent': PORTAL_UA,
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9',
          },
        });
        await upstream.body?.cancel().catch(() => {});
        if (upstream.status >= 400) {
          res.status(502).json({ error: PORTAL_GENERIC_ERROR_MSG });
          return;
        }

        const token = sealPortalPayload({
          tid: row.id,
          uid: req.authUser!.id,
          orig: finalUrl.origin,
          exp: Date.now() + 1000 * 60 * 60 * 4,
        } satisfies TestPortalTokenPayload);

        const entrySuffix = `${finalUrl.pathname || '/'}${finalUrl.search || ''}`;
        const portalPath = `/api/test-portal/s/${token}${entrySuffix.startsWith('/') ? entrySuffix : `/${entrySuffix}`}`;
        res.json({ portalPath });
      } catch {
        res.status(502).json({ error: PORTAL_GENERIC_ERROR_MSG });
      }
    } catch {
      res.status(500).json({ error: PORTAL_GENERIC_ERROR_MSG });
    }
  });

  app.use('/api/test-portal/s/:token', async (req, res) => {
    const token = String(req.params.token || '').trim();
    const sessionData = unsealPortalPayload<TestPortalTokenPayload>(token);
    const methodUpper = req.method.toUpperCase();
    const wantsHtml = String(req.headers.accept || '').toLowerCase().includes('text/html');
    const isDocumentNav =
      methodUpper === 'GET' &&
      wantsHtml &&
      !req.headers.rsc &&
      !req.headers['next-action'] &&
      !req.headers['next-router-prefetch'] &&
      !req.headers['next-router-state-tree'];

    if (!sessionData || !sessionData.orig || !sessionData.tid) {
      if (isDocumentNav) {
        res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8').send(renderPortalErrorHtml());
      } else {
        res.status(403).json({ error: PORTAL_GENERIC_ERROR_MSG });
      }
      return;
    }

    const proxyPrefix = `/api/test-portal/s/${token}`;
    const rawRelative = req.url && req.url.startsWith('/') ? req.url : `/${req.url || ''}`;
    let targetUrl: URL;
    try {
      targetUrl = new URL(rawRelative, sessionData.orig);
    } catch {
      if (isDocumentNav) {
        res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8').send(renderPortalErrorHtml());
      } else {
        res.status(400).json({ error: PORTAL_GENERIC_ERROR_MSG });
      }
      return;
    }

    const skippedReqHeaders = new Set([
      'host',
      'connection',
      'keep-alive',
      'proxy-authenticate',
      'proxy-authorization',
      'te',
      'trailer',
      'transfer-encoding',
      'upgrade',
      'content-length',
      'accept-encoding',
      'origin',
      'referer',
      'cookie',
      'x-forwarded-host',
      'x-forwarded-for',
      'x-forwarded-proto',
      'x-forwarded-port',
      'sec-fetch-site',
      'sec-fetch-mode',
      'sec-fetch-dest',
      'sec-fetch-user',
    ]);
    const forwardHeaders: Record<string, string> = {};
    for (const [rawKey, rawVal] of Object.entries(req.headers)) {
      const lowerKey = rawKey.toLowerCase();
      if (skippedReqHeaders.has(lowerKey) || rawVal === undefined) continue;
      forwardHeaders[rawKey] = Array.isArray(rawVal) ? rawVal.join(', ') : String(rawVal);
    }
    if (!forwardHeaders['user-agent'] && !forwardHeaders['User-Agent']) {
      forwardHeaders['User-Agent'] = PORTAL_UA;
    }
    if (!forwardHeaders.accept && !forwardHeaders.Accept) {
      forwardHeaders.Accept = '*/*';
    }
    if (!forwardHeaders['accept-language'] && !forwardHeaders['Accept-Language']) {
      forwardHeaders['Accept-Language'] = 'en-US,en;q=0.9';
    }
    forwardHeaders.Origin = sessionData.orig;
    forwardHeaders.Referer = `${sessionData.orig}${targetUrl.pathname}${targetUrl.search}`;

    if (req.headers.cookie) {
      const filteredCookies = String(req.headers.cookie)
        .split(';')
        .map((c) => c.trim())
        .filter((c) => c && !c.startsWith('prime_study_session='))
        .join('; ');
      if (filteredCookies) {
        forwardHeaders.Cookie = filteredCookies;
      }
    }

    let requestBody: Uint8Array | null = null;
    if (methodUpper !== 'GET' && methodUpper !== 'HEAD') {
      requestBody = await new Promise<Uint8Array | null>((resolve) => {
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        req.on('end', () => {
          if (chunks.length === 0) resolve(null);
          else resolve(new Uint8Array(Buffer.concat(chunks)));
        });
        req.on('error', () => resolve(null));
      });
    }

    try {
      const { response: upstream, finalUrl } = await fetchWithSsrfGuard(targetUrl.toString(), {
        method: methodUpper,
        headers: forwardHeaders,
        body: requestBody,
        timeoutMs: 20000,
      });

      const contentType = (upstream.headers.get('content-type') || 'application/octet-stream').toLowerCase();
      const isHtml = contentType.includes('text/html');
      const isCss = contentType.includes('text/css');

      if (upstream.status >= 400 && (isHtml || isDocumentNav)) {
        await upstream.body?.cancel().catch(() => {});
        res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8').send(renderPortalErrorHtml());
        return;
      }

      const strippedHeaders = new Set([
        'x-frame-options',
        'content-security-policy',
        'content-security-policy-report-only',
        'permissions-policy',
        'cross-origin-embedder-policy',
        'cross-origin-opener-policy',
        'cross-origin-resource-policy',
        'content-encoding',
        'content-length',
        'transfer-encoding',
        'connection',
        'keep-alive',
        'set-cookie',
        'report-to',
        'reporting-endpoints',
        'nel',
      ]);

      upstream.headers.forEach((value, key) => {
        const lowerKey = key.toLowerCase();
        if (!strippedHeaders.has(lowerKey)) {
          if (lowerKey === 'x-action-redirect' || lowerKey === 'x-nextjs-redirect' || lowerKey === 'location') {
            res.setHeader(key, rewritePortalUrlValue(value, proxyPrefix, finalUrl.origin, finalUrl.toString()));
          } else {
            res.setHeader(key, value);
          }
        }
      });

      const rawSetCookies =
        typeof (upstream.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie === 'function'
          ? (upstream.headers as unknown as { getSetCookie: () => string[] }).getSetCookie()
          : [];
      if (rawSetCookies.length > 0) {
        const scopedCookies = rawSetCookies
          .filter((sc) => !sc.trim().toLowerCase().startsWith('prime_study_session='))
          .map((sc) =>
            sc
              .replace(/;\s*domain=[^;]*/gi, '')
              .replace(/;\s*path=[^;]*/gi, '')
              .concat(`; Path=${proxyPrefix}`)
          );
        if (scopedCookies.length > 0) {
          res.setHeader('Set-Cookie', scopedCookies);
        }
      }

      if (isHtml) {
        const rawHtml = await upstream.text();
        const rewritten = rewritePortalHtml(
          rawHtml,
          proxyPrefix,
          finalUrl.origin,
          `${finalUrl.pathname || '/'}${finalUrl.search || ''}`,
          finalUrl.toString()
        );
        res.status(upstream.status).setHeader('Content-Type', 'text/html; charset=utf-8').send(rewritten);
        return;
      }

      if (isCss) {
        const rawCss = await upstream.text();
        const rewrittenCss = rewritePortalCssUrls(rawCss, proxyPrefix, finalUrl.origin, finalUrl.toString());
        res.status(upstream.status).setHeader('Content-Type', upstream.headers.get('content-type') || 'text/css; charset=utf-8').send(rewrittenCss);
        return;
      }

      res.status(upstream.status);
      if (!upstream.body) {
        res.end();
        return;
      }
      const nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
      nodeStream.on('error', () => {
        if (!res.headersSent) res.status(502).end();
        else res.end();
      });
      nodeStream.pipe(res);
    } catch {
      if (isDocumentNav) {
        if (!res.headersSent) {
          res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8').send(renderPortalErrorHtml());
        }
      } else if (!res.headersSent) {
        res.status(502).json({ error: PORTAL_GENERIC_ERROR_MSG });
      }
    }
  });

  app.post('/api/tests/:id/submit', requireAuth, async (req: AuthenticatedRequest, res) => {
    const row = db.prepare('SELECT * FROM tests WHERE id = ?').get(req.params.id) as
      | {
          id: string;
          course_id: string;
          title: string;
          subject: string;
          description: string;
          duration_minutes: number;
          total_marks: number;
          scheduled_date: string;
          questions_json: string;
          attachments_json?: string;
        }
      | undefined;

    if (!row) {
      res.status(404).json({ error: 'Test not found.' });
      return;
    }

    const { unlockedSet, coursesById } = getCourseLockMapForUser(req.authUser!);
    if (!isEntityUnlockedForUser(req.authUser, row.course_id, unlockedSet, coursesById)) {
      res.status(403).json({
        error: 'This course is locked. Please enter its Access Key to submit tests.',
        code: 'COURSE_LOCKED',
        courseId: row.course_id,
      });
      return;
    }

    const existingAttempt = db
      .prepare('SELECT id FROM test_attempts WHERE test_id = ? AND user_id = ? LIMIT 1')
      .get(row.id, req.authUser!.id);
    if (existingAttempt && req.authUser!.role !== 'admin') {
      res.status(409).json({
        error: 'You have already submitted this test. Open See Results to inspect your score and analysis.',
      });
      return;
    }

    const answers = (req.body?.answers || {}) as Record<string, number>;
    const timeTakenSeconds = Math.max(1, Math.min(18000, Number(req.body?.timeTakenSeconds || 0)));

    const questions = JSON.parse(row.questions_json || '[]') as Array<{
      id: string;
      question: string;
      options: string[];
      correctIndex: number;
      marks: number;
      explanation?: string;
      imageUrl?: string;
      imageUrls?: string[];
    }>;
    let attachments: Array<{ id: string; name: string; url: string; mimeType: string; sizeLabel?: string }> = [];
    try {
      const parsedAtt = JSON.parse(row.attachments_json || '[]');
      if (Array.isArray(parsedAtt)) attachments = parsedAtt;
    } catch {
      attachments = [];
    }

    let score = 0;
    let correctCount = 0;
    let wrongCount = 0;

    const breakdown = questions.map((q) => {
      const chosen = typeof answers[q.id] === 'number' ? answers[q.id] : -1;
      const isSkipped = chosen === -1;
      const isCorrect = !isSkipped && chosen === q.correctIndex;
      if (!isSkipped) {
        if (isCorrect) {
          score += q.marks;
          correctCount += 1;
        } else {
          wrongCount += 1;
        }
      }
      const imgs =
        Array.isArray(q.imageUrls) && q.imageUrls.length > 0
          ? q.imageUrls.map((u) => String(u).trim()).filter(Boolean)
          : q.imageUrl && q.imageUrl.trim()
            ? [q.imageUrl.trim()]
            : [];
      return {
        questionId: q.id,
        question: q.question,
        options: q.options,
        chosenIndex: chosen,
        correctIndex: q.correctIndex,
        isCorrect,
        isSkipped,
        marks: q.marks,
        explanation: q.explanation || '',
        imageUrl: imgs[0] || '',
        imageUrls: imgs,
      };
    });

    const nowIso = new Date().toISOString();
    const attemptId = generateId('att');
    db.prepare(`
      INSERT INTO test_attempts (id, test_id, user_id, answers_json, score, total_marks, correct_count, wrong_count, time_taken_seconds, submitted_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      attemptId,
      row.id,
      req.authUser!.id,
      JSON.stringify(answers),
      score,
      row.total_marks,
      correctCount,
      wrongCount,
      timeTakenSeconds,
      nowIso
    );

    // Award genuine merit certificate if score >= 60% and not already issued for this test
    const totalQuestions = questions.length;
    const unattemptedCount = Math.max(0, totalQuestions - correctCount - wrongCount);
    const attemptedCount = correctCount + wrongCount;
    const pct = row.total_marks > 0 ? (score / row.total_marks) * 100 : 0;
    const percentage = Math.round(pct * 10) / 10;
    const accuracyPercent = attemptedCount > 0 ? Math.round((correctCount / attemptedCount) * 1000) / 10 : 0;

    let newCertificate = null;
    if (pct >= 60) {
      const certTitle = `Merit Achievement — ${row.title}`;
      const existingCert = db
        .prepare('SELECT id FROM certificates WHERE user_id = ? AND title = ?')
        .get(req.authUser!.id, certTitle);
      if (!existingCert) {
        const certId = generateId('cert');
        const certCode = `PRM-CERT-${Date.now().toString().slice(-6)}`;
        db.prepare(`
          INSERT INTO certificates (id, user_id, course_id, title, certificate_code, issued_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(certId, req.authUser!.id, row.course_id, certTitle, certCode, nowIso);
        newCertificate = { id: certId, title: certTitle, certificate_code: certCode, issued_at: nowIso };
      }
    }

    if (req.authUser!.role === 'student') {
      await syncStudentWithTimeout(req.authUser!.id);
    }

    res.json({
      test: {
        id: row.id,
        course_id: row.course_id,
        title: row.title,
        subject: row.subject,
        description: row.description,
        duration_minutes: row.duration_minutes,
        total_marks: row.total_marks,
        scheduled_date: row.scheduled_date,
        attachments,
      },
      attempt: {
        id: attemptId,
        score,
        total_marks: row.total_marks,
        correct_count: correctCount,
        wrong_count: wrongCount,
        unattempted_count: unattemptedCount,
        total_questions: totalQuestions,
        percentage,
        accuracy_percent: accuracyPercent,
        time_taken_seconds: timeTakenSeconds,
        submitted_at: nowIso,
      },
      breakdown,
      newCertificate,
    });
  });

  // ==================== LIVE CLASSES ====================
  app.get('/api/live-classes', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      await syncBatchContentToSqlite(req.query.refresh === '1');
      const { unlockedSet, coursesById } = getCourseLockMapForUser(req.authUser!);
      const rows = db.prepare('SELECT * FROM live_classes ORDER BY scheduled_start DESC, created_at DESC').all() as Array<{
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
      }>;

      const reminders = db
        .prepare('SELECT live_class_id FROM live_class_reminders WHERE user_id = ?')
        .all(req.authUser!.id) as Array<{ live_class_id: string }>;
      const reminderSet = new Set(reminders.map((r) => r.live_class_id));

      const isAdmin = req.authUser?.role === 'admin';
      const unlockedRows = rows.filter((row) =>
        isEntityUnlockedForUser(req.authUser, row.course_id, unlockedSet, coursesById)
      );
      const classes = unlockedRows.map((row) => {
        const effStatus = getEffectiveLiveStatus(row);
        return {
          ...row,
          effective_status: effStatus,
          has_reminder: reminderSet.has(row.id),
          meeting_url: isAdmin || effStatus === 'live' ? row.meeting_url : '',
        };
      });

      res.json({ classes, locked: !isUserBatchUnlocked(req.authUser) && classes.length === 0 });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load live classes.' });
    }
  });

  app.post('/api/live-classes/:id/reminder', requireAuth, async (req: AuthenticatedRequest, res) => {
    const lc = db.prepare('SELECT id, course_id, title FROM live_classes WHERE id = ?').get(req.params.id) as
      | { id: string; course_id: string; title: string }
      | undefined;
    if (!lc) {
      res.status(404).json({ error: 'Live class not found.' });
      return;
    }
    const { unlockedSet, coursesById } = getCourseLockMapForUser(req.authUser!);
    if (!isEntityUnlockedForUser(req.authUser, lc.course_id, unlockedSet, coursesById)) {
      res.status(403).json({
        error: 'This course is locked. Please enter its Access Key first.',
        code: 'COURSE_LOCKED',
        courseId: lc.course_id,
      });
      return;
    }

    const existing = db
      .prepare('SELECT id FROM live_class_reminders WHERE live_class_id = ? AND user_id = ?')
      .get(lc.id, req.authUser!.id) as { id: string } | undefined;

    const nowIso = new Date().toISOString();
    if (existing) {
      db.prepare('DELETE FROM live_class_reminders WHERE id = ?').run(existing.id);
      db.prepare('UPDATE users SET updated_at = ? WHERE id = ?').run(nowIso, req.authUser!.id);
      if (req.authUser!.role === 'student') {
        await syncStudentWithTimeout(req.authUser!.id, 2000);
      }
      res.json({ hasReminder: false });
      return;
    }

    db.prepare('INSERT INTO live_class_reminders (id, live_class_id, user_id, created_at) VALUES (?, ?, ?, ?)').run(
      generateId('rem'),
      lc.id,
      req.authUser!.id,
      nowIso
    );
    db.prepare(`
      INSERT INTO notifications (id, user_id, type, title, message, target_screen, target_id, created_at)
      VALUES (?, ?, 'live_upcoming', ?, ?, 'live_classes', ?, ?)
    `).run(
      generateId('ntf'),
      req.authUser!.id,
      'Reminder Set for Live Class',
      `We will alert you before "${lc.title}" begins.`,
      lc.id,
      nowIso
    );
    db.prepare('UPDATE users SET updated_at = ? WHERE id = ?').run(nowIso, req.authUser!.id);
    if (req.authUser!.role === 'student') {
      await syncStudentWithTimeout(req.authUser!.id, 2000);
    }

    res.json({ hasReminder: true });
  });

  // ==================== PROGRESS & DOWNLOADS ====================
  app.get('/api/progress', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      await syncBatchContentToSqlite(req.query.refresh === '1');
      const userId = req.authUser!.id;
      const { unlockedSet, coursesById } = getCourseLockMapForUser(req.authUser!);

      const lectureMaterials = (
        db.prepare("SELECT id, course_id FROM study_materials WHERE category = 'lectures'").all() as Array<{
          id: string;
          course_id: string;
        }>
      ).filter((m) => isEntityUnlockedForUser(req.authUser, m.course_id, unlockedSet, coursesById));

      const dppMaterials = (
        db.prepare("SELECT id, course_id FROM study_materials WHERE category = 'dpps'").all() as Array<{
          id: string;
          course_id: string;
        }>
      ).filter((m) => isEntityUnlockedForUser(req.authUser, m.course_id, unlockedSet, coursesById));

      const publishedTests = (
        db.prepare('SELECT id, course_id FROM tests WHERE is_published = 1').all() as Array<{
          id: string;
          course_id: string;
        }>
      ).filter((t) => isEntityUnlockedForUser(req.authUser, t.course_id, unlockedSet, coursesById));

      const unlockedLectIds = new Set(lectureMaterials.map((m) => m.id));
      const unlockedDppIds = new Set(dppMaterials.map((m) => m.id));
      const unlockedTestIds = new Set(publishedTests.map((t) => t.id));

      const completedLectureRows = (
        db
          .prepare(
            `SELECT sp.material_id FROM student_progress sp
             JOIN study_materials m ON m.id = sp.material_id
             WHERE sp.user_id = ? AND m.category = 'lectures' AND sp.completed = 1`
          )
          .all(userId) as Array<{ material_id: string }>
      ).filter((r) => unlockedLectIds.has(r.material_id));

      const completedDppRows = (
        db
          .prepare(
            `SELECT sp.material_id FROM student_progress sp
             JOIN study_materials m ON m.id = sp.material_id
             WHERE sp.user_id = ? AND m.category = 'dpps' AND sp.dpp_completed = 1`
          )
          .all(userId) as Array<{ material_id: string }>
      ).filter((r) => unlockedDppIds.has(r.material_id));

      const attempts = (
        db
          .prepare(
            `SELECT ta.*, t.title as test_title, t.subject
             FROM test_attempts ta
             JOIN tests t ON t.id = ta.test_id
             WHERE ta.user_id = ?
             ORDER BY ta.submitted_at DESC`
          )
          .all(userId) as Array<{
          id: string;
          test_id: string;
          test_title: string;
          subject: string;
          score: number;
          total_marks: number;
          submitted_at: string;
        }>
      ).filter((a) => unlockedTestIds.has(a.test_id));

      const continueLearning = (
        db
          .prepare(
            `SELECT m.*, sp.watched_seconds, sp.duration_seconds as tracked_duration, sp.completed, sp.last_accessed_at
             FROM student_progress sp
             JOIN study_materials m ON m.id = sp.material_id
             WHERE sp.user_id = ? AND m.category = 'lectures'
             ORDER BY sp.last_accessed_at DESC
             LIMIT 12`
          )
          .all(userId) as Array<Record<string, unknown> & { course_id: string }>
      )
        .filter((m) => isEntityUnlockedForUser(req.authUser, m.course_id, unlockedSet, coursesById))
        .slice(0, 4);

      const avgScorePercent =
        attempts.length > 0
          ? Math.round(
              attempts.reduce((acc, a) => acc + (a.total_marks > 0 ? (a.score / a.total_marks) * 100 : 0), 0) /
                attempts.length
            )
          : 0;

      res.json({
        summary: {
          totalLectures: lectureMaterials.length,
          completedLectures: completedLectureRows.length,
          totalDpps: dppMaterials.length,
          completedDpps: completedDppRows.length,
          totalTests: publishedTests.length,
          attemptedTests: new Set(attempts.map((a) => a.test_id)).size,
          avgScorePercent,
        },
        recentAttempts: attempts.slice(0, 5),
        continueLearning,
        locked:
          !isUserBatchUnlocked(req.authUser) &&
          lectureMaterials.length === 0 &&
          dppMaterials.length === 0 &&
          publishedTests.length === 0,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load learning progress.' });
    }
  });

  app.post('/api/progress/lecture', requireAuth, async (req: AuthenticatedRequest, res) => {
    const materialId = String(req.body?.materialId || '');
    const watchedSeconds = Math.max(0, Math.floor(Number(req.body?.watchedSeconds || 0)));
    const durationSeconds = Math.max(0, Math.floor(Number(req.body?.durationSeconds || 0)));
    const completed = Boolean(req.body?.completed);

    const mat = db.prepare('SELECT id, course_id FROM study_materials WHERE id = ?').get(materialId) as
      | { id: string; course_id: string }
      | undefined;
    if (!mat) {
      res.status(404).json({ error: 'Lecture not found.' });
      return;
    }
    const { unlockedSet, coursesById } = getCourseLockMapForUser(req.authUser!);
    if (!isEntityUnlockedForUser(req.authUser, mat.course_id, unlockedSet, coursesById)) {
      res.status(403).json({
        error: 'This course is locked.',
        code: 'COURSE_LOCKED',
        courseId: mat.course_id,
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const existing = db
      .prepare('SELECT id, completed FROM student_progress WHERE user_id = ? AND material_id = ?')
      .get(req.authUser!.id, materialId) as { id: string; completed: number } | undefined;

    if (existing) {
      const nextCompleted = existing.completed === 1 || completed ? 1 : 0;
      db.prepare(`
        UPDATE student_progress
        SET watched_seconds = ?, duration_seconds = CASE WHEN ? > 0 THEN ? ELSE duration_seconds END, completed = ?, last_accessed_at = ?
        WHERE id = ?
      `).run(watchedSeconds, durationSeconds, durationSeconds, nextCompleted, nowIso, existing.id);
    } else {
      db.prepare(`
        INSERT INTO student_progress (id, user_id, material_id, watched_seconds, duration_seconds, completed, dpp_completed, last_accessed_at)
        VALUES (?, ?, ?, ?, ?, ?, 0, ?)
      `).run(generateId('prog'), req.authUser!.id, materialId, watchedSeconds, durationSeconds, completed ? 1 : 0, nowIso);
    }

    if (req.authUser!.role === 'student') {
      await syncStudentWithTimeout(req.authUser!.id);
    }

    res.json({ success: true });
  });

  app.post('/api/progress/dpp', requireAuth, async (req: AuthenticatedRequest, res) => {
    const materialId = String(req.body?.materialId || '');
    const completed = Boolean(req.body?.completed);

    const mat = db.prepare('SELECT id, course_id FROM study_materials WHERE id = ?').get(materialId) as
      | { id: string; course_id: string }
      | undefined;
    if (!mat) {
      res.status(404).json({ error: 'DPP not found.' });
      return;
    }
    const { unlockedSet, coursesById } = getCourseLockMapForUser(req.authUser!);
    if (!isEntityUnlockedForUser(req.authUser, mat.course_id, unlockedSet, coursesById)) {
      res.status(403).json({
        error: 'This course is locked.',
        code: 'COURSE_LOCKED',
        courseId: mat.course_id,
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const existing = db
      .prepare('SELECT id FROM student_progress WHERE user_id = ? AND material_id = ?')
      .get(req.authUser!.id, materialId) as { id: string } | undefined;

    if (existing) {
      db.prepare('UPDATE student_progress SET dpp_completed = ?, last_accessed_at = ? WHERE id = ?').run(
        completed ? 1 : 0,
        nowIso,
        existing.id
      );
    } else {
      db.prepare(`
        INSERT INTO student_progress (id, user_id, material_id, watched_seconds, duration_seconds, completed, dpp_completed, last_accessed_at)
        VALUES (?, ?, ?, 0, 0, 0, ?, ?)
      `).run(generateId('prog'), req.authUser!.id, materialId, completed ? 1 : 0, nowIso);
    }

    if (req.authUser!.role === 'student') {
      await syncStudentWithTimeout(req.authUser!.id);
    }

    res.json({ success: true, dppCompleted: completed });
  });

  app.get('/api/downloads', requireAuth, async (req: AuthenticatedRequest, res) => {
    await syncBatchContentToSqlite(req.query.refresh === '1').catch(() => {});
    const { unlockedSet, coursesById } = getCourseLockMapForUser(req.authUser!);
    const rows = (
      db
        .prepare(
          `SELECT d.*,
            COALESCE(NULLIF(d.title, ''), m.title, 'Download') as title,
            COALESCE(NULLIF(d.subject, ''), m.subject, 'General') as subject,
            COALESCE(NULLIF(d.category, ''), m.category, 'dpps') as category,
            COALESCE(NULLIF(d.course_id, ''), m.course_id, '') as course_id,
            COALESCE(NULLIF(d.description, ''), m.description, '') as description,
            COALESCE(NULLIF(d.file_url, ''), m.file_url, '') as file_url,
            COALESCE(NULLIF(d.video_url, ''), m.video_url, '') as video_url,
            COALESCE(NULLIF(d.thumbnail_url, ''), m.thumbnail_url, '') as thumbnail_url,
            COALESCE(NULLIF(d.file_size_label, ''), m.file_size_label, '') as file_size_label,
            COALESCE(NULLIF(d.folder_id, ''), m.download_folder_id, m.folder_id, '') as folder_id,
            COALESCE(m.download_folder_id, '') as download_folder_id,
            COALESCE(m.attached_note_title, '') as attached_note_title,
            COALESCE(m.attached_note_file_url, '') as attached_note_file_url,
            COALESCE(m.teacher_name, '') as teacher_name,
            COALESCE(m.chapter_number, 1) as chapter_number,
            COALESCE(m.duration_seconds, 0) as duration_seconds,
            COALESCE(m.content_body, '') as content_body
           FROM downloads d
           LEFT JOIN study_materials m ON m.id = d.material_id
           WHERE d.user_id = ?
           ORDER BY d.downloaded_at DESC`
        )
        .all(req.authUser!.id) as Array<Record<string, unknown> & { course_id: string }>
    ).filter((r) => !r.course_id || isEntityUnlockedForUser(req.authUser, r.course_id, unlockedSet, coursesById));

    const downloadFolders = db
      .prepare("SELECT * FROM folders WHERE category = 'downloads' ORDER BY sort_order ASC, created_at DESC")
      .all();

    const catalogItems = (
      db
        .prepare(
          `SELECT m.*
           FROM study_materials m
           WHERE m.category = 'downloads' OR TRIM(COALESCE(m.download_folder_id, '')) != ''
           ORDER BY m.created_at DESC, m.chapter_number DESC`
        )
        .all() as Array<Record<string, unknown> & { course_id: string }>
    ).filter(
      (m) => !m.course_id || m.course_id === 'downloads' || isEntityUnlockedForUser(req.authUser, m.course_id, unlockedSet, coursesById)
    );

    res.json({
      downloads: rows,
      folders: downloadFolders,
      catalogItems,
      locked: !isUserBatchUnlocked(req.authUser) && rows.length === 0 && catalogItems.length === 0,
    });
  });

  app.post('/api/downloads', requireAuth, async (req: AuthenticatedRequest, res) => {
    const body = req.body || {};
    const materialId = String(body.materialId || body.itemId || generateId('dl'));
    const itemType = String(body.itemType || body.item_type || 'material');
    const courseId = String(body.courseId || body.course_id || '');
    const category = String(body.category || 'dpps');
    const subject = String(body.subject || 'General');
    const title = String(body.title || 'Study Material');
    const description = String(body.description || '');
    const fileUrl = String(body.fileUrl || body.file_url || '');
    const videoUrl = String(body.videoUrl || body.video_url || '');
    const thumbnailUrl = String(body.thumbnailUrl || body.thumbnail_url || '');
    const fileSizeLabel = String(body.fileSizeLabel || body.file_size_label || '');
    const mimeType = String(body.mimeType || body.mime_type || '');
    const folderId = String(body.folderId || body.downloadFolderId || body.folder_id || '');
    const parentId = String(body.parentId || body.parent_id || '');

    const { unlockedSet, coursesById } = getCourseLockMapForUser(req.authUser!);
    if (courseId && courseId !== 'downloads' && !isEntityUnlockedForUser(req.authUser, courseId, unlockedSet, coursesById)) {
      res.status(403).json({
        error: 'This course is locked.',
        code: 'COURSE_LOCKED',
        courseId,
      });
      return;
    }

    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO downloads (id, user_id, material_id, item_type, course_id, category, subject, title, description, file_url, video_url, thumbnail_url, file_size_label, mime_type, parent_id, folder_id, downloaded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, material_id) DO UPDATE SET
         downloaded_at = excluded.downloaded_at,
         title = COALESCE(NULLIF(excluded.title, ''), downloads.title),
         file_url = COALESCE(NULLIF(excluded.file_url, ''), downloads.file_url),
         video_url = COALESCE(NULLIF(excluded.video_url, ''), downloads.video_url),
         file_size_label = COALESCE(NULLIF(excluded.file_size_label, ''), downloads.file_size_label),
         folder_id = COALESCE(NULLIF(excluded.folder_id, ''), downloads.folder_id)`
    ).run(
      generateId('dl'),
      req.authUser!.id,
      materialId,
      itemType,
      courseId,
      category,
      subject,
      title,
      description,
      fileUrl,
      videoUrl,
      thumbnailUrl,
      fileSizeLabel,
      mimeType,
      parentId,
      folderId,
      nowIso
    );
    db.prepare('UPDATE users SET updated_at = ? WHERE id = ?').run(nowIso, req.authUser!.id);
    if (req.authUser!.role === 'student') {
      await syncStudentWithTimeout(req.authUser!.id, 2000);
    }
    res.json({ success: true, materialId });
  });

  app.delete('/api/downloads/:materialId', requireAuth, async (req: AuthenticatedRequest, res) => {
    const nowIso = new Date().toISOString();
    db.prepare('DELETE FROM downloads WHERE user_id = ? AND (material_id = ? OR id = ?)').run(
      req.authUser!.id,
      req.params.materialId,
      req.params.materialId
    );
    db.prepare('UPDATE users SET updated_at = ? WHERE id = ?').run(nowIso, req.authUser!.id);
    if (req.authUser!.role === 'student') {
      await syncStudentWithTimeout(req.authUser!.id, 2000);
    }
    res.json({ success: true });
  });

  // ==================== NOTIFICATIONS & SUPPORT ====================
  app.get('/api/notifications', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      await syncBatchContentToSqlite(req.query.refresh === '1');
      const rows = db
        .prepare(
          `SELECT n.*,
            CASE WHEN nr.notification_id IS NOT NULL THEN 1 ELSE 0 END as is_read
           FROM notifications n
           LEFT JOIN notification_reads nr ON nr.notification_id = n.id AND nr.user_id = ?
           WHERE (n.user_id IS NULL OR n.user_id = ?) AND n.type NOT IN ('student_activity_sync', 'entity_meta_sync', 'support_ticket_sync')
           ORDER BY n.created_at DESC
           LIMIT 50`
        )
        .all(req.authUser!.id, req.authUser!.id) as Array<{ is_read: number }>;

      const unreadCount = rows.filter((r) => r.is_read === 0).length;
      res.json({ notifications: rows, unreadCount });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load notifications.' });
    }
  });

  app.post('/api/notifications/:id/read', requireAuth, async (req: AuthenticatedRequest, res) => {
    const nowIso = new Date().toISOString();
    db.prepare(
      'INSERT OR IGNORE INTO notification_reads (notification_id, user_id, read_at) VALUES (?, ?, ?)'
    ).run(req.params.id, req.authUser!.id, nowIso);
    db.prepare('UPDATE users SET updated_at = ? WHERE id = ?').run(nowIso, req.authUser!.id);
    if (req.authUser!.role === 'student') {
      await syncStudentWithTimeout(req.authUser!.id, 2000);
    }
    res.json({ success: true });
  });

  app.post('/api/notifications/read-all', requireAuth, async (req: AuthenticatedRequest, res) => {
    const rows = db
      .prepare('SELECT id FROM notifications WHERE user_id IS NULL OR user_id = ?')
      .all(req.authUser!.id) as Array<{ id: string }>;
    const nowIso = new Date().toISOString();
    const stmt = db.prepare(
      'INSERT OR IGNORE INTO notification_reads (notification_id, user_id, read_at) VALUES (?, ?, ?)'
    );
    for (const r of rows) {
      stmt.run(r.id, req.authUser!.id, nowIso);
    }
    db.prepare('UPDATE users SET updated_at = ? WHERE id = ?').run(nowIso, req.authUser!.id);
    if (req.authUser!.role === 'student') {
      await syncStudentWithTimeout(req.authUser!.id, 2000);
    }
    res.json({ success: true });
  });

  app.get('/api/support', requireAuth, async (req: AuthenticatedRequest, res) => {
    await mergeSupportTicketsFromCloud(req.authUser!.id);
    const tickets = db
      .prepare(
        `SELECT id, user_id, subject, message, status,
          COALESCE(admin_reply, '') as admin_reply,
          COALESCE(replied_at, '') as replied_at,
          COALESCE(resolved_at, '') as resolved_at,
          created_at,
          COALESCE(NULLIF(updated_at, ''), created_at) as updated_at
         FROM support_tickets
         WHERE user_id = ?
         ORDER BY created_at DESC`
      )
      .all(req.authUser!.id);
    res.json({ tickets });
  });

  app.post('/api/support', requireAuth, async (req: AuthenticatedRequest, res) => {
    const subject = String(req.body?.subject || '').trim();
    const message = String(req.body?.message || '').trim();
    if (subject.length < 3 || message.length < 5) {
      res.status(400).json({ error: 'Please provide both a subject and message.' });
      return;
    }
    const id = generateId('tkt');
    const nowIso = new Date().toISOString();
    const safeSubject = subject.slice(0, 120);
    const safeMessage = message.slice(0, 2000);
    db.prepare(
      `INSERT INTO support_tickets (id, user_id, subject, message, status, admin_reply, replied_at, resolved_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'Open', '', '', '', ?, ?)`
    ).run(id, req.authUser!.id, safeSubject, safeMessage, nowIso, nowIso);

    const ticket = db
      .prepare(
        `SELECT id, user_id, subject, message, status, admin_reply, replied_at, resolved_at, created_at, updated_at
         FROM support_tickets WHERE id = ?`
      )
      .get(id);

    await syncStudentWithTimeout(req.authUser!.id);
    const cloudPasscode = getServerCloudAdminPasscode();
    if (cloudPasscode && ticket) {
      await Promise.race([
        upsertBatchEntity(cloudPasscode, 'notification', {
          id: `tkt_sync_${id}`,
          user_id: '__student_activity__',
          type: 'support_ticket_sync',
          title: safeSubject,
          message: JSON.stringify(ticket),
          target_screen: 'admin',
          target_id: req.authUser!.id,
          created_at: nowIso,
        }).catch(() => {}),
        new Promise<void>((resolve) => setTimeout(resolve, 2000)),
      ]);
    }

    res.status(201).json({ success: true, id, ticket });
  });

  // ==================== ADMIN BOOTSTRAP & PANEL ====================
  app.get('/api/admin/bootstrap-status', (_req, res) => {
    const adminRow = db.prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'admin'").get() as { cnt: number };
    res.json({
      hasAdmin: adminRow.cnt > 0,
      envPasscodeConfigured: true,
    });
  });

  app.post('/api/admin/claim', (req, res) => {
    const fullName = String(req.body?.fullName || 'Prime Study Admin').trim();
    const mobile = normalizeMobile(req.body?.mobile);
    const password = String(req.body?.password || '');
    const passcode = String(req.body?.passcode || '');

    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    const adminCount = (db.prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'admin'").get() as { cnt: number }).cnt;

    if (envPasscode) {
      if (passcode !== envPasscode) {
        res.status(403).json({ error: 'Invalid server ADMIN_PASSCODE.' });
        return;
      }
    } else if (adminCount > 0) {
      res.status(403).json({ error: 'An administrator account has already been claimed. Please sign in.' });
      return;
    }

    if (!mobile) {
      res.status(400).json({ error: 'Valid 10-digit admin mobile number is required.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Admin password must be at least 6 characters.' });
      return;
    }

    const existingMobile = db.prepare('SELECT id FROM users WHERE mobile = ?').get(mobile) as { id: string } | undefined;
    const nowIso = new Date().toISOString();
    const passwordHash = hashPassword(password);
    let adminId: string;

    if (existingMobile) {
      adminId = existingMobile.id;
      db.prepare("UPDATE users SET role = 'admin', full_name = ?, password_hash = ?, updated_at = ? WHERE id = ?").run(
        fullName,
        passwordHash,
        nowIso,
        adminId
      );
    } else {
      adminId = generateId('adm');
      db.prepare(`
        INSERT INTO users (id, student_code, full_name, mobile, email, password_hash, role, avatar_url, class_name, batch_name, is_active, created_at, updated_at)
        VALUES (?, ?, ?, ?, '', ?, 'admin', '', '10th', 'Abhay Batch', 1, ?, ?)
      `).run(adminId, nextStudentCode(), fullName, mobile, passwordHash, nowIso, nowIso);
    }

    if (passcode) {
      setServerCloudAdminPasscode(passcode);
    }
    syncDistUiBundleToSupabaseIfChanged({
      cloudPasscode: getServerCloudAdminPasscode(),
      rebuildIfStale: false,
    }).catch(() => {});

    const adminUser = db.prepare('SELECT * FROM users WHERE id = ?').get(adminId) as AuthenticatedRequest['authUser'];
    const token = signSessionToken({ userId: adminId, role: 'admin' });
    setSessionCookie(res, token);
    res.status(201).json({ user: sanitizeUser(adminUser), token });
  });

  app.post('/api/admin/login', async (req, res) => {
    try {
      const mobile = normalizeMobile(req.body?.mobile);
      const password = String(req.body?.password || '');
      const passcode = String(req.body?.passcode || '').trim();
      const envPasscode = process.env.ADMIN_PASSCODE?.trim();

      if (passcode) {
        if (envPasscode) {
          const a = Buffer.from(passcode);
          const b = Buffer.from(envPasscode);
          if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
            res.status(401).json({ error: 'Invalid Server Admin Passcode.' });
            return;
          }
        } else {
          try {
            await verifyBatchAdminPasscode(passcode);
          } catch (err) {
            res.status(401).json({ error: err instanceof Error ? err.message : 'Invalid Server Admin Passcode.' });
            return;
          }
        }

        setServerCloudAdminPasscode(passcode);
        let adminUser = db.prepare("SELECT * FROM users WHERE role = 'admin' LIMIT 1").get() as
          | AuthenticatedRequest['authUser']
          | undefined;
        if (!adminUser) {
          const nowIso = new Date().toISOString();
          const adminId = ADMIN_OWNER_ID;
          db.prepare(`
            INSERT INTO users (id, student_code, full_name, mobile, email, password_hash, role, avatar_url, class_name, batch_name, is_active, batch_unlocked, created_at, updated_at)
            VALUES (?, ?, 'Prime Study Administrator', '9999999999', '', ?, 'admin', '', '10th', 'Abhay Batch', 1, 1, ?, ?)
          `).run(adminId, nextStudentCode(), hashPassword(passcode), nowIso, nowIso);
          adminUser = db.prepare('SELECT * FROM users WHERE id = ?').get(adminId) as AuthenticatedRequest['authUser'];
        } else {
          db.prepare(
            "UPDATE users SET full_name = 'Prime Study Administrator', batch_name = 'Abhay Batch', is_active = 1, batch_unlocked = 1 WHERE id = ?"
          ).run(adminUser.id);
          adminUser = db.prepare('SELECT * FROM users WHERE id = ?').get(adminUser.id) as AuthenticatedRequest['authUser'];
        }

        // Ensure cloud primary course uses "10th Abhay Batch 2027" + banner and sync student activity in background
        (async () => {
          try {
            const cloud = await pullBatchContent(true);
            for (const c of cloud.courses) {
              const nextTitle = normalizeCourseTitle(c.title, c.id);
              const nextBanner = normalizeCourseBanner(c.banner_url);
              if (nextTitle !== c.title || nextBanner !== c.banner_url) {
                await upsertBatchEntity(passcode, 'course', {
                  ...c,
                  title: nextTitle,
                  banner_url: nextBanner,
                  updated_at: new Date().toISOString(),
                });
              }
            }
            await syncAllStudentsWithSupabase(true);
            await syncDistUiBundleToSupabaseIfChanged({
              cloudPasscode: passcode,
              rebuildIfStale: false,
            });
          } catch {
            // Non-blocking background normalization
          }
        })();

        const token = signSessionToken({ userId: adminUser!.id, role: 'admin' });
        setSessionCookie(res, token);
        res.json({ user: sanitizeUser(adminUser), token });
        return;
      }

      if (!mobile || !password) {
        res.status(400).json({ error: 'Server Admin Passcode is required.' });
        return;
      }

      const user = db.prepare("SELECT * FROM users WHERE mobile = ? AND role = 'admin'").get(mobile) as
        | (AuthenticatedRequest['authUser'] & { password_hash: string })
        | undefined;

      if (!user || !verifyPassword(password, user.password_hash)) {
        res.status(401).json({ error: 'Invalid administrator credentials.' });
        return;
      }

      const token = signSessionToken({ userId: user.id, role: 'admin' });
      setSessionCookie(res, token);
      res.json({ user: sanitizeUser(user), token });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Admin login failed.' });
    }
  });

  app.post('/api/admin/reverify', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const passcode = String(req.body?.passcode || '').trim();
      if (!passcode) {
        res.status(400).json({ error: 'Server Admin Passcode is required.' });
        return;
      }
      const envPasscode = process.env.ADMIN_PASSCODE?.trim();
      if (envPasscode) {
        const a = Buffer.from(passcode);
        const b = Buffer.from(envPasscode);
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
          res.status(401).json({ error: 'Invalid Server Admin Passcode.' });
          return;
        }
      } else {
        await verifyBatchAdminPasscode(passcode);
      }

      setServerCloudAdminPasscode(passcode);
      syncDistUiBundleToSupabaseIfChanged({
        cloudPasscode: passcode,
        rebuildIfStale: false,
      }).catch(() => {});
      const freshToken = signSessionToken({ userId: req.authUser!.id, role: 'admin' });
      setSessionCookie(res, freshToken);
      res.json({
        success: true,
        user: sanitizeUser(req.authUser),
        token: freshToken,
      });
    } catch (err) {
      res.status(401).json({
        error: err instanceof Error ? err.message : 'Invalid Server Admin Passcode.',
      });
    }
  });

  app.get('/api/admin/overview', requireAdmin, async (_req, res) => {
    try {
      await syncAllStudentsWithSupabase(false);
      const students = (db.prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'student'").get() as { cnt: number }).cnt;
      const materials = (db.prepare('SELECT COUNT(*) as cnt FROM study_materials').get() as { cnt: number }).cnt;
      const tests = (db.prepare('SELECT COUNT(*) as cnt FROM tests').get() as { cnt: number }).cnt;
      const attempts = (db.prepare('SELECT COUNT(*) as cnt FROM test_attempts').get() as { cnt: number }).cnt;
      const liveClasses = (db.prepare('SELECT COUNT(*) as cnt FROM live_classes').get() as { cnt: number }).cnt;
      res.json({ students, materials, tests, attempts, liveClasses });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load admin overview.' });
    }
  });

  function queryAdminStudentsList(q: string, cloudSynced: boolean) {
    let sql = `
      SELECT u.id, u.student_code, u.full_name, u.mobile, u.email, u.avatar_url, u.class_name, u.batch_name, u.is_active, u.batch_unlocked, u.created_at,
        COALESCE(u.presence_status, 'inactive') as presence_status,
        COALESCE(u.presence_activity, '') as presence_activity,
        COALESCE(u.presence_updated_at, '') as presence_updated_at,
        (SELECT COUNT(*) FROM student_progress sp
          JOIN study_materials m ON m.id = sp.material_id
          WHERE sp.user_id = u.id AND m.category = 'lectures' AND (sp.watched_seconds > 0 OR sp.completed = 1)) as watched_lectures_count,
        (SELECT COUNT(*) FROM student_progress sp
          JOIN study_materials m ON m.id = sp.material_id
          WHERE sp.user_id = u.id AND m.category = 'lectures' AND sp.completed = 1) as completed_lectures,
        (SELECT COUNT(*) FROM student_progress sp
          JOIN study_materials m ON m.id = sp.material_id
          WHERE sp.user_id = u.id AND m.category = 'dpps' AND sp.dpp_completed = 1) as completed_dpps_count,
        (SELECT COUNT(*) FROM test_attempts ta WHERE ta.user_id = u.id) as test_attempts_count,
        COALESCE((SELECT ROUND(AVG(CASE WHEN ta.total_marks > 0 THEN (ta.score * 100.0 / ta.total_marks) ELSE 0 END))
          FROM test_attempts ta WHERE ta.user_id = u.id), 0) as avg_test_score_percent,
        (SELECT MAX(ts) FROM (
          SELECT MAX(sp.last_accessed_at) as ts FROM student_progress sp WHERE sp.user_id = u.id
          UNION ALL
          SELECT MAX(ta.submitted_at) as ts FROM test_attempts ta WHERE ta.user_id = u.id
          UNION ALL
          SELECT MAX(COALESCE(NULLIF(st.updated_at, ''), st.created_at)) as ts FROM support_tickets st WHERE st.user_id = u.id
          UNION ALL
          SELECT NULLIF(u.presence_updated_at, '') as ts
        )) as last_activity_at,
        (SELECT COUNT(*) FROM support_tickets st WHERE st.user_id = u.id AND st.status != 'Resolved') as open_tickets_count,
        (SELECT COUNT(*) FROM support_tickets st WHERE st.user_id = u.id) as total_tickets_count
      FROM users u
      WHERE u.role = 'student'
    `;
    const params: string[] = [];
    if (q) {
      sql += ' AND (u.full_name LIKE ? OR u.mobile LIKE ? OR u.student_code LIKE ?)';
      const like = `%${q}%`;
      params.push(like, like, like);
    }
    sql += ' ORDER BY open_tickets_count DESC, u.created_at DESC';
    const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown> & { id: string }>;
    return rows
      .map((row) => {
        const isOnlineNow = isStudentCurrentlyOnline(row.presence_status, row.presence_updated_at);
        const presenceUpdatedAt = String(row.presence_updated_at || '') || null;
        return {
          ...row,
          avatar_url: String(row.avatar_url || ''),
          batch_name: normalizeStudentBatchName(row.batch_name),
          is_online: isOnlineNow,
          presence_status: isOnlineNow ? 'active' : 'inactive',
          presence_activity: isOnlineNow ? String(row.presence_activity || 'Using App') : '',
          presence_updated_at: presenceUpdatedAt,
          cloud_synced: cloudSynced,
          open_tickets_count: Number(row.open_tickets_count || 0),
          total_tickets_count: Number(row.total_tickets_count || 0),
        };
      })
      .sort((a, b) => {
        if (a.is_online !== b.is_online) return a.is_online ? -1 : 1;
        if (b.open_tickets_count !== a.open_tickets_count) {
          return b.open_tickets_count - a.open_tickets_count;
        }
        return String((b as Record<string, unknown>).created_at || '').localeCompare(
          String((a as Record<string, unknown>).created_at || '')
        );
      });
  }

  app.get('/api/admin/students', requireAdmin, async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const isLivePoll = req.query.live === '1' || req.query.live === 'true';
    const syncInfo = await syncAllStudentsWithSupabase(!isLivePoll);
    const students = queryAdminStudentsList(q, syncInfo.cloudSynced);
    res.json({
      students,
      cloudSynced: syncInfo.cloudSynced,
      cloudSyncError: syncInfo.cloudSyncError || null,
    });
  });

  app.post('/api/admin/students/sync', requireAdmin, async (_req, res) => {
    const passcode = getServerCloudAdminPasscode();
    if (!passcode) {
      res.status(401).json({
        error: 'Admin cloud session expired. Please verify your Server Admin Passcode to continue.',
        code: 'ADMIN_CLOUD_SESSION_EXPIRED',
      });
      return;
    }
    const syncInfo = await syncAllStudentsWithSupabase(true);
    if (syncInfo.cloudSyncError) {
      res.status(502).json({ error: syncInfo.cloudSyncError });
      return;
    }
    const students = queryAdminStudentsList('', true);
    res.json({
      success: true,
      pushedCount: syncInfo.pushedCount,
      pulledCount: syncInfo.pulledCount,
      students,
    });
  });

  app.get('/api/admin/students/:id/activity', requireAdmin, async (req, res) => {
    const isLivePoll = req.query.live === '1' || req.query.live === 'true';
    const syncInfo = await syncAllStudentsWithSupabase(!isLivePoll);
    const snapshot = buildStudentActivitySnapshot(req.params.id);
    if (!snapshot) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }
    const summaryRow = queryAdminStudentsList('', syncInfo.cloudSynced).find((s) => s.id === req.params.id);
    const isOnlineNow = isStudentCurrentlyOnline(
      snapshot.student.presence_status,
      snapshot.student.presence_updated_at
    );
    res.json({
      student: summaryRow || {
        ...snapshot.student,
        is_online: isOnlineNow,
        presence_status: isOnlineNow ? 'active' : 'inactive',
        presence_activity: isOnlineNow ? snapshot.student.presence_activity || 'Using App' : '',
        presence_updated_at: snapshot.student.presence_updated_at || null,
        watched_lectures_count: snapshot.watchedLectures.length,
        completed_lectures: snapshot.watchedLectures.filter((l) => l.completed).length,
        completed_dpps_count: snapshot.completedDpps.length,
        test_attempts_count: snapshot.testAttempts.length,
        avg_test_score_percent:
          snapshot.testAttempts.length > 0
            ? Math.round(
                snapshot.testAttempts.reduce((acc, a) => acc + a.percentage, 0) / snapshot.testAttempts.length
              )
            : 0,
        last_activity_at: snapshot.syncedAt,
        cloud_synced: syncInfo.cloudSynced,
        open_tickets_count: (snapshot.supportTickets || []).filter((t) => t.status !== 'Resolved').length,
        total_tickets_count: (snapshot.supportTickets || []).length,
      },
      watchedLectures: snapshot.watchedLectures,
      testAttempts: snapshot.testAttempts,
      completedDpps: snapshot.completedDpps,
      supportTickets: snapshot.supportTickets || [],
      cloudSynced: syncInfo.cloudSynced,
      syncNote: syncInfo.cloudSyncError || (syncInfo.cloudSynced ? 'Synced with Supabase cloud' : 'Local SQLite view'),
    });
  });

  app.get('/api/admin/support', requireAdmin, async (_req, res) => {
    try {
      await syncAllStudentsWithSupabase(false);
      const rows = db
        .prepare(
          `SELECT st.id, st.user_id, st.subject, st.message, st.status,
            COALESCE(st.admin_reply, '') as admin_reply,
            COALESCE(st.replied_at, '') as replied_at,
            COALESCE(st.resolved_at, '') as resolved_at,
            st.created_at,
            COALESCE(NULLIF(st.updated_at, ''), st.created_at) as updated_at,
            COALESCE(u.full_name, 'Student') as student_name,
            COALESCE(u.student_code, '') as student_code,
            COALESCE(u.mobile, '') as student_mobile,
            COALESCE(u.avatar_url, '') as student_avatar_url
           FROM support_tickets st
           LEFT JOIN users u ON u.id = st.user_id
           ORDER BY
             CASE WHEN st.status = 'Open' THEN 0 WHEN st.status = 'Replied' THEN 1 ELSE 2 END,
             COALESCE(NULLIF(st.updated_at, ''), st.created_at) DESC`
        )
        .all();
      res.json({ tickets: rows });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load support tickets.' });
    }
  });

  app.patch('/api/admin/support/:id', requireAdmin, async (req, res) => {
    try {
      const existing = db
        .prepare(
          `SELECT id, user_id, subject, message, status, COALESCE(admin_reply, '') as admin_reply,
            COALESCE(replied_at, '') as replied_at, COALESCE(resolved_at, '') as resolved_at, created_at
           FROM support_tickets WHERE id = ?`
        )
        .get(req.params.id) as
        | {
            id: string;
            user_id: string;
            subject: string;
            message: string;
            status: string;
            admin_reply: string;
            replied_at: string;
            resolved_at: string;
            created_at: string;
          }
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Support ticket not found.' });
        return;
      }

      const incomingReply =
        typeof req.body?.adminReply === 'string'
          ? req.body.adminReply.trim().slice(0, 2000)
          : typeof req.body?.admin_reply === 'string'
            ? req.body.admin_reply.trim().slice(0, 2000)
            : existing.admin_reply;
      const markResolved = Boolean(req.body?.markResolved);
      const requestedStatus = typeof req.body?.status === 'string' ? req.body.status.trim() : '';

      if (requestedStatus && !['Open', 'Replied', 'Resolved'].includes(requestedStatus)) {
        res.status(400).json({ error: 'Invalid ticket status.' });
        return;
      }

      let nextStatus = existing.status;
      if (markResolved) {
        nextStatus = 'Resolved';
      } else if (requestedStatus) {
        nextStatus = requestedStatus;
      } else if (incomingReply) {
        nextStatus = existing.status === 'Resolved' ? 'Resolved' : 'Replied';
      }

      if (!incomingReply && nextStatus === existing.status) {
        res.status(400).json({ error: 'Please write a reply message or select a status update.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const nextRepliedAt = incomingReply ? (incomingReply !== existing.admin_reply ? nowIso : existing.replied_at || nowIso) : existing.replied_at;
      const nextResolvedAt = nextStatus === 'Resolved' ? existing.resolved_at || nowIso : '';

      db.prepare(
        `UPDATE support_tickets
         SET status = ?, admin_reply = ?, replied_at = ?, resolved_at = ?, updated_at = ?
         WHERE id = ?`
      ).run(nextStatus, incomingReply, nextRepliedAt, nextResolvedAt, nowIso, existing.id);

      const updatedTicket = db
        .prepare(
          `SELECT st.id, st.user_id, st.subject, st.message, st.status,
            COALESCE(st.admin_reply, '') as admin_reply,
            COALESCE(st.replied_at, '') as replied_at,
            COALESCE(st.resolved_at, '') as resolved_at,
            st.created_at,
            COALESCE(NULLIF(st.updated_at, ''), st.created_at) as updated_at,
            COALESCE(u.full_name, 'Student') as student_name,
            COALESCE(u.student_code, '') as student_code,
            COALESCE(u.mobile, '') as student_mobile,
            COALESCE(u.avatar_url, '') as student_avatar_url
           FROM support_tickets st
           LEFT JOIN users u ON u.id = st.user_id
           WHERE st.id = ?`
        )
        .get(existing.id) as Record<string, unknown>;

      const notifId = generateId('ntf');
      const notifTitle =
        nextStatus === 'Resolved'
          ? `Ticket Solved: ${existing.subject}`
          : `Support Reply: ${existing.subject}`;
      const notifMsg = incomingReply || 'Your support ticket has been marked as solved by the Admin.';

      db.prepare(
        `INSERT OR REPLACE INTO notifications (id, user_id, type, title, message, target_screen, target_id, created_at)
         VALUES (?, ?, 'support_reply', ?, ?, 'help_support', ?, ?)`
      ).run(notifId, existing.user_id, notifTitle, notifMsg.slice(0, 500), existing.id, nowIso);

      await Promise.race([
        sendPushToUser(existing.user_id, {
          title: notifTitle,
          body: notifMsg.slice(0, 200),
          tag: `support-${existing.id}`,
          targetScreen: 'help_support',
          targetId: existing.id,
        }).catch(() => {}),
        new Promise<void>((resolve) => setTimeout(resolve, 4500)),
      ]);

      const passcode = getServerCloudAdminPasscode();
      if (passcode) {
        upsertBatchEntity(passcode, 'notification', {
          id: notifId,
          user_id: existing.user_id,
          type: 'support_reply',
          title: notifTitle,
          message: notifMsg.slice(0, 500),
          target_screen: 'help_support',
          target_id: existing.id,
          created_at: nowIso,
        }).catch(() => {});
        upsertBatchEntity(passcode, 'notification', {
          id: `tkt_sync_${existing.id}`,
          user_id: '__student_activity__',
          type: 'support_ticket_sync',
          title: existing.subject,
          message: JSON.stringify(updatedTicket),
          target_screen: 'help_support',
          target_id: existing.user_id,
          created_at: nowIso,
        }).catch(() => {});
        syncSingleStudentToSupabase(existing.user_id).catch(() => {});
      }

      res.json({ success: true, ticket: updatedTicket });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update support ticket.' });
    }
  });

  app.patch('/api/admin/students/:id', requireAdmin, async (req, res) => {
    const target = db.prepare("SELECT * FROM users WHERE id = ?").get(req.params.id) as
      | AuthenticatedRequest['authUser']
      | undefined;
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    if (target.role === 'admin' || target.mobile === '9999999999') {
      res.status(400).json({ error: 'Admin account can never be suspended.' });
      return;
    }
    const isActive = req.body?.isActive !== undefined ? (req.body.isActive ? 1 : 0) : target.is_active;
    const fullName = req.body?.fullName ? String(req.body.fullName).trim().slice(0, 80) : target.full_name;
    const batchName = req.body?.batchName ? String(req.body.batchName).trim().slice(0, 80) : target.batch_name;
    db.prepare('UPDATE users SET is_active = ?, full_name = ?, batch_name = ?, updated_at = ? WHERE id = ?').run(
      isActive,
      fullName,
      batchName,
      new Date().toISOString(),
      target.id
    );
    try {
      await syncSingleStudentToSupabase(target.id);
    } catch {
      // ignore non-blocking cloud sync warning on status toggle
    }
    res.json({ success: true });
  });

  app.post('/api/admin/courses', requireAdmin, async (req, res) => {
    try {
      const cloudPasscode = getServerCloudAdminPasscode();
      if (!cloudPasscode) {
        res.status(401).json({
          error: 'Admin cloud session expired. Please verify your Server Admin Passcode to continue.',
          code: 'ADMIN_CLOUD_SESSION_EXPIRED',
        });
        return;
      }

      const title = String(req.body?.title || '').trim().slice(0, 100);
      const className = String(req.body?.className || '10th').trim().slice(0, 30);
      const academicSession = String(req.body?.academicSession || '').trim().slice(0, 30);
      const description = String(req.body?.description || '').trim().slice(0, 1000);
      const accessKey = String(req.body?.accessKey || '').trim().slice(0, 80);
      let bannerUrl = String(req.body?.bannerUrl || '').trim();

      if (title.length < 2) {
        res.status(400).json({ error: 'Course title is required.' });
        return;
      }

      const id = generateId('crs');
      const uploadedBannerBase64 =
        typeof req.body?.uploadedBannerBase64 === 'string' ? req.body.uploadedBannerBase64 : '';
      if (uploadedBannerBase64.startsWith('data:image/')) {
        const uploaded = await uploadBatchFile(cloudPasscode, uploadedBannerBase64, `${id}_banner`);
        bannerUrl = uploaded.publicUrl;
      }

      if (bannerUrl && !isValidHttpOrLocalUrl(bannerUrl)) {
        res.status(400).json({ error: 'Invalid banner URL.' });
        return;
      }

      const parsedModules = Array.isArray(req.body?.modules)
        ? normalizeCourseModules(req.body.modules, { fallbackToDefaults: false })
        : null;
      const modulesJson = parsedModules ? JSON.stringify(parsedModules) : '';

      const priceLabel = accessKey ? 'Purchase' : 'Free Course';
      const nowIso = new Date().toISOString();
      await upsertBatchEntity(cloudPasscode, 'course', {
        id,
        title,
        class_name: className,
        academic_session: academicSession,
        description,
        banner_url: bannerUrl,
        logo_url: '',
        price_label: priceLabel,
        is_active: 1,
        created_at: nowIso,
        updated_at: nowIso,
      });

      await upsertBatchEntity(cloudPasscode, 'notification', {
        id: `meta_${id}`,
        user_id: '__entity_meta__',
        type: 'entity_meta_sync',
        title,
        message: JSON.stringify({
          kind: 'course',
          access_key: accessKey,
          ...(parsedModules ? { modules: parsedModules } : {}),
        }),
        target_screen: 'admin',
        target_id: id,
        created_at: nowIso,
      }).catch(() => {});

      db.prepare(`
        INSERT OR REPLACE INTO courses (id, title, class_name, academic_session, description, banner_url, logo_url, price_label, access_key, modules_json, is_active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, ?, 1, ?, ?)
      `).run(id, title, className, academicSession, description, bannerUrl, priceLabel, accessKey, modulesJson, nowIso, nowIso);
      invalidateBatchPullCache();

      res.status(201).json({
        success: true,
        id,
        modules: parsedModules ?? cloneDefaultCourseModules(),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create course.' });
    }
  });

  app.put('/api/admin/courses/:id', requireAdmin, async (req, res) => {
    try {
      const cloudPasscode = getServerCloudAdminPasscode();
      if (!cloudPasscode) {
        res.status(401).json({
          error: 'Admin cloud session expired. Please verify your Server Admin Passcode to continue.',
          code: 'ADMIN_CLOUD_SESSION_EXPIRED',
        });
        return;
      }

      const course = db.prepare('SELECT * FROM courses WHERE id = ?').get(req.params.id) as
        | {
            id: string;
            banner_url: string;
            logo_url: string;
            price_label: string;
            access_key: string;
            modules_json?: string;
            created_at: string;
          }
        | undefined;
      if (!course) {
        res.status(404).json({ error: 'Course not found.' });
        return;
      }
      const title = String(req.body?.title || '').trim().slice(0, 100);
      const className = String(req.body?.className || '10th').trim().slice(0, 30);
      const academicSession = String(req.body?.academicSession || '').trim().slice(0, 30);
      const description = String(req.body?.description || '').trim().slice(0, 1000);
      const accessKey =
        req.body?.accessKey !== undefined ? String(req.body.accessKey).trim().slice(0, 80) : String(course.access_key || '');
      let bannerUrl = req.body?.bannerUrl !== undefined ? String(req.body.bannerUrl).trim() : course.banner_url;

      if (title.length < 2) {
        res.status(400).json({ error: 'Course title is required.' });
        return;
      }

      const uploadedBannerBase64 =
        typeof req.body?.uploadedBannerBase64 === 'string' ? req.body.uploadedBannerBase64 : '';
      if (uploadedBannerBase64.startsWith('data:image/')) {
        const uploaded = await uploadBatchFile(cloudPasscode, uploadedBannerBase64, `${course.id}_banner`);
        bannerUrl = uploaded.publicUrl;
      }

      if (bannerUrl && !isValidHttpOrLocalUrl(bannerUrl)) {
        res.status(400).json({ error: 'Invalid banner URL.' });
        return;
      }

      let modulesJson = String(course.modules_json || '');
      let parsedModulesForMeta: ReturnType<typeof normalizeCourseModules> | undefined;
      if (req.body?.resetModulesToDefault === true) {
        modulesJson = '';
      } else if (Array.isArray(req.body?.modules)) {
        parsedModulesForMeta = normalizeCourseModules(req.body.modules, { fallbackToDefaults: false });
        modulesJson = JSON.stringify(parsedModulesForMeta);
      } else if (modulesJson.trim()) {
        parsedModulesForMeta = parseCourseModulesJson(modulesJson);
      }

      const priceLabel = accessKey ? 'Purchase' : 'Free Course';
      const nowIso = new Date().toISOString();
      await upsertBatchEntity(cloudPasscode, 'course', {
        id: course.id,
        title,
        class_name: className,
        academic_session: academicSession,
        description,
        banner_url: bannerUrl,
        logo_url: course.logo_url || '',
        price_label: priceLabel,
        is_active: 1,
        created_at: course.created_at || nowIso,
        updated_at: nowIso,
      });

      await upsertBatchEntity(cloudPasscode, 'notification', {
        id: `meta_${course.id}`,
        user_id: '__entity_meta__',
        type: 'entity_meta_sync',
        title,
        message: JSON.stringify({
          kind: 'course',
          access_key: accessKey,
          ...(parsedModulesForMeta ? { modules: parsedModulesForMeta } : {}),
        }),
        target_screen: 'admin',
        target_id: course.id,
        created_at: nowIso,
      }).catch(() => {});

      db.prepare(`
        UPDATE courses SET title = ?, class_name = ?, academic_session = ?, description = ?, banner_url = ?, price_label = ?, access_key = ?, modules_json = ?, updated_at = ? WHERE id = ?
      `).run(title, className, academicSession, description, bannerUrl, priceLabel, accessKey, modulesJson, nowIso, req.params.id);
      invalidateBatchPullCache();
      res.json({ success: true, modules: parseCourseModulesJson(modulesJson) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update course.' });
    }
  });

  app.patch('/api/admin/courses/:id/modules', requireAdmin, async (req, res) => {
    try {
      const cloudPasscode = getServerCloudAdminPasscode();
      if (!cloudPasscode) {
        res.status(401).json({
          error: 'Admin cloud session expired. Please verify your Server Admin Passcode to continue.',
          code: 'ADMIN_CLOUD_SESSION_EXPIRED',
        });
        return;
      }

      const course = db.prepare('SELECT * FROM courses WHERE id = ?').get(req.params.id) as
        | { id: string; title: string; access_key: string; modules_json?: string }
        | undefined;
      if (!course) {
        res.status(404).json({ error: 'Course not found.' });
        return;
      }

      const resetDefaults = req.body?.resetDefaults === true;
      if (!resetDefaults && !Array.isArray(req.body?.modules)) {
        res.status(400).json({ error: 'Modules array is required.' });
        return;
      }

      const normalized = resetDefaults
        ? null
        : normalizeCourseModules(req.body.modules, { fallbackToDefaults: false });
      const modulesJson = normalized ? JSON.stringify(normalized) : '';
      const nowIso = new Date().toISOString();

      db.prepare('UPDATE courses SET modules_json = ?, updated_at = ? WHERE id = ?').run(
        modulesJson,
        nowIso,
        course.id
      );

      await upsertBatchEntity(cloudPasscode, 'notification', {
        id: `meta_${course.id}`,
        user_id: '__entity_meta__',
        type: 'entity_meta_sync',
        title: course.title,
        message: JSON.stringify({
          kind: 'course',
          access_key: course.access_key || '',
          ...(normalized ? { modules: normalized } : {}),
        }),
        target_screen: 'admin',
        target_id: course.id,
        created_at: nowIso,
      }).catch(() => {});
      invalidateBatchPullCache();

      res.json({
        success: true,
        modules: normalized ?? cloneDefaultCourseModules(),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update course modules.' });
    }
  });

  app.delete('/api/admin/courses/:id', requireAdmin, async (req, res) => {
    try {
      const cloudPasscode = getServerCloudAdminPasscode();
      if (!cloudPasscode) {
        res.status(401).json({
          error: 'Admin cloud session expired. Please verify your Server Admin Passcode to continue.',
          code: 'ADMIN_CLOUD_SESSION_EXPIRED',
        });
        return;
      }
      await deleteBatchEntity(cloudPasscode, 'course', req.params.id);
      await deleteBatchEntity(cloudPasscode, 'notification', `meta_${req.params.id}`).catch(() => {});
      db.prepare('DELETE FROM courses WHERE id = ?').run(req.params.id);
      invalidateBatchPullCache();
      res.json({ success: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to delete course.' });
    }
  });

  function resolvePublicOriginForReq(req: express.Request): string {
    const appUrlEnv = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
    const forwardedHost = (req.headers['x-forwarded-host'] as string | undefined) || '';
    const rawHost = forwardedHost || req.headers.host || '';
    const proto = (req.headers['x-forwarded-proto'] as string | undefined) || 'https';
    const isLocalHost = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(rawHost);
    if (!isLocalHost && rawHost) return `${proto}://${rawHost}`;
    if (appUrlEnv) return appUrlEnv;
    return '';
  }

  function guessExtFromMimeAndName(mime: string, originalFilename?: string): string {
    if (originalFilename) {
      const m = originalFilename.match(/\.([a-zA-Z0-9]{1,8})$/);
      if (m) return `.${m[1].toLowerCase()}`;
    }
    const lower = mime.toLowerCase();
    if (lower === 'application/pdf') return '.pdf';
    if (lower.includes('png')) return '.png';
    if (lower.includes('jpeg') || lower.includes('jpg')) return '.jpg';
    if (lower.includes('webp')) return '.webp';
    if (lower.includes('mp4')) return '.mp4';
    if (lower.includes('webm')) return '.webm';
    if (lower.includes('quicktime')) return '.mov';
    if (lower.includes('msword')) return '.doc';
    if (lower.includes('wordprocessingml')) return '.docx';
    if (lower.includes('powerpoint') || lower.includes('presentationml')) return '.pptx';
    if (lower.includes('text/plain')) return '.txt';
    return '.bin';
  }

  async function persistUploadedBufferAsset(
    buffer: Buffer,
    contentType: string,
    baseFilename: string,
    req: express.Request,
    originalFilename?: string
  ): Promise<{ publicUrl: string; sizeBytes: number }> {
    const cleanBase = baseFilename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'asset';
    const ext = guessExtFromMimeAndName(contentType, originalFilename);
    const safeFileName = `${cleanBase}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}${ext}`;

    const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    const storageKey = serviceKey || resolveSupabaseAdminKey();
    if (storageKey) {
      for (const bucket of ['batch-files', 'public', 'app-updates']) {
        try {
          const uploadObj = () =>
            fetch(`${SUPABASE_PROJECT_URL}/storage/v1/object/${bucket}/materials/${safeFileName}`, {
              method: 'POST',
              headers: {
                apikey: storageKey,
                Authorization: `Bearer ${storageKey}`,
                'Content-Type': contentType || 'application/octet-stream',
                'x-upsert': 'true',
              },
              body: new Uint8Array(buffer),
            });
          let upRes = await uploadObj();
          if (!upRes.ok && serviceKey && bucket === 'batch-files') {
            await fetch(`${SUPABASE_PROJECT_URL}/storage/v1/bucket`, {
              method: 'POST',
              headers: {
                apikey: serviceKey,
                Authorization: `Bearer ${serviceKey}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ id: 'batch-files', name: 'batch-files', public: true }),
            }).catch(() => {});
            upRes = await uploadObj();
          }
          if (upRes.ok) {
            return {
              publicUrl: `${SUPABASE_PROJECT_URL}/storage/v1/object/public/${bucket}/materials/${safeFileName}`,
              sizeBytes: buffer.length,
            };
          }
        } catch {
          // try next bucket
        }
      }
    }

    const destPath = resolveSafeUploadPath(UPLOADS_DIR, safeFileName);
    if (!destPath) {
      throw new Error('Invalid upload filename.');
    }
    fs.writeFileSync(destPath, buffer);
    const origin = resolvePublicOriginForReq(req);
    const nameParam = originalFilename ? `?name=${encodeURIComponent(originalFilename.slice(0, 120))}` : '';
    const filePath = `/api/files/upload/${safeFileName}${nameParam}`;
    return {
      publicUrl: origin ? `${origin}${filePath}` : filePath,
      sizeBytes: buffer.length,
    };
  }

  async function persistAdminUploadedAsset(
    cloudPasscode: string,
    dataUrl: string,
    baseFilename: string,
    req: express.Request,
    originalFilename?: string
  ): Promise<{ publicUrl: string; sizeBytes: number; contentType: string }> {
    const match = dataUrl.match(/^data:([^;,]*)?(?:;[^,]*)?;base64,([A-Za-z0-9+/=\s]+)$/);
    if (!match) {
      throw new Error('Invalid uploaded file payload.');
    }
    const contentType = (match[1] || 'application/octet-stream').trim().toLowerCase();
    const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
    if (buffer.length === 0) {
      throw new Error('Uploaded file is empty.');
    }
    if (buffer.length > 50 * 1024 * 1024) {
      throw new Error('Uploaded file size must be under 50 MB.');
    }

    if (buffer.length <= 4.2 * 1024 * 1024) {
      try {
        const uploaded = await uploadBatchFile(cloudPasscode, dataUrl, baseFilename, originalFilename);
        return { publicUrl: uploaded.publicUrl, sizeBytes: uploaded.sizeBytes || buffer.length, contentType };
      } catch {
        // Fallback to Supabase Storage REST or local uploads directory if Edge Function rejects size/MIME
      }
    }

    const stored = await persistUploadedBufferAsset(buffer, contentType, baseFilename, req, originalFilename);
    return { ...stored, contentType };
  }

  app.post('/api/admin/materials', requireAdmin, async (req, res) => {
    try {
      const cloudPasscode = getServerCloudAdminPasscode();
      if (!cloudPasscode) {
        res.status(401).json({
          error: 'Admin cloud session expired. Please verify your Server Admin Passcode to continue.',
          code: 'ADMIN_CLOUD_SESSION_EXPIRED',
        });
        return;
      }

      const category = String(req.body?.category || '').trim();
      const allowedCategories = [
        'lectures',
        'notes',
        'dpps',
        'pyqs',
        'assignments',
        'important_questions',
        'revision_materials',
        'sample_papers',
        'syllabus',
        'ebooks',
        'downloads',
      ];
      if (!allowedCategories.includes(category) && !isValidCourseModuleSlug(category)) {
        res.status(400).json({ error: 'Invalid content category.' });
        return;
      }

      let courseId = String(req.body?.courseId || '').trim().slice(0, 80);
      if (!courseId && category !== 'downloads') {
        const firstC = db.prepare('SELECT id FROM courses LIMIT 1').get() as { id: string } | undefined;
        if (firstC) {
          courseId = firstC.id;
        } else {
          courseId = generateId('crs');
          const courseIso = new Date().toISOString();
          await upsertBatchEntity(cloudPasscode, 'course', {
            id: courseId,
            title: DEFAULT_COURSE_TITLE,
            class_name: '10th',
            academic_session: '2026-27',
            description: 'Complete Class 10th Board Preparation Batch',
            banner_url: DEFAULT_COURSE_BANNER,
            logo_url: '',
            price_label: 'Purchase',
            is_active: 1,
            created_at: courseIso,
            updated_at: courseIso,
          });
          db.prepare(`
            INSERT OR REPLACE INTO courses (id, title, class_name, academic_session, description, banner_url, logo_url, price_label, access_key, is_active, created_at, updated_at)
            VALUES (?, ?, '10th', '2026-27', 'Complete Class 10th Board Preparation Batch', ?, '', 'Purchase', '', 1, ?, ?)
          `).run(courseId, DEFAULT_COURSE_TITLE, DEFAULT_COURSE_BANNER, courseIso, courseIso);
        }
      }
      const title = String(req.body?.title || '').trim().slice(0, 160);
      const subject = String(req.body?.subject || '').trim().slice(0, 60);
      const description = String(req.body?.description || '').trim().slice(0, 1000);
      const teacherName = String(req.body?.teacherName || '').trim().slice(0, 80);
      const contentBody = String(req.body?.contentBody || '').trim().slice(0, 10000);
      const chapterNumber = Math.max(1, Math.min(30, Number(req.body?.chapterNumber || 1)));
      const durationSeconds = Math.max(0, Math.min(36000, Number(req.body?.durationSeconds || 0)));
      const folderId = String(req.body?.folderId || '').trim().slice(0, 80);
      const downloadFolderId = String(req.body?.downloadFolderId || (category === 'downloads' ? folderId : '')).trim().slice(0, 80);

      if (title.length < 3 || subject.length < 2) {
        res.status(400).json({ error: 'Title and subject are required.' });
        return;
      }

      const normalizeProvidedUrl = (raw: string): string => {
        const trimmed = raw.trim();
        if (!trimmed) return '';
        if (
          trimmed.startsWith('/') ||
          trimmed.startsWith('http://') ||
          trimmed.startsWith('https://') ||
          trimmed.startsWith('internal-lesson://')
        ) {
          return trimmed;
        }
        return `https://${trimmed}`;
      };

      let fileUrl = normalizeProvidedUrl(String(req.body?.fileUrl || ''));
      let videoUrl = normalizeProvidedUrl(String(req.body?.videoUrl || ''));
      let thumbnailUrl = normalizeProvidedUrl(String(req.body?.thumbnailUrl || ''));
      let fileSizeLabel = String(req.body?.fileSizeLabel || '').trim();
      let attachedNoteTitle = String(req.body?.attachedNoteTitle || '').trim().slice(0, 160);
      let attachedNoteFileUrl = normalizeProvidedUrl(String(req.body?.attachedNoteFileUrl || ''));
      const id = generateId('mat');
      let attachedNoteId = attachedNoteFileUrl || attachedNoteTitle ? `note_${id}` : '';

      const uploadedThumbBase64 =
        typeof req.body?.uploadedThumbnailBase64 === 'string' ? req.body.uploadedThumbnailBase64 : '';
      if (uploadedThumbBase64.startsWith('data:image/')) {
        const uploadedThumb = await persistAdminUploadedAsset(cloudPasscode, uploadedThumbBase64, `${id}_thumb`, req);
        thumbnailUrl = uploadedThumb.publicUrl;
      }

      const uploadedBase64 = typeof req.body?.uploadedFileBase64 === 'string' ? req.body.uploadedFileBase64 : '';
      const uploadedFileName = typeof req.body?.uploadedFileName === 'string' ? req.body.uploadedFileName : undefined;
      if (uploadedBase64.startsWith('data:video/')) {
        const uploadedVid = await persistAdminUploadedAsset(cloudPasscode, uploadedBase64, id, req, uploadedFileName);
        videoUrl = uploadedVid.publicUrl;
        if (!fileSizeLabel) {
          fileSizeLabel = `${Math.max(0.1, Number((uploadedVid.sizeBytes / (1024 * 1024)).toFixed(1)))} MB Video`;
        }
      } else if (uploadedBase64.startsWith('data:')) {
        const uploadedDoc = await persistAdminUploadedAsset(cloudPasscode, uploadedBase64, id, req, uploadedFileName);
        fileUrl = uploadedDoc.publicUrl;
        if (!fileSizeLabel) {
          fileSizeLabel = `${Math.max(0.1, Number((uploadedDoc.sizeBytes / (1024 * 1024)).toFixed(1)))} MB File`;
        }
      }

      const uploadedNoteBase64 = typeof req.body?.uploadedNoteBase64 === 'string' ? req.body.uploadedNoteBase64 : '';
      const uploadedNoteFileName =
        typeof req.body?.uploadedNoteFileName === 'string' ? req.body.uploadedNoteFileName : undefined;
      if (uploadedNoteBase64.startsWith('data:')) {
        const uploadedNote = await persistAdminUploadedAsset(
          cloudPasscode,
          uploadedNoteBase64,
          `${id}_note`,
          req,
          uploadedNoteFileName
        );
        attachedNoteFileUrl = uploadedNote.publicUrl;
        attachedNoteId = `note_${id}`;
        if (!attachedNoteTitle) attachedNoteTitle = `${title} Notes`;
      }
      if (attachedNoteFileUrl && !attachedNoteTitle) {
        attachedNoteTitle = `${title} Notes`;
      }

      if (fileUrl && !isValidHttpOrLocalUrl(fileUrl)) {
        res.status(400).json({ error: 'Invalid file URL.' });
        return;
      }
      if (attachedNoteFileUrl && !isValidHttpOrLocalUrl(attachedNoteFileUrl)) {
        res.status(400).json({ error: 'Invalid attached note URL.' });
        return;
      }
      if (videoUrl && !videoUrl.startsWith('internal-lesson://') && !isValidHttpOrLocalUrl(videoUrl)) {
        res.status(400).json({ error: 'Invalid video URL.' });
        return;
      }
      if (thumbnailUrl && !isValidHttpOrLocalUrl(thumbnailUrl)) {
        res.status(400).json({ error: 'Invalid thumbnail URL.' });
        return;
      }

      if (category !== 'lectures' && !fileUrl) {
        fileUrl = `/api/files/pdf/${id}`;
        if (!fileSizeLabel) fileSizeLabel = 'PDF';
      }
      if (category === 'lectures' && !videoUrl) {
        videoUrl = `internal-lesson://${id}`;
        if (!fileSizeLabel) {
          fileSizeLabel = durationSeconds > 0 ? `${Math.max(1, Math.round(durationSeconds / 60))} mins` : 'Lecture';
        }
      }

      const nowIso = new Date().toISOString();
      const rawCreatedAt = String(req.body?.createdAt || '').trim();
      const itemCreatedAt =
        rawCreatedAt && !Number.isNaN(Date.parse(rawCreatedAt)) ? new Date(rawCreatedAt).toISOString() : nowIso;
      const storedDuration = category === 'lectures' ? durationSeconds : 0;

      await upsertBatchEntity(cloudPasscode, 'material', {
        id,
        course_id: courseId,
        category,
        subject,
        title,
        description,
        teacher_name: teacherName,
        file_url: fileUrl,
        video_url: videoUrl,
        thumbnail_url: thumbnailUrl,
        duration_seconds: storedDuration,
        file_size_label: fileSizeLabel,
        chapter_number: chapterNumber,
        content_body: contentBody,
        created_at: itemCreatedAt,
      });

      if (folderId || downloadFolderId || attachedNoteFileUrl || attachedNoteTitle) {
        await upsertBatchEntity(cloudPasscode, 'notification', {
          id: `meta_${id}`,
          user_id: '__entity_meta__',
          type: 'entity_meta_sync',
          title,
          message: JSON.stringify({
            kind: 'material_meta',
            folder_id: folderId,
            download_folder_id: downloadFolderId,
            attached_note_id: attachedNoteId,
            attached_note_title: attachedNoteTitle,
            attached_note_file_url: attachedNoteFileUrl,
          }),
          target_screen: 'admin',
          target_id: id,
          created_at: itemCreatedAt,
        }).catch(() => {});
      }

      db.prepare(`
        INSERT OR REPLACE INTO study_materials (id, course_id, category, subject, title, description, teacher_name, file_url, video_url, thumbnail_url, duration_seconds, file_size_label, chapter_number, content_body, created_at, folder_id, download_folder_id, attached_note_id, attached_note_title, attached_note_file_url)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        courseId,
        category,
        subject,
        title,
        description,
        teacherName,
        fileUrl,
        videoUrl,
        thumbnailUrl,
        storedDuration,
        fileSizeLabel,
        chapterNumber,
        contentBody,
        itemCreatedAt,
        folderId,
        downloadFolderId,
        attachedNoteId,
        attachedNoteTitle,
        attachedNoteFileUrl
      );

      if (category === 'lectures' || category === 'dpps' || category === 'notes') {
        const ntfId = generateId('ntf');
        const ntfType = category === 'lectures' ? 'new_lecture' : category === 'dpps' ? 'new_dpp' : 'new_notes';
        const ntfTitle =
          category === 'lectures'
            ? `New Lecture: ${title}`
            : category === 'dpps'
              ? `New DPP: ${title}`
              : `New Notes: ${title}`;
        const ntfMsg = `${subject}${teacherName ? ` — ${teacherName}` : ''}`;

        await upsertBatchEntity(cloudPasscode, 'notification', {
          id: ntfId,
          user_id: null,
          type: ntfType,
          title: ntfTitle,
          message: ntfMsg,
          target_screen: 'course_category',
          target_id: category,
          created_at: nowIso,
        });

        db.prepare(`
          INSERT OR REPLACE INTO notifications (id, user_id, type, title, message, target_screen, target_id, created_at)
          VALUES (?, NULL, ?, ?, ?, 'course_category', ?, ?)
        `).run(ntfId, ntfType, ntfTitle, ntfMsg, category, nowIso);
        await Promise.race([
          sendPushToAllSubscribers({
            title: ntfTitle,
            body: ntfMsg,
            image: thumbnailUrl,
            tag: ntfId,
            targetScreen: 'course_category',
            targetId: category,
          }).catch(() => {}),
          new Promise<void>((resolve) => setTimeout(resolve, 4500)),
        ]);
      }

      invalidateBatchPullCache();
      const material = {
        id,
        course_id: courseId,
        category,
        subject,
        title,
        description,
        teacher_name: teacherName,
        file_url: fileUrl,
        video_url: videoUrl,
        thumbnail_url: thumbnailUrl,
        duration_seconds: storedDuration,
        file_size_label: fileSizeLabel,
        chapter_number: chapterNumber,
        content_body: contentBody,
        created_at: nowIso,
        folder_id: folderId,
        download_folder_id: downloadFolderId,
        attached_note_id: attachedNoteId,
        attached_note_title: attachedNoteTitle,
        attached_note_file_url: attachedNoteFileUrl,
      };
      res.status(201).json({ success: true, id, material });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to upload study material.' });
    }
  });

  app.put('/api/admin/materials/:id', requireAdmin, async (req, res) => {
    try {
      const cloudPasscode = getServerCloudAdminPasscode();
      if (!cloudPasscode) {
        res.status(401).json({
          error: 'Admin cloud session expired. Please verify your Server Admin Passcode to continue.',
          code: 'ADMIN_CLOUD_SESSION_EXPIRED',
        });
        return;
      }

      const existing = db.prepare('SELECT * FROM study_materials WHERE id = ?').get(req.params.id) as
        | {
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
            folder_id?: string;
            download_folder_id?: string;
            attached_note_id?: string;
            attached_note_title?: string;
            attached_note_file_url?: string;
          }
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Study material not found.' });
        return;
      }

      const category = String(req.body?.category || existing.category).trim();
      if (!isValidCourseModuleSlug(category)) {
        res.status(400).json({ error: 'Invalid content category.' });
        return;
      }
      const courseId = req.body?.courseId !== undefined ? String(req.body.courseId).trim().slice(0, 80) : existing.course_id;
      const title = String(req.body?.title ?? existing.title).trim().slice(0, 160);
      const subject = String(req.body?.subject ?? existing.subject).trim().slice(0, 60);
      const description = String(req.body?.description ?? existing.description).trim().slice(0, 1000);
      const teacherName = String(req.body?.teacherName ?? existing.teacher_name).trim().slice(0, 80);
      const contentBody = String(req.body?.contentBody ?? existing.content_body).trim().slice(0, 10000);
      const chapterNumber = Math.max(1, Math.min(30, Number(req.body?.chapterNumber ?? existing.chapter_number ?? 1)));
      const durationSeconds = Math.max(
        0,
        Math.min(36000, Number(req.body?.durationSeconds ?? existing.duration_seconds ?? 0))
      );
      const folderId =
        req.body?.folderId !== undefined ? String(req.body.folderId).trim().slice(0, 80) : String(existing.folder_id || '');
      const downloadFolderId =
        req.body?.downloadFolderId !== undefined
          ? String(req.body.downloadFolderId).trim().slice(0, 80)
          : String(existing.download_folder_id || '');

      if (title.length < 3 || subject.length < 2) {
        res.status(400).json({ error: 'Title and subject are required.' });
        return;
      }

      const normalizeProvidedUrl = (raw: string): string => {
        const trimmed = raw.trim();
        if (!trimmed) return '';
        if (
          trimmed.startsWith('/') ||
          trimmed.startsWith('http://') ||
          trimmed.startsWith('https://') ||
          trimmed.startsWith('internal-lesson://')
        ) {
          return trimmed;
        }
        return `https://${trimmed}`;
      };

      let fileUrl =
        req.body?.fileUrl !== undefined ? normalizeProvidedUrl(String(req.body.fileUrl)) : existing.file_url;
      let videoUrl =
        req.body?.videoUrl !== undefined ? normalizeProvidedUrl(String(req.body.videoUrl)) : existing.video_url;
      let thumbnailUrl =
        req.body?.thumbnailUrl !== undefined
          ? normalizeProvidedUrl(String(req.body.thumbnailUrl))
          : existing.thumbnail_url;
      let fileSizeLabel = String(req.body?.fileSizeLabel ?? existing.file_size_label).trim();
      let attachedNoteTitle =
        req.body?.attachedNoteTitle !== undefined
          ? String(req.body.attachedNoteTitle).trim().slice(0, 160)
          : String(existing.attached_note_title || '');
      let attachedNoteFileUrl =
        req.body?.attachedNoteFileUrl !== undefined
          ? normalizeProvidedUrl(String(req.body.attachedNoteFileUrl))
          : String(existing.attached_note_file_url || '');
      let attachedNoteId =
        attachedNoteFileUrl || attachedNoteTitle ? String(existing.attached_note_id || `note_${existing.id}`) : '';

      const uploadedThumbBase64 =
        typeof req.body?.uploadedThumbnailBase64 === 'string' ? req.body.uploadedThumbnailBase64 : '';
      if (uploadedThumbBase64.startsWith('data:image/')) {
        const uploadedThumb = await persistAdminUploadedAsset(cloudPasscode, uploadedThumbBase64, `${existing.id}_thumb`, req);
        thumbnailUrl = uploadedThumb.publicUrl;
      }

      const uploadedBase64 = typeof req.body?.uploadedFileBase64 === 'string' ? req.body.uploadedFileBase64 : '';
      const uploadedFileName = typeof req.body?.uploadedFileName === 'string' ? req.body.uploadedFileName : undefined;
      if (uploadedBase64.startsWith('data:video/')) {
        const uploadedVid = await persistAdminUploadedAsset(cloudPasscode, uploadedBase64, existing.id, req, uploadedFileName);
        videoUrl = uploadedVid.publicUrl;
        fileSizeLabel = `${Math.max(0.1, Number((uploadedVid.sizeBytes / (1024 * 1024)).toFixed(1)))} MB Video`;
      } else if (uploadedBase64.startsWith('data:')) {
        const uploadedDoc = await persistAdminUploadedAsset(cloudPasscode, uploadedBase64, existing.id, req, uploadedFileName);
        fileUrl = uploadedDoc.publicUrl;
        fileSizeLabel = `${Math.max(0.1, Number((uploadedDoc.sizeBytes / (1024 * 1024)).toFixed(1)))} MB File`;
      }

      const uploadedNoteBase64 = typeof req.body?.uploadedNoteBase64 === 'string' ? req.body.uploadedNoteBase64 : '';
      const uploadedNoteFileName =
        typeof req.body?.uploadedNoteFileName === 'string' ? req.body.uploadedNoteFileName : undefined;
      if (uploadedNoteBase64.startsWith('data:')) {
        const uploadedNote = await persistAdminUploadedAsset(
          cloudPasscode,
          uploadedNoteBase64,
          `${existing.id}_note`,
          req,
          uploadedNoteFileName
        );
        attachedNoteFileUrl = uploadedNote.publicUrl;
        attachedNoteId = `note_${existing.id}`;
        if (!attachedNoteTitle) attachedNoteTitle = `${title} Notes`;
      }
      if (attachedNoteFileUrl && !attachedNoteTitle) {
        attachedNoteTitle = `${title} Notes`;
      }

      if (fileUrl && !isValidHttpOrLocalUrl(fileUrl)) {
        res.status(400).json({ error: 'Invalid file URL.' });
        return;
      }
      if (attachedNoteFileUrl && !isValidHttpOrLocalUrl(attachedNoteFileUrl)) {
        res.status(400).json({ error: 'Invalid attached note URL.' });
        return;
      }
      if (videoUrl && !videoUrl.startsWith('internal-lesson://') && !isValidHttpOrLocalUrl(videoUrl)) {
        res.status(400).json({ error: 'Invalid video URL.' });
        return;
      }
      if (thumbnailUrl && !isValidHttpOrLocalUrl(thumbnailUrl)) {
        res.status(400).json({ error: 'Invalid thumbnail URL.' });
        return;
      }

      const rawCreatedAt = req.body?.createdAt !== undefined ? String(req.body.createdAt).trim() : '';
      const itemCreatedAt =
        rawCreatedAt && !Number.isNaN(Date.parse(rawCreatedAt)) ? new Date(rawCreatedAt).toISOString() : existing.created_at;
      const storedDuration = category === 'lectures' ? durationSeconds : 0;
      const updated = {
        id: existing.id,
        course_id: courseId,
        category,
        subject,
        title,
        description,
        teacher_name: teacherName,
        file_url: fileUrl,
        video_url: videoUrl,
        thumbnail_url: thumbnailUrl,
        duration_seconds: storedDuration,
        file_size_label: fileSizeLabel,
        chapter_number: chapterNumber,
        content_body: contentBody,
        created_at: itemCreatedAt,
        folder_id: folderId,
        download_folder_id: downloadFolderId,
        attached_note_id: attachedNoteId,
        attached_note_title: attachedNoteTitle,
        attached_note_file_url: attachedNoteFileUrl,
      };

      await upsertBatchEntity(cloudPasscode, 'material', updated);
      await upsertBatchEntity(cloudPasscode, 'notification', {
        id: `meta_${existing.id}`,
        user_id: '__entity_meta__',
        type: 'entity_meta_sync',
        title,
        message: JSON.stringify({
          kind: 'material_meta',
          folder_id: folderId,
          download_folder_id: downloadFolderId,
          attached_note_id: attachedNoteId,
          attached_note_title: attachedNoteTitle,
          attached_note_file_url: attachedNoteFileUrl,
        }),
        target_screen: 'admin',
        target_id: existing.id,
        created_at: new Date().toISOString(),
      }).catch(() => {});

      db.prepare(`
        UPDATE study_materials
        SET course_id = ?, category = ?, subject = ?, title = ?, description = ?, teacher_name = ?, file_url = ?, video_url = ?, thumbnail_url = ?, duration_seconds = ?, file_size_label = ?, chapter_number = ?, content_body = ?, created_at = ?, folder_id = ?, download_folder_id = ?, attached_note_id = ?, attached_note_title = ?, attached_note_file_url = ?
        WHERE id = ?
      `).run(
        courseId,
        category,
        subject,
        title,
        description,
        teacherName,
        fileUrl,
        videoUrl,
        thumbnailUrl,
        storedDuration,
        fileSizeLabel,
        chapterNumber,
        contentBody,
        itemCreatedAt,
        folderId,
        downloadFolderId,
        attachedNoteId,
        attachedNoteTitle,
        attachedNoteFileUrl,
        existing.id
      );

      invalidateBatchPullCache();
      res.json({ success: true, material: updated });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update material.' });
    }
  });

  app.patch('/api/admin/materials/:id/folder', requireAdmin, async (req, res) => {
    try {
      const existing = db.prepare('SELECT * FROM study_materials WHERE id = ?').get(req.params.id) as
        | {
            id: string;
            title: string;
            folder_id?: string;
            download_folder_id?: string;
            attached_note_id?: string;
            attached_note_title?: string;
            attached_note_file_url?: string;
          }
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Study material not found.' });
        return;
      }
      const nextFolderId =
        req.body?.folderId !== undefined ? String(req.body.folderId).trim().slice(0, 80) : String(existing.folder_id || '');
      const nextDownloadFolderId =
        req.body?.downloadFolderId !== undefined
          ? String(req.body.downloadFolderId).trim().slice(0, 80)
          : String(existing.download_folder_id || '');

      db.prepare('UPDATE study_materials SET folder_id = ?, download_folder_id = ? WHERE id = ?').run(
        nextFolderId,
        nextDownloadFolderId,
        existing.id
      );

      const cloudPasscode = getServerCloudAdminPasscode();
      if (cloudPasscode) {
        await upsertBatchEntity(cloudPasscode, 'notification', {
          id: `meta_${existing.id}`,
          user_id: '__entity_meta__',
          type: 'entity_meta_sync',
          title: existing.title,
          message: JSON.stringify({
            kind: 'material_meta',
            folder_id: nextFolderId,
            download_folder_id: nextDownloadFolderId,
            attached_note_id: existing.attached_note_id || '',
            attached_note_title: existing.attached_note_title || '',
            attached_note_file_url: existing.attached_note_file_url || '',
          }),
          target_screen: 'admin',
          target_id: existing.id,
          created_at: new Date().toISOString(),
        }).catch(() => {});
        invalidateBatchPullCache();
      }
      res.json({ success: true, folderId: nextFolderId, downloadFolderId: nextDownloadFolderId });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to move study material.' });
    }
  });

  app.delete('/api/admin/materials/:id', requireAdmin, async (req, res) => {
    try {
      const cloudPasscode = getServerCloudAdminPasscode();
      if (!cloudPasscode) {
        res.status(401).json({
          error: 'Admin cloud session expired. Please verify your Server Admin Passcode to continue.',
          code: 'ADMIN_CLOUD_SESSION_EXPIRED',
        });
        return;
      }
      await deleteBatchEntity(cloudPasscode, 'material', req.params.id);
      await deleteBatchEntity(cloudPasscode, 'notification', `meta_${req.params.id}`).catch(() => {});
      db.prepare('DELETE FROM study_materials WHERE id = ?').run(req.params.id);
      invalidateBatchPullCache();
      res.json({ success: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to delete material.' });
    }
  });

  async function persistTestAttachmentFile(
    cloudPasscode: string,
    testId: string,
    fileObj: { name?: unknown; dataUrl?: unknown; mimeType?: unknown; sizeLabel?: unknown },
    index: number,
    req: express.Request
  ): Promise<{ id: string; name: string; url: string; mimeType: string; sizeLabel: string }> {
    const rawName = String(fileObj.name || `test_file_${index + 1}`).trim().slice(0, 140) || `test_file_${index + 1}`;
    const dataUrl = typeof fileObj.dataUrl === 'string' ? fileObj.dataUrl : '';
    const match = dataUrl.match(/^data:([^;,]*)?(?:;[^,]*)?;base64,([A-Za-z0-9+/=\s]+)$/);
    if (!match) {
      throw new Error(`Invalid file upload payload for "${rawName}".`);
    }
    const contentType = (match[1] || String(fileObj.mimeType || 'application/octet-stream')).trim().toLowerCase();
    const cleanBase64 = match[2].replace(/\s+/g, '');
    const buffer = Buffer.from(cleanBase64, 'base64');
    if (buffer.length === 0) {
      throw new Error(`File "${rawName}" appears empty.`);
    }
    if (buffer.length > 50 * 1024 * 1024) {
      throw new Error(`File "${rawName}" exceeds the 50 MB upload limit.`);
    }

    const sizeLabel =
      typeof fileObj.sizeLabel === 'string' && fileObj.sizeLabel.trim()
        ? fileObj.sizeLabel.trim()
        : buffer.length >= 1024 * 1024
          ? `${(buffer.length / (1024 * 1024)).toFixed(1)} MB`
          : `${Math.max(1, Math.round(buffer.length / 1024))} KB`;

    const stored = await persistAdminUploadedAsset(
      cloudPasscode,
      dataUrl,
      `${testId}_att_${index + 1}`,
      req,
      rawName
    );

    return {
      id: generateId('attf'),
      name: rawName,
      url: stored.publicUrl,
      mimeType: contentType,
      sizeLabel,
    };
  }

  function sanitizeExistingTestAttachments(
    raw: unknown
  ): Array<{ id: string; name: string; url: string; mimeType: string; sizeLabel: string }> {
    if (!Array.isArray(raw)) return [];
    const cleaned: Array<{ id: string; name: string; url: string; mimeType: string; sizeLabel: string }> = [];
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const url = String(rec.url || '').trim();
      if (!url || !isValidHttpOrLocalUrl(url)) continue;
      cleaned.push({
        id: String(rec.id || generateId('attf')),
        name: String(rec.name || 'Test File').trim().slice(0, 140) || 'Test File',
        url,
        mimeType: String(rec.mimeType || 'application/octet-stream').trim().slice(0, 120),
        sizeLabel: String(rec.sizeLabel || '').trim().slice(0, 40),
      });
    }
    return cleaned;
  }

  function normalizeValidExternalTestUrl(raw: unknown): { url: string; valid: boolean } {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return { url: '', valid: true };
    if (trimmed.length > 2000) return { url: '', valid: false };
    const candidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) ? trimmed : `https://${trimmed}`;
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { url: '', valid: false };
      }
      if (!parsed.hostname) return { url: '', valid: false };
      return { url: parsed.toString(), valid: true };
    } catch {
      return { url: '', valid: false };
    }
  }

  app.post('/api/admin/tests', requireAdmin, async (req, res) => {
    try {
      const cloudPasscode = getServerCloudAdminPasscode();
      if (!cloudPasscode) {
        res.status(401).json({
          error: 'Admin cloud session expired. Please verify your Server Admin Passcode to continue.',
          code: 'ADMIN_CLOUD_SESSION_EXPIRED',
        });
        return;
      }

      const courseId = String(req.body?.courseId || '').trim().slice(0, 80);
      const folderId = String(req.body?.folderId || '').trim().slice(0, 80);
      const title = String(req.body?.title || '').trim().slice(0, 140);
      const subject = String(req.body?.subject || '').trim().slice(0, 60);
      const description = String(req.body?.description || '').trim().slice(0, 500);
      const durationMinutes = Math.max(5, Math.min(180, Number(req.body?.durationMinutes || 30)));
      const scheduledDate = String(req.body?.scheduledDate || new Date().toISOString().slice(0, 10));
      const questions = Array.isArray(req.body?.questions) ? req.body.questions : [];
      const existingAttachments = sanitizeExistingTestAttachments(req.body?.attachments);
      const uploadedFiles = Array.isArray(req.body?.uploadedFiles) ? req.body.uploadedFiles : [];
      const externalUrlCheck = normalizeValidExternalTestUrl(req.body?.externalUrl ?? req.body?.external_url);
      let thumbnailUrl = String(req.body?.thumbnailUrl || '').trim();

      if (title.length < 3 || subject.length < 2) {
        res.status(400).json({ error: 'Test title and subject are required.' });
        return;
      }
      if (!externalUrlCheck.valid) {
        res.status(400).json({ error: 'Invalid Test Website URL. Only http:// and https:// links are supported.' });
        return;
      }
      const externalUrl = externalUrlCheck.url;
      if (!externalUrl && questions.length === 0 && existingAttachments.length === 0 && uploadedFiles.length === 0) {
        res.status(400).json({ error: 'Add a test website link, at least one question, or upload a test PDF/file.' });
        return;
      }

      const id = generateId('tst');
      const uploadedThumbBase64 =
        typeof req.body?.uploadedThumbnailBase64 === 'string' ? req.body.uploadedThumbnailBase64 : '';
      if (uploadedThumbBase64.startsWith('data:image/')) {
        const uploadedThumb = await persistAdminUploadedAsset(cloudPasscode, uploadedThumbBase64, `${id}_thumb`, req);
        thumbnailUrl = uploadedThumb.publicUrl;
      }
      if (thumbnailUrl && !isValidHttpOrLocalUrl(thumbnailUrl)) {
        res.status(400).json({ error: 'Invalid thumbnail URL.' });
        return;
      }

      const newAttachments: Array<{ id: string; name: string; url: string; mimeType: string; sizeLabel: string }> = [];
      for (let i = 0; i < uploadedFiles.length; i += 1) {
        const item = uploadedFiles[i];
        if (item && typeof item === 'object') {
          const saved = await persistTestAttachmentFile(
            cloudPasscode,
            id,
            item as { name?: unknown; dataUrl?: unknown; mimeType?: unknown; sizeLabel?: unknown },
            existingAttachments.length + i,
            req
          );
          newAttachments.push(saved);
        }
      }
      const finalAttachments = [...existingAttachments, ...newAttachments];

      const sanitizedQuestions = questions.map((q: Record<string, unknown>, idx: number) => {
        const rawImgs = Array.isArray(q.imageUrls)
          ? (q.imageUrls as unknown[]).map((u) => String(u || '').trim()).filter(Boolean)
          : typeof q.imageUrl === 'string' && q.imageUrl.trim()
            ? [q.imageUrl.trim()]
            : [];
        return {
          id: `q_${idx + 1}_${crypto.randomBytes(2).toString('hex')}`,
          question: String(q.question || '').trim(),
          options: Array.isArray(q.options) ? q.options.map((o) => String(o).trim()).slice(0, 4) : ['A', 'B', 'C', 'D'],
          correctIndex: Math.max(0, Math.min(3, Number(q.correctIndex || 0))),
          marks: Math.max(1, Math.min(20, Number(q.marks || 4))),
          explanation: String(q.explanation || '').trim(),
          ...(rawImgs[0] ? { imageUrl: rawImgs[0] } : {}),
          ...(rawImgs.length > 0 ? { imageUrls: rawImgs } : {}),
        };
      });

      const totalMarks =
        sanitizedQuestions.length > 0
          ? sanitizedQuestions.reduce((acc: number, q: { marks: number }) => acc + q.marks, 0)
          : Math.max(0, Math.min(1000, Number(req.body?.totalMarks ?? 0)));
      const nowIso = new Date().toISOString();
      const questionsJson = JSON.stringify(sanitizedQuestions);
      const attachmentsJson = JSON.stringify(finalAttachments);

      await upsertBatchEntity(cloudPasscode, 'test', {
        id,
        course_id: courseId,
        folder_id: folderId,
        title,
        subject,
        description,
        duration_minutes: durationMinutes,
        total_marks: totalMarks,
        scheduled_date: scheduledDate,
        questions_json: questionsJson,
        is_published: 1,
        created_at: nowIso,
      });

      await upsertBatchEntity(cloudPasscode, 'notification', {
        id: `meta_${id}`,
        user_id: '__entity_meta__',
        type: 'entity_meta_sync',
        title,
        message: JSON.stringify({
          kind: 'test',
          entityType: 'test',
          thumbnail_url: thumbnailUrl,
          attachments: finalAttachments,
          folder_id: folderId,
          external_url: externalUrl,
        }),
        target_screen: 'admin',
        target_id: id,
        created_at: nowIso,
      }).catch(() => {});

      const ntfId = generateId('ntf');
      const ntfTitle = `New Test Published: ${title}`;
      const detailSummary =
        sanitizedQuestions.length > 0 && finalAttachments.length > 0
          ? `${totalMarks} Marks · ${sanitizedQuestions.length} Questions · ${finalAttachments.length} File(s)`
          : sanitizedQuestions.length > 0
            ? `${totalMarks} Marks · ${durationMinutes} mins`
            : externalUrl
              ? `Online Website Test · ${durationMinutes} mins`
              : `${finalAttachments.length} Test File(s) · ${durationMinutes} mins`;
      const ntfMsg = `${subject} (${detailSummary}) is now available in Tests.`;

      await upsertBatchEntity(cloudPasscode, 'notification', {
        id: ntfId,
        user_id: null,
        type: 'new_test',
        title: ntfTitle,
        message: ntfMsg,
        target_screen: 'tests',
        target_id: id,
        created_at: nowIso,
      });

      db.prepare(`
        INSERT OR REPLACE INTO tests (id, course_id, folder_id, title, subject, description, thumbnail_url, duration_minutes, total_marks, scheduled_date, questions_json, attachments_json, external_url, is_published, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
      `).run(
        id,
        courseId,
        folderId,
        title,
        subject,
        description,
        thumbnailUrl,
        durationMinutes,
        totalMarks,
        scheduledDate,
        questionsJson,
        attachmentsJson,
        externalUrl,
        nowIso
      );

      db.prepare(`
        INSERT OR REPLACE INTO notifications (id, user_id, type, title, message, thumbnail_url, target_screen, target_id, created_at)
        VALUES (?, NULL, 'new_test', ?, ?, ?, 'tests', ?, ?)
      `).run(ntfId, ntfTitle, ntfMsg, thumbnailUrl, id, nowIso);

      await Promise.race([
        sendPushToAllSubscribers({
          title: ntfTitle,
          body: ntfMsg,
          image: thumbnailUrl,
          tag: ntfId,
          targetScreen: 'tests',
          targetId: id,
        }).catch(() => {}),
        new Promise<void>((resolve) => setTimeout(resolve, 4500)),
      ]);

      invalidateBatchPullCache();
      res.status(201).json({ success: true, id });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create test.' });
    }
  });

  app.put('/api/admin/tests/:id', requireAdmin, async (req, res) => {
    try {
      const cloudPasscode = getServerCloudAdminPasscode();
      if (!cloudPasscode) {
        res.status(401).json({
          error: 'Admin cloud session expired. Please verify your Server Admin Passcode to continue.',
          code: 'ADMIN_CLOUD_SESSION_EXPIRED',
        });
        return;
      }

      const existing = db.prepare('SELECT * FROM tests WHERE id = ?').get(req.params.id) as
        | {
            id: string;
            course_id: string;
            title: string;
            subject: string;
            description: string;
            thumbnail_url: string;
            duration_minutes: number;
            total_marks: number;
            scheduled_date: string;
            questions_json: string;
            attachments_json?: string;
            is_published: number;
            created_at: string;
          }
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Test not found.' });
        return;
      }

      const courseId = req.body?.courseId !== undefined ? String(req.body.courseId).trim().slice(0, 80) : existing.course_id;
      const folderId = req.body?.folderId !== undefined ? String(req.body.folderId).trim().slice(0, 80) : String((existing as any).folder_id || '');
      const title = String(req.body?.title ?? existing.title).trim().slice(0, 140);
      const subject = String(req.body?.subject ?? existing.subject).trim().slice(0, 60);
      const description = String(req.body?.description ?? existing.description).trim().slice(0, 500);
      const durationMinutes = Math.max(5, Math.min(180, Number(req.body?.durationMinutes ?? existing.duration_minutes)));
      const scheduledDate = String(req.body?.scheduledDate ?? existing.scheduled_date);
      let thumbnailUrl =
        req.body?.thumbnailUrl !== undefined ? String(req.body.thumbnailUrl).trim() : String(existing.thumbnail_url || '');
      const rawQuestions = Array.isArray(req.body?.questions)
        ? req.body.questions
        : JSON.parse(existing.questions_json || '[]');
      const baseExistingAttachments =
        req.body?.attachments !== undefined
          ? sanitizeExistingTestAttachments(req.body.attachments)
          : sanitizeExistingTestAttachments(JSON.parse(existing.attachments_json || '[]'));
      const uploadedFiles = Array.isArray(req.body?.uploadedFiles) ? req.body.uploadedFiles : [];
      const hasExternalUrlField = req.body?.externalUrl !== undefined || req.body?.external_url !== undefined;
      const externalUrlCheck = hasExternalUrlField
        ? normalizeValidExternalTestUrl(req.body?.externalUrl ?? req.body?.external_url)
        : normalizeValidExternalTestUrl((existing as any).external_url || '');

      if (title.length < 3 || subject.length < 2) {
        res.status(400).json({ error: 'Test title and subject are required.' });
        return;
      }
      if (!externalUrlCheck.valid) {
        res.status(400).json({ error: 'Invalid Test Website URL. Only http:// and https:// links are supported.' });
        return;
      }
      const externalUrl = externalUrlCheck.url;
      if (!externalUrl && rawQuestions.length === 0 && baseExistingAttachments.length === 0 && uploadedFiles.length === 0) {
        res.status(400).json({ error: 'Add a test website link, at least one question, or upload a test PDF/file.' });
        return;
      }

      const uploadedThumbBase64 =
        typeof req.body?.uploadedThumbnailBase64 === 'string' ? req.body.uploadedThumbnailBase64 : '';
      if (uploadedThumbBase64.startsWith('data:image/')) {
        const uploadedThumb = await persistAdminUploadedAsset(cloudPasscode, uploadedThumbBase64, `${existing.id}_thumb`, req);
        thumbnailUrl = uploadedThumb.publicUrl;
      }
      if (thumbnailUrl && !isValidHttpOrLocalUrl(thumbnailUrl)) {
        res.status(400).json({ error: 'Invalid thumbnail URL.' });
        return;
      }

      const newAttachments: Array<{ id: string; name: string; url: string; mimeType: string; sizeLabel: string }> = [];
      for (let i = 0; i < uploadedFiles.length; i += 1) {
        const item = uploadedFiles[i];
        if (item && typeof item === 'object') {
          const saved = await persistTestAttachmentFile(
            cloudPasscode,
            existing.id,
            item as { name?: unknown; dataUrl?: unknown; mimeType?: unknown; sizeLabel?: unknown },
            baseExistingAttachments.length + i,
            req
          );
          newAttachments.push(saved);
        }
      }
      const finalAttachments = [...baseExistingAttachments, ...newAttachments];

      const sanitizedQuestions = rawQuestions.map((q: Record<string, unknown>, idx: number) => {
        const rawImgs = Array.isArray(q.imageUrls)
          ? (q.imageUrls as unknown[]).map((u) => String(u || '').trim()).filter(Boolean)
          : typeof q.imageUrl === 'string' && q.imageUrl.trim()
            ? [q.imageUrl.trim()]
            : [];
        return {
          id: typeof q.id === 'string' && q.id ? q.id : `q_${idx + 1}_${crypto.randomBytes(2).toString('hex')}`,
          question: String(q.question || '').trim(),
          options: Array.isArray(q.options) ? q.options.map((o) => String(o).trim()).slice(0, 4) : ['A', 'B', 'C', 'D'],
          correctIndex: Math.max(0, Math.min(3, Number(q.correctIndex || 0))),
          marks: Math.max(1, Math.min(20, Number(q.marks || 4))),
          explanation: String(q.explanation || '').trim(),
          ...(rawImgs[0] ? { imageUrl: rawImgs[0] } : {}),
          ...(rawImgs.length > 0 ? { imageUrls: rawImgs } : {}),
        };
      });

      const totalMarks =
        sanitizedQuestions.length > 0
          ? sanitizedQuestions.reduce((acc: number, q: { marks: number }) => acc + q.marks, 0)
          : Math.max(0, Math.min(1000, Number(req.body?.totalMarks ?? existing.total_marks ?? 0)));
      const questionsJson = JSON.stringify(sanitizedQuestions);
      const attachmentsJson = JSON.stringify(finalAttachments);

      await upsertBatchEntity(cloudPasscode, 'test', {
        id: existing.id,
        course_id: courseId,
        folder_id: folderId,
        title,
        subject,
        description,
        duration_minutes: durationMinutes,
        total_marks: totalMarks,
        scheduled_date: scheduledDate,
        questions_json: questionsJson,
        is_published: 1,
        created_at: existing.created_at,
      });

      await upsertBatchEntity(cloudPasscode, 'notification', {
        id: `meta_${existing.id}`,
        user_id: '__entity_meta__',
        type: 'entity_meta_sync',
        title,
        message: JSON.stringify({
          kind: 'test',
          entityType: 'test',
          thumbnail_url: thumbnailUrl,
          attachments: finalAttachments,
          folder_id: folderId,
          external_url: externalUrl,
        }),
        target_screen: 'admin',
        target_id: existing.id,
        created_at: new Date().toISOString(),
      }).catch(() => {});

      db.prepare(`
        UPDATE tests
        SET course_id = ?, folder_id = ?, title = ?, subject = ?, description = ?, thumbnail_url = ?, duration_minutes = ?, total_marks = ?, scheduled_date = ?, questions_json = ?, attachments_json = ?, external_url = ?
        WHERE id = ?
      `).run(
        courseId,
        folderId,
        title,
        subject,
        description,
        thumbnailUrl,
        durationMinutes,
        totalMarks,
        scheduledDate,
        questionsJson,
        attachmentsJson,
        externalUrl,
        existing.id
      );

      invalidateBatchPullCache();
      res.json({ success: true, id: existing.id });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update test.' });
    }
  });

  app.delete('/api/admin/tests/:id', requireAdmin, async (req, res) => {
    try {
      const cloudPasscode = getServerCloudAdminPasscode();
      if (!cloudPasscode) {
        res.status(401).json({
          error: 'Admin cloud session expired. Please verify your Server Admin Passcode to continue.',
          code: 'ADMIN_CLOUD_SESSION_EXPIRED',
        });
        return;
      }
      await deleteBatchEntity(cloudPasscode, 'test', req.params.id);
      await deleteBatchEntity(cloudPasscode, 'notification', `meta_${req.params.id}`).catch(() => {});
      db.prepare('DELETE FROM tests WHERE id = ?').run(req.params.id);
      invalidateBatchPullCache();
      res.json({ success: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to delete test.' });
    }
  });

  app.get('/api/admin/test-results', requireAdmin, (_req, res) => {
    const results = db
      .prepare(
        `SELECT ta.*, u.full_name, u.student_code, u.mobile, t.title as test_title, t.subject
         FROM test_attempts ta
         JOIN users u ON u.id = ta.user_id
         JOIN tests t ON t.id = ta.test_id
         ORDER BY ta.submitted_at DESC
         LIMIT 100`
      )
      .all();
    res.json({ results });
  });

  app.post('/api/admin/live-classes', requireAdmin, async (req, res) => {
    try {
      const cloudPasscode = getServerCloudAdminPasscode();
      if (!cloudPasscode) {
        res.status(401).json({
          error: 'Admin cloud session expired. Please verify your Server Admin Passcode to continue.',
          code: 'ADMIN_CLOUD_SESSION_EXPIRED',
        });
        return;
      }

      const courseId = String(req.body?.courseId || '').trim().slice(0, 80);
      const title = String(req.body?.title || '').trim().slice(0, 140);
      const subject = String(req.body?.subject || '').trim().slice(0, 60);
      const teacherName = String(req.body?.teacherName || '').trim().slice(0, 80);
      const scheduledStart = String(req.body?.scheduledStart || '');
      const scheduledEnd = String(req.body?.scheduledEnd || '');
      const meetingUrl = String(req.body?.meetingUrl || '').trim();
      const recordingUrl = String(req.body?.recordingUrl || '').trim();
      const statusOverride = String(req.body?.statusOverride || 'auto');
      const durationLabel = String(req.body?.durationLabel || '').trim();
      let thumbnailUrl = String(req.body?.thumbnailUrl || '').trim();

      if (title.length < 3 || !subject || !scheduledStart || !scheduledEnd) {
        res.status(400).json({ error: 'Title, subject, start time, and end time are required.' });
        return;
      }

      const id = generateId('live');
      const uploadedThumbBase64 =
        typeof req.body?.uploadedThumbnailBase64 === 'string' ? req.body.uploadedThumbnailBase64 : '';
      if (uploadedThumbBase64.startsWith('data:image/')) {
        const uploadedThumb = await uploadBatchFile(cloudPasscode, uploadedThumbBase64, `${id}_thumb`);
        thumbnailUrl = uploadedThumb.publicUrl;
      }

      if (meetingUrl && !isValidHttpOrLocalUrl(meetingUrl)) {
        res.status(400).json({ error: 'Invalid meeting URL.' });
        return;
      }
      if (recordingUrl && !recordingUrl.startsWith('internal-lesson://') && !isValidHttpOrLocalUrl(recordingUrl)) {
        res.status(400).json({ error: 'Invalid recording URL.' });
        return;
      }
      if (thumbnailUrl && !isValidHttpOrLocalUrl(thumbnailUrl)) {
        res.status(400).json({ error: 'Invalid thumbnail URL.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const startIso = new Date(scheduledStart).toISOString();
      const endIso = new Date(scheduledEnd).toISOString();
      const validOverride = ['auto', 'live', 'upcoming', 'completed'].includes(statusOverride) ? statusOverride : 'auto';

      await upsertBatchEntity(cloudPasscode, 'live_class', {
        id,
        course_id: courseId,
        title,
        subject,
        teacher_name: teacherName,
        thumbnail_url: thumbnailUrl,
        scheduled_start: startIso,
        scheduled_end: endIso,
        status_override: validOverride,
        meeting_url: meetingUrl,
        recording_url: recordingUrl,
        duration_label: durationLabel,
        created_at: nowIso,
      });

      const effStatus = getEffectiveLiveStatus({
        scheduled_start: startIso,
        scheduled_end: endIso,
        status_override: validOverride,
      });

      const ntfId = generateId('ntf');
      const ntfType = effStatus === 'live' ? 'live_starting' : 'live_upcoming';
      const ntfTitle = effStatus === 'live' ? `Live Now: ${title}` : `Scheduled Live Class: ${title}`;
      const ntfMsg = `${subject}${teacherName ? ` by ${teacherName}` : ''}. Tap to open Live Classes.`;

      await upsertBatchEntity(cloudPasscode, 'notification', {
        id: ntfId,
        user_id: null,
        type: ntfType,
        title: ntfTitle,
        message: ntfMsg,
        target_screen: 'live_classes',
        target_id: id,
        created_at: nowIso,
      });

      db.prepare(`
        INSERT OR REPLACE INTO live_classes (id, course_id, title, subject, teacher_name, thumbnail_url, scheduled_start, scheduled_end, status_override, meeting_url, recording_url, duration_label, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        courseId,
        title,
        subject,
        teacherName,
        thumbnailUrl,
        startIso,
        endIso,
        validOverride,
        meetingUrl,
        recordingUrl,
        durationLabel,
        nowIso
      );

      db.prepare(`
        INSERT OR REPLACE INTO notifications (id, user_id, type, title, message, target_screen, target_id, created_at)
        VALUES (?, NULL, ?, ?, ?, 'live_classes', ?, ?)
      `).run(ntfId, ntfType, ntfTitle, ntfMsg, id, nowIso);

      await Promise.race([
        sendPushToAllSubscribers({
          title: ntfTitle,
          body: ntfMsg,
          image: thumbnailUrl,
          tag: ntfId,
          targetScreen: 'live_classes',
          targetId: id,
        }).catch(() => {}),
        new Promise<void>((resolve) => setTimeout(resolve, 4500)),
      ]);

      invalidateBatchPullCache();
      res.status(201).json({ success: true, id });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create live class.' });
    }
  });

  app.patch('/api/admin/live-classes/:id', requireAdmin, async (req, res) => {
    try {
      const cloudPasscode = getServerCloudAdminPasscode();
      if (!cloudPasscode) {
        res.status(401).json({
          error: 'Admin cloud session expired. Please verify your Server Admin Passcode to continue.',
          code: 'ADMIN_CLOUD_SESSION_EXPIRED',
        });
        return;
      }

      const existing = db.prepare('SELECT * FROM live_classes WHERE id = ?').get(req.params.id) as
        | {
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
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Live class not found.' });
        return;
      }

      const normalizeLink = (raw: string): string => {
        const t = raw.trim();
        if (!t) return '';
        if (t.startsWith('/') || t.startsWith('http://') || t.startsWith('https://') || t.startsWith('internal-lesson://')) {
          return t;
        }
        return `https://${t}`;
      };

      const nextCourseId =
        req.body?.courseId !== undefined ? String(req.body.courseId).trim().slice(0, 80) : existing.course_id;
      const nextTitle =
        req.body?.title !== undefined ? String(req.body.title).trim().slice(0, 140) : existing.title;
      const nextSubject =
        req.body?.subject !== undefined ? String(req.body.subject).trim().slice(0, 60) : existing.subject;
      const nextTeacher =
        req.body?.teacherName !== undefined ? String(req.body.teacherName).trim().slice(0, 80) : existing.teacher_name;
      const nextStart =
        req.body?.scheduledStart !== undefined ? new Date(String(req.body.scheduledStart)).toISOString() : existing.scheduled_start;
      const nextEnd =
        req.body?.scheduledEnd !== undefined ? new Date(String(req.body.scheduledEnd)).toISOString() : existing.scheduled_end;

      const statusOverride =
        req.body?.statusOverride !== undefined ? String(req.body.statusOverride) : existing.status_override;
      const recordingUrl =
        req.body?.recordingUrl !== undefined ? normalizeLink(String(req.body.recordingUrl)) : existing.recording_url;
      const meetingUrl =
        req.body?.meetingUrl !== undefined ? normalizeLink(String(req.body.meetingUrl)) : existing.meeting_url;
      let thumbnailUrl =
        req.body?.thumbnailUrl !== undefined ? String(req.body.thumbnailUrl).trim() : existing.thumbnail_url;

      if (nextTitle.length < 3 || !nextSubject) {
        res.status(400).json({ error: 'Title and subject are required.' });
        return;
      }

      const uploadedThumbBase64 =
        typeof req.body?.uploadedThumbnailBase64 === 'string' ? req.body.uploadedThumbnailBase64 : '';
      if (uploadedThumbBase64.startsWith('data:image/')) {
        const uploadedThumb = await uploadBatchFile(cloudPasscode, uploadedThumbBase64, `${existing.id}_thumb`);
        thumbnailUrl = uploadedThumb.publicUrl;
      }

      if (!['auto', 'live', 'upcoming', 'completed'].includes(statusOverride)) {
        res.status(400).json({ error: 'Invalid status override.' });
        return;
      }
      if (meetingUrl && !isValidHttpOrLocalUrl(meetingUrl)) {
        res.status(400).json({ error: 'Invalid meeting URL.' });
        return;
      }
      if (recordingUrl && !recordingUrl.startsWith('internal-lesson://') && !isValidHttpOrLocalUrl(recordingUrl)) {
        res.status(400).json({ error: 'Invalid recording URL.' });
        return;
      }
      if (thumbnailUrl && !isValidHttpOrLocalUrl(thumbnailUrl)) {
        res.status(400).json({ error: 'Invalid thumbnail URL.' });
        return;
      }

      await upsertBatchEntity(cloudPasscode, 'live_class', {
        id: existing.id,
        course_id: nextCourseId,
        title: nextTitle,
        subject: nextSubject,
        teacher_name: nextTeacher,
        thumbnail_url: thumbnailUrl,
        scheduled_start: nextStart,
        scheduled_end: nextEnd,
        status_override: statusOverride,
        meeting_url: meetingUrl,
        recording_url: recordingUrl,
        duration_label: existing.duration_label,
        created_at: existing.created_at,
      });

      db.prepare(`
        UPDATE live_classes
        SET course_id = ?, title = ?, subject = ?, teacher_name = ?, thumbnail_url = ?, scheduled_start = ?, scheduled_end = ?, status_override = ?, meeting_url = ?, recording_url = ?
        WHERE id = ?
      `).run(
        nextCourseId,
        nextTitle,
        nextSubject,
        nextTeacher,
        thumbnailUrl,
        nextStart,
        nextEnd,
        statusOverride,
        meetingUrl,
        recordingUrl,
        existing.id
      );

      if (req.body?.statusOverride === 'live') {
        const ntfId = generateId('ntf');
        const nowIso = new Date().toISOString();
        const ntfTitle = `Live Class Starting Now: ${nextTitle}`;
        const ntfMsg = `${nextSubject}${nextTeacher ? ` with ${nextTeacher}` : ''} has started! Join now.`;
        await upsertBatchEntity(cloudPasscode, 'notification', {
          id: ntfId,
          user_id: null,
          type: 'live_starting',
          title: ntfTitle,
          message: ntfMsg,
          target_screen: 'live_classes',
          target_id: existing.id,
          created_at: nowIso,
        });
        db.prepare(`
          INSERT OR REPLACE INTO notifications (id, user_id, type, title, message, target_screen, target_id, created_at)
          VALUES (?, NULL, 'live_starting', ?, ?, 'live_classes', ?, ?)
        `).run(ntfId, ntfTitle, ntfMsg, existing.id, nowIso);
        await Promise.race([
          sendPushToAllSubscribers({
            title: ntfTitle,
            body: ntfMsg,
            image: thumbnailUrl,
            tag: ntfId,
            targetScreen: 'live_classes',
            targetId: existing.id,
          }).catch(() => {}),
          new Promise<void>((resolve) => setTimeout(resolve, 4500)),
        ]);
      }

      invalidateBatchPullCache();
      res.json({ success: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update live class.' });
    }
  });

  app.delete('/api/admin/live-classes/:id', requireAdmin, async (req, res) => {
    try {
      const cloudPasscode = getServerCloudAdminPasscode();
      if (!cloudPasscode) {
        res.status(401).json({
          error: 'Admin cloud session expired. Please verify your Server Admin Passcode to continue.',
          code: 'ADMIN_CLOUD_SESSION_EXPIRED',
        });
        return;
      }
      await deleteBatchEntity(cloudPasscode, 'live_class', req.params.id);
      db.prepare('DELETE FROM live_classes WHERE id = ?').run(req.params.id);
      invalidateBatchPullCache();
      res.json({ success: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to delete live class.' });
    }
  });

  app.post('/api/admin/notifications', requireAdmin, async (req, res) => {
    try {
      const cloudPasscode = getServerCloudAdminPasscode();
      if (!cloudPasscode) {
        res.status(401).json({
          error: 'Admin cloud session expired. Please verify your Server Admin Passcode to continue.',
          code: 'ADMIN_CLOUD_SESSION_EXPIRED',
        });
        return;
      }

      const type = String(req.body?.type || 'announcement');
      const title = String(req.body?.title || '').trim().slice(0, 140);
      const message = String(req.body?.message || '').trim().slice(0, 600);
      const targetScreen = String(req.body?.targetScreen || 'home');
      let thumbnailUrl = String(req.body?.thumbnailUrl || '').trim();

      if (title.length < 3 || message.length < 3) {
        res.status(400).json({ error: 'Notification title and message are required.' });
        return;
      }

      const id = generateId('ntf');
      const uploadedThumbBase64 =
        typeof req.body?.uploadedThumbnailBase64 === 'string' ? req.body.uploadedThumbnailBase64 : '';
      if (uploadedThumbBase64.startsWith('data:image/')) {
        const uploadedThumb = await uploadBatchFile(cloudPasscode, uploadedThumbBase64, `${id}_thumb`);
        thumbnailUrl = uploadedThumb.publicUrl;
      }
      if (thumbnailUrl && !isValidHttpOrLocalUrl(thumbnailUrl)) {
        res.status(400).json({ error: 'Invalid thumbnail URL.' });
        return;
      }

      const nowIso = new Date().toISOString();

      await upsertBatchEntity(cloudPasscode, 'notification', {
        id,
        user_id: null,
        type,
        title,
        message,
        target_screen: targetScreen,
        target_id: '',
        created_at: nowIso,
      });

      await upsertBatchEntity(cloudPasscode, 'notification', {
        id: `meta_${id}`,
        user_id: '__entity_meta__',
        type: 'entity_meta_sync',
        title,
        message: JSON.stringify({ kind: 'notification', thumbnail_url: thumbnailUrl }),
        target_screen: 'admin',
        target_id: id,
        created_at: nowIso,
      }).catch(() => {});

      db.prepare(`
        INSERT OR REPLACE INTO notifications (id, user_id, type, title, message, thumbnail_url, target_screen, target_id, created_at)
        VALUES (?, NULL, ?, ?, ?, ?, ?, '', ?)
      `).run(id, type, title, message, thumbnailUrl, targetScreen, nowIso);

      await Promise.race([
        sendPushToAllSubscribers({
          title,
          body: message,
          image: thumbnailUrl,
          tag: id,
          targetScreen,
          targetId: '',
        }).catch(() => ({ sent: 0, deleted: 0, total: 0 })),
        new Promise<void>((resolve) => setTimeout(resolve, 6500)),
      ]);

      invalidateBatchPullCache();
      res.status(201).json({ success: true, id });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to send notification.' });
    }
  });

  app.delete('/api/admin/notifications/:id', requireAdmin, async (req, res) => {
    try {
      const cloudPasscode = getServerCloudAdminPasscode();
      if (!cloudPasscode) {
        res.status(401).json({
          error: 'Admin cloud session expired. Please verify your Server Admin Passcode to continue.',
          code: 'ADMIN_CLOUD_SESSION_EXPIRED',
        });
        return;
      }
      await deleteBatchEntity(cloudPasscode, 'notification', req.params.id);
      await deleteBatchEntity(cloudPasscode, 'notification', `meta_${req.params.id}`).catch(() => {});
      db.prepare('DELETE FROM notifications WHERE id = ?').run(req.params.id);
      invalidateBatchPullCache();
      res.json({ success: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to delete notification.' });
    }
  });

  // ==================== APP UPDATE MANAGER (SUPABASE + APK) ====================
  const resolveSupabaseAdminKey = (): string =>
    (process.env.SUPABASE_SERVICE_ROLE_KEY || getSupabasePublicAnonKey() || '').trim();

  const readSqliteAppUpdate = () => {
    const row = db.prepare('SELECT * FROM app_updates ORDER BY updated_at DESC LIMIT 1').get() as
      | {
          id: string;
          version: string;
          release_notes: string;
          apk_url: string;
          enable_popup: number;
          force_update: number;
          updated_at: string;
        }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      version: row.version,
      release_notes: row.release_notes || '',
      apk_url: row.apk_url || '',
      enable_popup: Boolean(row.enable_popup),
      force_update: Boolean(row.force_update),
      updated_at: row.updated_at,
    };
  };

  const fetchSupabaseAppUpdatesRest = async () => {
    const key = resolveSupabaseAdminKey();
    if (!key) return null;
    try {
      const response = await fetch(
        `${SUPABASE_PROJECT_URL}/rest/v1/app_updates?select=*&order=updated_at.desc&limit=1`,
        {
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
          },
        }
      );
      if (!response.ok) return null;
      const rows = (await response.json()) as Array<Record<string, unknown>>;
      const first = rows?.[0];
      if (!first) return null;
      return {
        id: String(first.id || 'latest'),
        version: String(first.version || ''),
        release_notes: String(first.release_notes || ''),
        apk_url: isValidHttpOrLocalUrl(String(first.apk_url || '')) ? String(first.apk_url || '') : '',
        enable_popup: Boolean(first.enable_popup),
        force_update: Boolean(first.force_update),
        updated_at: String(first.updated_at || new Date().toISOString()),
      };
    } catch {
      return null;
    }
  };

  app.get('/api/app-update', async (req, res) => {
    try {
      const direct = await fetchSupabaseAppUpdatesRest();
      if (direct) {
        res.json({ update: direct, currentVersion: CURRENT_APP_VERSION });
        return;
      }
      await syncBatchContentToSqlite(req.query.refresh === '1').catch(() => {});
      const local = readSqliteAppUpdate();
      res.json({ update: local, currentVersion: CURRENT_APP_VERSION });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to check updates.' });
    }
  });

  app.get('/api/admin/app-update', requireAdmin, async (_req, res) => {
    try {
      const direct = await fetchSupabaseAppUpdatesRest();
      if (direct) {
        res.json({ update: direct, currentVersion: CURRENT_APP_VERSION });
        return;
      }
      await syncBatchContentToSqlite(true).catch(() => {});
      res.json({ update: readSqliteAppUpdate(), currentVersion: CURRENT_APP_VERSION });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load app update config.' });
    }
  });

  function applyCapacitorApkCors(req: express.Request, res: express.Response): void {
    const origin = String(req.headers.origin || '').trim();
    if (!origin) return;
    if (
      origin === 'capacitor://localhost' ||
      origin === 'ionic://localhost' ||
      /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
    ) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-Requested-With, X-Apk-Filename, X-File-Name, X-File-Mime, X-Upload-Id, X-Chunk-Index, X-Total-Chunks, X-Admin-Passcode'
      );
    }
  }

  async function requireAdminForApkUpload(
    req: AuthenticatedRequest,
    res: express.Response,
    next: express.NextFunction
  ): Promise<void> {
    applyCapacitorApkCors(req, res);
    const session = extractSession(req);
    if (session) {
      const user = db.prepare('SELECT * FROM users WHERE id = ?').get(session.userId) as
        | AuthenticatedRequest['authUser']
        | undefined;
      if (user && user.is_active === 1 && user.role === 'admin') {
        req.sessionToken = session.sessionToken;
        req.authUser = user;
        next();
        return;
      }
    }

    const headerPasscode = String(req.headers['x-admin-passcode'] || '').trim();
    if (!headerPasscode) {
      res.status(401).json({
        error: 'Admin session expired. Please verify your Server Admin Passcode to upload the APK.',
        code: 'ADMIN_CLOUD_SESSION_EXPIRED',
      });
      return;
    }

    try {
      const envPasscode = process.env.ADMIN_PASSCODE?.trim();
      if (envPasscode) {
        const a = Buffer.from(headerPasscode);
        const b = Buffer.from(envPasscode);
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
          res.status(401).json({
            error: 'Invalid Server Admin Passcode.',
            code: 'ADMIN_CLOUD_SESSION_EXPIRED',
          });
          return;
        }
      } else {
        await verifyBatchAdminPasscode(headerPasscode);
      }
      setServerCloudAdminPasscode(headerPasscode);
      next();
    } catch {
      res.status(401).json({
        error: 'Invalid Server Admin Passcode.',
        code: 'ADMIN_CLOUD_SESSION_EXPIRED',
      });
    }
  }

  app.options('/api/admin/app-update/upload-apk', (req, res) => {
    applyCapacitorApkCors(req, res);
    res.status(204).end();
  });

  app.post(
    '/api/admin/app-update/upload-apk',
    requireAdminForApkUpload,
    express.raw({
      type: ['application/vnd.android.package-archive', 'application/octet-stream'],
      limit: '120mb',
    }),
    async (req, res) => {
      applyCapacitorApkCors(req, res);
      try {
        const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (buf.length === 0) {
          res.status(400).json({ error: 'Uploaded APK file is empty.' });
          return;
        }
        const rawHeaderName = String(req.headers['x-apk-filename'] || 'Prime-Study.apk').trim();
        const baseClean =
          rawHeaderName
            .replace(/[^a-zA-Z0-9._-]/g, '_')
            .replace(/\.apk$/i, '')
            .slice(0, 60) || 'Prime-Study';
        const safeFileName = `${baseClean}_${Date.now()}.apk`;

        // 1. Try direct Supabase Storage upload (auto-create public 'app-updates' bucket if using service role key)
        const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
        const storageKey = serviceKey || resolveSupabaseAdminKey();
        if (storageKey) {
          for (const bucket of ['app-updates', 'batch-files', 'public']) {
            try {
              const uploadToBucket = () =>
                fetch(`${SUPABASE_PROJECT_URL}/storage/v1/object/${bucket}/apks/${safeFileName}`, {
                  method: 'POST',
                  headers: {
                    apikey: storageKey,
                    Authorization: `Bearer ${storageKey}`,
                    'Content-Type': 'application/vnd.android.package-archive',
                    'x-upsert': 'true',
                  },
                  body: new Uint8Array(buf),
                });

              let upRes = await uploadToBucket();
              if (!upRes.ok && serviceKey && bucket === 'app-updates') {
                await fetch(`${SUPABASE_PROJECT_URL}/storage/v1/bucket`, {
                  method: 'POST',
                  headers: {
                    apikey: serviceKey,
                    Authorization: `Bearer ${serviceKey}`,
                    'Content-Type': 'application/json',
                  },
                  body: JSON.stringify({
                    id: 'app-updates',
                    name: 'app-updates',
                    public: true,
                    allowed_mime_types: ['application/vnd.android.package-archive', 'application/octet-stream'],
                  }),
                }).catch(() => {});
                upRes = await uploadToBucket();
              }
              if (upRes.ok) {
                const publicUrl = `${SUPABASE_PROJECT_URL}/storage/v1/object/public/${bucket}/apks/${safeFileName}?download=${encodeURIComponent(`${baseClean}.apk`)}`;
                res.json({ success: true, publicUrl, storageLabel: `Supabase Storage (${bucket})` });
                return;
              }
            } catch {
              // try next bucket
            }
          }
        }

        // 2. Try Supabase Edge Function storage upload for <= 4.5 MB APKs
        const cloudPasscode = getServerCloudAdminPasscode() || String(req.headers['x-admin-passcode'] || '').trim();
        if (cloudPasscode && buf.length <= 4.5 * 1024 * 1024) {
          try {
            const dataUrl = `data:application/vnd.android.package-archive;base64,${buf.toString('base64')}`;
            const uploaded = await uploadBatchFile(cloudPasscode, dataUrl, baseClean, `${baseClean}.apk`);
            res.json({
              success: true,
              publicUrl: uploaded.publicUrl,
              storageLabel: 'Supabase Storage (Cloud)',
            });
            return;
          } catch {
            // fall through to local hosted APK route
          }
        }

        // 3. Save safely in UPLOADS_DIR for direct download via /api/files/upload/:filename?download=1
        const destPath = resolveSafeUploadPath(UPLOADS_DIR, safeFileName);
        if (!destPath) {
          res.status(400).json({ error: 'Invalid APK filename.' });
          return;
        }
        fs.writeFileSync(destPath, buf);
        const appUrlEnv = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
        const forwardedHost = (req.headers['x-forwarded-host'] as string | undefined) || '';
        const rawHost = forwardedHost || req.headers.host || '';
        const proto = (req.headers['x-forwarded-proto'] as string | undefined) || 'https';
        const isLocalHost = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(rawHost);
        const baseOrigin = !isLocalHost && rawHost
          ? `${proto}://${rawHost}`
          : appUrlEnv || (rawHost ? `${proto}://${rawHost}` : '');
        const filePath = `/api/files/upload/${safeFileName}?download=1&name=${encodeURIComponent(`${baseClean}.apk`)}`;
        const publicUrl = baseOrigin ? `${baseOrigin}${filePath}` : filePath;
        res.json({
          success: true,
          publicUrl,
          storageLabel: 'App Server Download Storage',
        });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to upload APK.' });
      }
    }
  );

  app.options('/api/admin/upload-file', (req, res) => {
    applyCapacitorApkCors(req, res);
    res.status(204).end();
  });

  app.post(
    '/api/admin/upload-file',
    requireAdminForApkUpload,
    express.raw({
      type: () => true,
      limit: '55mb',
    }),
    async (req, res) => {
      applyCapacitorApkCors(req, res);
      try {
        const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (buf.length === 0) {
          res.status(400).json({ error: 'Uploaded file is empty.' });
          return;
        }
        if (buf.length > 50 * 1024 * 1024) {
          res.status(400).json({ error: 'Uploaded file size must be under 50 MB.' });
          return;
        }
        const rawHeaderName = String(req.headers['x-file-name'] || req.headers['x-apk-filename'] || 'study_asset').trim();
        const contentType = String(req.headers['x-file-mime'] || req.headers['content-type'] || 'application/octet-stream')
          .split(';')[0]
          .trim()
          .toLowerCase();
        const stored = await persistUploadedBufferAsset(buf, contentType, rawHeaderName, req, rawHeaderName);
        res.json({ success: true, publicUrl: stored.publicUrl, sizeBytes: stored.sizeBytes });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to upload study asset.' });
      }
    }
  );

  app.options('/api/admin/upload-chunk', (req, res) => {
    applyCapacitorApkCors(req, res);
    res.status(204).end();
  });

  app.post(
    '/api/admin/upload-chunk',
    requireAdminForApkUpload,
    express.raw({
      type: () => true,
      limit: '12mb',
    }),
    async (req, res) => {
      applyCapacitorApkCors(req, res);
      let tempPath: string | null = null;
      let isFinalChunk = false;
      try {
        const uploadId = String(req.headers['x-upload-id'] || '').trim();
        if (!/^[a-zA-Z0-9_-]{8,80}$/.test(uploadId)) {
          res.status(400).json({ error: 'Invalid upload session id.' });
          return;
        }

        const chunkIndex = Number(req.headers['x-chunk-index']);
        const totalChunks = Number(req.headers['x-total-chunks']);
        if (
          !Number.isInteger(chunkIndex) ||
          !Number.isInteger(totalChunks) ||
          totalChunks < 1 ||
          totalChunks > 60 ||
          chunkIndex < 0 ||
          chunkIndex >= totalChunks
        ) {
          res.status(400).json({ error: 'Invalid upload chunk metadata.' });
          return;
        }
        isFinalChunk = chunkIndex === totalChunks - 1;

        const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (buf.length === 0 || buf.length > 10 * 1024 * 1024) {
          res.status(400).json({ error: 'Upload chunk size is invalid.' });
          return;
        }

        const safeTempPath = resolveSafeUploadPath(UPLOADS_DIR, `part_${uploadId}.tmp`);
        if (!safeTempPath) {
          res.status(400).json({ error: 'Invalid upload path.' });
          return;
        }
        tempPath = safeTempPath;

        const MAX_TOTAL_BYTES = 50 * 1024 * 1024;
        if (chunkIndex === 0) {
          if (buf.length > MAX_TOTAL_BYTES) {
            res.status(400).json({ error: 'Uploaded file size must be under 50 MB.' });
            return;
          }
          fs.writeFileSync(tempPath, buf);
        } else {
          if (!fs.existsSync(tempPath)) {
            res.status(400).json({ error: 'Upload session expired or missing initial chunk. Please retry.' });
            return;
          }
          const currentSize = fs.statSync(tempPath).size;
          if (currentSize + buf.length > MAX_TOTAL_BYTES) {
            try {
              fs.unlinkSync(tempPath);
            } catch {
              // ignore cleanup error
            }
            res.status(400).json({ error: 'Uploaded file size must be under 50 MB.' });
            return;
          }
          fs.appendFileSync(tempPath, buf);
        }

        if (!isFinalChunk) {
          res.json({ success: true, done: false, receivedChunk: chunkIndex });
          return;
        }

        const assembled = fs.readFileSync(tempPath);
        try {
          fs.unlinkSync(tempPath);
        } catch {
          // ignore cleanup error
        }
        tempPath = null;

        if (assembled.length === 0) {
          res.status(400).json({ error: 'Uploaded file is empty.' });
          return;
        }
        if (assembled.length > MAX_TOTAL_BYTES) {
          res.status(400).json({ error: 'Uploaded file size must be under 50 MB.' });
          return;
        }

        const rawHeaderRaw = String(req.headers['x-file-name'] || 'study_asset').trim();
        let rawHeaderName = rawHeaderRaw;
        try {
          rawHeaderName = decodeURIComponent(rawHeaderRaw);
        } catch {
          rawHeaderName = rawHeaderRaw;
        }
        const contentType = String(req.headers['x-file-mime'] || 'application/octet-stream')
          .split(';')[0]
          .trim()
          .toLowerCase();

        const stored = await persistUploadedBufferAsset(assembled, contentType, rawHeaderName, req, rawHeaderName);
        res.json({
          success: true,
          done: true,
          publicUrl: stored.publicUrl,
          sizeBytes: stored.sizeBytes,
          contentType,
        });
      } catch (err) {
        if (isFinalChunk && tempPath && fs.existsSync(tempPath)) {
          try {
            fs.unlinkSync(tempPath);
          } catch {
            // ignore cleanup error
          }
        }
        res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to upload study asset.' });
      }
    }
  );

  app.options('/api/admin/push-relay', (req, res) => {
    applyCapacitorApkCors(req, res);
    res.status(204).end();
  });

  app.post('/api/admin/push-relay', requireAdminForApkUpload, async (req, res) => {
    applyCapacitorApkCors(req, res);
    try {
      const title = String(req.body?.title || '').trim().slice(0, 140);
      const bodyText = String(req.body?.body || req.body?.message || '').trim().slice(0, 600);
      if (!title || !bodyText) {
        res.status(400).json({ error: 'Notification title and body are required.' });
        return;
      }
      const targetUserId = typeof req.body?.userId === 'string' ? req.body.userId.trim() : '';
      if (targetUserId) {
        await Promise.race([
          sendPushToUser(targetUserId, {
            title,
            body: bodyText,
            tag: typeof req.body?.tag === 'string' ? req.body.tag : undefined,
            targetScreen: typeof req.body?.targetScreen === 'string' ? req.body.targetScreen : 'help_support',
            targetId: typeof req.body?.targetId === 'string' ? req.body.targetId : '',
          }),
          new Promise<void>((resolve) => setTimeout(resolve, 6500)),
        ]);
        res.json({ success: true, targeted: true });
        return;
      }
      const pushStats = await Promise.race([
        sendPushToAllSubscribers({
          title,
          body: bodyText,
          image: typeof req.body?.image === 'string' ? req.body.image : undefined,
          tag: typeof req.body?.tag === 'string' ? req.body.tag : undefined,
          targetScreen: typeof req.body?.targetScreen === 'string' ? req.body.targetScreen : 'home',
          targetId: typeof req.body?.targetId === 'string' ? req.body.targetId : '',
        }),
        new Promise<{ sent: number; deleted: number; total: number }>((resolve) =>
          setTimeout(() => resolve({ sent: 0, deleted: 0, total: 0 }), 6500)
        ),
      ]);
      res.json({ success: true, ...pushStats });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to relay push notification.' });
    }
  });

  app.post('/api/admin/app-update', requireAdmin, async (req, res) => {
    try {
      const version = String(req.body?.version || '').trim().replace(/^v/i, '').slice(0, 32);
      const releaseNotes = String(req.body?.releaseNotes ?? req.body?.release_notes ?? '').trim().slice(0, 4000);
      const apkUrl = String(req.body?.apkUrl ?? req.body?.apk_url ?? '').trim().slice(0, 1000);
      const enablePopup = Boolean(req.body?.enablePopup ?? req.body?.enable_popup);
      const forceUpdate = Boolean(req.body?.forceUpdate ?? req.body?.force_update);

      if (!version || !/^\d+(\.\d+){0,3}$/.test(version)) {
        res.status(400).json({ error: 'Enter a valid semantic version number (for example: 1.1.0).' });
        return;
      }
      if (apkUrl && !isValidHttpOrLocalUrl(apkUrl)) {
        res.status(400).json({ error: 'APK download link must be a valid http(s) URL.' });
        return;
      }
      if (enablePopup && !apkUrl) {
        res.status(400).json({ error: 'Upload an .apk file or paste a direct .apk link before enabling the popup.' });
        return;
      }

      const nowIso = new Date().toISOString();
      db.prepare(`
        INSERT OR REPLACE INTO app_updates (id, version, release_notes, apk_url, enable_popup, force_update, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run('latest', version, releaseNotes, apkUrl, enablePopup ? 1 : 0, forceUpdate ? 1 : 0, nowIso);

      let savedToSupabaseTable = false;
      const supaKey = resolveSupabaseAdminKey();
      if (supaKey) {
        try {
          const tableRes = await fetch(`${SUPABASE_PROJECT_URL}/rest/v1/app_updates?on_conflict=id`, {
            method: 'POST',
            headers: {
              apikey: supaKey,
              Authorization: `Bearer ${supaKey}`,
              'Content-Type': 'application/json',
              Prefer: 'resolution=merge-duplicates,return=representation',
            },
            body: JSON.stringify({
              id: 'latest',
              version,
              release_notes: releaseNotes,
              apk_url: apkUrl,
              enable_popup: enablePopup,
              force_update: forceUpdate,
              updated_at: nowIso,
            }),
          });
          savedToSupabaseTable = tableRes.ok;
        } catch {
          savedToSupabaseTable = false;
        }
      }

      const cloudPasscode = getServerCloudAdminPasscode();
      let savedToCloudSync = false;
      if (cloudPasscode) {
        try {
          await upsertBatchEntity(cloudPasscode, 'notification', {
            id: 'meta_app_update_latest',
            user_id: '__entity_meta__',
            type: 'entity_meta_sync',
            title: `App Update v${version}`,
            message: JSON.stringify({
              kind: 'app_update',
              id: 'latest',
              version,
              release_notes: releaseNotes,
              apk_url: apkUrl,
              enable_popup: enablePopup,
              force_update: forceUpdate,
              updated_at: nowIso,
            }),
            target_screen: 'admin',
            target_id: 'app_update_latest',
            created_at: nowIso,
          });
          savedToCloudSync = true;
          invalidateBatchPullCache();
        } catch {
          savedToCloudSync = false;
        }
      }

      res.json({
        success: true,
        savedToSupabaseTable,
        savedToCloudSync,
        update: {
          id: 'latest',
          version,
          release_notes: releaseNotes,
          apk_url: apkUrl,
          enable_popup: enablePopup,
          force_update: forceUpdate,
          updated_at: nowIso,
        },
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to save app update config.' });
    }
  });

  app.delete('/api/admin/app-update', requireAdmin, async (_req, res) => {
    try {
      db.exec('DELETE FROM app_updates;');

      let deletedFromSupabaseTable = false;
      const supaKey = resolveSupabaseAdminKey();
      if (supaKey) {
        try {
          const tableRes = await fetch(`${SUPABASE_PROJECT_URL}/rest/v1/app_updates?id=neq.__nonexistent__`, {
            method: 'DELETE',
            headers: {
              apikey: supaKey,
              Authorization: `Bearer ${supaKey}`,
            },
          });
          deletedFromSupabaseTable = tableRes.ok;
        } catch {
          deletedFromSupabaseTable = false;
        }
      }

      const cloudPasscode = getServerCloudAdminPasscode();
      let deletedFromCloudSync = false;
      if (cloudPasscode) {
        try {
          await deleteBatchEntity(cloudPasscode, 'notification', 'meta_app_update_latest');
          deletedFromCloudSync = true;
          invalidateBatchPullCache();
        } catch {
          deletedFromCloudSync = false;
        }
      }

      res.json({
        success: true,
        deletedFromSupabaseTable,
        deletedFromCloudSync,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to delete app update.' });
    }
  });

  // ==================== SUPABASE LIVE UI SYNC (OTA BUNDLE) ====================
  app.get('/api/ui-bundle', async (req, res) => {
    try {
      const force = req.query.refresh === '1';
      const bundle = await getLatestUiBundleConfig(force);
      res.json({ bundle: bundle || readLocalUiBundleConfig(), currentAppVersion: CURRENT_APP_VERSION });
    } catch {
      res.json({ bundle: readLocalUiBundleConfig(), currentAppVersion: CURRENT_APP_VERSION });
    }
  });

  app.get('/api/admin/ui-bundle', requireAdmin, async (_req, res) => {
    try {
      const cloudPasscode = getServerCloudAdminPasscode();
      if (cloudPasscode) {
        const autoSync = await syncDistUiBundleToSupabaseIfChanged({
          cloudPasscode,
          rebuildIfStale: true,
        }).catch(() => null);
        if (autoSync?.synced && autoSync.bundle) {
          const distReady = fs.existsSync(path.resolve(process.cwd(), 'dist', 'index.html'));
          res.json({ bundle: autoSync.bundle, distReady, currentAppVersion: CURRENT_APP_VERSION });
          return;
        }
      }
      const bundle = await getLatestUiBundleConfig(true);
      const distReady = fs.existsSync(path.resolve(process.cwd(), 'dist', 'index.html'));
      res.json({ bundle, distReady, currentAppVersion: CURRENT_APP_VERSION });
    } catch {
      const distReady = fs.existsSync(path.resolve(process.cwd(), 'dist', 'index.html'));
      res.json({ bundle: readLocalUiBundleConfig(), distReady, currentAppVersion: CURRENT_APP_VERSION });
    }
  });

  app.post('/api/admin/ui-bundle/publish', requireAdmin, async (req, res) => {
    try {
      const distDir = path.resolve(process.cwd(), 'dist');
      const cloudPasscode =
        getServerCloudAdminPasscode() || String(req.headers['x-admin-passcode'] || '').trim();
      const version = typeof req.body?.version === 'string' ? req.body.version : undefined;
      const notes = typeof req.body?.notes === 'string' ? req.body.notes : undefined;
      const zipBase64Raw = typeof req.body?.zipBase64 === 'string' ? req.body.zipBase64.trim() : '';
      const bundleUrl = typeof req.body?.bundleUrl === 'string' ? req.body.bundleUrl.trim() : '';

      if (zipBase64Raw) {
        const cleanB64 = zipBase64Raw.includes(',') ? zipBase64Raw.split(',').pop() || '' : zipBase64Raw;
        const zipBuf = Buffer.from(cleanB64, 'base64');
        if (zipBuf.length < 64) {
          res.status(400).json({ error: 'Uploaded UI bundle ZIP is empty or invalid.' });
          return;
        }
        const result = await publishUiZipBufferToSupabase({
          cloudPasscode,
          version,
          notes: notes || 'Uploaded custom UI bundle via Update UI',
          zipBuf,
        });
        res.json({
          success: true,
          bundle: result.bundle,
          savedToCloudSync: result.savedToCloudSync,
          storageLabel: result.storageLabel,
        });
        return;
      }

      if (bundleUrl) {
        if (!/^https?:\/\//i.test(bundleUrl)) {
          res.status(400).json({ error: 'Bundle URL must start with http:// or https://.' });
          return;
        }
        const result = await publishUiZipBufferToSupabase({
          cloudPasscode,
          version,
          notes: notes || 'Linked external UI bundle via Update UI',
          bundleUrl,
        });
        res.json({
          success: true,
          bundle: result.bundle,
          savedToCloudSync: result.savedToCloudSync,
          storageLabel: result.storageLabel,
        });
        return;
      }

      const needsBuild = !fs.existsSync(path.join(distDir, 'index.html')) || req.body?.rebuild === true;
      if (needsBuild && fs.existsSync(path.resolve(process.cwd(), 'src'))) {
        const synced = await syncDistUiBundleToSupabaseIfChanged({
          cloudPasscode,
          force: true,
          version,
          notes: notes || 'Live UI update synced via Supabase',
          distDir,
        });
        if (!synced.bundle) {
          throw new Error('UI bundle build finished but no bundle metadata was produced.');
        }
        res.json({
          success: true,
          bundle: synced.bundle,
          savedToCloudSync: synced.synced,
          storageLabel: synced.storageLabel || 'Supabase Storage',
        });
        return;
      }

      const result = await publishCurrentDistUiToSupabase({
        cloudPasscode,
        version,
        notes,
        distDir,
      });

      res.json({
        success: true,
        bundle: result.bundle,
        savedToCloudSync: result.savedToCloudSync,
        storageLabel: result.storageLabel,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to publish UI bundle to Supabase.',
      });
    }
  });

  app.delete('/api/admin/ui-bundle', requireAdmin, async (req, res) => {
    try {
      const cloudPasscode =
        getServerCloudAdminPasscode() || String(req.headers['x-admin-passcode'] || '').trim();
      const deletedFromCloudSync = await clearPublishedUiBundleFromSupabase(cloudPasscode);
      res.json({ success: true, deletedFromCloudSync });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to reset published Supabase UI bundle.',
      });
    }
  });

  // ==================== ANDROID APK BUILDER EXPORT ====================
  app.get('/api/export/android-project.zip', requireAuth, (req, res) => {
    const host = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host || 'localhost:3000';
    const proto = (req.headers['x-forwarded-proto'] as string | undefined) || 'https';
    const appUrl = process.env.APP_URL?.trim() || `${proto}://${host}`;

    const packageJson = JSON.stringify(
      {
        name: 'prime-study-android',
        version: '1.1.0',
        private: true,
        scripts: {
          sync: 'npx cap sync android',
          'open:android': 'npx cap open android',
        },
        dependencies: {
          '@capacitor/core': '^6.1.2',
        },
        devDependencies: {
          '@capacitor/android': '^6.1.2',
          '@capacitor/cli': '^6.1.2',
        },
      },
      null,
      2
    );

    const capacitorConfig = JSON.stringify(
      {
        appId: 'edu.primestudy.class10.v2',
        appName: 'Prime Study',
        webDir: 'www',
        server: {
          androidScheme: 'https',
        },
        android: {
          allowMixedContent: false,
          backgroundColor: '#0A192F',
        },
      },
      null,
      2
    );

    const fallbackManifest = JSON.stringify(
      {
        id: '/',
        name: 'Prime Study',
        short_name: 'Prime Study',
        description:
          'Prime Study – Class 10th online learning platform featuring live classes, recorded lectures, notes, DPPs, PYQs, mock tests, e-books, offline study downloads, and progress tracking.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        display_override: ['standalone', 'minimal-ui'],
        orientation: 'any',
        theme_color: '#0A192F',
        background_color: '#0A192F',
        lang: 'en',
        dir: 'ltr',
        categories: ['education', 'books'],
        prefer_related_applications: false,
        related_applications: [],
        protocol_handlers: [],
        icons: [
          {
            src: '/pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      null,
      2
    );

    const fallbackIndexHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Prime Study</title>
  <meta name="description" content="Prime Study – Class 10th Online Learning Platform" />
  <link rel="manifest" href="manifest.webmanifest" />
</head>
<body style="margin:0;background:#0A192F;color:#fff;font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;">
  <div style="text-align:center;padding:24px;">
    <h1 style="color:#FBBF24;margin-bottom:8px;">Prime Study</h1>
    <p style="color:#cbd5e1;font-size:14px;">Loading Class 10th Learning Portal...</p>
  </div>
</body>
</html>`;

    const workflowYaml = `name: Build Prime Study Android APK
on:
  workflow_dispatch:
  push:
    branches: [main, master]

permissions:
  contents: write

jobs:
  build-apk:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '22'
      - uses: actions/setup-java@v4
        with:
          distribution: 'temurin'
          java-version: '17'
      - name: Install Capacitor & Generate Android Project
        run: |
          npm install --legacy-peer-deps
          npx cap add android || true
          npx cap sync android
      - name: Configure SDK 24, Version 1.1 (2), and v1+v2 Signing
        run: |
          node -e '
            const fs = require("node:fs");
            const path = require("node:path");
            for (const vf of ["android/variables.gradle", "android/build.gradle"]) {
              if (fs.existsSync(vf)) {
                let c = fs.readFileSync(vf, "utf8");
                c = c.replace(/minSdkVersion\\s*=\\s*\\d+/g, "minSdkVersion = 24");
                c = c.replace(/minSdkVersion\\s*:\\s*\\d+/g, "minSdkVersion: 24");
                fs.writeFileSync(vf, c);
              }
            }
            const bgPath = path.join("android", "app", "build.gradle");
            if (fs.existsSync(bgPath)) {
              let bg = fs.readFileSync(bgPath, "utf8");
              bg = bg.replace(/namespace\\s+["\\x27][^"\\x27]+["\\x27]/, "namespace \\"edu.primestudy.class10.v2\\"");
              bg = bg.replace(/applicationId\\s+["\\x27][^"\\x27]+["\\x27]/, "applicationId \\"edu.primestudy.class10.v2\\"");
              bg = bg.replace(/minSdkVersion\\s+\\S+/g, "minSdkVersion 24");
              bg = bg.replace(/\\bversionCode\\s+\\d+/, "versionCode 2");
              bg = bg.replace(/\\bversionName\\s+["\\x27][^"\\x27]*["\\x27]/, "versionName \\"1.1\\"");
              const sc = "    signingConfigs {\\n        debug {\\n            storeFile file(System.getProperty(\\"user.home\\") + \\"/.android/debug.keystore\\")\\n            storePassword \\"android\\"\\n            keyAlias \\"androiddebugkey\\"\\n            keyPassword \\"android\\"\\n            v1SigningEnabled true\\n            v2SigningEnabled true\\n        }\\n    }";
              if (bg.includes("signingConfigs")) {
                bg = bg.replace(/signingConfigs\\s*\\{[\\s\\S]*?\\n    \\}/, sc.trimStart());
              } else {
                bg = bg.replace(/buildTypes\\s*\\{/, sc + "\\n    buildTypes {");
              }
              if (!/buildTypes\\s*\\{[\\s\\S]*?\\bdebug\\s*\\{/.test(bg)) {
                bg = bg.replace(/buildTypes\\s*\\{/, "buildTypes {\\n        debug {\\n            signingConfig signingConfigs.debug\\n        }");
              }
              fs.writeFileSync(bgPath, bg);
            }
          '
          mkdir -p "\$HOME/.android"
          if [ ! -f "\$HOME/.android/debug.keystore" ]; then
            "\${JAVA_HOME}/bin/keytool" -genkey -v -keystore "\$HOME/.android/debug.keystore" -storepass android -alias androiddebugkey -keypass android -dname "CN=Android Debug,O=Android,C=US" -keyalg RSA -keysize 2048 -validity 10000
          fi
      - name: Build Debug APK
        run: |
          cd android
          chmod +x gradlew
          ./gradlew :app:assembleDebug --stacktrace --no-daemon
          BUILD_TOOLS_DIR=\$(ls -d "\$ANDROID_HOME"/build-tools/* 2>/dev/null | sort -V | tail -n 1 || true)
          if [ -n "\$BUILD_TOOLS_DIR" ] && [ -x "\$BUILD_TOOLS_DIR/apksigner" ]; then
            "\$BUILD_TOOLS_DIR/apksigner" verify --verbose --print-certs app/build/outputs/apk/debug/app-debug.apk
          fi
      - name: Upload debug APK artifact
        uses: actions/upload-artifact@v4
        with:
          name: app-debug-apk
          path: android/app/build/outputs/apk/debug/app-debug.apk
          if-no-files-found: error
      - name: Publish APK to GitHub Releases
        id: publish_release
        continue-on-error: true
        env:
          GH_TOKEN: \${{ github.token }}
        run: |
          TAG="debug-apk-build-\${GITHUB_RUN_NUMBER}-\${GITHUB_RUN_ATTEMPT}"
          gh release create "\$TAG" android/app/build/outputs/apk/debug/app-debug.apk \\
            --title "Debug APK Build #\${GITHUB_RUN_NUMBER}" \\
            --notes "Automatically generated Prime Study debug APK for testing." \\
            --target "\${GITHUB_SHA}" \\
            --latest
`;

    const readmeMd = `# Prime Study — Android APK Build Instructions

Because AI Studio runs in a web container without the Android SDK / Gradle installed, use either of these two methods to generate your installable \`.apk\` file in minutes:

## Option 1: Zero-Code Online APK Builder (Fastest, 1 Minute)
1. Open **https://www.pwabuilder.com/** in your browser.
2. Paste your live Prime Study URL:
   \`${appUrl}\`
3. Click **Start** -> **Package for Stores** -> **Android** -> **Generate Package**.
4. Download the generated \`.zip\`, extract it, and install the included signed \`.apk\` directly on any Android device.

## Option 2: Automated Cloud APK Build via GitHub Actions (No Android Studio Needed)
1. Create a new GitHub repository and upload the files from this ZIP.
2. Open the **Actions** tab on GitHub and run **Build Prime Study Android APK**.
3. Download **Prime-Study-Class10-APK** (\`app-debug.apk\`) from the workflow artifacts.

## Option 3: Local Build with Android Studio
\`\`\`bash
npm install
npx cap add android
npx cap sync android
cd android && ./gradlew assembleDebug
\`\`\`
The compiled APK will be output at:
\`android/app/build/outputs/apk/debug/app-debug.apk\`
`;

    const entries: ZipEntryInput[] = [
      { name: 'package.json', content: packageJson },
      { name: 'capacitor.config.json', content: capacitorConfig },
      { name: 'www/index.html', content: fallbackIndexHtml },
      { name: 'www/manifest.webmanifest', content: fallbackManifest },
      { name: '.github/workflows/build-apk.yml', content: workflowYaml },
      { name: 'BUILD_APK.md', content: readmeMd },
    ];

    const iconPath = path.resolve(process.cwd(), 'public', 'pwa-512x512.png');
    if (fs.existsSync(iconPath)) {
      const iconBuf = fs.readFileSync(iconPath);
      entries.push({ name: 'assets/icon.png', content: iconBuf });
      entries.push({ name: 'www/pwa-512x512.png', content: iconBuf });
    }
    const icon192Path = path.resolve(process.cwd(), 'public', 'pwa-192x192.png');
    if (fs.existsSync(icon192Path)) {
      entries.push({ name: 'www/pwa-192x192.png', content: fs.readFileSync(icon192Path) });
    }
    const iconMaskablePath = path.resolve(process.cwd(), 'public', 'pwa-maskable-512x512.png');
    if (fs.existsSync(iconMaskablePath)) {
      entries.push({ name: 'www/pwa-maskable-512x512.png', content: fs.readFileSync(iconMaskablePath) });
    }

    const zipBuf = createZipBuffer(entries);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="prime-study-android-apk-builder.zip"');
    res.send(zipBuf);
  });

  const httpServer = http.createServer(app);
  const distPath = path.resolve(process.cwd(), 'dist');
  const distIndexExists = fs.existsSync(path.resolve(distPath, 'index.html'));
  const runningDevCli =
    process.env.npm_lifecycle_event === 'dev' ||
    process.execArgv.some((arg) => arg.includes('tsx')) ||
    process.argv.some((arg) => arg.includes('tsx'));
  const isProd = process.env.NODE_ENV === 'production' || (!runningDevCli && distIndexExists);

  // Ensure Web App Manifest serves with canonical MIME types
  app.get('/manifest.webmanifest', (_req, res, next) => {
    const prodManifest = path.resolve(distPath, 'manifest.webmanifest');
    const publicManifest = path.resolve(process.cwd(), 'public', 'manifest.webmanifest');
    const target = fs.existsSync(prodManifest) && isProd ? prodManifest : publicManifest;
    if (fs.existsSync(target)) {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      return res.sendFile(target);
    }
    next();
  });

  app.get('/manifest.json', (_req, res, next) => {
    const prodManifest = path.resolve(distPath, 'manifest.json');
    const publicManifest = path.resolve(process.cwd(), 'public', 'manifest.json');
    const target = fs.existsSync(prodManifest) && isProd ? prodManifest : publicManifest;
    if (fs.existsSync(target)) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      return res.sendFile(target);
    }
    next();
  });

  // Ensure push Service Worker script never serves stale browser caches
  app.get('/sw-push.js', (_req, res, next) => {
    const prodSwPush = path.resolve(distPath, 'sw-push.js');
    const publicSwPush = path.resolve(process.cwd(), 'public', 'sw-push.js');
    const target = fs.existsSync(prodSwPush) && isProd ? prodSwPush : publicSwPush;
    if (fs.existsSync(target)) {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Service-Worker-Allowed', '/');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      return res.sendFile(target);
    }
    next();
  });

  // ==================== VITE / STATIC SERVING ====================
  if (!isProd && fs.existsSync(path.resolve(process.cwd(), 'src'))) {
    // Clean up any stale vite-plugin-pwa dev-dist artifacts so raw index.html is never precached in dev
    const devDistDir = path.resolve(process.cwd(), 'dev-dist');
    if (fs.existsSync(devDistDir)) {
      fs.rmSync(devDistDir, { recursive: true, force: true });
    }
    // Serve a safe push-only cleanup SW on /dev-sw.js and /sw.js in dev mode so any browser
    // with an older Workbox dev SW upgrades immediately and clears stale index.html caches.
    app.get(/^\/(dev-sw\.js|sw\.js)$/, (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Service-Worker-Allowed', '/');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.send(`
importScripts('/sw-push.js');
self.addEventListener('install', () => {
  self.skipWaiting();
});
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    const staleKeys = keys.filter(
      (k) => k.includes('workbox') || k.includes('precache') || k.includes('vite-pwa')
    );
    await Promise.all(staleKeys.map((k) => caches.delete(k)));
    await self.clients.claim();
    if (staleKeys.length > 0) {
      const winClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      await Promise.all(
        winClients.map((c) =>
          typeof c.navigate === 'function' ? c.navigate(c.url).catch(() => {}) : Promise.resolve()
        )
      );
    }
  })());
});
`.trim());
    });
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
        ...(process.env.DISABLE_HMR === 'true' ? {} : { ws: { server: httpServer } }),
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (distIndexExists) {
    app.get('/sw.js', (_req, res, next) => {
      const swPath = path.resolve(distPath, 'sw.js');
      if (fs.existsSync(swPath)) {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Service-Worker-Allowed', '/');
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        return res.sendFile(swPath);
      }
      next();
    });
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API endpoint not found.' });
        return;
      }
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  } else {
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API endpoint not found.' });
        return;
      }
      res.status(503).send('Prime Study build artifacts are missing. Run npm run build.');
    });
  }

  app.use((err: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('Unhandled request error:', err);
    if (res.headersSent) return;
    if (req.path.startsWith('/api/')) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Internal server error.' });
      return;
    }
    res.status(500).send('Internal Server Error');
  });

  const PORT = Number(process.env.PORT) || 3000;
  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    console.error('HTTP server error:', err);
    if (err?.code === 'EADDRINUSE' || err?.code === 'EACCES') {
      process.exit(1);
    }
  });
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Prime Study server listening on http://0.0.0.0:${PORT}`);
    // Hydrate SQLite from Supabase cloud after socket is listening so Cloud Run startup probe never waits
    setImmediate(() => {
      syncAllStudentsWithSupabase(false)
        .catch((syncErr) => {
          console.warn('Initial background Supabase sync warning:', syncErr);
        })
        .finally(() => {
          syncDistUiBundleToSupabaseIfChanged({
            cloudPasscode: getServerCloudAdminPasscode(),
            rebuildIfStale: false,
          }).catch((uiErr) => {
            console.warn('Background UI bundle sync skipped:', uiErr);
          });
        });
    });
  });

  let shuttingDown = false;
  const gracefulShutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, shutting down Prime Study server...`);
    const forceTimer = setTimeout(() => {
      closeDatabase();
      process.exit(0);
    }, 4000);
    forceTimer.unref();
    httpServer.close(() => {
      clearTimeout(forceTimer);
      closeDatabase();
      process.exit(0);
    });
  };
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
}

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('Uncaught exception:', err);
});

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
