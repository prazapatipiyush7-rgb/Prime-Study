import {
  CertificateItem,
  Course,
  LiveClassItem,
  MaterialCategory,
  NotificationItem,
  ProgressSummary,
  PurchaseItem,
  StudyMaterial,
  TestDetail,
  TestQuestion,
  TestSummary,
  User,
} from '../types';
import { deleteLocalVideo, saveLocalVideoDataUrl } from './idbVideoStore';
import { sendOtpViaSupabase, verifyOtpViaSupabase } from './supabaseOtp';

const DB_KEY = 'abhay_batch_native_db_v1';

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

interface LocalDatabase {
  cleanedDummySeedV2?: boolean;
  users: StoredUser[];
  currentUserId: string | null;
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
  return rest;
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

const LEGACY_DUMMY_COURSE_IDS = new Set(['abhay_batch_10']);
const LEGACY_DUMMY_MATERIAL_IDS = new Set([
  'mat_lec_1',
  'mat_lec_2',
  'mat_lec_3',
  'mat_note_1',
  'mat_note_2',
  'mat_dpp_1',
  'mat_dpp_2',
  'mat_pyq_1',
  'mat_assign_1',
  'mat_imp_1',
  'mat_rev_1',
  'mat_sam_1',
  'mat_syl_1',
  'mat_ebook_1',
  'mat_ebook_2',
]);
const LEGACY_DUMMY_TEST_IDS = new Set(['test_sci_01', 'test_math_01']);
const LEGACY_DUMMY_LIVE_IDS = new Set(['live_1', 'live_2', 'live_3', 'live_4', 'live_5']);
const LEGACY_DUMMY_NOTIF_IDS = new Set(['notif_1', 'notif_2', 'notif_3', 'notif_4', 'notif_5']);

function createInitialDb(): LocalDatabase {
  return {
    cleanedDummySeedV2: true,
    users: [],
    currentUserId: null,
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

function loadDb(): LocalDatabase {
  try {
    const raw = window.localStorage.getItem(DB_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as LocalDatabase;
      if (parsed && Array.isArray(parsed.courses) && Array.isArray(parsed.materials)) {
        if (!parsed.cleanedDummySeedV2) {
          parsed.courses = parsed.courses.filter((c) => !LEGACY_DUMMY_COURSE_IDS.has(c.id));
          parsed.materials = parsed.materials.filter((m) => !LEGACY_DUMMY_MATERIAL_IDS.has(m.id));
          parsed.tests = (parsed.tests || []).filter((t) => !LEGACY_DUMMY_TEST_IDS.has(t.id));
          parsed.liveClasses = (parsed.liveClasses || []).filter((lc) => !LEGACY_DUMMY_LIVE_IDS.has(lc.id));
          parsed.notifications = (parsed.notifications || []).filter((n) => !LEGACY_DUMMY_NOTIF_IDS.has(n.id));
          parsed.purchases = (parsed.purchases || []).filter((p) => !LEGACY_DUMMY_COURSE_IDS.has(p.course_id));
          parsed.cleanedDummySeedV2 = true;
          saveDb(parsed);
        }
        return parsed;
      }
    }
  } catch {
    // ignore corrupted local storage and reset cleanly
  }
  const initial = createInitialDb();
  saveDb(initial);
  return initial;
}

function saveDb(db: LocalDatabase): void {
  try {
    window.localStorage.setItem(DB_KEY, JSON.stringify(db));
  } catch {
    // ignore quota errors
  }
}

function requireCurrentUser(db: LocalDatabase): StoredUser {
  const user = db.users.find((u) => u.id === db.currentUserId && u.isActive);
  if (!user) {
    throw new Error('Authentication required');
  }
  return user;
}

function requireAdminUser(db: LocalDatabase): StoredUser {
  const user = requireCurrentUser(db);
  if (user.role !== 'admin') {
    throw new Error('Administrator access required');
  }
  return user;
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
  const db = loadDb();
  const mat = db.materials.find((m) => m.id === materialId);
  const title = mat?.title || 'ABHAY BATCH Study Document';
  const subject = mat?.subject || 'Class 10th';
  const teacher = mat?.teacher_name || '';
  const rawBody = `${mat?.description || ''}\n\n${mat?.content_body || ''}`.trim();

  const escapePdfText = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const lines = [
    `ABHAY BATCH - Class 10th (${subject})`,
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
  const method = (options.method || 'GET').toUpperCase();
  const [pathname, queryStr] = rawPath.split('?');
  const params = new URLSearchParams(queryStr || '');
  const body = parseJsonBody(options);
  const db = loadDb();
  const nowIso = new Date().toISOString();

  // ==================== AUTH & ADMIN BOOTSTRAP ====================
  if (pathname === '/api/admin/bootstrap-status' && method === 'GET') {
    const hasAdmin = db.users.some((u) => u.role === 'admin');
    return { hasAdmin, envPasscodeConfigured: false } as T;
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
    saveDb(db);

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
      saveDb(db);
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
    if (db.users.some((u) => u.mobile === mobile)) throw new Error('Mobile number already registered.');

    await verifyAndConsumeOtp(mobile, 'signup', otp, sessionId);

    const newUser: StoredUser = {
      id: genId('usr'),
      studentCode: `ABH-10-${String(db.users.length + 1).padStart(4, '0')}`,
      fullName,
      mobile,
      email,
      password,
      role: 'student',
      avatarUrl: '',
      className: '10th',
      batchName: 'ABHAY BATCH',
      isActive: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    db.users.push(newUser);
    db.currentUserId = newUser.id;
    const firstCourse = db.courses[0];
    if (firstCourse) {
      db.purchases.push({
        id: genId('pur'),
        user_id: newUser.id,
        course_id: firstCourse.id,
        course_title: firstCourse.title,
        class_name: firstCourse.class_name,
        academic_session: firstCourse.academic_session,
        order_code: `ORD-${newUser.studentCode}`,
        amount_inr: 0,
        status: 'Active',
        purchased_at: nowIso,
      });
    }
    saveDb(db);
    return { user: sanitizeUser(newUser), token: `local_${newUser.id}` } as T;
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
          studentCode: `ABH-10-${String(db.users.length + 1).padStart(4, '0')}`,
          fullName: `Student ${mobile.slice(-4)}`,
          mobile,
          email: '',
          password: '',
          role: 'student',
          avatarUrl: '',
          className: '10th',
          batchName: 'ABHAY BATCH',
          isActive: true,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        db.users.push(user);
        const firstCourse = db.courses[0];
        if (firstCourse) {
          db.purchases.push({
            id: genId('pur'),
            user_id: user.id,
            course_id: firstCourse.id,
            course_title: firstCourse.title,
            class_name: firstCourse.class_name,
            academic_session: firstCourse.academic_session,
            order_code: `ORD-${user.studentCode}`,
            amount_inr: 0,
            status: 'Active',
            purchased_at: nowIso,
          });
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
    db.currentUserId = user.id;
    saveDb(db);
    return { user: sanitizeUser(user), token: `local_${user.id}` } as T;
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
    saveDb(db);
    return { success: true, message: 'Password updated! You can now sign in.' } as T;
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    db.currentUserId = null;
    saveDb(db);
    return { success: true } as T;
  }

  if (pathname === '/api/auth/me' && method === 'GET') {
    const user = requireCurrentUser(db);
    return { user: sanitizeUser(user) } as T;
  }

  if (pathname === '/api/admin/claim' && method === 'POST') {
    if (db.users.some((u) => u.role === 'admin')) {
      throw new Error('Administrator already exists.');
    }
    const mobile = normalizeMobile(String(body.mobile || ''));
    const password = String(body.password || '');
    const fullName = String(body.fullName || 'ABHAY Administrator').trim();
    if (!/^\d{10}$/.test(mobile)) throw new Error('Enter a valid 10-digit mobile number.');
    if (password.length < 6) throw new Error('Password must be at least 6 characters.');

    let admin = db.users.find((u) => u.mobile === mobile);
    if (admin) {
      admin.role = 'admin';
      admin.password = password;
      admin.fullName = fullName;
      admin.updatedAt = nowIso;
    } else {
      admin = {
        id: genId('adm'),
        studentCode: `ABH-ADM-${String(db.users.length + 1).padStart(3, '0')}`,
        fullName,
        mobile,
        email: '',
        password,
        role: 'admin',
        avatarUrl: '',
        className: '10th',
        batchName: 'ABHAY BATCH',
        isActive: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      db.users.push(admin);
    }
    db.currentUserId = admin.id;
    saveDb(db);
    return { user: sanitizeUser(admin), token: `local_${admin.id}` } as T;
  }

  if (pathname === '/api/admin/login' && method === 'POST') {
    const mobile = normalizeMobile(String(body.mobile || ''));
    const password = String(body.password || '');
    const admin = db.users.find((u) => u.mobile === mobile && u.role === 'admin');
    if (!admin || admin.password !== password) {
      throw new Error('Invalid administrator credentials.');
    }
    db.currentUserId = admin.id;
    saveDb(db);
    return { user: sanitizeUser(admin), token: `local_${admin.id}` } as T;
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
    saveDb(db);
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

  // ==================== COURSES & MATERIALS ====================
  if (pathname === '/api/courses' && method === 'GET') {
    requireCurrentUser(db);
    return { courses: db.courses } as T;
  }

  if (pathname === '/api/materials' && method === 'GET') {
    const user = requireCurrentUser(db);
    const cat = params.get('category');
    const list = db.materials
      .filter((m) => (!cat ? true : m.category === cat))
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
    const id = pathname.split('/').pop()!;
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

  // ==================== TESTS ====================
  if (pathname === '/api/tests' && method === 'GET') {
    const user = requireCurrentUser(db);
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
    const testId = pathname.split('/')[3];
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
        const certCode = `ABH-CERT-${Date.now().toString().slice(-6)}`;
        db.certificates.push({
          id: genId('cert'),
          user_id: user.id,
          course_id: test.course_id,
          course_title: 'ABHAY BATCH',
          title: certTitle,
          certificate_code: certCode,
          issued_at: nowIso,
        });
        newCertificate = { title: certTitle, certificate_code: certCode };
      }
    }

    saveDb(db);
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
    requireCurrentUser(db);
    const testId = pathname.split('/').pop()!;
    const test = db.tests.find((t) => t.id === testId);
    if (!test) throw new Error('Test not found');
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
      })),
    };
    return { test: detail } as T;
  }

  // ==================== LIVE CLASSES ====================
  if (pathname === '/api/live-classes' && method === 'GET') {
    const user = requireCurrentUser(db);
    const classes = db.liveClasses.map((lc) => ({
      ...lc,
      effective_status: computeEffectiveStatus(lc),
      has_reminder: db.reminders.some((r) => r.user_id === user.id && r.live_class_id === lc.id),
    }));
    return { classes } as T;
  }

  if (pathname.startsWith('/api/live-classes/') && pathname.endsWith('/reminder') && method === 'POST') {
    const user = requireCurrentUser(db);
    const lcId = pathname.split('/')[3];
    const existingIdx = db.reminders.findIndex((r) => r.user_id === user.id && r.live_class_id === lcId);
    let hasReminder = false;
    if (existingIdx >= 0) {
      db.reminders.splice(existingIdx, 1);
    } else {
      db.reminders.push({ user_id: user.id, live_class_id: lcId });
      hasReminder = true;
    }
    saveDb(db);
    return { hasReminder } as T;
  }

  // ==================== PROGRESS & DOWNLOADS ====================
  if (pathname === '/api/progress' && method === 'GET') {
    const user = requireCurrentUser(db);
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
    saveDb(db);
    return { success: true } as T;
  }

  if (pathname === '/api/progress/dpp' && method === 'POST') {
    const user = requireCurrentUser(db);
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
    saveDb(db);
    return { success: true } as T;
  }

  if (pathname === '/api/downloads' && method === 'GET') {
    const user = requireCurrentUser(db);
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
    const materialId = String(body.materialId || '');
    if (!db.downloads.some((d) => d.user_id === user.id && d.material_id === materialId)) {
      db.downloads.push({ user_id: user.id, material_id: materialId, downloaded_at: nowIso });
      saveDb(db);
    }
    return { success: true } as T;
  }

  if (pathname.startsWith('/api/downloads/') && method === 'DELETE') {
    const user = requireCurrentUser(db);
    const matId = pathname.split('/').pop()!;
    db.downloads = db.downloads.filter((d) => !(d.user_id === user.id && d.material_id === matId));
    saveDb(db);
    return { success: true } as T;
  }

  // ==================== NOTIFICATIONS & SUPPORT ====================
  if (pathname === '/api/notifications' && method === 'GET') {
    const user = requireCurrentUser(db);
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
    saveDb(db);
    return { success: true } as T;
  }

  if (pathname.startsWith('/api/notifications/') && pathname.endsWith('/read') && method === 'POST') {
    const user = requireCurrentUser(db);
    const notifId = pathname.split('/')[3];
    if (!db.notificationReads.some((r) => r.user_id === user.id && r.notification_id === notifId)) {
      db.notificationReads.push({ user_id: user.id, notification_id: notifId });
      saveDb(db);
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
    saveDb(db);
    return { ticket } as T;
  }

  // ==================== ADMIN ====================
  if (pathname === '/api/admin/overview' && method === 'GET') {
    requireAdminUser(db);
    return {
      students: db.users.filter((u) => u.role === 'student').length,
      materials: db.materials.length,
      tests: db.tests.length,
      liveClasses: db.liveClasses.length,
      attempts: db.attempts.length,
    } as T;
  }

  if (pathname === '/api/admin/students' && method === 'GET') {
    requireAdminUser(db);
    const q = (params.get('q') || '').toLowerCase();
    const students = db.users
      .filter(
        (u) =>
          u.role === 'student' &&
          (!q ||
            u.fullName.toLowerCase().includes(q) ||
            u.mobile.includes(q) ||
            u.studentCode.toLowerCase().includes(q))
      )
      .map((u) => ({
        id: u.id,
        student_code: u.studentCode,
        full_name: u.fullName,
        mobile: u.mobile,
        email: u.email,
        class_name: u.className,
        batch_name: u.batchName,
        is_active: u.isActive ? 1 : 0,
        created_at: u.createdAt,
        completed_lectures: db.progress.filter((p) => p.user_id === u.id && p.completed === 1).length,
        test_attempts_count: db.attempts.filter((a) => a.user_id === u.id).length,
      }));
    return { students } as T;
  }

  if (pathname.startsWith('/api/admin/students/') && method === 'PATCH') {
    requireAdminUser(db);
    const id = pathname.split('/').pop()!;
    const st = db.users.find((u) => u.id === id);
    if (st) {
      st.isActive = Boolean(body.isActive);
      st.updatedAt = nowIso;
      saveDb(db);
    }
    return { success: true } as T;
  }

  if (pathname === '/api/admin/courses' && method === 'POST') {
    requireAdminUser(db);
    const title = String(body.title || '').trim();
    if (title.length < 2) throw new Error('Course title is required.');
    const course: Course = {
      id: genId('crs'),
      title,
      class_name: String(body.className ?? body.class_name ?? '10th').trim(),
      academic_session: String(body.academicSession ?? body.academic_session ?? '').trim(),
      description: String(body.description || '').trim(),
      banner_url: String(body.uploadedBannerBase64 || body.bannerUrl || body.banner_url || '').trim(),
      logo_url: '',
      price_label: '',
    };
    db.courses.push(course);
    saveDb(db);
    return { success: true, id: course.id, course } as T;
  }

  if (pathname.startsWith('/api/admin/courses/') && method === 'PUT') {
    requireAdminUser(db);
    const id = pathname.split('/').pop()!;
    const c = db.courses.find((x) => x.id === id);
    if (!c) throw new Error('Course not found.');
    c.title = String(body.title || c.title).trim();
    c.class_name = String(body.className ?? body.class_name ?? c.class_name).trim();
    c.academic_session = String(body.academicSession ?? body.academic_session ?? c.academic_session).trim();
    c.description = String(body.description ?? c.description).trim();
    if (body.uploadedBannerBase64 || body.bannerUrl !== undefined) {
      c.banner_url = String(body.uploadedBannerBase64 || body.bannerUrl || '').trim();
    }
    saveDb(db);
    return { success: true, course: c } as T;
  }

  if (pathname.startsWith('/api/admin/courses/') && method === 'DELETE') {
    requireAdminUser(db);
    const id = pathname.split('/').pop()!;
    db.courses = db.courses.filter((x) => x.id !== id);
    saveDb(db);
    return { success: true } as T;
  }

  if (pathname === '/api/admin/materials' && method === 'POST') {
    requireAdminUser(db);
    const category = (body.category as MaterialCategory) || 'notes';
    const title = String(body.title || '').trim();
    const subject = String(body.subject || '').trim();
    if (title.length < 3 || subject.length < 2) {
      throw new Error('Title and subject are required.');
    }
    const id = genId('mat');
    const uploadedFileBase64 = typeof body.uploadedFileBase64 === 'string' ? body.uploadedFileBase64 : '';
    const uploadedThumbBase64 = typeof body.uploadedThumbnailBase64 === 'string' ? body.uploadedThumbnailBase64 : '';
    let fileUrl = String(body.fileUrl ?? body.file_url ?? '').trim();
    let videoUrl = String(body.videoUrl ?? body.video_url ?? '').trim();
    let fileSizeLabel = String(body.fileSizeLabel ?? body.file_size_label ?? '').trim();

    if (uploadedFileBase64.startsWith('data:application/pdf')) {
      fileUrl = uploadedFileBase64;
      if (!fileSizeLabel) fileSizeLabel = 'PDF';
    } else if (uploadedFileBase64.startsWith('data:video/')) {
      try {
        videoUrl = await saveLocalVideoDataUrl(id, uploadedFileBase64);
      } catch {
        videoUrl = uploadedFileBase64;
      }
      if (!fileSizeLabel) fileSizeLabel = 'Video';
    }

    if (category !== 'lectures' && !fileUrl) {
      fileUrl = `/api/files/pdf/${id}`;
      if (!fileSizeLabel) fileSizeLabel = 'PDF';
    }
    if (category === 'lectures' && !videoUrl) {
      videoUrl = `internal-lesson://${id}`;
      if (!fileSizeLabel) fileSizeLabel = 'Lecture';
    }

    const mat: StudyMaterial = {
      id,
      course_id: String(body.courseId ?? body.course_id ?? '').trim(),
      category,
      subject,
      title,
      description: String(body.description || '').trim(),
      teacher_name: String(body.teacherName ?? body.teacher_name ?? '').trim(),
      file_url: fileUrl,
      video_url: videoUrl,
      thumbnail_url: String(uploadedThumbBase64 || body.thumbnailUrl || body.thumbnail_url || '').trim(),
      duration_seconds: Number(body.durationSeconds ?? body.duration_seconds ?? 0),
      file_size_label: fileSizeLabel,
      chapter_number: Number(body.chapterNumber ?? body.chapter_number ?? 1),
      content_body: String(body.contentBody ?? body.content_body ?? '').trim(),
      created_at: nowIso,
    };
    db.materials.unshift(mat);
    if (category === 'lectures' || category === 'dpps') {
      db.notifications.unshift({
        id: genId('notif'),
        user_id: null,
        type: category === 'lectures' ? 'new_lecture' : 'new_dpp',
        title: category === 'lectures' ? `New Lecture: ${title}` : `New DPP: ${title}`,
        message: `${subject}${mat.teacher_name ? ` — ${mat.teacher_name}` : ''}`,
        target_screen: 'course_category',
        target_id: category,
        created_at: nowIso,
      });
    }
    saveDb(db);
    return { success: true, id, material: mat } as T;
  }

  if (pathname.startsWith('/api/admin/materials/') && method === 'DELETE') {
    requireAdminUser(db);
    const id = pathname.split('/').pop()!;
    db.materials = db.materials.filter((m) => m.id !== id);
    await deleteLocalVideo(id);
    saveDb(db);
    return { success: true } as T;
  }

  if (pathname === '/api/admin/tests' && method === 'POST') {
    requireAdminUser(db);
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
    db.tests.unshift(test);
    db.notifications.unshift({
      id: genId('notif'),
      user_id: null,
      type: 'new_test',
      title: `New Test Published: ${title}`,
      message: `${subject} (${totalMarks} Marks · ${durationMinutes} mins) is now available in Tests.`,
      target_screen: 'tests',
      target_id: test.id,
      created_at: nowIso,
    });
    saveDb(db);
    return { success: true, id: test.id, test } as T;
  }

  if (pathname.startsWith('/api/admin/tests/') && method === 'DELETE') {
    requireAdminUser(db);
    const id = pathname.split('/').pop()!;
    db.tests = db.tests.filter((t) => t.id !== id);
    saveDb(db);
    return { success: true } as T;
  }

  if (pathname === '/api/admin/live-classes' && method === 'POST') {
    requireAdminUser(db);
    const title = String(body.title || '').trim();
    const subject = String(body.subject || '').trim();
    const scheduledStart = String(body.scheduledStart ?? body.scheduled_start ?? '');
    const scheduledEnd = String(body.scheduledEnd ?? body.scheduled_end ?? '');
    if (title.length < 3 || !subject || !scheduledStart || !scheduledEnd) {
      throw new Error('Title, subject, start time, and end time are required.');
    }
    const teacherName = String(body.teacherName ?? body.teacher_name ?? '').trim();
    const lc: LiveClassItem = {
      id: genId('live'),
      course_id: String(body.courseId ?? body.course_id ?? '').trim(),
      title,
      subject,
      teacher_name: teacherName,
      thumbnail_url: String(body.uploadedThumbnailBase64 || body.thumbnailUrl || body.thumbnail_url || '').trim(),
      scheduled_start: new Date(scheduledStart).toISOString(),
      scheduled_end: new Date(scheduledEnd).toISOString(),
      status_override: String(body.statusOverride ?? body.status_override ?? 'auto'),
      effective_status: 'upcoming',
      meeting_url: String(body.meetingUrl ?? body.meeting_url ?? '').trim(),
      recording_url: String(body.recordingUrl ?? body.recording_url ?? '').trim(),
      duration_label: String(body.durationLabel ?? body.duration_label ?? '').trim(),
      has_reminder: false,
      created_at: nowIso,
    };
    lc.effective_status = computeEffectiveStatus(lc);
    db.liveClasses.unshift(lc);
    db.notifications.unshift({
      id: genId('notif'),
      user_id: null,
      type: lc.effective_status === 'live' ? 'live_starting' : 'live_upcoming',
      title: lc.effective_status === 'live' ? `Live Now: ${title}` : `Scheduled Live Class: ${title}`,
      message: `${subject}${teacherName ? ` by ${teacherName}` : ''}. Tap to open Live Classes.`,
      target_screen: 'live_classes',
      target_id: lc.id,
      created_at: nowIso,
    });
    saveDb(db);
    return { success: true, id: lc.id, liveClass: lc } as T;
  }

  if (pathname.startsWith('/api/admin/live-classes/') && method === 'PATCH') {
    requireAdminUser(db);
    const id = pathname.split('/').pop()!;
    const lc = db.liveClasses.find((x) => x.id === id);
    if (!lc) throw new Error('Live class not found.');
    if (body.statusOverride !== undefined) lc.status_override = String(body.statusOverride);
    if (body.recordingUrl !== undefined) lc.recording_url = String(body.recordingUrl).trim();
    if (body.meetingUrl !== undefined) lc.meeting_url = String(body.meetingUrl).trim();
    lc.effective_status = computeEffectiveStatus(lc);
    saveDb(db);
    return { success: true } as T;
  }

  if (pathname.startsWith('/api/admin/live-classes/') && method === 'DELETE') {
    requireAdminUser(db);
    const id = pathname.split('/').pop()!;
    db.liveClasses = db.liveClasses.filter((lc) => lc.id !== id);
    saveDb(db);
    return { success: true } as T;
  }

  if (pathname === '/api/admin/notifications' && method === 'POST') {
    requireAdminUser(db);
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
    db.notifications.unshift(notif);
    saveDb(db);
    return { success: true, id: notif.id, notification: notif } as T;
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
