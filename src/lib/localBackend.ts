import {
  AdminStudent,
  CertificateItem,
  Course,
  FolderItem,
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
  SupportTicket,
  TestAttachment,
  TestDetail,
  TestQuestion,
  TestSummary,
  UiBundleConfig,
  User,
} from '../types';
import {
  clearDeviceSessionToken,
  loadDeviceSessionToken,
  loadNativeDbState,
  saveDeviceSessionToken,
  saveNativeDbState,
  setCloudAdminPasscodeCache,
} from './persistentSession';
import {
  fetchAllUserProfilesFromSupabase,
  fetchUserProfileFromSupabase,
  signOutSupabaseClient,
  syncStudentActivityDirectToSupabase,
  syncUserProfileToSupabase,
} from './supabaseClient';
import { sendOtpViaSupabase, verifyOtpViaSupabase } from './supabaseOtp';
import {
  deleteBatchEntity,
  invalidateBatchPullCache,
  pullBatchContent,
  uploadBatchFile,
  uploadLargeBatchAsset,
  upsertBatchEntity,
  verifyBatchAdminPasscode,
} from './supabaseBatch';
import { probePublicBackendServer, resolveRemoteServerOrigin } from './remoteOrigin';
import {
  deleteAppUpdateDirectFromSupabaseTable,
  fetchLatestAppUpdate,
  saveAppUpdateDirectToSupabaseTable,
} from './appUpdates';
import { CURRENT_APP_VERSION, isSafeApkDownloadUrl } from './appVersion';
import { fetchLatestUiBundleFromSupabase } from './uiBundle';
import {
  cloneDefaultCourseModules,
  normalizeCourseModules,
} from './courseModules';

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

function normalizePriceLabel(raw: unknown, accessKey?: string): string {
  if (accessKey !== undefined && !String(accessKey).trim()) {
    return 'Free Course';
  }
  const val = String(raw || '').trim();
  if (!val || /included/i.test(val)) {
    return accessKey && String(accessKey).trim() ? 'Purchase' : 'Free Course';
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
  presenceStatus?: string;
  presenceActivity?: string;
  presenceUpdatedAt?: string;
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
  folder_id?: string;
  title: string;
  subject: string;
  description: string;
  thumbnail_url?: string;
  duration_minutes: number;
  total_marks: number;
  scheduled_date: string;
  questions: TestQuestion[];
  attachments?: TestAttachment[];
  external_url?: string;
  is_published: boolean;
  created_at: string;
}

interface StoredAttempt {
  id: string;
  test_id: string;
  user_id: string;
  answers?: Record<string, number>;
  score: number;
  total_marks: number;
  correct_count: number;
  wrong_count?: number;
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
  id: string;
  user_id: string;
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
}

interface StoredSupportTicket {
  id: string;
  user_id: string;
  subject: string;
  message: string;
  status: string;
  admin_reply?: string;
  replied_at?: string;
  resolved_at?: string;
  created_at: string;
  updated_at?: string;
}

interface MemoryDatabase {
  users: StoredUser[];
  currentUserId: string | null;
  currentDeviceSessionToken: string;
  otps: StoredOtp[];
  courses: Course[];
  folders: FolderItem[];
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
  const unlockedIds = Array.isArray(u.unlockedCourseIds) ? u.unlockedCourseIds : [];
  return {
    ...rest,
    batchName: normalizeStudentBatchName(u.batchName),
    batchUnlocked: u.role === 'admin' || Boolean(u.batchUnlocked) || unlockedIds.length > 0,
    unlockedCourseIds: unlockedIds,
    activeSessionToken: u.activeSessionToken || '',
  };
}

function isStoredUserUnlocked(user: StoredUser): boolean {
  const unlockedIds = Array.isArray(user.unlockedCourseIds) ? user.unlockedCourseIds : [];
  return user.role === 'admin' || Boolean(user.batchUnlocked) || unlockedIds.length > 0;
}

function isCourseUnlockedForLocalUser(user: StoredUser, courseId: string, courseAccessKey?: string): boolean {
  if (user.role === 'admin') return true;
  const trimmedKey = String(courseAccessKey || '').trim();
  if (!trimmedKey) {
    // Courses without an admin-set access key are Free Courses open to all students
    return true;
  }
  const unlockedSet = new Set(Array.isArray(user.unlockedCourseIds) ? user.unlockedCourseIds : []);
  if (unlockedSet.has(courseId)) return true;
  if (trimmedKey === 'PRIMESTUDY999+' && Boolean(user.batchUnlocked)) return true;
  return false;
}

function isEntityUnlockedForLocalUser(db: MemoryDatabase, user: StoredUser, courseId: string): boolean {
  if (user.role === 'admin') return true;
  const cid = String(courseId || '').trim();
  if (cid) {
    const course = db.courses.find((c) => c.id === cid);
    if (course) {
      return isCourseUnlockedForLocalUser(user, course.id, course.access_key);
    }
  }
  return isStoredUserUnlocked(user);
}

function assertEntityUnlockedLocal(db: MemoryDatabase, user: StoredUser, courseId: string): void {
  if (!isEntityUnlockedForLocalUser(db, user, courseId)) {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('prime-study-batch-locked', {
          detail: {
            courseId: courseId || undefined,
            message: 'Please enter the Access Key to unlock this course and its study resources.',
          },
        })
      );
    }
    throw new Error('Course locked. Enter the Access Key to unlock study resources.');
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
    folders: [],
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
        folders?: FolderItem[];
        progress?: StoredProgress[];
        attempts?: StoredAttempt[];
        downloads?: StoredDownload[];
        purchases?: (PurchaseItem & { user_id: string })[];
        certificates?: (CertificateItem & { user_id: string })[];
        notificationReads?: { user_id: string; notification_id: string }[];
        reminders?: { user_id: string; live_class_id: string }[];
        tickets?: StoredSupportTicket[];
        otps?: StoredOtp[];
        cloudAdminPasscode?: string;
      }>(),
      loadDeviceSessionToken(),
    ]);

    if (savedState) {
      if (Array.isArray(savedState.users)) memoryDb.users = savedState.users;
      if (savedState.currentUserId !== undefined) memoryDb.currentUserId = savedState.currentUserId;
      if (typeof savedState.currentDeviceSessionToken === 'string') {
        memoryDb.currentDeviceSessionToken = savedState.currentDeviceSessionToken;
      }
      if (typeof savedState.cloudAdminPasscode === 'string' && savedState.cloudAdminPasscode.trim()) {
        activeAdminPasscodeMemory = savedState.cloudAdminPasscode.trim();
        setCloudAdminPasscodeCache(activeAdminPasscodeMemory);
      }
      if (Array.isArray(savedState.folders)) memoryDb.folders = savedState.folders;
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
    cloudAdminPasscode: activeAdminPasscodeMemory,
    folders: memoryDb.folders,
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

function dispatchSuspendedEvent(user: Pick<StoredUser, 'mobile' | 'fullName'>, message?: string): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('prime-study-account-suspended', {
        detail: {
          mobile: user.mobile,
          fullName: user.fullName,
          message: message || 'Your account has been suspended by an administrator.',
        },
      })
    );
  }
}

function requireCurrentUser(db: MemoryDatabase): StoredUser {
  const user = db.users.find((u) => u.id === db.currentUserId);
  if (!user) {
    throw new Error('Authentication required');
  }
  if (user.role === 'admin' || user.mobile === '9999999999') {
    if (!user.isActive) user.isActive = true;
    return user;
  }
  if (!user.isActive) {
    dispatchSuspendedEvent(user);
    throw new Error('Your account has been suspended by an administrator.');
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
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('prime-study-admin-reverify', {
          detail: {
            message: 'Please verify your Server Admin Passcode to publish cloud updates.',
          },
        })
      );
    }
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

const LOCAL_PRESENCE_TIMEOUT_MS = 25_000;
const localPresenceLastCloudSync = new Map<string, number>();

function isLocalStudentOnline(status: unknown, updatedAt: unknown): boolean {
  if (String(status || '').trim().toLowerCase() !== 'active') return false;
  const ts = Date.parse(String(updatedAt || ''));
  if (Number.isNaN(ts)) return false;
  return Date.now() - ts <= LOCAL_PRESENCE_TIMEOUT_MS;
}

interface LocalStudentActivitySnapshot {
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
  watchedLectures: StudentWatchedLecture[];
  testAttempts: StudentTestAttempt[];
  completedDpps: StudentCompletedDpp[];
  supportTickets?: StoredSupportTicket[];
  downloads?: StoredDownload[];
  certificates?: (CertificateItem & { user_id?: string })[];
  liveClassReminders?: { live_class_id: string }[];
  readNotificationIds?: string[];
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

  const supportTickets: StoredSupportTicket[] = db.tickets
    .filter((t) => t.user_id === user.id)
    .map((t) => ({
      ...t,
      admin_reply: t.admin_reply || '',
      replied_at: t.replied_at || '',
      resolved_at: t.resolved_at || '',
      updated_at: t.updated_at || t.created_at,
    }))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));

  const downloads = db.downloads
    .filter((d) => d.user_id === user.id)
    .sort((a, b) => b.downloaded_at.localeCompare(a.downloaded_at));

  const certificates = db.certificates
    .filter((c) => c.user_id === user.id)
    .sort((a, b) => b.issued_at.localeCompare(a.issued_at));

  const liveClassReminders = db.reminders
    .filter((r) => r.user_id === user.id)
    .map((r) => ({ live_class_id: r.live_class_id }));

  const readNotificationIds = db.notificationReads
    .filter((r) => r.user_id === user.id)
    .map((r) => r.notification_id);

  return {
    student: {
      id: user.id,
      student_code: user.studentCode,
      full_name: user.fullName,
      mobile: user.mobile,
      email: user.email,
      avatar_url: user.avatarUrl || '',
      class_name: user.className,
      batch_name: normalizeStudentBatchName(user.batchName),
      is_active: user.isActive ? 1 : 0,
      batch_unlocked: user.batchUnlocked ? 1 : 0,
      unlocked_course_ids: Array.isArray(user.unlockedCourseIds) ? user.unlockedCourseIds : [],
      active_session_token: user.activeSessionToken || '',
      presence_status: user.presenceStatus || 'inactive',
      presence_activity: user.presenceActivity || '',
      presence_updated_at: user.presenceUpdatedAt || '',
      created_at: user.createdAt,
    },
    watchedLectures,
    testAttempts,
    completedDpps,
    supportTickets,
    downloads,
    certificates,
    liveClassReminders,
    readNotificationIds,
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
    avatar_url: snapshot.student.avatar_url || '',
    role: 'student',
    class_name: snapshot.student.class_name,
    batch_name: snapshot.student.batch_name,
    is_active: snapshot.student.is_active === 1,
    batch_unlocked: snapshot.student.batch_unlocked === 1,
    active_session_token: snapshot.student.active_session_token || '',
    updated_at: snapshot.syncedAt,
  }).catch(() => {});

  const passcode = activeAdminPasscodeMemory.trim();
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

