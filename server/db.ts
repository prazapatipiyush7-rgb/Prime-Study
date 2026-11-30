import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { ensureDir } from './security.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
ensureDir(DATA_DIR);
ensureDir(UPLOADS_DIR);

const LEGACY_DB_PATH = path.resolve(DATA_DIR, 'abhay_batch.db');
const DB_PATH = path.resolve(DATA_DIR, 'prime_study.db');
if (fs.existsSync(LEGACY_DB_PATH) && !fs.existsSync(DB_PATH)) {
  try {
    fs.renameSync(LEGACY_DB_PATH, DB_PATH);
  } catch {
    fs.copyFileSync(LEGACY_DB_PATH, DB_PATH);
  }
}
export const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    student_code TEXT UNIQUE NOT NULL,
    full_name TEXT NOT NULL,
    mobile TEXT UNIQUE NOT NULL,
    email TEXT DEFAULT '',
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'student',
    avatar_url TEXT DEFAULT '',
    class_name TEXT NOT NULL DEFAULT '10th',
    batch_name TEXT NOT NULL DEFAULT 'Prime Study',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS otp_codes (
    id TEXT PRIMARY KEY,
    mobile TEXT NOT NULL,
    purpose TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    used INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS courses (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    class_name TEXT NOT NULL,
    academic_session TEXT NOT NULL,
    description TEXT NOT NULL,
    banner_url TEXT NOT NULL,
    logo_url TEXT NOT NULL,
    price_label TEXT NOT NULL DEFAULT 'Included in Batch',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS study_materials (
    id TEXT PRIMARY KEY,
    course_id TEXT NOT NULL,
    category TEXT NOT NULL,
    subject TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    teacher_name TEXT NOT NULL DEFAULT '',
    file_url TEXT NOT NULL DEFAULT '',
    video_url TEXT NOT NULL DEFAULT '',
    thumbnail_url TEXT NOT NULL DEFAULT '',
    duration_seconds INTEGER NOT NULL DEFAULT 0,
    file_size_label TEXT NOT NULL DEFAULT '',
    chapter_number INTEGER NOT NULL DEFAULT 1,
    content_body TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tests (
    id TEXT PRIMARY KEY,
    course_id TEXT NOT NULL,
    title TEXT NOT NULL,
    subject TEXT NOT NULL,
    description TEXT NOT NULL,
    duration_minutes INTEGER NOT NULL DEFAULT 30,
    total_marks INTEGER NOT NULL DEFAULT 20,
    scheduled_date TEXT NOT NULL,
    questions_json TEXT NOT NULL,
    is_published INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS test_attempts (
    id TEXT PRIMARY KEY,
    test_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    answers_json TEXT NOT NULL,
    score INTEGER NOT NULL,
    total_marks INTEGER NOT NULL,
    correct_count INTEGER NOT NULL,
    wrong_count INTEGER NOT NULL,
    time_taken_seconds INTEGER NOT NULL,
    submitted_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS live_classes (
    id TEXT PRIMARY KEY,
    course_id TEXT NOT NULL,
    title TEXT NOT NULL,
    subject TEXT NOT NULL,
    teacher_name TEXT NOT NULL DEFAULT '',
    thumbnail_url TEXT NOT NULL DEFAULT '',
    scheduled_start TEXT NOT NULL,
    scheduled_end TEXT NOT NULL,
    status_override TEXT NOT NULL DEFAULT 'auto',
    meeting_url TEXT NOT NULL DEFAULT '',
    recording_url TEXT NOT NULL DEFAULT '',
    duration_label TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS live_class_reminders (
    id TEXT PRIMARY KEY,
    live_class_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(live_class_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    target_screen TEXT NOT NULL DEFAULT 'home',
    target_id TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS notification_reads (
    notification_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    read_at TEXT NOT NULL,
    PRIMARY KEY(notification_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS student_progress (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    material_id TEXT NOT NULL,
    watched_seconds INTEGER NOT NULL DEFAULT 0,
    duration_seconds INTEGER NOT NULL DEFAULT 0,
    completed INTEGER NOT NULL DEFAULT 0,
    dpp_completed INTEGER NOT NULL DEFAULT 0,
    last_accessed_at TEXT NOT NULL,
    UNIQUE(user_id, material_id)
  );

  CREATE TABLE IF NOT EXISTS downloads (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    material_id TEXT NOT NULL,
    downloaded_at TEXT NOT NULL,
    UNIQUE(user_id, material_id)
  );

  CREATE TABLE IF NOT EXISTS purchases (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    course_id TEXT NOT NULL,
    order_code TEXT NOT NULL,
    amount_inr INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'Active',
    purchased_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS certificates (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    course_id TEXT NOT NULL,
    title TEXT NOT NULL,
    certificate_code TEXT NOT NULL,
    issued_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS support_tickets (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    subject TEXT NOT NULL,
    message TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Open',
    created_at TEXT NOT NULL
  );
`);

db.prepare("UPDATE users SET batch_name = 'Prime Study' WHERE UPPER(batch_name) = 'ABHAY BATCH'").run();
db.prepare("UPDATE users SET full_name = 'Prime Study Administrator' WHERE full_name IN ('ABHAY Administrator', 'ABHAY Admin')").run();
db.prepare("UPDATE courses SET title = REPLACE(title, 'ABHAY BATCH', 'Prime Study') WHERE title LIKE '%ABHAY BATCH%'").run();
db.prepare("UPDATE notifications SET title = REPLACE(title, 'ABHAY BATCH', 'Prime Study'), message = REPLACE(message, 'ABHAY BATCH', 'Prime Study') WHERE title LIKE '%ABHAY BATCH%' OR message LIKE '%ABHAY BATCH%'").run();

export function generateId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

export function nextStudentCode(): string {
  const row = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
  const num = (row?.cnt ?? 0) + 1;
  return `PRM-10-${String(num).padStart(4, '0')}`;
}

