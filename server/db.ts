import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { ensureDir } from './security.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
ensureDir(DATA_DIR);
ensureDir(UPLOADS_DIR);

const DB_PATH = path.resolve(DATA_DIR, 'abhay_batch.db');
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
    batch_name TEXT NOT NULL DEFAULT 'ABHAY BATCH',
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
    teacher_name TEXT NOT NULL DEFAULT 'ABHAY Faculty',
    file_url TEXT NOT NULL DEFAULT '',
    video_url TEXT NOT NULL DEFAULT '',
    thumbnail_url TEXT NOT NULL DEFAULT '',
    duration_seconds INTEGER NOT NULL DEFAULT 0,
    file_size_label TEXT NOT NULL DEFAULT '1.2 MB PDF',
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
    teacher_name TEXT NOT NULL,
    thumbnail_url TEXT NOT NULL,
    scheduled_start TEXT NOT NULL,
    scheduled_end TEXT NOT NULL,
    status_override TEXT NOT NULL DEFAULT 'auto',
    meeting_url TEXT NOT NULL DEFAULT '',
    recording_url TEXT NOT NULL DEFAULT '',
    duration_label TEXT NOT NULL DEFAULT '60 mins',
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

export function generateId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

export function nextStudentCode(): string {
  const row = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
  const num = (row?.cnt ?? 0) + 1;
  return `ABH-10-${String(num).padStart(4, '0')}`;
}

