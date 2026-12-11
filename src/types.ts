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
  unlockedCourseIds?: string[];
  activeSessionToken?: string;
  createdAt: string;
  updatedAt: string;
}

export type CourseModuleIconKey =
  | 'video'
  | 'file_text'
  | 'file_check'
  | 'book_marked'
  | 'clipboard_list'
  | 'file_question'
  | 'layers'
  | 'file_spreadsheet'
  | 'book_open'
  | 'folder'
  | 'sparkles'
  | 'graduation_cap';

export interface CourseModuleConfig {
  id: string;
  title: string;
  subtitle: string;
  category: string;
  kind: 'category' | 'tests';
  iconKey?: CourseModuleIconKey | string;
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
  access_key?: string;
  has_access_key?: boolean;
  is_locked?: boolean;
  is_active?: number | boolean;
  modules?: CourseModuleConfig[];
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
  | 'ebooks'
  | 'downloads'
  | (string & {});

export interface FolderItem {
  id: string;
  course_id: string;
  category: MaterialCategory | 'downloads';
  parent_folder_id: string;
  title: string;
  sort_order?: number;
  created_at: string;
}

export type DownloadModuleCategory =
  | MaterialCategory
  | 'tests'
  | 'recorded_classes'
  | 'downloads';

export interface StudyMaterial {
  id: string;
  material_id?: string;
  course_id: string;
  category: DownloadModuleCategory;
  subject: string;
  title: string;
  description: string;
  teacher_name: string;
  file_url: string;
  video_url: string;
  thumbnail_url: string;
  duration_seconds: number;
  file_size_label: string;
  mime_type?: string;
  chapter_number: number;
  content_body: string;
  created_at: string;
  watched_seconds?: number;
  is_completed?: number;
  is_dpp_completed?: number;
  is_downloaded?: number;
  downloaded_at?: string;
  attached_note_id?: string;
  attached_note_title?: string;
  attached_note_file_url?: string;
  folder_id?: string;
  download_folder_id?: string;
  item_type?: string;
}

export interface DownloadItem {
  id: string;
  item_type: 'material' | 'test_file' | 'recorded_class';
  course_id: string;
  category: DownloadModuleCategory;
  subject: string;
  title: string;
  description: string;
  teacher_name: string;
  file_url: string;
  video_url: string;
  thumbnail_url: string;
  duration_seconds: number;
  file_size_label: string;
  mime_type?: string;
  chapter_number: number;
  content_body: string;
  parent_id?: string;
  folder_id?: string;
  download_folder_id?: string;
  attached_note_title?: string;
  attached_note_file_url?: string;
  created_at: string;
  downloaded_at: string;
  is_downloaded?: number;
}

export interface TestAttachment {
  id: string;
  name: string;
  url: string;
  mimeType: string;
  sizeLabel?: string;
}

export interface TestSummary {
  id: string;
  course_id?: string;
  folder_id?: string;
  title: string;
  subject: string;
  description: string;
  thumbnail_url?: string;
  duration_minutes: number;
  total_marks: number;
  scheduled_date: string;
  created_at?: string;
  question_count: number;
  attachments?: TestAttachment[];
  external_url?: string;
  has_external_url?: boolean;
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
  imageUrl?: string;
  imageUrls?: string[];
}

export interface TestDetail {
  id: string;
  course_id?: string;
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
  has_external_url?: boolean;
}

export interface TestQuestionBreakdown {
  questionId: string;
  question: string;
  options: string[];
  chosenIndex: number;
  correctIndex: number;
  isCorrect: boolean;
  isSkipped?: boolean;
  marks: number;
  explanation: string;
  imageUrl?: string;
  imageUrls?: string[];
}

export interface TestResultResponse {
  test?: {
    id: string;
    course_id?: string;
    title: string;
    subject: string;
    description?: string;
    duration_minutes: number;
    total_marks: number;
    scheduled_date?: string;
    attachments?: TestAttachment[];
  };
  attempt: {
    id: string;
    score: number;
    total_marks: number;
    correct_count: number;
    wrong_count: number;
    unattempted_count?: number;
    total_questions?: number;
    percentage?: number;
    accuracy_percent?: number;
    time_taken_seconds: number;
    submitted_at: string;
  };
  breakdown: TestQuestionBreakdown[];
  newCertificate: { title: string; certificate_code: string } | null;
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
  thumbnail_url?: string;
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
  banner_url?: string;
  description?: string;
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

export type AdminTab = 'students' | 'course' | 'content' | 'tests' | 'live' | 'notifications' | 'updates';

export interface AppUpdateConfig {
  id: string;
  version: string;
  release_notes: string;
  apk_url: string;
  enable_popup: boolean;
  force_update: boolean;
  updated_at: string;
}

export interface UiBundleConfig {
  id: string;
  version: string;
  bundle_url: string;
  bundle_format: 'zip' | 'json';
  sha256: string;
  size_bytes: number;
  notes: string;
  published_at: string;
}

export type ActiveScreen =
  | { name: 'home' }
  | { name: 'my_library'; initialTab?: 0 | 1 | 2 }
  | { name: 'course_dashboard'; courseId?: string }
  | { name: 'study_category'; category: MaterialCategory; title: string; courseId?: string }
  | { name: 'tests'; initialTestId?: string; courseId?: string }
  | { name: 'live_classes'; initialTab?: 0 | 1 | 2 }
  | { name: 'profile' }
  | { name: 'edit_profile' }
  | { name: 'downloads' }
  | { name: 'purchases' }
  | { name: 'certificates' }
  | { name: 'study_materials_hub' }
  | { name: 'help_support'; initialTicketId?: string }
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
  avatar_url?: string;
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
  open_tickets_count?: number;
  total_tickets_count?: number;
  is_online?: boolean;
  presence_status?: string;
  presence_activity?: string;
  presence_updated_at?: string | null;
}

export interface SupportTicket {
  id: string;
  user_id: string;
  student_name?: string;
  student_code?: string;
  student_mobile?: string;
  student_avatar_url?: string;
  subject: string;
  message: string;
  status: 'Open' | 'Replied' | 'Resolved' | string;
  admin_reply?: string;
  replied_at?: string;
  resolved_at?: string;
  created_at: string;
  updated_at?: string;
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
  supportTickets?: SupportTicket[];
  cloudSynced: boolean;
  syncNote?: string;
}

