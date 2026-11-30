import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { db, UPLOADS_DIR, generateId, nextStudentCode } from './server/db.ts';
import {
  buildValidPdfBuffer,
  clearSessionCookie,
  extractSession,
  hashPassword,
  isValidHttpOrLocalUrl,
  normalizeMobile,
  resolveSafeUploadPath,
  setSessionCookie,
  signSessionToken,
  verifyCsrfIfCookieAuth,
  verifyPassword,
} from './server/security.ts';
import { createZipBuffer, type ZipEntryInput } from './server/zip.ts';
import {
  deleteBatchEntity,
  invalidateBatchPullCache,
  pullBatchContent,
  uploadBatchFile,
  upsertBatchEntity,
  verifyBatchAdminPasscode,
  type BatchEntityType,
} from './src/lib/supabaseBatch.ts';
import { fetchUserProfileFromSupabase, syncUserProfileToSupabase } from './src/lib/supabaseClient.ts';

let activeCloudAdminPasscode = process.env.ADMIN_PASSCODE?.trim() || '';
let inflightSqliteSync: Promise<void> | null = null;

function getServerCloudAdminPasscode(): string {
  return process.env.ADMIN_PASSCODE?.trim() || activeCloudAdminPasscode;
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

function normalizePriceLabel(value: unknown): string {
  const s = String(value ?? '').trim();
  if (!s || /free/i.test(s) || /^included$/i.test(s)) {
    return 'Purchase';
  }
  return s;
}

interface StudentActivitySnapshot {
  student: {
    id: string;
    student_code: string;
    full_name: string;
    mobile: string;
    email: string;
    class_name: string;
    batch_name: string;
    is_active: number;
    batch_unlocked?: number;
    active_session_token?: string;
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
  syncedAt: string;
}

function buildStudentActivitySnapshot(userId: string): StudentActivitySnapshot | null {
  const user = db
    .prepare(
      `SELECT id, student_code, full_name, mobile, email, class_name, batch_name, is_active, batch_unlocked, active_session_token, created_at
       FROM users WHERE id = ? AND role = 'student'`
    )
    .get(userId) as StudentActivitySnapshot['student'] | undefined;
  if (!user) return null;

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
        ta.score, ta.total_marks, ta.correct_count, ta.wrong_count, ta.time_taken_seconds, ta.submitted_at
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

  return {
    student: {
      ...user,
      batch_name: normalizeBrandText(user.batch_name || 'Prime Study'),
    },
    watchedLectures,
    testAttempts,
    completedDpps,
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
    role: 'student',
    class_name: snapshot.student.class_name,
    batch_name: snapshot.student.batch_name,
    batch_unlocked: snapshot.student.batch_unlocked === 1,
    active_session_token: snapshot.student.active_session_token || '',
    updated_at: snapshot.syncedAt,
  }).catch(() => false);

  const passcode = getServerCloudAdminPasscode();
  if (!passcode) return false;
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

function mergeRemoteStudentSnapshotIntoSqlite(snapshot: StudentActivitySnapshot): void {
  if (!snapshot?.student?.id || !snapshot?.student?.mobile) return;
  const st = snapshot.student;
  const nowIso = new Date().toISOString();

  const existingById = db
    .prepare('SELECT id, updated_at, batch_unlocked, active_session_token FROM users WHERE id = ?')
    .get(st.id) as
    | { id: string; updated_at: string; batch_unlocked: number; active_session_token: string }
    | undefined;
  const existingByMobile = db
    .prepare("SELECT id, updated_at, batch_unlocked, active_session_token FROM users WHERE mobile = ? AND role = 'student'")
    .get(st.mobile) as
    | { id: string; updated_at: string; batch_unlocked: number; active_session_token: string }
    | undefined;

  const existingRecord = existingById || existingByMobile;
  const targetUserId = existingRecord?.id || st.id;

  if (!existingRecord) {
    db.prepare(`
      INSERT INTO users (id, student_code, full_name, mobile, email, password_hash, role, avatar_url, class_name, batch_name, is_active, batch_unlocked, active_session_token, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'student', '', ?, ?, ?, ?, ?, ?, ?)
    `).run(
      targetUserId,
      st.student_code || nextStudentCode(),
      st.full_name || `Student ${st.mobile.slice(-4)}`,
      st.mobile,
      st.email || '',
      hashPassword(crypto.randomBytes(16).toString('hex')),
      st.class_name || '10th',
      normalizeBrandText(st.batch_name || 'Prime Study'),
      st.is_active === 0 ? 0 : 1,
      st.batch_unlocked === 1 ? 1 : 0,
      st.active_session_token || '',
      st.created_at || nowIso,
      snapshot.syncedAt || nowIso
    );
  } else {
    const nextUnlocked = existingRecord.batch_unlocked === 1 || st.batch_unlocked === 1 ? 1 : 0;
    const remoteNewer = Boolean(snapshot.syncedAt && snapshot.syncedAt > (existingRecord.updated_at || ''));
    const nextSessionToken =
      remoteNewer && st.active_session_token ? st.active_session_token : existingRecord.active_session_token || '';
    if (nextUnlocked !== existingRecord.batch_unlocked || nextSessionToken !== existingRecord.active_session_token) {
      db.prepare('UPDATE users SET batch_unlocked = ?, active_session_token = ?, updated_at = ? WHERE id = ?').run(
        nextUnlocked,
        nextSessionToken,
        remoteNewer ? snapshot.syncedAt : existingRecord.updated_at,
        targetUserId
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
        VALUES (?, ?, ?, '{}', ?, ?, ?, ?, ?, ?)
      `).run(
        att.id,
        att.test_id,
        targetUserId,
        Number(att.score || 0),
        Number(att.total_marks || 0),
        Number(att.correct_count || 0),
        Number(att.wrong_count || 0),
        Number(att.time_taken_seconds || 0),
        att.submitted_at || nowIso
      );
    }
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
    const cloud = await pullBatchContent(true);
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

    const passcode = getServerCloudAdminPasscode();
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
  if (inflightSqliteSync && !forceRefresh) {
    return inflightSqliteSync;
  }

  const runSync = async () => {
    const cloud = await pullBatchContent(forceRefresh);
    db.exec('BEGIN');
    try {
      db.exec('DELETE FROM courses;');
      const upsertCourse = db.prepare(`
        INSERT OR REPLACE INTO courses (id, title, class_name, academic_session, description, banner_url, logo_url, price_label, is_active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const c of cloud.courses) {
        upsertCourse.run(
          String(c.id),
          normalizeCourseTitle(c.title, c.id),
          String(c.class_name || '10th'),
          String(c.academic_session || ''),
          String(c.description || ''),
          normalizeCourseBanner(c.banner_url),
          String(c.logo_url || ''),
          normalizePriceLabel(c.price_label),
          c.is_active === false || c.is_active === 0 ? 0 : 1,
          String(c.created_at || new Date().toISOString()),
          String(c.updated_at || c.created_at || new Date().toISOString())
        );
      }

      db.exec('DELETE FROM study_materials;');
      const upsertMaterial = db.prepare(`
        INSERT OR REPLACE INTO study_materials (id, course_id, category, subject, title, description, teacher_name, file_url, video_url, thumbnail_url, duration_seconds, file_size_label, chapter_number, content_body, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const m of cloud.materials) {
        upsertMaterial.run(
          String(m.id),
          String(m.course_id || ''),
          String(m.category || 'notes'),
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
          String(m.created_at || new Date().toISOString())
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
        INSERT OR REPLACE INTO tests (id, course_id, title, subject, description, duration_minutes, total_marks, scheduled_date, questions_json, is_published, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const t of cloud.tests) {
        const qJson = typeof t.questions_json === 'string' ? t.questions_json : JSON.stringify(t.questions_json || []);
        upsertTest.run(
          String(t.id),
          String(t.course_id || ''),
          normalizeBrandText(t.title || ''),
          String(t.subject || ''),
          normalizeBrandText(t.description || ''),
          Number(t.duration_minutes || 30),
          Number(t.total_marks || 0),
          String(t.scheduled_date || ''),
          qJson,
          t.is_published === false || t.is_published === 0 ? 0 : 1,
          String(t.created_at || new Date().toISOString())
        );
      }

      db.exec('DELETE FROM notifications WHERE user_id IS NULL;');
      const broadcastNotifs = cloud.notifications.filter(
        (n) => !n.user_id && n.type !== 'student_activity_sync'
      );
      const upsertNotif = db.prepare(`
        INSERT OR REPLACE INTO notifications (id, user_id, type, title, message, target_screen, target_id, created_at)
        VALUES (?, NULL, ?, ?, ?, ?, ?, ?)
      `);
      for (const n of broadcastNotifs) {
        upsertNotif.run(
          String(n.id),
          String(n.type || 'announcement'),
          normalizeBrandText(n.title || ''),
          normalizeBrandText(n.message || ''),
          String(n.target_screen || 'home'),
          String(n.target_id || ''),
          String(n.created_at || new Date().toISOString())
        );
      }

      db.exec('COMMIT');
    } catch (txErr) {
      db.exec('ROLLBACK');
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

function sanitizeUser(row: AuthenticatedRequest['authUser']) {
  if (!row) return null;
  return {
    id: row.id,
    studentCode: row.student_code,
    fullName: row.full_name,
    mobile: row.mobile,
    email: row.email || '',
    role: row.role,
    avatarUrl: row.avatar_url || '',
    className: row.class_name,
    batchName: row.batch_name,
    isActive: row.is_active === 1,
    batchUnlocked: row.role === 'admin' || row.batch_unlocked === 1,
    activeSessionToken: row.active_session_token || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function isUserBatchUnlocked(user: AuthenticatedRequest['authUser'] | undefined): boolean {
  if (!user) return false;
  return user.role === 'admin' || user.batch_unlocked === 1;
}

function requireAuth(req: AuthenticatedRequest, res: express.Response, next: express.NextFunction): void {
  const session = extractSession(req);
  if (!session) {
    res.status(401).json({ error: 'Authentication required. Please log in.' });
    return;
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(session.userId) as
    | AuthenticatedRequest['authUser']
    | undefined;
  if (!user || user.is_active !== 1) {
    clearSessionCookie(res);
    res.status(401).json({ error: 'Account unavailable or disabled.' });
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

function requireBatchUnlocked(req: AuthenticatedRequest, res: express.Response, next: express.NextFunction): void {
  if (!isUserBatchUnlocked(req.authUser)) {
    res.status(403).json({
      error: 'Batch access is locked. Please enter your Access Key to unlock study resources.',
      code: 'BATCH_LOCKED',
    });
    return;
  }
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

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '60mb' }));
  app.use('/api', verifyCsrfIfCookieAuth);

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
    if (!['signup', 'login', 'reset', 'change_mobile'].includes(purpose)) {
      res.status(400).json({ error: 'Invalid OTP purpose.' });
      return;
    }

    const existingUser = db.prepare('SELECT id FROM users WHERE mobile = ?').get(mobile) as { id: string } | undefined;
    if (purpose === 'signup' && existingUser) {
      res.status(409).json({ error: 'This mobile number is already registered. Please log in.' });
      return;
    }
    if (purpose === 'reset' && !existingUser) {
      res.status(404).json({ error: 'No student account found with this mobile number.' });
      return;
    }
    if (purpose === 'change_mobile' && existingUser) {
      res.status(409).json({ error: 'This mobile number is already linked to another account.' });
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

    const existing = db.prepare('SELECT id FROM users WHERE mobile = ?').get(mobile);
    if (existing) {
      res.status(409).json({ error: 'Mobile number already registered.' });
      return;
    }

    const otpCheck = await verifyAndConsumeOtp(mobile, 'signup', otp, sessionId);
    if (!otpCheck.ok) {
      res.status(400).json({ error: otpCheck.error });
      return;
    }

    const userId = generateId('stu');
    const studentCode = nextStudentCode();
    const nowIso = new Date().toISOString();
    const passwordHash = hashPassword(password);
    const deviceSessionToken = crypto.randomUUID();

    db.prepare(`
      INSERT INTO users (id, student_code, full_name, mobile, email, password_hash, role, avatar_url, class_name, batch_name, is_active, batch_unlocked, active_session_token, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'student', '', '10th', 'Prime Study', 1, 0, ?, ?, ?)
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

    syncSingleStudentToSupabase(userId).catch(() => {});

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as AuthenticatedRequest['authUser'];
    const token = signSessionToken({ userId, role: 'student', sessionToken: deviceSessionToken });
    setSessionCookie(res, token);
    res.status(201).json({ user: sanitizeUser(user), token, sessionToken: deviceSessionToken });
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

    if (mode === 'otp') {
      const otpCheck = await verifyAndConsumeOtp(mobile, 'login', otp, sessionId);
      if (!otpCheck.ok) {
        res.status(401).json({ error: otpCheck.error });
        return;
      }
      if (!user) {
        const userId = generateId('stu');
        const studentCode = nextStudentCode();
        const nowIso = new Date().toISOString();
        const fullName = `Student ${mobile.slice(-4)}`;
        const passwordHash = hashPassword(crypto.randomBytes(16).toString('hex'));

        db.prepare(`
          INSERT INTO users (id, student_code, full_name, mobile, email, password_hash, role, avatar_url, class_name, batch_name, is_active, batch_unlocked, active_session_token, created_at, updated_at)
          VALUES (?, ?, ?, ?, '', ?, 'student', '', '10th', 'Prime Study', 1, 0, '', ?, ?)
        `).run(userId, studentCode, fullName, mobile, passwordHash, nowIso, nowIso);

        user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as AuthenticatedRequest['authUser'] & {
          password_hash: string;
        };
      } else if (user.is_active !== 1) {
        res.status(403).json({ error: 'Your account has been suspended by an administrator.' });
        return;
      }
    } else {
      if (!user) {
        res.status(401).json({ error: 'No account found for this mobile number.' });
        return;
      }
      if (user.is_active !== 1) {
        res.status(403).json({ error: 'Your account has been suspended by an administrator.' });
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
      syncSingleStudentToSupabase(refreshedUser.id).catch(() => {});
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
    const user = db.prepare('SELECT id FROM users WHERE mobile = ?').get(mobile) as { id: string } | undefined;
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

  app.post('/api/auth/logout', (_req, res) => {
    clearSessionCookie(res);
    res.json({ success: true });
  });

  app.get('/api/auth/me', requireAuth, async (req: AuthenticatedRequest, res) => {
    const current = req.authUser!;
    if (current.role === 'student') {
      const remoteProfile = await fetchUserProfileFromSupabase(current.id, current.mobile).catch(() => null);
      if (remoteProfile) {
        if (remoteProfile.batch_unlocked && current.batch_unlocked !== 1) {
          db.prepare('UPDATE users SET batch_unlocked = 1 WHERE id = ?').run(current.id);
        }
        if (
          remoteProfile.active_session_token &&
          req.sessionToken &&
          remoteProfile.active_session_token !== req.sessionToken &&
          (!remoteProfile.updated_at || remoteProfile.updated_at >= current.updated_at)
        ) {
          db.prepare('UPDATE users SET active_session_token = ?, updated_at = ? WHERE id = ?').run(
            remoteProfile.active_session_token,
            remoteProfile.updated_at || new Date().toISOString(),
            current.id
          );
          clearSessionCookie(res);
          res.status(401).json({
            error: 'You have been logged out because your account was signed in on another device.',
            code: 'SESSION_REPLACED',
          });
          return;
        }
      }
    }
    const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(current.id) as AuthenticatedRequest['authUser'];
    res.json({ user: sanitizeUser(fresh) });
  });

  app.get('/api/auth/session-check', requireAuth, async (req: AuthenticatedRequest, res) => {
    const current = req.authUser!;
    if (current.role === 'student') {
      const remoteProfile = await fetchUserProfileFromSupabase(current.id, current.mobile).catch(() => null);
      if (remoteProfile) {
        if (remoteProfile.batch_unlocked && current.batch_unlocked !== 1) {
          db.prepare('UPDATE users SET batch_unlocked = 1 WHERE id = ?').run(current.id);
        }
        if (
          remoteProfile.active_session_token &&
          req.sessionToken &&
          remoteProfile.active_session_token !== req.sessionToken &&
          (!remoteProfile.updated_at || remoteProfile.updated_at >= current.updated_at)
        ) {
          db.prepare('UPDATE users SET active_session_token = ?, updated_at = ? WHERE id = ?').run(
            remoteProfile.active_session_token,
            remoteProfile.updated_at || new Date().toISOString(),
            current.id
          );
          clearSessionCookie(res);
          res.status(401).json({
            error: 'You have been logged out because your account was signed in on another device.',
            code: 'SESSION_REPLACED',
          });
          return;
        }
      }
    }
    const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(current.id) as AuthenticatedRequest['authUser'];
    res.json({ ok: true, user: sanitizeUser(fresh) });
  });

  app.post('/api/batch/unlock', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const accessKey = String(req.body?.accessKey || '').trim();
    const expectedKey = process.env.BATCH_ACCESS_KEY?.trim() || 'PRIMESTUDY999+';

    if (!accessKey || accessKey !== expectedKey) {
      res.status(400).json({ error: 'Invalid Access Key. Please check your key and try again.' });
      return;
    }

    const nowIso = new Date().toISOString();
    db.prepare('UPDATE users SET batch_unlocked = 1, updated_at = ? WHERE id = ?').run(nowIso, user.id);

    const firstCourse = db.prepare('SELECT id FROM courses WHERE is_active = 1 ORDER BY created_at ASC LIMIT 1').get() as
      | { id: string }
      | undefined;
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

    await syncSingleStudentToSupabase(user.id).catch(() => {});

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as AuthenticatedRequest['authUser'];
    res.json({ success: true, user: sanitizeUser(updated) });
  });

  // ==================== PROFILE ROUTES ====================
  app.put('/api/profile', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const fullName = req.body?.fullName !== undefined ? String(req.body.fullName).trim() : user.full_name;
    const email = req.body?.email !== undefined ? String(req.body.email).trim().slice(0, 120) : user.email;
    let avatarUrl = req.body?.avatarUrl !== undefined ? String(req.body.avatarUrl).trim() : user.avatar_url;
    const newMobileRaw = req.body?.newMobile;
    const mobileOtp = req.body?.otp;
    const sessionId = req.body?.sessionId;

    if (fullName.length < 2 || fullName.length > 80) {
      res.status(400).json({ error: 'Full name must be between 2 and 80 characters.' });
      return;
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }

    // Handle uploaded base64 avatar image safely
    if (avatarUrl.startsWith('data:image/')) {
      const match = avatarUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
      if (!match) {
        res.status(400).json({ error: 'Unsupported avatar image format.' });
        return;
      }
      const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
      const buffer = Buffer.from(match[2], 'base64');
      if (buffer.length > 3 * 1024 * 1024) {
        res.status(400).json({ error: 'Avatar image must be under 3 MB.' });
        return;
      }
      const filename = `avatar_${user.id}_${Date.now()}.${ext}`;
      const target = resolveSafeUploadPath(UPLOADS_DIR, filename);
      if (!target) {
        res.status(400).json({ error: 'Invalid upload filename.' });
        return;
      }
      fs.writeFileSync(target, buffer);
      avatarUrl = `/api/files/upload/${filename}`;
    } else if (avatarUrl && !isValidHttpOrLocalUrl(avatarUrl)) {
      res.status(400).json({ error: 'Invalid avatar URL.' });
      return;
    }

    let finalMobile = user.mobile;
    if (newMobileRaw && String(newMobileRaw).trim() !== '' && normalizeMobile(String(newMobileRaw)) !== user.mobile) {
      const normalized = normalizeMobile(String(newMobileRaw));
      if (!normalized) {
        res.status(400).json({ error: 'Invalid new mobile number.' });
        return;
      }
      const taken = db.prepare('SELECT id FROM users WHERE mobile = ? AND id != ?').get(normalized, user.id);
      if (taken) {
        res.status(409).json({ error: 'Mobile number is already in use.' });
        return;
      }
      const otpCheck = await verifyAndConsumeOtp(normalized, 'change_mobile', mobileOtp, sessionId);
      if (!otpCheck.ok) {
        res.status(400).json({ error: otpCheck.error });
        return;
      }
      finalMobile = normalized;
    }

    const nowIso = new Date().toISOString();
    db.prepare(`
      UPDATE users SET full_name = ?, email = ?, avatar_url = ?, mobile = ?, updated_at = ? WHERE id = ?
    `).run(fullName, email, avatarUrl, finalMobile, nowIso, user.id);

    if (user.role === 'student') {
      syncSingleStudentToSupabase(user.id).catch(() => {});
    }

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as AuthenticatedRequest['authUser'];
    res.json({ user: sanitizeUser(updated) });
  });

  app.get('/api/profile/purchases', requireAuth, (req: AuthenticatedRequest, res) => {
    const rows = db
      .prepare(
        `SELECT p.*, c.title as course_title, c.class_name, c.academic_session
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
  app.get('/api/courses', requireAuth, async (_req, res) => {
    try {
      await syncBatchContentToSqlite();
      const courses = db.prepare('SELECT * FROM courses WHERE is_active = 1 ORDER BY created_at ASC').all();
      res.json({ courses });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load courses.' });
    }
  });

  app.get('/api/materials', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      if (!isUserBatchUnlocked(req.authUser)) {
        res.json({ materials: [], locked: true });
        return;
      }
      await syncBatchContentToSqlite();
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
      sql += ' ORDER BY m.chapter_number ASC, m.created_at DESC';

      const materials = db.prepare(sql).all(...params);
      res.json({ materials });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load materials.' });
    }
  });

  app.get('/api/materials/:id', requireAuth, requireBatchUnlocked, async (req: AuthenticatedRequest, res) => {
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
        .get(req.authUser!.id, req.authUser!.id, req.params.id);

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
          .get(req.authUser!.id, req.authUser!.id, req.params.id);
      }

      if (!mat) {
        res.status(404).json({ error: 'Study material not found.' });
        return;
      }
      res.json({ material: mat });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load material.' });
    }
  });

  // Serve safe uploaded files with proper MIME types and byte-range support
  app.get('/api/files/upload/:filename', (req, res) => {
    const safePath = resolveSafeUploadPath(UPLOADS_DIR, req.params.filename);
    if (!safePath || !fs.existsSync(safePath)) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    const ext = path.extname(safePath).toLowerCase();
    const mimeByExt: Record<string, string> = {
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
    };
    if (mimeByExt[ext]) {
      res.type(mimeByExt[ext]);
    }
    res.setHeader('Accept-Ranges', 'bytes');
    res.sendFile(safePath);
  });

  // Serve real generated PDF for any study material
  app.get('/api/files/pdf/:id', requireAuth, requireBatchUnlocked, (req, res) => {
    const mat = db.prepare('SELECT * FROM study_materials WHERE id = ?').get(req.params.id) as
      | {
          id: string;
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

    // If an actual uploaded PDF exists in /api/files/upload/, stream that file
    if (mat.file_url.startsWith('/api/files/upload/')) {
      const filename = mat.file_url.replace('/api/files/upload/', '');
      const safePath = resolveSafeUploadPath(UPLOADS_DIR, filename);
      if (safePath && fs.existsSync(safePath)) {
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="${mat.id}.pdf"`);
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
    res.setHeader(
      'Content-Disposition',
      `${download ? 'attachment' : 'inline'}; filename="${mat.title.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48)}.pdf"`
    );
    res.send(pdfBuf);
  });

  // ==================== TESTS (SINGLE UNIFIED SYSTEM) ====================
  app.get('/api/tests', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      if (!isUserBatchUnlocked(req.authUser)) {
        res.json({ tests: [], locked: true });
        return;
      }
      await syncBatchContentToSqlite();
      const rows = db
        .prepare(
          `SELECT t.*,
            (SELECT score FROM test_attempts ta WHERE ta.test_id = t.id AND ta.user_id = ? ORDER BY ta.submitted_at DESC LIMIT 1) as latest_score,
            (SELECT submitted_at FROM test_attempts ta WHERE ta.test_id = t.id AND ta.user_id = ? ORDER BY ta.submitted_at DESC LIMIT 1) as last_attempted_at,
            (SELECT COUNT(*) FROM test_attempts ta WHERE ta.test_id = t.id AND ta.user_id = ?) as attempt_count
           FROM tests t
           WHERE t.is_published = 1
           ORDER BY t.scheduled_date ASC, t.created_at DESC`
        )
        .all(req.authUser!.id, req.authUser!.id, req.authUser!.id) as Array<{
        id: string;
        title: string;
        subject: string;
        description: string;
        duration_minutes: number;
        total_marks: number;
        scheduled_date: string;
        questions_json: string;
        latest_score: number | null;
        last_attempted_at: string | null;
        attempt_count: number;
      }>;

      const tests = rows.map((t) => {
        let questionCount = 0;
        try {
          const parsed = JSON.parse(t.questions_json);
          questionCount = Array.isArray(parsed) ? parsed.length : 0;
        } catch {
          questionCount = 0;
        }
        return {
          id: t.id,
          title: t.title,
          subject: t.subject,
          description: t.description,
          duration_minutes: t.duration_minutes,
          total_marks: t.total_marks,
          scheduled_date: t.scheduled_date,
          question_count: questionCount,
          latest_score: t.latest_score,
          last_attempted_at: t.last_attempted_at,
          attempt_count: t.attempt_count,
        };
      });

      res.json({ tests });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load tests.' });
    }
  });

  app.get('/api/tests/:id', requireAuth, requireBatchUnlocked, async (req: AuthenticatedRequest, res) => {
    try {
      await syncBatchContentToSqlite();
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
          }
        | undefined;

      if (!row) {
        res.status(404).json({ error: 'Test not found.' });
        return;
      }

      const rawQuestions = JSON.parse(row.questions_json) as Array<{
        id: string;
        question: string;
        options: string[];
        correctIndex: number;
        marks: number;
        explanation?: string;
      }>;

      // Strip correctIndex for active student attempt unless admin
      const isAdmin = req.authUser?.role === 'admin';
      const questions = rawQuestions.map((q) => ({
        id: q.id,
        question: q.question,
        options: q.options,
        marks: q.marks,
        ...(isAdmin ? { correctIndex: q.correctIndex, explanation: q.explanation } : {}),
      }));

      const attempts = db
        .prepare('SELECT * FROM test_attempts WHERE test_id = ? AND user_id = ? ORDER BY submitted_at DESC')
        .all(row.id, req.authUser!.id);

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
          questions,
        },
        attempts,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load test.' });
    }
  });

  app.post('/api/tests/:id/submit', requireAuth, requireBatchUnlocked, (req: AuthenticatedRequest, res) => {
    const row = db.prepare('SELECT * FROM tests WHERE id = ?').get(req.params.id) as
      | {
          id: string;
          course_id: string;
          title: string;
          total_marks: number;
          questions_json: string;
        }
      | undefined;

    if (!row) {
      res.status(404).json({ error: 'Test not found.' });
      return;
    }

    const answers = (req.body?.answers || {}) as Record<string, number>;
    const timeTakenSeconds = Math.max(1, Math.min(18000, Number(req.body?.timeTakenSeconds || 0)));

    const questions = JSON.parse(row.questions_json) as Array<{
      id: string;
      question: string;
      options: string[];
      correctIndex: number;
      marks: number;
      explanation?: string;
    }>;

    let score = 0;
    let correctCount = 0;
    let wrongCount = 0;

    const breakdown = questions.map((q) => {
      const chosen = typeof answers[q.id] === 'number' ? answers[q.id] : -1;
      const isCorrect = chosen === q.correctIndex;
      if (chosen !== -1) {
        if (isCorrect) {
          score += q.marks;
          correctCount += 1;
        } else {
          wrongCount += 1;
        }
      }
      return {
        questionId: q.id,
        question: q.question,
        options: q.options,
        chosenIndex: chosen,
        correctIndex: q.correctIndex,
        isCorrect,
        marks: q.marks,
        explanation: q.explanation || '',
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
    const pct = row.total_marks > 0 ? (score / row.total_marks) * 100 : 0;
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
      syncSingleStudentToSupabase(req.authUser!.id).catch(() => {});
    }

    res.json({
      attempt: {
        id: attemptId,
        score,
        total_marks: row.total_marks,
        correct_count: correctCount,
        wrong_count: wrongCount,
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
      if (!isUserBatchUnlocked(req.authUser)) {
        res.json({ classes: [], locked: true });
        return;
      }
      await syncBatchContentToSqlite();
      const rows = db.prepare('SELECT * FROM live_classes ORDER BY scheduled_start ASC').all() as Array<{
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
      const classes = rows.map((row) => {
        const effStatus = getEffectiveLiveStatus(row);
        return {
          ...row,
          effective_status: effStatus,
          has_reminder: reminderSet.has(row.id),
          meeting_url: isAdmin || effStatus === 'live' ? row.meeting_url : '',
        };
      });

      res.json({ classes });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load live classes.' });
    }
  });

  app.post('/api/live-classes/:id/reminder', requireAuth, requireBatchUnlocked, (req: AuthenticatedRequest, res) => {
    const lc = db.prepare('SELECT id, title FROM live_classes WHERE id = ?').get(req.params.id) as
      | { id: string; title: string }
      | undefined;
    if (!lc) {
      res.status(404).json({ error: 'Live class not found.' });
      return;
    }

    const existing = db
      .prepare('SELECT id FROM live_class_reminders WHERE live_class_id = ? AND user_id = ?')
      .get(lc.id, req.authUser!.id) as { id: string } | undefined;

    if (existing) {
      db.prepare('DELETE FROM live_class_reminders WHERE id = ?').run(existing.id);
      res.json({ hasReminder: false });
      return;
    }

    const nowIso = new Date().toISOString();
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

    res.json({ hasReminder: true });
  });

  // ==================== PROGRESS & DOWNLOADS ====================
  app.get('/api/progress', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      if (!isUserBatchUnlocked(req.authUser)) {
        res.json({
          summary: {
            totalLectures: 0,
            completedLectures: 0,
            totalDpps: 0,
            completedDpps: 0,
            totalTests: 0,
            attemptedTests: 0,
            avgScorePercent: 0,
          },
          recentAttempts: [],
          continueLearning: [],
          locked: true,
        });
        return;
      }
      await syncBatchContentToSqlite();
      const userId = req.authUser!.id;
      const totalLecturesRow = db
        .prepare("SELECT COUNT(*) as cnt FROM study_materials WHERE category = 'lectures'")
        .get() as { cnt: number };
      const totalDppsRow = db
        .prepare("SELECT COUNT(*) as cnt FROM study_materials WHERE category = 'dpps'")
        .get() as { cnt: number };
      const totalTestsRow = db.prepare('SELECT COUNT(*) as cnt FROM tests WHERE is_published = 1').get() as {
        cnt: number;
      };

      const completedLecturesRow = db
        .prepare(
          `SELECT COUNT(*) as cnt FROM student_progress sp
           JOIN study_materials m ON m.id = sp.material_id
           WHERE sp.user_id = ? AND m.category = 'lectures' AND sp.completed = 1`
        )
        .get(userId) as { cnt: number };

      const completedDppsRow = db
        .prepare(
          `SELECT COUNT(*) as cnt FROM student_progress sp
           JOIN study_materials m ON m.id = sp.material_id
           WHERE sp.user_id = ? AND m.category = 'dpps' AND sp.dpp_completed = 1`
        )
        .get(userId) as { cnt: number };

      const attempts = db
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
      }>;

      const continueLearning = db
        .prepare(
          `SELECT m.*, sp.watched_seconds, sp.duration_seconds as tracked_duration, sp.completed, sp.last_accessed_at
           FROM student_progress sp
           JOIN study_materials m ON m.id = sp.material_id
           WHERE sp.user_id = ? AND m.category = 'lectures'
           ORDER BY sp.last_accessed_at DESC
           LIMIT 4`
        )
        .all(userId);

      const avgScorePercent =
        attempts.length > 0
          ? Math.round(
              attempts.reduce((acc, a) => acc + (a.total_marks > 0 ? (a.score / a.total_marks) * 100 : 0), 0) /
                attempts.length
            )
          : 0;

      res.json({
        summary: {
          totalLectures: totalLecturesRow.cnt,
          completedLectures: completedLecturesRow.cnt,
          totalDpps: totalDppsRow.cnt,
          completedDpps: completedDppsRow.cnt,
          totalTests: totalTestsRow.cnt,
          attemptedTests: new Set(attempts.map((a) => a.test_id)).size,
          avgScorePercent,
        },
        recentAttempts: attempts.slice(0, 5),
        continueLearning,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load learning progress.' });
    }
  });

  app.post('/api/progress/lecture', requireAuth, requireBatchUnlocked, (req: AuthenticatedRequest, res) => {
    const materialId = String(req.body?.materialId || '');
    const watchedSeconds = Math.max(0, Math.floor(Number(req.body?.watchedSeconds || 0)));
    const durationSeconds = Math.max(0, Math.floor(Number(req.body?.durationSeconds || 0)));
    const completed = Boolean(req.body?.completed);

    const mat = db.prepare('SELECT id FROM study_materials WHERE id = ?').get(materialId);
    if (!mat) {
      res.status(404).json({ error: 'Lecture not found.' });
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
      syncSingleStudentToSupabase(req.authUser!.id).catch(() => {});
    }

    res.json({ success: true });
  });

  app.post('/api/progress/dpp', requireAuth, requireBatchUnlocked, (req: AuthenticatedRequest, res) => {
    const materialId = String(req.body?.materialId || '');
    const completed = Boolean(req.body?.completed);

    const mat = db.prepare('SELECT id FROM study_materials WHERE id = ?').get(materialId);
    if (!mat) {
      res.status(404).json({ error: 'DPP not found.' });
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
      syncSingleStudentToSupabase(req.authUser!.id).catch(() => {});
    }

    res.json({ success: true, dppCompleted: completed });
  });

  app.get('/api/downloads', requireAuth, (req: AuthenticatedRequest, res) => {
    if (!isUserBatchUnlocked(req.authUser)) {
      res.json({ downloads: [], locked: true });
      return;
    }
    const rows = db
      .prepare(
        `SELECT d.downloaded_at, m.*
         FROM downloads d
         JOIN study_materials m ON m.id = d.material_id
         WHERE d.user_id = ?
         ORDER BY d.downloaded_at DESC`
      )
      .all(req.authUser!.id);
    res.json({ downloads: rows });
  });

  app.post('/api/downloads', requireAuth, requireBatchUnlocked, (req: AuthenticatedRequest, res) => {
    const materialId = String(req.body?.materialId || '');
    const mat = db.prepare('SELECT id FROM study_materials WHERE id = ?').get(materialId);
    if (!mat) {
      res.status(404).json({ error: 'Material not found.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const existing = db
      .prepare('SELECT id FROM downloads WHERE user_id = ? AND material_id = ?')
      .get(req.authUser!.id, materialId);
    if (!existing) {
      db.prepare('INSERT INTO downloads (id, user_id, material_id, downloaded_at) VALUES (?, ?, ?, ?)').run(
        generateId('dl'),
        req.authUser!.id,
        materialId,
        nowIso
      );
    }
    res.json({ success: true });
  });

  app.delete('/api/downloads/:materialId', requireAuth, (req: AuthenticatedRequest, res) => {
    db.prepare('DELETE FROM downloads WHERE user_id = ? AND material_id = ?').run(
      req.authUser!.id,
      req.params.materialId
    );
    res.json({ success: true });
  });

  // ==================== NOTIFICATIONS & SUPPORT ====================
  app.get('/api/notifications', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      await syncBatchContentToSqlite();
      const rows = db
        .prepare(
          `SELECT n.*,
            CASE WHEN nr.notification_id IS NOT NULL THEN 1 ELSE 0 END as is_read
           FROM notifications n
           LEFT JOIN notification_reads nr ON nr.notification_id = n.id AND nr.user_id = ?
           WHERE (n.user_id IS NULL OR n.user_id = ?) AND n.type != 'student_activity_sync'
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

  app.post('/api/notifications/:id/read', requireAuth, (req: AuthenticatedRequest, res) => {
    db.prepare(
      'INSERT OR IGNORE INTO notification_reads (notification_id, user_id, read_at) VALUES (?, ?, ?)'
    ).run(req.params.id, req.authUser!.id, new Date().toISOString());
    res.json({ success: true });
  });

  app.post('/api/notifications/read-all', requireAuth, (req: AuthenticatedRequest, res) => {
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
    res.json({ success: true });
  });

  app.get('/api/support', requireAuth, (req: AuthenticatedRequest, res) => {
    const tickets = db
      .prepare('SELECT * FROM support_tickets WHERE user_id = ? ORDER BY created_at DESC')
      .all(req.authUser!.id);
    res.json({ tickets });
  });

  app.post('/api/support', requireAuth, (req: AuthenticatedRequest, res) => {
    const subject = String(req.body?.subject || '').trim();
    const message = String(req.body?.message || '').trim();
    if (subject.length < 3 || message.length < 5) {
      res.status(400).json({ error: 'Please provide both a subject and message.' });
      return;
    }
    const id = generateId('tkt');
    const nowIso = new Date().toISOString();
    db.prepare('INSERT INTO support_tickets (id, user_id, subject, message, status, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      id,
      req.authUser!.id,
      subject.slice(0, 120),
      message.slice(0, 2000),
      'Open',
      nowIso
    );
    res.status(201).json({ success: true, id });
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
        VALUES (?, ?, ?, ?, '', ?, 'admin', '', '10th', 'Prime Study', 1, ?, ?)
      `).run(adminId, nextStudentCode(), fullName, mobile, passwordHash, nowIso, nowIso);
    }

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

        activeCloudAdminPasscode = passcode;
        let adminUser = db.prepare("SELECT * FROM users WHERE role = 'admin' LIMIT 1").get() as
          | AuthenticatedRequest['authUser']
          | undefined;
        if (!adminUser) {
          const nowIso = new Date().toISOString();
          const adminId = generateId('adm');
          db.prepare(`
            INSERT INTO users (id, student_code, full_name, mobile, email, password_hash, role, avatar_url, class_name, batch_name, is_active, created_at, updated_at)
            VALUES (?, ?, 'Prime Study Administrator', '9999999999', '', ?, 'admin', '', '10th', 'Prime Study', 1, ?, ?)
          `).run(adminId, nextStudentCode(), hashPassword(passcode), nowIso, nowIso);
          adminUser = db.prepare('SELECT * FROM users WHERE id = ?').get(adminId) as AuthenticatedRequest['authUser'];
        } else {
          db.prepare("UPDATE users SET full_name = 'Prime Study Administrator', batch_name = 'Prime Study' WHERE id = ?").run(
            adminUser.id
          );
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
      SELECT u.id, u.student_code, u.full_name, u.mobile, u.email, u.class_name, u.batch_name, u.is_active, u.batch_unlocked, u.created_at,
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
        )) as last_activity_at
      FROM users u
      WHERE u.role = 'student'
    `;
    const params: string[] = [];
    if (q) {
      sql += ' AND (u.full_name LIKE ? OR u.mobile LIKE ? OR u.student_code LIKE ?)';
      const like = `%${q}%`;
      params.push(like, like, like);
    }
    sql += ' ORDER BY u.created_at DESC';
    const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown> & { id: string }>;
    return rows.map((row) => ({
      ...row,
      batch_name: normalizeBrandText(row.batch_name || 'Prime Study'),
      cloud_synced: cloudSynced,
    }));
  }

  app.get('/api/admin/students', requireAdmin, async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const syncInfo = await syncAllStudentsWithSupabase(true);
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
        error: 'Admin cloud session expired. Please sign out and sign in again to Admin Portal with your passcode.',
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
    const syncInfo = await syncAllStudentsWithSupabase(true);
    const snapshot = buildStudentActivitySnapshot(req.params.id);
    if (!snapshot) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }
    const summaryRow = queryAdminStudentsList('', syncInfo.cloudSynced).find((s) => s.id === req.params.id);
    res.json({
      student: summaryRow || {
        ...snapshot.student,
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
      },
      watchedLectures: snapshot.watchedLectures,
      testAttempts: snapshot.testAttempts,
      completedDpps: snapshot.completedDpps,
      cloudSynced: syncInfo.cloudSynced,
      syncNote: syncInfo.cloudSyncError || (syncInfo.cloudSynced ? 'Synced with Supabase cloud' : 'Local SQLite view'),
    });
  });

  app.patch('/api/admin/students/:id', requireAdmin, async (req, res) => {
    const target = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'student'").get(req.params.id) as
      | AuthenticatedRequest['authUser']
      | undefined;
    if (!target) {
      res.status(404).json({ error: 'Student not found.' });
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
          error: 'Admin cloud session expired. Please sign out and sign in again to Admin Portal with your passcode.',
        });
        return;
      }

      const title = String(req.body?.title || '').trim().slice(0, 100);
      const className = String(req.body?.className || '10th').trim().slice(0, 30);
      const academicSession = String(req.body?.academicSession || '').trim().slice(0, 30);
      const description = String(req.body?.description || '').trim().slice(0, 1000);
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

      const nowIso = new Date().toISOString();
      await upsertBatchEntity(cloudPasscode, 'course', {
        id,
        title,
        class_name: className,
        academic_session: academicSession,
        description,
        banner_url: bannerUrl,
        logo_url: '',
        price_label: 'Purchase',
        is_active: 1,
        created_at: nowIso,
        updated_at: nowIso,
      });

      db.prepare(`
        INSERT INTO courses (id, title, class_name, academic_session, description, banner_url, logo_url, price_label, is_active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, '', 'Purchase', 1, ?, ?)
      `).run(id, title, className, academicSession, description, bannerUrl, nowIso, nowIso);
      invalidateBatchPullCache();

      res.status(201).json({ success: true, id });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create course.' });
    }
  });

  app.put('/api/admin/courses/:id', requireAdmin, async (req, res) => {
    try {
      const cloudPasscode = getServerCloudAdminPasscode();
      if (!cloudPasscode) {
        res.status(401).json({
          error: 'Admin cloud session expired. Please sign out and sign in again to Admin Portal with your passcode.',
        });
        return;
      }

      const course = db.prepare('SELECT * FROM courses WHERE id = ?').get(req.params.id) as
        | { id: string; banner_url: string; logo_url: string; price_label: string; created_at: string }
        | undefined;
      if (!course) {
        res.status(404).json({ error: 'Course not found.' });
        return;
      }
      const title = String(req.body?.title || '').trim().slice(0, 100);
      const className = String(req.body?.className || '10th').trim().slice(0, 30);
      const academicSession = String(req.body?.academicSession || '').trim().slice(0, 30);
      const description = String(req.body?.description || '').trim().slice(0, 1000);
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

      const nowIso = new Date().toISOString();
      await upsertBatchEntity(cloudPasscode, 'course', {
        id: course.id,
        title,
        class_name: className,
        academic_session: academicSession,
        description,
        banner_url: bannerUrl,
        logo_url: course.logo_url || '',
        price_label: normalizePriceLabel(course.price_label),
        is_active: 1,
        created_at: course.created_at || nowIso,
        updated_at: nowIso,
      });

      db.prepare(`
        UPDATE courses SET title = ?, class_name = ?, academic_session = ?, description = ?, banner_url = ?, updated_at = ? WHERE id = ?
      `).run(title, className, academicSession, description, bannerUrl, nowIso, req.params.id);
      invalidateBatchPullCache();
      res.json({ success: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update course.' });
    }
  });

  app.delete('/api/admin/courses/:id', requireAdmin, async (req, res) => {
    try {
      const cloudPasscode = getServerCloudAdminPasscode();
      if (!cloudPasscode) {
        res.status(401).json({
          error: 'Admin cloud session expired. Please sign out and sign in again to Admin Portal with your passcode.',
        });
        return;
      }
      await deleteBatchEntity(cloudPasscode, 'course', req.params.id);
      db.prepare('DELETE FROM courses WHERE id = ?').run(req.params.id);
      invalidateBatchPullCache();
      res.json({ success: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to delete course.' });
    }
  });

  app.post('/api/admin/materials', requireAdmin, async (req, res) => {
    try {
      const cloudPasscode = getServerCloudAdminPasscode();
      if (!cloudPasscode) {
        res.status(401).json({
          error: 'Admin cloud session expired. Please sign out and sign in again to Admin Portal with your passcode.',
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
      ];
      if (!allowedCategories.includes(category)) {
        res.status(400).json({ error: 'Invalid content category.' });
        return;
      }

      let courseId = String(req.body?.courseId || '').trim().slice(0, 80);
      if (!courseId) {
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
            INSERT INTO courses (id, title, class_name, academic_session, description, banner_url, logo_url, price_label, is_active, created_at, updated_at)
            VALUES (?, ?, '10th', '2026-27', 'Complete Class 10th Board Preparation Batch', ?, '', 'Purchase', 1, ?, ?)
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
      const id = generateId('mat');

      const uploadedThumbBase64 =
        typeof req.body?.uploadedThumbnailBase64 === 'string' ? req.body.uploadedThumbnailBase64 : '';
      if (uploadedThumbBase64.startsWith('data:image/')) {
        const uploadedThumb = await uploadBatchFile(cloudPasscode, uploadedThumbBase64, `${id}_thumb`);
        thumbnailUrl = uploadedThumb.publicUrl;
      }

      const uploadedBase64 = typeof req.body?.uploadedFileBase64 === 'string' ? req.body.uploadedFileBase64 : '';
      if (uploadedBase64.startsWith('data:application/pdf')) {
        const uploadedPdf = await uploadBatchFile(cloudPasscode, uploadedBase64, id);
        fileUrl = uploadedPdf.publicUrl;
        if (!fileSizeLabel) {
          fileSizeLabel = `${Math.max(0.1, Number((uploadedPdf.sizeBytes / (1024 * 1024)).toFixed(1)))} MB PDF`;
        }
      } else if (uploadedBase64.startsWith('data:video/')) {
        const uploadedVid = await uploadBatchFile(cloudPasscode, uploadedBase64, id);
        videoUrl = uploadedVid.publicUrl;
        if (!fileSizeLabel) {
          fileSizeLabel = `${Math.max(0.1, Number((uploadedVid.sizeBytes / (1024 * 1024)).toFixed(1)))} MB Video`;
        }
      }

      if (fileUrl && !isValidHttpOrLocalUrl(fileUrl)) {
        res.status(400).json({ error: 'Invalid file URL.' });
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
        created_at: nowIso,
      });

      db.prepare(`
        INSERT INTO study_materials (id, course_id, category, subject, title, description, teacher_name, file_url, video_url, thumbnail_url, duration_seconds, file_size_label, chapter_number, content_body, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        nowIso
      );

      if (category === 'lectures' || category === 'dpps') {
        const ntfId = generateId('ntf');
        const ntfType = category === 'lectures' ? 'new_lecture' : 'new_dpp';
        const ntfTitle = category === 'lectures' ? `New Lecture: ${title}` : `New DPP: ${title}`;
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
          INSERT INTO notifications (id, user_id, type, title, message, target_screen, target_id, created_at)
          VALUES (?, NULL, ?, ?, ?, 'course_category', ?, ?)
        `).run(ntfId, ntfType, ntfTitle, ntfMsg, category, nowIso);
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
          error: 'Admin cloud session expired. Please sign out and sign in again to Admin Portal with your passcode.',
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
          }
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Study material not found.' });
        return;
      }

      const category = String(req.body?.category || existing.category).trim();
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

      const uploadedThumbBase64 =
        typeof req.body?.uploadedThumbnailBase64 === 'string' ? req.body.uploadedThumbnailBase64 : '';
      if (uploadedThumbBase64.startsWith('data:image/')) {
        const uploadedThumb = await uploadBatchFile(cloudPasscode, uploadedThumbBase64, `${existing.id}_thumb`);
        thumbnailUrl = uploadedThumb.publicUrl;
      }

      const uploadedBase64 = typeof req.body?.uploadedFileBase64 === 'string' ? req.body.uploadedFileBase64 : '';
      if (uploadedBase64.startsWith('data:application/pdf')) {
        const uploadedPdf = await uploadBatchFile(cloudPasscode, uploadedBase64, existing.id);
        fileUrl = uploadedPdf.publicUrl;
        fileSizeLabel = `${Math.max(0.1, Number((uploadedPdf.sizeBytes / (1024 * 1024)).toFixed(1)))} MB PDF`;
      } else if (uploadedBase64.startsWith('data:video/')) {
        const uploadedVid = await uploadBatchFile(cloudPasscode, uploadedBase64, existing.id);
        videoUrl = uploadedVid.publicUrl;
        fileSizeLabel = `${Math.max(0.1, Number((uploadedVid.sizeBytes / (1024 * 1024)).toFixed(1)))} MB Video`;
      }

      if (fileUrl && !isValidHttpOrLocalUrl(fileUrl)) {
        res.status(400).json({ error: 'Invalid file URL.' });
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
        created_at: existing.created_at,
      };

      await upsertBatchEntity(cloudPasscode, 'material', updated);

      db.prepare(`
        UPDATE study_materials
        SET course_id = ?, category = ?, subject = ?, title = ?, description = ?, teacher_name = ?, file_url = ?, video_url = ?, thumbnail_url = ?, duration_seconds = ?, file_size_label = ?, chapter_number = ?, content_body = ?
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
        existing.id
      );

      invalidateBatchPullCache();
      res.json({ success: true, material: updated });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update material.' });
    }
  });

  app.delete('/api/admin/materials/:id', requireAdmin, async (req, res) => {
    try {
      const cloudPasscode = getServerCloudAdminPasscode();
      if (!cloudPasscode) {
        res.status(401).json({
          error: 'Admin cloud session expired. Please sign out and sign in again to Admin Portal with your passcode.',
        });
        return;
      }
      await deleteBatchEntity(cloudPasscode, 'material', req.params.id);
      db.prepare('DELETE FROM study_materials WHERE id = ?').run(req.params.id);
      invalidateBatchPullCache();
      res.json({ success: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to delete material.' });
    }
  });

  app.post('/api/admin/tests', requireAdmin, async (req, res) => {
    try {
      const cloudPasscode = getServerCloudAdminPasscode();
      if (!cloudPasscode) {
        res.status(401).json({
          error: 'Admin cloud session expired. Please sign out and sign in again to Admin Portal with your passcode.',
        });
        return;
      }

      const courseId = String(req.body?.courseId || '').trim().slice(0, 80);
      const title = String(req.body?.title || '').trim().slice(0, 140);
      const subject = String(req.body?.subject || '').trim().slice(0, 60);
      const description = String(req.body?.description || '').trim().slice(0, 500);
      const durationMinutes = Math.max(5, Math.min(180, Number(req.body?.durationMinutes || 30)));
      const scheduledDate = String(req.body?.scheduledDate || new Date().toISOString().slice(0, 10));
      const questions = Array.isArray(req.body?.questions) ? req.body.questions : [];

      if (title.length < 3 || subject.length < 2 || questions.length === 0) {
        res.status(400).json({ error: 'Test title, subject, and at least one question are required.' });
        return;
      }

      const sanitizedQuestions = questions.map((q: Record<string, unknown>, idx: number) => ({
        id: `q_${idx + 1}_${crypto.randomBytes(2).toString('hex')}`,
        question: String(q.question || '').trim(),
        options: Array.isArray(q.options) ? q.options.map((o) => String(o).trim()).slice(0, 4) : ['A', 'B', 'C', 'D'],
        correctIndex: Math.max(0, Math.min(3, Number(q.correctIndex || 0))),
        marks: Math.max(1, Math.min(20, Number(q.marks || 4))),
        explanation: String(q.explanation || '').trim(),
      }));

      const totalMarks = sanitizedQuestions.reduce((acc: number, q: { marks: number }) => acc + q.marks, 0);
      const id = generateId('tst');
      const nowIso = new Date().toISOString();
      const questionsJson = JSON.stringify(sanitizedQuestions);

      await upsertBatchEntity(cloudPasscode, 'test', {
        id,
        course_id: courseId,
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

      const ntfId = generateId('ntf');
      const ntfTitle = `New Test Published: ${title}`;
      const ntfMsg = `${subject} (${totalMarks} Marks · ${durationMinutes} mins) is now available in Tests.`;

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
        INSERT INTO tests (id, course_id, title, subject, description, duration_minutes, total_marks, scheduled_date, questions_json, is_published, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
      `).run(id, courseId, title, subject, description, durationMinutes, totalMarks, scheduledDate, questionsJson, nowIso);

      db.prepare(`
        INSERT INTO notifications (id, user_id, type, title, message, target_screen, target_id, created_at)
        VALUES (?, NULL, 'new_test', ?, ?, 'tests', ?, ?)
      `).run(ntfId, ntfTitle, ntfMsg, id, nowIso);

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
          error: 'Admin cloud session expired. Please sign out and sign in again to Admin Portal with your passcode.',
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
            duration_minutes: number;
            total_marks: number;
            scheduled_date: string;
            questions_json: string;
            is_published: number;
            created_at: string;
          }
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Test not found.' });
        return;
      }

      const courseId = req.body?.courseId !== undefined ? String(req.body.courseId).trim().slice(0, 80) : existing.course_id;
      const title = String(req.body?.title ?? existing.title).trim().slice(0, 140);
      const subject = String(req.body?.subject ?? existing.subject).trim().slice(0, 60);
      const description = String(req.body?.description ?? existing.description).trim().slice(0, 500);
      const durationMinutes = Math.max(5, Math.min(180, Number(req.body?.durationMinutes ?? existing.duration_minutes)));
      const scheduledDate = String(req.body?.scheduledDate ?? existing.scheduled_date);
      const rawQuestions = Array.isArray(req.body?.questions)
        ? req.body.questions
        : JSON.parse(existing.questions_json);

      if (title.length < 3 || subject.length < 2 || rawQuestions.length === 0) {
        res.status(400).json({ error: 'Test title, subject, and at least one question are required.' });
        return;
      }

      const sanitizedQuestions = rawQuestions.map((q: Record<string, unknown>, idx: number) => ({
        id: typeof q.id === 'string' && q.id ? q.id : `q_${idx + 1}_${crypto.randomBytes(2).toString('hex')}`,
        question: String(q.question || '').trim(),
        options: Array.isArray(q.options) ? q.options.map((o) => String(o).trim()).slice(0, 4) : ['A', 'B', 'C', 'D'],
        correctIndex: Math.max(0, Math.min(3, Number(q.correctIndex || 0))),
        marks: Math.max(1, Math.min(20, Number(q.marks || 4))),
        explanation: String(q.explanation || '').trim(),
      }));

      const totalMarks = sanitizedQuestions.reduce((acc: number, q: { marks: number }) => acc + q.marks, 0);
      const questionsJson = JSON.stringify(sanitizedQuestions);

      await upsertBatchEntity(cloudPasscode, 'test', {
        id: existing.id,
        course_id: courseId,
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

      db.prepare(`
        UPDATE tests
        SET course_id = ?, title = ?, subject = ?, description = ?, duration_minutes = ?, total_marks = ?, scheduled_date = ?, questions_json = ?
        WHERE id = ?
      `).run(courseId, title, subject, description, durationMinutes, totalMarks, scheduledDate, questionsJson, existing.id);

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
          error: 'Admin cloud session expired. Please sign out and sign in again to Admin Portal with your passcode.',
        });
        return;
      }
      await deleteBatchEntity(cloudPasscode, 'test', req.params.id);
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
          error: 'Admin cloud session expired. Please sign out and sign in again to Admin Portal with your passcode.',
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
        INSERT INTO live_classes (id, course_id, title, subject, teacher_name, thumbnail_url, scheduled_start, scheduled_end, status_override, meeting_url, recording_url, duration_label, created_at)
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
        INSERT INTO notifications (id, user_id, type, title, message, target_screen, target_id, created_at)
        VALUES (?, NULL, ?, ?, ?, 'live_classes', ?, ?)
      `).run(ntfId, ntfType, ntfTitle, ntfMsg, id, nowIso);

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
          error: 'Admin cloud session expired. Please sign out and sign in again to Admin Portal with your passcode.',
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

      if (nextTitle.length < 3 || !nextSubject) {
        res.status(400).json({ error: 'Title and subject are required.' });
        return;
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

      await upsertBatchEntity(cloudPasscode, 'live_class', {
        id: existing.id,
        course_id: nextCourseId,
        title: nextTitle,
        subject: nextSubject,
        teacher_name: nextTeacher,
        thumbnail_url: existing.thumbnail_url,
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
        SET course_id = ?, title = ?, subject = ?, teacher_name = ?, scheduled_start = ?, scheduled_end = ?, status_override = ?, meeting_url = ?, recording_url = ?
        WHERE id = ?
      `).run(
        nextCourseId,
        nextTitle,
        nextSubject,
        nextTeacher,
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
          INSERT INTO notifications (id, user_id, type, title, message, target_screen, target_id, created_at)
          VALUES (?, NULL, 'live_starting', ?, ?, 'live_classes', ?, ?)
        `).run(ntfId, ntfTitle, ntfMsg, existing.id, nowIso);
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
          error: 'Admin cloud session expired. Please sign out and sign in again to Admin Portal with your passcode.',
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
          error: 'Admin cloud session expired. Please sign out and sign in again to Admin Portal with your passcode.',
        });
        return;
      }

      const type = String(req.body?.type || 'announcement');
      const title = String(req.body?.title || '').trim().slice(0, 140);
      const message = String(req.body?.message || '').trim().slice(0, 600);
      const targetScreen = String(req.body?.targetScreen || 'home');

      if (title.length < 3 || message.length < 3) {
        res.status(400).json({ error: 'Notification title and message are required.' });
        return;
      }

      const id = generateId('ntf');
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

      db.prepare(`
        INSERT INTO notifications (id, user_id, type, title, message, target_screen, target_id, created_at)
        VALUES (?, NULL, ?, ?, ?, ?, '', ?)
      `).run(id, type, title, message, targetScreen, nowIso);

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
          error: 'Admin cloud session expired. Please sign out and sign in again to Admin Portal with your passcode.',
        });
        return;
      }
      await deleteBatchEntity(cloudPasscode, 'notification', req.params.id);
      db.prepare('DELETE FROM notifications WHERE id = ?').run(req.params.id);
      invalidateBatchPullCache();
      res.json({ success: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to delete notification.' });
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
        version: '1.0.0',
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
        appId: 'edu.primestudy.class10',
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
      - name: Build Debug APK
        run: |
          cd android
          chmod +x gradlew
          ./gradlew :app:assembleDebug --stacktrace --no-daemon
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

  // Ensure Web App Manifest serves with canonical MIME types
  app.get('/manifest.webmanifest', (_req, res, next) => {
    const prodManifest = path.resolve(process.cwd(), 'dist', 'manifest.webmanifest');
    const publicManifest = path.resolve(process.cwd(), 'public', 'manifest.webmanifest');
    const target = fs.existsSync(prodManifest) && process.env.NODE_ENV === 'production' ? prodManifest : publicManifest;
    if (fs.existsSync(target)) {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      return res.sendFile(target);
    }
    next();
  });

  app.get('/manifest.json', (_req, res, next) => {
    const prodManifest = path.resolve(process.cwd(), 'dist', 'manifest.json');
    const publicManifest = path.resolve(process.cwd(), 'public', 'manifest.json');
    const target = fs.existsSync(prodManifest) && process.env.NODE_ENV === 'production' ? prodManifest : publicManifest;
    if (fs.existsSync(target)) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      return res.sendFile(target);
    }
    next();
  });

  // ==================== VITE / STATIC SERVING ====================
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    // Allow direct /sw.js and /workbox-*.js checks in dev mode alongside Vite's /dev-sw.js?dev-sw
    app.get(/^\/(sw\.js|workbox-[^/]+\.js)$/, (req, res, next) => {
      const candidate = path.resolve(process.cwd(), 'dev-dist', req.path.replace(/^\//, ''));
      if (fs.existsSync(candidate)) {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Service-Worker-Allowed', '/');
        res.setHeader('Cache-Control', 'no-cache');
        return res.sendFile(candidate);
      }
      next();
    });
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.get('/sw.js', (_req, res, next) => {
      const swPath = path.resolve(distPath, 'sw.js');
      if (fs.existsSync(swPath)) {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Service-Worker-Allowed', '/');
        res.setHeader('Cache-Control', 'no-cache');
        return res.sendFile(swPath);
      }
      next();
    });
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  const PORT = 3000;
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Prime Study server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