export function seedInitialCurriculumIfEmpty(): void {
  const courseCount = db.prepare('SELECT COUNT(*) as cnt FROM courses').get() as { cnt: number };
  if ((courseCount?.cnt ?? 0) > 0) return;

  const now = new Date();
  const nowIso = now.toISOString();
  const courseId = 'abhay_batch_10';

  db.prepare(`
    INSERT INTO courses (id, title, class_name, academic_session, description, banner_url, logo_url, price_label, is_active, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `).run(
    courseId,
    'ABHAY BATCH',
    '10th',
    '2026-27',
    'Complete Class 10th Board Examination Mastery Batch covering Mathematics, Science, Social Science, English & Hindi with Live Classes, Recorded Lectures, DPPs, PYQs, Tests, and Revision Packs.',
    '/src/assets/images/abhay_course_banner_1795701899615.jpg',
    '/src/assets/images/abhay_batch_logo_1795701898777.jpg',
    'Full Batch Access',
    nowIso,
    nowIso
  );

  const materials = [
    // Lectures
    {
      id: 'mat_lec_1',
      category: 'lectures',
      subject: 'Science',
      title: 'Light — Reflection & Refraction (Spherical Mirrors & Prism)',
      description: 'Complete Class 10th Physics Chapter 9 lecture covering concave/convex mirror ray diagrams, mirror formula, Snell law, and refractive index numericals.',
      teacher_name: 'Er. Aarav Sharma',
      thumbnail_url: '/src/assets/images/lecture_science_thumb_1795701900482.jpg',
      duration_seconds: 2640,
      file_size_label: '44 mins HD',
      chapter_number: 9,
      content_body: '1. Laws of Reflection: Angle i = Angle r.\n2. Mirror Formula: 1/f = 1/v + 1/u.\n3. Magnification: m = h_i / h_o = -v / u.\n4. Refractive Index: n = c / v = sin(i) / sin(r).'
    },
    {
      id: 'mat_lec_2',
      category: 'lectures',
      subject: 'Mathematics',
      title: 'Introduction to Trigonometry & Trigonometric Identities',
      description: 'Master trigonometric ratios, standard angles (0 to 90 deg), and Board-level identity proofs for Chapter 8 Class 10th Mathematics.',
      teacher_name: 'Prof. Vikramaditya Verma',
      thumbnail_url: '/src/assets/images/lecture_math_thumb_1795701900151.jpg',
      duration_seconds: 2880,
      file_size_label: '48 mins HD',
      chapter_number: 8,
      content_body: '1. sin^2(A) + cos^2(A) = 1\n2. 1 + tan^2(A) = sec^2(A)\n3. 1 + cot^2(A) = cosec^2(A)\n4. Standard Angle Table & Height-Distance Applications.'
    },
    {
      id: 'mat_lec_3',
      category: 'lectures',
      subject: 'Mathematics',
      title: 'Quadratic Equations — Discriminant & Roots Nature',
      description: 'Solving quadratic equations by factorization and quadratic formula with real-world word problems.',
      teacher_name: 'Prof. Vikramaditya Verma',
      thumbnail_url: '/src/assets/images/lecture_math_thumb_1795701900151.jpg',
      duration_seconds: 2220,
      file_size_label: '37 mins HD',
      chapter_number: 4,
      content_body: 'Standard Form: ax^2 + bx + c = 0 (a != 0).\nDiscriminant D = b^2 - 4ac.\nD > 0: Two distinct real roots.\nD = 0: Two equal real roots.'
    },
    // Notes
    {
      id: 'mat_note_1',
      category: 'notes',
      subject: 'Science',
      title: 'Chapter 1: Chemical Reactions & Equations — Detailed Notes',
      description: 'Color-coded board exam notes with balanced equations, redox rules, corrosion, and rancidity.',
      teacher_name: 'Dr. Meera Nair',
      thumbnail_url: '/src/assets/images/lecture_science_thumb_1795701900482.jpg',
      duration_seconds: 0,
      file_size_label: '1.8 MB PDF',
      chapter_number: 1,
      content_body: 'Types of Chemical Reactions:\n- Combination: CaO + H2O -> Ca(OH)2\n- Decomposition: Thermal, Electrolytic, Photolytic\n- Displacement & Double Displacement\n- Oxidation & Reduction (Redox)'
    },
    {
      id: 'mat_note_2',
      category: 'notes',
      subject: 'Mathematics',
      title: 'Chapter 8: Trigonometry Formula Sheet & Solved Proofs',
      description: 'Concise PDF notes covering every trigonometric ratio, complementary relation, and NCERT proof.',
      teacher_name: 'Prof. Vikramaditya Verma',
      thumbnail_url: '/src/assets/images/lecture_math_thumb_1795701900151.jpg',
      duration_seconds: 0,
      file_size_label: '1.4 MB PDF',
      chapter_number: 8,
      content_body: 'Trigonometric Ratios in Right Triangle ABC:\nsin(theta) = Opposite / Hypotenuse\ncos(theta) = Adjacent / Hypotenuse\ntan(theta) = Opposite / Adjacent'
    },
    // DPPs
    {
      id: 'mat_dpp_1',
      category: 'dpps',
      subject: 'Science',
      title: 'DPP 01 — Ray Optics Sign Convention & Mirror Numericals',
      description: '12 curated practice problems based on New Cartesian Sign Convention and power of lens.',
      teacher_name: 'Er. Aarav Sharma',
      thumbnail_url: '/src/assets/images/lecture_science_thumb_1795701900482.jpg',
      duration_seconds: 0,
      file_size_label: '950 KB PDF',
      chapter_number: 9,
      content_body: 'Q1. Find focal length of a convex mirror of radius of curvature 32 cm.\nQ2. An object 4 cm high is placed 25 cm in front of a concave mirror of f = 15 cm. Find image position and size.\nQ3. Calculate power of concave lens of focal length 2 m.'
    },
    {
      id: 'mat_dpp_2',
      category: 'dpps',
      subject: 'Mathematics',
      title: 'DPP 02 — Quadratic Equations & Nature of Roots',
      description: 'Daily Practice Problem set with 15 graded questions from basic to HOTS Board level.',
      teacher_name: 'Prof. Vikramaditya Verma',
      thumbnail_url: '/src/assets/images/lecture_math_thumb_1795701900151.jpg',
      duration_seconds: 0,
      file_size_label: '1.1 MB PDF',
      chapter_number: 4,
      content_body: 'Q1. Find value of k for which 2x^2 + kx + 3 = 0 has two equal roots.\nQ2. Solve 6x^2 - x - 2 = 0 by factorization.\nQ3. Train speed word problem: 360 km uniform speed.'
    },
    // PYQs
    {
      id: 'mat_pyq_1',
      category: 'pyqs',
      subject: 'Science',
      title: 'CBSE Class 10th Science PYQ Compendium (2019–2025)',
      description: 'Chapter-wise solved Previous Year Questions with official marking scheme step-marks.',
      teacher_name: 'Dr. Meera Nair',
      thumbnail_url: '/src/assets/images/lecture_science_thumb_1795701900482.jpg',
      duration_seconds: 0,
      file_size_label: '3.2 MB PDF',
      chapter_number: 1,
      content_body: 'CBSE 2024 Set 1: State Ohm law and draw V-I graph.\nCBSE 2023 Set 2: Why do ionic compounds have high melting points?\nCBSE 2022: Explain double circulation in human heart.'
    },
    // Assignments
    {
      id: 'mat_assign_1',
      category: 'assignments',
      subject: 'Social Science',
      title: 'Assignment 01 — Nationalism in Europe & India Map Work',
      description: 'Structured 3-mark and 5-mark subjective assignment with map labeling checklist.',
      teacher_name: 'Ms. Kavya Iyer',
      thumbnail_url: '/src/assets/images/abhay_course_banner_1795701899615.jpg',
      duration_seconds: 0,
      file_size_label: '1.0 MB PDF',
      chapter_number: 1,
      content_body: '1. Explain role of Giuseppe Mazzini in unification of Italy.\n2. Discuss Salt March as an effective symbol of resistance.\n3. Locate Chauri Chaura, Dandi, and Amritsar on outline map.'
    },
    // Important Questions
    {
      id: 'mat_imp_1',
      category: 'important_questions',
      subject: 'Mathematics',
      title: 'Most Expected Board Questions — Triangles & Circles',
      description: 'High-yield theorems (BPT, Tangent perpendicular to radius) and 5-mark proof bank.',
      teacher_name: 'Prof. Vikramaditya Verma',
      thumbnail_url: '/src/assets/images/lecture_math_thumb_1795701900151.jpg',
      duration_seconds: 0,
      file_size_label: '1.6 MB PDF',
      chapter_number: 6,
      content_body: 'Theorem 6.1 (Thales / BPT): Prove that a line drawn parallel to one side of a triangle divides the other two sides in the same ratio.\nTheorem 10.2: Lengths of tangents drawn from an external point to a circle are equal.'
    },
    // Revision Materials
    {
      id: 'mat_rev_1',
      category: 'revision_materials',
      subject: 'Science',
      title: 'One-Shot Mind Map Pack — Acids, Bases, Metals & Carbon',
      description: 'Quick-recall visual summary sheets for last-week board revision.',
      teacher_name: 'Dr. Meera Nair',
      thumbnail_url: '/src/assets/images/lecture_science_thumb_1795701900482.jpg',
      duration_seconds: 0,
      file_size_label: '2.1 MB PDF',
      chapter_number: 2,
      content_body: 'pH Scale: 0-6.9 Acidic, 7 Neutral, 7.1-14 Basic.\nBaking Soda: NaHCO3 | Washing Soda: Na2CO3.10H2O | Plaster of Paris: CaSO4.0.5H2O.\nHomologous series differs by -CH2- (14 u).'
    },
    // Sample Papers
    {
      id: 'mat_sam_1',
      category: 'sample_papers',
      subject: 'Mathematics',
      title: 'ABHAY Board Sample Paper 01 (Standard Maths — 80 Marks)',
      description: 'Full 80-mark latest pattern paper with Section A-E (MCQs, Case Studies, Long Answers).',
      teacher_name: 'Prof. Vikramaditya Verma',
      thumbnail_url: '/src/assets/images/lecture_math_thumb_1795701900151.jpg',
      duration_seconds: 0,
      file_size_label: '1.9 MB PDF',
      chapter_number: 1,
      content_body: 'Section A: 20 MCQs (1 mark each)\nSection B: 5 Very Short Answers (2 marks each)\nSection C: 6 Short Answers (3 marks each)\nSection D: 4 Long Answers (5 marks each)\nSection E: 3 Case Study Questions (4 marks each).'
    },
    // Syllabus
    {
      id: 'mat_syl_1',
      category: 'syllabus',
      subject: 'All Subjects',
      title: 'Class 10th Complete Annual Syllabus & Unit Weightage (2026-27)',
      description: 'Official chapter breakdown, deleted topics checklist, and internal assessment rubric.',
      teacher_name: 'Academic Council',
      thumbnail_url: '/src/assets/images/abhay_course_banner_1795701899615.jpg',
      duration_seconds: 0,
      file_size_label: '820 KB PDF',
      chapter_number: 1,
      content_body: 'Mathematics (80 Marks): Number Systems (6), Algebra (20), Coordinate Geometry (6), Geometry (15), Trigonometry (12), Mensuration (10), Statistics & Probability (11).\nScience (80 Marks): Chemical Substances (25), World of Living (25), Natural Phenomena (12), Effects of Current (13), Natural Resources (5).'
    },
    // E-Books
    {
      id: 'mat_ebook_1',
      category: 'ebooks',
      subject: 'Science',
      title: 'ABHAY Class 10th Science Master Compendium E-Book',
      description: 'Complete NCERT-aligned digital textbook with solved exemplar numericals and diagrams.',
      teacher_name: 'ABHAY Editorial Team',
      thumbnail_url: '/src/assets/images/lecture_science_thumb_1795701900482.jpg',
      duration_seconds: 0,
      file_size_label: '4.5 MB E-Book PDF',
      chapter_number: 1,
      content_body: 'Unit I: Chemical Substances - Nature and Behaviour\nUnit II: World of Living (Life Processes, Control & Coordination, Heredity)\nUnit III: Natural Phenomena (Light & Human Eye)\nUnit IV: Electricity & Magnetic Effects of Electric Current.'
    },
    {
      id: 'mat_ebook_2',
      category: 'ebooks',
      subject: 'Mathematics',
      title: 'ABHAY Class 10th Formula & Theorem Handbook E-Book',
      description: 'Pocket digital reference containing all 14 Class 10th Maths chapters and theorem proofs.',
      teacher_name: 'ABHAY Editorial Team',
      thumbnail_url: '/src/assets/images/lecture_math_thumb_1795701900151.jpg',
      duration_seconds: 0,
      file_size_label: '3.1 MB E-Book PDF',
      chapter_number: 1,
      content_body: '1. Real Numbers (Fundamental Theorem of Arithmetic)\n2. Polynomials (Sum & Product of Zeroes)\n3. Pair of Linear Equations\n4. Quadratic Equations\n5. Arithmetic Progressions: an = a + (n-1)d, Sn = n/2[2a + (n-1)d].'
    },
  ];

  const insertMat = db.prepare(`
    INSERT INTO study_materials (id, course_id, category, subject, title, description, teacher_name, file_url, video_url, thumbnail_url, duration_seconds, file_size_label, chapter_number, content_body, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const m of materials) {
    insertMat.run(
      m.id,
      courseId,
      m.category,
      m.subject,
      m.title,
      m.description,
      m.teacher_name,
      m.category === 'lectures' ? '' : `/api/files/pdf/${m.id}`,
      m.category === 'lectures' ? `internal-lesson://${m.id}` : '',
      m.thumbnail_url,
      m.duration_seconds,
      m.file_size_label,
      m.chapter_number,
      m.content_body,
      nowIso
    );
  }

  // Seed Tests (single source of truth for both Home, My Library -> Tests, Course Dashboard -> Tests, and Admin)
  const test1Questions = [
    {
      id: 'q1',
      question: 'What is the focal length of a plane mirror?',
      options: ['Zero', 'Infinity', '25 cm', '-10 cm'],
      correctIndex: 1,
      marks: 4,
      explanation: 'A plane mirror has zero curvature, so its radius of curvature and focal length are infinite.',
    },
    {
      id: 'q2',
      question: 'Which mirror always forms a virtual, erect, and diminished image of an object?',
      options: ['Concave mirror', 'Plane mirror', 'Convex mirror', 'Parabolic mirror'],
      correctIndex: 2,
      marks: 4,
      explanation: 'A convex mirror diverges light rays and always produces a virtual, erect, and diminished image.',
    },
    {
      id: 'q3',
      question: 'The SI unit of power of a lens is:',
      options: ['Watt', 'Dioptre', 'Metre', 'Joule'],
      correctIndex: 1,
      marks: 4,
      explanation: 'Power P = 1/f (in metres), measured in Dioptre (D).',
    },
    {
      id: 'q4',
      question: 'If the refractive index of glass is 1.5 and speed of light in vacuum is 3 x 10^8 m/s, speed of light in glass is:',
      options: ['2 x 10^8 m/s', '1.5 x 10^8 m/s', '4.5 x 10^8 m/s', '3 x 10^8 m/s'],
      correctIndex: 0,
      marks: 4,
      explanation: 'v = c / n = (3 x 10^8) / 1.5 = 2 x 10^8 m/s.',
    },
    {
      id: 'q5',
      question: 'Which chemical reaction represents thermal decomposition of Limestone?',
      options: [
        'CaO + H2O -> Ca(OH)2',
        'CaCO3 -> CaO + CO2',
        '2H2 + O2 -> 2H2O',
        'Zn + CuSO4 -> ZnSO4 + Cu',
      ],
      correctIndex: 1,
      marks: 4,
      explanation: 'Calcium carbonate decomposes on heating into calcium oxide (quick lime) and carbon dioxide.',
    },
  ];

  const test2Questions = [
    {
      id: 'mq1',
      question: 'If sin(A) = 1/2 for an acute angle A, what is the value of cos(A)?',
      options: ['1/2', 'sqrt(3)/2', '1/sqrt(2)', '1'],
      correctIndex: 1,
      marks: 4,
      explanation: 'sin(30 deg) = 1/2, and cos(30 deg) = sqrt(3)/2.',
    },
    {
      id: 'mq2',
      question: 'The value of (1 + tan^2(45 deg)) is:',
      options: ['0', '1', '2', '4'],
      correctIndex: 2,
      marks: 4,
      explanation: 'tan(45 deg) = 1, so 1 + 1^2 = 2.',
    },
    {
      id: 'mq3',
      question: 'What is the discriminant of the quadratic equation 2x^2 - 4x + 3 = 0?',
      options: ['-8', '8', '40', '0'],
      correctIndex: 0,
      marks: 4,
      explanation: 'D = b^2 - 4ac = (-4)^2 - 4(2)(3) = 16 - 24 = -8.',
    },
    {
      id: 'mq4',
      question: 'In an AP, if a = 7, d = 3, and n = 8, what is the 8th term?',
      options: ['25', '28', '31', '21'],
      correctIndex: 1,
      marks: 4,
      explanation: 'a_n = a + (n-1)d = 7 + 7(3) = 28.',
    },
  ];

  const upcomingDate1 = new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const upcomingDate2 = new Date(now.getTime() + 5 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  db.prepare(`
    INSERT INTO tests (id, course_id, title, subject, description, duration_minutes, total_marks, scheduled_date, questions_json, is_published, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `).run(
    'test_sci_01',
    courseId,
    'ABHAY Major Test 01: Light & Chemical Reactions',
    'Science',
    'Chapter-wise Board Objective Test covering Physics Optics & Chemistry Chapter 1.',
    20,
    20,
    upcomingDate1,
    JSON.stringify(test1Questions),
    nowIso
  );

  db.prepare(`
    INSERT INTO tests (id, course_id, title, subject, description, duration_minutes, total_marks, scheduled_date, questions_json, is_published, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `).run(
    'test_math_01',
    courseId,
    'ABHAY Major Test 02: Trigonometry, AP & Quadratics',
    'Mathematics',
    'Timed speed-accuracy evaluation for Class 10th Standard & Basic Mathematics.',
    20,
    16,
    upcomingDate2,
    JSON.stringify(test2Questions),
    nowIso
  );

  // Seed Live Classes across Live, Upcoming, Completed automatically by schedule
  const liveStart = new Date(now.getTime() - 20 * 60 * 1000).toISOString();
  const liveEnd = new Date(now.getTime() + 40 * 60 * 1000).toISOString();

  const upStart1 = new Date(now.getTime() + 2 * 60 * 60 * 1000).toISOString();
  const upEnd1 = new Date(now.getTime() + 3 * 60 * 60 * 1000).toISOString();

  const upStart2 = new Date(now.getTime() + 26 * 60 * 60 * 1000).toISOString();
  const upEnd2 = new Date(now.getTime() + 27 * 60 * 60 * 1000).toISOString();

  const compStart = new Date(now.getTime() - 26 * 60 * 60 * 1000).toISOString();
  const compEnd = new Date(now.getTime() - 25 * 60 * 60 * 1000).toISOString();

  const compStart2 = new Date(now.getTime() - 50 * 60 * 60 * 1000).toISOString();
  const compEnd2 = new Date(now.getTime() - 49 * 60 * 60 * 1000).toISOString();

  const insertLive = db.prepare(`
    INSERT INTO live_classes (id, course_id, title, subject, teacher_name, thumbnail_url, scheduled_start, scheduled_end, status_override, meeting_url, recording_url, duration_label, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertLive.run(
    'live_1',
    courseId,
    'Electricity & Ohm Law Live Numerical Marathon',
    'Science',
    'Er. Aarav Sharma',
    '/src/assets/images/live_class_banner_1795701900781.jpg',
    liveStart,
    liveEnd,
    'auto',
    'https://meet.jit.si/AbhayBatchClass10ScienceLive',
    '',
    '60 mins',
    nowIso
  );

  insertLive.run(
    'live_2',
    courseId,
    'Quadratic Equations & Applications — Live Problem Solving',
    'Mathematics',
    'Prof. Vikramaditya Verma',
    '/src/assets/images/lecture_math_thumb_1795701900151.jpg',
    upStart1,
    upEnd1,
    'auto',
    'https://meet.jit.si/AbhayBatchClass10MathsLive',
    '',
    '60 mins',
    nowIso
  );

  insertLive.run(
    'live_3',
    courseId,
    'Rise of Nationalism in Europe — Board Answer Writing',
    'Social Science',
    'Ms. Kavya Iyer',
    '/src/assets/images/abhay_course_banner_1795701899615.jpg',
    upStart2,
    upEnd2,
    'auto',
    'https://meet.jit.si/AbhayBatchClass10SSTLive',
    '',
    '55 mins',
    nowIso
  );

  insertLive.run(
    'live_4',
    courseId,
    'Light Reflection & Ray Diagrams Masterclass',
    'Science',
    'Er. Aarav Sharma',
    '/src/assets/images/lecture_science_thumb_1795701900482.jpg',
    compStart,
    compEnd,
    'auto',
    'https://meet.jit.si/AbhayBatchClass10ScienceLive',
    'internal-lesson://mat_lec_1',
    '58 mins',
    nowIso
  );

  insertLive.run(
    'live_5',
    courseId,
    'Orientation & Board Strategy Session',
    'General',
    'ABHAY Mentors',
    '/src/assets/images/live_class_banner_1795701900781.jpg',
    compStart2,
    compEnd2,
    'auto',
    '',
    '',
    '45 mins',
    nowIso
  );

  // Seed Notifications
  const insertNotif = db.prepare(`
    INSERT INTO notifications (id, user_id, type, title, message, target_screen, target_id, created_at)
    VALUES (?, NULL, ?, ?, ?, ?, ?, ?)
  `);

  insertNotif.run(
    'notif_1',
    'live_starting',
    'Live Class Starting Now',
    'Electricity & Ohm Law Live Numerical Marathon with Er. Aarav Sharma is live now.',
    'live_classes',
    'live_1',
    nowIso
  );
  insertNotif.run(
    'notif_2',
    'new_lecture',
    'New Lecture Uploaded',
    'Introduction to Trigonometry & Identities (48 mins HD) is now available in Course Lectures.',
    'course_category',
    'lectures',
    nowIso
  );
  insertNotif.run(
    'notif_3',
    'new_dpp',
    'New DPP Released',
    'DPP 01 — Ray Optics Sign Convention & Mirror Numericals has been uploaded.',
    'course_category',
    'dpps',
    nowIso
  );
  insertNotif.run(
    'notif_4',
    'new_test',
    'Upcoming Test Scheduled',
    'ABHAY Major Test 01: Light & Chemical Reactions is open for attempt in Tests.',
    'tests',
    'test_sci_01',
    nowIso
  );
  insertNotif.run(
    'notif_5',
    'announcement',
    'Important Academic Announcement',
    'Class 10th Session 2026-27 Complete Syllabus & Sample Papers are updated inside ABHAY BATCH.',
    'course_dashboard',
    'abhay_batch_10',
    nowIso
  );
}

seedInitialCurriculumIfEmpty();
