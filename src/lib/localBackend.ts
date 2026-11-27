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

function createInitialDb(): LocalDatabase {
  const now = new Date();
  const nowIso = now.toISOString();
  const courseId = 'abhay_batch_10';

  const courses: Course[] = [
    {
      id: courseId,
      title: 'ABHAY BATCH',
      class_name: '10th',
      academic_session: '2026-27',
      description:
        'Complete Class 10th Board Examination Mastery Batch covering Mathematics, Science, Social Science, English & Hindi with Live Classes, Recorded Lectures, DPPs, PYQs, Tests, and Revision Packs.',
      banner_url: '/src/assets/images/abhay_course_banner_1795701899615.jpg',
      logo_url: '/src/assets/images/abhay_batch_logo_1795701898777.jpg',
      price_label: 'Full Batch Access',
    },
  ];

  const rawMats: Array<{
    id: string;
    category: MaterialCategory;
    subject: string;
    title: string;
    description: string;
    teacher_name: string;
    thumbnail_url: string;
    duration_seconds: number;
    file_size_label: string;
    chapter_number: number;
    content_body: string;
  }> = [
    {
      id: 'mat_lec_1',
      category: 'lectures',
      subject: 'Science',
      title: 'Light — Reflection & Refraction (Spherical Mirrors & Prism)',
      description:
        'Complete Class 10th Physics Chapter 9 lecture covering concave/convex mirror ray diagrams, mirror formula, Snell law, and refractive index numericals.',
      teacher_name: 'Er. Aarav Sharma',
      thumbnail_url: '/src/assets/images/lecture_science_thumb_1795701900482.jpg',
      duration_seconds: 2640,
      file_size_label: '44 mins HD',
      chapter_number: 9,
      content_body:
        '1. Laws of Reflection: Angle i = Angle r.\n2. Mirror Formula: 1/f = 1/v + 1/u.\n3. Magnification: m = h_i / h_o = -v / u.\n4. Refractive Index: n = c / v = sin(i) / sin(r).',
    },
    {
      id: 'mat_lec_2',
      category: 'lectures',
      subject: 'Mathematics',
      title: 'Introduction to Trigonometry & Trigonometric Identities',
      description:
        'Master trigonometric ratios, standard angles (0 to 90 deg), and Board-level identity proofs for Chapter 8 Class 10th Mathematics.',
      teacher_name: 'Prof. Vikramaditya Verma',
      thumbnail_url: '/src/assets/images/lecture_math_thumb_1795701900151.jpg',
      duration_seconds: 2880,
      file_size_label: '48 mins HD',
      chapter_number: 8,
      content_body:
        '1. sin^2(A) + cos^2(A) = 1\n2. 1 + tan^2(A) = sec^2(A)\n3. 1 + cot^2(A) = cosec^2(A)\n4. Standard Angle Table & Height-Distance Applications.',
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
      content_body:
        'Standard Form: ax^2 + bx + c = 0 (a != 0).\nDiscriminant D = b^2 - 4ac.\nD > 0: Two distinct real roots.\nD = 0: Two equal real roots.',
    },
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
      content_body:
        'Types of Chemical Reactions:\n- Combination: CaO + H2O -> Ca(OH)2\n- Decomposition: Thermal, Electrolytic, Photolytic\n- Displacement & Double Displacement\n- Oxidation & Reduction (Redox)',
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
      content_body:
        'Trigonometric Ratios in Right Triangle ABC:\nsin(theta) = Opposite / Hypotenuse\ncos(theta) = Adjacent / Hypotenuse\ntan(theta) = Opposite / Adjacent',
    },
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
      content_body:
        'Q1. Find focal length of a convex mirror of radius of curvature 32 cm.\nQ2. An object 4 cm high is placed 25 cm in front of a concave mirror of f = 15 cm. Find image position and size.\nQ3. Calculate power of concave lens of focal length 2 m.',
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
      content_body:
        'Q1. Find value of k for which 2x^2 + kx + 3 = 0 has two equal roots.\nQ2. Solve 6x^2 - x - 2 = 0 by factorization.\nQ3. Train speed word problem: 360 km uniform speed.',
    },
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
      content_body:
        'CBSE 2024 Set 1: State Ohm law and draw V-I graph.\nCBSE 2023 Set 2: Why do ionic compounds have high melting points?\nCBSE 2022: Explain double circulation in human heart.',
    },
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
      content_body:
        '1. Explain role of Giuseppe Mazzini in unification of Italy.\n2. Discuss Salt March as an effective symbol of resistance.\n3. Locate Chauri Chaura, Dandi, and Amritsar on outline map.',
    },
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
      content_body:
        'Theorem 6.1 (Thales / BPT): Prove that a line drawn parallel to one side of a triangle divides the other two sides in the same ratio.\nTheorem 10.2: Lengths of tangents drawn from an external point to a circle are equal.',
    },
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
      content_body:
        'pH Scale: 0-6.9 Acidic, 7 Neutral, 7.1-14 Basic.\nBaking Soda: NaHCO3 | Washing Soda: Na2CO3.10H2O | Plaster of Paris: CaSO4.0.5H2O.\nHomologous series differs by -CH2- (14 u).',
    },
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
      content_body:
        'Section A: 20 MCQs (1 mark each)\nSection B: 5 Very Short Answers (2 marks each)\nSection C: 6 Short Answers (3 marks each)\nSection D: 4 Long Answers (5 marks each)\nSection E: 3 Case Study Questions (4 marks each).',
    },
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
      content_body:
        'Mathematics (80 Marks): Number Systems (6), Algebra (20), Coordinate Geometry (6), Geometry (15), Trigonometry (12), Mensuration (10), Statistics & Probability (11).\nScience (80 Marks): Chemical Substances (25), World of Living (25), Natural Phenomena (12), Effects of Current (13), Natural Resources (5).',
    },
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
      content_body:
        'Unit I: Chemical Substances - Nature and Behaviour\nUnit II: World of Living (Life Processes, Control & Coordination, Heredity)\nUnit III: Natural Phenomena (Light & Human Eye)\nUnit IV: Electricity & Magnetic Effects of Electric Current.',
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
      content_body:
        '1. Real Numbers (Fundamental Theorem of Arithmetic)\n2. Polynomials (Sum & Product of Zeroes)\n3. Pair of Linear Equations\n4. Quadratic Equations\n5. Arithmetic Progressions: an = a + (n-1)d, Sn = n/2[2a + (n-1)d].',
    },
  ];

  const materials: StudyMaterial[] = rawMats.map((m) => ({
    ...m,
    course_id: courseId,
    file_url: m.category === 'lectures' ? '' : `/api/files/pdf/${m.id}`,
    video_url: m.category === 'lectures' ? `internal-lesson://${m.id}` : '',
    created_at: nowIso,
  }));

  const tests: StoredTest[] = [
    {
      id: 'test_sci_01',
      course_id: courseId,
      title: 'ABHAY Major Test 01: Light & Chemical Reactions',
      subject: 'Science',
      description: 'Chapter-wise Board Objective Test covering Physics Optics & Chemistry Chapter 1.',
      duration_minutes: 20,
      total_marks: 20,
      scheduled_date: new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
      is_published: true,
      created_at: nowIso,
      questions: [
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
          question: 'If refractive index of glass is 1.5 and speed of light in vacuum is 3 x 10^8 m/s, speed in glass is:',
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
      ],
    },
    {
      id: 'test_math_01',
      course_id: courseId,
      title: 'ABHAY Major Test 02: Trigonometry, AP & Quadratics',
      subject: 'Mathematics',
      description: 'Timed speed-accuracy evaluation for Class 10th Standard & Basic Mathematics.',
      duration_minutes: 20,
      total_marks: 16,
      scheduled_date: new Date(now.getTime() + 5 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
      is_published: true,
      created_at: nowIso,
      questions: [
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
      ],
    },
  ];

  const liveClasses: LiveClassItem[] = [
    {
      id: 'live_1',
      course_id: courseId,
      title: 'Electricity & Ohm Law Live Numerical Marathon',
      subject: 'Science',
      teacher_name: 'Er. Aarav Sharma',
      thumbnail_url: '/src/assets/images/live_class_banner_1795701900781.jpg',
      scheduled_start: new Date(now.getTime() - 20 * 60 * 1000).toISOString(),
      scheduled_end: new Date(now.getTime() + 40 * 60 * 1000).toISOString(),
      status_override: 'auto',
      effective_status: 'live',
      meeting_url: 'https://meet.jit.si/AbhayBatchClass10ScienceLive',
      recording_url: '',
      duration_label: '60 mins',
      has_reminder: false,
      created_at: nowIso,
    },
    {
      id: 'live_2',
      course_id: courseId,
      title: 'Quadratic Equations & Applications — Live Problem Solving',
      subject: 'Mathematics',
      teacher_name: 'Prof. Vikramaditya Verma',
      thumbnail_url: '/src/assets/images/lecture_math_thumb_1795701900151.jpg',
      scheduled_start: new Date(now.getTime() + 2 * 60 * 60 * 1000).toISOString(),
      scheduled_end: new Date(now.getTime() + 3 * 60 * 60 * 1000).toISOString(),
      status_override: 'auto',
      effective_status: 'upcoming',
      meeting_url: 'https://meet.jit.si/AbhayBatchClass10MathsLive',
      recording_url: '',
      duration_label: '60 mins',
      has_reminder: false,
      created_at: nowIso,
    },
    {
      id: 'live_3',
      course_id: courseId,
      title: 'Rise of Nationalism in Europe — Board Answer Writing',
      subject: 'Social Science',
      teacher_name: 'Ms. Kavya Iyer',
      thumbnail_url: '/src/assets/images/abhay_course_banner_1795701899615.jpg',
      scheduled_start: new Date(now.getTime() + 26 * 60 * 60 * 1000).toISOString(),
      scheduled_end: new Date(now.getTime() + 27 * 60 * 60 * 1000).toISOString(),
      status_override: 'auto',
      effective_status: 'upcoming',
      meeting_url: 'https://meet.jit.si/AbhayBatchClass10SSTLive',
      recording_url: '',
      duration_label: '55 mins',
      has_reminder: false,
      created_at: nowIso,
    },
    {
      id: 'live_4',
      course_id: courseId,
      title: 'Light Reflection & Ray Diagrams Masterclass',
      subject: 'Science',
      teacher_name: 'Er. Aarav Sharma',
      thumbnail_url: '/src/assets/images/lecture_science_thumb_1795701900482.jpg',
      scheduled_start: new Date(now.getTime() - 26 * 60 * 60 * 1000).toISOString(),
      scheduled_end: new Date(now.getTime() - 25 * 60 * 60 * 1000).toISOString(),
      status_override: 'auto',
      effective_status: 'completed',
      meeting_url: 'https://meet.jit.si/AbhayBatchClass10ScienceLive',
      recording_url: 'internal-lesson://mat_lec_1',
      duration_label: '58 mins',
      has_reminder: false,
      created_at: nowIso,
    },
    {
      id: 'live_5',
      course_id: courseId,
      title: 'Orientation & Board Strategy Session',
      subject: 'General',
      teacher_name: 'ABHAY Mentors',
      thumbnail_url: '/src/assets/images/live_class_banner_1795701900781.jpg',
      scheduled_start: new Date(now.getTime() - 50 * 60 * 60 * 1000).toISOString(),
      scheduled_end: new Date(now.getTime() - 49 * 60 * 60 * 1000).toISOString(),
      status_override: 'auto',
      effective_status: 'completed',
      meeting_url: '',
      recording_url: '',
      duration_label: '45 mins',
      has_reminder: false,
      created_at: nowIso,
    },
  ];

  const notifications: Omit<NotificationItem, 'is_read'>[] = [
    {
      id: 'notif_1',
      user_id: null,
      type: 'live_starting',
      title: 'Live Class Starting Now',
      message: 'Electricity & Ohm Law Live Numerical Marathon with Er. Aarav Sharma is live now.',
      target_screen: 'live_classes',
      target_id: 'live_1',
      created_at: nowIso,
    },
    {
      id: 'notif_2',
      user_id: null,
      type: 'new_lecture',
      title: 'New Lecture Uploaded',
      message: 'Introduction to Trigonometry & Identities (48 mins HD) is now available in Course Lectures.',
      target_screen: 'course_category',
      target_id: 'lectures',
      created_at: nowIso,
    },
    {
      id: 'notif_3',
      user_id: null,
      type: 'new_dpp',
      title: 'New DPP Released',
      message: 'DPP 01 — Ray Optics Sign Convention & Mirror Numericals has been uploaded.',
      target_screen: 'course_category',
      target_id: 'dpps',
      created_at: nowIso,
    },
    {
      id: 'notif_4',
      user_id: null,
      type: 'new_test',
      title: 'Upcoming Test Scheduled',
      message: 'ABHAY Major Test 01: Light & Chemical Reactions is open for attempt in Tests.',
      target_screen: 'tests',
      target_id: 'test_sci_01',
      created_at: nowIso,
    },
    {
      id: 'notif_5',
      user_id: null,
      type: 'announcement',
      title: 'Important Academic Announcement',
      message: 'Class 10th Session 2026-27 Complete Syllabus & Sample Papers are updated inside ABHAY BATCH.',
      target_screen: 'course_dashboard',
      target_id: 'abhay_batch_10',
      created_at: nowIso,
    },
  ];

  return {
    users: [],
    currentUserId: null,
    otps: [],
    courses,
    materials,
    tests,
    attempts: [],
    liveClasses,
    reminders: [],
    notifications,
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
      if (parsed && Array.isArray(parsed.courses) && parsed.courses.length > 0) {
        return parsed;
      }
    }
  } catch {
    // ignore corrupted local storage and re-seed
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
  const teacher = mat?.teacher_name || 'ABHAY Faculty';
  const rawBody = `${mat?.description || ''}\n\n${mat?.content_body || ''}`.trim();

  const escapePdfText = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const lines = [
    `ABHAY BATCH - Class 10th (${subject})`,
    title.slice(0, 72),
    `Instructor: ${teacher}`,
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
    if ((purpose === 'login' || purpose === 'reset') && !db.users.some((u) => u.mobile === mobile)) {
      throw new Error('No account found with this mobile number.');
    }
    const code = String(Math.floor(100000 + Math.random() * 900000));
    db.otps = db.otps.filter((o) => !(o.mobile === mobile && o.purpose === purpose));
    db.otps.push({ mobile, purpose, code, expiresAt: Date.now() + 10 * 60 * 1000 });
    saveDb(db);
    return {
      success: true,
      message: `OTP generated for ${mobile}.`,
      previewOtp: code,
    } as T;
  }

  const verifyAndConsumeOtp = (mobile: string, purpose: string, code: string) => {
    const idx = db.otps.findIndex(
      (o) => o.mobile === mobile && o.purpose === purpose && o.code === String(code || '').trim() && o.expiresAt > Date.now()
    );
    if (idx === -1) {
      throw new Error('Invalid or expired OTP.');
    }
    db.otps.splice(idx, 1);
  };

  if (pathname === '/api/auth/signup' && method === 'POST') {
    const fullName = String(body.fullName || '').trim();
    const mobile = normalizeMobile(String(body.mobile || ''));
    const email = String(body.email || '').trim();
    const password = String(body.password || '');
    const otp = String(body.otp || '').trim();

    if (fullName.length < 2) throw new Error('Enter your full name.');
    if (!/^\d{10}$/.test(mobile)) throw new Error('Enter a valid 10-digit mobile number.');
    if (password.length < 6) throw new Error('Password must be at least 6 characters.');
    if (db.users.some((u) => u.mobile === mobile)) throw new Error('Mobile number already registered.');

    verifyAndConsumeOtp(mobile, 'signup', otp);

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
    db.purchases.push({
      id: genId('pur'),
      user_id: newUser.id,
      course_id: 'abhay_batch_10',
      course_title: 'ABHAY BATCH',
      class_name: '10th',
      academic_session: '2026-27',
      order_code: `ORD-${Math.floor(100000 + Math.random() * 900000)}`,
      amount_inr: 0,
      status: 'Active',
      purchased_at: nowIso,
    });
    db.certificates.push({
      id: genId('cert'),
      user_id: newUser.id,
      course_id: 'abhay_batch_10',
      course_title: 'ABHAY BATCH',
      title: 'ABHAY BATCH Class 10th Official Enrollment Certificate',
      certificate_code: `CERT-ABH-${String(db.users.length).padStart(4, '0')}`,
      issued_at: nowIso,
    });
    saveDb(db);
    return { user: sanitizeUser(newUser), token: `local_${newUser.id}` } as T;
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    const mobile = normalizeMobile(String(body.mobile || ''));
    const mode = String(body.mode || 'password');
    const user = db.users.find((u) => u.mobile === mobile);
    if (!user) throw new Error('No account found with this mobile number.');
    if (!user.isActive) throw new Error('Account is inactive.');

    if (mode === 'otp') {
      verifyAndConsumeOtp(mobile, 'login', String(body.otp || ''));
    } else {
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
    const newPassword = String(body.newPassword || '');
    if (newPassword.length < 6) throw new Error('Password must be at least 6 characters.');
    const user = db.users.find((u) => u.mobile === mobile);
    if (!user) throw new Error('Account not found.');
    verifyAndConsumeOtp(mobile, 'reset', otp);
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
      verifyAndConsumeOtp(nextMob, 'change_mobile', String(body.otp || ''));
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
    const review = test.questions.map((q) => {
      const selected = typeof answers[q.id] === 'number' ? answers[q.id] : -1;
      const isCorrect = selected === q.correctIndex;
      if (isCorrect) {
        score += q.marks;
        correctCount += 1;
      }
      return {
        questionId: q.id,
        question: q.question,
        options: q.options,
        selectedIndex: selected,
        correctIndex: q.correctIndex ?? 0,
        isCorrect,
        marks: q.marks,
        explanation: q.explanation || '',
      };
    });

    db.attempts.push({
      id: genId('att'),
      test_id: test.id,
      user_id: user.id,
      score,
      total_marks: test.total_marks,
      correct_count: correctCount,
      total_questions: test.questions.length,
      time_taken_seconds: timeTakenSeconds,
      submitted_at: nowIso,
    });
    saveDb(db);
    return {
      score,
      totalMarks: test.total_marks,
      correctCount,
      totalQuestions: test.questions.length,
      timeTakenSeconds,
      review,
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
      studentCount: db.users.filter((u) => u.role === 'student').length,
      materialCount: db.materials.length,
      testCount: db.tests.length,
      liveClassCount: db.liveClasses.length,
      attemptCount: db.attempts.length,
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

  if (pathname.startsWith('/api/admin/courses/') && method === 'PUT') {
    requireAdminUser(db);
    const id = pathname.split('/').pop()!;
    const c = db.courses.find((x) => x.id === id);
    if (c) {
      c.title = String(body.title || c.title);
      c.class_name = String(body.class_name || c.class_name);
      c.academic_session = String(body.academic_session || c.academic_session);
      c.description = String(body.description || c.description);
      saveDb(db);
    }
    return { course: c } as T;
  }

  if (pathname === '/api/admin/materials' && method === 'POST') {
    requireAdminUser(db);
    const mat: StudyMaterial = {
      id: genId('mat'),
      course_id: 'abhay_batch_10',
      category: (body.category as MaterialCategory) || 'notes',
      subject: String(body.subject || 'Science'),
      title: String(body.title || 'New Study Material'),
      description: String(body.description || ''),
      teacher_name: String(body.teacher_name || 'ABHAY Faculty'),
      file_url: String(body.file_url || ''),
      video_url: String(body.video_url || ''),
      thumbnail_url: '/src/assets/images/abhay_course_banner_1795701899615.jpg',
      duration_seconds: Number(body.duration_seconds || 0),
      file_size_label: String(body.file_size_label || 'PDF'),
      chapter_number: Number(body.chapter_number || 1),
      content_body: String(body.content_body || ''),
      created_at: nowIso,
    };
    if (!mat.file_url && mat.category !== 'lectures') {
      mat.file_url = `/api/files/pdf/${mat.id}`;
    }
    db.materials.unshift(mat);
    saveDb(db);
    return { material: mat } as T;
  }

  if (pathname.startsWith('/api/admin/materials/') && method === 'DELETE') {
    requireAdminUser(db);
    const id = pathname.split('/').pop()!;
    db.materials = db.materials.filter((m) => m.id !== id);
    saveDb(db);
    return { success: true } as T;
  }

  if (pathname === '/api/admin/tests' && method === 'POST') {
    requireAdminUser(db);
    const questions = Array.isArray(body.questions) ? (body.questions as TestQuestion[]) : [];
    const test: StoredTest = {
      id: genId('test'),
      course_id: 'abhay_batch_10',
      title: String(body.title || 'New Test'),
      subject: String(body.subject || 'Science'),
      description: String(body.description || ''),
      duration_minutes: Number(body.duration_minutes || 20),
      total_marks: questions.reduce((acc, q) => acc + Number(q.marks || 4), 0) || 20,
      scheduled_date: String(body.scheduled_date || nowIso.slice(0, 10)),
      questions,
      is_published: true,
      created_at: nowIso,
    };
    db.tests.unshift(test);
    saveDb(db);
    return { test } as T;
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
    const lc: LiveClassItem = {
      id: genId('live'),
      course_id: 'abhay_batch_10',
      title: String(body.title || 'Live Class'),
      subject: String(body.subject || 'Science'),
      teacher_name: String(body.teacher_name || 'ABHAY Faculty'),
      thumbnail_url: '/src/assets/images/live_class_banner_1795701900781.jpg',
      scheduled_start: String(body.scheduled_start || nowIso),
      scheduled_end: String(body.scheduled_end || nowIso),
      status_override: String(body.status_override || 'auto'),
      effective_status: 'upcoming',
      meeting_url: String(body.meeting_url || ''),
      recording_url: String(body.recording_url || ''),
      duration_label: String(body.duration_label || '60 mins'),
      has_reminder: false,
      created_at: nowIso,
    };
    lc.effective_status = computeEffectiveStatus(lc);
    db.liveClasses.unshift(lc);
    saveDb(db);
    return { liveClass: lc } as T;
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
      title: String(body.title || 'Announcement'),
      message: String(body.message || ''),
      target_screen: String(body.target_screen || 'home'),
      target_id: String(body.target_id || ''),
      created_at: nowIso,
    };
    db.notifications.unshift(notif);
    saveDb(db);
    return { notification: notif } as T;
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
        test_title: t?.title || '',
        subject: t?.subject || '',
      };
    });
    return { results } as T;
  }

  throw new Error(`Unsupported local endpoint: ${method} ${pathname}`);
}
