import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Bell,
  BookOpen,
  CheckCircle2,
  ClipboardList,
  Edit3,
  FileText,
  Loader2,
  Plus,
  Radio,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { AdminTab, Course, LiveClassItem, MaterialCategory, StudyMaterial, TestSummary } from '../types';

interface AdminPanelProps {
  courses: Course[];
  initialTab?: AdminTab;
  onBack: () => void;
  onDataChanged: () => void;
}

interface AdminStudent {
  id: string;
  student_code: string;
  full_name: string;
  mobile: string;
  email: string;
  class_name: string;
  batch_name: string;
  is_active: number;
  created_at: string;
  completed_lectures: number;
  test_attempts_count: number;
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

  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  // Students state
  const [students, setStudents] = useState<AdminStudent[]>([]);
  const [searchQ, setSearchQ] = useState('');

  // Course management state (create & edit)
  const [editingCourseId, setEditingCourseId] = useState<string | null>(null);
  const [courseTitle, setCourseTitle] = useState('');
  const [courseClass, setCourseClass] = useState('10th');
  const [courseSession, setCourseSession] = useState('');
  const [courseDesc, setCourseDesc] = useState('');
  const [courseBannerBase64, setCourseBannerBase64] = useState('');
  const [bannerFileKey, setBannerFileKey] = useState(0);

  // Content upload state
  const [materials, setMaterials] = useState<StudyMaterial[]>([]);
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

  // Tests state
  const [tests, setTests] = useState<TestSummary[]>([]);
  const [testResults, setTestResults] = useState<AdminTestResult[]>([]);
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
  const [draftQuestions, setDraftQuestions] = useState<
    Array<{ question: string; options: string[]; correctIndex: number; marks: number; explanation: string }>
  >([]);

  // Live classes state
  const [liveClasses, setLiveClasses] = useState<LiveClassItem[]>([]);
  const [lcCourseId, setLcCourseId] = useState('');
  const [lcTitle, setLcTitle] = useState('');
  const [lcSubject, setLcSubject] = useState('');
  const [lcTeacher, setLcTeacher] = useState('');
  const [lcStart, setLcStart] = useState('');
  const [lcEnd, setLcEnd] = useState('');
  const [lcMeetingUrl, setLcMeetingUrl] = useState('');
  const [lcStatus, setLcStatus] = useState<'auto' | 'live' | 'upcoming' | 'completed'>('upcoming');
  const [recordingInput, setRecordingInput] = useState<Record<string, string>>({});

  // Notifications state
  const [notifType, setNotifType] = useState('announcement');
  const [notifTitle, setNotifTitle] = useState('');
  const [notifMessage, setNotifMessage] = useState('');
  const [notifTarget, setNotifTarget] = useState('home');