async function syncLocalStudentWithTimeout(
  db: MemoryDatabase,
  userId: string,
  timeoutMs = 2500
): Promise<void> {
  await Promise.race([
    syncSingleStudentToCloud(db, userId).catch(() => false),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
}

async function resolveCloudStudentAuthStateLocal(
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

  let newestSnapshot: LocalStudentActivitySnapshot | null = null;
  if (cloud?.notifications) {
    const matches: LocalStudentActivitySnapshot[] = [];
    for (const row of cloud.notifications) {
      if (row.type !== 'student_activity_sync') continue;
      try {
        const parsed = JSON.parse(row.message) as LocalStudentActivitySnapshot;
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

  return {
    isActive,
    activeSessionToken,
    batchUnlocked: Boolean(remoteProfile?.batch_unlocked) || newestSnapshot?.student?.batch_unlocked === 1 || undefined,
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

function relayPushFromNativeAdmin(
  passcode: string,
  payload: {
    userId?: string;
    title: string;
    body: string;
    image?: string;
    tag?: string;
    targetScreen?: string;
    targetId?: string;
  }
): void {
  const cleanPass = passcode.trim();
  if (!cleanPass || !payload.title || !payload.body) return;
  (async () => {
    try {
      const origin = (await probePublicBackendServer().catch(() => '')) || resolveRemoteServerOrigin();
      if (!origin) return;
      await fetch(`${origin.replace(/\/+$/, '')}/api/admin/push-relay`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Admin-Passcode': cleanPass,
        },
        body: JSON.stringify(payload),
      }).catch(() => {});
    } catch {
      // non-blocking push relay
    }
  })();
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
      avatarUrl: st.avatar_url || '',
      className: st.class_name || '10th',
      batchName: normalizeStudentBatchName(st.batch_name),
      isActive: st.is_active !== 0,
      batchUnlocked: st.batch_unlocked === 1,
      unlockedCourseIds: Array.isArray(st.unlocked_course_ids) ? st.unlocked_course_ids : [],
      activeSessionToken: st.active_session_token || '',
      presenceStatus: st.presence_status === 'active' ? 'active' : 'inactive',
      presenceActivity: st.presence_activity || '',
      presenceUpdatedAt: st.presence_updated_at || '',
      createdAt: st.created_at || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    db.users.push(user);
  } else {
    if (st.batch_unlocked === 1) user.batchUnlocked = true;
    if (st.avatar_url && !user.avatarUrl) user.avatarUrl = st.avatar_url;
    if (Array.isArray(st.unlocked_course_ids)) {
      const merged = new Set([...(user.unlockedCourseIds || []), ...st.unlocked_course_ids]);
      user.unlockedCourseIds = Array.from(merged);
    }
    const remoteNewer = Boolean(snapshot.syncedAt && snapshot.syncedAt >= (user.updatedAt || ''));
    if (remoteNewer && st.is_active !== undefined) {
      user.isActive = st.is_active !== 0;
    }
    if (st.active_session_token && remoteNewer) {
      user.activeSessionToken = st.active_session_token;
    }
    if (
      st.presence_updated_at &&
      (!user.presenceUpdatedAt || st.presence_updated_at >= user.presenceUpdatedAt)
    ) {
      user.presenceStatus = st.presence_status === 'active' ? 'active' : 'inactive';
      user.presenceActivity = st.presence_status === 'active' ? st.presence_activity || '' : '';
      user.presenceUpdatedAt = st.presence_updated_at;
    }
    if (remoteNewer && snapshot.syncedAt) {
      user.updatedAt = snapshot.syncedAt;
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

  for (const tkt of snapshot.supportTickets || []) {
    if (!tkt?.id) continue;
    mergeLocalSupportTicket(db, targetUserId, tkt);
  }

  for (const cert of snapshot.certificates || []) {
    if (!cert?.title) continue;
    if (!db.certificates.some((c) => c.user_id === targetUserId && (c.id === cert.id || c.title === cert.title))) {
      db.certificates.push({
        id: cert.id || genId('cert'),
        user_id: targetUserId,
        course_id: cert.course_id || '',
        course_title: cert.course_title || db.courses[0]?.title || DEFAULT_COURSE_TITLE,
        title: cert.title,
        certificate_code: cert.certificate_code || `PRM-CERT-${Date.now().toString().slice(-6)}`,
        issued_at: cert.issued_at || new Date().toISOString(),
      });
    }
  }

  const remoteMirrorNewer = Boolean(snapshot.syncedAt && snapshot.syncedAt > (user.updatedAt || ''));
  if (Array.isArray(snapshot.downloads)) {
    if (remoteMirrorNewer) {
      db.downloads = db.downloads.filter((d) => d.user_id !== targetUserId);
    }
    for (const dl of snapshot.downloads) {
      if (!dl?.material_id) continue;
      if (!db.downloads.some((d) => d.user_id === targetUserId && d.material_id === dl.material_id)) {
        db.downloads.push({
          ...dl,
          id: dl.id || genId('dl'),
          user_id: targetUserId,
        });
      }
    }
  }

  if (Array.isArray(snapshot.liveClassReminders)) {
    if (remoteMirrorNewer) {
      db.reminders = db.reminders.filter((r) => r.user_id !== targetUserId);
    }
    for (const rem of snapshot.liveClassReminders) {
      if (!rem?.live_class_id) continue;
      if (!db.reminders.some((r) => r.user_id === targetUserId && r.live_class_id === rem.live_class_id)) {
        db.reminders.push({ user_id: targetUserId, live_class_id: rem.live_class_id });
      }
    }
  }

  if (Array.isArray(snapshot.readNotificationIds)) {
    for (const nid of snapshot.readNotificationIds) {
      if (nid && !db.notificationReads.some((r) => r.user_id === targetUserId && r.notification_id === nid)) {
        db.notificationReads.push({ user_id: targetUserId, notification_id: nid });
      }
    }
  }
}

function mergeLocalSupportTicket(
  db: MemoryDatabase,
  targetUserId: string,
  incoming: Partial<StoredSupportTicket> & { id: string }
): void {
  const existing = db.tickets.find((t) => t.id === incoming.id);
  const inReply = String(incoming.admin_reply || '');
  const inStatus = String(incoming.status || 'Open');
  const inCreated = String(incoming.created_at || new Date().toISOString());
  const inUpdated = String(incoming.updated_at || inCreated);

  if (!existing) {
    db.tickets.unshift({
      id: incoming.id,
      user_id: targetUserId,
      subject: String(incoming.subject || 'Support Query'),
      message: String(incoming.message || ''),
      status: inStatus,
      admin_reply: inReply,
      replied_at: String(incoming.replied_at || ''),
      resolved_at: String(incoming.resolved_at || ''),
      created_at: inCreated,
      updated_at: inUpdated,
    });
    return;
  }

  const incomingHasMoreResolution =
    (Boolean(inReply) && !existing.admin_reply) || (inStatus === 'Resolved' && existing.status !== 'Resolved');
  const incomingIsNewerAndSafe =
    inUpdated > (existing.updated_at || existing.created_at) && !(existing.admin_reply && !inReply);

  if (incomingHasMoreResolution || incomingIsNewerAndSafe) {
    existing.admin_reply = inReply || existing.admin_reply || '';
    existing.status = inStatus === 'Open' && existing.status !== 'Open' ? existing.status : inStatus;
    existing.replied_at = String(incoming.replied_at || existing.replied_at || '');
    existing.resolved_at =
      existing.status === 'Resolved'
        ? String(incoming.resolved_at || existing.resolved_at || new Date().toISOString())
        : existing.resolved_at || '';
    existing.updated_at = inUpdated > (existing.updated_at || '') ? inUpdated : existing.updated_at;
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
    for (const row of cloud.notifications.filter((n) => n.type === 'support_ticket_sync')) {
      try {
        const parsed = JSON.parse(row.message) as Partial<StoredSupportTicket> & { id?: string };
        const ticketUserId = String(parsed.user_id || row.target_id || '');
        if (parsed.id && ticketUserId) {
          mergeLocalSupportTicket(db, ticketUserId, { ...parsed, id: parsed.id });
        }
      } catch {
        // skip invalid entry
      }
    }
    const remoteUsers = await fetchAllUserProfilesFromSupabase().catch(() => []);
    for (const ru of remoteUsers) {
      if (!ru?.mobile || (ru.role && ru.role !== 'student')) continue;
      mergeRemoteSnapshotIntoMemory(db, {
        student: {
          id: ru.id,
          student_code: ru.student_code || `PRM-10-${String(db.users.length + 1).padStart(4, '0')}`,
          full_name: ru.full_name || `Student ${ru.mobile.slice(-4)}`,
          mobile: ru.mobile,
          email: ru.email || '',
          avatar_url: ru.avatar_url || '',
          class_name: ru.class_name || '10th',
          batch_name: normalizeStudentBatchName(ru.batch_name),
          is_active: ru.is_active === false ? 0 : 1,
          batch_unlocked: ru.batch_unlocked ? 1 : 0,
          unlocked_course_ids: [],
          active_session_token: ru.active_session_token || '',
          created_at: ru.created_at || new Date().toISOString(),
        },
        watchedLectures: [],
        testAttempts: [],
        completedDpps: [],
        syncedAt: ru.updated_at || ru.created_at || new Date().toISOString(),
      });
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

  const courseMetaMap = new Map<string, { access_key?: string; modules?: ReturnType<typeof normalizeCourseModules> }>();
  const testMetaMap = new Map<string, { thumbnail_url?: string; folder_id?: string; external_url?: string; attachments?: TestAttachment[] }>();
  const notifMetaMap = new Map<string, { thumbnail_url?: string }>();
  const cloudMetaFolders: FolderItem[] = [];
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

  for (const row of cloud.notifications) {
    if (row.type === 'entity_meta_sync') {
      try {
        const parsed = JSON.parse(String(row.message || '{}')) as {
          kind?: string;
          entityType?: string;
          access_key?: string;
          modules?: unknown;
          thumbnail_url?: string;
          external_url?: string;
          attachments?: TestAttachment[];
          id?: string;
          course_id?: string;
          category?: string;
          parent_folder_id?: string;
          title?: string;
          sort_order?: number;
          created_at?: string;
          folder_id?: string;
          download_folder_id?: string;
          attached_note_id?: string;
          attached_note_title?: string;
          attached_note_file_url?: string;
        };
        const kind = parsed.kind || parsed.entityType;
        if (kind === 'course') {
          courseMetaMap.set(String(row.target_id), {
            access_key: String(parsed.access_key || ''),
            ...(Array.isArray(parsed.modules)
              ? { modules: normalizeCourseModules(parsed.modules, { fallbackToDefaults: false }) }
              : {}),
          });
        } else if (kind === 'test') {
          testMetaMap.set(String(row.target_id), {
            thumbnail_url: String(parsed.thumbnail_url || ''),
            folder_id: String(parsed.folder_id || ''),
            external_url: String(parsed.external_url || ''),
            attachments: Array.isArray(parsed.attachments) ? parsed.attachments : [],
          });
        } else if (kind === 'notification') {
          notifMetaMap.set(String(row.target_id), { thumbnail_url: String(parsed.thumbnail_url || '') });
        } else if (kind === 'folder' && parsed.title) {
          cloudMetaFolders.push({
            id: String(parsed.id || row.target_id),
            course_id: String(parsed.course_id || ''),
            category: (String(parsed.category || 'downloads') as MaterialCategory),
            parent_folder_id: String(parsed.parent_folder_id || ''),
            title: String(parsed.title || ''),
            sort_order: typeof parsed.sort_order === 'number' && Number.isFinite(parsed.sort_order) ? parsed.sort_order : Number(parsed.sort_order || 0) || 0,
            created_at: String(parsed.created_at || row.created_at || new Date().toISOString()),
          });
        } else if (kind === 'material_meta') {
          materialMetaMap.set(String(row.target_id), {
            folder_id: String(parsed.folder_id || ''),
            download_folder_id: String(parsed.download_folder_id || ''),
            attached_note_id: String(parsed.attached_note_id || ''),
            attached_note_title: String(parsed.attached_note_title || ''),
            attached_note_file_url: String(parsed.attached_note_file_url || ''),
          });
        }
      } catch {
        // skip invalid meta
      }
    }
  }

  db.courses = cloud.courses
    .filter((c) => c.is_active === undefined || c.is_active === 1 || c.is_active === true)
    .map((c) => {
      const meta = courseMetaMap.get(String(c.id));
      const accessKey = String(meta?.access_key ?? c.access_key ?? '').trim();
      const modules = meta?.modules ?? cloneDefaultCourseModules();
      return {
        id: String(c.id),
        title: normalizeCourseTitle(c.title, c.id),
        class_name: String(c.class_name || '10th'),
        academic_session: String(c.academic_session || ''),
        description: String(c.description || ''),
        banner_url: normalizeCourseBanner(c.banner_url),
        logo_url: String(c.logo_url || ''),
        price_label: normalizePriceLabel(c.price_label, accessKey),
        access_key: accessKey,
        has_access_key: Boolean(accessKey),
        modules,
        is_active: c.is_active ?? 1,
        created_at: String(c.created_at || ''),
        updated_at: String(c.updated_at || ''),
      };
    });

  const mergedFolderMap = new Map<string, FolderItem>();
  for (const f of cloud.folders || []) {
    const rawOrder = (f as { sort_order?: unknown }).sort_order;
    mergedFolderMap.set(String(f.id), {
      id: String(f.id),
      course_id: String(f.course_id || ''),
      category: (String(f.category || 'downloads') as MaterialCategory),
      parent_folder_id: String(f.parent_folder_id || ''),
      title: normalizeBrandText(f.title || ''),
      sort_order: typeof rawOrder === 'number' && Number.isFinite(rawOrder) ? rawOrder : Number(rawOrder || 0) || 0,
      created_at: String(f.created_at || new Date().toISOString()),
    });
  }
  for (const f of cloudMetaFolders) {
    mergedFolderMap.set(f.id, f);
  }
  db.folders = Array.from(mergedFolderMap.values());

  db.materials = cloud.materials.map((m) => {
    const mRec = m as unknown as Record<string, unknown>;
    const matId = String(m.id);
    const matMeta = materialMetaMap.get(matId);
    return {
      id: matId,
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
      folder_id: String(matMeta?.folder_id ?? mRec.folder_id ?? ''),
      download_folder_id: String(matMeta?.download_folder_id ?? mRec.download_folder_id ?? ''),
      attached_note_id: String(matMeta?.attached_note_id ?? mRec.attached_note_id ?? ''),
      attached_note_title: String(matMeta?.attached_note_title ?? mRec.attached_note_title ?? ''),
      attached_note_file_url: String(matMeta?.attached_note_file_url ?? mRec.attached_note_file_url ?? ''),
      created_at: String(m.created_at || new Date().toISOString()),
    };
  });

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
    const meta = testMetaMap.get(String(t.id));
    return {
      id: String(t.id),
      course_id: String(t.course_id || ''),
      folder_id: String(meta?.folder_id ?? (t as unknown as Record<string, unknown>).folder_id ?? '').trim(),
      title: normalizeBrandText(t.title || ''),
      subject: String(t.subject || ''),
      description: normalizeBrandText(t.description || ''),
      thumbnail_url: String(meta?.thumbnail_url ?? t.thumbnail_url ?? '').trim(),
      duration_minutes: Number(t.duration_minutes || 30),
      total_marks: Number(t.total_marks || 0),
      scheduled_date: String(t.scheduled_date || ''),
      questions: parsedQuestions,
      attachments: Array.isArray(meta?.attachments) ? meta.attachments : [],
      external_url: String(meta?.external_url ?? (t as unknown as Record<string, unknown>).external_url ?? '').trim(),
      is_published: t.is_published === undefined ? true : Boolean(t.is_published),
      created_at: String(t.created_at || new Date().toISOString()),
    };
  });

  const personalNotifications = db.notifications.filter((n) => Boolean(n.user_id));
  const cloudBroadcasts = cloud.notifications
    .filter(
      (n) =>
        !n.user_id &&
        n.type !== 'student_activity_sync' &&
        n.type !== 'entity_meta_sync' &&
        n.type !== 'support_ticket_sync'
    )
    .map((n) => {
      const meta = notifMetaMap.get(String(n.id));
      return {
        id: String(n.id),
        user_id: null,
        type: String(n.type || 'announcement'),
        title: normalizeBrandText(n.title || ''),
        message: normalizeBrandText(n.message || ''),
        thumbnail_url: String(meta?.thumbnail_url ?? n.thumbnail_url ?? '').trim(),
        target_screen: String(n.target_screen || 'home'),
        target_id: String(n.target_id || ''),
        created_at: String(n.created_at || new Date().toISOString()),
      };
    });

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
    if (purpose === 'change_mobile') {
      throw new Error('Registered mobile number cannot be changed once registered.');
    }
    const existing = db.users.find((u) => u.mobile === mobile);
    const cloudState = await resolveCloudStudentAuthStateLocal(mobile, existing?.id).catch(() => null);
    if (cloudState?.isActive === false || (existing && !existing.isActive && cloudState?.isActive !== true)) {
      if (existing && cloudState?.isActive === false) {
        existing.isActive = false;
        await persistNativeState();
      }
      throw new Error('Your account has been suspended by an administrator.');
    }
    if (purpose === 'reset' && !existing && !cloudState?.cloudUserId) {
      throw new Error('No account found with this mobile number.');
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

    let user = db.users.find((u) => u.mobile === mobile);
    if (!user) {
      await syncAllStudentsWithCloud(db, false).catch(() => {});
      user = db.users.find((u) => u.mobile === mobile);
    }
    const cloudState = await resolveCloudStudentAuthStateLocal(mobile, user?.id).catch(() => null);
    if (cloudState?.isActive === false || (user && !user.isActive && cloudState?.isActive !== true)) {
      if (user && cloudState?.isActive === false) {
        user.isActive = false;
        await persistNativeState();
      }
      throw new Error('Your account has been suspended by an administrator.');
    }

    await verifyAndConsumeOtp(mobile, 'signup', otp, sessionId);

    const deviceSessionToken = generateSessionUuid();
    if (!user) {
      user = {
        id: cloudState?.cloudUserId || genId('usr'),
        studentCode: cloudState?.studentCode || `PRM-10-${String(db.users.length + 1).padStart(4, '0')}`,
        fullName,
        mobile,
        email,
        password,
        role: 'student',
        avatarUrl: cloudState?.avatarUrl || '',
        className: '10th',
        batchName: 'Abhay Batch',
        isActive: true,
        batchUnlocked: Boolean(cloudState?.batchUnlocked),
        unlockedCourseIds: cloudState?.unlockedCourseIds || [],
        activeSessionToken: deviceSessionToken,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      db.users.push(user);
    } else {
      if (!user.fullName || /^Student \d{4}$/.test(user.fullName)) {
        user.fullName = fullName;
      }
      if (email && !user.email) {
        user.email = email;
      }
      if (password) {
        user.password = password;
      }
      if (cloudState?.batchUnlocked) user.batchUnlocked = true;
      if (cloudState?.unlockedCourseIds?.length) {
        user.unlockedCourseIds = Array.from(new Set([...(user.unlockedCourseIds || []), ...cloudState.unlockedCourseIds]));
      }
      user.isActive = true;
      user.activeSessionToken = deviceSessionToken;
      user.updatedAt = nowIso;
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
    await syncLocalStudentWithTimeout(db, user.id);
    return { user: sanitizeUser(user), token: `mem_${user.id}`, sessionToken: deviceSessionToken } as T;
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    const mobile = normalizeMobile(String(body.mobile || ''));
    const mode = String(body.mode || 'password');
    let user = db.users.find((u) => u.mobile === mobile);
    if (!user) {
      await syncAllStudentsWithCloud(db, false).catch(() => {});
      user = db.users.find((u) => u.mobile === mobile);
    }

    const cloudLoginState = await resolveCloudStudentAuthStateLocal(mobile, user?.id).catch(() => null);
    if (user && cloudLoginState && cloudLoginState.isActive !== undefined) {
      if (!cloudLoginState.syncedAt || cloudLoginState.syncedAt >= (user.updatedAt || '')) {
        user.isActive = cloudLoginState.isActive;
        user.updatedAt = cloudLoginState.syncedAt || nowIso;
      }
    }

    if (mode === 'otp') {
      if (cloudLoginState?.isActive === false || (user && !user.isActive)) {
        throw new Error('Your account has been suspended by an administrator.');
      }
      const sessionId = typeof body.sessionId === 'string' ? body.sessionId : '';
      await verifyAndConsumeOtp(mobile, 'login', String(body.otp || ''), sessionId);

      if (!user) {
        user = {
          id: cloudLoginState?.cloudUserId || genId('usr'),
          studentCode: cloudLoginState?.studentCode || `PRM-10-${String(db.users.length + 1).padStart(4, '0')}`,
          fullName: cloudLoginState?.fullName || `Student ${mobile.slice(-4)}`,
          mobile,
          email: cloudLoginState?.email || '',
          password: '',
          role: 'student',
          avatarUrl: cloudLoginState?.avatarUrl || '',
          className: '10th',
          batchName: 'Abhay Batch',
          isActive: true,
          batchUnlocked: Boolean(cloudLoginState?.batchUnlocked),
          unlockedCourseIds: cloudLoginState?.unlockedCourseIds || [],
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
      }
    } else {
      if (!user) throw new Error('No account found with this mobile number.');
      if (!user.isActive || cloudLoginState?.isActive === false) {
        throw new Error('Your account has been suspended by an administrator.');
      }
      if (user.password !== String(body.password || '')) {
        throw new Error('Incorrect password.');
      }
    }

    if (user.role === 'student' && !user.batchUnlocked) {
      if (cloudLoginState?.batchUnlocked) {
        user.batchUnlocked = true;
      }
      if (cloudLoginState?.unlockedCourseIds?.length) {
        user.unlockedCourseIds = Array.from(new Set([...(user.unlockedCourseIds || []), ...cloudLoginState.unlockedCourseIds]));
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
      await syncLocalStudentWithTimeout(db, user.id);
    }
    return { user: sanitizeUser(user), token: `mem_${user.id}`, sessionToken: deviceSessionToken } as T;
  }

  if (pathname === '/api/auth/reset-password' && method === 'POST') {
    const mobile = normalizeMobile(String(body.mobile || ''));
    const otp = String(body.otp || '').trim();
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId : '';
    const newPassword = String(body.newPassword || '');
    if (newPassword.length < 6) throw new Error('Password must be at least 6 characters.');
    let user = db.users.find((u) => u.mobile === mobile);
    if (!user) {
      await syncAllStudentsWithCloud(db, false).catch(() => {});
      user = db.users.find((u) => u.mobile === mobile);
    }
    if (!user) throw new Error('Account not found.');
    await verifyAndConsumeOtp(mobile, 'reset', otp, sessionId);
    user.password = newPassword;
    user.updatedAt = nowIso;
    await persistNativeState();
    return { success: true, message: 'Password updated! You can now sign in.' } as T;
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    const currentUser = db.users.find((u) => u.id === db.currentUserId);
    if (currentUser && currentUser.role === 'student') {
      currentUser.presenceStatus = 'inactive';
      currentUser.presenceActivity = '';
      currentUser.presenceUpdatedAt = nowIso;
      await syncLocalStudentWithTimeout(db, currentUser.id, 1500).catch(() => {});
    }
    db.currentUserId = null;
    db.currentDeviceSessionToken = '';
    activeAdminPasscodeMemory = '';
    setCloudAdminPasscodeCache('');
    await clearDeviceSessionToken().catch(() => {});
    await persistNativeState().catch(() => {});
    await Promise.race([
      signOutSupabaseClient().catch(() => {}),
      new Promise<void>((resolve) => setTimeout(resolve, 1000)),
    ]);
    return { success: true } as T;
  }

  if (pathname === '/api/student/presence' && method === 'POST') {
    const user = requireCurrentUser(db);
    if (user.role !== 'student') {
      return { success: true, ignored: true } as T;
    }
    const rawStatus = String(body.status || '').trim().toLowerCase();
    const nextStatus = rawStatus === 'active' ? 'active' : 'inactive';
    const nextActivity =
      nextStatus === 'active'
        ? String(body.activity || 'Using App').trim().slice(0, 120) || 'Using App'
        : '';

    const prevStatus = String(user.presenceStatus || 'inactive').toLowerCase();
    const prevActivity = String(user.presenceActivity || '');
    user.presenceStatus = nextStatus;
    user.presenceActivity = nextActivity;
    user.presenceUpdatedAt = nowIso;
    await persistNativeState();

    const statusChanged = prevStatus !== nextStatus;
    const activityChanged = prevActivity !== nextActivity;
    const lastSync = localPresenceLastCloudSync.get(user.id) || 0;
    const nowMs = Date.now();
    if (statusChanged || activityChanged || nowMs - lastSync >= 15_000) {
      localPresenceLastCloudSync.set(user.id, nowMs);
      void syncLocalStudentWithTimeout(db, user.id, 2000).catch(() => {});
    }
    return { success: true, status: nextStatus, activity: nextActivity, updatedAt: nowIso } as T;
  }

  const verifyLocalSessionAndCloudState = async (): Promise<StoredUser> => {
    const user = db.users.find((u) => u.id === db.currentUserId);
    if (!user) {
      throw new Error('Authentication required');
    }
    if (user.role === 'student') {
      const cloudState = await resolveCloudStudentAuthStateLocal(user.mobile, user.id).catch(() => null);
      if (cloudState) {
        const remoteNewer = !cloudState.syncedAt || cloudState.syncedAt >= (user.updatedAt || '');
        let dirty = false;
        if (cloudState.batchUnlocked && !user.batchUnlocked) {
          user.batchUnlocked = true;
          dirty = true;
        }
        if (cloudState.unlockedCourseIds.length > 0) {
          const merged = new Set([...(user.unlockedCourseIds || []), ...cloudState.unlockedCourseIds]);
          if (merged.size !== (user.unlockedCourseIds || []).length) {
            user.unlockedCourseIds = Array.from(merged);
            dirty = true;
          }
        }
        if (remoteNewer && cloudState.isActive !== undefined && cloudState.isActive !== user.isActive) {
          user.isActive = cloudState.isActive;
          user.updatedAt = cloudState.syncedAt || nowIso;
          dirty = true;
        }
        if (remoteNewer && cloudState.activeSessionToken && cloudState.activeSessionToken !== user.activeSessionToken) {
          user.activeSessionToken = cloudState.activeSessionToken;
          user.updatedAt = cloudState.syncedAt || nowIso;
          dirty = true;
        }
        if (dirty) {
          await persistNativeState();
        }
      }
    }

    if (!user.isActive) {
      dispatchSuspendedEvent(user);
      throw new Error('Your account has been suspended by an administrator.');
    }

    if (
      user.role === 'student' &&
      user.activeSessionToken &&
      db.currentDeviceSessionToken &&
      user.activeSessionToken !== db.currentDeviceSessionToken
    ) {
      db.currentUserId = null;
      db.currentDeviceSessionToken = '';
      await clearDeviceSessionToken().catch(() => {});
      await persistNativeState().catch(() => {});
      await signOutSupabaseClient().catch(() => {});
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
  };

  if (pathname === '/api/auth/me' && method === 'GET') {
    const user = await verifyLocalSessionAndCloudState();
    return { user: sanitizeUser(user) } as T;
  }

  if (pathname === '/api/auth/session-check' && method === 'GET') {
    const user = await verifyLocalSessionAndCloudState();
    return { ok: true, valid: true, user: sanitizeUser(user) } as T;
  }

  if (pathname === '/api/auth/check-suspension' && method === 'POST') {
    const mobile = normalizeMobile(String(body.mobile || ''));
    if (!/^\d{10}$/.test(mobile)) throw new Error('Valid 10-digit mobile number is required.');
    if (mobile === '9999999999' || db.users.some((u) => u.mobile === mobile && u.role === 'admin')) {
      return { isActive: true } as T;
    }
    const existing = db.users.find((u) => u.mobile === mobile && u.role === 'student');
    const cloudState = await resolveCloudStudentAuthStateLocal(mobile, existing?.id).catch(() => null);
    let isActive = existing ? existing.isActive : true;
    if (cloudState && cloudState.isActive !== undefined) {
      if (!existing || !cloudState.syncedAt || cloudState.syncedAt >= (existing.updatedAt || '')) {
        isActive = cloudState.isActive;
        if (existing) {
          existing.isActive = isActive;
          existing.updatedAt = cloudState.syncedAt || nowIso;
          await persistNativeState();
        }
      }
    }
    return { isActive } as T;
  }

  if (pathname.startsWith('/api/courses/') && pathname.endsWith('/unlock') && method === 'POST') {
    const user = requireCurrentUser(db);
    const courseId = pathname.split('/')[3];
    await syncCloudToMemoryDb(db);
    const course = db.courses.find((c) => c.id === courseId);
    if (!course) throw new Error('Course not found.');
    const submittedKey = String(body.accessKey ?? body.key ?? '').trim();
    if (!submittedKey) throw new Error('Please enter your Access Key.');
    const requiredKey = String(course.access_key || '').trim() || 'PRIMESTUDY999+';
    if (submittedKey !== requiredKey) {
      throw new Error('Invalid Access Key for this course. Please verify and try again.');
    }
    const unlockedSet = new Set(Array.isArray(user.unlockedCourseIds) ? user.unlockedCourseIds : []);
    unlockedSet.add(courseId);
    user.unlockedCourseIds = Array.from(unlockedSet);
    if (!course.access_key || course.access_key === 'PRIMESTUDY999+') {
      user.batchUnlocked = true;
    }
    user.updatedAt = nowIso;
    await persistNativeState();
    await syncUserProfileToSupabase({
      id: user.id,
      student_code: user.studentCode,
      full_name: user.fullName,
      mobile: user.mobile,
      email: user.email,
      avatar_url: user.avatarUrl || '',
      role: user.role,
      class_name: user.className,
      batch_name: normalizeStudentBatchName(user.batchName),
      batch_unlocked: Boolean(user.batchUnlocked),
      active_session_token: user.activeSessionToken || db.currentDeviceSessionToken || '',
      updated_at: nowIso,
    }).catch(() => {});
    if (user.role === 'student') {
      syncSingleStudentToCloud(db, user.id).catch(() => {});
    }
    return {
      success: true,
      message: `${course.title} unlocked! All course materials are now available.`,
      user: sanitizeUser(user),
    } as T;
  }

  if (pathname === '/api/batch/unlock' && method === 'POST') {
    const user = requireCurrentUser(db);
    const submittedKey = String(body.accessKey ?? body.key ?? '').trim();
    const courseId = String(body.courseId || '').trim();
    if (!submittedKey) {
      throw new Error('Please enter your Access Key.');
    }
    if (courseId) {
      await syncCloudToMemoryDb(db);
      const course = db.courses.find((c) => c.id === courseId);
      if (course && course.access_key && course.access_key !== 'PRIMESTUDY999+') {
        if (submittedKey !== course.access_key) {
          throw new Error('Invalid Access Key for this course. Please enter the correct course key.');
        }
        const unlockedSet = new Set(Array.isArray(user.unlockedCourseIds) ? user.unlockedCourseIds : []);
        unlockedSet.add(courseId);
        user.unlockedCourseIds = Array.from(unlockedSet);
        user.updatedAt = nowIso;
        await persistNativeState();
        await syncUserProfileToSupabase({
          id: user.id,
          student_code: user.studentCode,
          full_name: user.fullName,
          mobile: user.mobile,
          email: user.email,
          avatar_url: user.avatarUrl || '',
          role: user.role,
          class_name: user.className,
          batch_name: normalizeStudentBatchName(user.batchName),
          batch_unlocked: Boolean(user.batchUnlocked),
          active_session_token: user.activeSessionToken || db.currentDeviceSessionToken || '',
          updated_at: nowIso,
        }).catch(() => {});
        if (user.role === 'student') await syncLocalStudentWithTimeout(db, user.id);
        return {
          success: true,
          message: `${course.title} unlocked! All study resources are now available.`,
          user: sanitizeUser(user),
        } as T;
      }
    }
    if (submittedKey !== 'PRIMESTUDY999+') {
      throw new Error('Invalid Access Key. Please enter a valid Prime Study Access Key.');
    }
    user.batchUnlocked = true;
    if (courseId) {
      const unlockedSet = new Set(Array.isArray(user.unlockedCourseIds) ? user.unlockedCourseIds : []);
      unlockedSet.add(courseId);
      user.unlockedCourseIds = Array.from(unlockedSet);
    }
    user.updatedAt = nowIso;
    await persistNativeState();
    await syncUserProfileToSupabase({
      id: user.id,
      student_code: user.studentCode,
      full_name: user.fullName,
      mobile: user.mobile,
      email: user.email,
      avatar_url: user.avatarUrl || '',
      role: user.role,
      class_name: user.className,
      batch_name: normalizeStudentBatchName(user.batchName),
      batch_unlocked: true,
      active_session_token: user.activeSessionToken || db.currentDeviceSessionToken || '',
      updated_at: nowIso,
    }).catch(() => {});
    if (user.role === 'student') {
      await syncLocalStudentWithTimeout(db, user.id);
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

  if (pathname === '/api/admin/reverify' && method === 'POST') {
    const admin = requireAdminUser(db);
    const passcode = String(body.passcode || '').trim();
    if (!passcode) throw new Error('Enter the Server Admin Passcode.');
    await verifyBatchAdminPasscode(passcode);
    activeAdminPasscodeMemory = passcode;
    setCloudAdminPasscodeCache(passcode);
    admin.updatedAt = nowIso;
    await persistNativeState();
    return {
      success: true,
      message: 'Admin session re-verified.',
      user: sanitizeUser(admin),
      token: `mem_${admin.id}`,
    } as T;
  }

  if (pathname === '/api/admin/login' && method === 'POST') {
    const passcode = String(body.passcode || '').trim();
    if (!passcode) {
      throw new Error('Enter the Server Admin Passcode.');
    }
    await verifyBatchAdminPasscode(passcode);
    activeAdminPasscodeMemory = passcode;
    setCloudAdminPasscodeCache(passcode);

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
        batchName: 'Abhay Batch',
        isActive: true,
        batchUnlocked: true,
        unlockedCourseIds: [],
        activeSessionToken: '',
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      db.users.push(admin);
    } else {
      admin.fullName = 'Prime Study Administrator';
      admin.batchName = 'Abhay Batch';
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
    let avatarUrl = typeof body.avatarUrl === 'string' ? body.avatarUrl : user.avatarUrl;
    const submittedMobile = body.newMobile ?? body.mobile;
    if (
      submittedMobile !== undefined &&
      String(submittedMobile).trim() !== '' &&
      normalizeMobile(String(submittedMobile)) !== user.mobile
    ) {
      throw new Error('Registered mobile number cannot be changed. Only your name and profile picture can be updated.');
    }
    if (fullName.length < 2) {
      throw new Error('Full name must be at least 2 characters.');
    }
    if (avatarUrl.startsWith('data:image/')) {
      try {
        const uploaded = await uploadLargeBatchAsset(
          activeAdminPasscodeMemory.trim(),
          avatarUrl,
          `avatar_${user.id}`,
          `avatar_${user.id}.png`,
          resolveRemoteServerOrigin()
        );
        if (uploaded.publicUrl) {
          avatarUrl = uploaded.publicUrl;
        }
      } catch {
        // retain local avatar image when cloud upload isn't available offline
      }
    }
    user.fullName = fullName;
    user.avatarUrl = avatarUrl;
    user.updatedAt = nowIso;
    await persistNativeState();
    if (user.role === 'student') {
      await syncLocalStudentWithTimeout(db, user.id);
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
  const forceRefreshParam = params.get('refresh') === '1';

  if (pathname === '/api/courses' && method === 'GET') {
    const user = requireCurrentUser(db);
    await syncCloudToMemoryDb(db, forceRefreshParam);
    const isAdmin = user.role === 'admin';
    const courses = db.courses.map((c) => {
      const hasCustomKey = Boolean(c.access_key && c.access_key.trim().length > 0);
      const isUnlocked = isCourseUnlockedForLocalUser(user, c.id, c.access_key);
      return {
        ...c,
        price_label: hasCustomKey ? normalizePriceLabel(c.price_label, c.access_key) : 'Free Course',
        access_key: isAdmin ? c.access_key || '' : undefined,
        has_access_key: hasCustomKey,
        is_locked: !isUnlocked,
        modules: Array.isArray(c.modules) ? c.modules : cloneDefaultCourseModules(),
      };
    });
    return { courses } as T;
  }

  if (pathname === '/api/folders' && method === 'GET') {
    requireCurrentUser(db);
    await syncCloudToMemoryDb(db, forceRefreshParam).catch(() => {});
    const courseFilter = String(params.get('course_id') || '').trim();
    const catFilter = String(params.get('category') || '').trim();
    const folders = db.folders
      .filter((f) => (!courseFilter || f.course_id === courseFilter) && (!catFilter || f.category === catFilter))
      .sort(
        (a, b) =>
          (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
          (Date.parse(b.created_at || '') || 0) - (Date.parse(a.created_at || '') || 0)
      );
    return { folders } as T;
  }

  if (pathname === '/api/admin/folders' && method === 'POST') {
    const passcode = requireCloudAdminPasscode(db);
    const courseId = String(body.courseId || 'general').trim().slice(0, 80);
    const category = String(body.category || '').trim().slice(0, 60);
    const parentFolderId = String(body.parentFolderId || '').trim().slice(0, 80);
    const title = String(body.title || '').trim().slice(0, 120);
    if (!category || !title) {
      throw new Error('Category and folder title are required.');
    }
    const id = genId('fld');
    const siblingOrders = db.folders
      .filter((f) => f.course_id === courseId && f.category === category && (f.parent_folder_id || '') === parentFolderId)
      .map((f) => f.sort_order ?? 0);
    const sortOrder = siblingOrders.length > 0 ? Math.min(...siblingOrders) - 1 : 0;
    const folder: FolderItem = {
      id,
      course_id: courseId,
      category: (category as MaterialCategory),
      parent_folder_id: parentFolderId,
      title,
      sort_order: sortOrder,
      created_at: nowIso,
    };
    await upsertBatchEntity(passcode, 'notification', {
      id: `meta_${id}`,
      user_id: '__entity_meta__',
      type: 'entity_meta_sync',
      title,
      message: JSON.stringify({
        kind: 'folder',
        id,
        course_id: courseId,
        category,
        parent_folder_id: parentFolderId,
        title,
        sort_order: sortOrder,
        created_at: nowIso,
      }),
      target_screen: 'admin',
      target_id: id,
      created_at: nowIso,
    });
    db.folders.push(folder);
    await persistNativeState();
    invalidateBatchPullCache();
    return { success: true, folder } as T;
  }

  if (pathname === '/api/admin/folders/reorder' && method === 'PATCH') {
    const passcode = requireCloudAdminPasscode(db);
    const rawIds: unknown[] = Array.isArray(body.orderedIds) ? body.orderedIds : [];
    const orderedIds: string[] = Array.from(
      new Set<string>(rawIds.map((val) => String(val || '').trim().slice(0, 80)).filter(Boolean))
    ).slice(0, 500);
    if (orderedIds.length === 0) {
      throw new Error('orderedIds array is required.');
    }
    const updatedFolders: FolderItem[] = [];
    orderedIds.forEach((fid, idx) => {
      const existing = db.folders.find((f) => f.id === fid);
      if (!existing) return;
      existing.sort_order = idx;
      updatedFolders.push({ ...existing });
    });
    await Promise.all(
      updatedFolders.map((f) =>
        upsertBatchEntity(passcode, 'notification', {
          id: `meta_${f.id}`,
          user_id: '__entity_meta__',
          type: 'entity_meta_sync',
          title: f.title,
          message: JSON.stringify({
            kind: 'folder',
            id: f.id,
            course_id: f.course_id,
            category: f.category,
            parent_folder_id: f.parent_folder_id,
            title: f.title,
            sort_order: f.sort_order ?? 0,
            created_at: f.created_at,
          }),
          target_screen: 'admin',
          target_id: f.id,
          created_at: f.created_at,
        }).catch(() => {})
      )
    );
    await persistNativeState();
    invalidateBatchPullCache();
    return { success: true, folders: updatedFolders } as T;
  }

  if (pathname.startsWith('/api/admin/folders/') && method === 'DELETE') {
    const passcode = requireCloudAdminPasscode(db);
    const rootFolderId = String(pathname.split('/').pop() || '').trim();
    const allToDelete = new Set<string>([rootFolderId]);
    const queue = [rootFolderId];
    while (queue.length > 0) {
      const current = queue.shift()!;
      for (const ch of db.folders.filter((f) => (f.parent_folder_id || '') === current)) {
        if (!allToDelete.has(ch.id)) {
          allToDelete.add(ch.id);
          queue.push(ch.id);
        }
      }
    }
    for (const fid of allToDelete) {
      for (const mat of db.materials) {
        if (mat.folder_id === fid) mat.folder_id = '';
        if (mat.download_folder_id === fid) mat.download_folder_id = '';
      }
      for (const dl of db.downloads) {
        if (dl.folder_id === fid) dl.folder_id = '';
      }
      for (const t of db.tests) {
        if (t.folder_id === fid) t.folder_id = '';
      }
      await deleteBatchEntity(passcode, 'notification', `meta_${fid}`).catch(() => {});
    }
    db.folders = db.folders.filter((f) => !allToDelete.has(f.id));
    await persistNativeState();
    invalidateBatchPullCache();
    return { success: true, deletedCount: allToDelete.size } as T;
  }

  if (pathname.startsWith('/api/admin/materials/') && pathname.endsWith('/folder') && method === 'PATCH') {
    const passcode = requireCloudAdminPasscode(db);
    const id = pathname.split('/')[4];
    const existing = db.materials.find((m) => m.id === id);
    if (!existing) throw new Error('Study material not found.');
    const nextFolderId =
      body.folderId !== undefined ? String(body.folderId || '').trim().slice(0, 80) : existing.folder_id || '';
    const nextDownloadFolderId =
      body.downloadFolderId !== undefined
        ? String(body.downloadFolderId || '').trim().slice(0, 80)
        : existing.download_folder_id || '';
    existing.folder_id = nextFolderId;
    existing.download_folder_id = nextDownloadFolderId;
    await upsertBatchEntity(passcode, 'notification', {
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
      created_at: nowIso,
    }).catch(() => {});
    invalidateBatchPullCache();
    return { success: true, folderId: nextFolderId, downloadFolderId: nextDownloadFolderId } as T;
  }

  if (pathname === '/api/materials' && method === 'GET') {
    const user = requireCurrentUser(db);
    await syncCloudToMemoryDb(db, forceRefreshParam);
    const cat = params.get('category');
    const subj = params.get('subject');
    const courseFilter = params.get('courseId');
    const list = db.materials
      .filter(
        (m) =>
          (!cat ? true : m.category === cat) &&
          (!subj || subj === 'All' ? true : m.subject === subj) &&
          (!courseFilter ? true : m.course_id === courseFilter) &&
          isEntityUnlockedForLocalUser(db, user, m.course_id)
      )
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
      })
      .sort((a, b) => (Date.parse(b.created_at || '') || 0) - (Date.parse(a.created_at || '') || 0));
    return { materials: list, locked: !isStoredUserUnlocked(user) && list.length === 0 } as T;
  }

  if (pathname.startsWith('/api/materials/') && method === 'GET') {
    const user = requireCurrentUser(db);
    const id = pathname.split('/').pop()!;
    await syncCloudToMemoryDb(db, true);
    const mat = db.materials.find((m) => m.id === id);
    if (!mat) throw new Error('Material not found');
    assertEntityUnlockedLocal(db, user, mat.course_id);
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
    const isAdmin = user.role === 'admin';
    await syncCloudToMemoryDb(db, forceRefreshParam);
    const tests: TestSummary[] = db.tests
      .filter((t) => t.is_published && isEntityUnlockedForLocalUser(db, user, t.course_id))
      .sort(
        (a, b) =>
          (Date.parse(b.created_at || b.scheduled_date || '') || 0) -
          (Date.parse(a.created_at || a.scheduled_date || '') || 0)
      )
      .map((t) => {
        const userAttempts = db.attempts.filter((a) => a.user_id === user.id && a.test_id === t.id);
        const latest = userAttempts[userAttempts.length - 1];
        const rawExternalUrl = String(t.external_url || '').trim();
        return {
          id: t.id,
          course_id: t.course_id,
          folder_id: t.folder_id || '',
          title: t.title,
          subject: t.subject,
          description: t.description,
          thumbnail_url: t.thumbnail_url || '',
          duration_minutes: t.duration_minutes,
          total_marks: t.total_marks,
          scheduled_date: t.scheduled_date,
          created_at: t.created_at || '',
          question_count: t.questions.length,
          attachments: t.attachments || [],
          external_url: isAdmin ? rawExternalUrl : '',
          has_external_url: Boolean(rawExternalUrl),
          latest_score: latest ? latest.score : null,
          last_attempted_at: latest ? latest.submitted_at : null,
          attempt_count: userAttempts.length,
        };
      });
    return { tests, locked: !isStoredUserUnlocked(user) && tests.length === 0 } as T;
  }

  if (pathname.startsWith('/api/tests/') && pathname.endsWith('/result') && method === 'GET') {
    const user = requireCurrentUser(db);
    const testId = pathname.split('/')[3];
    await syncCloudToMemoryDb(db, forceRefreshParam);
    const test = db.tests.find((t) => t.id === testId);
    if (!test) throw new Error('Test not found');
    assertEntityUnlockedLocal(db, user, test.course_id);

    const userAttempts = db.attempts.filter((a) => a.user_id === user.id && a.test_id === test.id);
    const latest = userAttempts[userAttempts.length - 1];
    if (!latest) throw new Error('No completed attempt found for this test.');

    const savedAnswers = latest.answers || {};
    const breakdown = test.questions.map((q) => {
      const chosen = typeof savedAnswers[q.id] === 'number' ? savedAnswers[q.id] : -1;
      const isSkipped = chosen === -1;
      const isCorrect = !isSkipped && chosen === (q.correctIndex ?? 0);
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
        correctIndex: q.correctIndex ?? 0,
        isCorrect,
        isSkipped,
        marks: q.marks,
        explanation: q.explanation || '',
        imageUrl: imgs[0] || '',
        imageUrls: imgs,
      };
    });

    const totalQuestions = test.questions.length;
    const correctCount = Number(latest.correct_count || 0);
    const wrongCount =
      typeof latest.wrong_count === 'number'
        ? latest.wrong_count
        : breakdown.filter((b) => !b.isSkipped && !b.isCorrect).length;
    const unattemptedCount = Math.max(0, totalQuestions - correctCount - wrongCount);
    const attemptedCount = correctCount + wrongCount;
    const percentage = test.total_marks > 0 ? Math.round((latest.score / test.total_marks) * 1000) / 10 : 0;
    const accuracyPercent = attemptedCount > 0 ? Math.round((correctCount / attemptedCount) * 1000) / 10 : 0;

    const certTitle = `Merit Achievement — ${test.title}`;
    const existingCert = db.certificates.find((c) => c.user_id === user.id && c.title === certTitle);

    return {
      test: {
        id: test.id,
        course_id: test.course_id,
        title: test.title,
        subject: test.subject,
        description: test.description,
        duration_minutes: test.duration_minutes,
        total_marks: test.total_marks,
        scheduled_date: test.scheduled_date,
        attachments: test.attachments || [],
      },
      attempt: {
        id: latest.id,
        score: latest.score,
        total_marks: latest.total_marks,
        correct_count: correctCount,
        wrong_count: wrongCount,
        unattempted_count: unattemptedCount,
        total_questions: totalQuestions,
        percentage,
        accuracy_percent: accuracyPercent,
        time_taken_seconds: latest.time_taken_seconds,
        submitted_at: latest.submitted_at,
      },
      breakdown,
      newCertificate: existingCert
        ? { title: existingCert.title, certificate_code: existingCert.certificate_code }
        : null,
    } as T;
  }

  if (pathname.startsWith('/api/tests/') && pathname.endsWith('/portal-session') && method === 'POST') {
    const user = requireCurrentUser(db);
    const testId = pathname.split('/')[3];
    await syncCloudToMemoryDb(db);
    let test = db.tests.find((t) => t.id === testId);
    if (!test || !String(test.external_url || '').trim()) {
      await syncCloudToMemoryDb(db, true);
      test = db.tests.find((t) => t.id === testId);
    }
    if (!test) throw new Error('Test not found');
    assertEntityUnlockedLocal(db, user, test.course_id);
    const rawExternalUrl = String(test.external_url || '').trim();
    if (!rawExternalUrl) {
      throw new Error('This test does not have a website test portal configured.');
    }
    try {
      const parsed = new URL(rawExternalUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new Error('Invalid protocol');
      }
      return {
        portalPath: '',
        nativeDirectUrl: parsed.toString(),
      } as T;
    } catch {
      throw new Error('There is an error in loading the test. Please try again.');
    }
  }

  if (pathname.startsWith('/api/tests/') && pathname.endsWith('/submit-external') && method === 'POST') {
    const user = requireCurrentUser(db);
    const testId = pathname.split('/')[3];
    await syncCloudToMemoryDb(db);
    let test = db.tests.find((t) => t.id === testId);
    if (!test) {
      await syncCloudToMemoryDb(db, true);
      test = db.tests.find((t) => t.id === testId);
    }
    if (!test) throw new Error('Test not found');
    assertEntityUnlockedLocal(db, user, test.course_id);
    if (!String(test.external_url || '').trim()) {
      throw new Error('This endpoint is only for external portal tests.');
    }

    const timeTakenSeconds = Math.max(1, Math.min(18000, Number(body.timeTakenSeconds || 60)));
    const attemptId = genId('att');
    db.attempts.push({
      id: attemptId,
      test_id: test.id,
      user_id: user.id,
      answers: {},
      score: 0,
      total_marks: test.total_marks || 0,
      correct_count: 0,
      wrong_count: 0,
      total_questions: 0,
      time_taken_seconds: timeTakenSeconds,
      submitted_at: nowIso,
    });

    await persistNativeState();
    if (user.role === 'student') {
      await syncLocalStudentWithTimeout(db, user.id);
    }

    return { success: true, attemptId, submittedAt: nowIso } as T;
  }

  if (pathname.startsWith('/api/tests/') && pathname.endsWith('/submit') && method === 'POST') {
    const user = requireCurrentUser(db);
    const testId = pathname.split('/')[3];
    await syncCloudToMemoryDb(db);
    const test = db.tests.find((t) => t.id === testId);
    if (!test) throw new Error('Test not found');
    assertEntityUnlockedLocal(db, user, test.course_id);

    if (user.role !== 'admin' && db.attempts.some((a) => a.user_id === user.id && a.test_id === test.id)) {
      throw new Error('You have already submitted this test. Open See Results to inspect your score and analysis.');
    }

    const answers = (body.answers as Record<string, number>) || {};
    const timeTakenSeconds = Number(body.timeTakenSeconds || 60);
    let score = 0;
    let correctCount = 0;
    let wrongCount = 0;
    const breakdown = test.questions.map((q) => {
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
        correctIndex: q.correctIndex ?? 0,
        isCorrect,
        isSkipped,
        marks: q.marks,
        explanation: q.explanation || '',
        imageUrl: imgs[0] || '',
        imageUrls: imgs,
      };
    });

    const attemptId = genId('att');
    db.attempts.push({
      id: attemptId,
      test_id: test.id,
      user_id: user.id,
      answers,
      score,
      total_marks: test.total_marks,
      correct_count: correctCount,
      wrong_count: wrongCount,
      total_questions: test.questions.length,
      time_taken_seconds: timeTakenSeconds,
      submitted_at: nowIso,
    });

    const totalQuestions = test.questions.length;
    const unattemptedCount = Math.max(0, totalQuestions - correctCount - wrongCount);
    const attemptedCount = correctCount + wrongCount;
    const pct = test.total_marks > 0 ? (score / test.total_marks) * 100 : 0;
    const percentage = Math.round(pct * 10) / 10;
    const accuracyPercent = attemptedCount > 0 ? Math.round((correctCount / attemptedCount) * 1000) / 10 : 0;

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
      await syncLocalStudentWithTimeout(db, user.id);
    }

    return {
      test: {
        id: test.id,
        course_id: test.course_id,
        title: test.title,
        subject: test.subject,
        description: test.description,
        duration_minutes: test.duration_minutes,
        total_marks: test.total_marks,
        scheduled_date: test.scheduled_date,
        attachments: test.attachments || [],
      },
      attempt: {
        id: attemptId,
        score,
        total_marks: test.total_marks,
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
    } as T;
  }

  if (pathname.startsWith('/api/tests/') && method === 'GET') {
    const user = requireCurrentUser(db);
    const testId = pathname.split('/').pop()!;
    await syncCloudToMemoryDb(db, true);
    const test = db.tests.find((t) => t.id === testId);
    if (!test) throw new Error('Test not found');
    assertEntityUnlockedLocal(db, user, test.course_id);
    const isAdmin = user.role === 'admin';
    const detail: TestDetail = {
      id: test.id,
      course_id: test.course_id,
      folder_id: test.folder_id || '',
      title: test.title,
      subject: test.subject,
      description: test.description,
      thumbnail_url: test.thumbnail_url || '',
      duration_minutes: test.duration_minutes,
      total_marks: test.total_marks,
      scheduled_date: test.scheduled_date,
      attachments: test.attachments || [],
      external_url: isAdmin ? String(test.external_url || '') : '',
      has_external_url: Boolean(String(test.external_url || '').trim()),
      questions: test.questions.map((q) => {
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
          ...(isAdmin ? { correctIndex: q.correctIndex ?? 0, explanation: q.explanation || '' } : {}),
        };
      }),
    };
    return { test: detail } as T;
  }

  // ==================== LIVE CLASSES (SUPABASE CLOUD) ====================
  if (pathname === '/api/live-classes' && method === 'GET') {
    const user = requireCurrentUser(db);
    await syncCloudToMemoryDb(db, forceRefreshParam);
    const isAdmin = user.role === 'admin';
    const classes = db.liveClasses
      .filter((lc) => isEntityUnlockedForLocalUser(db, user, lc.course_id))
      .sort(
        (a, b) =>
          (Date.parse(b.scheduled_start || b.created_at || '') || 0) -
          (Date.parse(a.scheduled_start || a.created_at || '') || 0)
      )
      .map((lc) => {
        const effStatus = computeEffectiveStatus(lc);
        return {
          ...lc,
          effective_status: effStatus,
          has_reminder: db.reminders.some((r) => r.user_id === user.id && r.live_class_id === lc.id),
          meeting_url: isAdmin || effStatus === 'live' ? lc.meeting_url : '',
        };
      });
    return { classes, locked: !isStoredUserUnlocked(user) && classes.length === 0 } as T;
  }

  if (pathname.startsWith('/api/live-classes/') && pathname.endsWith('/reminder') && method === 'POST') {
    const user = requireCurrentUser(db);
    const lcId = pathname.split('/')[3];
    const lc = db.liveClasses.find((x) => x.id === lcId);
    assertEntityUnlockedLocal(db, user, lc?.course_id || '');
    const existingIdx = db.reminders.findIndex((r) => r.user_id === user.id && r.live_class_id === lcId);
    let hasReminder = false;
    if (existingIdx >= 0) {
      db.reminders.splice(existingIdx, 1);
    } else {
      db.reminders.push({ user_id: user.id, live_class_id: lcId });
      hasReminder = true;
    }
    user.updatedAt = nowIso;
    await persistNativeState();
    if (user.role === 'student') {
      await syncLocalStudentWithTimeout(db, user.id, 2000);
    }
    return { hasReminder } as T;
  }

  // ==================== PROGRESS & DOWNLOADS ====================
  if (pathname === '/api/progress' && method === 'GET') {
    const user = requireCurrentUser(db);
    await syncCloudToMemoryDb(db, forceRefreshParam);
    const unlockedMaterials = db.materials.filter((m) => isEntityUnlockedForLocalUser(db, user, m.course_id));
    const unlockedTests = db.tests.filter((t) => isEntityUnlockedForLocalUser(db, user, t.course_id));
    if (!isStoredUserUnlocked(user) && unlockedMaterials.length === 0 && unlockedTests.length === 0) {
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
    const lectures = unlockedMaterials.filter((m) => m.category === 'lectures');
    const dpps = unlockedMaterials.filter((m) => m.category === 'dpps');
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
      totalTests: unlockedTests.length,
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
    const materialId = String(body.materialId || '');
    const mat = db.materials.find((m) => m.id === materialId);
    assertEntityUnlockedLocal(db, user, mat?.course_id || '');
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
      await syncLocalStudentWithTimeout(db, user.id);
    }
    return { success: true } as T;
  }

  if (pathname === '/api/progress/dpp' && method === 'POST') {
    const user = requireCurrentUser(db);
    const materialId = String(body.materialId || '');
    const mat = db.materials.find((m) => m.id === materialId);
    assertEntityUnlockedLocal(db, user, mat?.course_id || '');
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
      await syncLocalStudentWithTimeout(db, user.id);
    }
    return { success: true } as T;
  }

  if (pathname === '/api/downloads' && method === 'GET') {
    const user = requireCurrentUser(db);
    await syncCloudToMemoryDb(db, forceRefreshParam).catch(() => {});
    const downloads = db.downloads
      .filter((d) => d.user_id === user.id)
      .filter((d) => !d.course_id || d.course_id === 'downloads' || isEntityUnlockedForLocalUser(db, user, d.course_id))
      .map((d) => {
        const mat = db.materials.find((m) => m.id === d.material_id);
        return {
          ...d,
          title: d.title || mat?.title || 'Download',
          subject: d.subject || mat?.subject || 'General',
          category: d.category || mat?.category || 'dpps',
          course_id: d.course_id || mat?.course_id || '',
          description: d.description || mat?.description || '',
          file_url: d.file_url || mat?.file_url || '',
          video_url: d.video_url || mat?.video_url || '',
          thumbnail_url: d.thumbnail_url || mat?.thumbnail_url || '',
          file_size_label: d.file_size_label || mat?.file_size_label || '',
          folder_id: d.folder_id || mat?.download_folder_id || mat?.folder_id || '',
          download_folder_id: mat?.download_folder_id || '',
          attached_note_title: mat?.attached_note_title || '',
          attached_note_file_url: mat?.attached_note_file_url || '',
          teacher_name: mat?.teacher_name || '',
          chapter_number: mat?.chapter_number || 1,
          duration_seconds: mat?.duration_seconds || 0,
          content_body: mat?.content_body || '',
          is_downloaded: 1,
        };
      })
      .sort((a, b) => b.downloaded_at.localeCompare(a.downloaded_at));

    const downloadFolders = db.folders
      .filter((f) => f.category === 'downloads')
      .sort(
        (a, b) =>
          (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
          (Date.parse(b.created_at || '') || 0) - (Date.parse(a.created_at || '') || 0)
      );
    const catalogItems = db.materials.filter(
      (m) =>
        (m.category === 'downloads' || Boolean(m.download_folder_id && m.download_folder_id.trim())) &&
        (!m.course_id || m.course_id === 'downloads' || isEntityUnlockedForLocalUser(db, user, m.course_id))
    );

    return {
      downloads,
      folders: downloadFolders,
      catalogItems,
      locked: !isStoredUserUnlocked(user) && downloads.length === 0 && catalogItems.length === 0,
    } as T;
  }

  if (pathname === '/api/downloads' && method === 'POST') {
    const user = requireCurrentUser(db);
    const materialId = String(body.materialId || body.itemId || genId('dl'));
    const mat = db.materials.find((m) => m.id === materialId);
    const courseId = String(body.courseId || body.course_id || mat?.course_id || '');
    if (courseId && courseId !== 'downloads') {
      assertEntityUnlockedLocal(db, user, courseId);
    }
    const existing = db.downloads.find((d) => d.user_id === user.id && d.material_id === materialId);
    const nextRecord: StoredDownload = {
      id: existing?.id || genId('dl'),
      user_id: user.id,
      material_id: materialId,
      item_type: String(body.itemType || body.item_type || existing?.item_type || 'material'),
      course_id: courseId,
      category: String(body.category || mat?.category || existing?.category || 'dpps'),
      subject: String(body.subject || mat?.subject || existing?.subject || 'General'),
      title: String(body.title || mat?.title || existing?.title || 'Study Material'),
      description: String(body.description || mat?.description || existing?.description || ''),
      file_url: String(body.fileUrl || body.file_url || mat?.file_url || existing?.file_url || ''),
      video_url: String(body.videoUrl || body.video_url || mat?.video_url || existing?.video_url || ''),
      thumbnail_url: String(body.thumbnailUrl || body.thumbnail_url || mat?.thumbnail_url || existing?.thumbnail_url || ''),
      file_size_label: String(
        body.fileSizeLabel || body.file_size_label || mat?.file_size_label || existing?.file_size_label || ''
      ),
      mime_type: String(body.mimeType || body.mime_type || existing?.mime_type || ''),
      parent_id: String(body.parentId || body.parent_id || existing?.parent_id || ''),
      folder_id: String(
        body.folderId || body.downloadFolderId || body.folder_id || mat?.download_folder_id || existing?.folder_id || ''
      ),
      downloaded_at: nowIso,
    };
    if (existing) {
      Object.assign(existing, nextRecord);
    } else {
      db.downloads.push(nextRecord);
    }
    user.updatedAt = nowIso;
    await persistNativeState();
    if (user.role === 'student') {
      await syncLocalStudentWithTimeout(db, user.id, 2000);
    }
    return { success: true, materialId } as T;
  }

  if (pathname.startsWith('/api/downloads/') && method === 'DELETE') {
    const user = requireCurrentUser(db);
    const matId = pathname.split('/').pop()!;
    db.downloads = db.downloads.filter((d) => !(d.user_id === user.id && (d.material_id === matId || d.id === matId)));
    user.updatedAt = nowIso;
    await persistNativeState();
    if (user.role === 'student') {
      await syncLocalStudentWithTimeout(db, user.id, 2000);
    }
    return { success: true } as T;
  }

  // ==================== NOTIFICATIONS & SUPPORT ====================
  if (pathname === '/api/notifications' && method === 'GET') {
    const user = requireCurrentUser(db);
    await syncCloudToMemoryDb(db, forceRefreshParam);
    const items: NotificationItem[] = db.notifications
      .filter(
        (n) =>
          (!n.user_id || n.user_id === user.id) &&
          n.type !== 'entity_meta_sync' &&
          n.type !== 'student_activity_sync' &&
          n.type !== 'support_ticket_sync'
      )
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
    user.updatedAt = nowIso;
    await persistNativeState();
    if (user.role === 'student') {
      await syncLocalStudentWithTimeout(db, user.id, 2000);
    }
    return { success: true } as T;
  }

  if (pathname.startsWith('/api/notifications/') && pathname.endsWith('/read') && method === 'POST') {
    const user = requireCurrentUser(db);
    const notifId = pathname.split('/')[3];
    if (!db.notificationReads.some((r) => r.user_id === user.id && r.notification_id === notifId)) {
      db.notificationReads.push({ user_id: user.id, notification_id: notifId });
      user.updatedAt = nowIso;
      await persistNativeState();
      if (user.role === 'student') {
        await syncLocalStudentWithTimeout(db, user.id, 2000);
      }
    }
    return { success: true } as T;
  }

  if (pathname === '/api/support' && method === 'GET') {
    const user = requireCurrentUser(db);
    try {
      const cloud = await pullBatchContent(true);
      for (const row of cloud.notifications) {
        if (row.type === 'support_ticket_sync') {
          const parsed = JSON.parse(row.message) as Partial<StoredSupportTicket> & { id?: string };
          const ticketUserId = String(parsed.user_id || row.target_id || '');
          if (parsed.id && ticketUserId === user.id) {
            mergeLocalSupportTicket(db, user.id, { ...parsed, id: parsed.id });
          }
        } else if (row.type === 'student_activity_sync') {
          const parsed = JSON.parse(row.message) as LocalStudentActivitySnapshot;
          if (parsed.student?.id === user.id) {
            for (const tkt of parsed.supportTickets || []) {
              if (tkt?.id) mergeLocalSupportTicket(db, user.id, tkt);
            }
          }
        }
      }
      await persistNativeState();
    } catch {
      // ignore offline sync warning
    }
    const tickets = db.tickets
      .filter((t) => t.user_id === user.id)
      .map((t) => ({
        ...t,
        admin_reply: t.admin_reply || '',
        replied_at: t.replied_at || '',
        resolved_at: t.resolved_at || '',
        updated_at: t.updated_at || t.created_at,
      }))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    return { tickets } as T;
  }

  if (pathname === '/api/support' && method === 'POST') {
    const user = requireCurrentUser(db);
    const subject = String(body.subject || 'General Inquiry').trim();
    const message = String(body.message || '').trim();
    if (subject.length < 3 || message.length < 5) {
      throw new Error('Please provide both a subject and message.');
    }
    const ticket: StoredSupportTicket = {
      id: genId('tkt'),
      user_id: user.id,
      subject: subject.slice(0, 120),
      message: message.slice(0, 2000),
      status: 'Open',
      admin_reply: '',
      replied_at: '',
      resolved_at: '',
      created_at: nowIso,
      updated_at: nowIso,
    };
    db.tickets.unshift(ticket);
    await persistNativeState();
    await syncLocalStudentWithTimeout(db, user.id);
    const passcode = activeAdminPasscodeMemory.trim();
    if (passcode) {
      upsertBatchEntity(passcode, 'notification', {
        id: `tkt_sync_${ticket.id}`,
        user_id: '__student_activity__',
        type: 'support_ticket_sync',
        title: ticket.subject,
        message: JSON.stringify(ticket),
        target_screen: 'admin',
        target_id: user.id,
        created_at: nowIso,
      }).catch(() => {});
    }
    return { success: true, id: ticket.id, ticket } as T;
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
        const studentTickets = snap?.supportTickets || [];
        const openTicketsCount = studentTickets.filter((t) => t.status !== 'Resolved').length;
        const avgScore =
          testAttempts.length > 0
            ? Math.round(testAttempts.reduce((acc, a) => acc + a.percentage, 0) / testAttempts.length)
            : 0;
        const timestamps = [
          ...watchedLectures.map((l) => l.last_accessed_at),
          ...testAttempts.map((a) => a.submitted_at),
          ...completedDpps.map((d) => d.completed_at),
          ...studentTickets.map((t) => t.updated_at || t.created_at),
          u.presenceUpdatedAt || '',
        ]
          .filter(Boolean)
          .sort();
        const isOnlineNow = isLocalStudentOnline(u.presenceStatus, u.presenceUpdatedAt);
        return {
          id: u.id,
          student_code: u.studentCode,
          full_name: u.fullName,
          mobile: u.mobile,
          email: u.email,
          avatar_url: u.avatarUrl || '',
          class_name: u.className,
          batch_name: normalizeStudentBatchName(u.batchName),
          is_active: u.isActive ? 1 : 0,
          batch_unlocked: u.batchUnlocked ? 1 : 0,
          created_at: u.createdAt,
          watched_lectures_count: watchedLectures.length,
          completed_lectures: watchedLectures.filter((l) => l.completed).length,
          completed_dpps_count: completedDpps.length,
          test_attempts_count: testAttempts.length,
          avg_test_score_percent: avgScore,
          last_activity_at: timestamps.length > 0 ? timestamps[timestamps.length - 1] : null,
          is_online: isOnlineNow,
          presence_status: isOnlineNow ? 'active' : 'inactive',
          presence_activity: isOnlineNow ? String(u.presenceActivity || 'Using App') : '',
          presence_updated_at: u.presenceUpdatedAt || null,
          cloud_synced: cloudSynced,
          open_tickets_count: openTicketsCount,
          total_tickets_count: studentTickets.length,
        };
      })
      .sort((a, b) => {
        if (Boolean(a.is_online) !== Boolean(b.is_online)) return a.is_online ? -1 : 1;
        if ((b.open_tickets_count || 0) !== (a.open_tickets_count || 0)) {
          return (b.open_tickets_count || 0) - (a.open_tickets_count || 0);
        }
        return String(b.created_at || '').localeCompare(String(a.created_at || ''));
      });

  if (pathname === '/api/admin/students' && method === 'GET') {
    requireAdminUser(db);
    const q = (params.get('q') || '').toLowerCase();
    const isLivePoll = params.get('live') === '1' || params.get('live') === 'true';
    const syncInfo = await syncAllStudentsWithCloud(db, !isLivePoll);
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
    const isLivePoll = params.get('live') === '1' || params.get('live') === 'true';
    const syncInfo = await syncAllStudentsWithCloud(db, !isLivePoll);
    const snap = buildLocalStudentSnapshot(db, studentId);
    if (!snap) throw new Error('Student not found.');
    const summary = buildLocalAdminStudentsList('', syncInfo.cloudSynced).find((s) => s.id === studentId);
    const isOnlineNow = isLocalStudentOnline(snap.student.presence_status, snap.student.presence_updated_at);
    const detail: StudentActivityDetail = {
      student: summary || {
        ...snap.student,
        is_online: isOnlineNow,
        presence_status: isOnlineNow ? 'active' : 'inactive',
        presence_activity: isOnlineNow ? snap.student.presence_activity || 'Using App' : '',
        presence_updated_at: snap.student.presence_updated_at || null,
        watched_lectures_count: snap.watchedLectures.length,
        completed_lectures: snap.watchedLectures.filter((l) => l.completed).length,
        completed_dpps_count: snap.completedDpps.length,
        test_attempts_count: snap.testAttempts.length,
        avg_test_score_percent: 0,
        last_activity_at: null,
        cloud_synced: syncInfo.cloudSynced,
        open_tickets_count: (snap.supportTickets || []).filter((t) => t.status !== 'Resolved').length,
        total_tickets_count: (snap.supportTickets || []).length,
      },
      watchedLectures: snap.watchedLectures,
      testAttempts: snap.testAttempts,
      completedDpps: snap.completedDpps,
      supportTickets: snap.supportTickets || [],
      cloudSynced: syncInfo.cloudSynced,
      syncNote: syncInfo.cloudSyncError || (syncInfo.cloudSynced ? 'Synced with Supabase cloud' : 'Local memory view'),
    };
    return detail as T;
  }

  if (pathname === '/api/admin/support' && method === 'GET') {
    requireAdminUser(db);
    await syncAllStudentsWithCloud(db, false);
    const tickets: SupportTicket[] = db.tickets
      .map((t) => {
        const student = db.users.find((u) => u.id === t.user_id);
        return {
          ...t,
          admin_reply: t.admin_reply || '',
          replied_at: t.replied_at || '',
          resolved_at: t.resolved_at || '',
          updated_at: t.updated_at || t.created_at,
          student_name: student?.fullName || 'Student',
          student_code: student?.studentCode || '',
          student_mobile: student?.mobile || '',
          student_avatar_url: student?.avatarUrl || '',
        };
      })
      .sort((a, b) => {
        const rank = (s: string) => (s === 'Open' ? 0 : s === 'Replied' ? 1 : 2);
        const rDiff = rank(a.status) - rank(b.status);
        if (rDiff !== 0) return rDiff;
        return (b.updated_at || b.created_at).localeCompare(a.updated_at || a.created_at);
      });
    return { tickets } as T;
  }

  if (pathname.startsWith('/api/admin/support/') && method === 'PATCH') {
    requireAdminUser(db);
    const id = pathname.split('/').pop()!;
    const existing = db.tickets.find((t) => t.id === id);
    if (!existing) throw new Error('Support ticket not found.');

    const incomingReply =
      typeof body.adminReply === 'string'
        ? body.adminReply.trim().slice(0, 2000)
        : typeof body.admin_reply === 'string'
          ? body.admin_reply.trim().slice(0, 2000)
          : existing.admin_reply || '';
    const markResolved = Boolean(body.markResolved);
    const requestedStatus = typeof body.status === 'string' ? body.status.trim() : '';

    if (requestedStatus && !['Open', 'Replied', 'Resolved'].includes(requestedStatus)) {
      throw new Error('Invalid ticket status.');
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
      throw new Error('Please write a reply message or select a status update.');
    }

    const nextRepliedAt = incomingReply
      ? incomingReply !== (existing.admin_reply || '')
        ? nowIso
        : existing.replied_at || nowIso
      : existing.replied_at || '';
    const nextResolvedAt = nextStatus === 'Resolved' ? existing.resolved_at || nowIso : '';

    existing.status = nextStatus;
    existing.admin_reply = incomingReply;
    existing.replied_at = nextRepliedAt;
    existing.resolved_at = nextResolvedAt;
    existing.updated_at = nowIso;

    const student = db.users.find((u) => u.id === existing.user_id);
    const enriched: SupportTicket = {
      ...existing,
      student_name: student?.fullName || 'Student',
      student_code: student?.studentCode || '',
      student_mobile: student?.mobile || '',
      student_avatar_url: student?.avatarUrl || '',
    };

    const notifId = genId('notif');
    const notifTitle =
      nextStatus === 'Resolved'
        ? `Ticket Solved: ${existing.subject}`
        : `Support Reply: ${existing.subject}`;
    const notifMsg = incomingReply || 'Your support ticket has been marked as solved by the Admin.';
    db.notifications.unshift({
      id: notifId,
      user_id: existing.user_id,
      type: 'support_reply',
      title: notifTitle,
      message: notifMsg.slice(0, 500),
      target_screen: 'help_support',
      target_id: existing.id,
      created_at: nowIso,
    });

    await persistNativeState();
    const passcode = activeAdminPasscodeMemory.trim();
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
        message: JSON.stringify(enriched),
        target_screen: 'help_support',
        target_id: existing.user_id,
        created_at: nowIso,
      }).catch(() => {});
      syncSingleStudentToCloud(db, existing.user_id).catch(() => {});
      relayPushFromNativeAdmin(passcode, {
        userId: existing.user_id,
        title: notifTitle,
        body: notifMsg.slice(0, 200),
        tag: `support-${existing.id}`,
        targetScreen: 'help_support',
        targetId: existing.id,
      });
    }

    return { success: true, ticket: enriched } as T;
  }

  if (pathname.startsWith('/api/admin/students/') && method === 'PATCH') {
    requireAdminUser(db);
    const id = pathname.split('/').pop()!;
    const st = db.users.find((u) => u.id === id);
    if (!st) throw new Error('Student not found.');
    if (st.role === 'admin' || st.mobile === '9999999999') {
      throw new Error('Admin account cannot be suspended.');
    }
    st.isActive = Boolean(body.isActive);
    st.updatedAt = nowIso;
    await persistNativeState();
    await syncLocalStudentWithTimeout(db, st.id, 4000);
    return { success: true } as T;
  }

  if (pathname === '/api/admin/courses' && method === 'POST') {
    const passcode = requireCloudAdminPasscode(db);
    const title = String(body.title || '').trim();
    if (title.length < 2) throw new Error('Course title is required.');

    const id = genId('crs');
    const accessKey = String(body.accessKey ?? body.access_key ?? '').trim();
    let bannerUrl = normalizeProvidedUrl(String(body.bannerUrl || body.banner_url || ''));
    const uploadedBannerBase64 =
      typeof body.uploadedBannerBase64 === 'string' ? body.uploadedBannerBase64 : '';
    if (uploadedBannerBase64.startsWith('data:image/')) {
      const uploaded = await uploadBatchFile(passcode, uploadedBannerBase64, `${id}_banner`);
      bannerUrl = uploaded.publicUrl;
    }

    const parsedModules = Array.isArray(body.modules)
      ? normalizeCourseModules(body.modules, { fallbackToDefaults: false })
      : null;

    const priceLabel = accessKey ? 'Purchase' : 'Free Course';
    const cloudRecord = {
      id,
      title,
      class_name: String(body.className ?? body.class_name ?? '10th').trim(),
      academic_session: String(body.academicSession ?? body.academic_session ?? '').trim(),
      description: String(body.description || '').trim(),
      banner_url: bannerUrl,
      logo_url: '',
      price_label: priceLabel,
      is_active: 1,
      created_at: nowIso,
      updated_at: nowIso,
    };
    await upsertBatchEntity(passcode, 'course', cloudRecord);
    if (accessKey || parsedModules) {
      await upsertBatchEntity(passcode, 'notification', {
        id: `meta_${id}`,
        user_id: '__entity_meta__',
        type: 'entity_meta_sync',
        title: `meta:course:${id}`,
        message: JSON.stringify({
          entityType: 'course',
          access_key: accessKey,
          ...(parsedModules ? { modules: parsedModules } : {}),
        }),
        target_screen: 'admin',
        target_id: id,
        created_at: nowIso,
      });
    }

    const course: Course = {
      id,
      title: cloudRecord.title,
      class_name: cloudRecord.class_name,
      academic_session: cloudRecord.academic_session,
      description: cloudRecord.description,
      banner_url: cloudRecord.banner_url,
      logo_url: '',
      price_label: priceLabel,
      access_key: accessKey,
      has_access_key: Boolean(accessKey),
      modules: parsedModules ?? cloneDefaultCourseModules(),
    };
    db.courses.push(course);
    invalidateBatchPullCache();
    return { success: true, id: course.id, course, modules: course.modules } as T;
  }

  if (pathname.startsWith('/api/admin/courses/') && pathname.endsWith('/modules') && method === 'PATCH') {
    const passcode = requireCloudAdminPasscode(db);
    const parts = pathname.split('/');
    const id = parts[parts.length - 2];
    const c = db.courses.find((x) => x.id === id);
    if (!c) throw new Error('Course not found.');

    const resetDefaults = body.resetDefaults === true;
    if (!resetDefaults && !Array.isArray(body.modules)) {
      throw new Error('Modules array is required.');
    }
    const normalized = resetDefaults
      ? null
      : normalizeCourseModules(body.modules, { fallbackToDefaults: false });

    await upsertBatchEntity(passcode, 'notification', {
      id: `meta_${id}`,
      user_id: '__entity_meta__',
      type: 'entity_meta_sync',
      title: `meta:course:${id}`,
      message: JSON.stringify({
        entityType: 'course',
        access_key: c.access_key || '',
        ...(normalized ? { modules: normalized } : {}),
      }),
      target_screen: 'admin',
      target_id: id,
      created_at: nowIso,
    });

    c.modules = normalized ?? cloneDefaultCourseModules();
    c.updated_at = nowIso;
    invalidateBatchPullCache();
    return { success: true, modules: c.modules } as T;
  }

  if (pathname.startsWith('/api/admin/courses/') && method === 'PUT') {
    const passcode = requireCloudAdminPasscode(db);
    const id = pathname.split('/').pop()!;
    const c = db.courses.find((x) => x.id === id);
    if (!c) throw new Error('Course not found.');

    const title = String(body.title || c.title).trim();
    if (title.length < 2) throw new Error('Course title is required.');
    const accessKey =
      body.accessKey !== undefined || body.access_key !== undefined
        ? String(body.accessKey ?? body.access_key ?? '').trim()
        : String(c.access_key || '');

    let bannerUrl =
      body.bannerUrl !== undefined ? normalizeProvidedUrl(String(body.bannerUrl || '')) : c.banner_url;
    const uploadedBannerBase64 =
      typeof body.uploadedBannerBase64 === 'string' ? body.uploadedBannerBase64 : '';
    if (uploadedBannerBase64.startsWith('data:image/')) {
      const uploaded = await uploadBatchFile(passcode, uploadedBannerBase64, `${id}_banner`);
      bannerUrl = uploaded.publicUrl;
    }

    const nextModules =
      body.resetModulesToDefault === true
        ? null
        : Array.isArray(body.modules)
          ? normalizeCourseModules(body.modules, { fallbackToDefaults: false })
          : Array.isArray(c.modules)
            ? c.modules
            : null;

    const priceLabel = accessKey ? 'Purchase' : 'Free Course';
    const cloudRecord = {
      id,
      title,
      class_name: String(body.className ?? body.class_name ?? c.class_name).trim(),
      academic_session: String(body.academicSession ?? body.academic_session ?? c.academic_session).trim(),
      description: String(body.description ?? c.description).trim(),
      banner_url: bannerUrl,
      logo_url: c.logo_url || '',
      price_label: priceLabel,
      is_active: 1,
      created_at: c.created_at || nowIso,
      updated_at: nowIso,
    };
    await upsertBatchEntity(passcode, 'course', cloudRecord);
    if (accessKey || nextModules) {
      await upsertBatchEntity(passcode, 'notification', {
        id: `meta_${id}`,
        user_id: '__entity_meta__',
        type: 'entity_meta_sync',
        title: `meta:course:${id}`,
        message: JSON.stringify({
          entityType: 'course',
          access_key: accessKey,
          ...(nextModules ? { modules: nextModules } : {}),
        }),
        target_screen: 'admin',
        target_id: id,
        created_at: nowIso,
      });
    } else {
      await deleteBatchEntity(passcode, 'notification', `meta_${id}`).catch(() => {});
    }

    c.title = cloudRecord.title;
    c.class_name = cloudRecord.class_name;
    c.academic_session = cloudRecord.academic_session;
    c.description = cloudRecord.description;
    c.banner_url = cloudRecord.banner_url;
    c.price_label = priceLabel;
    c.access_key = accessKey;
    c.has_access_key = Boolean(accessKey);
    c.modules = nextModules ?? cloneDefaultCourseModules();
    invalidateBatchPullCache();
    return { success: true, course: c, modules: c.modules } as T;
  }

  if (pathname.startsWith('/api/admin/courses/') && method === 'DELETE') {
    const passcode = requireCloudAdminPasscode(db);
    const id = pathname.split('/').pop()!;
    await deleteBatchEntity(passcode, 'course', id);
    await deleteBatchEntity(passcode, 'notification', `meta_${id}`).catch(() => {});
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
    if (!courseId && category !== 'downloads' && db.courses.length > 0) {
      courseId = db.courses[0].id;
    }

    const folderId = String(body.folderId ?? body.folder_id ?? '').trim().slice(0, 80);
    const downloadFolderId = String(
      body.downloadFolderId ?? body.download_folder_id ?? (category === 'downloads' ? folderId : '')
    )
      .trim()
      .slice(0, 80);
    let attachedNoteTitle = String(body.attachedNoteTitle ?? body.attached_note_title ?? '').trim().slice(0, 160);
    let attachedNoteFileUrl = normalizeProvidedUrl(
      String(body.attachedNoteFileUrl ?? body.attached_note_file_url ?? '')
    );
    let attachedNoteId = attachedNoteFileUrl || attachedNoteTitle ? `note_${id}` : '';

    const uploadedFileBase64 = typeof body.uploadedFileBase64 === 'string' ? body.uploadedFileBase64 : '';
    const uploadedFileName = typeof body.uploadedFileName === 'string' ? body.uploadedFileName : undefined;
    const uploadedThumbBase64 = typeof body.uploadedThumbnailBase64 === 'string' ? body.uploadedThumbnailBase64 : '';
    const uploadedNoteBase64 = typeof body.uploadedNoteBase64 === 'string' ? body.uploadedNoteBase64 : '';
    const uploadedNoteFileName =
      typeof body.uploadedNoteFileName === 'string' ? body.uploadedNoteFileName : undefined;

    let fileUrl = normalizeProvidedUrl(String(body.fileUrl ?? body.file_url ?? ''));
    let videoUrl = normalizeProvidedUrl(String(body.videoUrl ?? body.video_url ?? ''));
    let thumbnailUrl = normalizeProvidedUrl(String(body.thumbnailUrl ?? body.thumbnail_url ?? ''));
    let fileSizeLabel = String(body.fileSizeLabel ?? body.file_size_label ?? '').trim();

    const needsServerFallback =
      uploadedFileBase64.startsWith('data:') ||
      uploadedThumbBase64.startsWith('data:image/') ||
      uploadedNoteBase64.startsWith('data:');
    const fallbackServerOrigin = needsServerFallback
      ? (await probePublicBackendServer().catch(() => '')) || resolveRemoteServerOrigin()
      : '';

    if (uploadedThumbBase64.startsWith('data:image/')) {
      const uploadedThumb = await uploadLargeBatchAsset(
        passcode,
        uploadedThumbBase64,
        `${id}_thumb`,
        undefined,
        fallbackServerOrigin
      );
      thumbnailUrl = uploadedThumb.publicUrl;
    }

    if (uploadedFileBase64.startsWith('data:video/')) {
      const uploadedVid = await uploadLargeBatchAsset(
        passcode,
        uploadedFileBase64,
        id,
        uploadedFileName,
        fallbackServerOrigin
      );
      videoUrl = uploadedVid.publicUrl;
      if (!fileSizeLabel) {
        fileSizeLabel = `${Math.max(0.1, Number((uploadedVid.sizeBytes / (1024 * 1024)).toFixed(1)))} MB Video`;
      }
    } else if (uploadedFileBase64.startsWith('data:')) {
      const uploadedDoc = await uploadLargeBatchAsset(
        passcode,
        uploadedFileBase64,
        id,
        uploadedFileName,
        fallbackServerOrigin
      );
      fileUrl = uploadedDoc.publicUrl;
      if (!fileSizeLabel) {
        fileSizeLabel = `${Math.max(0.1, Number((uploadedDoc.sizeBytes / (1024 * 1024)).toFixed(1)))} MB File`;
      }
    }

    if (uploadedNoteBase64.startsWith('data:')) {
      const uploadedNote = await uploadLargeBatchAsset(
        passcode,
        uploadedNoteBase64,
        `${id}_note`,
        uploadedNoteFileName,
        fallbackServerOrigin
      );
      attachedNoteFileUrl = uploadedNote.publicUrl;
      attachedNoteId = `note_${id}`;
      if (!attachedNoteTitle) attachedNoteTitle = `${title} Notes`;
    }
    if (attachedNoteFileUrl && !attachedNoteTitle) {
      attachedNoteTitle = `${title} Notes`;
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

    const rawCreatedAt = String(body.createdAt ?? body.created_at ?? '').trim();
    const itemCreatedAt =
      rawCreatedAt && !Number.isNaN(Date.parse(rawCreatedAt)) ? new Date(rawCreatedAt).toISOString() : nowIso;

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
      folder_id: folderId,
      download_folder_id: downloadFolderId,
      attached_note_id: attachedNoteId,
      attached_note_title: attachedNoteTitle,
      attached_note_file_url: attachedNoteFileUrl,
      created_at: itemCreatedAt,
    };

    await upsertBatchEntity(passcode, 'material', {
      id: mat.id,
      course_id: mat.course_id,
      category: mat.category,
      subject: mat.subject,
      title: mat.title,
      description: mat.description,
      teacher_name: mat.teacher_name,
      file_url: mat.file_url,
      video_url: mat.video_url,
      thumbnail_url: mat.thumbnail_url,
      duration_seconds: mat.duration_seconds,
      file_size_label: mat.file_size_label,
      chapter_number: mat.chapter_number,
      content_body: mat.content_body,
      created_at: mat.created_at,
    });

    if (folderId || downloadFolderId || attachedNoteFileUrl || attachedNoteTitle) {
      await upsertBatchEntity(passcode, 'notification', {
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
        created_at: nowIso,
      }).catch(() => {});
    }

    db.materials.unshift(mat);
    if (category === 'lectures' || category === 'dpps' || category === 'notes') {
      const ntfType = category === 'lectures' ? 'new_lecture' : category === 'dpps' ? 'new_dpp' : 'new_notes';
      const ntfTitle =
        category === 'lectures'
          ? `New Lecture: ${title}`
          : category === 'dpps'
            ? `New DPP: ${title}`
            : `New Notes: ${title}`;
      const ntfMsg = `${subject}${mat.teacher_name ? ` — ${mat.teacher_name}` : ''}`;
      const notif = {
        id: genId('notif'),
        user_id: null,
        type: ntfType,
        title: ntfTitle,
        message: ntfMsg,
        thumbnail_url: thumbnailUrl,
        target_screen: 'course_category',
        target_id: category,
        created_at: nowIso,
      };
      await upsertBatchEntity(passcode, 'notification', notif);
      db.notifications.unshift(notif);
      relayPushFromNativeAdmin(passcode, {
        title: notif.title,
        body: notif.message,
        image: thumbnailUrl,
        tag: notif.id,
        targetScreen: 'course_category',
        targetId: category,
      });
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

    const folderId =
      body.folderId !== undefined ? String(body.folderId || '').trim().slice(0, 80) : existing.folder_id || '';
    const downloadFolderId =
      body.downloadFolderId !== undefined
        ? String(body.downloadFolderId || '').trim().slice(0, 80)
        : existing.download_folder_id || '';
    let attachedNoteTitle =
      body.attachedNoteTitle !== undefined
        ? String(body.attachedNoteTitle || '').trim().slice(0, 160)
        : existing.attached_note_title || '';
    let attachedNoteFileUrl =
      body.attachedNoteFileUrl !== undefined
        ? normalizeProvidedUrl(String(body.attachedNoteFileUrl || ''))
        : existing.attached_note_file_url || '';
    let attachedNoteId =
      attachedNoteFileUrl || attachedNoteTitle ? existing.attached_note_id || `note_${existing.id}` : '';

    let fileUrl = body.fileUrl !== undefined ? normalizeProvidedUrl(String(body.fileUrl)) : existing.file_url;
    let videoUrl = body.videoUrl !== undefined ? normalizeProvidedUrl(String(body.videoUrl)) : existing.video_url;
    let thumbnailUrl =
      body.thumbnailUrl !== undefined ? normalizeProvidedUrl(String(body.thumbnailUrl)) : existing.thumbnail_url;
    let fileSizeLabel = String(body.fileSizeLabel ?? existing.file_size_label).trim();

    const uploadedFileBase64 = typeof body.uploadedFileBase64 === 'string' ? body.uploadedFileBase64 : '';
    const uploadedFileName = typeof body.uploadedFileName === 'string' ? body.uploadedFileName : undefined;
    const uploadedThumbBase64 = typeof body.uploadedThumbnailBase64 === 'string' ? body.uploadedThumbnailBase64 : '';
    const uploadedNoteBase64 = typeof body.uploadedNoteBase64 === 'string' ? body.uploadedNoteBase64 : '';
    const uploadedNoteFileName =
      typeof body.uploadedNoteFileName === 'string' ? body.uploadedNoteFileName : undefined;

    const needsServerFallback =
      uploadedFileBase64.startsWith('data:') ||
      uploadedThumbBase64.startsWith('data:image/') ||
      uploadedNoteBase64.startsWith('data:');
    const fallbackServerOrigin = needsServerFallback
      ? (await probePublicBackendServer().catch(() => '')) || resolveRemoteServerOrigin()
      : '';

    if (uploadedThumbBase64.startsWith('data:image/')) {
      const uploadedThumb = await uploadLargeBatchAsset(
        passcode,
        uploadedThumbBase64,
        `${id}_thumb`,
        undefined,
        fallbackServerOrigin
      );
      thumbnailUrl = uploadedThumb.publicUrl;
    }
    if (uploadedFileBase64.startsWith('data:video/')) {
      const uploadedVid = await uploadLargeBatchAsset(
        passcode,
        uploadedFileBase64,
        id,
        uploadedFileName,
        fallbackServerOrigin
      );
      videoUrl = uploadedVid.publicUrl;
      fileSizeLabel = `${Math.max(0.1, Number((uploadedVid.sizeBytes / (1024 * 1024)).toFixed(1)))} MB Video`;
    } else if (uploadedFileBase64.startsWith('data:')) {
      const uploadedDoc = await uploadLargeBatchAsset(
        passcode,
        uploadedFileBase64,
        id,
        uploadedFileName,
        fallbackServerOrigin
      );
      fileUrl = uploadedDoc.publicUrl;
      fileSizeLabel = `${Math.max(0.1, Number((uploadedDoc.sizeBytes / (1024 * 1024)).toFixed(1)))} MB File`;
    }
    if (uploadedNoteBase64.startsWith('data:')) {
      const uploadedNote = await uploadLargeBatchAsset(
        passcode,
        uploadedNoteBase64,
        `${id}_note`,
        uploadedNoteFileName,
        fallbackServerOrigin
      );
      attachedNoteFileUrl = uploadedNote.publicUrl;
      attachedNoteId = `note_${id}`;
      if (!attachedNoteTitle) attachedNoteTitle = `${title} Notes`;
    }
    if (attachedNoteFileUrl && !attachedNoteTitle) {
      attachedNoteTitle = `${title} Notes`;
    }

    const rawCreatedAt = String(body.createdAt ?? body.created_at ?? '').trim();
    const itemCreatedAt =
      rawCreatedAt && !Number.isNaN(Date.parse(rawCreatedAt)) ? new Date(rawCreatedAt).toISOString() : existing.created_at;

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
      folder_id: folderId,
      download_folder_id: downloadFolderId,
      attached_note_id: attachedNoteId,
      attached_note_title: attachedNoteTitle,
      attached_note_file_url: attachedNoteFileUrl,
      created_at: itemCreatedAt,
    };

    await upsertBatchEntity(passcode, 'material', {
      id: updated.id,
      course_id: updated.course_id,
      category: updated.category,
      subject: updated.subject,
      title: updated.title,
      description: updated.description,
      teacher_name: updated.teacher_name,
      file_url: updated.file_url,
      video_url: updated.video_url,
      thumbnail_url: updated.thumbnail_url,
      duration_seconds: updated.duration_seconds,
      file_size_label: updated.file_size_label,
      chapter_number: updated.chapter_number,
      content_body: updated.content_body,
      created_at: updated.created_at,
    });
    await upsertBatchEntity(passcode, 'notification', {
      id: `meta_${updated.id}`,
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
      target_id: updated.id,
      created_at: nowIso,
    }).catch(() => {});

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
    const existingAttachments: TestAttachment[] = Array.isArray(body.attachments)
      ? (body.attachments as Array<Record<string, unknown>>)
          .filter((a) => a && typeof a === 'object' && String(a.url || '').trim())
          .map((a, idx) => ({
            id: String(a.id || genId(`att${idx}`)),
            name: String(a.name || `Test File ${idx + 1}`).trim(),
            url: String(a.url || '').trim(),
            mimeType: String(a.mimeType || 'application/octet-stream').trim(),
            sizeLabel: String(a.sizeLabel || '').trim(),
          }))
      : [];
    const uploadedFiles = Array.isArray(body.uploadedFiles)
      ? (body.uploadedFiles as Array<{ name?: string; dataUrl?: string; mimeType?: string; sizeLabel?: string }>)
      : [];
    const externalUrlCheck = normalizeValidExternalTestUrl(body.externalUrl ?? body.external_url);

    if (title.length < 3 || subject.length < 2) {
      throw new Error('Test title and subject are required.');
    }
    if (!externalUrlCheck.valid) {
      throw new Error('Invalid Test Website URL. Only http:// and https:// links are supported.');
    }
    const externalUrl = externalUrlCheck.url;
    if (!externalUrl && rawQuestions.length === 0 && existingAttachments.length === 0 && uploadedFiles.length === 0) {
      throw new Error('Add a test website link, at least one question, or upload a test PDF/file.');
    }

    const questions: TestQuestion[] = rawQuestions.map((q, idx) => {
      const rawImgs = Array.isArray(q.imageUrls)
        ? q.imageUrls.map((u) => String(u || '').trim()).filter(Boolean)
        : q.imageUrl && String(q.imageUrl).trim()
          ? [String(q.imageUrl).trim()]
          : [];
      return {
        id: q.id || `q_${idx + 1}_${Date.now().toString(36)}`,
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
      questions.length > 0
        ? questions.reduce((acc, q) => acc + Number(q.marks || 4), 0)
        : Math.max(0, Math.min(1000, Number(body.totalMarks ?? 0)));
    const durationMinutes = Number(body.durationMinutes ?? body.duration_minutes ?? 30);
    const id = genId('test');
    let thumbnailUrl = normalizeProvidedUrl(String(body.thumbnailUrl ?? body.thumbnail_url ?? ''));
    const uploadedThumbBase64 =
      typeof body.uploadedThumbnailBase64 === 'string' ? body.uploadedThumbnailBase64 : '';
    if (uploadedThumbBase64.startsWith('data:image/')) {
      const uploadedThumb = await uploadBatchFile(passcode, uploadedThumbBase64, `${id}_thumb`);
      thumbnailUrl = uploadedThumb.publicUrl;
    }

    const uploadedAttachments: TestAttachment[] = [];
    const testUploadOrigin = uploadedFiles.length > 0
      ? (await probePublicBackendServer().catch(() => '')) || resolveRemoteServerOrigin()
      : '';
    for (let i = 0; i < uploadedFiles.length; i += 1) {
      const f = uploadedFiles[i];
      if (!f || !f.dataUrl) continue;
      const fileName = String(f.name || `test_file_${i + 1}`).trim();
      const uploaded = await uploadLargeBatchAsset(
        passcode,
        f.dataUrl,
        `${id}_att_${existingAttachments.length + i + 1}`,
        fileName,
        testUploadOrigin
      );
      uploadedAttachments.push({
        id: genId('attf'),
        name: fileName,
        url: uploaded.publicUrl,
        mimeType: String(f.mimeType || 'application/octet-stream'),
        sizeLabel: String(f.sizeLabel || ''),
      });
    }
    const finalAttachments = [...existingAttachments, ...uploadedAttachments];

    const folderId = String(body.folderId ?? body.folder_id ?? '').trim();
    const test: StoredTest = {
      id,
      course_id: String(body.courseId ?? body.course_id ?? '').trim(),
      folder_id: folderId,
      title,
      subject,
      description: String(body.description || '').trim(),
      thumbnail_url: thumbnailUrl,
      duration_minutes: durationMinutes,
      total_marks: totalMarks,
      scheduled_date: String(body.scheduledDate ?? body.scheduled_date ?? nowIso.slice(0, 10)),
      questions,
      attachments: finalAttachments,
      external_url: externalUrl,
      is_published: true,
      created_at: nowIso,
    };

    const notifSummary =
      questions.length > 0 && finalAttachments.length > 0
        ? `${totalMarks} Marks · ${questions.length} Questions · ${finalAttachments.length} File(s)`
        : questions.length > 0
          ? `${totalMarks} Marks · ${durationMinutes} mins`
          : externalUrl
            ? `Online Website Test · ${durationMinutes} mins`
            : `${finalAttachments.length} File(s) attached${totalMarks > 0 ? ` · ${totalMarks} Marks` : ''}`;

    const notif = {
      id: genId('notif'),
      user_id: null,
      type: 'new_test',
      title: `New Test Published: ${title}`,
      message: `${subject} (${notifSummary}) is now available in Tests.`,
      thumbnail_url: thumbnailUrl,
      target_screen: 'tests',
      target_id: test.id,
      created_at: nowIso,
    };

    await upsertBatchEntity(passcode, 'test', {
      id: test.id,
      course_id: test.course_id,
      folder_id: folderId,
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
    if (thumbnailUrl || finalAttachments.length > 0 || folderId || externalUrl) {
      await upsertBatchEntity(passcode, 'notification', {
        id: `meta_${test.id}`,
        user_id: '__entity_meta__',
        type: 'entity_meta_sync',
        title: `meta:test:${test.id}`,
        message: JSON.stringify({
          kind: 'test',
          entityType: 'test',
          thumbnail_url: thumbnailUrl,
          attachments: finalAttachments,
          folder_id: folderId,
          external_url: externalUrl,
        }),
        target_screen: 'admin',
        target_id: test.id,
        created_at: nowIso,
      });
    }
    if (thumbnailUrl) {
      await upsertBatchEntity(passcode, 'notification', {
        id: `meta_${notif.id}`,
        user_id: '__entity_meta__',
        type: 'entity_meta_sync',
        title: `meta:notification:${notif.id}`,
        message: JSON.stringify({
          kind: 'notification',
          entityType: 'notification',
          thumbnail_url: thumbnailUrl,
        }),
        target_screen: 'admin',
        target_id: notif.id,
        created_at: nowIso,
      });
    }
    await upsertBatchEntity(passcode, 'notification', {
      id: notif.id,
      user_id: notif.user_id,
      type: notif.type,
      title: notif.title,
      message: notif.message,
      target_screen: notif.target_screen,
      target_id: notif.target_id,
      created_at: notif.created_at,
    });

    db.tests.unshift(test);
    db.notifications.unshift(notif);
    relayPushFromNativeAdmin(passcode, {
      title: notif.title,
      body: notif.message,
      image: thumbnailUrl,
      tag: notif.id,
      targetScreen: 'tests',
      targetId: test.id,
    });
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
    const baseExistingAttachments: TestAttachment[] =
      body.attachments !== undefined
        ? (Array.isArray(body.attachments)
            ? (body.attachments as Array<Record<string, unknown>>)
                .filter((a) => a && typeof a === 'object' && String(a.url || '').trim())
                .map((a, idx) => ({
                  id: String(a.id || genId(`att${idx}`)),
                  name: String(a.name || `Test File ${idx + 1}`).trim(),
                  url: String(a.url || '').trim(),
                  mimeType: String(a.mimeType || 'application/octet-stream').trim(),
                  sizeLabel: String(a.sizeLabel || '').trim(),
                }))
            : [])
        : existing.attachments || [];
    const uploadedFiles = Array.isArray(body.uploadedFiles)
      ? (body.uploadedFiles as Array<{ name?: string; dataUrl?: string; mimeType?: string; sizeLabel?: string }>)
      : [];
    const hasExternalUrlField = body.externalUrl !== undefined || body.external_url !== undefined;
    const externalUrlCheck = hasExternalUrlField
      ? normalizeValidExternalTestUrl(body.externalUrl ?? body.external_url)
      : normalizeValidExternalTestUrl(existing.external_url || '');

    if (title.length < 3 || subject.length < 2) {
      throw new Error('Test title and subject are required.');
    }
    if (!externalUrlCheck.valid) {
      throw new Error('Invalid Test Website URL. Only http:// and https:// links are supported.');
    }
    const externalUrl = externalUrlCheck.url;
    if (!externalUrl && rawQuestions.length === 0 && baseExistingAttachments.length === 0 && uploadedFiles.length === 0) {
      throw new Error('Add a test website link, at least one question, or upload a test PDF/file.');
    }

    const questions: TestQuestion[] = rawQuestions.map((q, idx) => {
      const rawImgs = Array.isArray(q.imageUrls)
        ? q.imageUrls.map((u) => String(u || '').trim()).filter(Boolean)
        : q.imageUrl && String(q.imageUrl).trim()
          ? [String(q.imageUrl).trim()]
          : [];
      return {
        id: q.id || `q_${idx + 1}_${Date.now().toString(36)}`,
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
      questions.length > 0
        ? questions.reduce((acc, q) => acc + Number(q.marks || 4), 0)
        : Math.max(0, Math.min(1000, Number(body.totalMarks ?? existing.total_marks ?? 0)));
    const durationMinutes = Number(body.durationMinutes ?? existing.duration_minutes);

    let thumbnailUrl =
      body.thumbnailUrl !== undefined
        ? normalizeProvidedUrl(String(body.thumbnailUrl || ''))
        : String(existing.thumbnail_url || '');
    const uploadedThumbBase64 =
      typeof body.uploadedThumbnailBase64 === 'string' ? body.uploadedThumbnailBase64 : '';
    if (uploadedThumbBase64.startsWith('data:image/')) {
      const uploadedThumb = await uploadBatchFile(passcode, uploadedThumbBase64, `${id}_thumb`);
      thumbnailUrl = uploadedThumb.publicUrl;
    }

    const uploadedAttachments: TestAttachment[] = [];
    const testPutUploadOrigin = uploadedFiles.length > 0
      ? (await probePublicBackendServer().catch(() => '')) || resolveRemoteServerOrigin()
      : '';
    for (let i = 0; i < uploadedFiles.length; i += 1) {
      const f = uploadedFiles[i];
      if (!f || !f.dataUrl) continue;
      const fileName = String(f.name || `test_file_${i + 1}`).trim();
      const uploaded = await uploadLargeBatchAsset(
        passcode,
        f.dataUrl,
        `${id}_att_${baseExistingAttachments.length + i + 1}`,
        fileName,
        testPutUploadOrigin
      );
      uploadedAttachments.push({
        id: genId('attf'),
        name: fileName,
        url: uploaded.publicUrl,
        mimeType: String(f.mimeType || 'application/octet-stream'),
        sizeLabel: String(f.sizeLabel || ''),
      });
    }
    const finalAttachments = [...baseExistingAttachments, ...uploadedAttachments];

    const nextFolderId =
      body.folderId !== undefined ? String(body.folderId).trim() : (existing.folder_id || '');
    const updated: StoredTest = {
      ...existing,
      course_id: String(body.courseId ?? existing.course_id).trim(),
      folder_id: nextFolderId,
      title,
      subject,
      description: String(body.description ?? existing.description).trim(),
      thumbnail_url: thumbnailUrl,
      duration_minutes: durationMinutes,
      total_marks: totalMarks,
      scheduled_date: String(body.scheduledDate ?? existing.scheduled_date),
      questions,
      attachments: finalAttachments,
      external_url: externalUrl,
    };

    await upsertBatchEntity(passcode, 'test', {
      id: updated.id,
      course_id: updated.course_id,
      folder_id: nextFolderId,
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
    if (thumbnailUrl || finalAttachments.length > 0 || nextFolderId || externalUrl) {
      await upsertBatchEntity(passcode, 'notification', {
        id: `meta_${updated.id}`,
        user_id: '__entity_meta__',
        type: 'entity_meta_sync',
        title: `meta:test:${updated.id}`,
        message: JSON.stringify({
          kind: 'test',
          entityType: 'test',
          thumbnail_url: thumbnailUrl,
          attachments: finalAttachments,
          folder_id: nextFolderId,
          external_url: externalUrl,
        }),
        target_screen: 'admin',
        target_id: updated.id,
        created_at: nowIso,
      });
    } else {
      await deleteBatchEntity(passcode, 'notification', `meta_${updated.id}`).catch(() => {});
    }

    const idx = db.tests.findIndex((t) => t.id === id);
    if (idx !== -1) db.tests[idx] = updated;
    invalidateBatchPullCache();
    return { success: true, id: updated.id } as T;
  }

  if (pathname.startsWith('/api/admin/tests/') && method === 'DELETE') {
    const passcode = requireCloudAdminPasscode(db);
    const id = pathname.split('/').pop()!;
    await deleteBatchEntity(passcode, 'test', id);
    await deleteBatchEntity(passcode, 'notification', `meta_${id}`).catch(() => {});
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
      thumbnail_url: thumbnailUrl,
      target_screen: 'live_classes',
      target_id: lc.id,
      created_at: nowIso,
    };

    await upsertBatchEntity(passcode, 'live_class', cloudRecord);
    if (thumbnailUrl) {
      await upsertBatchEntity(passcode, 'notification', {
        id: `meta_${notif.id}`,
        user_id: '__entity_meta__',
        type: 'entity_meta_sync',
        title: `meta:notification:${notif.id}`,
        message: JSON.stringify({ entityType: 'notification', thumbnail_url: thumbnailUrl }),
        target_screen: 'admin',
        target_id: notif.id,
        created_at: nowIso,
      });
    }
    await upsertBatchEntity(passcode, 'notification', {
      id: notif.id,
      user_id: notif.user_id,
      type: notif.type,
      title: notif.title,
      message: notif.message,
      target_screen: notif.target_screen,
      target_id: notif.target_id,
      created_at: notif.created_at,
    });

    db.liveClasses.unshift(lc);
    db.notifications.unshift(notif);
    relayPushFromNativeAdmin(passcode, {
      title: notif.title,
      body: notif.message,
      image: thumbnailUrl,
      tag: notif.id,
      targetScreen: 'live_classes',
      targetId: lc.id,
    });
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

    let nextThumbnail =
      body.thumbnailUrl !== undefined ? normalizeProvidedUrl(String(body.thumbnailUrl || '')) : lc.thumbnail_url;
    const uploadedThumbBase64 =
      typeof body.uploadedThumbnailBase64 === 'string' ? body.uploadedThumbnailBase64 : '';
    if (uploadedThumbBase64.startsWith('data:image/')) {
      const uploadedThumb = await uploadBatchFile(passcode, uploadedThumbBase64, `${id}_thumb`);
      nextThumbnail = uploadedThumb.publicUrl;
    }

    const cloudRecord = {
      id: lc.id,
      course_id: nextCourseId,
      title: nextTitle,
      subject: nextSubject,
      teacher_name: nextTeacher,
      thumbnail_url: nextThumbnail,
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
        thumbnail_url: nextThumbnail,
        target_screen: 'live_classes',
        target_id: lc.id,
        created_at: nowIso,
      };
      if (nextThumbnail) {
        await upsertBatchEntity(passcode, 'notification', {
          id: `meta_${notif.id}`,
          user_id: '__entity_meta__',
          type: 'entity_meta_sync',
          title: `meta:notification:${notif.id}`,
          message: JSON.stringify({ entityType: 'notification', thumbnail_url: nextThumbnail }),
          target_screen: 'admin',
          target_id: notif.id,
          created_at: nowIso,
        });
      }
      await upsertBatchEntity(passcode, 'notification', {
        id: notif.id,
        user_id: notif.user_id,
        type: notif.type,
        title: notif.title,
        message: notif.message,
        target_screen: notif.target_screen,
        target_id: notif.target_id,
        created_at: notif.created_at,
      });
      db.notifications.unshift(notif);
      relayPushFromNativeAdmin(passcode, {
        title: notif.title,
        body: notif.message,
        image: nextThumbnail,
        tag: notif.id,
        targetScreen: 'live_classes',
        targetId: lc.id,
      });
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
    const id = genId('notif');
    let thumbnailUrl = normalizeProvidedUrl(String(body.thumbnailUrl ?? body.thumbnail_url ?? ''));
    const uploadedThumbBase64 =
      typeof body.uploadedThumbnailBase64 === 'string' ? body.uploadedThumbnailBase64 : '';
    if (uploadedThumbBase64.startsWith('data:image/')) {
      const uploadedThumb = await uploadBatchFile(passcode, uploadedThumbBase64, `${id}_thumb`);
      thumbnailUrl = uploadedThumb.publicUrl;
    }

    const notif = {
      id,
      user_id: null,
      type: String(body.type || 'announcement'),
      title: String(body.title || 'Announcement').trim(),
      message: String(body.message || '').trim(),
      thumbnail_url: thumbnailUrl,
      target_screen: String(body.targetScreen ?? body.target_screen ?? 'home'),
      target_id: String(body.targetId ?? body.target_id ?? ''),
      created_at: nowIso,
    };
    if (thumbnailUrl) {
      await upsertBatchEntity(passcode, 'notification', {
        id: `meta_${id}`,
        user_id: '__entity_meta__',
        type: 'entity_meta_sync',
        title: `meta:notification:${id}`,
        message: JSON.stringify({ kind: 'notification', entityType: 'notification', thumbnail_url: thumbnailUrl }),
        target_screen: 'admin',
        target_id: id,
        created_at: nowIso,
      }).catch(() => {});
    }
    await upsertBatchEntity(passcode, 'notification', {
      id: notif.id,
      user_id: notif.user_id,
      type: notif.type,
      title: notif.title,
      message: notif.message,
      target_screen: notif.target_screen,
      target_id: notif.target_id,
      created_at: notif.created_at,
    });
    db.notifications.unshift(notif);
    relayPushFromNativeAdmin(passcode, {
      title: notif.title,
      body: notif.message,
      image: thumbnailUrl,
      tag: notif.id,
      targetScreen: notif.target_screen,
      targetId: notif.target_id,
    });
    invalidateBatchPullCache();
    return { success: true, id: notif.id, notification: notif } as T;
  }

  if (pathname.startsWith('/api/admin/notifications/') && method === 'DELETE') {
    const passcode = requireCloudAdminPasscode(db);
    const id = pathname.split('/').pop()!;
    await deleteBatchEntity(passcode, 'notification', id);
    await deleteBatchEntity(passcode, 'notification', `meta_${id}`).catch(() => {});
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

  if (pathname === '/api/app-update' && method === 'GET') {
    const res = await fetchLatestAppUpdate({ forceRefresh: params.get('refresh') === '1' });
    return { update: res.update, currentVersion: CURRENT_APP_VERSION } as T;
  }

  if (pathname === '/api/admin/app-update' && method === 'GET') {
    requireAdminUser(db);
    const res = await fetchLatestAppUpdate({ forceRefresh: true });
    return { update: res.update, currentVersion: CURRENT_APP_VERSION } as T;
  }

  if (pathname === '/api/admin/app-update' && method === 'POST') {
    const passcode = requireCloudAdminPasscode(db);
    const version = String(body.version || '').trim().replace(/^v/i, '').slice(0, 32);
    const releaseNotes = String(body.releaseNotes ?? body.release_notes ?? '').trim().slice(0, 4000);
    const apkUrl = String(body.apkUrl ?? body.apk_url ?? '').trim().slice(0, 1000);
    const enablePopup = Boolean(body.enablePopup ?? body.enable_popup);
    const forceUpdate = Boolean(body.forceUpdate ?? body.force_update);

    if (!version || !/^\d+(\.\d+){0,3}$/.test(version)) {
      throw new Error('Enter a valid semantic version number (for example: 1.1.0).');
    }
    if (apkUrl && !isSafeApkDownloadUrl(apkUrl)) {
      throw new Error('APK download link must be a valid http(s) URL.');
    }
    if (enablePopup && !apkUrl) {
      throw new Error('Upload an .apk file or paste a direct .apk link before enabling the popup.');
    }

    const nowIso = new Date().toISOString();
    const savedTable = await saveAppUpdateDirectToSupabaseTable({
      version,
      releaseNotes,
      apkUrl,
      enablePopup,
      forceUpdate,
    });
    await upsertBatchEntity(passcode, 'notification', {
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
    invalidateBatchPullCache();
    return {
      success: true,
      savedToSupabaseTable: savedTable,
      savedToCloudSync: true,
      update: {
        id: 'latest',
        version,
        release_notes: releaseNotes,
        apk_url: apkUrl,
        enable_popup: enablePopup,
        force_update: forceUpdate,
        updated_at: nowIso,
      },
    } as T;
  }

  if (pathname === '/api/admin/app-update' && method === 'DELETE') {
    const passcode = requireCloudAdminPasscode(db);
    const deletedTable = await deleteAppUpdateDirectFromSupabaseTable();
    let deletedCloud = false;
    try {
      await deleteBatchEntity(passcode, 'notification', 'meta_app_update_latest');
      deletedCloud = true;
    } catch {
      deletedCloud = false;
    }
    invalidateBatchPullCache();
    return {
      success: true,
      deletedFromSupabaseTable: deletedTable,
      deletedFromCloudSync: deletedCloud,
    } as T;
  }

  if (pathname === '/api/ui-bundle' && method === 'GET') {
    const bundle = await fetchLatestUiBundleFromSupabase(params.get('refresh') === '1');
    return { bundle, currentAppVersion: CURRENT_APP_VERSION } as T;
  }

  if (pathname === '/api/admin/ui-bundle' && method === 'GET') {
    requireAdminUser(db);
    const bundle = await fetchLatestUiBundleFromSupabase(true);
    return { bundle, distReady: false, currentAppVersion: CURRENT_APP_VERSION } as T;
  }

  if (pathname === '/api/admin/ui-bundle/publish' && method === 'POST') {
    const passcode = requireCloudAdminPasscode(db);
    const zipBase64Raw = typeof body.zipBase64 === 'string' ? body.zipBase64.trim() : '';
    const rawBundleUrl = typeof body.bundleUrl === 'string' ? body.bundleUrl.trim() : '';
    const notes = String(body.notes || 'Live UI update synced via Supabase').trim().slice(0, 500);
    const now = new Date();
    const autoVersion = `${now.getUTCFullYear()}.${String(now.getUTCMonth() + 1).padStart(2, '0')}.${String(now.getUTCDate()).padStart(2, '0')}.${String(now.getUTCHours()).padStart(2, '0')}${String(now.getUTCMinutes()).padStart(2, '0')}${String(now.getUTCSeconds()).padStart(2, '0')}`;
    const version = String(body.version || autoVersion).trim().slice(0, 48) || autoVersion;
    const publishedAt = now.toISOString();

    if (!zipBase64Raw && !rawBundleUrl) {
      throw new Error(
        'Upload a built dist .zip UI bundle (or paste a bundle URL) to update the UI directly from mobile, or click "Update UI" from the web Admin Panel.'
      );
    }

    let bundleUrl = rawBundleUrl;
    let storageLabel = 'Direct UI Bundle URL';
    let sizeBytes = 0;

    if (zipBase64Raw) {
      const dataUrl = zipBase64Raw.startsWith('data:')
        ? zipBase64Raw
        : `data:application/zip;base64,${zipBase64Raw}`;
      const cleanB64 = dataUrl.includes(',') ? dataUrl.split(',').pop() || '' : dataUrl;
      sizeBytes = Math.floor((cleanB64.length * 3) / 4);
      const uploaded = await uploadBatchFile(passcode, dataUrl, `ui_bundle_${version}`, `ui_bundle_${version}.zip`);
      bundleUrl = uploaded.publicUrl;
      storageLabel = 'Supabase Storage (Cloud ZIP)';
    }

    if (!bundleUrl || !/^https?:\/\//i.test(bundleUrl)) {
      throw new Error('A valid http(s) UI bundle URL or .zip upload is required.');
    }

    const metaPayload: UiBundleConfig = {
      id: 'latest',
      version,
      bundle_url: bundleUrl,
      bundle_format: 'zip',
      sha256: '',
      size_bytes: sizeBytes,
      notes,
      published_at: publishedAt,
    };

    await upsertBatchEntity(passcode, 'notification', {
      id: 'meta_ui_bundle_latest',
      user_id: '__entity_meta__',
      type: 'entity_meta_sync',
      title: `Live UI v${version}`,
      message: JSON.stringify({
        kind: 'ui_bundle',
        ...metaPayload,
      }),
      target_screen: 'admin',
      target_id: 'ui_bundle_latest',
      created_at: publishedAt,
    });
    invalidateBatchPullCache();
    return {
      success: true,
      bundle: metaPayload,
      savedToCloudSync: true,
      storageLabel,
    } as T;
  }

  if (pathname === '/api/admin/ui-bundle' && method === 'DELETE') {
    const passcode = requireCloudAdminPasscode(db);
    let deletedCloud = false;
    try {
      await deleteBatchEntity(passcode, 'notification', 'meta_ui_bundle_latest');
      deletedCloud = true;
    } catch {
      deletedCloud = false;
    }
    invalidateBatchPullCache();
    return { success: true, deletedFromCloudSync: deletedCloud } as T;
  }

  throw new Error(`Unsupported local endpoint: ${method} ${pathname}`);
}
