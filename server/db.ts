import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { ensureDir } from './security.ts';

function isDirWritable(dirPath: string): boolean {
  try {
    ensureDir(dirPath);
    fs.accessSync(dirPath, fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK);
    const probe = path.join(dirPath, `.write-test-${process.pid}`);
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

function resolveWritableDataDir(): { dataDir: string; uploadsDir: string; dbPath: string } {
  const primaryDir = path.resolve(process.cwd(), 'data');
  const primaryDb = path.resolve(primaryDir, 'prime_study.db');
  let primaryDbWritable = true;
  if (fs.existsSync(primaryDb)) {
    try {
      fs.accessSync(primaryDb, fs.constants.R_OK | fs.constants.W_OK);
    } catch {
      primaryDbWritable = false;
    }
  }

  if (isDirWritable(primaryDir) && primaryDbWritable) {
    const uploadsDir = path.resolve(primaryDir, 'uploads');
    ensureDir(uploadsDir);
    return { dataDir: primaryDir, uploadsDir, dbPath: primaryDb };
  }

  const fallbackDir = path.resolve(os.tmpdir(), 'prime-study-data');
  const fallbackUploads = path.resolve(fallbackDir, 'uploads');
  const fallbackDb = path.resolve(fallbackDir, 'prime_study.db');
  ensureDir(fallbackDir);
  ensureDir(fallbackUploads);

  if (fs.existsSync(primaryDb) && !fs.existsSync(fallbackDb)) {
    try {
      fs.copyFileSync(primaryDb, fallbackDb);
      for (const suffix of ['-wal', '-shm']) {
        const sidecarSrc = `${primaryDb}${suffix}`;
        const sidecarDst = `${fallbackDb}${suffix}`;
        if (fs.existsSync(sidecarSrc)) {
          try {
            fs.copyFileSync(sidecarSrc, sidecarDst);
          } catch {
            // ignore optional WAL sidecar copy errors
          }
        }
      }
    } catch {
      // start fresh in fallbackDir if seed db cannot be copied
    }
  }

  return { dataDir: fallbackDir, uploadsDir: fallbackUploads, dbPath: fallbackDb };
}

function initializeSchema(database: DatabaseSync): void {
  database.exec(`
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
      batch_name TEXT NOT NULL DEFAULT 'Abhay Batch',
      is_active INTEGER NOT NULL DEFAULT 1,
      batch_unlocked INTEGER NOT NULL DEFAULT 0,
      active_session_token TEXT NOT NULL DEFAULT '',
      presence_status TEXT NOT NULL DEFAULT 'inactive',
      presence_activity TEXT NOT NULL DEFAULT '',
      presence_updated_at TEXT NOT NULL DEFAULT '',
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
      price_label TEXT NOT NULL DEFAULT 'Purchase',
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

    CREATE TABLE IF NOT EXISTS course_unlocks (
      user_id TEXT NOT NULL,
      course_id TEXT NOT NULL,
      unlocked_at TEXT NOT NULL,
      PRIMARY KEY(user_id, course_id)
    );

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      endpoint TEXT UNIQUE NOT NULL,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      user_agent TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS folders (
      id TEXT PRIMARY KEY,
      course_id TEXT NOT NULL,
      category TEXT NOT NULL,
      parent_folder_id TEXT DEFAULT '',
      title TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_updates (
      id TEXT PRIMARY KEY,
      version TEXT NOT NULL,
      release_notes TEXT NOT NULL DEFAULT '',
      apk_url TEXT NOT NULL DEFAULT '',
      enable_popup INTEGER NOT NULL DEFAULT 0,
      force_update INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);



  const folderColumns = (database.prepare('PRAGMA table_info(folders)').all() as Array<{ name: string }>).map((c) => c.name);
  if (!folderColumns.includes('sort_order')) {
    database.exec('ALTER TABLE folders ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;');
  }

  const materialColumns = (database.prepare('PRAGMA table_info(study_materials)').all() as Array<{ name: string }>).map(
    (c) => c.name
  );
  if (!materialColumns.includes('attached_note_id')) {
    database.exec("ALTER TABLE study_materials ADD COLUMN attached_note_id TEXT NOT NULL DEFAULT '';");
  }
  if (!materialColumns.includes('attached_note_title')) {
    database.exec("ALTER TABLE study_materials ADD COLUMN attached_note_title TEXT NOT NULL DEFAULT '';");
  }
  if (!materialColumns.includes('attached_note_file_url')) {
    database.exec("ALTER TABLE study_materials ADD COLUMN attached_note_file_url TEXT NOT NULL DEFAULT '';");
  }
  if (!materialColumns.includes('folder_id')) {
    database.exec("ALTER TABLE study_materials ADD COLUMN folder_id TEXT NOT NULL DEFAULT '';");
  }
  if (!materialColumns.includes('download_folder_id')) {
    database.exec("ALTER TABLE study_materials ADD COLUMN download_folder_id TEXT NOT NULL DEFAULT '';");
  }

  const userColumns = (database.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>).map((c) => c.name);
  if (!userColumns.includes('batch_unlocked')) {
    database.exec('ALTER TABLE users ADD COLUMN batch_unlocked INTEGER NOT NULL DEFAULT 0;');
  }
  if (!userColumns.includes('active_session_token')) {
    database.exec("ALTER TABLE users ADD COLUMN active_session_token TEXT NOT NULL DEFAULT '';");
  }
  if (!userColumns.includes('presence_status')) {
    database.exec("ALTER TABLE users ADD COLUMN presence_status TEXT NOT NULL DEFAULT 'inactive';");
  }
  if (!userColumns.includes('presence_activity')) {
    database.exec("ALTER TABLE users ADD COLUMN presence_activity TEXT NOT NULL DEFAULT '';");
  }
  if (!userColumns.includes('presence_updated_at')) {
    database.exec("ALTER TABLE users ADD COLUMN presence_updated_at TEXT NOT NULL DEFAULT '';");
  }

  const courseColumns = (database.prepare('PRAGMA table_info(courses)').all() as Array<{ name: string }>).map(
    (c) => c.name
  );
  if (!courseColumns.includes('access_key')) {
    database.exec("ALTER TABLE courses ADD COLUMN access_key TEXT NOT NULL DEFAULT '';");
  }
  if (!courseColumns.includes('modules_json')) {
    database.exec("ALTER TABLE courses ADD COLUMN modules_json TEXT NOT NULL DEFAULT '';");
  }

  const testColumns = (database.prepare('PRAGMA table_info(tests)').all() as Array<{ name: string }>).map((c) => c.name);
  if (!testColumns.includes('folder_id')) {
    database.exec("ALTER TABLE tests ADD COLUMN folder_id TEXT NOT NULL DEFAULT '';");
  }
  if (!testColumns.includes('thumbnail_url')) {
    database.exec("ALTER TABLE tests ADD COLUMN thumbnail_url TEXT NOT NULL DEFAULT '';");
  }
  if (!testColumns.includes('attachments_json')) {
    database.exec("ALTER TABLE tests ADD COLUMN attachments_json TEXT NOT NULL DEFAULT '[]';");
  }
  if (!testColumns.includes('external_url')) {
    database.exec("ALTER TABLE tests ADD COLUMN external_url TEXT NOT NULL DEFAULT '';");
  }

  const notificationColumns = (
    database.prepare('PRAGMA table_info(notifications)').all() as Array<{ name: string }>
  ).map((c) => c.name);
  if (!notificationColumns.includes('thumbnail_url')) {
    database.exec("ALTER TABLE notifications ADD COLUMN thumbnail_url TEXT NOT NULL DEFAULT '';");
  }
  const supportColumns = (
    database.prepare('PRAGMA table_info(support_tickets)').all() as Array<{ name: string }>
  ).map((c) => c.name);
  if (!supportColumns.includes('admin_reply')) {
    database.exec("ALTER TABLE support_tickets ADD COLUMN admin_reply TEXT NOT NULL DEFAULT '';");
  }
  if (!supportColumns.includes('replied_at')) {
    database.exec("ALTER TABLE support_tickets ADD COLUMN replied_at TEXT NOT NULL DEFAULT '';");
  }
  if (!supportColumns.includes('resolved_at')) {
    database.exec("ALTER TABLE support_tickets ADD COLUMN resolved_at TEXT NOT NULL DEFAULT '';");
  }
  if (!supportColumns.includes('updated_at')) {
    database.exec("ALTER TABLE support_tickets ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';");
    database.prepare("UPDATE support_tickets SET updated_at = created_at WHERE TRIM(updated_at) = ''").run();
  }
  const downloadColumns = (database.prepare('PRAGMA table_info(downloads)').all() as Array<{ name: string }>).map(
    (c) => c.name
  );
  if (!downloadColumns.includes('item_type')) {
    database.exec("ALTER TABLE downloads ADD COLUMN item_type TEXT NOT NULL DEFAULT 'material';");
  }
  if (!downloadColumns.includes('category')) {
    database.exec("ALTER TABLE downloads ADD COLUMN category TEXT NOT NULL DEFAULT '';");
  }
  if (!downloadColumns.includes('course_id')) {
    database.exec("ALTER TABLE downloads ADD COLUMN course_id TEXT NOT NULL DEFAULT '';");
  }
  if (!downloadColumns.includes('title')) {
    database.exec("ALTER TABLE downloads ADD COLUMN title TEXT NOT NULL DEFAULT '';");
  }
  if (!downloadColumns.includes('subject')) {
    database.exec("ALTER TABLE downloads ADD COLUMN subject TEXT NOT NULL DEFAULT '';");
  }
  if (!downloadColumns.includes('file_url')) {
    database.exec("ALTER TABLE downloads ADD COLUMN file_url TEXT NOT NULL DEFAULT '';");
  }
  if (!downloadColumns.includes('video_url')) {
    database.exec("ALTER TABLE downloads ADD COLUMN video_url TEXT NOT NULL DEFAULT '';");
  }
  if (!downloadColumns.includes('file_size_label')) {
    database.exec("ALTER TABLE downloads ADD COLUMN file_size_label TEXT NOT NULL DEFAULT '';");
  }
  if (!downloadColumns.includes('mime_type')) {
    database.exec("ALTER TABLE downloads ADD COLUMN mime_type TEXT NOT NULL DEFAULT '';");
  }
  if (!downloadColumns.includes('thumbnail_url')) {
    database.exec("ALTER TABLE downloads ADD COLUMN thumbnail_url TEXT NOT NULL DEFAULT '';");
  }
  if (!downloadColumns.includes('parent_id')) {
    database.exec("ALTER TABLE downloads ADD COLUMN parent_id TEXT NOT NULL DEFAULT '';");
  }
  if (!downloadColumns.includes('description')) {
    database.exec("ALTER TABLE downloads ADD COLUMN description TEXT NOT NULL DEFAULT '';");
  }
  if (!downloadColumns.includes('folder_id')) {
    database.exec("ALTER TABLE downloads ADD COLUMN folder_id TEXT NOT NULL DEFAULT '';");
  }
  database.prepare("UPDATE users SET batch_name = 'Abhay Batch' WHERE batch_name = 'Prime Study' OR TRIM(batch_name) = ''").run();
}

function openAndPrepareDatabase(dbPath: string): DatabaseSync {
  const database = new DatabaseSync(dbPath);
  try {
    database.exec('PRAGMA busy_timeout = 5000;');
    try {
      database.exec('PRAGMA journal_mode = WAL;');
    } catch {
      database.exec('PRAGMA journal_mode = DELETE;');
    }
    const checkRow = database.prepare('PRAGMA quick_check(1)').get() as Record<string, unknown> | undefined;
    const checkVal = checkRow ? String(Object.values(checkRow)[0] ?? '').trim().toLowerCase() : 'ok';
    if (checkVal && checkVal !== 'ok') {
      throw new Error(`SQLite integrity check failed: ${checkVal}`);
    }
    database.exec('PRAGMA foreign_keys = ON;');
    initializeSchema(database);
    return database;
  } catch (err) {
    try {
      database.close();
    } catch {
      // ignore close error
    }
    throw err;
  }
}

function quarantineCorruptPrimaryDb(dbPath: string): boolean {
  try {
    const dir = path.dirname(dbPath);
    if (!isDirWritable(dir)) return false;
    const stamp = Date.now();
    for (const suffix of ['', '-wal', '-shm']) {
      const target = `${dbPath}${suffix}`;
      if (fs.existsSync(target)) {
        fs.renameSync(target, `${target}.corrupt.${stamp}`);
      }
    }
    return true;
  } catch {
    return false;
  }
}

function initDatabase(): { uploadsDir: string; database: DatabaseSync } {
  const { dataDir, uploadsDir, dbPath } = resolveWritableDataDir();
  try {
    return { uploadsDir, database: openAndPrepareDatabase(dbPath) };
  } catch (err) {
    const primaryDir = path.resolve(process.cwd(), 'data');
    if (dataDir === primaryDir && quarantineCorruptPrimaryDb(dbPath)) {
      try {
        console.warn('Quarantined malformed primary SQLite database; creating a clean persistent database at', dbPath);
        return { uploadsDir, database: openAndPrepareDatabase(dbPath) };
      } catch (recreateErr) {
        console.warn('Clean primary SQLite recreate failed, falling back to temporary database:', recreateErr);
      }
    } else {
      console.warn('Primary SQLite init failed, falling back to temporary database:', err);
    }
    const emergencyDir = path.resolve(os.tmpdir(), `prime-study-data-${process.pid}-${Date.now()}`);
    const emergencyUploads = path.resolve(emergencyDir, 'uploads');
    ensureDir(emergencyDir);
    ensureDir(emergencyUploads);
    const emergencyDb = path.resolve(emergencyDir, 'prime_study.db');
    return { uploadsDir: emergencyUploads, database: openAndPrepareDatabase(emergencyDb) };
  }
}

const { uploadsDir: RESOLVED_UPLOADS_DIR, database: db } = initDatabase();
export const UPLOADS_DIR = RESOLVED_UPLOADS_DIR;
export { db };

export function closeDatabase(): void {
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch {
    // ignore checkpoint errors on shutdown
  }
  try {
    db.close();
  } catch {
    // ignore close errors on shutdown
  }
}

export function generateId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

export function nextStudentCode(): string {
  const row = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
  const num = (row?.cnt ?? 0) + 1;
  return `PRM-10-${String(num).padStart(4, '0')}`;
}

