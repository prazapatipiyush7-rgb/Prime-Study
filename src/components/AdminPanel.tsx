import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Award,
  Bell,
  BookOpen,
  CheckCircle2,
  CheckSquare,
  ClipboardList,
  Clock,
  Edit3,
  Eye,
  FileText,
  Loader2,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Trash2,
  Users,
  Video,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  AdminStudent,
  AdminTab,
  Course,
  LiveClassItem,
  MaterialCategory,
  NotificationItem,
  StudentActivityDetail,
  StudyMaterial,
  TestDetail,
  TestSummary,
} from '../types';

interface AdminPanelProps {
  courses: Course[];
  initialTab?: AdminTab;
  onBack: () => void;
  onDataChanged: () => void;
}

interface AdminTestResult {
  id: string;
  full_name: string;
  student_code: string;
  mobile: string;
  test_title: string;
  subject: string;
  score: number;
  total_marks: number;
  submitted_at: string;
}

function formatDurationLabel(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  if (mins === 0) return `${rem}s`;
  return `${mins}m ${String(rem).padStart(2, '0')}s`;
}

interface DraftQuestion {
  id?: string;
  question: string;
  options: string[];
  correctIndex: number;
  marks: number;
  explanation: string;
}

const CATEGORIES: Array<{ value: MaterialCategory; label: string }> = [
  { value: 'lectures', label: 'Lectures' },
  { value: 'notes', label: 'Notes' },
  { value: 'dpps', label: 'DPPs' },
  { value: 'pyqs', label: 'PYQs' },
  { value: 'assignments', label: 'Assignments' },
  { value: 'important_questions', label: 'Important Questions' },
  { value: 'revision_materials', label: 'Revision Materials' },
  { value: 'sample_papers', label: 'Sample Papers' },
  { value: 'syllabus', label: 'Syllabus' },
  { value: 'ebooks', label: 'E-Books' },
];

