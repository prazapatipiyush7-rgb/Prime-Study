export interface User {
  id: string;
  studentCode: string;
  fullName: string;
  mobile: string;
  email: string;
  role: 'student' | 'admin';
  avatarUrl: string;
  className: string;
  batchName: string;
  isActive: boolean;
  batchUnlocked: boolean;
  activeSessionToken?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Course {
  id: string;
  title: string;
  class_name: string;
  academic_session: string;
  description: string;
  banner_url: string;
  logo_url: string;
  price_label: string;
  is_active?: number | boolean;
  created_at?: string;
  updated_at?: string;
}

export type MaterialCategory =
  | 'lectures'
  | 'notes'
  | 'dpps'
  | 'pyqs'
  | 'assignments'
  | 'important_questions'
  | 'revision_materials'
  | 'sample_papers'
  | 'syllabus'
  | 'ebooks';

export interface StudyMaterial {
  id: string;
  course_id: string;
  category: MaterialCategory;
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
  watched_seconds?: number;
  is_completed?: number;
  is_dpp_completed?: number;
  is_downloaded?: number;
  downloaded_at?: string;
}

export interface TestSummary {
  id: string;
  title: string;
  subject: string;
  description: string;
  duration_minutes: number;
  total_marks: number;
  scheduled_date: string;
  question_count: number;
  latest_score: number | null;
  last_attempted_at: string | null;
  attempt_count: number;
}

export interface TestQuestion {
  id: string;
  question: string;
  options: string[];
  marks: number;
  correctIndex?: number;
  explanation?: string;
}

export interface TestDetail {
  id: string;
  course_id?: string;
  title: string;
  subject: string;
  description: string;
  duration_minutes: number;
  total_marks: number;
  scheduled_date: string;
  questions: TestQuestion[];
}

export interface LiveClassItem {
  id: string;
  course_id: string;
  title: string;
  subject: string;
  teacher_name: string;
  thumbnail_url: string;
  scheduled_start: string;
  scheduled_end: string;
  status_override: string;
  effective_status: 'live' | 'upcoming' | 'completed';
  meeting_url: string;
  recording_url: string;
  duration_label: string;
  has_reminder: boolean;
  created_at: string;
}

export interface NotificationItem {
  id: string;
  user_id: string | null;
  type: string;
  title: string;
  message: string;
  target_screen: string;
  target_id: string;
  created_at: string;
  is_read: number;
}

export interface ProgressSummary {
  totalLectures: number;
  completedLectures: number;
  totalDpps: number;
  completedDpps: number;
  totalTests: number;
  attemptedTests: number;
  avgScorePercent: number;
}

export interface PurchaseItem {
  id: string;
  course_id: string;
  course_title: string;
  class_name: string;
  academic_session: string;
  order_code: string;
  amount_inr: number;
  status: string;
  purchased_at: string;
}

export interface CertificateItem {
  id: string;
  course_id: string;
  course_title: string;
  title: string;
  certificate_code: string;
  issued_at: string;
}

export type MainTab = 'home' | 'my_courses' | 'live_classes' | 'profile';

export type AdminTab = 'students' | 'course' | 'content' | 'tests' | 'live' | 'notifications';

export type ActiveScreen =
  | { name: 'home' }
  | { name: 'my_library'; initialTab?: 0 | 1 | 2 }
  | { name: 'course_dashboard'; courseId?: string }
  | { name: 'study_category'; category: MaterialCategory; title: string }
  | { name: 'tests'; initialTestId?: string }
  | { name: 'live_classes'; initialTab?: 0 | 1 | 2 }
  | { name: 'profile' }
  | { name: 'edit_profile' }
  | { name: 'downloads' }
  | { name: 'purchases' }
  | { name: 'certificates' }
  | { name: 'study_materials_hub' }
  | { name: 'help_support' }
  | { name: 'contact_us' }
  | { name: 'about' }
  | { name: 'settings' }
  | { name: 'privacy_policy' }
  | { name: 'terms' }
  | { name: 'admin'; initialTab?: AdminTab };

export interface AdminStudent {
  id: string;
  student_code: string;
  full_name: string;
  mobile: string;
  email: string;
  class_name: string;
  batch_name: string;
  is_active: number;
  created_at: string;
  watched_lectures_count: number;
  completed_lectures: number;
  completed_dpps_count: number;
  test_attempts_count: number;
  avg_test_score_percent: number;
  last_activity_at: string | null;
  batch_unlocked?: number;
  cloud_synced?: boolean;
}

export interface StudentWatchedLecture {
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
}

export interface StudentTestAttempt {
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
}

export interface StudentCompletedDpp {
  material_id: string;
  title: string;
  subject: string;
  chapter_number: number;
  completed_at: string;
}

export interface StudentActivityDetail {
  student: AdminStudent;
  watchedLectures: StudentWatchedLecture[];
  testAttempts: StudentTestAttempt[];
  completedDpps: StudentCompletedDpp[];
  cloudSynced: boolean;
  syncNote?: string;
}

