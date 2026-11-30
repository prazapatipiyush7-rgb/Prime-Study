import {
  AdminStudent,
  CertificateItem,
  Course,
  LiveClassItem,
  MaterialCategory,
  NotificationItem,
  ProgressSummary,
  PurchaseItem,
  StudentActivityDetail,
  StudentCompletedDpp,
  StudentTestAttempt,
  StudentWatchedLecture,
  StudyMaterial,
  TestDetail,
  TestQuestion,
  TestSummary,
  User,
} from '../types';
import {
  clearDeviceSessionToken,
  loadDeviceSessionToken,
  loadNativeDbState,
  saveDeviceSessionToken,
  saveNativeDbState,
} from './persistentSession';
import {
  fetchUserProfileFromSupabase,
  signOutSupabaseClient,
  syncUserProfileToSupabase,
} from './supabaseClient';
import { sendOtpViaSupabase, verifyOtpViaSupabase } from './supabaseOtp';
import {
  deleteBatchEntity,
  invalidateBatchPullCache,
  pullBatchContent,
  uploadBatchFile,
  upsertBatchEntity,
  verifyBatchAdminPasscode,
} from './supabaseBatch';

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

function normalizePriceLabel(raw: unknown): string {
  const val = String(raw || '').trim();
  if (!val || /free/i.test(val) || /included/i.test(val)) {
    return 'Purchase';
  }
  return val;
}

function generateSessionUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}-${Math.random()
    .toString(36)
    .slice(2, 10)}`;
}

interface StoredUser extends User {
  password: string;
}

interface StoredOtp {
  mobile: string;
  purpose: string;
  code: string;
  expiresAt: number;
}

interface StoredTest {
  id: string;
  course_id: string;
  title: string;
  subject: string;
  description: string;
  duration_minutes: number;
  total_marks: number;
  scheduled_date: string;
  questions: TestQuestion[];
  is_published: boolean;
  created_at: string;
}

interface StoredAttempt {
  id: string;
  test_id: string;
  user_id: string;
  score: number;
  total_marks: number;
  correct_count: number;
  total_questions: number;
  time_taken_seconds: number;
  submitted_at: string;
}

interface StoredProgress {
  user_id: string;
  material_id: string;
  watched_seconds: number;
  duration_seconds: number;
  completed: number;
  dpp_completed: number;
  last_accessed_at: string;
}

interface StoredDownload {
  user_id: string;
  material_id: string;
  downloaded_at: string;
}

interface StoredSupportTicket {
  id: string;
  user_id: string;
  subject: string;
  message: string;
  status: string;
  created_at: string;
}

interface MemoryDatabase {
  users: StoredUser[];
  currentUserId: string | null;
  currentDeviceSessionToken: string;
  otps: StoredOtp[];
  courses: Course[];
  materials: StudyMaterial[];
  tests: StoredTest[];
  attempts: StoredAttempt[];
  liveClasses: LiveClassItem[];
  reminders: { user_id: string; live_class_id: string }[];
  notifications: Omit<NotificationItem, 'is_read'>[];
  notificationReads: { user_id: string; notification_id: string }[];
  progress: StoredProgress[];
  downloads: StoredDownload[];
  purchases: (PurchaseItem & { user_id: string })[];
  certificates: (CertificateItem & { user_id: string })[];
  tickets: StoredSupportTicket[];
}

export function isNativeStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } };
  if (win.Capacitor?.isNativePlatform?.()) return true;
  if (window.location.protocol === 'capacitor:') return true;
  return false;
}

function genId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
}

function normalizeMobile(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
}

function sanitizeUser(u: StoredUser): User {
  const { password: _pw, ...rest } = u;
  return {
    ...rest,
    batchUnlocked: u.role === 'admin' || Boolean(u.batchUnlocked),
    activeSessionToken: u.activeSessionToken || '',
  };
}

function isStoredUserUnlocked(user: StoredUser): boolean {
  return user.role === 'admin' || Boolean(user.batchUnlocked);
}

function assertBatchUnlockedLocal(user: StoredUser): void {
  if (!isStoredUserUnlocked(user)) {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('prime-study-batch-locked', {
          detail: { message: 'Please enter your Access Key to unlock study resources.' },
        })
      );
    }
    throw new Error('Batch locked. Enter your Access Key to unlock all study resources.');
  }
}

function computeEffectiveStatus(row: {
  scheduled_start: string;
  scheduled_end: string;
  status_override: string;
}): 'live' | 'upcoming' | 'completed' {
  if (row.status_override === 'live' || row.status_override === 'upcoming' || row.status_override === 'completed') {
    return row.status_override;
  }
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

function createInitialDb(): MemoryDatabase {
  return {
    users: [],
    currentUserId: null,
    currentDeviceSessionToken: '',
    otps: [],
    courses: [],
    materials: [],
    tests: [],
    attempts: [],
    liveClasses: [],
    reminders: [],
    notifications: [],
    notificationReads: [],
    progress: [],
    downloads: [],
    purchases: [],
    certificates: [],
    tickets: [],
  };
}

// Persistent IndexedDB-backed session state — zero localStorage / sessionStorage usage
const memoryDb: MemoryDatabase = createInitialDb();
let activeAdminPasscodeMemory = '';
let hydratedFromDisk = false;
let hydratePromise: Promise<void> | null = null;

async function ensureHydrated(): Promise<void> {
  if (hydratedFromDisk) return;
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    const [savedState, savedToken] = await Promise.all([
      loadNativeDbState<{
        users?: StoredUser[];
        currentUserId?: string | null;
        currentDeviceSessionToken?: string;
        progress?: StoredProgress[];
        attempts?: StoredAttempt[];
        downloads?: StoredDownload[];
        purchases?: (PurchaseItem & { user_id: string })[];
        certificates?: (CertificateItem & { user_id: string })[];
        notificationReads?: { user_id: string; notification_id: string }[];
        reminders?: { user_id: string; live_class_id: string }[];
        tickets?: StoredSupportTicket[];
        otps?: StoredOtp[];
      }>(),
      loadDeviceSessionToken(),
    ]);

    if (savedState) {
      if (Array.isArray(savedState.users)) memoryDb.users = savedState.users;
      if (savedState.currentUserId !== undefined) memoryDb.currentUserId = savedState.currentUserId;
      if (typeof savedState.currentDeviceSessionToken === 'string') {
        memoryDb.currentDeviceSessionToken = savedState.currentDeviceSessionToken;
      }
      if (Array.isArray(savedState.progress)) memoryDb.progress = savedState.progress;
      if (Array.isArray(savedState.attempts)) memoryDb.attempts = savedState.attempts;
      if (Array.isArray(savedState.downloads)) memoryDb.downloads = savedState.downloads;
      if (Array.isArray(savedState.purchases)) memoryDb.purchases = savedState.purchases;
      if (Array.isArray(savedState.certificates)) memoryDb.certificates = savedState.certificates;
      if (Array.isArray(savedState.notificationReads)) memoryDb.notificationReads = savedState.notificationReads;
      if (Array.isArray(savedState.reminders)) memoryDb.reminders = savedState.reminders;
      if (Array.isArray(savedState.tickets)) memoryDb.tickets = savedState.tickets;
      if (Array.isArray(savedState.otps)) memoryDb.otps = savedState.otps;
    }

    if (savedToken && !memoryDb.currentDeviceSessionToken) {
      memoryDb.currentDeviceSessionToken = savedToken;
    }
    hydratedFromDisk = true;
  })();
  return hydratePromise;
}

async function persistNativeState(): Promise<void> {
  await saveNativeDbState({
    users: memoryDb.users,
    currentUserId: memoryDb.currentUserId,
    currentDeviceSessionToken: memoryDb.currentDeviceSessionToken,
    progress: memoryDb.progress,
    attempts: memoryDb.attempts,
    downloads: memoryDb.downloads,
    purchases: memoryDb.purchases,
    certificates: memoryDb.certificates,
    notificationReads: memoryDb.notificationReads,
    reminders: memoryDb.reminders,
    tickets: memoryDb.tickets,
    otps: memoryDb.otps,
  });
}

function requireCurrentUser(db: MemoryDatabase): StoredUser {
  const user = db.users.find((u) => u.id === db.currentUserId && u.isActive);
  if (!user) {
    throw new Error('Authentication required');
  }
  if (
    user.role === 'student' &&
    user.activeSessionToken &&
    db.currentDeviceSessionToken &&
    user.activeSessionToken !== db.currentDeviceSessionToken
  ) {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('prime-study-session-replaced', {
          detail: { message: 'You have been logged out because your account was signed in on another device.' },
        })
      );
    }
    throw new Error('You have been logged out because your account was signed in on another device.');
  }
  return user;
}

function requireAdminUser(db: MemoryDatabase): StoredUser {
  const user = requireCurrentUser(db);
  if (user.role !== 'admin') {
    throw new Error('Administrator access required');
  }
  return user;
}

function requireCloudAdminPasscode(db: MemoryDatabase): string {
  requireAdminUser(db);
  const passcode = activeAdminPasscodeMemory.trim();
  if (!passcode) {
    throw new Error('ADMIN_CLOUD_SESSION_EXPIRED: Please verify your Server Admin Passcode to publish cloud updates.');
  }
  return passcode;
}

function normalizeProvidedUrl(raw: string): string {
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
}

interface LocalStudentActivitySnapshot {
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
  watchedLectures: StudentWatchedLecture[];
  testAttempts: StudentTestAttempt[];
  completedDpps: StudentCompletedDpp[];
  syncedAt: string;
}

function buildLocalStudentSnapshot(db: MemoryDatabase, userId: string): LocalStudentActivitySnapshot | null {
  const user = db.users.find((u) => u.id === userId && u.role === 'student');
  if (!user) return null;

  const watchedLectures: StudentWatchedLecture[] = db.progress
    .filter((p) => p.user_id === user.id)
    .map((p) => {
      const mat = db.materials.find((m) => m.id === p.material_id && m.category === 'lectures');
      if (!mat) return null;
      if (p.watched_seconds <= 0 && p.completed !== 1) return null;
      const dur = p.duration_seconds > 0 ? p.duration_seconds : mat.duration_seconds;
      const pct = dur > 0 ? Math.min(100, Math.round((p.watched_seconds / dur) * 100)) : p.completed === 1 ? 100 : 0;
      return {
        material_id: mat.id,
        title: mat.title,
        subject: mat.subject,
        teacher_name: mat.teacher_name || '',
        chapter_number: mat.chapter_number || 1,
        watched_seconds: p.watched_seconds,
        duration_seconds: dur,
        progress_percent: pct,
        completed: p.completed === 1,
        last_accessed_at: p.last_accessed_at,
      };
    })
    .filter((x): x is StudentWatchedLecture => x !== null)
    .sort((a, b) => b.last_accessed_at.localeCompare(a.last_accessed_at));

  const testAttempts: StudentTestAttempt[] = db.attempts
    .filter((a) => a.user_id === user.id)
    .map((a) => {
      const t = db.tests.find((x) => x.id === a.test_id);
      const wrong = Math.max(0, a.total_questions - a.correct_count);
      return {
        id: a.id,
        test_id: a.test_id,
        test_title: t?.title || 'Test',
        subject: t?.subject || '',
        score: a.score,
        total_marks: a.total_marks,
        percentage: a.total_marks > 0 ? Math.round((a.score / a.total_marks) * 100) : 0,
        correct_count: a.correct_count,
        wrong_count: wrong,
        time_taken_seconds: a.time_taken_seconds,
        submitted_at: a.submitted_at,
      };
    })
    .sort((a, b) => b.submitted_at.localeCompare(a.submitted_at));

  const completedDpps: StudentCompletedDpp[] = db.progress
    .filter((p) => p.user_id === user.id && p.dpp_completed === 1)
    .map((p) => {
      const mat = db.materials.find((m) => m.id === p.material_id && m.category === 'dpps');
      if (!mat) return null;
      return {
        material_id: mat.id,
        title: mat.title,
        subject: mat.subject,
        chapter_number: mat.chapter_number || 1,
        completed_at: p.last_accessed_at,
      };
    })
    .filter((x): x is StudentCompletedDpp => x !== null)
    .sort((a, b) => b.completed_at.localeCompare(a.completed_at));

  return {
    student: {
      id: user.id,
      student_code: user.studentCode,
      full_name: user.fullName,
      mobile: user.mobile,
      email: user.email,
      class_name: user.className,
      batch_name: normalizeBrandText(user.batchName || 'Prime Study'),
      is_active: user.isActive ? 1 : 0,
      batch_unlocked: user.batchUnlocked ? 1 : 0,
      active_session_token: user.activeSessionToken || '',
      created_at: user.createdAt,
    },
    watchedLectures,
    testAttempts,
    completedDpps,
    syncedAt: new Date().toISOString(),
  };
}

async function syncSingleStudentToCloud(db: MemoryDatabase, userId: string): Promise<boolean> {
  const snapshot = buildLocalStudentSnapshot(db, userId);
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
  }).catch(() => {});

  const passcode = activeAdminPasscodeMemory.trim();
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

function mergeRemoteSnapshotIntoMemory(db: MemoryDatabase, snapshot: LocalStudentActivitySnapshot): void {
  if (!snapshot?.student?.id || !snapshot?.student?.mobile) return;
  const st = snapshot.student;
  let user = db.users.find((u) => u.id === st.id || (u.mobile === st.mobile && u.role === 'student'));
  if (!user) {
    user = {
      id: st.id,
      studentCode: st.student_code,
      fullName: st.full_name,
      mobile: st.mobile,
      email: st.email || '',
      password: '',
      role: 'student',
      avatarUrl: '',
      className: st.class_name || '10th',
      batchName: normalizeBrandText(st.batch_name || 'Prime Study'),
      isActive: st.is_active !== 0,
      batchUnlocked: st.batch_unlocked === 1,
      activeSessionToken: st.active_session_token || '',
      createdAt: st.created_at || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    db.users.push(user);
  } else {
    if (st.batch_unlocked === 1) user.batchUnlocked = true;
    if (st.active_session_token && snapshot.syncedAt > (user.updatedAt || '')) {
      user.activeSessionToken = st.active_session_token;
    }
  }
  const targetUserId = user.id;

  for (const lec of snapshot.watchedLectures || []) {
    const existing = db.progress.find((p) => p.user_id === targetUserId && p.material_id === lec.material_id);
    if (existing) {
      existing.watched_seconds = Math.max(existing.watched_seconds, lec.watched_seconds);
      existing.duration_seconds = Math.max(existing.duration_seconds, lec.duration_seconds);
      existing.completed = existing.completed === 1 || lec.completed ? 1 : 0;
    } else {
      db.progress.push({
        user_id: targetUserId,
        material_id: lec.material_id,
        watched_seconds: lec.watched_seconds,
        duration_seconds: lec.duration_seconds,
        completed: lec.completed ? 1 : 0,
        dpp_completed: 0,
        last_accessed_at: lec.last_accessed_at,
      });
    }
  }

  for (const dpp of snapshot.completedDpps || []) {
    const existing = db.progress.find((p) => p.user_id === targetUserId && p.material_id === dpp.material_id);
    if (existing) {
      existing.dpp_completed = 1;
    } else {
      db.progress.push({
        user_id: targetUserId,
        material_id: dpp.material_id,
        watched_seconds: 0,
        duration_seconds: 0,
        completed: 0,
        dpp_completed: 1,
        last_accessed_at: dpp.completed_at,
      });
    }
  }

  for (const att of snapshot.testAttempts || []) {
    if (!db.attempts.some((a) => a.id === att.id)) {
      db.attempts.push({
        id: att.id,
        test_id: att.test_id,
        user_id: targetUserId,
        score: att.score,
        total_marks: att.total_marks,
        correct_count: att.correct_count,
        total_questions: att.correct_count + att.wrong_count,
        time_taken_seconds: att.time_taken_seconds,
        submitted_at: att.submitted_at,
      });
    }
  }
}

async function syncAllStudentsWithCloud(
  db: MemoryDatabase,
  pushLocal = false
): Promise<{ cloudSynced: boolean; pushedCount: number; pulledCount: number; cloudSyncError?: string }> {
  let pulledCount = 0;
  let pushedCount = 0;
  try {
    await syncCloudToMemoryDb(db, true);
    const cloud = await pullBatchContent(true);
    for (const row of cloud.notifications.filter((n) => n.type === 'student_activity_sync')) {
      try {
        const parsed = JSON.parse(row.message) as LocalStudentActivitySnapshot;
        mergeRemoteSnapshotIntoMemory(db, parsed);
        pulledCount += 1;
      } catch {
        // skip invalid entry
      }
    }
    const passcode = activeAdminPasscodeMemory.trim();
    if (pushLocal && passcode) {
      for (const u of db.users.filter((x) => x.role === 'student')) {
        if (await syncSingleStudentToCloud(db, u.id)) pushedCount += 1;
      }
    }
    return { cloudSynced: Boolean(passcode), pushedCount, pulledCount };
  } catch (err) {
    return {
      cloudSynced: false,
      pushedCount,
      pulledCount,
      cloudSyncError: err instanceof Error ? err.message : 'Unable to sync student activity with Supabase.',
    };
  }
}

async function syncCloudToMemoryDb(db: MemoryDatabase, forceRefresh = false): Promise<void> {
  const cloud = await pullBatchContent(forceRefresh);

  db.courses = cloud.courses
    .filter((c) => c.is_active === undefined || c.is_active === 1 || c.is_active === true)
    .map((c) => ({
      id: String(c.id),
      title: normalizeCourseTitle(c.title, c.id),
      class_name: String(c.class_name || '10th'),
      academic_session: String(c.academic_session || ''),
      description: String(c.description || ''),
      banner_url: normalizeCourseBanner(c.banner_url),
      logo_url: String(c.logo_url || ''),
      price_label: normalizePriceLabel(c.price_label),
      is_active: c.is_active ?? 1,
      created_at: String(c.created_at || ''),
      updated_at: String(c.updated_at || ''),
    }));

  db.materials = cloud.materials.map((m) => ({
    id: String(m.id),
    course_id: String(m.course_id || ''),
    category: (m.category as MaterialCategory) || 'notes',
    subject: String(m.subject || ''),
    title: normalizeBrandText(m.title || ''),
    description: normalizeBrandText(m.description || ''),
    teacher_name: String(m.teacher_name || ''),
    file_url: String(m.file_url || ''),
    video_url: String(m.video_url || ''),
    thumbnail_url: String(m.thumbnail_url || ''),
    duration_seconds: Number(m.duration_seconds || 0),
    file_size_label: String(m.file_size_label || ''),
    chapter_number: Number(m.chapter_number || 1),
    content_body: normalizeBrandText(m.content_body || ''),
    created_at: String(m.created_at || new Date().toISOString()),
  }));

  db.liveClasses = cloud.liveClasses.map((lc) => {
    const row: LiveClassItem = {
      id: String(lc.id),
      course_id: String(lc.course_id || ''),
      title: normalizeBrandText(lc.title || ''),
      subject: String(lc.subject || ''),
      teacher_name: String(lc.teacher_name || ''),
      thumbnail_url: String(lc.thumbnail_url || ''),
      scheduled_start: String(lc.scheduled_start || ''),
      scheduled_end: String(lc.scheduled_end || ''),
      status_override: String(lc.status_override || 'auto'),
      effective_status: 'upcoming',
      meeting_url: String(lc.meeting_url || ''),
      recording_url: String(lc.recording_url || ''),
      duration_label: String(lc.duration_label || ''),
      has_reminder: false,
      created_at: String(lc.created_at || new Date().toISOString()),
    };
    row.effective_status = computeEffectiveStatus(row);
    return row;
  });

  db.tests = cloud.tests.map((t) => {
    let parsedQuestions: TestQuestion[] = [];
    try {
      const raw = typeof t.questions_json === 'string' ? JSON.parse(t.questions_json) : t.questions_json;
      if (Array.isArray(raw)) {
        parsedQuestions = raw as TestQuestion[];
      }
    } catch {
      parsedQuestions = [];
    }
    return {
      id: String(t.id),
      course_id: String(t.course_id || ''),
      title: normalizeBrandText(t.title || ''),
      subject: String(t.subject || ''),
      description: normalizeBrandText(t.description || ''),
      duration_minutes: Number(t.duration_minutes || 30),
      total_marks: Number(t.total_marks || 0),
      scheduled_date: String(t.scheduled_date || ''),
      questions: parsedQuestions,
      is_published: t.is_published === undefined ? true : Boolean(t.is_published),
      created_at: String(t.created_at || new Date().toISOString()),
    };
  });

  const personalNotifications = db.notifications.filter((n) => Boolean(n.user_id));
  const cloudBroadcasts = cloud.notifications
    .filter((n) => !n.user_id && n.type !== 'student_activity_sync')
    .map((n) => ({
      id: String(n.id),
      user_id: null,
      type: String(n.type || 'announcement'),
      title: normalizeBrandText(n.title || ''),
      message: normalizeBrandText(n.message || ''),
      target_screen: String(n.target_screen || 'home'),
      target_id: String(n.target_id || ''),
      created_at: String(n.created_at || new Date().toISOString()),
    }));

  db.notifications = [...cloudBroadcasts, ...personalNotifications].sort((a, b) =>
    b.created_at.localeCompare(a.created_at)
  );
}

function parseJsonBody(options: RequestInit): Record<string, unknown> {
  if (!options.body || typeof options.body !== 'string') return {};
  try {
    return JSON.parse(options.body) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export function generateLocalPdfBlob(materialId: string): Blob {
  const mat = memoryDb.materials.find((m) => m.id === materialId);
  const title = mat?.title || 'Prime Study Document';
  const subject = mat?.subject || 'Class 10th';
  const teacher = mat?.teacher_name || '';
  const rawBody = `${mat?.description || ''}\n\n${mat?.content_body || ''}`.trim();

  const escapePdfText = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const lines = [
    `Prime Study - Class 10th (${subject})`,
    title.slice(0, 72),
    ...(teacher ? [`Educator: ${teacher}`] : []),
    '----------------------------------------------------------------',
    ...rawBody.split('\n').map((l) => l.slice(0, 78)),
  ];

  const textOps = lines
    .slice(0, 32)
    .map((line, i) => `BT /F1 ${i === 0 ? 14 : 11} Tf 50 ${760 - i * 20} Td (${escapePdfText(line)}) Tj ET`)
    .join('\n');

  const objects: string[] = [];
  objects.push('1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj');
  objects.push('2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj');
  objects.push(
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj'
  );
  objects.push(`4 0 obj << /Length ${textOps.length} >> stream\n${textOps}\nendstream endobj`);
  objects.push('5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj');

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj + '\n';
  }
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;

  return new Blob([pdf], { type: 'application/pdf' });
}

export async function localApiRequest<T>(rawPath: string, options: RequestInit = {}): Promise<T> {
  await ensureHydrated();
  const method = (options.method || 'GET').toUpperCase();
  const [pathname, queryStr] = rawPath.split('?');
  const params = new URLSearchParams(queryStr || '');
  const body = parseJsonBody(options);
  const db = memoryDb;
  const nowIso = new Date().toISOString();

  // ==================== AUTH & ADMIN BOOTSTRAP ====================
  if (pathname === '/api/admin/bootstrap-status' && method === 'GET') {
    return { hasAdmin: true, envPasscodeConfigured: true } as T;
  }

  if (pathname === '/api/auth/request-otp' && method === 'POST') {
    const mobile = normalizeMobile(String(body.mobile || ''));
    const purpose = String(body.purpose || 'login');
    if (!/^\d{10}$/.test(mobile)) {
      throw new Error('Enter a valid 10-digit mobile number.');
    }
    if (purpose === 'signup' && db.users.some((u) => u.mobile === mobile)) {
      throw new Error('This mobile number is already registered. Please sign in.');
    }
    if (purpose === 'reset' && !db.users.some((u) => u.mobile === mobile)) {
      throw new Error('No account found with this mobile number.');
    }
    if (purpose === 'change_mobile' && db.users.some((u) => u.mobile === mobile)) {
      throw new Error('This mobile number is already linked to another account.');
    }

    const { sessionId } = await sendOtpViaSupabase(mobile);
    db.otps = db.otps.filter((o) => !(o.mobile === mobile && o.purpose === purpose));
    db.otps.push({ mobile, purpose, code: sessionId, expiresAt: Date.now() + 10 * 60 * 1000 });

    return {
      success: true,
      sessionId,
      message: 'We are calling on your mobile number now. Please answer the automated voice call to hear the 6 digit code.',
    } as T;
  }

  const verifyAndConsumeOtp = async (
    mobile: string,
    purpose: string,
    code: string,
    clientSessionId?: string
  ) => {
    const trimmedCode = String(code || '').trim();
    if (!/^\d{4,6}$/.test(trimmedCode)) {
      throw new Error('Please enter the 6-digit numeric OTP from the voice call.');
    }
    const idx = db.otps.findIndex(
      (o) => o.mobile === mobile && o.purpose === purpose && o.expiresAt > Date.now()
    );
    const storedSession = idx !== -1 ? db.otps[idx].code : '';
    const submittedSession = typeof clientSessionId === 'string' ? clientSessionId.trim() : '';
    if (storedSession && submittedSession && storedSession !== submittedSession) {
      throw new Error('OTP session expired or mismatched. Please request a new OTP.');
    }
    const activeSessionId = submittedSession || storedSession;
    if (!activeSessionId) {
      throw new Error('No active OTP session found. Please request a new OTP.');
    }

    await verifyOtpViaSupabase(activeSessionId, trimmedCode);

    if (idx !== -1) {
      db.otps.splice(idx, 1);
    }
  };

  if (pathname === '/api/auth/signup' && method === 'POST') {
    const fullName = String(body.fullName || '').trim();
    const mobile = normalizeMobile(String(body.mobile || ''));
    const email = String(body.email || '').trim();
    const password = String(body.password || '');
    const otp = String(body.otp || '').trim();
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId : '';

    if (fullName.length < 2) throw new Error('Enter your full name.');
    if (!/^\d{10}$/.test(mobile)) throw new Error('Enter a valid 10-digit mobile number.');
    if (password.length < 6) throw new Error('Password must be at least 6 characters.');

    await verifyAndConsumeOtp(mobile, 'signup', otp, sessionId);

    const deviceSessionToken = generateSessionUuid();
    let user = db.users.find((u) => u.mobile === mobile);
    if (!user) {
      user = {
        id: genId('usr'),
        studentCode: `PRM-10-${String(db.users.length + 1).padStart(4, '0')}`,
        fullName,
        mobile,
        email,
        password,
        role: 'student',
        avatarUrl: '',
        className: '10th',
        batchName: 'Prime Study',
        isActive: true,
        batchUnlocked: false,
        activeSessionToken: deviceSessionToken,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      db.users.push(user);
    } else {
      if (!user.isActive) throw new Error('Account is inactive.');
      user.activeSessionToken = deviceSessionToken;
      user.updatedAt = nowIso;
    }

    // Restore batch unlock if unlocked previously on another device
    if (!user.batchUnlocked) {
      const remoteProfile = await fetchUserProfileFromSupabase(user.id, user.mobile);
      if (remoteProfile?.batch_unlocked) {
        user.batchUnlocked = true;
      } else {
        try {
          const cloud = await pullBatchContent(true);
          for (const row of cloud.notifications.filter((n) => n.type === 'student_activity_sync')) {
            const parsed = JSON.parse(row.message) as LocalStudentActivitySnapshot;
            if (parsed.student?.mobile === user.mobile && parsed.student?.batch_unlocked === 1) {
              user.batchUnlocked = true;
              break;
            }
          }
        } catch {
          // ignore offline pull failure
        }
      }
    }

    db.currentUserId = user.id;
    db.currentDeviceSessionToken = deviceSessionToken;
    await saveDeviceSessionToken(deviceSessionToken);
    try {
      await syncCloudToMemoryDb(db);
    } catch {
      // Allow signup to complete; dashboard sync will surface any Supabase read error visibly
    }
    const firstCourse = db.courses[0];
    if (firstCourse && !db.purchases.some((p) => p.user_id === user!.id && p.course_id === firstCourse.id)) {
      db.purchases.push({
        id: genId('pur'),
        user_id: user.id,
        course_id: firstCourse.id,
        course_title: firstCourse.title,
        class_name: firstCourse.class_name,
        academic_session: firstCourse.academic_session,
        order_code: `ORD-${user.studentCode}`,
        amount_inr: 0,
        status: user.batchUnlocked ? 'Unlocked' : 'Locked',
        purchased_at: nowIso,
      });
    }
    await persistNativeState();
    syncSingleStudentToCloud(db, user.id).catch(() => {});
    return { user: sanitizeUser(user), token: `mem_${user.id}`, sessionToken: deviceSessionToken } as T;
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    const mobile = normalizeMobile(String(body.mobile || ''));
    const mode = String(body.mode || 'password');
    let user = db.users.find((u) => u.mobile === mobile);

    if (mode === 'otp') {
      const sessionId = typeof body.sessionId === 'string' ? body.sessionId : '';
      await verifyAndConsumeOtp(mobile, 'login', String(body.otp || ''), sessionId);

      if (!user) {
        user = {
          id: genId('usr'),
          studentCode: `PRM-10-${String(db.users.length + 1).padStart(4, '0')}`,
          fullName: `Student ${mobile.slice(-4)}`,
          mobile,
          email: '',
          password: '',
          role: 'student',
          avatarUrl: '',
          className: '10th',
          batchName: 'Prime Study',
          isActive: true,
          batchUnlocked: false,
          activeSessionToken: '',
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        db.users.push(user);
        try {
          await syncCloudToMemoryDb(db);
        } catch {
          // Dashboard sync will surface any Supabase read error visibly
        }
      } else if (!user.isActive) {
        throw new Error('Account is inactive.');
      }
    } else {
      if (!user) throw new Error('No account found with this mobile number.');
      if (!user.isActive) throw new Error('Account is inactive.');
      if (user.password !== String(body.password || '')) {
        throw new Error('Incorrect password.');
      }
    }

    if (user.role === 'student' && !user.batchUnlocked) {
      const remoteProfile = await fetchUserProfileFromSupabase(user.id, user.mobile);
      if (remoteProfile?.batch_unlocked) {
        user.batchUnlocked = true;
      }
    }

    const deviceSessionToken = generateSessionUuid();
    user.activeSessionToken = deviceSessionToken;
    user.updatedAt = nowIso;
    db.currentUserId = user.id;
    db.currentDeviceSessionToken = deviceSessionToken;
    await saveDeviceSessionToken(deviceSessionToken);
    await persistNativeState();
    if (user.role === 'student') {
      syncSingleStudentToCloud(db, user.id).catch(() => {});
    }
    return { user: sanitizeUser(user), token: `mem_${user.id}`, sessionToken: deviceSessionToken } as T;
  }

  if (pathname === '/api/auth/reset-password' && method === 'POST') {
    const mobile = normalizeMobile(String(body.mobile || ''));
    const otp = String(body.otp || '').trim();
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId : '';
    const newPassword = String(body.newPassword || '');
    if (newPassword.length < 6) throw new Error('Password must be at least 6 characters.');
    const user = db.users.find((u) => u.mobile === mobile);
    if (!user) throw new Error('Account not found.');
    await verifyAndConsumeOtp(mobile, 'reset', otp, sessionId);
    user.password = newPassword;
    user.updatedAt = nowIso;
    await persistNativeState();
    return { success: true, message: 'Password updated! You can now sign in.' } as T;
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    db.currentUserId = null;
    db.currentDeviceSessionToken = '';
    activeAdminPasscodeMemory = '';
    await clearDeviceSessionToken();
    await persistNativeState();
    await signOutSupabaseClient();
    return { success: true } as T;
  }

  if (pathname === '/api/auth/me' && method === 'GET') {
    const user = requireCurrentUser(db);
    if (user.role === 'student') {
      const remoteProfile = await fetchUserProfileFromSupabase(user.id, user.mobile);
      if (remoteProfile) {
        if (remoteProfile.batch_unlocked && !user.batchUnlocked) {
          user.batchUnlocked = true;
          await persistNativeState();
        }
        if (
          remoteProfile.active_session_token &&
          db.currentDeviceSessionToken &&
          remoteProfile.active_session_token !== db.currentDeviceSessionToken
        ) {
          db.currentUserId = null;
          db.currentDeviceSessionToken = '';
          await clearDeviceSessionToken();
          await persistNativeState();
          await signOutSupabaseClient();
          if (typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('prime-study-session-replaced', {
                detail: { message: 'You have been logged out because your account was signed in on another device.' },
              })
            );
          }
          throw new Error('You have been logged out because your account was signed in on another device.');
        }
      }
    }
    return { user: sanitizeUser(user) } as T;
  }

  if (pathname === '/api/auth/session-check' && method === 'GET') {
    const user = requireCurrentUser(db);
    if (user.role === 'student') {
      const remoteProfile = await fetchUserProfileFromSupabase(user.id, user.mobile);
      if (remoteProfile) {
        if (remoteProfile.batch_unlocked && !user.batchUnlocked) {
          user.batchUnlocked = true;
          await persistNativeState();
        }
        if (
          remoteProfile.active_session_token &&
          db.currentDeviceSessionToken &&
          remoteProfile.active_session_token !== db.currentDeviceSessionToken
        ) {
          db.currentUserId = null;
          db.currentDeviceSessionToken = '';
          await clearDeviceSessionToken();
          await persistNativeState();
          await signOutSupabaseClient();
          if (typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('prime-study-session-replaced', {
                detail: { message: 'You have been logged out because your account was signed in on another device.' },
              })
            );
          }
          throw new Error('You have been logged out because your account was signed in on another device.');
        }
      }
    }
    return { valid: true, user: sanitizeUser(user) } as T;
  }

  if (pathname === '/api/batch/unlock' && method === 'POST') {
    const user = requireCurrentUser(db);
    const submittedKey = String(body.accessKey ?? body.key ?? '').trim();
    if (!submittedKey) {
      throw new Error('Please enter your Access Key.');
    }
    if (submittedKey !== 'PRIMESTUDY999+') {
      throw new Error('Invalid Access Key. Please enter a valid Prime Study Access Key.');
    }
    user.batchUnlocked = true;
    user.updatedAt = nowIso;
    await persistNativeState();
    await syncUserProfileToSupabase({
      id: user.id,
      student_code: user.studentCode,
      full_name: user.fullName,
      mobile: user.mobile,
      email: user.email,
      role: user.role,
      class_name: user.className,
      batch_name: user.batchName || 'Prime Study',
      batch_unlocked: true,
      active_session_token: user.activeSessionToken || db.currentDeviceSessionToken || '',
      updated_at: nowIso,
    }).catch(() => {});
    if (user.role === 'student') {
      syncSingleStudentToCloud(db, user.id).catch(() => {});
    }
    return {
      success: true,
      message: 'Prime Study unlocked! All study resources are now available.',
      user: sanitizeUser(user),
    } as T;
  }

  if (pathname === '/api/admin/claim' && method === 'POST') {
    throw new Error('Admin Portal uses the Supabase Server Admin Passcode. Please sign in with your passcode.');
  }

  if (pathname === '/api/admin/login' && method === 'POST') {
    const passcode = String(body.passcode || '').trim();
    if (!passcode) {
      throw new Error('Enter the Server Admin Passcode.');
    }
    await verifyBatchAdminPasscode(passcode);
    activeAdminPasscodeMemory = passcode;

    let admin = db.users.find((u) => u.role === 'admin');
    if (!admin) {
      admin = {
        id: 'adm_cloud_admin',
        studentCode: `PRM-ADM-${String(db.users.length + 1).padStart(3, '0')}`,
        fullName: 'Prime Study Administrator',
        mobile: '9999999999',
        email: '',
        password: '',
        role: 'admin',
        avatarUrl: '',
        className: '10th',
        batchName: 'Prime Study',
        isActive: true,
        batchUnlocked: true,
        activeSessionToken: '',
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      db.users.push(admin);
    } else {
      admin.fullName = 'Prime Study Administrator';
      admin.batchName = 'Prime Study';
      admin.batchUnlocked = true;
      admin.updatedAt = nowIso;
    }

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
        await syncAllStudentsWithCloud(db, true);
      } catch {
        // Non-blocking background normalization
      }
    })();

    db.currentUserId = admin.id;
    await persistNativeState();
    return { user: sanitizeUser(admin), token: `mem_${admin.id}` } as T;
  }

  // ==================== PROFILE ====================
  if (pathname === '/api/profile' && method === 'PUT') {
    const user = requireCurrentUser(db);
    const fullName = String(body.fullName || user.fullName).trim();
    const email = String(body.email ?? user.email).trim();
    const avatarUrl = typeof body.avatarUrl === 'string' ? body.avatarUrl : user.avatarUrl;
    if (body.newMobile) {
      const nextMob = normalizeMobile(String(body.newMobile));
      if (!/^\d{10}$/.test(nextMob)) throw new Error('Invalid mobile number.');
      if (db.users.some((u) => u.mobile === nextMob && u.id !== user.id)) {
        throw new Error('Mobile number already in use.');
      }
      const sessionId = typeof body.sessionId === 'string' ? body.sessionId : '';
      await verifyAndConsumeOtp(nextMob, 'change_mobile', String(body.otp || ''), sessionId);
      user.mobile = nextMob;
    }
    user.fullName = fullName;
    user.email = email;
    user.avatarUrl = avatarUrl;
    user.updatedAt = nowIso;
    await persistNativeState();
    if (user.role === 'student') {
      syncSingleStudentToCloud(db, user.id).catch(() => {});
    }
    return { user: sanitizeUser(user) } as T;
  }

  if (pathname === '/api/profile/purchases' && method === 'GET') {
    const user = requireCurrentUser(db);
    const purchases = db.purchases.filter((p) => p.user_id === user.id);
    return { purchases } as T;
  }

  if (pathname === '/api/profile/certificates' && method === 'GET') {
    const user = requireCurrentUser(db);
    const certificates = db.certificates.filter((c) => c.user_id === user.id);
    return { certificates } as T;
  }

  // ==================== COURSES & MATERIALS (SUPABASE CLOUD) ====================
  if (pathname === '/api/courses' && method === 'GET') {
    requireCurrentUser(db);
    await syncCloudToMemoryDb(db);
    return { courses: db.courses } as T;
  }

  if (pathname === '/api/materials' && method === 'GET') {
    const user = requireCurrentUser(db);
    if (!isStoredUserUnlocked(user)) {
      return { materials: [], locked: true } as T;
    }
    await syncCloudToMemoryDb(db);
    const cat = params.get('category');
    const subj = params.get('subject');
    const list = db.materials
      .filter((m) => (!cat ? true : m.category === cat) && (!subj || subj === 'All' ? true : m.subject === subj))
      .map((m) => {
        const prog = db.progress.find((p) => p.user_id === user.id && p.material_id === m.id);
        const dl = db.downloads.find((d) => d.user_id === user.id && d.material_id === m.id);
        return {
          ...m,
          watched_seconds: prog?.watched_seconds ?? 0,
          is_completed: prog?.completed ?? 0,
          is_dpp_completed: prog?.dpp_completed ?? 0,
          is_downloaded: dl ? 1 : 0,
          downloaded_at: dl?.downloaded_at,
        };
      });
    return { materials: list } as T;
  }

  if (pathname.startsWith('/api/materials/') && method === 'GET') {
    const user = requireCurrentUser(db);
    assertBatchUnlockedLocal(user);
    const id = pathname.split('/').pop()!;
    await syncCloudToMemoryDb(db, true);
    const mat = db.materials.find((m) => m.id === id);
    if (!mat) throw new Error('Material not found');
    const prog = db.progress.find((p) => p.user_id === user.id && p.material_id === mat.id);
    const dl = db.downloads.find((d) => d.user_id === user.id && d.material_id === mat.id);
    return {
      material: {
        ...mat,
        watched_seconds: prog?.watched_seconds ?? 0,
        is_completed: prog?.completed ?? 0,
        is_dpp_completed: prog?.dpp_completed ?? 0,
        is_downloaded: dl ? 1 : 0,
      },
    } as T;
  }

  // ==================== TESTS (SUPABASE CLOUD) ====================
  if (pathname === '/api/tests' && method === 'GET') {
    const user = requireCurrentUser(db);
    if (!isStoredUserUnlocked(user)) {
      return { tests: [], locked: true } as T;
    }
    await syncCloudToMemoryDb(db);
    const tests: TestSummary[] = db.tests
      .filter((t) => t.is_published)
      .map((t) => {
        const userAttempts = db.attempts.filter((a) => a.user_id === user.id && a.test_id === t.id);
        const latest = userAttempts[userAttempts.length - 1];
        return {
          id: t.id,
          title: t.title,
          subject: t.subject,
          description: t.description,
          duration_minutes: t.duration_minutes,
          total_marks: t.total_marks,
          scheduled_date: t.scheduled_date,
          question_count: t.questions.length,
          latest_score: latest ? latest.score : null,
          last_attempted_at: latest ? latest.submitted_at : null,
          attempt_count: userAttempts.length,
        };
      });
    return { tests } as T;
  }

  if (pathname.startsWith('/api/tests/') && pathname.endsWith('/submit') && method === 'POST') {
    const user = requireCurrentUser(db);
    assertBatchUnlockedLocal(user);
    const testId = pathname.split('/')[3];
    await syncCloudToMemoryDb(db);
    const test = db.tests.find((t) => t.id === testId);
    if (!test) throw new Error('Test not found');

    const answers = (body.answers as Record<string, number>) || {};
    const timeTakenSeconds = Number(body.timeTakenSeconds || 60);
    let score = 0;
    let correctCount = 0;
    let wrongCount = 0;
    const breakdown = test.questions.map((q) => {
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
        correctIndex: q.correctIndex ?? 0,
        isCorrect,
        marks: q.marks,
        explanation: q.explanation || '',
      };
    });

    const attemptId = genId('att');
    db.attempts.push({
      id: attemptId,
      test_id: test.id,
      user_id: user.id,
      score,
      total_marks: test.total_marks,
      correct_count: correctCount,
      total_questions: test.questions.length,
      time_taken_seconds: timeTakenSeconds,
      submitted_at: nowIso,
    });

    const pct = test.total_marks > 0 ? (score / test.total_marks) * 100 : 0;
    let newCertificate: { title: string; certificate_code: string } | null = null;
    if (pct >= 60) {
      const certTitle = `Merit Achievement — ${test.title}`;
      if (!db.certificates.some((c) => c.user_id === user.id && c.title === certTitle)) {
        const certCode = `PRM-CERT-${Date.now().toString().slice(-6)}`;
        db.certificates.push({
          id: genId('cert'),
          user_id: user.id,
          course_id: test.course_id,
          course_title: db.courses[0]?.title || DEFAULT_COURSE_TITLE,
          title: certTitle,
          certificate_code: certCode,
          issued_at: nowIso,
        });
        newCertificate = { title: certTitle, certificate_code: certCode };
      }
    }

    await persistNativeState();
    if (user.role === 'student') {
      syncSingleStudentToCloud(db, user.id).catch(() => {});
    }

    return {
      attempt: {
        id: attemptId,
        score,
        total_marks: test.total_marks,
        correct_count: correctCount,
        wrong_count: wrongCount,
        time_taken_seconds: timeTakenSeconds,
        submitted_at: nowIso,
      },
      breakdown,
      newCertificate,
    } as T;
  }

  if (pathname.startsWith('/api/tests/') && method === 'GET') {
    const user = requireCurrentUser(db);
    assertBatchUnlockedLocal(user);
    const testId = pathname.split('/').pop()!;
    await syncCloudToMemoryDb(db, true);
    const test = db.tests.find((t) => t.id === testId);
    if (!test) throw new Error('Test not found');
    const isAdmin = user.role === 'admin';
    const detail: TestDetail = {
      id: test.id,
      title: test.title,
      subject: test.subject,
      description: test.description,
      duration_minutes: test.duration_minutes,
      total_marks: test.total_marks,
      scheduled_date: test.scheduled_date,
      questions: test.questions.map((q) => ({
        id: q.id,
        question: q.question,
        options: q.options,
        marks: q.marks,
        ...(isAdmin ? { correctIndex: q.correctIndex ?? 0, explanation: q.explanation || '' } : {}),
      })),
    };
    return { test: detail } as T;
  }

  // ==================== LIVE CLASSES (SUPABASE CLOUD) ====================
  if (pathname === '/api/live-classes' && method === 'GET') {
    const user = requireCurrentUser(db);
    if (!isStoredUserUnlocked(user)) {
      return { classes: [], locked: true } as T;
    }
    await syncCloudToMemoryDb(db);
    const isAdmin = user.role === 'admin';
    const classes = db.liveClasses.map((lc) => {
      const effStatus = computeEffectiveStatus(lc);
      return {
        ...lc,
        effective_status: effStatus,
        has_reminder: db.reminders.some((r) => r.user_id === user.id && r.live_class_id === lc.id),
        meeting_url: isAdmin || effStatus === 'live' ? lc.meeting_url : '',
      };
    });
    return { classes } as T;
  }

  if (pathname.startsWith('/api/live-classes/') && pathname.endsWith('/reminder') && method === 'POST') {
    const user = requireCurrentUser(db);
    assertBatchUnlockedLocal(user);
    const lcId = pathname.split('/')[3];
    const existingIdx = db.reminders.findIndex((r) => r.user_id === user.id && r.live_class_id === lcId);
    let hasReminder = false;
    if (existingIdx >= 0) {
      db.reminders.splice(existingIdx, 1);
    } else {
      db.reminders.push({ user_id: user.id, live_class_id: lcId });
      hasReminder = true;
    }
    await persistNativeState();
    return { hasReminder } as T;
  }

  // ==================== PROGRESS & DOWNLOADS ====================
  if (pathname === '/api/progress' && method === 'GET') {
    const user = requireCurrentUser(db);
    if (!isStoredUserUnlocked(user)) {
      const emptySummary: ProgressSummary = {
        totalLectures: 0,
        completedLectures: 0,
        totalDpps: 0,
        completedDpps: 0,
        totalTests: 0,
        attemptedTests: 0,
        avgScorePercent: 0,
      };
      return { summary: emptySummary, continueLearning: [], locked: true } as T;
    }
    await syncCloudToMemoryDb(db);
    const lectures = db.materials.filter((m) => m.category === 'lectures');
    const dpps = db.materials.filter((m) => m.category === 'dpps');
    const userProg = db.progress.filter((p) => p.user_id === user.id);
    const completedLectures = lectures.filter((l) => userProg.some((p) => p.material_id === l.id && p.completed === 1)).length;
    const completedDpps = dpps.filter((d) => userProg.some((p) => p.material_id === d.id && p.dpp_completed === 1)).length;
    const userAttempts = db.attempts.filter((a) => a.user_id === user.id);
    const attemptedTestIds = new Set(userAttempts.map((a) => a.test_id));
    const avgScorePercent =
      userAttempts.length > 0
        ? Math.round(
            userAttempts.reduce((acc, a) => acc + (a.total_marks > 0 ? (a.score / a.total_marks) * 100 : 0), 0) /
              userAttempts.length
          )
        : 0;

    const summary: ProgressSummary = {
      totalLectures: lectures.length,
      completedLectures,
      totalDpps: dpps.length,
      completedDpps,
      totalTests: db.tests.length,
      attemptedTests: attemptedTestIds.size,
      avgScorePercent,
    };

    const continueLearning = lectures
      .map((l) => {
        const p = userProg.find((x) => x.material_id === l.id);
        return { ...l, watched_seconds: p?.watched_seconds ?? 0, is_completed: p?.completed ?? 0 };
      })
      .slice(0, 4);

    return { summary, continueLearning } as T;
  }

  if (pathname === '/api/progress/lecture' && method === 'POST') {
    const user = requireCurrentUser(db);
    assertBatchUnlockedLocal(user);
    const materialId = String(body.materialId || '');
    const watchedSeconds = Number(body.watchedSeconds || 0);
    const durationSeconds = Number(body.durationSeconds || 0);
    const completed = body.completed ? 1 : 0;
    const existing = db.progress.find((p) => p.user_id === user.id && p.material_id === materialId);
    if (existing) {
      existing.watched_seconds = Math.max(existing.watched_seconds, watchedSeconds);
      existing.duration_seconds = durationSeconds || existing.duration_seconds;
      existing.completed = existing.completed || completed;
      existing.last_accessed_at = nowIso;
    } else {
      db.progress.push({
        user_id: user.id,
        material_id: materialId,
        watched_seconds: watchedSeconds,
        duration_seconds: durationSeconds,
        completed,
        dpp_completed: 0,
        last_accessed_at: nowIso,
      });
    }
    await persistNativeState();
    if (user.role === 'student') {
      syncSingleStudentToCloud(db, user.id).catch(() => {});
    }
    return { success: true } as T;
  }

  if (pathname === '/api/progress/dpp' && method === 'POST') {
    const user = requireCurrentUser(db);
    assertBatchUnlockedLocal(user);
    const materialId = String(body.materialId || '');
    const completed = body.completed ? 1 : 0;
    const existing = db.progress.find((p) => p.user_id === user.id && p.material_id === materialId);
    if (existing) {
      existing.dpp_completed = completed;
      existing.last_accessed_at = nowIso;
    } else {
      db.progress.push({
        user_id: user.id,
        material_id: materialId,
        watched_seconds: 0,
        duration_seconds: 0,
        completed: 0,
        dpp_completed: completed,
        last_accessed_at: nowIso,
      });
    }
    await persistNativeState();
    if (user.role === 'student') {
      syncSingleStudentToCloud(db, user.id).catch(() => {});
    }
    return { success: true } as T;
  }

  if (pathname === '/api/downloads' && method === 'GET') {
    const user = requireCurrentUser(db);
    if (!isStoredUserUnlocked(user)) {
      return { downloads: [], locked: true } as T;
    }
    const userDls = db.downloads.filter((d) => d.user_id === user.id);
    const downloads = userDls
      .map((d) => {
        const mat = db.materials.find((m) => m.id === d.material_id);
        return mat ? { ...mat, is_downloaded: 1, downloaded_at: d.downloaded_at } : null;
      })
      .filter(Boolean);
    return { downloads } as T;
  }

  if (pathname === '/api/downloads' && method === 'POST') {
    const user = requireCurrentUser(db);
    assertBatchUnlockedLocal(user);
    const materialId = String(body.materialId || '');
    if (!db.downloads.some((d) => d.user_id === user.id && d.material_id === materialId)) {
      db.downloads.push({ user_id: user.id, material_id: materialId, downloaded_at: nowIso });
      await persistNativeState();
    }
    return { success: true } as T;
  }

  if (pathname.startsWith('/api/downloads/') && method === 'DELETE') {
    const user = requireCurrentUser(db);
    const matId = pathname.split('/').pop()!;
    db.downloads = db.downloads.filter((d) => !(d.user_id === user.id && d.material_id === matId));
    await persistNativeState();
    return { success: true } as T;
  }

  // ==================== NOTIFICATIONS & SUPPORT ====================
  if (pathname === '/api/notifications' && method === 'GET') {
    const user = requireCurrentUser(db);
    await syncCloudToMemoryDb(db);
    const items: NotificationItem[] = db.notifications
      .filter((n) => !n.user_id || n.user_id === user.id)
      .map((n) => ({
        ...n,
        is_read: db.notificationReads.some((r) => r.user_id === user.id && r.notification_id === n.id) ? 1 : 0,
      }));
    const unreadCount = items.filter((n) => n.is_read === 0).length;
    return { notifications: items, unreadCount } as T;
  }

  if (pathname === '/api/notifications/read-all' && method === 'POST') {
    const user = requireCurrentUser(db);
    for (const n of db.notifications) {
      if (!db.notificationReads.some((r) => r.user_id === user.id && r.notification_id === n.id)) {
        db.notificationReads.push({ user_id: user.id, notification_id: n.id });
      }
    }
    return { success: true } as T;
  }

  if (pathname.startsWith('/api/notifications/') && pathname.endsWith('/read') && method === 'POST') {
    const user = requireCurrentUser(db);
    const notifId = pathname.split('/')[3];
    if (!db.notificationReads.some((r) => r.user_id === user.id && r.notification_id === notifId)) {
      db.notificationReads.push({ user_id: user.id, notification_id: notifId });
    }
    return { success: true } as T;
  }

  if (pathname === '/api/support' && method === 'GET') {
    const user = requireCurrentUser(db);
    return { tickets: db.tickets.filter((t) => t.user_id === user.id) } as T;
  }

  if (pathname === '/api/support' && method === 'POST') {
    const user = requireCurrentUser(db);
    const ticket: StoredSupportTicket = {
      id: genId('tkt'),
      user_id: user.id,
      subject: String(body.subject || 'General Inquiry').trim(),
      message: String(body.message || '').trim(),
      status: 'Open',
      created_at: nowIso,
    };
    db.tickets.unshift(ticket);
    return { ticket } as T;
  }

  // ==================== ADMIN (DIRECT SUPABASE CLOUD MUTATIONS) ====================
  if (pathname === '/api/admin/overview' && method === 'GET') {
    requireAdminUser(db);
    await syncAllStudentsWithCloud(db, false);
    return {
      students: db.users.filter((u) => u.role === 'student').length,
      materials: db.materials.length,
      tests: db.tests.length,
      liveClasses: db.liveClasses.length,
      attempts: db.attempts.length,
    } as T;
  }

  const buildLocalAdminStudentsList = (q: string, cloudSynced: boolean): AdminStudent[] =>
    db.users
      .filter(
        (u) =>
          u.role === 'student' &&
          (!q ||
            u.fullName.toLowerCase().includes(q) ||
            u.mobile.includes(q) ||
            u.studentCode.toLowerCase().includes(q))
      )
      .map((u) => {
        const snap = buildLocalStudentSnapshot(db, u.id);
        const watchedLectures = snap?.watchedLectures || [];
        const testAttempts = snap?.testAttempts || [];
        const completedDpps = snap?.completedDpps || [];
        const avgScore =
          testAttempts.length > 0
            ? Math.round(testAttempts.reduce((acc, a) => acc + a.percentage, 0) / testAttempts.length)
            : 0;
        const timestamps = [
          ...watchedLectures.map((l) => l.last_accessed_at),
          ...testAttempts.map((a) => a.submitted_at),
          ...completedDpps.map((d) => d.completed_at),
        ]
          .filter(Boolean)
          .sort();
        return {
          id: u.id,
          student_code: u.studentCode,
          full_name: u.fullName,
          mobile: u.mobile,
          email: u.email,
          class_name: u.className,
          batch_name: normalizeBrandText(u.batchName || 'Prime Study'),
          is_active: u.isActive ? 1 : 0,
          batch_unlocked: u.batchUnlocked ? 1 : 0,
          created_at: u.createdAt,
          watched_lectures_count: watchedLectures.length,
          completed_lectures: watchedLectures.filter((l) => l.completed).length,
          completed_dpps_count: completedDpps.length,
          test_attempts_count: testAttempts.length,
          avg_test_score_percent: avgScore,
          last_activity_at: timestamps.length > 0 ? timestamps[timestamps.length - 1] : null,
          cloud_synced: cloudSynced,
        };
      });

  if (pathname === '/api/admin/students' && method === 'GET') {
    requireAdminUser(db);
    const q = (params.get('q') || '').toLowerCase();
    const syncInfo = await syncAllStudentsWithCloud(db, true);
    const students = buildLocalAdminStudentsList(q, syncInfo.cloudSynced);
    return {
      students,
      cloudSynced: syncInfo.cloudSynced,
      cloudSyncError: syncInfo.cloudSyncError || null,
    } as T;
  }

  if (pathname === '/api/admin/students/sync' && method === 'POST') {
    requireCloudAdminPasscode(db);
    const syncInfo = await syncAllStudentsWithCloud(db, true);
    if (syncInfo.cloudSyncError) {
      throw new Error(syncInfo.cloudSyncError);
    }
    return {
      success: true,
      pushedCount: syncInfo.pushedCount,
      pulledCount: syncInfo.pulledCount,
      students: buildLocalAdminStudentsList('', true),
    } as T;
  }

  if (pathname.startsWith('/api/admin/students/') && pathname.endsWith('/activity') && method === 'GET') {
    requireAdminUser(db);
    const studentId = pathname.split('/')[4];
    const syncInfo = await syncAllStudentsWithCloud(db, true);
    const snap = buildLocalStudentSnapshot(db, studentId);
    if (!snap) throw new Error('Student not found.');
    const summary = buildLocalAdminStudentsList('', syncInfo.cloudSynced).find((s) => s.id === studentId);
    const detail: StudentActivityDetail = {
      student: summary || {
        ...snap.student,
        watched_lectures_count: snap.watchedLectures.length,
        completed_lectures: snap.watchedLectures.filter((l) => l.completed).length,
        completed_dpps_count: snap.completedDpps.length,
        test_attempts_count: snap.testAttempts.length,
        avg_test_score_percent: 0,
        last_activity_at: null,
        cloud_synced: syncInfo.cloudSynced,
      },
      watchedLectures: snap.watchedLectures,
      testAttempts: snap.testAttempts,
      completedDpps: snap.completedDpps,
      cloudSynced: syncInfo.cloudSynced,
      syncNote: syncInfo.cloudSyncError || (syncInfo.cloudSynced ? 'Synced with Supabase cloud' : 'Local memory view'),
    };
    return detail as T;
  }

  if (pathname.startsWith('/api/admin/students/') && method === 'PATCH') {
    requireAdminUser(db);
    const id = pathname.split('/').pop()!;
    const st = db.users.find((u) => u.id === id);
    if (st) {
      st.isActive = Boolean(body.isActive);
      st.updatedAt = nowIso;
      syncSingleStudentToCloud(db, st.id).catch(() => {});
    }
    return { success: true } as T;
  }

  if (pathname === '/api/admin/courses' && method === 'POST') {
    const passcode = requireCloudAdminPasscode(db);
    const title = String(body.title || '').trim();
    if (title.length < 2) throw new Error('Course title is required.');

    const id = genId('crs');
    let bannerUrl = normalizeProvidedUrl(String(body.bannerUrl || body.banner_url || ''));
    const uploadedBannerBase64 =
      typeof body.uploadedBannerBase64 === 'string' ? body.uploadedBannerBase64 : '';
    if (uploadedBannerBase64.startsWith('data:image/')) {
      const uploaded = await uploadBatchFile(passcode, uploadedBannerBase64, `${id}_banner`);
      bannerUrl = uploaded.publicUrl;
    }

    const cloudRecord = {
      id,
      title,
      class_name: String(body.className ?? body.class_name ?? '10th').trim(),
      academic_session: String(body.academicSession ?? body.academic_session ?? '').trim(),
      description: String(body.description || '').trim(),
      banner_url: bannerUrl,
      logo_url: '',
      price_label: 'Purchase',
      is_active: 1,
      created_at: nowIso,
      updated_at: nowIso,
    };
    await upsertBatchEntity(passcode, 'course', cloudRecord);

    const course: Course = {
      id,
      title: cloudRecord.title,
      class_name: cloudRecord.class_name,
      academic_session: cloudRecord.academic_session,
      description: cloudRecord.description,
      banner_url: cloudRecord.banner_url,
      logo_url: '',
      price_label: 'Purchase',
    };
    db.courses.push(course);
    invalidateBatchPullCache();
    return { success: true, id: course.id, course } as T;
  }

  if (pathname.startsWith('/api/admin/courses/') && method === 'PUT') {
    const passcode = requireCloudAdminPasscode(db);
    const id = pathname.split('/').pop()!;
    const c = db.courses.find((x) => x.id === id);
    if (!c) throw new Error('Course not found.');

    const title = String(body.title || c.title).trim();
    if (title.length < 2) throw new Error('Course title is required.');

    let bannerUrl =
      body.bannerUrl !== undefined ? normalizeProvidedUrl(String(body.bannerUrl || '')) : c.banner_url;
    const uploadedBannerBase64 =
      typeof body.uploadedBannerBase64 === 'string' ? body.uploadedBannerBase64 : '';
    if (uploadedBannerBase64.startsWith('data:image/')) {
      const uploaded = await uploadBatchFile(passcode, uploadedBannerBase64, `${id}_banner`);
      bannerUrl = uploaded.publicUrl;
    }

    const cloudRecord = {
      id,
      title,
      class_name: String(body.className ?? body.class_name ?? c.class_name).trim(),
      academic_session: String(body.academicSession ?? body.academic_session ?? c.academic_session).trim(),
      description: String(body.description ?? c.description).trim(),
      banner_url: bannerUrl,
      logo_url: c.logo_url || '',
      price_label: c.price_label || '',
      is_active: 1,
      created_at: c.created_at || nowIso,
      updated_at: nowIso,
    };
    await upsertBatchEntity(passcode, 'course', cloudRecord);

    c.title = cloudRecord.title;
    c.class_name = cloudRecord.class_name;
    c.academic_session = cloudRecord.academic_session;
    c.description = cloudRecord.description;
    c.banner_url = cloudRecord.banner_url;
    invalidateBatchPullCache();
    return { success: true, course: c } as T;
  }

  if (pathname.startsWith('/api/admin/courses/') && method === 'DELETE') {
    const passcode = requireCloudAdminPasscode(db);
    const id = pathname.split('/').pop()!;
    await deleteBatchEntity(passcode, 'course', id);
    db.courses = db.courses.filter((x) => x.id !== id);
    invalidateBatchPullCache();
    return { success: true } as T;
  }

  if (pathname === '/api/admin/materials' && method === 'POST') {
    const passcode = requireCloudAdminPasscode(db);
    const category = (body.category as MaterialCategory) || 'notes';
    const title = String(body.title || '').trim();
    const subject = String(body.subject || '').trim();
    if (title.length < 3 || subject.length < 2) {
      throw new Error('Title and subject are required.');
    }

    const id = genId('mat');
    let courseId = String(body.courseId ?? body.course_id ?? '').trim();
    if (!courseId && db.courses.length > 0) {
      courseId = db.courses[0].id;
    }

    const uploadedFileBase64 = typeof body.uploadedFileBase64 === 'string' ? body.uploadedFileBase64 : '';
    const uploadedThumbBase64 = typeof body.uploadedThumbnailBase64 === 'string' ? body.uploadedThumbnailBase64 : '';
    let fileUrl = normalizeProvidedUrl(String(body.fileUrl ?? body.file_url ?? ''));
    let videoUrl = normalizeProvidedUrl(String(body.videoUrl ?? body.video_url ?? ''));
    let thumbnailUrl = normalizeProvidedUrl(String(body.thumbnailUrl ?? body.thumbnail_url ?? ''));
    let fileSizeLabel = String(body.fileSizeLabel ?? body.file_size_label ?? '').trim();

    if (uploadedThumbBase64.startsWith('data:image/')) {
      const uploadedThumb = await uploadBatchFile(passcode, uploadedThumbBase64, `${id}_thumb`);
      thumbnailUrl = uploadedThumb.publicUrl;
    }

    if (uploadedFileBase64.startsWith('data:application/pdf')) {
      const uploadedPdf = await uploadBatchFile(passcode, uploadedFileBase64, id);
      fileUrl = uploadedPdf.publicUrl;
      if (!fileSizeLabel) {
        fileSizeLabel = `${Math.max(0.1, Number((uploadedPdf.sizeBytes / (1024 * 1024)).toFixed(1)))} MB PDF`;
      }
    } else if (uploadedFileBase64.startsWith('data:video/')) {
      const uploadedVid = await uploadBatchFile(passcode, uploadedFileBase64, id);
      videoUrl = uploadedVid.publicUrl;
      if (!fileSizeLabel) {
        fileSizeLabel = `${Math.max(0.1, Number((uploadedVid.sizeBytes / (1024 * 1024)).toFixed(1)))} MB Video`;
      }
    }

    const durationSeconds = Number(body.durationSeconds ?? body.duration_seconds ?? 0);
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

    const mat: StudyMaterial = {
      id,
      course_id: courseId,
      category,
      subject,
      title,
      description: String(body.description || '').trim(),
      teacher_name: String(body.teacherName ?? body.teacher_name ?? '').trim(),
      file_url: fileUrl,
      video_url: videoUrl,
      thumbnail_url: thumbnailUrl,
      duration_seconds: category === 'lectures' ? durationSeconds : 0,
      file_size_label: fileSizeLabel,
      chapter_number: Number(body.chapterNumber ?? body.chapter_number ?? 1),
      content_body: String(body.contentBody ?? body.content_body ?? '').trim(),
      created_at: nowIso,
    };

    await upsertBatchEntity(passcode, 'material', { ...mat });

    db.materials.unshift(mat);
    if (category === 'lectures' || category === 'dpps') {
      const notif = {
        id: genId('notif'),
        user_id: null,
        type: category === 'lectures' ? 'new_lecture' : 'new_dpp',
        title: category === 'lectures' ? `New Lecture: ${title}` : `New DPP: ${title}`,
        message: `${subject}${mat.teacher_name ? ` — ${mat.teacher_name}` : ''}`,
        target_screen: 'course_category',
        target_id: category,
        created_at: nowIso,
      };
      await upsertBatchEntity(passcode, 'notification', notif);
      db.notifications.unshift(notif);
    }
    invalidateBatchPullCache();
    return { success: true, id, material: mat } as T;
  }

  if (pathname.startsWith('/api/admin/materials/') && method === 'PUT') {
    const passcode = requireCloudAdminPasscode(db);
    const id = pathname.split('/').pop()!;
    const existing = db.materials.find((m) => m.id === id);
    if (!existing) throw new Error('Study material not found.');

    const category = (body.category as MaterialCategory) || existing.category;
    const title = String(body.title ?? existing.title).trim();
    const subject = String(body.subject ?? existing.subject).trim();
    if (title.length < 3 || subject.length < 2) {
      throw new Error('Title and subject are required.');
    }

    let fileUrl = body.fileUrl !== undefined ? normalizeProvidedUrl(String(body.fileUrl)) : existing.file_url;
    let videoUrl = body.videoUrl !== undefined ? normalizeProvidedUrl(String(body.videoUrl)) : existing.video_url;
    let thumbnailUrl =
      body.thumbnailUrl !== undefined ? normalizeProvidedUrl(String(body.thumbnailUrl)) : existing.thumbnail_url;
    let fileSizeLabel = String(body.fileSizeLabel ?? existing.file_size_label).trim();

    const uploadedFileBase64 = typeof body.uploadedFileBase64 === 'string' ? body.uploadedFileBase64 : '';
    const uploadedThumbBase64 = typeof body.uploadedThumbnailBase64 === 'string' ? body.uploadedThumbnailBase64 : '';

    if (uploadedThumbBase64.startsWith('data:image/')) {
      const uploadedThumb = await uploadBatchFile(passcode, uploadedThumbBase64, `${id}_thumb`);
      thumbnailUrl = uploadedThumb.publicUrl;
    }
    if (uploadedFileBase64.startsWith('data:application/pdf')) {
      const uploadedPdf = await uploadBatchFile(passcode, uploadedFileBase64, id);
      fileUrl = uploadedPdf.publicUrl;
      fileSizeLabel = `${Math.max(0.1, Number((uploadedPdf.sizeBytes / (1024 * 1024)).toFixed(1)))} MB PDF`;
    } else if (uploadedFileBase64.startsWith('data:video/')) {
      const uploadedVid = await uploadBatchFile(passcode, uploadedFileBase64, id);
      videoUrl = uploadedVid.publicUrl;
      fileSizeLabel = `${Math.max(0.1, Number((uploadedVid.sizeBytes / (1024 * 1024)).toFixed(1)))} MB Video`;
    }

    const durationSeconds = Number(body.durationSeconds ?? existing.duration_seconds ?? 0);
    const updated: StudyMaterial = {
      ...existing,
      course_id: String(body.courseId ?? existing.course_id).trim(),
      category,
      subject,
      title,
      description: String(body.description ?? existing.description).trim(),
      teacher_name: String(body.teacherName ?? existing.teacher_name).trim(),
      file_url: fileUrl,
      video_url: videoUrl,
      thumbnail_url: thumbnailUrl,
      duration_seconds: category === 'lectures' ? durationSeconds : 0,
      file_size_label: fileSizeLabel,
      chapter_number: Number(body.chapterNumber ?? existing.chapter_number ?? 1),
      content_body: String(body.contentBody ?? existing.content_body).trim(),
    };

    await upsertBatchEntity(passcode, 'material', { ...updated });
    const idx = db.materials.findIndex((m) => m.id === id);
    if (idx !== -1) db.materials[idx] = updated;
    invalidateBatchPullCache();
    return { success: true, material: updated } as T;
  }

  if (pathname.startsWith('/api/admin/materials/') && method === 'DELETE') {
    const passcode = requireCloudAdminPasscode(db);
    const id = pathname.split('/').pop()!;
    await deleteBatchEntity(passcode, 'material', id);
    db.materials = db.materials.filter((m) => m.id !== id);
    invalidateBatchPullCache();
    return { success: true } as T;
  }

  if (pathname === '/api/admin/tests' && method === 'POST') {
    const passcode = requireCloudAdminPasscode(db);
    const title = String(body.title || '').trim();
    const subject = String(body.subject || '').trim();
    const rawQuestions = Array.isArray(body.questions) ? (body.questions as TestQuestion[]) : [];
    if (title.length < 3 || subject.length < 2 || rawQuestions.length === 0) {
      throw new Error('Test title, subject, and at least one question are required.');
    }
    const questions: TestQuestion[] = rawQuestions.map((q, idx) => ({
      id: q.id || `q_${idx + 1}_${Date.now().toString(36)}`,
      question: String(q.question || '').trim(),
      options: Array.isArray(q.options) ? q.options.map((o) => String(o).trim()).slice(0, 4) : ['A', 'B', 'C', 'D'],
      correctIndex: Math.max(0, Math.min(3, Number(q.correctIndex || 0))),
      marks: Math.max(1, Math.min(20, Number(q.marks || 4))),
      explanation: String(q.explanation || '').trim(),
    }));
    const totalMarks = questions.reduce((acc, q) => acc + Number(q.marks || 4), 0);
    const durationMinutes = Number(body.durationMinutes ?? body.duration_minutes ?? 30);
    const test: StoredTest = {
      id: genId('test'),
      course_id: String(body.courseId ?? body.course_id ?? '').trim(),
      title,
      subject,
      description: String(body.description || '').trim(),
      duration_minutes: durationMinutes,
      total_marks: totalMarks,
      scheduled_date: String(body.scheduledDate ?? body.scheduled_date ?? nowIso.slice(0, 10)),
      questions,
      is_published: true,
      created_at: nowIso,
    };

    const notif = {
      id: genId('notif'),
      user_id: null,
      type: 'new_test',
      title: `New Test Published: ${title}`,
      message: `${subject} (${totalMarks} Marks · ${durationMinutes} mins) is now available in Tests.`,
      target_screen: 'tests',
      target_id: test.id,
      created_at: nowIso,
    };

    await upsertBatchEntity(passcode, 'test', {
      id: test.id,
      course_id: test.course_id,
      title: test.title,
      subject: test.subject,
      description: test.description,
      duration_minutes: test.duration_minutes,
      total_marks: test.total_marks,
      scheduled_date: test.scheduled_date,
      questions_json: JSON.stringify(test.questions),
      is_published: 1,
      created_at: test.created_at,
    });
    await upsertBatchEntity(passcode, 'notification', notif);

    db.tests.unshift(test);
    db.notifications.unshift(notif);
    invalidateBatchPullCache();
    return { success: true, id: test.id, test } as T;
  }

  if (pathname.startsWith('/api/admin/tests/') && method === 'PUT') {
    const passcode = requireCloudAdminPasscode(db);
    const id = pathname.split('/').pop()!;
    const existing = db.tests.find((t) => t.id === id);
    if (!existing) throw new Error('Test not found.');

    const title = String(body.title ?? existing.title).trim();
    const subject = String(body.subject ?? existing.subject).trim();
    const rawQuestions = Array.isArray(body.questions) ? (body.questions as TestQuestion[]) : existing.questions;
    if (title.length < 3 || subject.length < 2 || rawQuestions.length === 0) {
      throw new Error('Test title, subject, and at least one question are required.');
    }
    const questions: TestQuestion[] = rawQuestions.map((q, idx) => ({
      id: q.id || `q_${idx + 1}_${Date.now().toString(36)}`,
      question: String(q.question || '').trim(),
      options: Array.isArray(q.options) ? q.options.map((o) => String(o).trim()).slice(0, 4) : ['A', 'B', 'C', 'D'],
      correctIndex: Math.max(0, Math.min(3, Number(q.correctIndex || 0))),
      marks: Math.max(1, Math.min(20, Number(q.marks || 4))),
      explanation: String(q.explanation || '').trim(),
    }));
    const totalMarks = questions.reduce((acc, q) => acc + Number(q.marks || 4), 0);
    const durationMinutes = Number(body.durationMinutes ?? existing.duration_minutes);

    const updated: StoredTest = {
      ...existing,
      course_id: String(body.courseId ?? existing.course_id).trim(),
      title,
      subject,
      description: String(body.description ?? existing.description).trim(),
      duration_minutes: durationMinutes,
      total_marks: totalMarks,
      scheduled_date: String(body.scheduledDate ?? existing.scheduled_date),
      questions,
    };

    await upsertBatchEntity(passcode, 'test', {
      id: updated.id,
      course_id: updated.course_id,
      title: updated.title,
      subject: updated.subject,
      description: updated.description,
      duration_minutes: updated.duration_minutes,
      total_marks: updated.total_marks,
      scheduled_date: updated.scheduled_date,
      questions_json: JSON.stringify(updated.questions),
      is_published: 1,
      created_at: updated.created_at,
    });

    const idx = db.tests.findIndex((t) => t.id === id);
    if (idx !== -1) db.tests[idx] = updated;
    invalidateBatchPullCache();
    return { success: true, id: updated.id } as T;
  }

  if (pathname.startsWith('/api/admin/tests/') && method === 'DELETE') {
    const passcode = requireCloudAdminPasscode(db);
    const id = pathname.split('/').pop()!;
    await deleteBatchEntity(passcode, 'test', id);
    db.tests = db.tests.filter((t) => t.id !== id);
    invalidateBatchPullCache();
    return { success: true } as T;
  }

  if (pathname === '/api/admin/live-classes' && method === 'POST') {
    const passcode = requireCloudAdminPasscode(db);
    const title = String(body.title || '').trim();
    const subject = String(body.subject || '').trim();
    const scheduledStart = String(body.scheduledStart ?? body.scheduled_start ?? '');
    const scheduledEnd = String(body.scheduledEnd ?? body.scheduled_end ?? '');
    if (title.length < 3 || !subject || !scheduledStart || !scheduledEnd) {
      throw new Error('Title, subject, start time, and end time are required.');
    }
    const teacherName = String(body.teacherName ?? body.teacher_name ?? '').trim();
    const id = genId('live');
    let thumbnailUrl = normalizeProvidedUrl(String(body.thumbnailUrl ?? body.thumbnail_url ?? ''));
    const uploadedThumbBase64 =
      typeof body.uploadedThumbnailBase64 === 'string' ? body.uploadedThumbnailBase64 : '';
    if (uploadedThumbBase64.startsWith('data:image/')) {
      const uploadedThumb = await uploadBatchFile(passcode, uploadedThumbBase64, `${id}_thumb`);
      thumbnailUrl = uploadedThumb.publicUrl;
    }

    const cloudRecord = {
      id,
      course_id: String(body.courseId ?? body.course_id ?? '').trim(),
      title,
      subject,
      teacher_name: teacherName,
      thumbnail_url: thumbnailUrl,
      scheduled_start: new Date(scheduledStart).toISOString(),
      scheduled_end: new Date(scheduledEnd).toISOString(),
      status_override: String(body.statusOverride ?? body.status_override ?? 'auto'),
      meeting_url: normalizeProvidedUrl(String(body.meetingUrl ?? body.meeting_url ?? '')),
      recording_url: normalizeProvidedUrl(String(body.recordingUrl ?? body.recording_url ?? '')),
      duration_label: String(body.durationLabel ?? body.duration_label ?? '').trim(),
      created_at: nowIso,
    };

    const lc: LiveClassItem = {
      ...cloudRecord,
      effective_status: computeEffectiveStatus(cloudRecord),
      has_reminder: false,
    };

    const notif = {
      id: genId('notif'),
      user_id: null,
      type: lc.effective_status === 'live' ? 'live_starting' : 'live_upcoming',
      title: lc.effective_status === 'live' ? `Live Now: ${title}` : `Scheduled Live Class: ${title}`,
      message: `${subject}${teacherName ? ` by ${teacherName}` : ''}. Tap to open Live Classes.`,
      target_screen: 'live_classes',
      target_id: lc.id,
      created_at: nowIso,
    };

    await upsertBatchEntity(passcode, 'live_class', cloudRecord);
    await upsertBatchEntity(passcode, 'notification', notif);

    db.liveClasses.unshift(lc);
    db.notifications.unshift(notif);
    invalidateBatchPullCache();
    return { success: true, id: lc.id, liveClass: lc } as T;
  }

  if (pathname.startsWith('/api/admin/live-classes/') && method === 'PATCH') {
    const passcode = requireCloudAdminPasscode(db);
    const id = pathname.split('/').pop()!;
    const lc = db.liveClasses.find((x) => x.id === id);
    if (!lc) throw new Error('Live class not found.');

    const nextTitle = body.title !== undefined ? String(body.title).trim() : lc.title;
    const nextSubject = body.subject !== undefined ? String(body.subject).trim() : lc.subject;
    const nextTeacher = body.teacherName !== undefined ? String(body.teacherName).trim() : lc.teacher_name;
    const nextCourseId = body.courseId !== undefined ? String(body.courseId).trim() : lc.course_id;
    const nextStart =
      body.scheduledStart !== undefined ? new Date(String(body.scheduledStart)).toISOString() : lc.scheduled_start;
    const nextEnd =
      body.scheduledEnd !== undefined ? new Date(String(body.scheduledEnd)).toISOString() : lc.scheduled_end;
    const nextStatus = body.statusOverride !== undefined ? String(body.statusOverride) : lc.status_override;
    const nextRecording =
      body.recordingUrl !== undefined ? normalizeProvidedUrl(String(body.recordingUrl)) : lc.recording_url;
    const nextMeeting =
      body.meetingUrl !== undefined ? normalizeProvidedUrl(String(body.meetingUrl)) : lc.meeting_url;

    const cloudRecord = {
      id: lc.id,
      course_id: nextCourseId,
      title: nextTitle,
      subject: nextSubject,
      teacher_name: nextTeacher,
      thumbnail_url: lc.thumbnail_url,
      scheduled_start: nextStart,
      scheduled_end: nextEnd,
      status_override: nextStatus,
      meeting_url: nextMeeting,
      recording_url: nextRecording,
      duration_label: lc.duration_label,
      created_at: lc.created_at,
    };
    await upsertBatchEntity(passcode, 'live_class', cloudRecord);

    Object.assign(lc, cloudRecord);
    lc.effective_status = computeEffectiveStatus(lc);

    if (body.statusOverride === 'live') {
      const notif = {
        id: genId('notif'),
        user_id: null,
        type: 'live_starting',
        title: `Live Class Starting Now: ${lc.title}`,
        message: `${lc.subject} with ${lc.teacher_name} has started! Join now.`,
        target_screen: 'live_classes',
        target_id: lc.id,
        created_at: nowIso,
      };
      await upsertBatchEntity(passcode, 'notification', notif);
      db.notifications.unshift(notif);
    }

    invalidateBatchPullCache();
    return { success: true } as T;
  }

  if (pathname.startsWith('/api/admin/live-classes/') && method === 'DELETE') {
    const passcode = requireCloudAdminPasscode(db);
    const id = pathname.split('/').pop()!;
    await deleteBatchEntity(passcode, 'live_class', id);
    db.liveClasses = db.liveClasses.filter((lc) => lc.id !== id);
    invalidateBatchPullCache();
    return { success: true } as T;
  }

  if (pathname === '/api/admin/notifications' && method === 'POST') {
    const passcode = requireCloudAdminPasscode(db);
    const notif = {
      id: genId('notif'),
      user_id: null,
      type: String(body.type || 'announcement'),
      title: String(body.title || 'Announcement').trim(),
      message: String(body.message || '').trim(),
      target_screen: String(body.targetScreen ?? body.target_screen ?? 'home'),
      target_id: String(body.targetId ?? body.target_id ?? ''),
      created_at: nowIso,
    };
    await upsertBatchEntity(passcode, 'notification', notif);
    db.notifications.unshift(notif);
    invalidateBatchPullCache();
    return { success: true, id: notif.id, notification: notif } as T;
  }

  if (pathname.startsWith('/api/admin/notifications/') && method === 'DELETE') {
    const passcode = requireCloudAdminPasscode(db);
    const id = pathname.split('/').pop()!;
    await deleteBatchEntity(passcode, 'notification', id);
    db.notifications = db.notifications.filter((n) => n.id !== id);
    invalidateBatchPullCache();
    return { success: true } as T;
  }

  if (pathname === '/api/admin/test-results' && method === 'GET') {
    requireAdminUser(db);
    const results = db.attempts.map((a) => {
      const u = db.users.find((x) => x.id === a.user_id);
      const t = db.tests.find((x) => x.id === a.test_id);
      return {
        id: a.id,
        score: a.score,
        total_marks: a.total_marks,
        correct_count: a.correct_count,
        total_questions: a.total_questions,
        time_taken_seconds: a.time_taken_seconds,
        submitted_at: a.submitted_at,
        full_name: u?.fullName || 'Student',
        student_code: u?.studentCode || '',
        mobile: u?.mobile || '',
        test_title: t?.title || '',
        subject: t?.subject || '',
      };
    });
    return { results } as T;
  }

  throw new Error(`Unsupported local endpoint: ${method} ${pathname}`);
}