  const loadAll = async () => {
    try {
      const [ov, st, mats, tsts, res, lcs] = await Promise.all([
        apiRequest<typeof overview>('/api/admin/overview'),
        apiRequest<{ students: AdminStudent[] }>(`/api/admin/students?q=${encodeURIComponent(searchQ)}`),
        apiRequest<{ materials: StudyMaterial[] }>('/api/materials'),
        apiRequest<{ tests: TestSummary[] }>('/api/tests'),
        apiRequest<{ results: AdminTestResult[] }>('/api/admin/test-results'),
        apiRequest<{ classes: LiveClassItem[] }>('/api/live-classes'),
      ]);
      setOverview(ov);
      setStudents(st.students);
      setMaterials(mats.materials);
      setTests(tsts.tests);
      setTestResults(res.results);
      setLiveClasses(lcs.classes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin data.');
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
    const st = await apiRequest<{ students: AdminStudent[] }>(
      `/api/admin/students?q=${encodeURIComponent(searchQ)}`
    );
    setStudents(st.students);
  };

  const toggleStudentStatus = async (s: AdminStudent) => {
    await apiRequest(`/api/admin/students/${s.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: s.is_active !== 1 }),
    });
    loadAll();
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
        setFeedback('Course updated successfully.');
      } else {
        await apiRequest('/api/admin/courses', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setFeedback('Course created and published.');
      }
      resetCourseForm();
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save course.');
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
    await apiRequest(`/api/admin/courses/${id}`, { method: 'DELETE' });
    if (editingCourseId === id) resetCourseForm();
    setFeedback('Course removed.');
    await loadAll();
    onDataChanged();
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    if (f.size > 35 * 1024 * 1024) {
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
      setError('Thumbnail image must be under 5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setUploadedThumbBase64(reader.result);
    };
    reader.readAsDataURL(f);
  };

  const handleCreateMaterial = async (e: React.FormEvent) => {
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
        errors.videoUrl = 'Please provide a Video URL (YouTube, Drive, MP4, etc.) or upload a video file.';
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

      const res = await apiRequest<{ success: boolean; id: string; material?: StudyMaterial }>('/api/admin/materials', {
        method: 'POST',
        body: JSON.stringify({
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
          uploadedFileBase64: uploadedBase64,
          uploadedThumbnailBase64: uploadedThumbBase64,
        }),
      });

      // Immediate state refresh so the new item renders right away without full reload
      if (res.material) {
        setMaterials((prev) => [res.material!, ...prev.filter((m) => m.id !== res.material!.id)]);
      }

      const itemTypeLabel = matCategory === 'lectures' ? 'Lecture' : 'Study material';
      const successText = `${itemTypeLabel} "${trimmedTitle}" published successfully and is now active.`;
      setMaterialSuccess(successText);
      setFeedback(successText);

      // Reset form fields
      setMatTitle('');
      setMatDesc('');
      setMatDurationMins('');
      setMatVideoUrl('');
      setMatFileUrl('');
      setMatContentBody('');
      setUploadedBase64('');
      setUploadedThumbBase64('');
      setContentFileKey((k) => k + 1);

      // Refresh data across the application
      await loadAll();
      onDataChanged();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload failed. Please check your connection and try again.';
      setMaterialError(msg);
      setError(msg);
    } finally {
      setIsPublishingMaterial(false);
    }
  };

  const handleDeleteMaterial = async (id: string) => {
    await apiRequest(`/api/admin/materials/${id}`, { method: 'DELETE' });
    await loadAll();
    onDataChanged();
  };

  const addDraftQuestion = () => {
    const options = [qOpt1, qOpt2, qOpt3, qOpt4].map((o) => o.trim()).filter(Boolean);
    if (!qText.trim() || options.length < 2) return;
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

  const handleCreateTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      await apiRequest('/api/admin/tests', {
        method: 'POST',
        body: JSON.stringify({
          courseId: testCourseId,
          title: testTitle,
          subject: testSubject,
          description: testDesc,
          durationMinutes: testDuration,
          scheduledDate: testDate,
          questions: draftQuestions,
        }),
      });
      setTestTitle('');
      setTestDesc('');
      setDraftQuestions([]);
      setFeedback('Test published to Tests.');
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create test.');
    }
  };

  const handleCreateLiveClass = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      const startIso = lcStart ? new Date(lcStart).toISOString() : new Date(Date.now() + 3600 * 1000).toISOString();
      const endIso = lcEnd ? new Date(lcEnd).toISOString() : new Date(Date.now() + 7200 * 1000).toISOString();
      await apiRequest('/api/admin/live-classes', {
        method: 'POST',
        body: JSON.stringify({
          courseId: lcCourseId,
          title: lcTitle,
          subject: lcSubject,
          teacherName: lcTeacher,
          scheduledStart: startIso,
          scheduledEnd: endIso,
          meetingUrl: lcMeetingUrl,
          statusOverride: lcStatus,
        }),
      });
      setLcTitle('');
      setLcTeacher('');
      setLcMeetingUrl('');
      setFeedback('Live class scheduled.');
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create live class.');
    }
  };

  const updateLiveClassStatus = async (id: string, statusOverride: string, recordingUrl?: string) => {
    await apiRequest(`/api/admin/live-classes/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ statusOverride, ...(recordingUrl !== undefined ? { recordingUrl } : {}) }),
    });
    await loadAll();
    onDataChanged();
  };

  const handleSendNotification = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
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
      setFeedback('Notification broadcast sent to all students.');
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send notification.');
    }
  };

  const navTabs: Array<{ id: AdminTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'content', label: 'Add Content', icon: FileText },
    { id: 'course', label: 'Courses', icon: BookOpen },
    { id: 'tests', label: 'Tests', icon: ClipboardList },
    { id: 'live', label: 'Live Classes', icon: Radio },
    { id: 'notifications', label: 'Notifications', icon: Bell },
    { id: 'students', label: 'Students', icon: Users },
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
                ABHAY BATCH Admin Panel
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
        {error && (
          <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs font-medium text-red-700 break-words">
            {error}
          </div>
        )}
        {feedback && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-xs font-medium text-emerald-800 break-words">
            {feedback}
          </div>
        )}

        {/* 1. STUDENT MANAGEMENT */}
        {tab === 'students' && (
          <div className="space-y-4">
            <form onSubmit={searchStudents} className="flex gap-2">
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
              <button type="submit" className="px-4 sm:px-5 rounded-xl bg-[#0A192F] text-white text-xs font-semibold shrink-0">
                Search
              </button>
            </form>

            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 font-display text-sm font-bold text-[#0A192F]">
                Registered Students ({students.length})
              </div>
              {students.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">No students registered yet.</div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {students.map((s) => (
                    <div key={s.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-sm text-[#0A192F] break-words">{s.full_name}</div>
                        <div className="text-xs text-slate-500 tabular-nums break-all">
                          {s.student_code} · +91 {s.mobile} {s.email ? `· ${s.email}` : ''}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                          Lectures Completed: {s.completed_lectures} · Tests Attempted: {s.test_attempts_count}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleStudentStatus(s)}
                        className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold border shrink-0 ${
                          s.is_active === 1
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                            : 'bg-red-50 border-red-200 text-red-700'
                        }`}
                      >
                        {s.is_active === 1 ? 'Active (Suspend)' : 'Suspended (Activate)'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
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
                className="w-full h-11 rounded-xl bg-[#0A192F] text-amber-400 text-sm font-semibold flex items-center justify-center gap-2"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>{editingCourseId ? 'Save Course Changes' : 'Create Course'}</span>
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
                          onClick={() => handleDeleteCourse(c.id)}
                          aria-label="Delete course"
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-red-600 hover:bg-red-50"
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
            <form onSubmit={handleCreateMaterial} noValidate className="min-w-0 bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3.5 shadow-sm">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-bold text-[#0A192F]">Add Study Content</h2>
                <span className="text-[11px] font-medium text-slate-500">
                  {matCategory === 'lectures' ? 'Video Lecture' : 'Library Material'}
                </span>
              </div>

              {/* Red Error Banner */}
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

              {/* Green Success Toast / Banner */}
              {materialSuccess && (
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5 flex items-start gap-2.5 text-emerald-800 text-xs">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-emerald-900">Successfully Published!</p>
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
                    placeholder="YouTube, Google Drive, MP4, WebM, HLS, or direct link"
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
                  Lesson Notes & Study Points (Optional)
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

              {/* Publish Button with Loading Spinner & Clear Status */}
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
                    <span>Publishing {matCategory === 'lectures' ? 'Lecture' : 'Material'}...</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4 shrink-0" />
                    <span>Publish Material</span>
                  </>
                )}
              </button>
            </form>

            {/* Real-time Library Materials List */}
            <div className="min-w-0 bg-white rounded-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[680px] shadow-sm">
              <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 font-display text-sm font-bold text-[#0A192F] flex items-center justify-between">
                <span>Library Materials ({materials.length})</span>
                <span className="text-xs font-normal text-slate-500">Live synced</span>
              </div>
              <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
                {materials.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No study materials uploaded yet. Use the form to publish lectures, notes, DPPs, or e-books.
                  </div>
                ) : (
                  materials.map((m) => (
                    <div key={m.id} className="p-3.5 flex items-center justify-between gap-3 hover:bg-slate-50/60 transition-colors">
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
                      <button
                        type="button"
                        onClick={() => handleDeleteMaterial(m.id)}
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-red-600 hover:bg-red-50 shrink-0 transition-colors"
                        title="Delete material"
                        aria-label={`Delete ${m.title}`}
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

        {/* 4. TEST MANAGEMENT */}
        {tab === 'tests' && (
          <div className="space-y-6">
            <div className="grid lg:grid-cols-2 gap-6">
              <form onSubmit={handleCreateTest} className="min-w-0 bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3.5">
                <h2 className="font-display text-base font-bold text-[#0A192F]">Create New Test</h2>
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
                    Add Question ({draftQuestions.length} added)
                  </div>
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
                  disabled={draftQuestions.length === 0}
                  className="w-full h-11 rounded-xl bg-[#0A192F] text-amber-400 text-sm font-semibold disabled:opacity-50"
                >
                  Publish Test ({draftQuestions.length} Questions)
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
                        <button
                          type="button"
                          onClick={async () => {
                            await apiRequest(`/api/admin/tests/${t.id}`, { method: 'DELETE' });
                            loadAll();
                            onDataChanged();
                          }}
                          className="text-red-600 p-1.5 shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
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
            <form onSubmit={handleCreateLiveClass} className="min-w-0 bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3.5">
              <h2 className="font-display text-base font-bold text-[#0A192F]">Create / Schedule Live Class</h2>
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
                placeholder="Live Streaming / Meeting Link (optional)"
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
              <button type="submit" className="w-full h-11 rounded-xl bg-[#0A192F] text-amber-400 text-sm font-semibold">
                Save Live Class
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
                        <button
                          type="button"
                          onClick={async () => {
                            await apiRequest(`/api/admin/live-classes/${lc.id}`, { method: 'DELETE' });
                            loadAll();
                            onDataChanged();
                          }}
                          className="text-red-600 p-1 shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => updateLiveClassStatus(lc.id, 'live')}
                          className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold"
                        >
                          Go Live Now
                        </button>
                        <button
                          type="button"
                          onClick={() => updateLiveClassStatus(lc.id, 'completed')}
                          className="px-3 py-1.5 rounded-lg bg-[#0A192F] text-white text-xs font-semibold"
                        >
                          Mark Completed
                        </button>
                        <button
                          type="button"
                          onClick={() => updateLiveClassStatus(lc.id, 'auto')}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold"
                        >
                          Auto Schedule
                        </button>
                      </div>

                      <div className="flex flex-wrap sm:flex-nowrap gap-2">
                        <input
                          type="text"
                          value={recordingInput[lc.id] ?? lc.recording_url}
                          onChange={(e) => setRecordingInput((p) => ({ ...p, [lc.id]: e.target.value }))}
                          placeholder="YouTube, Google Drive, .mp4/.webm/.m3u8, or website link..."
                          className="flex-1 min-w-0 h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            updateLiveClassStatus(lc.id, lc.status_override, recordingInput[lc.id] ?? lc.recording_url)
                          }
                          className="px-3 h-9 rounded-lg bg-amber-400 text-[#0A192F] text-xs font-bold shrink-0"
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
          <form onSubmit={handleSendNotification} className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4 max-w-2xl">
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
            <button type="submit" className="min-h-[44px] px-6 rounded-xl bg-[#0A192F] text-amber-400 text-sm font-semibold">
              Broadcast Notification
            </button>
          </form>
        )}
      </main>
    </div>
  );
};