function toDatetimeLocalValue(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const AdminPanel: React.FC<AdminPanelProps> = ({
  courses,
  initialTab = 'content',
  onBack,
  onDataChanged,
}) => {
  const [tab, setTab] = useState<AdminTab>(initialTab);
  const [overview, setOverview] = useState({ students: 0, materials: 0, tests: 0, attempts: 0, liveClasses: 0 });
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [needsPasscodeReauth, setNeedsPasscodeReauth] = useState(false);
  const [reauthPasscode, setReauthPasscode] = useState('');
  const [reauthing, setReauthing] = useState(false);

  const reportError = (err: unknown, fallback: string) => {
    const msg = err instanceof Error ? err.message : fallback;
    if (msg.includes('ADMIN_CLOUD_SESSION_EXPIRED')) {
      setNeedsPasscodeReauth(true);
      setError('Verify your Server Admin Passcode below to sync or publish changes to Supabase.');
      return;
    }
    setError(msg);
  };

  const handleReauthAdminPasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reauthPasscode.trim()) return;
    setReauthing(true);
    setError(null);
    try {
      await apiRequest('/api/admin/login', {
        method: 'POST',
        body: JSON.stringify({ passcode: reauthPasscode.trim() }),
      });
      setNeedsPasscodeReauth(false);
      setReauthPasscode('');
      setFeedback('Admin cloud write session re-verified! You can now publish or edit content.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid Server Admin Passcode.');
    } finally {
      setReauthing(false);
    }
  };

  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  // Students & individual activity state
  const [students, setStudents] = useState<AdminStudent[]>([]);
  const [searchQ, setSearchQ] = useState('');
  const [studentsCloudSynced, setStudentsCloudSynced] = useState(false);
  const [isSyncingStudents, setIsSyncingStudents] = useState(false);
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);
  const [studentActivity, setStudentActivity] = useState<StudentActivityDetail | null>(null);
  const [loadingActivity, setLoadingActivity] = useState(false);

  // Course management state (create & edit)
  const [editingCourseId, setEditingCourseId] = useState<string | null>(null);
  const [courseTitle, setCourseTitle] = useState('');
  const [courseClass, setCourseClass] = useState('10th');
  const [courseSession, setCourseSession] = useState('');
  const [courseDesc, setCourseDesc] = useState('');
  const [courseBannerBase64, setCourseBannerBase64] = useState('');
  const [bannerFileKey, setBannerFileKey] = useState(0);
  const [isSavingCourse, setIsSavingCourse] = useState(false);

  // Content upload / edit state
  const [materials, setMaterials] = useState<StudyMaterial[]>([]);
  const [editingMaterialId, setEditingMaterialId] = useState<string | null>(null);
  const [matCourseId, setMatCourseId] = useState('');
  const [matCategory, setMatCategory] = useState<MaterialCategory>('lectures');
  const [matSubject, setMatSubject] = useState('');
  const [matTitle, setMatTitle] = useState('');
  const [matDesc, setMatDesc] = useState('');
  const [matTeacher, setMatTeacher] = useState('');
  const [matDurationMins, setMatDurationMins] = useState('');
  const [matVideoUrl, setMatVideoUrl] = useState('');
  const [matFileUrl, setMatFileUrl] = useState('');
  const [matContentBody, setMatContentBody] = useState('');
  const [matChapter, setMatChapter] = useState(1);
  const [uploadedBase64, setUploadedBase64] = useState('');
  const [uploadedThumbBase64, setUploadedThumbBase64] = useState('');
  const [contentFileKey, setContentFileKey] = useState(0);
  const [isPublishingMaterial, setIsPublishingMaterial] = useState(false);
  const [materialError, setMaterialError] = useState<string | null>(null);
  const [materialSuccess, setMaterialSuccess] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({});

  // Tests state (create & edit)
  const [tests, setTests] = useState<TestSummary[]>([]);
  const [testResults, setTestResults] = useState<AdminTestResult[]>([]);
  const [editingTestId, setEditingTestId] = useState<string | null>(null);
  const [testCourseId, setTestCourseId] = useState('');
  const [testTitle, setTestTitle] = useState('');
  const [testSubject, setTestSubject] = useState('');
  const [testDesc, setTestDesc] = useState('');
  const [testDuration, setTestDuration] = useState(30);
  const [testDate, setTestDate] = useState(new Date().toISOString().slice(0, 10));
  const [qText, setQText] = useState('');
  const [qOpt1, setQOpt1] = useState('');
  const [qOpt2, setQOpt2] = useState('');
  const [qOpt3, setQOpt3] = useState('');
  const [qOpt4, setQOpt4] = useState('');
  const [qCorrect, setQCorrect] = useState(0);
  const [qMarks, setQMarks] = useState(4);
  const [draftQuestions, setDraftQuestions] = useState<DraftQuestion[]>([]);
  const [isSavingTest, setIsSavingTest] = useState(false);

  // Live classes state (create & edit)
  const [liveClasses, setLiveClasses] = useState<LiveClassItem[]>([]);
  const [editingLiveId, setEditingLiveId] = useState<string | null>(null);
  const [lcCourseId, setLcCourseId] = useState('');
  const [lcTitle, setLcTitle] = useState('');
  const [lcSubject, setLcSubject] = useState('');
  const [lcTeacher, setLcTeacher] = useState('');
  const [lcStart, setLcStart] = useState('');
  const [lcEnd, setLcEnd] = useState('');
  const [lcMeetingUrl, setLcMeetingUrl] = useState('');
  const [lcStatus, setLcStatus] = useState<'auto' | 'live' | 'upcoming' | 'completed'>('upcoming');
  const [recordingInput, setRecordingInput] = useState<Record<string, string>>({});
  const [isSavingLive, setIsSavingLive] = useState(false);

  // Notifications state
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [notifType, setNotifType] = useState('announcement');
  const [notifTitle, setNotifTitle] = useState('');
  const [notifMessage, setNotifMessage] = useState('');
  const [notifTarget, setNotifTarget] = useState('home');
  const [isSendingNotif, setIsSendingNotif] = useState(false);

  const loadAll = async () => {
    try {
      const [ov, st, mats, tsts, res, lcs, ntfs] = await Promise.all([
        apiRequest<typeof overview>('/api/admin/overview'),
        apiRequest<{ students: AdminStudent[]; cloudSynced?: boolean; cloudSyncError?: string | null }>(
          `/api/admin/students?q=${encodeURIComponent(searchQ)}`
        ),
        apiRequest<{ materials: StudyMaterial[] }>('/api/materials'),
        apiRequest<{ tests: TestSummary[] }>('/api/tests'),
        apiRequest<{ results: AdminTestResult[] }>('/api/admin/test-results'),
        apiRequest<{ classes: LiveClassItem[] }>('/api/live-classes'),
        apiRequest<{ notifications: NotificationItem[] }>('/api/notifications'),
      ]);
      setOverview(ov);
      setStudents(st.students);
      setStudentsCloudSynced(Boolean(st.cloudSynced));
      if (st.cloudSyncError) {
        setError(st.cloudSyncError);
      }
      setMaterials(mats.materials);
      setTests(tsts.tests);
      setTestResults(res.results);
      setLiveClasses(lcs.classes);
      setNotifications(ntfs.notifications.filter((n) => !n.user_id && n.type !== 'student_activity_sync'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin data from Supabase.');
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  useEffect(() => {
    if (courses.length > 0) {
      if (!matCourseId) setMatCourseId(courses[0].id);
      if (!testCourseId) setTestCourseId(courses[0].id);
      if (!lcCourseId) setLcCourseId(courses[0].id);
    }
  }, [courses, matCourseId, testCourseId, lcCourseId]);

  const searchStudents = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const st = await apiRequest<{ students: AdminStudent[]; cloudSynced?: boolean; cloudSyncError?: string | null }>(
        `/api/admin/students?q=${encodeURIComponent(searchQ)}`
      );
      setStudents(st.students);
      setStudentsCloudSynced(Boolean(st.cloudSynced));
      if (st.cloudSyncError) setError(st.cloudSyncError);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to search students.');
    }
  };

  const handleSyncStudentsCloud = async () => {
    setError(null);
    setFeedback(null);
    setIsSyncingStudents(true);
    try {
      const res = await apiRequest<{
        success: boolean;
        pushedCount: number;
        pulledCount: number;
        students: AdminStudent[];
      }>('/api/admin/students/sync', { method: 'POST' });
      setStudents(res.students);
      setStudentsCloudSynced(true);
      setFeedback(`Student activity synced with Supabase (${res.students.length} students up to date).`);
      if (selectedStudentId) {
        await openStudentActivity(selectedStudentId);
      }
    } catch (err) {
      reportError(err, 'Unable to sync student activity with Supabase.');
    } finally {
      setIsSyncingStudents(false);
    }
  };

  const openStudentActivity = async (studentId: string) => {
    setSelectedStudentId(studentId);
    setLoadingActivity(true);
    setError(null);
    try {
      const detail = await apiRequest<StudentActivityDetail>(`/api/admin/students/${studentId}/activity`);
      setStudentActivity(detail);
      setStudentsCloudSynced(detail.cloudSynced);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load individual student activity.');
    } finally {
      setLoadingActivity(false);
    }
  };

  const toggleStudentStatus = async (s: AdminStudent) => {
    setError(null);
    setFeedback(null);
    setBusyId(s.id);
    try {
      await apiRequest(`/api/admin/students/${s.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: s.is_active !== 1 }),
      });
      await loadAll();
      if (selectedStudentId === s.id) {
        await openStudentActivity(s.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update student status.');
    } finally {
      setBusyId(null);
    }
  };

  const resetCourseForm = () => {
    setEditingCourseId(null);
    setCourseTitle('');
    setCourseClass('10th');
    setCourseSession('');
    setCourseDesc('');
    setCourseBannerBase64('');
    setBannerFileKey((k) => k + 1);
  };

  const handleBannerUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) {
      setError('Banner image must be under 5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setCourseBannerBase64(reader.result);
    };
    reader.readAsDataURL(f);
  };

  const handleSaveCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    setIsSavingCourse(true);
    try {
      const payload = {
        title: courseTitle,
        className: courseClass,
        academicSession: courseSession,
        description: courseDesc,
        ...(courseBannerBase64 ? { uploadedBannerBase64: courseBannerBase64 } : {}),
      };
      if (editingCourseId) {
        await apiRequest(`/api/admin/courses/${editingCourseId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setFeedback('Course updated in cloud and visible to all students.');
      } else {
        await apiRequest('/api/admin/courses', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setFeedback('Course created and published to Supabase.');
      }
      resetCourseForm();
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save course.');
    } finally {
      setIsSavingCourse(false);
    }
  };

  const handleEditCourse = (c: Course) => {
    setEditingCourseId(c.id);
    setCourseTitle(c.title);
    setCourseClass(c.class_name);
    setCourseSession(c.academic_session);
    setCourseDesc(c.description);
    setCourseBannerBase64('');
    setBannerFileKey((k) => k + 1);
    setError(null);
    setFeedback(null);
  };

  const handleDeleteCourse = async (id: string) => {
    setError(null);
    setFeedback(null);
    setBusyId(id);
    try {
      await apiRequest(`/api/admin/courses/${id}`, { method: 'DELETE' });
      if (editingCourseId === id) resetCourseForm();
      setFeedback('Course removed from cloud.');
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete course.');
    } finally {
      setBusyId(null);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    if (f.size > 35 * 1024 * 1024) {
      setMaterialError('Uploaded file must be under 35 MB.');
      setError('Uploaded file must be under 35 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setUploadedBase64(reader.result);
    };
    reader.readAsDataURL(f);
  };

  const handleThumbnailUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) {
      setMaterialError('Thumbnail image must be under 5 MB.');
      setError('Thumbnail image must be under 5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setUploadedThumbBase64(reader.result);
    };
    reader.readAsDataURL(f);
  };

  const resetMaterialForm = () => {
    setEditingMaterialId(null);
    setMatTitle('');
    setMatDesc('');
    setMatDurationMins('');
    setMatVideoUrl('');
    setMatFileUrl('');
    setMatContentBody('');
    setMatChapter(1);
    setUploadedBase64('');
    setUploadedThumbBase64('');
    setContentFileKey((k) => k + 1);
    setValidationErrors({});
  };

  const handleEditMaterial = (m: StudyMaterial) => {
    setEditingMaterialId(m.id);
    setMatCourseId(m.course_id || '');
    setMatCategory(m.category);
    setMatSubject(m.subject);
    setMatTitle(m.title);
    setMatDesc(m.description || '');
    setMatTeacher(m.teacher_name || '');
    setMatDurationMins(m.duration_seconds > 0 ? String(Math.round(m.duration_seconds / 60)) : '');
    setMatVideoUrl(m.video_url || '');
    setMatFileUrl(m.file_url || '');
    setMatContentBody(m.content_body || '');
    setMatChapter(m.chapter_number || 1);
    setUploadedBase64('');
    setUploadedThumbBase64('');
    setContentFileKey((k) => k + 1);
    setValidationErrors({});
    setMaterialError(null);
    setMaterialSuccess(null);
    setError(null);
    setFeedback(null);
  };

  const handleSaveMaterial = async (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setMaterialError(null);
    setMaterialSuccess(null);
    setError(null);
    setFeedback(null);

    const errors: Record<string, string> = {};
    const trimmedTitle = matTitle.trim();
    const trimmedSubject = matSubject.trim();
    const trimmedVideoUrl = matVideoUrl.trim();
    const trimmedFileUrl = matFileUrl.trim();

    if (trimmedTitle.length < 3) {
      errors.title = 'Title must be at least 3 characters long.';
    }
    if (trimmedSubject.length < 2) {
      errors.subject = 'Subject is required (e.g. Science, Mathematics).';
    }

    if (matCategory === 'lectures') {
      if (!trimmedVideoUrl && !uploadedBase64 && !matContentBody.trim()) {
        errors.videoUrl = 'Please provide a Video URL (HLS .m3u8, YouTube, Drive, MP4) or upload a video file.';
      }
    } else {
      if (!trimmedFileUrl && !uploadedBase64 && !matContentBody.trim()) {
        errors.fileUrl = 'Please provide a PDF URL, upload a file, or write lesson points/notes.';
      }
    }

    if (Object.keys(errors).length > 0) {
      setValidationErrors(errors);
      setMaterialError(`Please check required fields: ${Object.values(errors).join(' ')}`);
      return;
    }

    setValidationErrors({});
    setIsPublishingMaterial(true);

    try {
      const durationSeconds =
        matCategory === 'lectures' && Number(matDurationMins) > 0 ? Math.round(Number(matDurationMins) * 60) : 0;
      const targetCourseId = matCourseId || (courses.length > 0 ? courses[0].id : '');

      const payload = {
        courseId: targetCourseId,
        category: matCategory,
        subject: trimmedSubject,
        title: trimmedTitle,
        description: matDesc.trim(),
        teacherName: matTeacher.trim(),
        durationSeconds,
        videoUrl: trimmedVideoUrl,
        fileUrl: trimmedFileUrl,
        contentBody: matContentBody.trim(),
        chapterNumber: matChapter,
        ...(uploadedBase64 ? { uploadedFileBase64: uploadedBase64 } : {}),
        ...(uploadedThumbBase64 ? { uploadedThumbnailBase64: uploadedThumbBase64 } : {}),
      };

      const res = editingMaterialId
        ? await apiRequest<{ success: boolean; material?: StudyMaterial }>(
            `/api/admin/materials/${editingMaterialId}`,
            { method: 'PUT', body: JSON.stringify(payload) }
          )
        : await apiRequest<{ success: boolean; id: string; material?: StudyMaterial }>('/api/admin/materials', {
            method: 'POST',
            body: JSON.stringify(payload),
          });

      if (res.material) {
        setMaterials((prev) => [res.material!, ...prev.filter((m) => m.id !== res.material!.id)]);
      }

      const itemTypeLabel = matCategory === 'lectures' ? 'Lecture' : 'Study material';
      const successText = editingMaterialId
        ? `${itemTypeLabel} "${trimmedTitle}" updated in Supabase cloud.`
        : `${itemTypeLabel} "${trimmedTitle}" published to Supabase cloud and visible to all students.`;
      setMaterialSuccess(successText);
      setFeedback(successText);

      resetMaterialForm();
      await loadAll();
      onDataChanged();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Upload failed. Please check Supabase RLS permissions and try again.';
      setMaterialError(msg);
      reportError(err, msg);
    } finally {
      setIsPublishingMaterial(false);
    }
  };

  const handleDeleteMaterial = async (id: string) => {
    setError(null);
    setMaterialError(null);
    setFeedback(null);
    setBusyId(id);
    try {
      await apiRequest(`/api/admin/materials/${id}`, { method: 'DELETE' });
      if (editingMaterialId === id) resetMaterialForm();
      setFeedback('Material deleted from Supabase cloud.');
      await loadAll();
      onDataChanged();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to delete material from cloud.';
      setMaterialError(msg);
      setError(msg);
    } finally {
      setBusyId(null);
    }
  };

  const addDraftQuestion = () => {
    const options = [qOpt1, qOpt2, qOpt3, qOpt4].map((o) => o.trim()).filter(Boolean);
    if (!qText.trim() || options.length < 2) {
      setError('Enter the question prompt and at least 2 answer options.');
      return;
    }
    setError(null);
    const boundedCorrect = Math.min(qCorrect, options.length - 1);
    setDraftQuestions((prev) => [
      ...prev,
      {
        question: qText.trim(),
        options,
        correctIndex: boundedCorrect,
        marks: qMarks,
        explanation: '',
      },
    ]);
    setQText('');
    setQOpt1('');
    setQOpt2('');
    setQOpt3('');
    setQOpt4('');
    setQCorrect(0);
  };

  const resetTestForm = () => {
    setEditingTestId(null);
    setTestTitle('');
    setTestSubject('');
    setTestDesc('');
    setTestDuration(30);
    setTestDate(new Date().toISOString().slice(0, 10));
    setDraftQuestions([]);
  };

  const handleEditTest = async (t: TestSummary) => {
    setError(null);
    setFeedback(null);
    setBusyId(t.id);
    try {
      const detail = await apiRequest<{ test: TestDetail }>(`/api/tests/${t.id}`);
      setEditingTestId(t.id);
      setTestCourseId(detail.test.course_id || '');
      setTestTitle(detail.test.title);
      setTestSubject(detail.test.subject);
      setTestDesc(detail.test.description || '');
      setTestDuration(detail.test.duration_minutes || 30);
      setTestDate(detail.test.scheduled_date || new Date().toISOString().slice(0, 10));
      setDraftQuestions(
        detail.test.questions.map((q) => ({
          id: q.id,
          question: q.question,
          options: q.options,
          correctIndex: q.correctIndex ?? 0,
          marks: q.marks || 4,
          explanation: q.explanation || '',
        }))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load test details for editing.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    setIsSavingTest(true);
    try {
      const payload = {
        courseId: testCourseId,
        title: testTitle,
        subject: testSubject,
        description: testDesc,
        durationMinutes: testDuration,
        scheduledDate: testDate,
        questions: draftQuestions,
      };
      if (editingTestId) {
        await apiRequest(`/api/admin/tests/${editingTestId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setFeedback('Test updated in Supabase cloud.');
      } else {
        await apiRequest('/api/admin/tests', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setFeedback('Test published to Supabase cloud.');
      }
      resetTestForm();
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save test.');
    } finally {
      setIsSavingTest(false);
    }
  };

  const handleDeleteTest = async (id: string) => {
    setError(null);
    setFeedback(null);
    setBusyId(id);
    try {
      await apiRequest(`/api/admin/tests/${id}`, { method: 'DELETE' });
      if (editingTestId === id) resetTestForm();
      setFeedback('Test deleted from Supabase cloud.');
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete test.');
    } finally {
      setBusyId(null);
    }
  };

  const resetLiveForm = () => {
    setEditingLiveId(null);
    setLcTitle('');
    setLcSubject('');
    setLcTeacher('');
    setLcStart('');
    setLcEnd('');
    setLcMeetingUrl('');
    setLcStatus('upcoming');
  };

  const handleEditLiveClass = (lc: LiveClassItem) => {
    setEditingLiveId(lc.id);
    setLcCourseId(lc.course_id || '');
    setLcTitle(lc.title);
    setLcSubject(lc.subject);
    setLcTeacher(lc.teacher_name || '');
    setLcStart(toDatetimeLocalValue(lc.scheduled_start));
    setLcEnd(toDatetimeLocalValue(lc.scheduled_end));
    setLcMeetingUrl(lc.meeting_url || '');
    setLcStatus((['auto', 'live', 'upcoming', 'completed'].includes(lc.status_override) ? lc.status_override : 'auto') as typeof lcStatus);
    setError(null);
    setFeedback(null);
  };

  const handleSaveLiveClass = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    setIsSavingLive(true);
    try {
      const startIso = lcStart ? new Date(lcStart).toISOString() : new Date(Date.now() + 3600 * 1000).toISOString();
      const endIso = lcEnd ? new Date(lcEnd).toISOString() : new Date(Date.now() + 7200 * 1000).toISOString();
      const payload = {
        courseId: lcCourseId,
        title: lcTitle,
        subject: lcSubject,
        teacherName: lcTeacher,
        scheduledStart: startIso,
        scheduledEnd: endIso,
        meetingUrl: lcMeetingUrl,
        statusOverride: lcStatus,
      };
      if (editingLiveId) {
        await apiRequest(`/api/admin/live-classes/${editingLiveId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        setFeedback('Live class updated in Supabase cloud.');
      } else {
        await apiRequest('/api/admin/live-classes', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setFeedback('Live class scheduled and synced to Supabase cloud.');
      }
      resetLiveForm();
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save live class.');
    } finally {
      setIsSavingLive(false);
    }
  };

  const updateLiveClassStatus = async (id: string, statusOverride: string, recordingUrl?: string) => {
    setError(null);
    setFeedback(null);
    setBusyId(id);
    try {
      await apiRequest(`/api/admin/live-classes/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ statusOverride, ...(recordingUrl !== undefined ? { recordingUrl } : {}) }),
      });
      setFeedback('Live class updated in Supabase cloud.');
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update live class.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteLiveClass = async (id: string) => {
    setError(null);
    setFeedback(null);
    setBusyId(id);
    try {
      await apiRequest(`/api/admin/live-classes/${id}`, { method: 'DELETE' });
      if (editingLiveId === id) resetLiveForm();
      setFeedback('Live class deleted from Supabase cloud.');
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete live class.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSendNotification = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    setIsSendingNotif(true);
    try {
      await apiRequest('/api/admin/notifications', {
        method: 'POST',
        body: JSON.stringify({
          type: notifType,
          title: notifTitle,
          message: notifMessage,
          targetScreen: notifTarget,
        }),
      });
      setNotifTitle('');
      setNotifMessage('');
      setFeedback('Notification broadcast saved to Supabase and sent to all students.');
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send notification.');
    } finally {
      setIsSendingNotif(false);
    }
  };

  const handleDeleteNotification = async (id: string) => {
    setError(null);
    setFeedback(null);
    setBusyId(id);
    try {
      await apiRequest(`/api/admin/notifications/${id}`, { method: 'DELETE' });
      setFeedback('Notification removed from Supabase cloud.');
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete notification.');
    } finally {
      setBusyId(null);
    }
  };

  const navTabs: Array<{ id: AdminTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'content', label: 'Add Content', icon: FileText },
    { id: 'course', label: 'Courses', icon: BookOpen },
    { id: 'tests', label: 'Tests', icon: ClipboardList },
    { id: 'live', label: 'Live Classes', icon: Radio },
    { id: 'notifications', label: 'Notifications', icon: Bell },
    { id: 'students', label: 'Student Activity', icon: Users },
  ];

  return (
    <div className="min-h-screen w-full max-w-[100vw] overflow-x-clip bg-slate-50 pb-24">
      <header className="sticky top-0 z-30 bg-[#0A192F] text-white border-b border-white/10">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center rounded-xl hover:bg-white/10 shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="font-display text-base sm:text-lg font-bold text-amber-400 truncate">
                Prime Study Admin Panel
              </h1>
            </div>
          </div>
          <div className="text-xs text-slate-300 tabular-nums hidden sm:block shrink-0">
            {courses.length} Courses · {overview.materials} Materials · {overview.tests} Tests
          </div>
        </div>

        {/* Admin Section Tabs */}
        <div className="max-w-6xl mx-auto px-4 sm:px-6 flex flex-wrap items-center gap-1.5 border-t border-white/10 py-2">
          {navTabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTab(t.id);
                  if (t.id !== 'students') {
                    setSelectedStudentId(null);
                  }
                  setError(null);
                  setFeedback(null);
                }}
                className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition ${
                  active ? 'bg-amber-400 text-[#0A192F]' : 'text-slate-300 hover:bg-white/10'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 pt-5 space-y-5">
        {needsPasscodeReauth && (
          <form
            onSubmit={handleReauthAdminPasscode}
            className="rounded-2xl bg-[#0A192F] text-white border border-amber-400/50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="min-w-0">
              <div className="text-xs font-bold text-amber-400">Admin Cloud Write Verification</div>
              <div className="text-xs text-slate-300 mt-0.5">
                Enter your Server Admin Passcode once to re-enable Supabase cloud uploads &amp; edits after app restart.
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <input
                type="password"
                value={reauthPasscode}
                onChange={(e) => setReauthPasscode(e.target.value)}
                placeholder="Server Admin Passcode"
                className="h-10 px-3 rounded-xl bg-white/10 border border-white/20 text-xs text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400"
              />
              <button
                type="submit"
                disabled={reauthing || !reauthPasscode.trim()}
                className="h-10 px-4 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold shrink-0 disabled:opacity-50"
              >
                {reauthing ? 'Verifying...' : 'Verify'}
              </button>
            </div>
          </form>
        )}
        {error && (
          <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 flex items-start gap-2.5 text-xs font-medium text-red-800">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0 break-words">{error}</div>
            <button
              type="button"
              onClick={() => setError(null)}
              className="text-red-400 hover:text-red-700 p-0.5 shrink-0"
              aria-label="Dismiss error"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {feedback && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 flex items-start gap-2.5 text-xs font-medium text-emerald-800">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0 break-words">{feedback}</div>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-emerald-500 hover:text-emerald-800 p-0.5 shrink-0"
              aria-label="Dismiss message"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* 1. STUDENT DETAILS & INDIVIDUAL ACTIVITY TRACKING */}
        {tab === 'students' && (
          <div className="space-y-4">
            {selectedStudentId ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedStudentId(null);
                      setStudentActivity(null);
                    }}
                    className="min-h-[40px] px-3.5 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-[#0A192F] flex items-center gap-1.5 hover:bg-slate-100"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    <span>Back to All Students</span>
                  </button>

                  <button
                    type="button"
                    disabled={loadingActivity}
                    onClick={() => openStudentActivity(selectedStudentId)}
                    className="min-h-[40px] px-3.5 rounded-xl bg-[#0A192F] text-amber-400 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingActivity ? 'animate-spin' : ''}`} />
                    <span>Sync &amp; Refresh Activity</span>
                  </button>
                </div>

                {loadingActivity && !studentActivity ? (
                  <div className="bg-white rounded-2xl border border-slate-200 p-10 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
                    <Loader2 className="w-5 h-5 animate-spin text-[#0A192F]" />
                    <span>Loading individual student activity from Supabase...</span>
                  </div>
                ) : studentActivity ? (
                  <>
                    {/* Individual Student Header Card */}
                    <div className="bg-gradient-to-br from-[#0A192F] to-[#112240] text-white rounded-2xl p-5 border border-[#1B3358] space-y-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h2 className="font-display text-lg font-bold text-white break-words">
                              {studentActivity.student.full_name}
                            </h2>
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                                studentActivity.student.is_active === 1
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : 'bg-red-500/20 text-red-300'
                              }`}
                            >
                              {studentActivity.student.is_active === 1 ? 'Active' : 'Suspended'}
                            </span>
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                                studentActivity.student.batch_unlocked === 1
                                  ? 'bg-amber-400 text-[#0A192F]'
                                  : 'bg-white/10 text-slate-300'
                              }`}
                            >
                              {studentActivity.student.batch_unlocked === 1 ? 'Batch Unlocked' : 'Batch Locked'}
                            </span>
                            {studentActivity.cloudSynced && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-400/20 text-amber-300">
                                Supabase Synced
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-300 mt-1 tabular-nums break-all">
                            {studentActivity.student.student_code} · +91 {studentActivity.student.mobile}
                            {studentActivity.student.email ? ` · ${studentActivity.student.email}` : ''}
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            {studentActivity.student.batch_name || 'Prime Study'} · Class {studentActivity.student.class_name} · Joined{' '}
                            {new Date(studentActivity.student.created_at).toLocaleDateString()}
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={busyId === studentActivity.student.id}
                          onClick={() => toggleStudentStatus(studentActivity.student)}
                          className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold border shrink-0 disabled:opacity-50 ${
                            studentActivity.student.is_active === 1
                              ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                              : 'bg-red-500/15 border-red-400/40 text-red-200'
                          }`}
                        >
                          {studentActivity.student.is_active === 1 ? 'Suspend Account' : 'Activate Account'}
                        </button>
                      </div>

                      {/* Individual Metrics for THIS Student Only */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        <div className="bg-white/10 rounded-xl p-3">
                          <div className="text-[11px] text-slate-300">Lectures Watched</div>
                          <div className="font-display text-lg font-bold text-white tabular-nums mt-0.5">
                            {studentActivity.watchedLectures.length}
                            <span className="text-xs font-normal text-amber-300 ml-1.5">
                              ({studentActivity.watchedLectures.filter((l) => l.completed).length} done)
                            </span>
                          </div>
                        </div>
                        <div className="bg-white/10 rounded-xl p-3">
                          <div className="text-[11px] text-slate-300">Tests Attempted</div>
                          <div className="font-display text-lg font-bold text-amber-400 tabular-nums mt-0.5">
                            {studentActivity.testAttempts.length}
                          </div>
                        </div>
                        <div className="bg-white/10 rounded-xl p-3">
                          <div className="text-[11px] text-slate-300">Average Test Score</div>
                          <div className="font-display text-lg font-bold text-white tabular-nums mt-0.5">
                            {studentActivity.student.avg_test_score_percent}%
                          </div>
                        </div>
                        <div className="bg-white/10 rounded-xl p-3">
                          <div className="text-[11px] text-slate-300">DPPs Completed</div>
                          <div className="font-display text-lg font-bold text-emerald-300 tabular-nums mt-0.5">
                            {studentActivity.completedDpps.length}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Section A: Lectures Watched */}
                    <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                      <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Video className="w-4 h-4 text-[#0A192F]" />
                          <h3 className="font-display text-sm font-bold text-[#0A192F]">
                            Lectures Watched ({studentActivity.watchedLectures.length})
                          </h3>
                        </div>
                      </div>
                      {studentActivity.watchedLectures.length === 0 ? (
                        <div className="p-6 text-center text-xs text-slate-500">
                          This student has not watched any lectures yet.
                        </div>
                      ) : (
                        <div className="divide-y divide-slate-100">
                          {studentActivity.watchedLectures.map((lec) => (
                            <div key={lec.material_id} className="p-4 space-y-2">
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="min-w-0 flex-1">
                                  <div className="text-[11px] font-semibold text-amber-700">
                                    {lec.subject} · Ch. {lec.chapter_number}
                                    {lec.teacher_name ? ` · ${lec.teacher_name}` : ''}
                                  </div>
                                  <div className="text-sm font-bold text-[#0A192F] break-words mt-0.5">
                                    {lec.title}
                                  </div>
                                </div>
                                <span
                                  className={`text-[11px] font-bold px-2.5 py-1 rounded-lg shrink-0 ${
                                    lec.completed
                                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                      : 'bg-amber-50 text-amber-800 border border-amber-200'
                                  }`}
                                >
                                  {lec.completed ? 'Completed' : `${lec.progress_percent}% Watched`}
                                </span>
                              </div>
                              <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${lec.completed ? 'bg-emerald-600' : 'bg-[#0A192F]'}`}
                                  style={{ width: `${lec.progress_percent}%` }}
                                />
                              </div>
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 tabular-nums">
                                <span>
                                  Watch time: {formatDurationLabel(lec.watched_seconds)}
                                  {lec.duration_seconds > 0 ? ` / ${formatDurationLabel(lec.duration_seconds)}` : ''}
                                </span>
                                <span>Last watched: {new Date(lec.last_accessed_at).toLocaleString()}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>

                    {/* Section B: Tests Attempted & Scores */}
                    <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                      <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex items-center gap-2">
                        <Award className="w-4 h-4 text-amber-600" />
                        <h3 className="font-display text-sm font-bold text-[#0A192F]">
                          Tests Attempted &amp; Scores ({studentActivity.testAttempts.length})
                        </h3>
                      </div>
                      {studentActivity.testAttempts.length === 0 ? (
                        <div className="p-6 text-center text-xs text-slate-500">
                          This student has not attempted any tests yet.
                        </div>
                      ) : (
                        <div className="divide-y divide-slate-100">
                          {studentActivity.testAttempts.map((att) => (
                            <div key={att.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                              <div className="min-w-0 flex-1">
                                <div className="text-[11px] font-semibold text-amber-700">{att.subject || 'Test'}</div>
                                <div className="text-sm font-bold text-[#0A192F] break-words mt-0.5">
                                  {att.test_title}
                                </div>
                                <div className="text-[11px] text-slate-500 mt-1 flex flex-wrap items-center gap-3 tabular-nums">
                                  <span>Correct: {att.correct_count}</span>
                                  <span>Wrong: {att.wrong_count}</span>
                                  <span className="inline-flex items-center gap-1">
                                    <Clock className="w-3 h-3" />
                                    {formatDurationLabel(att.time_taken_seconds)}
                                  </span>
                                  <span>{new Date(att.submitted_at).toLocaleString()}</span>
                                </div>
                              </div>
                              <div className="text-right shrink-0">
                                <div className="font-display text-base font-bold text-[#0A192F] tabular-nums">
                                  {att.score}/{att.total_marks}
                                </div>
                                <div
                                  className={`text-[11px] font-bold tabular-nums ${
                                    att.percentage >= 60 ? 'text-emerald-700' : 'text-amber-700'
                                  }`}
                                >
                                  {att.percentage}%
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>

                    {/* Section C: DPPs Completed */}
                    <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                      <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex items-center gap-2">
                        <CheckSquare className="w-4 h-4 text-emerald-700" />
                        <h3 className="font-display text-sm font-bold text-[#0A192F]">
                          DPPs Completed ({studentActivity.completedDpps.length})
                        </h3>
                      </div>
                      {studentActivity.completedDpps.length === 0 ? (
                        <div className="p-6 text-center text-xs text-slate-500">
                          This student has not marked any DPPs completed yet.
                        </div>
                      ) : (
                        <div className="divide-y divide-slate-100">
                          {studentActivity.completedDpps.map((dpp) => (
                            <div key={dpp.material_id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                              <div className="min-w-0 flex-1">
                                <div className="text-[11px] font-semibold text-emerald-700">
                                  {dpp.subject} · Ch. {dpp.chapter_number}
                                </div>
                                <div className="text-sm font-bold text-[#0A192F] break-words mt-0.5">
                                  {dpp.title}
                                </div>
                              </div>
                              <div className="text-[11px] text-slate-500 tabular-nums shrink-0">
                                Completed {new Date(dpp.completed_at).toLocaleDateString()}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  </>
                ) : null}
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <form onSubmit={searchStudents} className="flex flex-1 min-w-[240px] gap-2">
                    <div className="relative flex-1 min-w-0">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={searchQ}
                        onChange={(e) => setSearchQ(e.target.value)}
                        placeholder="Search by student name, mobile, or ID..."
                        className="w-full min-w-0 h-11 pl-10 pr-3 rounded-xl bg-white border border-slate-200 text-sm"
                      />
                    </div>
                    <button
                      type="submit"
                      className="px-4 sm:px-5 rounded-xl bg-[#0A192F] text-white text-xs font-semibold shrink-0"
                    >
                      Search
                    </button>
                  </form>

                  <button
                    type="button"
                    disabled={isSyncingStudents}
                    onClick={handleSyncStudentsCloud}
                    className="h-11 px-4 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold flex items-center gap-1.5 shrink-0 disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isSyncingStudents ? 'animate-spin' : ''}`} />
                    <span>{isSyncingStudents ? 'Syncing...' : 'Sync Cloud'}</span>
                  </button>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                  <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-display text-sm font-bold text-[#0A192F]">
                      Registered Students — Individual Activity ({students.length})
                    </span>
                    <span className="text-[11px] font-semibold text-slate-500">
                      {studentsCloudSynced ? 'Synced with Supabase' : 'Individual Student Records'}
                    </span>
                  </div>
                  {students.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">No students registered yet.</div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {students.map((s) => (
                        <div key={s.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-sm text-[#0A192F] break-words">{s.full_name}</span>
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                                  s.is_active === 1
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : 'bg-red-50 text-red-700'
                                }`}
                              >
                                {s.is_active === 1 ? 'Active' : 'Suspended'}
                              </span>
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                                  s.batch_unlocked === 1
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {s.batch_unlocked === 1 ? 'Unlocked' : 'Locked'}
                              </span>
                            </div>
                            <div className="text-xs text-slate-500 tabular-nums break-all">
                              {s.student_code} · +91 {s.mobile} {s.email ? `· ${s.email}` : ''}
                            </div>
                            <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] tabular-nums">
                              <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-medium">
                                Lectures Watched: {s.watched_lectures_count ?? s.completed_lectures} ({s.completed_lectures} done)
                              </span>
                              <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 font-medium">
                                Tests Attempted: {s.test_attempts_count} ({s.avg_test_score_percent ?? 0}% avg)
                              </span>
                              <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 font-medium">
                                DPPs Completed: {s.completed_dpps_count ?? 0}
                              </span>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => openStudentActivity(s.id)}
                              className="min-h-[38px] px-3.5 rounded-xl bg-[#0A192F] text-amber-400 text-xs font-semibold flex items-center gap-1.5"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>View Details &amp; Activity</span>
                            </button>
                            <button
                              type="button"
                              disabled={busyId === s.id}
                              onClick={() => toggleStudentStatus(s)}
                              className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold border disabled:opacity-50 ${
                                s.is_active === 1
                                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                  : 'bg-red-50 border-red-200 text-red-700'
                              }`}
                            >
                              {s.is_active === 1 ? 'Suspend' : 'Activate'}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {/* 2. COURSE MANAGEMENT */}
        {tab === 'course' && (
          <div className="grid lg:grid-cols-2 gap-6">
            <form onSubmit={handleSaveCourse} className="min-w-0 bg-white rounded-2xl border border-slate-200 p-4 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-base font-bold text-[#0A192F]">
                  {editingCourseId ? 'Edit Course' : 'Add New Course'}
                </h2>
                {editingCourseId && (
                  <button
                    type="button"
                    onClick={resetCourseForm}
                    className="text-xs font-semibold text-slate-500 hover:text-[#0A192F]"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Course / Batch Name</label>
                <input
                  type="text"
                  required
                  value={courseTitle}
                  onChange={(e) => setCourseTitle(e.target.value)}
                  placeholder="Enter course title"
                  className="w-full min-w-0 h-11 px-4 rounded-xl border border-slate-200 text-sm"
                />
              </div>
              <div className="grid sm:grid-cols-2 gap-4">
                <div className="min-w-0">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Class</label>
                  <input
                    type="text"
                    required
                    value={courseClass}
                    onChange={(e) => setCourseClass(e.target.value)}
                    placeholder="e.g., 10th"
                    className="w-full min-w-0 h-11 px-4 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Academic Session</label>
                  <input
                    type="text"
                    value={courseSession}
                    onChange={(e) => setCourseSession(e.target.value)}
                    placeholder="e.g., 2026-27 (optional)"
                    className="w-full min-w-0 h-11 px-4 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Course Description</label>
                <textarea
                  rows={3}
                  value={courseDesc}
                  onChange={(e) => setCourseDesc(e.target.value)}
                  placeholder="Describe the subjects and materials covered in this course..."
                  className="w-full min-w-0 p-3.5 rounded-xl border border-slate-200 text-sm"
                />
              </div>
              <div className="min-w-0">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Optional Course Banner Image
                </label>
                <input
                  key={bannerFileKey}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleBannerUpload}
                  className="w-full max-w-full text-xs text-slate-600 file:mr-2.5 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-[#0A192F] file:text-white file:text-xs file:font-semibold"
                />
              </div>
              <button
                type="submit"
                disabled={isSavingCourse}
                className="w-full h-11 rounded-xl bg-[#0A192F] text-amber-400 text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {isSavingCourse ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span>Saving Course...</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4 shrink-0" />
                    <span>{editingCourseId ? 'Save Course Changes' : 'Create Course'}</span>
                  </>
                )}
              </button>
            </form>

            <div className="min-w-0 bg-white rounded-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[600px]">
              <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 font-display text-sm font-bold text-[#0A192F]">
                Courses ({courses.length})
              </div>
              <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
                {courses.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No courses created yet. Use the form to add your first course.
                  </div>
                ) : (
                  courses.map((c) => (
                    <div key={c.id} className="p-4 flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="text-[11px] font-semibold text-amber-600 truncate">
                          Class {c.class_name}
                          {c.academic_session ? ` · Session ${c.academic_session}` : ''}
                        </div>
                        <div className="text-sm font-bold text-[#0A192F] break-words mt-0.5">{c.title}</div>
                        {c.description && (
                          <p className="text-xs text-slate-500 mt-1 line-clamp-2 break-words">{c.description}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleEditCourse(c)}
                          aria-label="Edit course"
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#0A192F] hover:bg-slate-100"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={busyId === c.id}
                          onClick={() => handleDeleteCourse(c.id)}
                          aria-label="Delete course"
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-red-600 hover:bg-red-50 disabled:opacity-50"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* 3. CONTENT MANAGEMENT */}
        {tab === 'content' && (
          <div className="grid lg:grid-cols-2 gap-6">
            <form onSubmit={handleSaveMaterial} noValidate className="min-w-0 bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3.5 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-base font-bold text-[#0A192F]">
                  {editingMaterialId ? 'Edit Study Content' : 'Add Study Content'}
                </h2>
                <div className="flex items-center gap-2">
                  {editingMaterialId && (
                    <button
                      type="button"
                      onClick={resetMaterialForm}
                      className="text-xs font-semibold text-slate-500 hover:text-[#0A192F]"
                    >
                      Cancel Edit
                    </button>
                  )}
                  <span className="text-[11px] font-medium text-slate-500">
                    {matCategory === 'lectures' ? 'Video Lecture' : 'Library Material'}
                  </span>
                </div>
              </div>

              {materialError && (
                <div className="rounded-xl bg-red-50 border border-red-200 p-3.5 flex items-start gap-2.5 text-red-800 text-xs">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-red-900">Publishing Failed</p>
                    <p className="mt-0.5 text-red-700 break-words leading-relaxed">{materialError}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMaterialError(null)}
                    className="text-red-400 hover:text-red-700 p-0.5 rounded transition-colors"
                    aria-label="Dismiss error"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {materialSuccess && (
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5 flex items-start gap-2.5 text-emerald-800 text-xs">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-emerald-900">Synced to Supabase Cloud!</p>
                    <p className="mt-0.5 text-emerald-700 break-words leading-relaxed">{materialSuccess}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMaterialSuccess(null)}
                    className="text-emerald-500 hover:text-emerald-800 p-0.5 rounded transition-colors"
                    aria-label="Dismiss success message"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {courses.length > 0 && (
                <div className="min-w-0">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Target Course / Batch</label>
                  <select
                    value={matCourseId}
                    onChange={(e) => {
                      setMatCourseId(e.target.value);
                      setValidationErrors((prev) => ({ ...prev, course: '' }));
                    }}
                    className="w-full min-w-0 h-11 px-3 rounded-xl border border-slate-200 text-sm bg-white"
                  >
                    <option value="">All Courses / General Library</option>
                    {courses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid sm:grid-cols-2 gap-3">
                <div className="min-w-0">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Content Category *</label>
                  <select
                    value={matCategory}
                    onChange={(e) => {
                      setMatCategory(e.target.value as MaterialCategory);
                      setValidationErrors({});
                    }}
                    className="w-full min-w-0 h-11 px-3 rounded-xl border border-slate-200 text-sm bg-white font-medium"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Subject / Batch *
                  </label>
                  <input
                    type="text"
                    value={matSubject}
                    onChange={(e) => {
                      setMatSubject(e.target.value);
                      if (validationErrors.subject) {
                        setValidationErrors((prev) => ({ ...prev, subject: '' }));
                      }
                    }}
                    placeholder="e.g. Science, Mathematics, English"
                    className={`w-full min-w-0 h-11 px-3.5 rounded-xl border text-sm transition-colors ${
                      validationErrors.subject
                        ? 'border-red-500 bg-red-50/20 ring-1 ring-red-400 focus:outline-none'
                        : 'border-slate-200 focus:border-[#0A192F]'
                    }`}
                  />
                  {validationErrors.subject && (
                    <p className="text-[11px] text-red-600 font-medium mt-1">{validationErrors.subject}</p>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Resource Title *</label>
                <input
                  type="text"
                  value={matTitle}
                  onChange={(e) => {
                    setMatTitle(e.target.value);
                    if (validationErrors.title) {
                      setValidationErrors((prev) => ({ ...prev, title: '' }));
                    }
                  }}
                  placeholder="e.g. Chapter 1: Chemical Reactions and Equations (Full Lecture)"
                  className={`w-full min-w-0 h-11 px-4 rounded-xl border text-sm transition-colors ${
                    validationErrors.title
                      ? 'border-red-500 bg-red-50/20 ring-1 ring-red-400 focus:outline-none'
                      : 'border-slate-200 focus:border-[#0A192F]'
                  }`}
                />
                {validationErrors.title && (
                  <p className="text-[11px] text-red-600 font-medium mt-1">{validationErrors.title}</p>
                )}
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Educator Name (Optional)</label>
                  <input
                    type="text"
                    value={matTeacher}
                    onChange={(e) => setMatTeacher(e.target.value)}
                    placeholder="e.g. Abhishek Sir"
                    className="w-full min-w-0 h-11 px-4 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Chapter #</label>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={matChapter}
                    onChange={(e) => setMatChapter(Number(e.target.value))}
                    placeholder="Chapter #"
                    className="w-full min-w-0 h-11 px-4 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
              </div>

              {matCategory === 'lectures' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Lecture Duration in Minutes (Optional)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={600}
                    value={matDurationMins}
                    onChange={(e) => setMatDurationMins(e.target.value)}
                    placeholder="e.g. 45"
                    className="w-full min-w-0 h-11 px-4 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Description (Optional)</label>
                <textarea
                  rows={2}
                  value={matDesc}
                  onChange={(e) => setMatDesc(e.target.value)}
                  placeholder="Key concepts, syllabus topics covered, or notes..."
                  className="w-full min-w-0 p-3 rounded-xl border border-slate-200 text-sm"
                />
              </div>

              {matCategory === 'lectures' ? (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Video URL {uploadedBase64 ? '(Optional when file uploaded)' : '*'}
                  </label>
                  <input
                    type="text"
                    value={matVideoUrl}
                    onChange={(e) => {
                      setMatVideoUrl(e.target.value);
                      if (validationErrors.videoUrl) {
                        setValidationErrors((prev) => ({ ...prev, videoUrl: '' }));
                      }
                    }}
                    placeholder="HLS (.m3u8), YouTube, Google Drive, MP4, WebM, or direct link"
                    className={`w-full min-w-0 h-11 px-4 rounded-xl border text-sm transition-colors ${
                      validationErrors.videoUrl
                        ? 'border-red-500 bg-red-50/20 ring-1 ring-red-400 focus:outline-none'
                        : 'border-slate-200 focus:border-[#0A192F]'
                    }`}
                  />
                  {validationErrors.videoUrl && (
                    <p className="text-[11px] text-red-600 font-medium mt-1">{validationErrors.videoUrl}</p>
                  )}
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    PDF / Resource URL {uploadedBase64 || matContentBody.trim() ? '(Optional)' : '*'}
                  </label>
                  <input
                    type="text"
                    value={matFileUrl}
                    onChange={(e) => {
                      setMatFileUrl(e.target.value);
                      if (validationErrors.fileUrl) {
                        setValidationErrors((prev) => ({ ...prev, fileUrl: '' }));
                      }
                    }}
                    placeholder="Direct PDF URL or leave blank to auto-generate PDF from text below"
                    className={`w-full min-w-0 h-11 px-4 rounded-xl border text-sm transition-colors ${
                      validationErrors.fileUrl
                        ? 'border-red-500 bg-red-50/20 ring-1 ring-red-400 focus:outline-none'
                        : 'border-slate-200 focus:border-[#0A192F]'
                    }`}
                  />
                  {validationErrors.fileUrl && (
                    <p className="text-[11px] text-red-600 font-medium mt-1">{validationErrors.fileUrl}</p>
                  )}
                </div>
              )}

              <div className="min-w-0">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Optional File Upload (PDF or Video: MP4, WebM, MOV, M4V)
                </label>
                <input
                  key={`file-${contentFileKey}`}
                  type="file"
                  accept="application/pdf,video/mp4,video/webm,video/quicktime,video/x-m4v,video/ogg,.mp4,.webm,.mov,.m4v,.ogg"
                  onChange={(e) => {
                    handleFileUpload(e);
                    if (validationErrors.videoUrl || validationErrors.fileUrl) {
                      setValidationErrors((prev) => ({ ...prev, videoUrl: '', fileUrl: '' }));
                    }
                  }}
                  className="w-full max-w-full text-xs text-slate-600 file:mr-2.5 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-[#0A192F] file:text-white file:text-xs file:font-semibold"
                />
              </div>

              {matCategory === 'lectures' && (
                <div className="min-w-0">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Optional Video Thumbnail
                  </label>
                  <input
                    key={`thumb-${contentFileKey}`}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleThumbnailUpload}
                    className="w-full max-w-full text-xs text-slate-600 file:mr-2.5 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-[#0A192F] file:text-white file:text-xs file:font-semibold"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Lesson Notes &amp; Study Points (Optional)
                </label>
                <textarea
                  rows={3}
                  value={matContentBody}
                  onChange={(e) => {
                    setMatContentBody(e.target.value);
                    if (validationErrors.fileUrl) {
                      setValidationErrors((prev) => ({ ...prev, fileUrl: '' }));
                    }
                  }}
                  placeholder="Summary points, key formulas, or complete study text..."
                  className="w-full min-w-0 p-3 rounded-xl border border-slate-200 text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={isPublishingMaterial}
                className={`w-full h-11 rounded-xl bg-[#0A192F] text-amber-400 text-sm font-semibold flex items-center justify-center gap-2 transition-all shadow-sm ${
                  isPublishingMaterial
                    ? 'opacity-80 cursor-not-allowed'
                    : 'hover:bg-[#0d223f] active:scale-[0.99]'
                }`}
              >
                {isPublishingMaterial ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-amber-400 shrink-0" />
                    <span>
                      {editingMaterialId ? 'Saving' : 'Publishing'} {matCategory === 'lectures' ? 'Lecture' : 'Material'}...
                    </span>
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4 shrink-0" />
                    <span>{editingMaterialId ? 'Save Material Changes' : 'Publish Material'}</span>
                  </>
                )}
              </button>
            </form>

            {/* Real-time Cloud Materials List */}
            <div className="min-w-0 bg-white rounded-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[680px] shadow-sm">
              <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 font-display text-sm font-bold text-[#0A192F] flex items-center justify-between">
                <span>Library Materials ({materials.length})</span>
                <span className="text-xs font-normal text-slate-500">Cloud synced</span>
              </div>
              <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
                {materials.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No study materials uploaded yet. Use the form to publish lectures, notes, DPPs, or e-books.
                  </div>
                ) : (
                  materials.map((m) => (
                    <div key={m.id} className="p-3.5 flex items-center justify-between gap-2 hover:bg-slate-50/60 transition-colors">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 uppercase tracking-wider">
                            {m.category.replace(/_/g, ' ')}
                          </span>
                          <span className="text-[11px] font-semibold text-slate-500 truncate">
                            {m.subject}
                            {m.teacher_name ? ` · ${m.teacher_name}` : ''}
                          </span>
                        </div>
                        <div className="text-xs font-bold text-[#0A192F] truncate mt-1">{m.title}</div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleEditMaterial(m)}
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#0A192F] hover:bg-slate-100 transition-colors"
                          title="Edit material"
                          aria-label={`Edit ${m.title}`}
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={busyId === m.id}
                          onClick={() => handleDeleteMaterial(m.id)}
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-red-600 hover:bg-red-50 transition-colors disabled:opacity-50"
                          title="Delete material"
                          aria-label={`Delete ${m.title}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* 4. TEST MANAGEMENT */}
        {tab === 'tests' && (
          <div className="space-y-6">
            <div className="grid lg:grid-cols-2 gap-6">
              <form onSubmit={handleSaveTest} className="min-w-0 bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-base font-bold text-[#0A192F]">
                    {editingTestId ? 'Edit Test' : 'Create New Test'}
                  </h2>
                  {editingTestId && (
                    <button
                      type="button"
                      onClick={resetTestForm}
                      className="text-xs font-semibold text-slate-500 hover:text-[#0A192F]"
                    >
                      Cancel Edit
                    </button>
                  )}
                </div>
                {courses.length > 0 && (
                  <select
                    value={testCourseId}
                    onChange={(e) => setTestCourseId(e.target.value)}
                    className="w-full min-w-0 h-11 px-3 rounded-xl border border-slate-200 text-sm bg-white"
                  >
                    <option value="">All Courses / General Tests</option>
                    {courses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                )}
                <input
                  type="text"
                  required
                  value={testTitle}
                  onChange={(e) => setTestTitle(e.target.value)}
                  placeholder="Test Title"
                  className="w-full min-w-0 h-11 px-4 rounded-xl border border-slate-200 text-sm"
                />
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    required
                    value={testSubject}
                    onChange={(e) => setTestSubject(e.target.value)}
                    placeholder="Subject"
                    className="w-full min-w-0 h-11 px-3 rounded-xl border border-slate-200 text-sm"
                  />
                  <input
                    type="number"
                    min={5}
                    value={testDuration}
                    onChange={(e) => setTestDuration(Number(e.target.value))}
                    placeholder="Mins"
                    className="w-full min-w-0 h-11 px-3 rounded-xl border border-slate-200 text-sm"
                  />
                  <input
                    type="date"
                    value={testDate}
                    onChange={(e) => setTestDate(e.target.value)}
                    className="w-full min-w-0 h-11 px-3 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
                <input
                  type="text"
                  value={testDesc}
                  onChange={(e) => setTestDesc(e.target.value)}
                  placeholder="Instructions / Description (optional)"
                  className="w-full min-w-0 h-11 px-4 rounded-xl border border-slate-200 text-sm"
                />

                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                  <div className="text-xs font-bold text-[#0A192F]">
                    Questions ({draftQuestions.length} added)
                  </div>
                  {draftQuestions.length > 0 && (
                    <div className="space-y-1.5 max-h-40 overflow-y-auto">
                      {draftQuestions.map((dq, idx) => (
                        <div key={dq.id || idx} className="flex items-center justify-between gap-2 bg-white px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs">
                          <span className="truncate flex-1 font-medium text-[#0A192F]">
                            Q{idx + 1}. {dq.question} ({dq.marks}m)
                          </span>
                          <button
                            type="button"
                            onClick={() => setDraftQuestions((prev) => prev.filter((_, i) => i !== idx))}
                            className="text-red-500 hover:text-red-700 p-0.5 shrink-0"
                            aria-label={`Remove question ${idx + 1}`}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  <input
                    type="text"
                    value={qText}
                    onChange={(e) => setQText(e.target.value)}
                    placeholder="Question prompt"
                    className="w-full min-w-0 h-10 px-3 rounded-lg border border-slate-200 text-xs bg-white"
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={qOpt1}
                      onChange={(e) => setQOpt1(e.target.value)}
                      placeholder="Option A"
                      className="w-full min-w-0 h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white"
                    />
                    <input
                      type="text"
                      value={qOpt2}
                      onChange={(e) => setQOpt2(e.target.value)}
                      placeholder="Option B"
                      className="w-full min-w-0 h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white"
                    />
                    <input
                      type="text"
                      value={qOpt3}
                      onChange={(e) => setQOpt3(e.target.value)}
                      placeholder="Option C (optional)"
                      className="w-full min-w-0 h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white"
                    />
                    <input
                      type="text"
                      value={qOpt4}
                      onChange={(e) => setQOpt4(e.target.value)}
                      placeholder="Option D (optional)"
                      className="w-full min-w-0 h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={qCorrect}
                      onChange={(e) => setQCorrect(Number(e.target.value))}
                      className="min-w-0 flex-1 h-9 px-2 rounded-lg border border-slate-200 text-xs bg-white"
                    >
                      <option value={0}>Correct: Option A</option>
                      <option value={1}>Correct: Option B</option>
                      <option value={2}>Correct: Option C</option>
                      <option value={3}>Correct: Option D</option>
                    </select>
                    <input
                      type="number"
                      min={1}
                      max={10}
                      value={qMarks}
                      onChange={(e) => setQMarks(Number(e.target.value))}
                      className="w-16 sm:w-20 h-9 px-2 rounded-lg border border-slate-200 text-xs bg-white shrink-0"
                    />
                    <button
                      type="button"
                      onClick={addDraftQuestion}
                      className="px-3 h-9 rounded-lg bg-[#0A192F] text-white text-xs font-semibold shrink-0"
                    >
                      Add Q
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={draftQuestions.length === 0 || isSavingTest}
                  className="w-full h-11 rounded-xl bg-[#0A192F] text-amber-400 text-sm font-semibold disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  {isSavingTest && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
                  <span>
                    {editingTestId
                      ? `Save Test Changes (${draftQuestions.length} Questions)`
                      : `Publish Test (${draftQuestions.length} Questions)`}
                  </span>
                </button>
              </form>

              <div className="min-w-0 space-y-4">
                <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5">
                  <h3 className="font-display text-sm font-bold text-[#0A192F]">Published Tests ({tests.length})</h3>
                  {tests.length === 0 ? (
                    <p className="text-xs text-slate-500 py-4 text-center">No tests created yet.</p>
                  ) : (
                    tests.map((t) => (
                      <div key={t.id} className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50">
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-[#0A192F] truncate">{t.title}</div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {t.subject} · {t.total_marks} Marks
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={busyId === t.id}
                            onClick={() => handleEditTest(t)}
                            aria-label={`Edit ${t.title}`}
                            className="text-[#0A192F] p-1.5 rounded-lg hover:bg-slate-200/60 shrink-0 disabled:opacity-50"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            disabled={busyId === t.id}
                            onClick={() => handleDeleteTest(t.id)}
                            aria-label={`Delete ${t.title}`}
                            className="text-red-600 p-1.5 rounded-lg hover:bg-red-50 shrink-0 disabled:opacity-50"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5">
                  <h3 className="font-display text-sm font-bold text-[#0A192F]">Student Test Results</h3>
                  {testResults.length === 0 ? (
                    <p className="text-xs text-slate-500">No student test submissions yet.</p>
                  ) : (
                    <div className="space-y-2 max-h-64 overflow-y-auto">
                      {testResults.map((r) => (
                        <div key={r.id} className="p-2.5 rounded-xl bg-slate-50 flex items-center justify-between gap-2 text-xs">
                          <div className="min-w-0 flex-1">
                            <div className="font-semibold text-[#0A192F] truncate">{r.full_name}</div>
                            <div className="text-slate-500 truncate">{r.test_title}</div>
                          </div>
                          <div className="font-mono font-bold text-[#0A192F] tabular-nums shrink-0">
                            {r.score}/{r.total_marks}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 5. LIVE CLASS MANAGEMENT */}
        {tab === 'live' && (
          <div className="grid lg:grid-cols-2 gap-6">
            <form onSubmit={handleSaveLiveClass} className="min-w-0 bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-base font-bold text-[#0A192F]">
                  {editingLiveId ? 'Edit Live Class' : 'Create / Schedule Live Class'}
                </h2>
                {editingLiveId && (
                  <button
                    type="button"
                    onClick={resetLiveForm}
                    className="text-xs font-semibold text-slate-500 hover:text-[#0A192F]"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>
              {courses.length > 0 && (
                <select
                  value={lcCourseId}
                  onChange={(e) => setLcCourseId(e.target.value)}
                  className="w-full min-w-0 h-11 px-3 rounded-xl border border-slate-200 text-sm bg-white"
                >
                  <option value="">All Courses / General Live Classes</option>
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
              )}
              <input
                type="text"
                required
                value={lcTitle}
                onChange={(e) => setLcTitle(e.target.value)}
                placeholder="Live Class Title"
                className="w-full min-w-0 h-11 px-4 rounded-xl border border-slate-200 text-sm"
              />
              <div className="grid sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  value={lcSubject}
                  onChange={(e) => setLcSubject(e.target.value)}
                  placeholder="Subject"
                  className="w-full min-w-0 h-11 px-4 rounded-xl border border-slate-200 text-sm"
                />
                <input
                  type="text"
                  value={lcTeacher}
                  onChange={(e) => setLcTeacher(e.target.value)}
                  placeholder="Educator Name (optional)"
                  className="w-full min-w-0 h-11 px-4 rounded-xl border border-slate-200 text-sm"
                />
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="min-w-0">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">Start Date &amp; Time</label>
                  <input
                    type="datetime-local"
                    required
                    value={lcStart}
                    onChange={(e) => setLcStart(e.target.value)}
                    className="w-full min-w-0 max-w-full h-11 px-3 rounded-xl border border-slate-200 text-xs"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">End Date &amp; Time</label>
                  <input
                    type="datetime-local"
                    required
                    value={lcEnd}
                    onChange={(e) => setLcEnd(e.target.value)}
                    className="w-full min-w-0 max-w-full h-11 px-3 rounded-xl border border-slate-200 text-xs"
                  />
                </div>
              </div>
              <input
                type="url"
                value={lcMeetingUrl}
                onChange={(e) => setLcMeetingUrl(e.target.value)}
                placeholder="Live Stream / HLS (.m3u8) / YouTube / Meeting Link (optional)"
                className="w-full min-w-0 h-11 px-4 rounded-xl border border-slate-200 text-sm"
              />
              <select
                value={lcStatus}
                onChange={(e) => setLcStatus(e.target.value as typeof lcStatus)}
                className="w-full min-w-0 h-11 px-3 rounded-xl border border-slate-200 text-sm bg-white"
              >
                <option value="auto">Auto Status by Schedule</option>
                <option value="live">Start Immediately (Live)</option>
                <option value="upcoming">Upcoming</option>
                <option value="completed">Completed</option>
              </select>
              <button
                type="submit"
                disabled={isSavingLive}
                className="w-full h-11 rounded-xl bg-[#0A192F] text-amber-400 text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {isSavingLive && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
                <span>{editingLiveId ? 'Save Live Class Changes' : 'Save Live Class'}</span>
              </button>
            </form>

            <div className="min-w-0 bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-[#0A192F]">
                Scheduled &amp; Live Classes ({liveClasses.length})
              </h3>
              {liveClasses.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">No live classes scheduled yet.</div>
              ) : (
                <div className="space-y-3 max-h-[560px] overflow-y-auto">
                  {liveClasses.map((lc) => (
                    <div key={lc.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="text-[11px] font-bold text-amber-600 truncate">
                            {lc.effective_status.toUpperCase()} · {lc.subject}
                          </div>
                          <div className="text-sm font-semibold text-[#0A192F] break-words">{lc.title}</div>
                          {lc.teacher_name && <div className="text-xs text-slate-500 truncate">{lc.teacher_name}</div>}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleEditLiveClass(lc)}
                            aria-label={`Edit ${lc.title}`}
                            className="text-[#0A192F] p-1 rounded hover:bg-slate-200/70 shrink-0"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            disabled={busyId === lc.id}
                            onClick={() => handleDeleteLiveClass(lc.id)}
                            aria-label={`Delete ${lc.title}`}
                            className="text-red-600 p-1 rounded hover:bg-red-50 shrink-0 disabled:opacity-50"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={busyId === lc.id}
                          onClick={() => updateLiveClassStatus(lc.id, 'live')}
                          className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold disabled:opacity-50"
                        >
                          Go Live Now
                        </button>
                        <button
                          type="button"
                          disabled={busyId === lc.id}
                          onClick={() => updateLiveClassStatus(lc.id, 'completed')}
                          className="px-3 py-1.5 rounded-lg bg-[#0A192F] text-white text-xs font-semibold disabled:opacity-50"
                        >
                          Mark Completed
                        </button>
                        <button
                          type="button"
                          disabled={busyId === lc.id}
                          onClick={() => updateLiveClassStatus(lc.id, 'auto')}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold disabled:opacity-50"
                        >
                          Auto Schedule
                        </button>
                      </div>

                      <div className="flex flex-wrap sm:flex-nowrap gap-2">
                        <input
                          type="text"
                          value={recordingInput[lc.id] ?? lc.recording_url}
                          onChange={(e) => setRecordingInput((p) => ({ ...p, [lc.id]: e.target.value }))}
                          placeholder="YouTube, Google Drive, .m3u8/.mp4/.webm, or website link..."
                          className="flex-1 min-w-0 h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white"
                        />
                        <button
                          type="button"
                          disabled={busyId === lc.id}
                          onClick={() =>
                            updateLiveClassStatus(lc.id, lc.status_override, recordingInput[lc.id] ?? lc.recording_url)
                          }
                          className="px-3 h-9 rounded-lg bg-amber-400 text-[#0A192F] text-xs font-bold shrink-0 disabled:opacity-50"
                        >
                          Save Rec
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* 6. NOTIFICATIONS MANAGEMENT */}
        {tab === 'notifications' && (
          <div className="grid lg:grid-cols-2 gap-6">
            <form onSubmit={handleSendNotification} className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4">
              <h2 className="font-display text-base font-bold text-[#0A192F]">Send Notification to All Students</h2>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Notification Type</label>
                  <select
                    value={notifType}
                    onChange={(e) => setNotifType(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm bg-white"
                  >
                    <option value="announcement">General Announcement</option>
                    <option value="new_lecture">New Lecture Notification</option>
                    <option value="new_dpp">DPP Notification</option>
                    <option value="new_test">Test Notification</option>
                    <option value="live_upcoming">Live Class Reminder</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Open Screen on Tap</label>
                  <select
                    value={notifTarget}
                    onChange={(e) => setNotifTarget(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm bg-white"
                  >
                    <option value="home">Home Dashboard</option>
                    <option value="live_classes">Live Classes</option>
                    <option value="tests">Tests</option>
                    <option value="course_dashboard">Course Dashboard</option>
                  </select>
                </div>
              </div>
              <input
                type="text"
                required
                value={notifTitle}
                onChange={(e) => setNotifTitle(e.target.value)}
                placeholder="Notification Headline"
                className="w-full h-11 px-4 rounded-xl border border-slate-200 text-sm"
              />
              <textarea
                rows={3}
                required
                value={notifMessage}
                onChange={(e) => setNotifMessage(e.target.value)}
                placeholder="Notification details..."
                className="w-full p-4 rounded-xl border border-slate-200 text-sm"
              />
              <button
                type="submit"
                disabled={isSendingNotif}
                className="min-h-[44px] px-6 rounded-xl bg-[#0A192F] text-amber-400 text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {isSendingNotif && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
                <span>Broadcast Notification</span>
              </button>
            </form>

            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[520px]">
              <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 font-display text-sm font-bold text-[#0A192F]">
                Broadcast Notifications ({notifications.length})
              </div>
              <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
                {notifications.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">No broadcast notifications sent yet.</div>
                ) : (
                  notifications.map((n) => (
                    <div key={n.id} className="p-4 flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-amber-700">{n.type}</div>
                        <div className="text-xs font-bold text-[#0A192F] mt-0.5 break-words">{n.title}</div>
                        <p className="text-xs text-slate-500 mt-1 break-words">{n.message}</p>
                      </div>
                      <button
                        type="button"
                        disabled={busyId === n.id}
                        onClick={() => handleDeleteNotification(n.id)}
                        aria-label={`Delete ${n.title}`}
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-red-600 hover:bg-red-50 shrink-0 disabled:opacity-50"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};
