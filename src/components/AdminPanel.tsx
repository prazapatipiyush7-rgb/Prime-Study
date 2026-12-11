import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Award,
  Bell,
  BookOpen,
  CheckCircle2,
  CheckSquare,
  ClipboardList,
  Clock,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  Folder,
  FolderPlus,
  Globe,
  GripVertical,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  Lock,
  MessageSquare,
  Paperclip,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Smartphone,
  Trash2,
  Upload,
  Users,
  Video,
  X,
} from 'lucide-react';
import { apiRequest, setAuthToken } from '../lib/api';
import { uploadAdminFileWithChunkFallback } from '../lib/adminUpload';
import {
  deleteAppUpdateDirectFromSupabaseTable,
  saveAppUpdateDirectToSupabaseTable,
  uploadApkToSupabaseStorageOrServer,
} from '../lib/appUpdates';
import { compareAppVersions, CURRENT_APP_VERSION } from '../lib/appVersion';
import {
  cloneDefaultCourseModules,
  COURSE_MODULE_ICON_OPTIONS,
  PRESET_COURSE_MODULES,
  sanitizeCourseModuleSlug,
} from '../lib/courseModules';
import { saveAuthSessionToken } from '../lib/persistentSession';
import { useHoldDragReorder } from '../lib/useHoldDragReorder';
import {
  AdminStudent,
  AdminTab,
  AppUpdateConfig,
  Course,
  CourseModuleConfig,
  UiBundleConfig,
  CourseModuleIconKey,
  FolderItem,
  LiveClassItem,
  MaterialCategory,
  NotificationItem,
  StudentActivityDetail,
  StudyMaterial,
  SupportTicket,
  TestAttachment,
  TestDetail,
  TestSummary,
} from '../types';
import { AppUpdateModal } from './AppUpdateModal';
import { StudentAvatar } from './BrandMark';
import { getModuleIconComponent } from './CourseDashboardScreen';
import { PullToRefresh } from './PullToRefresh';

interface AdminPanelProps {
  courses: Course[];
  initialTab?: AdminTab;
  initialMaterialId?: string;
  initialTestId?: string;
  initialLiveClassId?: string;
  initialCategory?: MaterialCategory;
  initialCourseId?: string;
  initialFolderId?: string;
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
  imageUrl?: string;
  imageUrls?: string[];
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
  { value: 'downloads', label: 'Downloads Library' },
];

function buildFolderTreeOptions(
  folders: FolderItem[],
  parentId = '',
  depth = 0,
  visited = new Set<string>()
): Array<{ id: string; label: string; title: string; depth: number; parent_folder_id: string }> {
  const children = folders
    .filter((f) => (f.parent_folder_id || '') === parentId)
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  const out: Array<{ id: string; label: string; title: string; depth: number; parent_folder_id: string }> = [];
  for (const child of children) {
    if (visited.has(child.id)) continue;
    visited.add(child.id);
    const prefix = depth > 0 ? `${'\u00A0\u00A0'.repeat(depth)}└─ ` : '';
    out.push({
      id: child.id,
      label: `${prefix}${child.title}`,
      title: child.title,
      depth,
      parent_folder_id: child.parent_folder_id || '',
    });
    out.push(...buildFolderTreeOptions(folders, child.id, depth + 1, visited));
  }
  return out;
}

function getFolderPathLabel(folders: FolderItem[], folderId?: string): string {
  if (!folderId) return '';
  const map = new Map(folders.map((f) => [f.id, f]));
  const parts: string[] = [];
  let cur: FolderItem | undefined = map.get(folderId);
  let guard = 0;
  while (cur && guard < 12) {
    parts.unshift(cur.title);
    cur = cur.parent_folder_id ? map.get(cur.parent_folder_id) : undefined;
    guard++;
  }
  return parts.join(' / ');
}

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
  initialMaterialId,
  initialTestId,
  initialLiveClassId,
  initialCategory,
  initialCourseId,
  initialFolderId,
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
  const [reauthError, setReauthError] = useState<string | null>(null);
  const [pendingPasscodeAction, setPendingPasscodeAction] = useState<{
    title: string;
    description: string;
    execute: () => Promise<void>;
  } | null>(null);

  const openPasscodePrompt = (action?: {
    title: string;
    description: string;
    execute: () => Promise<void>;
  }) => {
    setPendingPasscodeAction(action ?? null);
    setReauthPasscode('');
    setReauthError(null);
    setNeedsPasscodeReauth(true);
  };

  const closePasscodePrompt = () => {
    setNeedsPasscodeReauth(false);
    setPendingPasscodeAction(null);
    setReauthPasscode('');
    setReauthError(null);
  };

  const reportError = (err: unknown, fallback: string) => {
    const msg = err instanceof Error ? err.message : fallback;
    if (
      msg.includes('ADMIN_CLOUD_SESSION_EXPIRED') ||
      /admin passcode.*expired|verify your server admin passcode/i.test(msg)
    ) {
      openPasscodePrompt();
      return;
    }
    setError(msg);
  };

  useEffect(() => {
    const handleReverifyEvent = () => {
      openPasscodePrompt();
    };
    window.addEventListener('prime-study-admin-reverify', handleReverifyEvent);
    return () => window.removeEventListener('prime-study-admin-reverify', handleReverifyEvent);
  }, []);

  const handleReauthAdminPasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reauthPasscode.trim()) return;
    setReauthing(true);
    setError(null);
    setReauthError(null);
    try {
      const res = await apiRequest<{ success?: boolean; token?: string }>('/api/admin/reverify', {
        method: 'POST',
        body: JSON.stringify({ passcode: reauthPasscode.trim() }),
      });
      if (res.token) {
        setAuthToken(res.token);
        await saveAuthSessionToken(res.token);
      }
      const action = pendingPasscodeAction;
      closePasscodePrompt();
      if (action) {
        await action.execute();
      } else {
        setFeedback('Admin passcode verified! You can now publish or save your changes right here.');
      }
    } catch (err) {
      setReauthError(err instanceof Error ? err.message : 'Invalid Server Admin Passcode.');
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
  const [presenceFilter, setPresenceFilter] = useState<'all' | 'online' | 'offline'>('all');
  const [studentsCloudSynced, setStudentsCloudSynced] = useState(false);
  const [isSyncingStudents, setIsSyncingStudents] = useState(false);
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);
  const [studentActivity, setStudentActivity] = useState<StudentActivityDetail | null>(null);
  const [loadingActivity, setLoadingActivity] = useState(false);
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>([]);
  const [ticketFilter, setTicketFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const [ticketReplyDrafts, setTicketReplyDrafts] = useState<Record<string, string>>({});
  const [ticketBusyId, setTicketBusyId] = useState<string | null>(null);

  // Course management state (create & edit)
  const [editingCourseId, setEditingCourseId] = useState<string | null>(null);
  const [courseTitle, setCourseTitle] = useState('');
  const [courseClass, setCourseClass] = useState('10th');
  const [courseSession, setCourseSession] = useState('');
  const [courseDesc, setCourseDesc] = useState('');
  const [courseAccessKey, setCourseAccessKey] = useState('');
  const [courseBannerBase64, setCourseBannerBase64] = useState('');
  const [bannerFileKey, setBannerFileKey] = useState(0);
  const [isSavingCourse, setIsSavingCourse] = useState(false);
  const [courseModulesDraft, setCourseModulesDraft] = useState<CourseModuleConfig[]>(() =>
    cloneDefaultCourseModules()
  );
  const [showCourseModForm, setShowCourseModForm] = useState(false);
  const [courseModEditingId, setCourseModEditingId] = useState<string | null>(null);
  const [courseModTitle, setCourseModTitle] = useState('');
  const [courseModSubtitle, setCourseModSubtitle] = useState('');
  const [courseModKind, setCourseModKind] = useState<'category' | 'tests'>('category');
  const [courseModCategory, setCourseModCategory] = useState('');
  const [courseModIconKey, setCourseModIconKey] = useState<CourseModuleIconKey>('folder');

  const [materials, setMaterials] = useState<StudyMaterial[]>([]);
  useEffect(() => {
    if (initialMaterialId && materials.length > 0) {
      const found = materials.find((m) => m.id === initialMaterialId);
      if (found) {
        handleEditMaterial(found);
      }
    }
  }, [initialMaterialId, materials]);
  const [editingMaterialId, setEditingMaterialId] = useState<string | null>(null);
  const [matCourseId, setMatCourseId] = useState(initialCourseId || '');
  const [matCategory, setMatCategory] = useState<MaterialCategory>(initialCategory || 'lectures');

  useEffect(() => {
    if (initialCourseId) setMatCourseId(initialCourseId);
  }, [initialCourseId]);

  useEffect(() => {
    if (initialCategory) setMatCategory(initialCategory);
  }, [initialCategory]);
  const [matSubject, setMatSubject] = useState('');
  const [matTitle, setMatTitle] = useState('');
  const [matDesc, setMatDesc] = useState('');
  const [matTeacher, setMatTeacher] = useState('');
  const [matDurationMins, setMatDurationMins] = useState('');
  const [matCreatedAt, setMatCreatedAt] = useState(toDatetimeLocalValue(new Date().toISOString()));
  const [matVideoUrl, setMatVideoUrl] = useState('');
  const [matFileUrl, setMatFileUrl] = useState('');
  const [matContentBody, setMatContentBody] = useState('');
  const [matChapter, setMatChapter] = useState(1);
  const [uploadedFileObj, setUploadedFileObj] = useState<File | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState('');
  const [uploadedThumbBase64, setUploadedThumbBase64] = useState('');
  const [contentFileKey, setContentFileKey] = useState(0);
  const [noteFileKey, setNoteFileKey] = useState(0);
  const [isPublishingMaterial, setIsPublishingMaterial] = useState(false);
  const [uploadProgressLabel, setUploadProgressLabel] = useState('');
  const [materialError, setMaterialError] = useState<string | null>(null);
  const [materialSuccess, setMaterialSuccess] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({});

  const [adminFolders, setAdminFolders] = useState<FolderItem[]>([]);
  const [downloadFolders, setDownloadFolders] = useState<FolderItem[]>([]);
  const [matFolderId, setMatFolderId] = useState(initialFolderId || '');
  const [matDownloadFolderId, setMatDownloadFolderId] = useState('');
  const [matAttachedNoteTitle, setMatAttachedNoteTitle] = useState('');
  const [matAttachedNoteFileUrl, setMatAttachedNoteFileUrl] = useState('');
  const [uploadedNoteFileObj, setUploadedNoteFileObj] = useState<File | null>(null);
  const [uploadedNoteFileName, setUploadedNoteFileName] = useState('');
  const [modFolderParentId, setModFolderParentId] = useState('');
  const [newModFolderTitle, setNewModFolderTitle] = useState('');
  const [creatingModFolder, setCreatingModFolder] = useState(false);
  const [dlFolderParentId, setDlFolderParentId] = useState('');
  const [newDlFolderTitle, setNewDlFolderTitle] = useState('');
  const [creatingDlFolder, setCreatingDlFolder] = useState(false);
  const [confirmDeleteFolderId, setConfirmDeleteFolderId] = useState<string | null>(null);

  const loadModuleFolders = async (
    courseIdValue = matCourseId,
    categoryValue = matCategory,
    forceRefresh = false
  ) => {
    try {
      const targetCourse = courseIdValue || 'general';
      const refreshParam = forceRefresh ? '&refresh=1' : '';
      const res = await apiRequest<{ folders: FolderItem[] }>(
        `/api/folders?course_id=${encodeURIComponent(targetCourse)}&category=${encodeURIComponent(categoryValue)}${refreshParam}`
      );
      setAdminFolders(res.folders || []);
    } catch {
      setAdminFolders([]);
    }
  };

  const loadDownloadFolders = async (forceRefresh = false) => {
    try {
      const refreshParam = forceRefresh ? '&refresh=1' : '';
      const res = await apiRequest<{ folders: FolderItem[] }>(
        `/api/folders?category=downloads${refreshParam}`
      );
      setDownloadFolders(res.folders || []);
    } catch {
      setDownloadFolders([]);
    }
  };

  useEffect(() => {
    void loadModuleFolders(matCourseId, matCategory);
  }, [matCourseId, matCategory]);

  // Tests state (create & edit)
  const [tests, setTests] = useState<TestSummary[]>([]);
  useEffect(() => {
    if (initialTestId && tests.length > 0) {
      const found = tests.find((t) => t.id === initialTestId);
      if (found) {
        setTab('tests');
        handleEditTest(found);
      }
    }
  }, [initialTestId, tests]);
  const [testResults, setTestResults] = useState<AdminTestResult[]>([]);
  const [editingTestId, setEditingTestId] = useState<string | null>(null);
  const [testCourseId, setTestCourseId] = useState('');
  const [testFolders, setTestFolders] = useState<FolderItem[]>([]);
  const [testFolderId, setTestFolderId] = useState('');
  const [testFolderParentId, setTestFolderParentId] = useState('');
  const [newTestFolderTitle, setNewTestFolderTitle] = useState('');
  const [creatingTestFolder, setCreatingTestFolder] = useState(false);

  const loadTestFolders = useCallback(async (forceRefresh = false) => {
    try {
      const refreshParam = forceRefresh ? '&refresh=1' : '';
      const res = await apiRequest<{ folders: FolderItem[] }>(
        `/api/folders?category=tests${refreshParam}`
      );
      setTestFolders(res.folders || []);
    } catch {
      setTestFolders([]);
    }
  }, []);

  useEffect(() => {
    void loadTestFolders();
  }, [loadTestFolders]);
  const [testTitle, setTestTitle] = useState('');
  const [testSubject, setTestSubject] = useState('');
  const [testDesc, setTestDesc] = useState('');
  const [testDuration, setTestDuration] = useState(30);
  const [testTotalMarks, setTestTotalMarks] = useState('');
  const [testDate, setTestDate] = useState(new Date().toISOString().slice(0, 10));
  const [testExternalUrl, setTestExternalUrl] = useState('');
  const [testThumbUrl, setTestThumbUrl] = useState('');
  const [testThumbBase64, setTestThumbBase64] = useState('');
  const [testThumbFileKey, setTestThumbFileKey] = useState(0);
  const [testAttachments, setTestAttachments] = useState<TestAttachment[]>([]);
  const [pendingTestFiles, setPendingTestFiles] = useState<
    Array<{ id: string; name: string; file: File; mimeType: string; sizeLabel: string }>
  >([]);
  const [testFilesInputKey, setTestFilesInputKey] = useState(0);
  const [testAttachmentUrlInput, setTestAttachmentUrlInput] = useState('');
  const [testAttachmentNameInput, setTestAttachmentNameInput] = useState('');
  const [qText, setQText] = useState('');
  const [qOpt1, setQOpt1] = useState('');
  const [qOpt2, setQOpt2] = useState('');
  const [qOpt3, setQOpt3] = useState('');
  const [qOpt4, setQOpt4] = useState('');
  const [qCorrect, setQCorrect] = useState(0);
  const [qMarks, setQMarks] = useState(4);
  const [qExistingImageUrls, setQExistingImageUrls] = useState<string[]>([]);
  const [qImageFiles, setQImageFiles] = useState<File[]>([]);
  const [qImageInputKey, setQImageInputKey] = useState(0);
  const [draftQuestions, setDraftQuestions] = useState<DraftQuestion[]>([]);
  const [isAddingQuestion, setIsAddingQuestion] = useState(false);
  const [isSavingTest, setIsSavingTest] = useState(false);
  const [testUploadProgressLabel, setTestUploadProgressLabel] = useState('');

  // Live classes state (create & edit)
  const [liveClasses, setLiveClasses] = useState<LiveClassItem[]>([]);
  useEffect(() => {
    if (initialLiveClassId && liveClasses.length > 0) {
      const found = liveClasses.find((lc) => lc.id === initialLiveClassId);
      if (found) {
        setTab('live');
        handleEditLiveClass(found);
      }
    }
  }, [initialLiveClassId, liveClasses]);
  const [editingLiveId, setEditingLiveId] = useState<string | null>(null);
  const [lcCourseId, setLcCourseId] = useState('');
  const [lcTitle, setLcTitle] = useState('');
  const [lcSubject, setLcSubject] = useState('');
  const [lcTeacher, setLcTeacher] = useState('');
  const [lcStart, setLcStart] = useState('');
  const [lcEnd, setLcEnd] = useState('');
  const [lcMeetingUrl, setLcMeetingUrl] = useState('');
  const [lcStatus, setLcStatus] = useState<'auto' | 'live' | 'upcoming' | 'completed'>('upcoming');
  const [lcThumbUrl, setLcThumbUrl] = useState('');
  const [lcThumbBase64, setLcThumbBase64] = useState('');
  const [lcThumbFileKey, setLcThumbFileKey] = useState(0);
  const [recordingInput, setRecordingInput] = useState<Record<string, string>>({});
  const [isSavingLive, setIsSavingLive] = useState(false);

  // Notifications state
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [notifType, setNotifType] = useState('announcement');
  const [notifTitle, setNotifTitle] = useState('');
  const [notifMessage, setNotifMessage] = useState('');
  const [notifTarget, setNotifTarget] = useState('home');
  const [notifThumbBase64, setNotifThumbBase64] = useState('');
  const [notifThumbFileKey, setNotifThumbFileKey] = useState(0);
  const [isSendingNotif, setIsSendingNotif] = useState(false);

  // App Update Manager state
  const [appUpdateVersion, setAppUpdateVersion] = useState('1.1.0');
  const [appUpdateNotes, setAppUpdateNotes] = useState('');
  const [appUpdateApkUrl, setAppUpdateApkUrl] = useState('');
  const [appUpdateEnablePopup, setAppUpdateEnablePopup] = useState(false);
  const [appUpdateForceUpdate, setAppUpdateForceUpdate] = useState(false);
  const [appUpdateUpdatedAt, setAppUpdateUpdatedAt] = useState<string | null>(null);
  const [uploadingApk, setUploadingApk] = useState(false);
  const [apkUploadInfo, setApkUploadInfo] = useState<string | null>(null);
  const [apkFileInputKey, setApkFileInputKey] = useState(0);
  const [savingAppUpdate, setSavingAppUpdate] = useState(false);
  const [deletingAppUpdate, setDeletingAppUpdate] = useState(false);
  const [confirmDeleteAppUpdate, setConfirmDeleteAppUpdate] = useState(false);
  const [previewAppUpdateOpen, setPreviewAppUpdateOpen] = useState(false);
  const [showSupabaseSql, setShowSupabaseSql] = useState(false);

  // Update UI (Supabase Live UI Sync / OTA) state
  const [liveUiBundle, setLiveUiBundle] = useState<UiBundleConfig | null>(null);
  const [liveUiDistReady, setLiveUiDistReady] = useState(true);
  const [liveUiNotes, setLiveUiNotes] = useState('Latest UI update synced via Supabase');
  const [liveUiBundleUrl, setLiveUiBundleUrl] = useState('');
  const [liveUiZipFileName, setLiveUiZipFileName] = useState('');
  const [liveUiZipInputKey, setLiveUiZipInputKey] = useState(0);
  const [publishingLiveUi, setPublishingLiveUi] = useState(false);
  const [resettingLiveUi, setResettingLiveUi] = useState(false);

  const loadAll = async (forceRefresh = false) => {
    const refreshSuffix = forceRefresh ? '?refresh=1' : '';
    try {
      const [ov, st, tktRes, mats, tsts, res, lcs, ntfs, dlFoldRes, testFoldRes, appUpdRes, uiBundleRes] = await Promise.all([
        apiRequest<typeof overview>('/api/admin/overview'),
        apiRequest<{ students: AdminStudent[]; cloudSynced?: boolean; cloudSyncError?: string | null }>(
          `/api/admin/students?q=${encodeURIComponent(searchQ)}`
        ),
        apiRequest<{ tickets: SupportTicket[] }>('/api/admin/support').catch(() => ({ tickets: [] as SupportTicket[] })),
        apiRequest<{ materials: StudyMaterial[] }>(`/api/materials${refreshSuffix}`),
        apiRequest<{ tests: TestSummary[] }>(`/api/tests${refreshSuffix}`),
        apiRequest<{ results: AdminTestResult[] }>('/api/admin/test-results'),
        apiRequest<{ classes: LiveClassItem[] }>(`/api/live-classes${refreshSuffix}`),
        apiRequest<{ notifications: NotificationItem[] }>(`/api/notifications${refreshSuffix}`),
        apiRequest<{ folders: FolderItem[] }>('/api/folders?category=downloads').catch(() => ({ folders: [] as FolderItem[] })),
        apiRequest<{ folders: FolderItem[] }>(`/api/folders?category=tests${forceRefresh ? '&refresh=1' : ''}`).catch(() => ({ folders: [] as FolderItem[] })),
        apiRequest<{ update: AppUpdateConfig | null }>('/api/admin/app-update').catch(() => ({ update: null })),
        apiRequest<{ bundle: UiBundleConfig | null; distReady?: boolean }>('/api/admin/ui-bundle').catch(() => ({
          bundle: null,
          distReady: true,
        })),
      ]);
      setOverview(ov);
      setStudents(st.students);
      setSupportTickets(tktRes.tickets || []);
      setStudentsCloudSynced(Boolean(st.cloudSynced));
      if (st.cloudSyncError) {
        setError(st.cloudSyncError);
      }
      setMaterials(mats.materials);
      setTests(tsts.tests);
      setTestResults(res.results);
      setLiveClasses(lcs.classes);
      setDownloadFolders(dlFoldRes.folders || []);
      setTestFolders(testFoldRes.folders || []);
      setNotifications(
        ntfs.notifications.filter(
          (n) => !n.user_id && n.type !== 'student_activity_sync' && n.type !== 'entity_meta_sync' && n.type !== 'support_ticket_sync'
        )
      );
      if (appUpdRes.update) {
        setAppUpdateVersion(appUpdRes.update.version || '1.1.0');
        setAppUpdateNotes(appUpdRes.update.release_notes || '');
        setAppUpdateApkUrl(appUpdRes.update.apk_url || '');
        setAppUpdateEnablePopup(Boolean(appUpdRes.update.enable_popup));
        setAppUpdateForceUpdate(Boolean(appUpdRes.update.force_update));
        setAppUpdateUpdatedAt(appUpdRes.update.updated_at || null);
      } else {
        setAppUpdateNotes('');
        setAppUpdateApkUrl('');
        setAppUpdateEnablePopup(false);
        setAppUpdateForceUpdate(false);
        setAppUpdateUpdatedAt(null);
      }
      setLiveUiBundle(uiBundleRes.bundle || null);
      setLiveUiDistReady(uiBundleRes.distReady !== false);
    } catch (err) {
      reportError(err, 'Failed to load admin data from Supabase.');
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  useEffect(() => {
    if (tab !== 'students') return;
    let cancelled = false;

    const pollLiveStudents = async () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      try {
        const st = await apiRequest<{ students: AdminStudent[]; cloudSynced?: boolean }>(
          `/api/admin/students?q=${encodeURIComponent(searchQ)}&live=1`
        );
        if (cancelled) return;
        setStudents(st.students);
        setStudentsCloudSynced(Boolean(st.cloudSynced));
        if (selectedStudentId) {
          const detail = await apiRequest<StudentActivityDetail>(
            `/api/admin/students/${selectedStudentId}/activity?live=1`
          ).catch(() => null);
          if (!cancelled && detail) {
            setStudentActivity(detail);
          }
        }
      } catch {
        // ignore transient background poll failure
      }
    };

    void pollLiveStudents();
    const timer = window.setInterval(pollLiveStudents, 6000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void pollLiveStudents();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [tab, searchQ, selectedStudentId]);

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

  const executeToggleStudentStatus = async (s: AdminStudent) => {
    setError(null);
    setFeedback(null);
    setBusyId(s.id);
    try {
      await apiRequest(`/api/admin/students/${s.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: s.is_active !== 1 }),
      });
      setFeedback(
        s.is_active === 1
          ? `${s.full_name} (${s.student_code}) has been suspended.`
          : `${s.full_name} (${s.student_code}) has been activated.`
      );
      await loadAll();
      if (selectedStudentId === s.id) {
        await openStudentActivity(s.id);
      }
    } catch (err) {
      reportError(err, 'Failed to update student status.');
    } finally {
      setBusyId(null);
    }
  };

  const toggleStudentStatus = (s: AdminStudent) => {
    setError(null);
    setFeedback(null);
    const willSuspend = s.is_active === 1;
    openPasscodePrompt({
      title: willSuspend ? 'Suspend Student' : 'Activate Student',
      description: `Enter your Admin Passcode to ${willSuspend ? 'suspend' : 'activate'} ${s.full_name} (${s.student_code}).`,
      execute: () => executeToggleStudentStatus(s),
    });
  };

  const handleReplySupportTicket = async (
    ticket: SupportTicket,
    opts: { markResolved?: boolean; nextStatus?: 'Open' | 'Replied' | 'Resolved' } = {}
  ) => {
    const draft = (ticketReplyDrafts[ticket.id] ?? ticket.admin_reply ?? '').trim();
    if (!draft && !opts.markResolved && !opts.nextStatus) {
      setError('Please enter a reply message or choose Mark Solved.');
      return;
    }
    setError(null);
    setFeedback(null);
    setTicketBusyId(ticket.id);
    try {
      const res = await apiRequest<{ success: boolean; ticket: SupportTicket }>(`/api/admin/support/${ticket.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          adminReply: draft,
          markResolved: Boolean(opts.markResolved),
          ...(opts.nextStatus ? { status: opts.nextStatus } : {}),
        }),
      });
      const updated = res.ticket;
      setSupportTickets((prev) => prev.map((item) => (item.id === ticket.id ? updated : item)));
      setStudentActivity((prev) =>
        prev
          ? {
              ...prev,
              supportTickets: (prev.supportTickets || []).map((item) => (item.id === ticket.id ? updated : item)),
            }
          : prev
      );
      setFeedback(
        updated.status === 'Resolved'
          ? `Ticket "${ticket.subject}" marked as solved and student notified.`
          : `Reply sent to ${ticket.student_name || 'student'} on "${ticket.subject}".`
      );
      await loadAll();
    } catch (err) {
      reportError(err, 'Failed to update support ticket.');
    } finally {
      setTicketBusyId(null);
    }
  };

  const resetCourseModInlineForm = () => {
    setShowCourseModForm(false);
    setCourseModEditingId(null);
    setCourseModTitle('');
    setCourseModSubtitle('');
    setCourseModKind('category');
    setCourseModCategory('');
    setCourseModIconKey('folder');
  };

  const resetCourseForm = () => {
    setEditingCourseId(null);
    setCourseTitle('');
    setCourseClass('10th');
    setCourseSession('');
    setCourseDesc('');
    setCourseAccessKey('');
    setCourseBannerBase64('');
    setBannerFileKey((k) => k + 1);
    setCourseModulesDraft(cloneDefaultCourseModules());
    resetCourseModInlineForm();
  };

  const handleOpenAddCourseModForm = () => {
    setCourseModEditingId(null);
    setCourseModTitle('');
    setCourseModSubtitle('');
    setCourseModKind('category');
    setCourseModCategory('');
    setCourseModIconKey('folder');
    setShowCourseModForm(true);
  };

  const handleEditCourseModItem = (mod: CourseModuleConfig) => {
    setCourseModEditingId(mod.id);
    setCourseModTitle(mod.title);
    setCourseModSubtitle(mod.subtitle);
    setCourseModKind(mod.kind);
    setCourseModCategory(mod.category);
    setCourseModIconKey((mod.iconKey as CourseModuleIconKey) || 'folder');
    setShowCourseModForm(true);
  };

  const handleSaveCourseModItem = () => {
    const cleanTitle = courseModTitle.trim().slice(0, 60);
    if (!cleanTitle) {
      setError('Module title is required.');
      return;
    }
    const resolvedCategory =
      courseModKind === 'tests' ? 'tests' : sanitizeCourseModuleSlug(courseModCategory.trim() || cleanTitle);
    const cleanSubtitle =
      courseModSubtitle.trim().slice(0, 80) ||
      (courseModKind === 'tests' ? 'Timed evaluation tests' : 'Course study materials');

    if (courseModEditingId) {
      setCourseModulesDraft((prev) =>
        prev.map((m) =>
          m.id === courseModEditingId
            ? {
                ...m,
                title: cleanTitle,
                subtitle: cleanSubtitle,
                kind: courseModKind,
                category: resolvedCategory,
                iconKey: courseModIconKey,
              }
            : m
        )
      );
    } else {
      setCourseModulesDraft((prev) => {
        const ids = new Set(prev.map((m) => m.id));
        let nextId = `mod_${resolvedCategory}`;
        let suffix = 2;
        while (ids.has(nextId)) {
          nextId = `mod_${resolvedCategory}_${suffix++}`;
        }
        return [
          ...prev,
          {
            id: nextId,
            title: cleanTitle,
            subtitle: cleanSubtitle,
            kind: courseModKind,
            category: resolvedCategory,
            iconKey: courseModIconKey,
          },
        ];
      });
    }
    resetCourseModInlineForm();
  };

  const handleMoveCourseMod = (index: number, delta: -1 | 1) => {
    setCourseModulesDraft((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(target, 0, moved);
      return copy;
    });
  };

  const courseModDrag = useHoldDragReorder<CourseModuleConfig>({
    items: courseModulesDraft,
    getId: (m) => m.id,
    enabled: courseModulesDraft.length > 1,
    onCommit: (nextModules) => {
      setCourseModulesDraft(nextModules);
    },
  });

  const handleRemoveCourseMod = (modId: string) => {
    setCourseModulesDraft((prev) => prev.filter((m) => m.id !== modId));
    if (courseModEditingId === modId) {
      resetCourseModInlineForm();
    }
  };

  const readImageDataUrl = (e: React.ChangeEvent<HTMLInputElement>, onLoaded: (url: string) => void) => {
    const f = e.target.files?.[0];
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) {
      setError('Image must be under 5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') onLoaded(reader.result);
    };
    reader.readAsDataURL(f);
  };

  const handleBannerUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    readImageDataUrl(e, setCourseBannerBase64);
  };

  const executeSaveCourse = async () => {
    setError(null);
    setFeedback(null);
    setIsSavingCourse(true);
    try {
      const payload = {
        title: courseTitle,
        className: courseClass,
        academicSession: courseSession,
        description: courseDesc,
        accessKey: courseAccessKey.trim(),
        modules: courseModulesDraft,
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
      await loadAll(true);
      onDataChanged();
    } catch (err) {
      reportError(err, 'Unable to save course.');
    } finally {
      setIsSavingCourse(false);
    }
  };

  const handleSaveCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    if (courseTitle.trim().length < 2) {
      setError('Course title is required.');
      return;
    }
    if (editingCourseId) {
      await executeSaveCourse();
      return;
    }
    openPasscodePrompt({
      title: 'Add New Course',
      description: `Enter your Admin Passcode to add and publish "${courseTitle.trim()}".`,
      execute: executeSaveCourse,
    });
  };

  const handleEditCourse = (c: Course) => {
    setEditingCourseId(c.id);
    setCourseTitle(c.title);
    setCourseClass(c.class_name);
    setCourseSession(c.academic_session);
    setCourseDesc(c.description);
    setCourseAccessKey(c.access_key || '');
    setCourseBannerBase64('');
    setBannerFileKey((k) => k + 1);
    setCourseModulesDraft(
      Array.isArray(c.modules) ? c.modules.map((m) => ({ ...m })) : cloneDefaultCourseModules()
    );
    resetCourseModInlineForm();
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
      await loadAll(true);
      onDataChanged();
    } catch (err) {
      reportError(err, 'Unable to delete course.');
    } finally {
      setBusyId(null);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    if (f.size === 0) {
      setMaterialError('Selected file is empty.');
      return;
    }
    if (f.size > 50 * 1024 * 1024) {
      setMaterialError('Uploaded file must be under 50 MB.');
      setError('Uploaded file must be under 50 MB.');
      return;
    }
    setMaterialError(null);
    setUploadedFileObj(f);
    setUploadedFileName(f.name);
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

  const handleNoteFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    if (f.size === 0) {
      setMaterialError('Attached note file is empty.');
      return;
    }
    if (f.size > 50 * 1024 * 1024) {
      setMaterialError('Attached note file must be under 50 MB.');
      setError('Attached note file must be under 50 MB.');
      return;
    }
    if (!matAttachedNoteTitle.trim()) {
      setMatAttachedNoteTitle(f.name.replace(/\.[^.]+$/, ''));
    }
    setMaterialError(null);
    setUploadedNoteFileObj(f);
    setUploadedNoteFileName(f.name);
  };

  const handleCreateModuleFolder = async () => {
    const title = newModFolderTitle.trim();
    if (!title) return;
    setCreatingModFolder(true);
    setMaterialError(null);
    try {
      const targetCourseId = matCourseId || 'general';
      const res = await apiRequest<{ folder: FolderItem }>('/api/admin/folders', {
        method: 'POST',
        body: JSON.stringify({
          courseId: targetCourseId,
          category: matCategory,
          parentFolderId: modFolderParentId,
          title,
        }),
      });
      setNewModFolderTitle('');
      await loadModuleFolders(targetCourseId, matCategory, true);
      if (res.folder?.id) {
        setMatFolderId(res.folder.id);
      }
      setMaterialSuccess(`Folder "${title}" created inside ${matCategory.replace(/_/g, ' ')}.`);
    } catch (err) {
      reportError(err, 'Unable to create module folder.');
    } finally {
      setCreatingModFolder(false);
    }
  };

  const handleCreateDownloadFolder = async () => {
    const title = newDlFolderTitle.trim();
    if (!title) return;
    setCreatingDlFolder(true);
    setError(null);
    try {
      const res = await apiRequest<{ folder: FolderItem }>('/api/admin/folders', {
        method: 'POST',
        body: JSON.stringify({
          courseId: 'general',
          category: 'downloads',
          parentFolderId: dlFolderParentId,
          title,
        }),
      });
      setNewDlFolderTitle('');
      await loadDownloadFolders(true);
      if (res.folder?.id) {
        setMatDownloadFolderId(res.folder.id);
      }
      setFeedback(`Downloads folder "${title}" created.`);
    } catch (err) {
      reportError(err, 'Unable to create Downloads folder.');
    } finally {
      setCreatingDlFolder(false);
    }
  };

  const handleCreateTestFolder = async () => {
    const title = newTestFolderTitle.trim();
    if (!title) return;
    setCreatingTestFolder(true);
    setError(null);
    try {
      const targetCourseId = testCourseId || 'general';
      const res = await apiRequest<{ folder: FolderItem }>('/api/admin/folders', {
        method: 'POST',
        body: JSON.stringify({
          courseId: targetCourseId,
          category: 'tests',
          parentFolderId: testFolderParentId,
          title,
        }),
      });
      setNewTestFolderTitle('');
      await loadTestFolders(true);
      if (res.folder?.id) {
        setTestFolderId(res.folder.id);
      }
      setFeedback(`Test folder "${title}" created.`);
      onDataChanged();
    } catch (err) {
      reportError(err, 'Unable to create test folder.');
    } finally {
      setCreatingTestFolder(false);
    }
  };

  const handleDeleteFolderConfirmed = async (folderId: string, scope: 'module' | 'downloads' | 'tests') => {
    setBusyId(folderId);
    setError(null);
    try {
      await apiRequest(`/api/admin/folders/${folderId}`, { method: 'DELETE' });
      setConfirmDeleteFolderId(null);
      if (scope === 'module') {
        if (matFolderId === folderId) setMatFolderId('');
        if (modFolderParentId === folderId) setModFolderParentId('');
        await loadModuleFolders(matCourseId, matCategory, true);
      } else if (scope === 'downloads') {
        if (matDownloadFolderId === folderId) setMatDownloadFolderId('');
        if (dlFolderParentId === folderId) setDlFolderParentId('');
        await loadDownloadFolders(true);
      } else {
        if (testFolderId === folderId) setTestFolderId('');
        if (testFolderParentId === folderId) setTestFolderParentId('');
        await loadTestFolders(true);
      }
      await loadAll(true);
      onDataChanged();
      setFeedback('Folder and subfolders deleted.');
    } catch (err) {
      reportError(err, 'Unable to delete folder.');
    } finally {
      setBusyId(null);
    }
  };

  const handleReorderFolders = async (orderedIds: string[], scope: 'module' | 'downloads' | 'tests') => {
    if (orderedIds.length === 0) return;
    const orderMap = new Map(orderedIds.map((id, idx) => [id, idx]));
    const applyLocalOrder = (list: FolderItem[]) =>
      list
        .map((f) => (orderMap.has(f.id) ? { ...f, sort_order: orderMap.get(f.id)! } : f))
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));

    if (scope === 'module') {
      setAdminFolders((prev) => applyLocalOrder(prev));
    } else if (scope === 'downloads') {
      setDownloadFolders((prev) => applyLocalOrder(prev));
    } else {
      setTestFolders((prev) => applyLocalOrder(prev));
    }

    try {
      await apiRequest('/api/admin/folders/reorder', {
        method: 'PATCH',
        body: JSON.stringify({ orderedIds }),
      });
      setFeedback('Folder order updated.');
      onDataChanged();
    } catch (err) {
      if (scope === 'module') {
        await loadModuleFolders(matCourseId, matCategory, true);
      } else if (scope === 'downloads') {
        await loadDownloadFolders(true);
      } else {
        await loadTestFolders(true);
      }
      reportError(err, 'Unable to save folder order.');
    }
  };

  const downloadFolderTree = buildFolderTreeOptions(downloadFolders);
  const adminFolderTree = buildFolderTreeOptions(adminFolders);
  const testFolderTree = buildFolderTreeOptions(testFolders);

  const findChangedSiblingIds = (
    prevTree: Array<{ id: string; parent_folder_id: string }>,
    nextTree: Array<{ id: string; parent_folder_id: string }>
  ): string[] => {
    const parentIds = Array.from(new Set(nextTree.map((item) => item.parent_folder_id)));
    for (const parentId of parentIds) {
      const prevIds = prevTree.filter((i) => i.parent_folder_id === parentId).map((i) => i.id);
      const nextIds = nextTree.filter((i) => i.parent_folder_id === parentId).map((i) => i.id);
      if (prevIds.length === nextIds.length && prevIds.some((id, idx) => id !== nextIds[idx])) {
        return nextIds;
      }
    }
    return [];
  };

  const dlFolderDrag = useHoldDragReorder({
    items: downloadFolderTree,
    getId: (f) => f.id,
    enabled: downloadFolderTree.length > 1 && !confirmDeleteFolderId,
    canSwap: (a, b) => a.parent_folder_id === b.parent_folder_id,
    onCommit: (nextTree) => {
      const orderedIds = findChangedSiblingIds(downloadFolderTree, nextTree);
      if (orderedIds.length > 0) {
        void handleReorderFolders(orderedIds, 'downloads');
      }
    },
  });

  const modFolderDrag = useHoldDragReorder({
    items: adminFolderTree,
    getId: (f) => f.id,
    enabled: adminFolderTree.length > 1 && !confirmDeleteFolderId,
    canSwap: (a, b) => a.parent_folder_id === b.parent_folder_id,
    onCommit: (nextTree) => {
      const orderedIds = findChangedSiblingIds(adminFolderTree, nextTree);
      if (orderedIds.length > 0) {
        void handleReorderFolders(orderedIds, 'module');
      }
    },
  });

  const testFolderDrag = useHoldDragReorder({
    items: testFolderTree,
    getId: (f) => f.id,
    enabled: testFolderTree.length > 1 && !confirmDeleteFolderId,
    canSwap: (a, b) => a.parent_folder_id === b.parent_folder_id,
    onCommit: (nextTree) => {
      const orderedIds = findChangedSiblingIds(testFolderTree, nextTree);
      if (orderedIds.length > 0) {
        void handleReorderFolders(orderedIds, 'tests');
      }
    },
  });

  const handleAssignMaterialDownloadFolder = async (materialId: string, nextDownloadFolderId: string) => {
    setBusyId(materialId);
    setError(null);
    try {
      await apiRequest(`/api/admin/materials/${materialId}/folder`, {
        method: 'PATCH',
        body: JSON.stringify({ downloadFolderId: nextDownloadFolderId }),
      });
      setMaterials((prev) =>
        prev.map((m) => (m.id === materialId ? { ...m, download_folder_id: nextDownloadFolderId } : m))
      );
      setFeedback('Downloads folder assignment saved.');
      onDataChanged();
    } catch (err) {
      reportError(err, 'Unable to move material in Downloads.');
    } finally {
      setBusyId(null);
    }
  };

  const resetMaterialForm = () => {
    setEditingMaterialId(null);
    setMatTitle('');
    setMatDesc('');
    setMatDurationMins('');
    setMatCreatedAt(toDatetimeLocalValue(new Date().toISOString()));
    setMatVideoUrl('');
    setMatFileUrl('');
    setMatContentBody('');
    setMatChapter(1);
    setMatFolderId('');
    setMatDownloadFolderId('');
    setMatAttachedNoteTitle('');
    setMatAttachedNoteFileUrl('');
    setUploadedFileObj(null);
    setUploadedFileName('');
    setUploadedThumbBase64('');
    setUploadedNoteFileObj(null);
    setUploadedNoteFileName('');
    setContentFileKey((k) => k + 1);
    setNoteFileKey((k) => k + 1);
    setUploadProgressLabel('');
    setValidationErrors({});
  };

  const handleEditMaterial = (m: StudyMaterial) => {
    setEditingMaterialId(m.id);
    setMatCourseId(m.course_id || '');
    setMatCategory(
      (m.category === 'tests' || m.category === 'recorded_classes' ? 'downloads' : m.category) as MaterialCategory
    );
    setMatSubject(m.subject);
    setMatTitle(m.title);
    setMatDesc(m.description || '');
    setMatTeacher(m.teacher_name || '');
    setMatDurationMins(m.duration_seconds > 0 ? String(Math.round(m.duration_seconds / 60)) : '');
    setMatCreatedAt(toDatetimeLocalValue(m.created_at || new Date().toISOString()));
    setMatVideoUrl(m.video_url || '');
    setMatFileUrl(m.file_url || '');
    setMatContentBody(m.content_body || '');
    setMatChapter(m.chapter_number || 1);
    setMatFolderId(m.folder_id || '');
    setMatDownloadFolderId(m.download_folder_id || '');
    setMatAttachedNoteTitle(m.attached_note_title || '');
    setMatAttachedNoteFileUrl(m.attached_note_file_url || '');
    setUploadedFileObj(null);
    setUploadedFileName('');
    setUploadedThumbBase64('');
    setUploadedNoteFileObj(null);
    setUploadedNoteFileName('');
    setContentFileKey((k) => k + 1);
    setNoteFileKey((k) => k + 1);
    setUploadProgressLabel('');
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
      if (!trimmedVideoUrl && !uploadedFileObj && !matContentBody.trim()) {
        errors.videoUrl = 'Please provide a Video URL (HLS .m3u8, YouTube, Drive, MP4) or upload a video file.';
      }
    } else {
      if (!trimmedFileUrl && !uploadedFileObj && !matContentBody.trim()) {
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

      let resolvedVideoUrl = trimmedVideoUrl;
      let resolvedFileUrl = trimmedFileUrl;
      let resolvedFileSizeLabel: string | undefined;
      let resolvedAttachedNoteTitle = matCategory === 'lectures' ? matAttachedNoteTitle.trim() : '';
      let resolvedAttachedNoteFileUrl = matCategory === 'lectures' ? matAttachedNoteFileUrl.trim() : '';

      const fileTask = uploadedFileObj
        ? uploadAdminFileWithChunkFallback(uploadedFileObj, {
            onProgress: (pct) => setUploadProgressLabel(`Uploading file... ${pct}%`),
          })
        : Promise.resolve(null);

      const noteTask =
        matCategory === 'lectures' && uploadedNoteFileObj
          ? uploadAdminFileWithChunkFallback(uploadedNoteFileObj, {
              onProgress: (pct) => setUploadProgressLabel(`Uploading attached notes... ${pct}%`),
            })
          : Promise.resolve(null);

      const [uploadedFileResult, uploadedNoteResult] = await Promise.all([fileTask, noteTask]);

      if (uploadedFileResult) {
        const isVideoAsset =
          uploadedFileResult.contentType.startsWith('video/') ||
          /\.(mp4|webm|mov|m4v|mkv|m3u8)(\?|$)/i.test(uploadedFileObj!.name);
        if (isVideoAsset) {
          resolvedVideoUrl = uploadedFileResult.publicUrl;
        } else {
          resolvedFileUrl = uploadedFileResult.publicUrl;
        }
        resolvedFileSizeLabel = uploadedFileResult.fileSizeLabel;
      }

      if (uploadedNoteResult) {
        resolvedAttachedNoteFileUrl = uploadedNoteResult.publicUrl;
        if (!resolvedAttachedNoteTitle) {
          resolvedAttachedNoteTitle = `${trimmedTitle} Notes`;
        }
      }

      setUploadProgressLabel(editingMaterialId ? 'Saving changes...' : 'Publishing to cloud...');

      const payload = {
        courseId: targetCourseId,
        category: matCategory,
        subject: trimmedSubject,
        title: trimmedTitle,
        description: matDesc.trim(),
        teacherName: matTeacher.trim(),
        durationSeconds,
        videoUrl: resolvedVideoUrl,
        fileUrl: resolvedFileUrl,
        ...(resolvedFileSizeLabel ? { fileSizeLabel: resolvedFileSizeLabel } : {}),
        contentBody: matContentBody.trim(),
        chapterNumber: matChapter,
        folderId: matFolderId,
        downloadFolderId: matDownloadFolderId,
        attachedNoteTitle: resolvedAttachedNoteTitle,
        attachedNoteFileUrl: resolvedAttachedNoteFileUrl,
        ...(uploadedThumbBase64 ? { uploadedThumbnailBase64: uploadedThumbBase64 } : {}),
        createdAt: matCategory === 'lectures' && matCreatedAt ? new Date(matCreatedAt).toISOString() : undefined,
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
      setUploadProgressLabel('');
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
      await loadAll(true);
      onDataChanged();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to delete material from cloud.';
      setMaterialError(msg);
      reportError(err, msg);
    } finally {
      setBusyId(null);
    }
  };

  const addDraftQuestion = async () => {
    const options = [qOpt1, qOpt2, qOpt3, qOpt4].map((o) => o.trim()).filter(Boolean);
    if (!qText.trim() || options.length < 2) {
      setError('Enter the question prompt and at least 2 answer options.');
      return;
    }
    setError(null);
    setIsAddingQuestion(true);
    const uploadedUrls: string[] = [];
    if (qImageFiles.length > 0) {
      try {
        for (let i = 0; i < qImageFiles.length; i += 1) {
          const file = qImageFiles[i];
          setTestUploadProgressLabel(`Uploading question image ${i + 1} of ${qImageFiles.length}...`);
          const uploaded = await uploadAdminFileWithChunkFallback(file, {
            onProgress: (p) =>
              setTestUploadProgressLabel(`Uploading image ${i + 1}/${qImageFiles.length} (${p}%)...`),
          });
          uploadedUrls.push(uploaded.publicUrl);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to upload question images.';
        setError(msg);
        setIsAddingQuestion(false);
        return;
      } finally {
        setTestUploadProgressLabel('');
      }
    }
    const finalImageUrls = [
      ...qExistingImageUrls.map((u) => u.trim()).filter(Boolean),
      ...uploadedUrls,
    ];
    const boundedCorrect = Math.min(qCorrect, options.length - 1);
    setDraftQuestions((prev) => [
      ...prev,
      {
        question: qText.trim(),
        options,
        correctIndex: boundedCorrect,
        marks: qMarks,
        explanation: '',
        imageUrl: finalImageUrls[0] || undefined,
        imageUrls: finalImageUrls.length > 0 ? finalImageUrls : undefined,
      },
    ]);
    setQText('');
    setQOpt1('');
    setQOpt2('');
    setQOpt3('');
    setQOpt4('');
    setQExistingImageUrls([]);
    setQImageFiles([]);
    setQImageInputKey((k) => k + 1);
    setQCorrect(0);
    setIsAddingQuestion(false);
  };

  const handleTestAttachmentFilesSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    setError(null);
    const nextPending: Array<{ id: string; name: string; file: File; mimeType: string; sizeLabel: string }> = [];
    for (const file of files) {
      if (file.size === 0) continue;
      if (file.size > 50 * 1024 * 1024) {
        setError(`"${file.name}" exceeds the 50 MB upload limit.`);
        continue;
      }
      const sizeLabel =
        file.size >= 1024 * 1024
          ? `${(file.size / (1024 * 1024)).toFixed(1)} MB`
          : `${Math.max(1, Math.round(file.size / 1024))} KB`;
      nextPending.push({
        id: `pending_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        name: file.name,
        file,
        mimeType: file.type || 'application/octet-stream',
        sizeLabel,
      });
    }
    if (nextPending.length > 0) {
      setPendingTestFiles((prev) => [...prev, ...nextPending]);
    }
    setTestFilesInputKey((k) => k + 1);
  };

  const addTestAttachmentUrl = () => {
    const cleanUrl = testAttachmentUrlInput.trim();
    if (!cleanUrl) return;
    if (!/^https?:\/\/\S+/i.test(cleanUrl) && !cleanUrl.startsWith('/')) {
      setError('Enter a valid http(s) file link or local upload path.');
      return;
    }
    const inferredName =
      testAttachmentNameInput.trim() ||
      cleanUrl.split('?')[0].split('/').filter(Boolean).pop() ||
      `Test File ${testAttachments.length + 1}`;
    const lower = cleanUrl.toLowerCase();
    const mimeType = lower.endsWith('.pdf')
      ? 'application/pdf'
      : /\.(png|jpe?g|webp|gif)(\?|$)/i.test(lower)
        ? 'image/png'
        : 'application/octet-stream';
    setError(null);
    setTestAttachments((prev) => [
      ...prev,
      {
        id: `url_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        name: inferredName,
        url: cleanUrl,
        mimeType,
        sizeLabel: 'Link',
      },
    ]);
    setTestAttachmentUrlInput('');
    setTestAttachmentNameInput('');
  };

  const resetTestForm = () => {
    setEditingTestId(null);
    setTestTitle('');
    setTestSubject('');
    setTestDesc('');
    setTestDuration(30);
    setTestTotalMarks('');
    setTestDate(new Date().toISOString().slice(0, 10));
    setTestExternalUrl('');
    setTestThumbUrl('');
    setTestThumbBase64('');
    setTestThumbFileKey((k) => k + 1);
    setTestAttachments([]);
    setPendingTestFiles([]);
    setTestFilesInputKey((k) => k + 1);
    setTestAttachmentUrlInput('');
    setTestAttachmentNameInput('');
    setDraftQuestions([]);
    setTestFolderId('');
    setQExistingImageUrls([]);
    setQImageFiles([]);
    setQImageInputKey((k) => k + 1);
  };

  const handleEditTest = async (t: TestSummary) => {
    setError(null);
    setFeedback(null);
    setBusyId(t.id);
    try {
      const detail = await apiRequest<{ test: TestDetail }>(`/api/tests/${t.id}`);
      setEditingTestId(t.id);
      setTestCourseId(detail.test.course_id || '');
      setTestFolderId(detail.test.folder_id || t.folder_id || '');
      setTestTitle(detail.test.title);
      setTestSubject(detail.test.subject);
      setTestDesc(detail.test.description || '');
      setTestDuration(detail.test.duration_minutes || 30);
      setTestTotalMarks(
        detail.test.questions.length === 0 && detail.test.total_marks > 0 ? String(detail.test.total_marks) : ''
      );
      setTestDate(detail.test.scheduled_date || new Date().toISOString().slice(0, 10));
      setTestExternalUrl(detail.test.external_url || t.external_url || '');
      setTestThumbUrl(detail.test.thumbnail_url || t.thumbnail_url || '');
      setTestThumbBase64('');
      setTestThumbFileKey((k) => k + 1);
      setTestAttachments(detail.test.attachments || t.attachments || []);
      setPendingTestFiles([]);
      setTestFilesInputKey((k) => k + 1);
      setTestAttachmentUrlInput('');
      setTestAttachmentNameInput('');
      setQExistingImageUrls([]);
      setQImageFiles([]);
      setQImageInputKey((k) => k + 1);
      setDraftQuestions(
        detail.test.questions.map((q) => {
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
            correctIndex: q.correctIndex ?? 0,
            marks: q.marks || 4,
            explanation: q.explanation || '',
            imageUrl: imgs[0] || undefined,
            imageUrls: imgs.length > 0 ? imgs : undefined,
          };
        })
      );
    } catch (err) {
      reportError(err, 'Unable to load test details for editing.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    const rawExternalUrl = testExternalUrl.trim();
    let cleanExternalUrl = '';
    if (rawExternalUrl) {
      const candidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawExternalUrl)
        ? rawExternalUrl
        : `https://${rawExternalUrl}`;
      try {
        const parsed = new URL(candidate);
        if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
          setError('Please enter a valid Test Website URL starting with http:// or https://.');
          return;
        }
        cleanExternalUrl = parsed.toString();
      } catch {
        setError('Please enter a valid Test Website URL (e.g. https://example.com/test).');
        return;
      }
    }
    if (!cleanExternalUrl && draftQuestions.length === 0 && testAttachments.length === 0 && pendingTestFiles.length === 0) {
      setError('Add a test website link, at least one question, or upload a test PDF/file before publishing.');
      return;
    }
    setIsSavingTest(true);
    try {
      const uploadedAttachments: TestAttachment[] = [];
      for (let i = 0; i < pendingTestFiles.length; i += 1) {
        const pf = pendingTestFiles[i];
        setTestUploadProgressLabel(`Uploading ${pf.name}... 0%`);
        const uploaded = await uploadAdminFileWithChunkFallback(pf.file, {
          onProgress: (pct) => setTestUploadProgressLabel(`Uploading ${pf.name}... ${pct}%`),
        });
        uploadedAttachments.push({
          id: pf.id.replace(/^pending_/, 'attf_'),
          name: pf.name,
          url: uploaded.publicUrl,
          mimeType: uploaded.contentType || pf.mimeType,
          sizeLabel: pf.sizeLabel,
        });
      }

      setTestUploadProgressLabel(editingTestId ? 'Saving test changes...' : 'Publishing test...');
      const mergedAttachments = [...testAttachments, ...uploadedAttachments];
      const parsedManualMarks = testTotalMarks.trim() ? Number(testTotalMarks) : 0;
      const payload = {
        courseId: testCourseId,
        folderId: testFolderId,
        title: testTitle,
        subject: testSubject,
        description: testDesc,
        durationMinutes: testDuration,
        scheduledDate: testDate,
        externalUrl: cleanExternalUrl,
        questions: draftQuestions,
        attachments: mergedAttachments,
        uploadedFiles: [],
        ...(draftQuestions.length === 0
          ? { totalMarks: Number.isFinite(parsedManualMarks) && parsedManualMarks >= 0 ? parsedManualMarks : 0 }
          : {}),
        thumbnailUrl: testThumbUrl,
        ...(testThumbBase64 ? { uploadedThumbnailBase64: testThumbBase64 } : {}),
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
      await loadAll(true);
      onDataChanged();
    } catch (err) {
      reportError(err, 'Failed to save test.');
    } finally {
      setTestUploadProgressLabel('');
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
      await loadAll(true);
      onDataChanged();
    } catch (err) {
      reportError(err, 'Unable to delete test.');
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
    setLcThumbUrl('');
    setLcThumbBase64('');
    setLcThumbFileKey((k) => k + 1);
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
    setLcThumbUrl(lc.thumbnail_url || '');
    setLcThumbBase64('');
    setLcThumbFileKey((k) => k + 1);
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
        thumbnailUrl: lcThumbUrl,
        ...(lcThumbBase64 ? { uploadedThumbnailBase64: lcThumbBase64 } : {}),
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
      await loadAll(true);
      onDataChanged();
    } catch (err) {
      reportError(err, 'Failed to save live class.');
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
      await loadAll(true);
      onDataChanged();
    } catch (err) {
      reportError(err, 'Unable to update live class.');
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
      await loadAll(true);
      onDataChanged();
    } catch (err) {
      reportError(err, 'Unable to delete live class.');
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
          ...(notifThumbBase64 ? { uploadedThumbnailBase64: notifThumbBase64 } : {}),
        }),
      });
      setNotifTitle('');
      setNotifMessage('');
      setNotifThumbBase64('');
      setNotifThumbFileKey((k) => k + 1);
      setFeedback('Notification broadcast saved to Supabase and pushed to all subscribed devices.');
      await loadAll(true);
      onDataChanged();
    } catch (err) {
      reportError(err, 'Failed to send notification.');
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
      await loadAll(true);
      onDataChanged();
    } catch (err) {
      reportError(err, 'Failed to delete notification.');
    } finally {
      setBusyId(null);
    }
  };

  const handleUploadApkFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setFeedback(null);
    setApkUploadInfo(null);
    setUploadingApk(true);
    try {
      const uploaded = await uploadApkToSupabaseStorageOrServer(file);
      setAppUpdateApkUrl(uploaded.publicUrl);
      const sizeMb = (file.size / (1024 * 1024)).toFixed(2);
      setApkUploadInfo(`Uploaded ${file.name} (${sizeMb} MB) via ${uploaded.storageLabel}`);
      setApkFileInputKey((k) => k + 1);
    } catch (err) {
      reportError(err, 'Failed to upload .apk file.');
    } finally {
      setUploadingApk(false);
    }
  };

  const executeSaveAppUpdate = async (cleanVersion: string) => {
    setError(null);
    setFeedback(null);
    setSavingAppUpdate(true);
    try {
      const [directOk, serverRes] = await Promise.all([
        saveAppUpdateDirectToSupabaseTable({
          version: cleanVersion,
          releaseNotes: appUpdateNotes,
          apkUrl: appUpdateApkUrl,
          enablePopup: appUpdateEnablePopup,
          forceUpdate: appUpdateForceUpdate,
        }),
        apiRequest<{ update?: AppUpdateConfig; savedToSupabaseTable?: boolean; savedToCloudSync?: boolean }>(
          '/api/admin/app-update',
          {
            method: 'POST',
            body: JSON.stringify({
              version: cleanVersion,
              releaseNotes: appUpdateNotes,
              apkUrl: appUpdateApkUrl,
              enablePopup: appUpdateEnablePopup,
              forceUpdate: appUpdateForceUpdate,
            }),
          }
        ),
      ]);

      if (serverRes.update) {
        setAppUpdateVersion(serverRes.update.version);
        setAppUpdateNotes(serverRes.update.release_notes);
        setAppUpdateApkUrl(serverRes.update.apk_url);
        setAppUpdateEnablePopup(Boolean(serverRes.update.enable_popup));
        setAppUpdateForceUpdate(Boolean(serverRes.update.force_update));
        setAppUpdateUpdatedAt(serverRes.update.updated_at);
      }

      const persistedCloud = directOk || serverRes.savedToSupabaseTable || serverRes.savedToCloudSync;
      setFeedback(
        persistedCloud
          ? `App Update v${cleanVersion} saved and synced to Supabase.`
          : `App Update v${cleanVersion} saved.`
      );
      onDataChanged();
    } catch (err) {
      reportError(err, 'Failed to save App Update configuration.');
    } finally {
      setSavingAppUpdate(false);
    }
  };

  const handleSaveAppUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    const cleanVersion = appUpdateVersion.trim().replace(/^v/i, '');
    if (!cleanVersion || !/^\d+(\.\d+){0,3}$/.test(cleanVersion)) {
      setError('Enter a valid version number (for example: 1.1.0).');
      return;
    }
    if (appUpdateEnablePopup && !appUpdateApkUrl.trim()) {
      setError('Upload an .apk file or paste a direct .apk download link before enabling the update popup.');
      return;
    }

    openPasscodePrompt({
      title: 'Add App Update',
      description: `Enter your Admin Passcode to save and publish App Update v${cleanVersion}.`,
      execute: () => executeSaveAppUpdate(cleanVersion),
    });
  };

  const handleDeleteAppUpdate = async () => {
    setError(null);
    setFeedback(null);
    setDeletingAppUpdate(true);
    try {
      await Promise.all([
        deleteAppUpdateDirectFromSupabaseTable(),
        apiRequest('/api/admin/app-update', { method: 'DELETE' }),
      ]);
      setAppUpdateVersion('1.1.0');
      setAppUpdateNotes('');
      setAppUpdateApkUrl('');
      setAppUpdateEnablePopup(false);
      setAppUpdateForceUpdate(false);
      setAppUpdateUpdatedAt(null);
      setApkUploadInfo(null);
      setConfirmDeleteAppUpdate(false);
      setPreviewAppUpdateOpen(false);
      setFeedback('Published app update deleted. Students will no longer see this update.');
      onDataChanged();
    } catch (err) {
      reportError(err, 'Failed to delete app update.');
    } finally {
      setDeletingAppUpdate(false);
    }
  };

  const publishLiveUiNow = async (override?: { zipBase64?: string; bundleUrl?: string }) => {
    setPublishingLiveUi(true);
    try {
      const payload: Record<string, unknown> = {
        notes: liveUiNotes.trim() || 'Live UI update synced via Supabase',
      };
      if (override?.zipBase64) {
        payload.zipBase64 = override.zipBase64;
      } else if (override?.bundleUrl) {
        payload.bundleUrl = override.bundleUrl;
      } else {
        payload.rebuild = true;
      }

      const res = await apiRequest<{
        bundle: UiBundleConfig;
        storageLabel?: string;
      }>('/api/admin/ui-bundle/publish', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setLiveUiBundle(res.bundle);
      setLiveUiDistReady(true);
      if (override?.zipBase64) {
        setLiveUiZipFileName('');
        setLiveUiZipInputKey((k) => k + 1);
      }
      if (override?.bundleUrl) {
        setLiveUiBundleUrl('');
      }
      setFeedback(
        `UI updated in Supabase: v${res.bundle.version} (${res.storageLabel || 'Supabase Storage'}).`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update UI in Supabase.';
      if (
        msg.includes('ADMIN_CLOUD_SESSION_EXPIRED') ||
        /admin passcode.*verified|verify your server admin passcode/i.test(msg)
      ) {
        openPasscodePrompt({
          title: 'Update UI in Supabase',
          description: 'Enter your Admin Passcode to publish this UI update to Supabase.',
          execute: () => publishLiveUiNow(override),
        });
        return;
      }
      setError(msg);
    } finally {
      setPublishingLiveUi(false);
    }
  };

  const handlePublishLiveUiBundle = () => {
    setError(null);
    setFeedback(null);
    void publishLiveUiNow();
  };

  const handleUploadLiveUiZip = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setFeedback(null);

    if (!file.name.toLowerCase().endsWith('.zip')) {
      setError('Please select a valid .zip UI bundle (built dist folder).');
      setLiveUiZipInputKey((k) => k + 1);
      return;
    }
    if (file.size > 4.1 * 1024 * 1024) {
      setError(
        `ZIP file is ${(file.size / (1024 * 1024)).toFixed(2)} MB (limit 4.1 MB for direct upload). Host larger .zip files externally and paste the link below.`
      );
      setLiveUiZipInputKey((k) => k + 1);
      return;
    }

    setLiveUiZipFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!result) {
        setError('Could not read the selected .zip file.');
        return;
      }
      void publishLiveUiNow({ zipBase64: result });
    };
    reader.onerror = () => {
      setError('Failed to read the selected .zip file.');
    };
    reader.readAsDataURL(file);
  };

  const handleApplyLiveUiBundleUrl = () => {
    const trimmedUrl = liveUiBundleUrl.trim();
    setError(null);
    setFeedback(null);
    if (!trimmedUrl || !/^https?:\/\//i.test(trimmedUrl)) {
      setError('Enter a valid http:// or https:// .zip UI bundle link.');
      return;
    }
    void publishLiveUiNow({ bundleUrl: trimmedUrl });
  };

  const handleResetLiveUiBundle = async () => {
    setError(null);
    setFeedback(null);
    setResettingLiveUi(true);
    try {
      await apiRequest('/api/admin/ui-bundle', { method: 'DELETE' });
      setLiveUiBundle(null);
      setFeedback('Supabase Live UI override cleared. Devices will use their built-in APK UI.');
    } catch (err) {
      reportError(err, 'Failed to clear Supabase Live UI bundle.');
    } finally {
      setResettingLiveUi(false);
    }
  };

  const navTabs: Array<{ id: AdminTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'content', label: 'Add Content', icon: FileText },
    { id: 'course', label: 'Courses', icon: BookOpen },
    { id: 'tests', label: 'Tests', icon: ClipboardList },
    { id: 'live', label: 'Live Classes', icon: Radio },
    { id: 'notifications', label: 'Notifications', icon: Bell },
    { id: 'students', label: 'Student Activity', icon: Users },
    { id: 'updates', label: 'App Updates', icon: Smartphone },
  ];

  return (
    <div className="min-h-screen w-full max-w-[100vw] overflow-x-clip bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 pb-24">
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

      <PullToRefresh
        onRefresh={async () => {
          await loadAll(true);
          onDataChanged();
          if (selectedStudentId) await openStudentActivity(selectedStudentId);
        }}
      >
        <main className="max-w-6xl mx-auto px-4 sm:px-6 pt-5 space-y-5 animate-fadeIn">
          {error && (
          <div className="rounded-xl bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 px-4 py-3 flex items-start gap-2.5 text-xs font-medium text-red-800 dark:text-red-200">
            <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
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
          <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 px-4 py-3 flex items-start gap-2.5 text-xs font-medium text-emerald-800 dark:text-emerald-200">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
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
                    className="min-h-[40px] px-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-[#0A192F] dark:text-slate-100 flex items-center gap-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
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
                  <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-10 flex flex-col items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <Loader2 className="w-5 h-5 animate-spin text-[#0A192F] dark:text-amber-400" />
                    <span>Loading individual student activity from Supabase...</span>
                  </div>
                ) : studentActivity ? (
                  <>
                    {/* Individual Student Header Card */}
                    <div className="bg-gradient-to-br from-[#0A192F] to-[#112240] text-white rounded-2xl p-5 border border-[#1B3358] space-y-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex items-start gap-3.5 min-w-0 flex-1">
                          <StudentAvatar
                            fullName={studentActivity.student.full_name}
                            avatarUrl={studentActivity.student.avatar_url}
                            size="lg"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h2 className="font-display text-lg font-bold text-white break-words">
                                {studentActivity.student.full_name}
                              </h2>
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-md inline-flex items-center gap-1.5 ${
                                  studentActivity.student.is_online
                                    ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/40'
                                    : 'bg-white/10 text-slate-300 border border-white/15'
                                }`}
                              >
                                <span
                                  className={`w-1.5 h-1.5 rounded-sm ${
                                    studentActivity.student.is_online
                                      ? 'bg-emerald-400 animate-pulse'
                                      : 'bg-slate-400'
                                  }`}
                                />
                                <span>{studentActivity.student.is_online ? 'Active Now' : 'Inactive'}</span>
                              </span>
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                                  studentActivity.student.is_active === 1
                                    ? 'bg-emerald-500/20 text-emerald-300'
                                    : 'bg-red-500/20 text-red-300'
                                }`}
                              >
                                {studentActivity.student.is_active === 1 ? 'Account Active' : 'Suspended'}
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
                              {studentActivity.student.batch_name && !/^prime\s*study$/i.test(studentActivity.student.batch_name.trim())
                                ? studentActivity.student.batch_name
                                : 'Abhay Batch'} · Class {studentActivity.student.class_name} · Joined{' '}
                              {new Date(studentActivity.student.created_at).toLocaleDateString()}
                            </div>
                            <div className="text-[11px] mt-1 font-medium">
                              {studentActivity.student.is_online ? (
                                <span className="text-emerald-300">
                                  Live on App · {studentActivity.student.presence_activity || 'Using App'}
                                </span>
                              ) : (
                                <span className="text-slate-400">
                                  Inactive on App
                                  {studentActivity.student.presence_updated_at
                                    ? ` · Last active ${new Date(studentActivity.student.presence_updated_at).toLocaleString()}`
                                    : ''}
                                </span>
                              )}
                            </div>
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
                    <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                      <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Video className="w-4 h-4 text-[#0A192F] dark:text-amber-400" />
                          <h3 className="font-display text-sm font-bold text-[#0A192F] dark:text-white">
                            Lectures Watched ({studentActivity.watchedLectures.length})
                          </h3>
                        </div>
                      </div>
                      {studentActivity.watchedLectures.length === 0 ? (
                        <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                          This student has not watched any lectures yet.
                        </div>
                      ) : (
                        <div className="divide-y divide-slate-100 dark:divide-slate-800">
                          {studentActivity.watchedLectures.map((lec) => (
                            <div key={lec.material_id} className="p-4 space-y-2">
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="min-w-0 flex-1">
                                  <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                                    {lec.subject} · Ch. {lec.chapter_number}
                                    {lec.teacher_name ? ` · ${lec.teacher_name}` : ''}
                                  </div>
                                  <div className="text-sm font-bold text-[#0A192F] dark:text-white break-words mt-0.5">
                                    {lec.title}
                                  </div>
                                </div>
                                <span
                                  className={`text-[11px] font-bold px-2.5 py-1 rounded-lg shrink-0 ${
                                    lec.completed
                                      ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                                      : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                                  }`}
                                >
                                  {lec.completed ? 'Completed' : `${lec.progress_percent}% Watched`}
                                </span>
                              </div>
                              <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${lec.completed ? 'bg-emerald-600' : 'bg-[#0A192F] dark:bg-amber-400'}`}
                                  style={{ width: `${lec.progress_percent}%` }}
                                />
                              </div>
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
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
                    <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                      <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2">
                        <Award className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                        <h3 className="font-display text-sm font-bold text-[#0A192F] dark:text-white">
                          Tests Attempted &amp; Scores ({studentActivity.testAttempts.length})
                        </h3>
                      </div>
                      {studentActivity.testAttempts.length === 0 ? (
                        <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                          This student has not attempted any tests yet.
                        </div>
                      ) : (
                        <div className="divide-y divide-slate-100 dark:divide-slate-800">
                          {studentActivity.testAttempts.map((att) => (
                            <div key={att.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                              <div className="min-w-0 flex-1">
                                <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">{att.subject || 'Test'}</div>
                                <div className="text-sm font-bold text-[#0A192F] dark:text-white break-words mt-0.5">
                                  {att.test_title}
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 flex flex-wrap items-center gap-3 tabular-nums">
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
                                <div className="font-display text-base font-bold text-[#0A192F] dark:text-white tabular-nums">
                                  {att.score}/{att.total_marks}
                                </div>
                                <div
                                  className={`text-[11px] font-bold tabular-nums ${
                                    att.percentage >= 60 ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'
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
                    <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                      <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2">
                        <CheckSquare className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                        <h3 className="font-display text-sm font-bold text-[#0A192F] dark:text-white">
                          DPPs Completed ({studentActivity.completedDpps.length})
                        </h3>
                      </div>
                      {studentActivity.completedDpps.length === 0 ? (
                        <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                          This student has not marked any DPPs completed yet.
                        </div>
                      ) : (
                        <div className="divide-y divide-slate-100 dark:divide-slate-800">
                          {studentActivity.completedDpps.map((dpp) => (
                            <div key={dpp.material_id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                              <div className="min-w-0 flex-1">
                                <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                                  {dpp.subject} · Ch. {dpp.chapter_number}
                                </div>
                                <div className="text-sm font-bold text-[#0A192F] dark:text-white break-words mt-0.5">
                                  {dpp.title}
                                </div>
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                                Completed {new Date(dpp.completed_at).toLocaleDateString()}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>

                    {/* Section D: Support Tickets & Admin Replies */}
                    <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                      <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <MessageSquare className="w-4 h-4 text-[#0A192F] dark:text-amber-400" />
                          <h3 className="font-display text-sm font-bold text-[#0A192F] dark:text-white">
                            Support Tickets &amp; Replies ({(studentActivity.supportTickets || []).length})
                          </h3>
                        </div>
                      </div>
                      {!studentActivity.supportTickets || studentActivity.supportTickets.length === 0 ? (
                        <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                          This student has not raised any support tickets yet.
                        </div>
                      ) : (
                        <div className="divide-y divide-slate-100 dark:divide-slate-800">
                          {studentActivity.supportTickets.map((tkt) => {
                            const draftVal = ticketReplyDrafts[tkt.id] ?? tkt.admin_reply ?? '';
                            const isBusy = ticketBusyId === tkt.id;
                            const isResolved = tkt.status === 'Resolved';
                            return (
                              <div key={tkt.id} className="p-4 space-y-3">
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                  <div className="min-w-0 flex-1">
                                    <div className="text-sm font-bold text-[#0A192F] dark:text-white break-words">{tkt.subject}</div>
                                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                                      Submitted {new Date(tkt.created_at).toLocaleString()}
                                    </div>
                                  </div>
                                  <span
                                    className={`text-[11px] font-bold px-2.5 py-0.5 rounded-md border shrink-0 ${
                                      isResolved
                                        ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                        : tkt.status === 'Replied'
                                          ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800'
                                          : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                                    }`}
                                  >
                                    {isResolved ? 'Solved' : tkt.status}
                                  </span>
                                </div>
                                <p className="text-xs text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-xl p-3 leading-relaxed break-words">
                                  {tkt.message}
                                </p>
                                {tkt.admin_reply && (
                                  <div className="text-xs bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl p-3 space-y-1">
                                    <div className="font-semibold text-emerald-800 dark:text-emerald-300">
                                      Sent Admin Reply
                                      {tkt.replied_at ? ` · ${new Date(tkt.replied_at).toLocaleString()}` : ''}
                                    </div>
                                    <p className="text-slate-700 dark:text-slate-200 break-words">{tkt.admin_reply}</p>
                                  </div>
                                )}
                                <div className="space-y-2">
                                  <textarea
                                    rows={2}
                                    value={draftVal}
                                    onChange={(e) =>
                                      setTicketReplyDrafts((prev) => ({ ...prev, [tkt.id]: e.target.value }))
                                    }
                                    placeholder="Write reply message to student..."
                                    className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                                  />
                                  <div className="flex flex-wrap items-center gap-2">
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => handleReplySupportTicket(tkt)}
                                      className="min-h-[36px] px-3.5 rounded-xl bg-[#0A192F] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                                    >
                                      {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5 text-amber-400" />}
                                      <span>{tkt.admin_reply ? 'Update Reply' : 'Send Reply'}</span>
                                    </button>
                                    {!isResolved ? (
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => handleReplySupportTicket(tkt, { markResolved: true })}
                                        className="min-h-[36px] px-3.5 rounded-xl bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-emerald-800 disabled:opacity-50"
                                      >
                                        <CheckCircle2 className="w-3.5 h-3.5" />
                                        <span>Reply &amp; Mark Solved</span>
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => handleReplySupportTicket(tkt, { nextStatus: 'Open' })}
                                        className="min-h-[36px] px-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50"
                                      >
                                        Reopen Ticket
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </section>
                  </>
                ) : null}
              </div>
            ) : (
              <>
                {/* Support Tickets Inbox in Student Activity */}
                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                  <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <MessageSquare className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                      <span className="font-display text-sm font-bold text-[#0A192F] dark:text-white">
                        Student Support Tickets ({supportTickets.filter((t) => t.status !== 'Resolved').length} Active · {supportTickets.length} Total)
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {[
                        { id: 'all' as const, label: 'All' },
                        { id: 'open' as const, label: 'Open / Replied' },
                        { id: 'resolved' as const, label: 'Solved' },
                      ].map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setTicketFilter(f.id)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition ${
                            ticketFilter === f.id
                              ? 'bg-[#0A192F] text-amber-400 border-[#0A192F] dark:border-amber-400'
                              : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-300'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  {(() => {
                    const filteredTickets = supportTickets.filter((t) => {
                      if (ticketFilter === 'open') return t.status !== 'Resolved';
                      if (ticketFilter === 'resolved') return t.status === 'Resolved';
                      return true;
                    });
                    if (filteredTickets.length === 0) {
                      return (
                        <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                          {supportTickets.length === 0
                            ? 'No student support tickets submitted yet.'
                            : 'No tickets match this filter.'}
                        </div>
                      );
                    }
                    return (
                      <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[520px] overflow-y-auto">
                        {filteredTickets.map((tkt) => {
                          const draftVal = ticketReplyDrafts[tkt.id] ?? tkt.admin_reply ?? '';
                          const isBusy = ticketBusyId === tkt.id;
                          const isResolved = tkt.status === 'Resolved';
                          return (
                            <div key={tkt.id} className="p-4 space-y-3">
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="flex items-start gap-3 min-w-0 flex-1">
                                  <StudentAvatar
                                    fullName={tkt.student_name || 'Student'}
                                    avatarUrl={tkt.student_avatar_url}
                                    size="sm"
                                  />
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="font-bold text-xs text-[#0A192F] dark:text-white truncate">
                                        {tkt.student_name || 'Student'}
                                      </span>
                                      {tkt.student_code && (
                                        <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                                          {tkt.student_code}
                                        </span>
                                      )}
                                      {tkt.student_mobile && (
                                        <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                          +91 {tkt.student_mobile}
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-sm font-bold text-[#0A192F] dark:text-white mt-0.5 break-words">
                                      {tkt.subject}
                                    </div>
                                    <div className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                                      {new Date(tkt.created_at).toLocaleString()}
                                    </div>
                                  </div>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span
                                    className={`text-[11px] font-bold px-2.5 py-0.5 rounded-md border ${
                                      isResolved
                                        ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                        : tkt.status === 'Replied'
                                          ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800'
                                          : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                                    }`}
                                  >
                                    {isResolved ? 'Solved' : tkt.status}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => openStudentActivity(tkt.user_id)}
                                    className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-semibold text-[#0A192F] dark:text-slate-200"
                                  >
                                    View Profile
                                  </button>
                                </div>
                              </div>

                              <p className="text-xs text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-xl p-3 leading-relaxed break-words">
                                {tkt.message}
                              </p>

                              {tkt.admin_reply && (
                                <div className="text-xs bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl p-3 space-y-1">
                                  <div className="font-semibold text-emerald-800 dark:text-emerald-300">
                                    Admin Reply
                                    {tkt.replied_at ? ` · ${new Date(tkt.replied_at).toLocaleString()}` : ''}
                                  </div>
                                  <p className="text-slate-700 dark:text-slate-200 break-words">{tkt.admin_reply}</p>
                                </div>
                              )}

                              <div className="space-y-2">
                                <textarea
                                  rows={2}
                                  value={draftVal}
                                  onChange={(e) =>
                                    setTicketReplyDrafts((prev) => ({ ...prev, [tkt.id]: e.target.value }))
                                  }
                                  placeholder="Reply to solve this student's problem..."
                                  className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                                />
                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleReplySupportTicket(tkt)}
                                    className="min-h-[36px] px-3.5 rounded-xl bg-[#0A192F] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                                  >
                                    {isBusy ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    ) : (
                                      <Send className="w-3.5 h-3.5 text-amber-400" />
                                    )}
                                    <span>{tkt.admin_reply ? 'Update Reply' : 'Send Reply'}</span>
                                  </button>
                                  {!isResolved ? (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => handleReplySupportTicket(tkt, { markResolved: true })}
                                      className="min-h-[36px] px-3.5 rounded-xl bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-emerald-800 disabled:opacity-50"
                                    >
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      <span>Reply &amp; Mark Solved</span>
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => handleReplySupportTicket(tkt, { nextStatus: 'Open' })}
                                      className="min-h-[36px] px-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50"
                                    >
                                      Reopen Ticket
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <form onSubmit={searchStudents} className="flex flex-1 min-w-[240px] gap-2">
                    <div className="relative flex-1 min-w-0">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={searchQ}
                        onChange={(e) => setSearchQ(e.target.value)}
                        placeholder="Search by student name, mobile, or ID..."
                        className="w-full min-w-0 h-11 pl-10 pr-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white text-sm"
                      />
                    </div>
                    <button
                      type="submit"
                      className="px-4 sm:px-5 rounded-xl bg-[#0A192F] dark:bg-slate-800 text-white text-xs font-semibold shrink-0"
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

                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                  {(() => {
                    const onlineCount = students.filter((s) => Boolean(s.is_online)).length;
                    const inactiveCount = students.length - onlineCount;
                    const visibleStudents = students.filter((s) => {
                      if (presenceFilter === 'online') return Boolean(s.is_online);
                      if (presenceFilter === 'offline') return !s.is_online;
                      return true;
                    });
                    return (
                      <>
                        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
                          <div>
                            <span className="font-display text-sm font-bold text-[#0A192F] dark:text-white">
                              Registered Students — Individual Activity ({visibleStudents.length})
                            </span>
                            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mt-0.5">
                              Live App Presence · {onlineCount} active in foreground · {inactiveCount} inactive
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {[
                              { id: 'all' as const, label: `All (${students.length})` },
                              { id: 'online' as const, label: `Active Now (${onlineCount})` },
                              { id: 'offline' as const, label: `Inactive (${inactiveCount})` },
                            ].map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => setPresenceFilter(opt.id)}
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition inline-flex items-center gap-1.5 ${
                                  presenceFilter === opt.id
                                    ? 'bg-[#0A192F] text-amber-400 border-[#0A192F] dark:border-amber-400'
                                    : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-300'
                                }`}
                              >
                                {opt.id === 'online' && (
                                  <span className="w-1.5 h-1.5 rounded-sm bg-emerald-500" />
                                )}
                                <span>{opt.label}</span>
                              </button>
                            ))}
                            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 ml-1">
                              {studentsCloudSynced ? '· Synced' : ''}
                            </span>
                          </div>
                        </div>
                        {visibleStudents.length === 0 ? (
                          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                            {students.length === 0
                              ? 'No students registered yet.'
                              : presenceFilter === 'online'
                                ? 'No students are currently active on the app.'
                                : 'No inactive students match your filter.'}
                          </div>
                        ) : (
                          <div className="divide-y divide-slate-100 dark:divide-slate-800">
                            {visibleStudents.map((s) => (
                              <div key={s.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                <div className="flex items-start gap-3 min-w-0 flex-1">
                                  <StudentAvatar fullName={s.full_name} avatarUrl={s.avatar_url} size="md" />
                                  <div className="min-w-0 flex-1 space-y-1.5">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="font-semibold text-sm text-[#0A192F] dark:text-white break-words">{s.full_name}</span>
                                      <span
                                        className={`text-[10px] font-bold px-2 py-0.5 rounded-md inline-flex items-center gap-1.5 border ${
                                          s.is_online
                                            ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700'
                                        }`}
                                      >
                                        <span
                                          className={`w-1.5 h-1.5 rounded-sm ${
                                            s.is_online ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
                                          }`}
                                        />
                                        <span>{s.is_online ? 'Active Now' : 'Inactive'}</span>
                                      </span>
                                      <span
                                        className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                                          s.is_active === 1
                                            ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                            : 'bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300'
                                        }`}
                                      >
                                        {s.is_active === 1 ? 'Account Active' : 'Suspended'}
                                      </span>
                                      <span
                                        className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                                          s.batch_unlocked === 1
                                            ? 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300'
                                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                                        }`}
                                      >
                                        {s.batch_unlocked === 1 ? 'Unlocked' : 'Locked'}
                                      </span>
                                    </div>
                                    <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums break-all">
                                      {s.student_code} · +91 {s.mobile} {s.email ? `· ${s.email}` : ''}
                                    </div>
                                    <div className="text-[11px] font-medium">
                                      {s.is_online ? (
                                        <span className="text-emerald-700 dark:text-emerald-400">
                                          Using App · {s.presence_activity || 'Active in foreground'}
                                        </span>
                                      ) : s.presence_updated_at ? (
                                        <span className="text-slate-500 dark:text-slate-400">
                                          Background / Offline · Last active {new Date(s.presence_updated_at).toLocaleString()}
                                        </span>
                                      ) : (
                                        <span className="text-slate-500 dark:text-slate-400">
                                          Background / Offline
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] tabular-nums">
                                      <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-medium">
                                        Lectures Watched: {s.watched_lectures_count ?? s.completed_lectures} ({s.completed_lectures} done)
                                      </span>
                                      <span className="px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 font-medium">
                                        Tests Attempted: {s.test_attempts_count} ({s.avg_test_score_percent ?? 0}% avg)
                                      </span>
                                      <span className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 font-medium">
                                        DPPs Completed: {s.completed_dpps_count ?? 0}
                                      </span>
                                      {(s.total_tickets_count ?? 0) > 0 && (
                                        <span
                                          className={`px-2 py-0.5 rounded-md font-semibold ${
                                            (s.open_tickets_count ?? 0) > 0
                                              ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                                              : 'bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800'
                                          }`}
                                        >
                                          {(s.open_tickets_count ?? 0) > 0
                                            ? `${s.open_tickets_count} Active Ticket${s.open_tickets_count === 1 ? '' : 's'}`
                                            : `${s.total_tickets_count} Ticket${s.total_tickets_count === 1 ? '' : 's'} Solved`}
                                        </span>
                                      )}
                                    </div>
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
                                        ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                                        : 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
                                    }`}
                                  >
                                    {s.is_active === 1 ? 'Suspend' : 'Activate'}
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>
              </>
            )}
          </div>
        )}

        {/* 2. COURSE MANAGEMENT */}
        {tab === 'course' && (
          <div className="grid lg:grid-cols-2 gap-6">
            <form onSubmit={handleSaveCourse} className="min-w-0 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-base font-bold text-[#0A192F] dark:text-white">
                  {editingCourseId ? 'Edit Course' : 'Add New Course'}
                </h2>
                {editingCourseId && (
                  <button
                    type="button"
                    onClick={resetCourseForm}
                    className="text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-[#0A192F] dark:hover:text-white"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Course / Batch Name</label>
                <input
                  type="text"
                  required
                  value={courseTitle}
                  onChange={(e) => setCourseTitle(e.target.value)}
                  placeholder="Enter course title"
                  className="w-full min-w-0 h-11 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm"
                />
              </div>
              <div className="grid sm:grid-cols-2 gap-4">
                <div className="min-w-0">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Class</label>
                  <input
                    type="text"
                    required
                    value={courseClass}
                    onChange={(e) => setCourseClass(e.target.value)}
                    placeholder="e.g., 10th"
                    className="w-full min-w-0 h-11 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Academic Session</label>
                  <input
                    type="text"
                    value={courseSession}
                    onChange={(e) => setCourseSession(e.target.value)}
                    placeholder="e.g., 2026-27 (optional)"
                    className="w-full min-w-0 h-11 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Course Description</label>
                <textarea
                  rows={3}
                  value={courseDesc}
                  onChange={(e) => setCourseDesc(e.target.value)}
                  placeholder="Describe the subjects and materials covered in this course..."
                  className="w-full min-w-0 p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Access Key (Optional — leave blank for Free Course)
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={courseAccessKey}
                    onChange={(e) => setCourseAccessKey(e.target.value)}
                    placeholder="Leave blank for Free Course, or enter key (e.g. ABHAY2027)"
                    className="w-full min-w-0 h-11 pl-10 pr-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm font-mono"
                  />
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  If left blank, this course will be visible as a Free Course for all students. If set, students must enter this exact Access Key to unlock it.
                </p>
              </div>
              <div className="min-w-0">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Optional Course Banner Image
                </label>
                <input
                  key={bannerFileKey}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleBannerUpload}
                  className="w-full max-w-full text-xs text-slate-600 dark:text-slate-300 file:mr-2.5 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-[#0A192F] file:text-white file:text-xs file:font-semibold"
                />
              </div>

              {/* Course Modules Editor */}
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-[#0A192F] dark:text-white">
                      Course Modules ({courseModulesDraft.length})
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Add, rename, reorder, or remove modules inside this course.
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleOpenAddCourseModForm}
                      className="px-2.5 py-1.5 rounded-lg bg-[#0A192F] dark:bg-amber-400 text-amber-400 dark:text-[#0A192F] text-[11px] font-bold inline-flex items-center gap-1"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Add Module</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCourseModulesDraft(cloneDefaultCourseModules())}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Defaults</span>
                    </button>
                  </div>
                </div>

                {showCourseModForm && (
                  <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-600/50 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-[#0A192F] dark:text-white">
                        {courseModEditingId ? 'Edit Module' : 'New Module'}
                      </span>
                      <button
                        type="button"
                        onClick={resetCourseModInlineForm}
                        className="p-1 text-slate-400 hover:text-slate-700"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {!courseModEditingId && (
                      <div className="flex flex-wrap gap-1">
                        {PRESET_COURSE_MODULES.filter(
                          (p) => !courseModulesDraft.some((existing) => existing.category === p.category)
                        ).map((preset) => (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => {
                              setCourseModTitle(preset.title);
                              setCourseModSubtitle(preset.subtitle);
                              setCourseModKind(preset.kind);
                              setCourseModCategory(preset.category);
                              setCourseModIconKey((preset.iconKey as CourseModuleIconKey) || 'folder');
                            }}
                            className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 hover:bg-amber-100 dark:hover:bg-amber-950/60 text-[10px] font-semibold text-slate-700 dark:text-slate-200"
                          >
                            + {preset.title}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="grid sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={courseModTitle}
                        onChange={(e) => {
                          const val = e.target.value;
                          setCourseModTitle(val);
                          if (!courseModEditingId && courseModKind === 'category') {
                            setCourseModCategory(sanitizeCourseModuleSlug(val));
                          }
                        }}
                        placeholder="Module name (e.g. DPPs, Mind Maps)"
                        className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-xs"
                      />
                      <input
                        type="text"
                        value={courseModSubtitle}
                        onChange={(e) => setCourseModSubtitle(e.target.value)}
                        placeholder="Short subtitle"
                        className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-xs"
                      />
                    </div>
                    <div className="grid sm:grid-cols-2 gap-2">
                      <select
                        value={courseModKind}
                        onChange={(e) => {
                          const nextKind = e.target.value === 'tests' ? 'tests' : 'category';
                          setCourseModKind(nextKind);
                          if (nextKind === 'tests') {
                            setCourseModCategory('tests');
                            setCourseModIconKey('clipboard_list');
                          }
                        }}
                        className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-xs"
                      >
                        <option value="category">Study Materials Category</option>
                        <option value="tests">Timed Tests Section</option>
                      </select>
                      <select
                        value={courseModIconKey}
                        onChange={(e) => setCourseModIconKey(e.target.value as CourseModuleIconKey)}
                        className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-xs"
                      >
                        {COURSE_MODULE_ICON_OPTIONS.map((opt) => (
                          <option key={opt.key} value={opt.key}>
                            Icon: {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={resetCourseModInlineForm}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleSaveCourseModItem}
                        className="px-3 py-1.5 rounded-lg bg-[#0A192F] dark:bg-amber-400 text-amber-400 dark:text-[#0A192F] text-[11px] font-bold"
                      >
                        {courseModEditingId ? 'Apply Change' : 'Add to Course'}
                      </button>
                    </div>
                  </div>
                )}

                {courseModulesDraft.length === 0 ? (
                  <div className="p-4 text-center text-[11px] text-slate-500 dark:text-slate-400 border border-dashed border-slate-300 dark:border-slate-700 rounded-xl">
                    No modules in this course. Click "Add Module" or "Defaults" to add modules.
                  </div>
                ) : (
                  <div
                    ref={courseModDrag.containerRef}
                    className="max-h-60 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-700 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    {courseModDrag.displayItems.map((mod, idx) => {
                      const ModIcon = getModuleIconComponent(mod.iconKey);
                      const isHeld = courseModDrag.draggingId === mod.id;
                      return (
                        <div
                          key={mod.id}
                          {...courseModDrag.getItemProps(mod.id)}
                          className={`px-3 py-2 flex items-center justify-between gap-2 transition ${
                            isHeld
                              ? 'bg-amber-50 dark:bg-amber-950/50 ring-2 ring-amber-400 relative z-10 cursor-grabbing'
                              : 'cursor-grab'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <GripVertical className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <div className="w-7 h-7 rounded-lg bg-[#0A192F] text-amber-400 flex items-center justify-center shrink-0">
                              <ModIcon className="w-3.5 h-3.5" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-[#0A192F] dark:text-white truncate">
                                {mod.title}
                              </div>
                              <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                                {mod.subtitle} · {mod.kind === 'tests' ? 'Tests' : mod.category}
                              </div>
                            </div>
                          </div>
                          <div data-no-drag="true" className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => handleMoveCourseMod(idx, -1)}
                              aria-label="Move module up"
                              className="p-1 rounded text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === courseModDrag.displayItems.length - 1}
                              onClick={() => handleMoveCourseMod(idx, 1)}
                              aria-label="Move module down"
                              className="p-1 rounded text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleEditCourseModItem(mod)}
                              aria-label="Edit module"
                              className="p-1 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveCourseMod(mod.id)}
                              aria-label="Remove module"
                              className="p-1 rounded text-red-600 hover:bg-red-50 dark:hover:bg-red-950/50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={isSavingCourse}
                className="w-full h-11 rounded-xl bg-[#0A192F] dark:bg-amber-400 text-amber-400 dark:text-[#0A192F] text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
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

            <div className="min-w-0 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[600px]">
              <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 font-display text-sm font-bold text-[#0A192F] dark:text-white">
                Courses ({courses.length})
              </div>
              <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                {courses.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    No courses created yet. Use the form to add your first course.
                  </div>
                ) : (
                  courses.map((c) => (
                    <div key={c.id} className="p-4 flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 truncate">
                            Class {c.class_name}
                            {c.academic_session ? ` · Session ${c.academic_session}` : ''}
                          </span>
                          {c.has_access_key ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300">
                              <Lock className="w-3 h-3" />
                              <span>Key Protected</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Free Course</span>
                            </span>
                          )}
                          <span className="inline-flex items-center text-[10px] font-bold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                            {Array.isArray(c.modules) ? c.modules.length : 9} Modules
                          </span>
                        </div>
                        <div className="text-sm font-bold text-[#0A192F] dark:text-white break-words mt-0.5">{c.title}</div>
                        {c.description && (
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-2 break-words">{c.description}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleEditCourse(c)}
                          aria-label="Edit course"
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#0A192F] dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={busyId === c.id}
                          onClick={() => handleDeleteCourse(c.id)}
                          aria-label="Delete course"
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/50 disabled:opacity-50"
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
            <form onSubmit={handleSaveMaterial} noValidate className="min-w-0 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3.5 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-base font-bold text-[#0A192F] dark:text-white">
                  {editingMaterialId ? 'Edit Study Content' : 'Add Study Content'}
                </h2>
                <div className="flex items-center gap-2">
                  {editingMaterialId && (
                    <button
                      type="button"
                      onClick={resetMaterialForm}
                      className="text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-[#0A192F] dark:hover:text-white"
                    >
                      Cancel Edit
                    </button>
                  )}
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    {matCategory === 'lectures' ? 'Video Lecture' : 'Library Material'}
                  </span>
                </div>
              </div>

              {materialError && (
                <div className="rounded-xl bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 p-3.5 flex items-start gap-2.5 text-red-800 dark:text-red-200 text-xs">
                  <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold">Publishing Failed</p>
                    <p className="mt-0.5 break-words leading-relaxed">{materialError}</p>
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
                <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 p-3.5 flex items-start gap-2.5 text-emerald-800 dark:text-emerald-200 text-xs">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold">Synced to Supabase Cloud!</p>
                    <p className="mt-0.5 break-words leading-relaxed">{materialSuccess}</p>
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
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Target Course / Batch</label>
                  <select
                    value={matCourseId}
                    onChange={(e) => {
                      setMatCourseId(e.target.value);
                      setMatFolderId('');
                      setValidationErrors((prev) => ({ ...prev, course: '' }));
                    }}
                    className="w-full min-w-0 h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-sm bg-white dark:bg-slate-800 dark:text-white"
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
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Content Category *</label>
                  <select
                    value={matCategory}
                    onChange={(e) => {
                      setMatCategory(e.target.value as MaterialCategory);
                      setMatFolderId('');
                      setValidationErrors({});
                    }}
                    className="w-full min-w-0 h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-sm bg-white dark:bg-slate-800 dark:text-white font-medium"
                  >
                    {(() => {
                      const merged = [...CATEGORIES];
                      const seen = new Set<string>(merged.map((c) => c.value));
                      const sourceCourses = matCourseId
                        ? courses.filter((c) => c.id === matCourseId)
                        : courses;
                      for (const crs of sourceCourses) {
                        for (const mod of crs.modules || []) {
                          if (mod.kind === 'category' && mod.category && !seen.has(mod.category)) {
                            seen.add(mod.category);
                            merged.push({ value: mod.category as MaterialCategory, label: mod.title });
                          }
                        }
                      }
                      if (matCategory && !seen.has(matCategory)) {
                        merged.push({
                          value: matCategory,
                          label: matCategory.replace(/_/g, ' '),
                        });
                      }
                      return merged.map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.label}
                        </option>
                      ));
                    })()}
                  </select>
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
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
                    className={`w-full min-w-0 h-11 px-3.5 rounded-xl border text-sm transition-colors bg-white dark:bg-slate-800 dark:text-white ${
                      validationErrors.subject
                        ? 'border-red-500 bg-red-50/20 ring-1 ring-red-400 focus:outline-none'
                        : 'border-slate-200 dark:border-slate-700 focus:border-[#0A192F]'
                    }`}
                  />
                  {validationErrors.subject && (
                    <p className="text-[11px] text-red-600 font-medium mt-1">{validationErrors.subject}</p>
                  )}
                </div>
              </div>

              {/* Nested Course Module Folder Picker + Inline Creator */}
              {matCategory !== 'downloads' && (
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-bold text-[#0A192F] dark:text-white flex items-center gap-1.5">
                      <Folder className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      <span>Module Folder / Subfolder (Optional)</span>
                    </label>
                    <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">Unlimited Nesting</span>
                  </div>
                  <select
                    value={matFolderId}
                    onChange={(e) => setMatFolderId(e.target.value)}
                    className="w-full min-w-0 h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-900 dark:text-white"
                  >
                    <option value="">
                      Root (Top Level of{' '}
                      {CATEGORIES.find((c) => c.value === matCategory)?.label ||
                        courses
                          .flatMap((c) => c.modules || [])
                          .find((m) => m.category === matCategory)?.title ||
                        matCategory.replace(/_/g, ' ')}
                      )
                    </option>
                    {buildFolderTreeOptions(adminFolders).map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-0.5">
                    <select
                      value={modFolderParentId}
                      onChange={(e) => setModFolderParentId(e.target.value)}
                      className="sm:col-span-5 h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-900 dark:text-white"
                      aria-label="Parent folder for new folder"
                    >
                      <option value="">Inside: Root Level</option>
                      {buildFolderTreeOptions(adminFolders).map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          Inside: {opt.label.trim()}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={newModFolderTitle}
                      onChange={(e) => setNewModFolderTitle(e.target.value)}
                      placeholder="New folder or subfolder name..."
                      className="sm:col-span-5 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-900 dark:text-white"
                    />
                    <button
                      type="button"
                      disabled={creatingModFolder || !newModFolderTitle.trim()}
                      onClick={handleCreateModuleFolder}
                      className="sm:col-span-2 h-9 px-3 rounded-lg bg-[#0A192F] text-amber-400 text-xs font-bold inline-flex items-center justify-center gap-1 disabled:opacity-50"
                    >
                      {creatingModFolder ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FolderPlus className="w-3.5 h-3.5" />}
                      <span>Add</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Downloads Library Nested Folder Assignment */}
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2">
                <label className="block text-xs font-bold text-[#0A192F] dark:text-white">
                  Downloads Page Folder (Optional — Mirror on Student My Downloads)
                </label>
                <select
                  value={matDownloadFolderId}
                  onChange={(e) => setMatDownloadFolderId(e.target.value)}
                  className="w-full min-w-0 h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-900 dark:text-white"
                >
                  <option value="">None (Show by module category only)</option>
                  {buildFolderTreeOptions(downloadFolders).map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Resource Title *</label>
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
                  className={`w-full min-w-0 h-11 px-4 rounded-xl border text-sm transition-colors bg-white dark:bg-slate-800 dark:text-white ${
                    validationErrors.title
                      ? 'border-red-500 bg-red-50/20 ring-1 ring-red-400 focus:outline-none'
                      : 'border-slate-200 dark:border-slate-700 focus:border-[#0A192F]'
                  }`}
                />
                {validationErrors.title && (
                  <p className="text-[11px] text-red-600 font-medium mt-1">{validationErrors.title}</p>
                )}
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Educator Name (Optional)</label>
                  <input
                    type="text"
                    value={matTeacher}
                    onChange={(e) => setMatTeacher(e.target.value)}
                    placeholder="e.g. Abhishek Sir"
                    className="w-full min-w-0 h-11 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Chapter #</label>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={matChapter}
                    onChange={(e) => setMatChapter(Number(e.target.value))}
                    placeholder="Chapter #"
                    className="w-full min-w-0 h-11 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm"
                  />
                </div>
              </div>

              {matCategory === 'lectures' && (
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Lecture Duration in Minutes (Optional)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={600}
                      value={matDurationMins}
                      onChange={(e) => setMatDurationMins(e.target.value)}
                      placeholder="e.g. 45"
                      className="w-full min-w-0 h-11 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Lecture Date &amp; Time
                    </label>
                    <input
                      type="datetime-local"
                      value={matCreatedAt}
                      onChange={(e) => setMatCreatedAt(e.target.value)}
                      className="w-full min-w-0 max-w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-xs"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Description (Optional)</label>
                <textarea
                  rows={2}
                  value={matDesc}
                  onChange={(e) => setMatDesc(e.target.value)}
                  placeholder="Key concepts, syllabus topics covered, or notes..."
                  className="w-full min-w-0 p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm"
                />
              </div>

              {matCategory === 'lectures' ? (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Video URL {uploadedFileObj ? '(Optional when file uploaded)' : '*'}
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
                    className={`w-full min-w-0 h-11 px-4 rounded-xl border text-sm transition-colors bg-white dark:bg-slate-800 dark:text-white ${
                      validationErrors.videoUrl
                        ? 'border-red-500 bg-red-50/20 ring-1 ring-red-400 focus:outline-none'
                        : 'border-slate-200 dark:border-slate-700 focus:border-[#0A192F]'
                    }`}
                  />
                  {validationErrors.videoUrl && (
                    <p className="text-[11px] text-red-600 font-medium mt-1">{validationErrors.videoUrl}</p>
                  )}
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    PDF / Resource URL {uploadedFileObj || matContentBody.trim() ? '(Optional)' : '*'}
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
                    className={`w-full min-w-0 h-11 px-4 rounded-xl border text-sm transition-colors bg-white dark:bg-slate-800 dark:text-white ${
                      validationErrors.fileUrl
                        ? 'border-red-500 bg-red-50/20 ring-1 ring-red-400 focus:outline-none'
                        : 'border-slate-200 dark:border-slate-700 focus:border-[#0A192F]'
                    }`}
                  />
                  {validationErrors.fileUrl && (
                    <p className="text-[11px] text-red-600 font-medium mt-1">{validationErrors.fileUrl}</p>
                  )}
                </div>
              )}

              <div className="min-w-0">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Optional File Upload (PDF, Docs, Images, or Video up to 50 MB)
                </label>
                <input
                  key={`file-${contentFileKey}`}
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.ppt,.pptx,.txt,.mp4,.webm,.mov,.m4v,.mkv,.m3u8,application/pdf,image/*,video/*,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation,text/plain"
                  onChange={(e) => {
                    handleFileUpload(e);
                    if (validationErrors.videoUrl || validationErrors.fileUrl) {
                      setValidationErrors((prev) => ({ ...prev, videoUrl: '', fileUrl: '' }));
                    }
                  }}
                  className="w-full max-w-full text-xs text-slate-600 dark:text-slate-300 file:mr-2.5 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-[#0A192F] file:text-white file:text-xs file:font-semibold"
                />
                {uploadedFileObj && (
                  <div className="mt-1.5 flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                    <span className="truncate">
                      File ready: {uploadedFileName || uploadedFileObj.name} (
                      {Math.max(0.1, Number((uploadedFileObj.size / (1024 * 1024)).toFixed(1)))} MB)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setUploadedFileObj(null);
                        setUploadedFileName('');
                        setContentFileKey((k) => k + 1);
                      }}
                      className="text-red-600 dark:text-red-400 hover:underline shrink-0"
                    >
                      Clear
                    </button>
                  </div>
                )}
              </div>

              {matCategory === 'lectures' && (
                <>
                  <div className="min-w-0">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Optional Video Thumbnail
                    </label>
                    <input
                      key={`thumb-${contentFileKey}`}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleThumbnailUpload}
                      className="w-full max-w-full text-xs text-slate-600 dark:text-slate-300 file:mr-2.5 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-[#0A192F] file:text-white file:text-xs file:font-semibold"
                    />
                  </div>

                  {/* Optional Lecture Notes Attachment */}
                  <div className="p-3.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-bold text-[#0A192F] dark:text-amber-300 flex items-center gap-1.5">
                        <Paperclip className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                        <span>Attach Notes to This Lecture (Optional)</span>
                      </div>
                      {(matAttachedNoteTitle || matAttachedNoteFileUrl || uploadedNoteFileObj) && (
                        <button
                          type="button"
                          onClick={() => {
                            setMatAttachedNoteTitle('');
                            setMatAttachedNoteFileUrl('');
                            setUploadedNoteFileObj(null);
                            setUploadedNoteFileName('');
                            setNoteFileKey((k) => k + 1);
                          }}
                          className="text-[11px] font-semibold text-red-600 hover:underline"
                        >
                          Clear Notes
                        </button>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Students will see these attached notes right below this lecture player.
                    </p>
                    <input
                      type="text"
                      value={matAttachedNoteTitle}
                      onChange={(e) => setMatAttachedNoteTitle(e.target.value)}
                      placeholder="Attached Notes Title (e.g. Lecture 1 Handwritten Notes)"
                      className="w-full h-10 px-3 rounded-lg border border-amber-200 dark:border-slate-700 bg-white dark:bg-slate-900 dark:text-white text-xs"
                    />
                    <input
                      type="text"
                      value={matAttachedNoteFileUrl}
                      onChange={(e) => setMatAttachedNoteFileUrl(e.target.value)}
                      placeholder="Notes PDF URL (or upload a PDF below)"
                      className="w-full h-10 px-3 rounded-lg border border-amber-200 dark:border-slate-700 bg-white dark:bg-slate-900 dark:text-white text-xs"
                    />
                    <input
                      key={`note-${noteFileKey}`}
                      type="file"
                      accept="application/pdf,.pdf,.doc,.docx,.ppt,.pptx,.txt,.png,.jpg,.jpeg,.webp,image/*"
                      onChange={handleNoteFileUpload}
                      className="w-full max-w-full text-xs text-slate-600 dark:text-slate-300 file:mr-2.5 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-amber-400 file:text-[#0A192F] file:text-xs file:font-bold"
                    />
                    {uploadedNoteFileObj && (
                      <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                        Notes file ready ({uploadedNoteFileName || uploadedNoteFileObj.name} ·{' '}
                        {Math.max(0.1, Number((uploadedNoteFileObj.size / (1024 * 1024)).toFixed(1)))} MB) to upload with this lecture.
                      </div>
                    )}
                  </div>
                </>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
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
                  className="w-full min-w-0 p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm"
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
                    <span className="truncate px-2">
                      {uploadProgressLabel ||
                        `${editingMaterialId ? 'Saving' : 'Publishing'} ${matCategory === 'lectures' ? 'Lecture' : 'Material'}...`}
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

            {/* Right Column: Library Materials + Nested Folder Organizers */}
            <div className="min-w-0 space-y-5">
              {/* Downloads Page Nested Folder Manager */}
              <div className="min-w-0 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <FolderPlus className="w-4 h-4 text-amber-500 shrink-0" />
                    <h3 className="font-display text-sm font-bold text-[#0A192F] dark:text-white">
                      Downloads Page Folders (Nested)
                    </h3>
                  </div>
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Mirrored on My Downloads
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                  <select
                    value={dlFolderParentId}
                    onChange={(e) => setDlFolderParentId(e.target.value)}
                    className="sm:col-span-5 h-10 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 dark:text-white"
                    aria-label="Downloads parent folder"
                  >
                    <option value="">Inside: Top Level</option>
                    {buildFolderTreeOptions(downloadFolders).map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        Inside: {opt.label.trim()}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={newDlFolderTitle}
                    onChange={(e) => setNewDlFolderTitle(e.target.value)}
                    placeholder="Downloads folder / subfolder name..."
                    className="sm:col-span-5 h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 dark:text-white"
                  />
                  <button
                    type="button"
                    disabled={creatingDlFolder || !newDlFolderTitle.trim()}
                    onClick={handleCreateDownloadFolder}
                    className="sm:col-span-2 h-10 px-3 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold inline-flex items-center justify-center gap-1 disabled:opacity-50"
                  >
                    {creatingDlFolder ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                    <span>Create</span>
                  </button>
                </div>

                {downloadFolders.length > 0 && (
                  <div
                    ref={dlFolderDrag.containerRef}
                    className="max-h-40 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-100 dark:border-slate-800 rounded-xl"
                  >
                    {dlFolderDrag.displayItems.map((opt) => {
                      const isHeld = dlFolderDrag.draggingId === opt.id;
                      return (
                        <div
                          key={opt.id}
                          {...dlFolderDrag.getItemProps(opt.id)}
                          className={`px-3 py-2 flex items-start justify-between gap-2 text-xs min-w-0 transition ${
                            isHeld
                              ? 'bg-amber-50 dark:bg-amber-950/50 ring-2 ring-amber-400 relative z-10 cursor-grabbing'
                              : 'cursor-grab'
                          }`}
                        >
                          <div className="flex items-start gap-2 min-w-0 flex-1">
                            <GripVertical className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                            <Folder className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                            <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere] whitespace-normal leading-snug font-medium text-[#0A192F] dark:text-slate-200">
                              {opt.label}
                            </span>
                          </div>
                          {confirmDeleteFolderId === opt.id ? (
                            <div data-no-drag="true" className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleDeleteFolderConfirmed(opt.id, 'downloads')}
                                className="px-2 py-1 rounded bg-red-600 text-white text-[10px] font-bold"
                              >
                                Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteFolderId(null)}
                                className="px-2 py-1 rounded bg-slate-200 dark:bg-slate-700 text-[10px] font-semibold"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              data-no-drag="true"
                              onClick={() => setConfirmDeleteFolderId(opt.id)}
                              className="p-1 text-slate-400 hover:text-red-600 shrink-0"
                              aria-label={`Delete folder ${opt.title}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Module Folders Summary (for selected category) */}
              {adminFolders.length > 0 && matCategory !== 'downloads' && (
                <div className="min-w-0 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-2 shadow-sm">
                  <div className="text-xs font-bold text-[#0A192F] dark:text-white">
                    Folders in{' '}
                    {CATEGORIES.find((c) => c.value === matCategory)?.label ||
                      courses
                        .flatMap((c) => c.modules || [])
                        .find((m) => m.category === matCategory)?.title ||
                      matCategory.replace(/_/g, ' ')}{' '}
                    ({adminFolders.length})
                  </div>
                  <div
                    ref={modFolderDrag.containerRef}
                    className="max-h-36 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-100 dark:border-slate-800 rounded-xl"
                  >
                    {modFolderDrag.displayItems.map((opt) => {
                      const isHeld = modFolderDrag.draggingId === opt.id;
                      return (
                        <div
                          key={opt.id}
                          {...modFolderDrag.getItemProps(opt.id)}
                          className={`px-3 py-2 flex items-start justify-between gap-2 text-xs min-w-0 transition ${
                            isHeld
                              ? 'bg-amber-50 dark:bg-amber-950/50 ring-2 ring-amber-400 relative z-10 cursor-grabbing'
                              : 'cursor-grab'
                          }`}
                        >
                          <div className="flex items-start gap-2 min-w-0 flex-1">
                            <GripVertical className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                            <Folder className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                            <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere] whitespace-normal leading-snug font-medium text-[#0A192F] dark:text-slate-200">
                              {opt.label}
                            </span>
                          </div>
                          {confirmDeleteFolderId === opt.id ? (
                            <div data-no-drag="true" className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleDeleteFolderConfirmed(opt.id, 'module')}
                                className="px-2 py-1 rounded bg-red-600 text-white text-[10px] font-bold"
                              >
                                Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteFolderId(null)}
                                className="px-2 py-1 rounded bg-slate-200 dark:bg-slate-700 text-[10px] font-semibold"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              data-no-drag="true"
                              onClick={() => setConfirmDeleteFolderId(opt.id)}
                              className="p-1 text-slate-400 hover:text-red-600 shrink-0"
                              aria-label={`Delete folder ${opt.title}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Real-time Cloud Materials List */}
              <div className="min-w-0 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[600px] shadow-sm">
                <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 font-display text-sm font-bold text-[#0A192F] dark:text-white flex items-center justify-between">
                  <span>Library Materials ({materials.length})</span>
                  <span className="text-xs font-normal text-slate-500 dark:text-slate-400">Cloud synced</span>
                </div>
                <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                  {materials.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                      No study materials uploaded yet. Use the form to publish lectures, DPPs, PYQs, or e-books.
                    </div>
                  ) : (
                    materials.map((m) => {
                      const dlPath = getFolderPathLabel(downloadFolders, m.download_folder_id);
                      return (
                        <div key={m.id} className="p-3.5 space-y-2 hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition-colors">
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 uppercase tracking-wider">
                                  {m.category.replace(/_/g, ' ')}
                                </span>
                                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 truncate">
                                  {m.subject}
                                  {m.teacher_name ? ` · ${m.teacher_name}` : ''}
                                </span>
                                {m.attached_note_title && (
                                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300">
                                    +Notes
                                  </span>
                                )}
                              </div>
                              <div className="text-xs font-bold text-[#0A192F] dark:text-white truncate mt-1">{m.title}</div>
                              {dlPath && (
                                <div className="text-[10px] text-amber-600 dark:text-amber-400 truncate mt-0.5">
                                  Downloads Folder: {dlPath}
                                </div>
                              )}
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleEditMaterial(m)}
                                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#0A192F] dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                                title="Edit material"
                                aria-label={`Edit ${m.title}`}
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                disabled={busyId === m.id}
                                onClick={() => handleDeleteMaterial(m.id)}
                                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/50 transition-colors disabled:opacity-50"
                                title="Delete material"
                                aria-label={`Delete ${m.title}`}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                          {downloadFolders.length > 0 && (
                            <div className="flex items-center gap-2">
                              <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 shrink-0">Downloads Folder:</span>
                              <select
                                value={m.download_folder_id || ''}
                                disabled={busyId === m.id}
                                onChange={(e) => handleAssignMaterialDownloadFolder(m.id, e.target.value)}
                                className="flex-1 min-w-0 h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] dark:text-slate-200"
                              >
                                <option value="">Unassigned</option>
                                {buildFolderTreeOptions(downloadFolders).map((opt) => (
                                  <option key={opt.id} value={opt.id}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 4. TEST MANAGEMENT */}
        {tab === 'tests' && (
          <div className="space-y-6">
            <div className="grid lg:grid-cols-2 gap-6">
              <form onSubmit={handleSaveTest} className="min-w-0 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-base font-bold text-[#0A192F] dark:text-white">
                    {editingTestId ? 'Edit Test' : 'Create New Test'}
                  </h2>
                  {editingTestId && (
                    <button
                      type="button"
                      onClick={resetTestForm}
                      className="text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-[#0A192F] dark:hover:text-white"
                    >
                      Cancel Edit
                    </button>
                  )}
                </div>
                {courses.length > 0 && (
                  <select
                    value={testCourseId}
                    onChange={(e) => setTestCourseId(e.target.value)}
                    className="w-full min-w-0 h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-sm bg-white dark:bg-slate-800 dark:text-white"
                  >
                    <option value="">All Courses / General Tests</option>
                    {courses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                )}
                <div className="space-y-1.5 pt-1 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
                    <div className="flex items-center gap-1.5">
                      <Folder className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      <span>Test Folder / Subfolder (Optional)</span>
                    </div>
                  </div>
                  <select
                    value={testFolderId}
                    onChange={(e) => setTestFolderId(e.target.value)}
                    className="w-full min-w-0 h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-sm bg-white dark:bg-slate-800 dark:text-white"
                  >
                    <option value="">Root (No Folder)</option>
                    {buildFolderTreeOptions(testFolders).map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.label}
                      </option>
                    ))}
                  </select>

                  {/* Inline Test Folder Creator */}
                  <div className="bg-slate-50 dark:bg-slate-800/60 p-2.5 rounded-xl border border-dashed border-slate-200 dark:border-slate-700 space-y-2 mt-2">
                    <div className="flex items-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                      <FolderPlus className="w-3 h-3 text-amber-500 shrink-0" />
                      <span>Create New Test Folder / Subfolder</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <select
                        value={testFolderParentId}
                        onChange={(e) => setTestFolderParentId(e.target.value)}
                        className="w-full h-9 px-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 dark:text-white"
                      >
                        <option value="">Root Level</option>
                        {buildFolderTreeOptions(testFolders).map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            Inside: {opt.label}
                          </option>
                        ))}
                      </select>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={newTestFolderTitle}
                          onChange={(e) => setNewTestFolderTitle(e.target.value)}
                          placeholder="New folder title..."
                          className="flex-1 min-w-0 h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 dark:text-white"
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleCreateTestFolder();
                            }
                          }}
                        />
                        <button
                          type="button"
                          disabled={creatingTestFolder || !newTestFolderTitle.trim()}
                          onClick={() => void handleCreateTestFolder()}
                          className="h-9 px-3 rounded-lg bg-amber-400 text-[#0A192F] text-xs font-bold shrink-0 disabled:opacity-50 hover:bg-amber-300 flex items-center gap-1 transition"
                        >
                          {creatingTestFolder ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FolderPlus className="w-3.5 h-3.5" />}
                          <span>Create</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
                <input
                  type="text"
                  required
                  value={testTitle}
                  onChange={(e) => setTestTitle(e.target.value)}
                  placeholder="Test Title"
                  className="w-full min-w-0 h-11 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm"
                />
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    required
                    value={testSubject}
                    onChange={(e) => setTestSubject(e.target.value)}
                    placeholder="Subject"
                    className="w-full min-w-0 h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm"
                  />
                  <input
                    type="number"
                    min={5}
                    value={testDuration}
                    onChange={(e) => setTestDuration(Number(e.target.value))}
                    placeholder="Mins"
                    className="w-full min-w-0 h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm"
                  />
                  <input
                    type="date"
                    value={testDate}
                    onChange={(e) => setTestDate(e.target.value)}
                    className="w-full min-w-0 h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm"
                  />
                </div>
                <input
                  type="text"
                  value={testDesc}
                  onChange={(e) => setTestDesc(e.target.value)}
                  placeholder="Instructions / Description (optional)"
                  className="w-full min-w-0 h-11 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm"
                />

                <div className="min-w-0 space-y-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Upload Thumbnail (Optional)
                  </label>
                  <input
                    key={`test-thumb-${testThumbFileKey}`}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => readImageDataUrl(e, setTestThumbBase64)}
                    className="w-full max-w-full text-xs text-slate-600 dark:text-slate-300 file:mr-2.5 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-[#0A192F] file:text-white file:text-xs file:font-semibold"
                  />
                  {(testThumbBase64 || testThumbUrl) && (
                    <div className="flex items-center gap-3 p-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                      <img
                        src={testThumbBase64 || testThumbUrl}
                        alt="Test thumbnail preview"
                        className="w-16 h-10 object-cover rounded-lg border border-slate-200 dark:border-slate-700 shrink-0"
                      />
                      <span className="text-[11px] text-slate-600 dark:text-slate-300 flex-1 truncate">Thumbnail ready</span>
                      <button
                        type="button"
                        onClick={() => {
                          setTestThumbBase64('');
                          setTestThumbUrl('');
                          setTestThumbFileKey((k) => k + 1);
                        }}
                        className="text-[11px] font-semibold text-red-600 hover:underline shrink-0"
                      >
                        Remove
                      </button>
                    </div>
                  )}
                </div>

                <div className="p-3.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/60 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="admin-test-external-url"
                      className="text-xs font-bold text-[#0A192F] dark:text-white flex items-center gap-1.5"
                    >
                      <Globe className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                      <span>Test Website / Exam Portal URL (Optional)</span>
                    </label>
                    {testExternalUrl.trim() && (
                      <button
                        type="button"
                        onClick={() => setTestExternalUrl('')}
                        className="text-[11px] font-semibold text-red-600 hover:underline shrink-0"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                    Paste any live test website link. Students tapping Start Test will open that webpage directly inside the app (or browser) to attempt the test without typing questions manually.
                  </p>
                  <div className="flex items-center gap-2">
                    <input
                      id="admin-test-external-url"
                      type="url"
                      value={testExternalUrl}
                      onChange={(e) => setTestExternalUrl(e.target.value)}
                      placeholder="https://example.com/test?id=123"
                      className="flex-1 min-w-0 h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-900 dark:text-white"
                    />
                    {(() => {
                      const trimmed = testExternalUrl.trim();
                      if (!trimmed) return null;
                      try {
                        const candidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) ? trimmed : `https://${trimmed}`;
                        const parsed = new URL(candidate);
                        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
                        return (
                          <a
                            href={parsed.toString()}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="h-10 px-3 rounded-lg bg-[#0A192F] text-amber-400 text-xs font-semibold inline-flex items-center gap-1 shrink-0 hover:bg-[#112240] transition"
                            title="Preview website in new tab"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>Open</span>
                          </a>
                        );
                      } catch {
                        return null;
                      }
                    })()}
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-bold text-[#0A192F] dark:text-white flex items-center gap-1.5">
                      <Paperclip className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                      <span>
                        Upload Test PDF / Files (Optional — {testAttachments.length + pendingTestFiles.length} attached)
                      </span>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Upload PDFs, question papers, images, docs, or spreadsheets up to 50 MB. You can publish with files only, questions only, or both.
                  </p>
                  <label className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border border-dashed border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 hover:border-[#0A192F] dark:hover:border-amber-400 cursor-pointer text-xs font-semibold text-[#0A192F] dark:text-slate-100 transition">
                    <Upload className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>Choose PDF or Any File(s)</span>
                    <input
                      key={`test-files-${testFilesInputKey}`}
                      type="file"
                      multiple
                      onChange={handleTestAttachmentFilesSelected}
                      className="hidden"
                    />
                  </label>

                  <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                    <input
                      type="text"
                      value={testAttachmentNameInput}
                      onChange={(e) => setTestAttachmentNameInput(e.target.value)}
                      placeholder="File label (optional)"
                      className="sm:col-span-2 min-w-0 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-900 dark:text-white"
                    />
                    <div className="sm:col-span-3 flex gap-1.5">
                      <input
                        type="url"
                        value={testAttachmentUrlInput}
                        onChange={(e) => setTestAttachmentUrlInput(e.target.value)}
                        placeholder="Or paste PDF/file URL"
                        className="min-w-0 flex-1 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-900 dark:text-white"
                      />
                      <button
                        type="button"
                        onClick={addTestAttachmentUrl}
                        className="px-3 h-9 rounded-lg bg-[#0A192F] text-white text-xs font-semibold shrink-0"
                      >
                        Add Link
                      </button>
                    </div>
                  </div>

                  {(testAttachments.length > 0 || pendingTestFiles.length > 0) && (
                    <div className="space-y-1.5 max-h-40 overflow-y-auto">
                      {testAttachments.map((att) => (
                        <div
                          key={att.id}
                          className="flex items-center justify-between gap-2 bg-white dark:bg-slate-900 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <FileText className="w-3.5 h-3.5 text-[#0A192F] dark:text-amber-400 shrink-0" />
                            <span className="truncate font-medium text-[#0A192F] dark:text-white">{att.name}</span>
                            {att.sizeLabel && (
                              <span className="text-[10px] text-slate-400 shrink-0">{att.sizeLabel}</span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => setTestAttachments((prev) => prev.filter((item) => item.id !== att.id))}
                            className="text-red-500 hover:text-red-700 p-0.5 shrink-0"
                            aria-label={`Remove file ${att.name}`}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                      {pendingTestFiles.map((pf) => (
                        <div
                          key={pf.id}
                          className="flex items-center justify-between gap-2 bg-amber-50/70 dark:bg-amber-950/40 px-2.5 py-1.5 rounded-lg border border-amber-200 dark:border-amber-800 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <FileText className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400 shrink-0" />
                            <span className="truncate font-medium text-[#0A192F] dark:text-white">{pf.name}</span>
                            <span className="text-[10px] text-amber-700 dark:text-amber-400 shrink-0">{pf.sizeLabel} · Ready</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setPendingTestFiles((prev) => prev.filter((item) => item.id !== pf.id))}
                            className="text-red-500 hover:text-red-700 p-0.5 shrink-0"
                            aria-label={`Remove pending file ${pf.name}`}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {draftQuestions.length === 0 && (
                    <div className="pt-1">
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        Total Marks for File / Website Test (Optional)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={1000}
                        value={testTotalMarks}
                        onChange={(e) => setTestTotalMarks(e.target.value)}
                        placeholder="e.g. 50 (optional)"
                        className="w-full min-w-0 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-900 dark:text-white"
                      />
                    </div>
                  )}
                </div>

                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2.5">
                  <div className="text-xs font-bold text-[#0A192F] dark:text-white">
                    Questions — Optional if Website URL or PDF/File Added ({draftQuestions.length} added)
                  </div>
                  {draftQuestions.length > 0 && (
                    <div className="space-y-1.5 max-h-40 overflow-y-auto">
                      {draftQuestions.map((dq, idx) => (
                        <div key={dq.id || idx} className="flex items-center justify-between gap-2 bg-white dark:bg-slate-900 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs">
                          <div className="flex items-center gap-1.5 min-w-0 flex-1">
                            {(() => {
                              const cnt =
                                Array.isArray(dq.imageUrls) && dq.imageUrls.length > 0
                                  ? dq.imageUrls.length
                                  : dq.imageUrl
                                    ? 1
                                    : 0;
                              return cnt > 0 ? (
                                <span className="px-1.5 py-0.5 rounded text-[10px] bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-200 font-bold shrink-0">
                                  {cnt > 1 ? `${cnt} Images` : '1 Image'}
                                </span>
                              ) : null;
                            })()}
                            <span className="truncate font-medium text-[#0A192F] dark:text-white">
                              Q{idx + 1}. {dq.question} ({dq.marks}m)
                            </span>
                          </div>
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
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>Question Prompt / Paragraph (Press Enter for new paragraph, drag bottom-right corner to resize)</span>
                      <button
                        type="button"
                        onClick={() => setQText((prev) => (prev ? `${prev}\n\n` : ''))}
                        className="text-amber-600 dark:text-amber-400 hover:underline font-semibold"
                      >
                        + Paragraph Break
                      </button>
                    </div>
                    <textarea
                      value={qText}
                      onChange={(e) => setQText(e.target.value)}
                      placeholder="Enter question prompt or reading passage / paragraph..."
                      rows={3}
                      className="w-full min-w-0 p-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-900 dark:text-white resize-y"
                    />
                  </div>
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between">
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        Question Images (Optional — upload one or more diagrams / figures)
                      </label>
                      {qExistingImageUrls.length + qImageFiles.length > 0 && (
                        <span className="text-[11px] font-bold text-amber-600 dark:text-amber-400">
                          {qExistingImageUrls.length + qImageFiles.length} image{qExistingImageUrls.length + qImageFiles.length > 1 ? 's' : ''} added
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        key={`q-img-input-${qImageInputKey}`}
                        type="file"
                        multiple
                        accept="image/*"
                        onChange={(e) => {
                          const fileList = e.target.files;
                          if (!fileList || fileList.length === 0) return;
                          const files = Array.from(fileList);
                          const valid: File[] = [];
                          for (const f of files) {
                            if (f.size > 20 * 1024 * 1024) {
                              setError(`"${f.name}" exceeds the 20 MB image limit.`);
                              continue;
                            }
                            valid.push(f);
                          }
                          if (valid.length > 0) {
                            setQImageFiles((prev) => [...prev, ...valid]);
                          }
                        }}
                        className="hidden"
                        id="q-image-file-input"
                      />
                      <label
                        htmlFor="q-image-file-input"
                        className="px-3 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer border border-slate-200 dark:border-slate-700 transition"
                      >
                        <Upload className="w-3.5 h-3.5 text-amber-500" />
                        <span>
                          {qExistingImageUrls.length + qImageFiles.length === 0
                            ? 'Upload Question Images'
                            : '+ Add More Images'}
                        </span>
                      </label>
                      {qExistingImageUrls.length + qImageFiles.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setQExistingImageUrls([]);
                            setQImageFiles([]);
                            setQImageInputKey((k) => k + 1);
                          }}
                          className="text-red-500 hover:text-red-700 text-xs font-semibold px-2"
                        >
                          Clear All Images
                        </button>
                      )}
                    </div>

                    {(qExistingImageUrls.length > 0 || qImageFiles.length > 0) && (
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 pt-1">
                        {qExistingImageUrls.map((url, idx) => (
                          <div
                            key={`existing-img-${idx}`}
                            className="relative group rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-1.5 flex flex-col items-center"
                          >
                            <span className="absolute top-1 left-1 bg-[#0A192F]/80 text-white text-[9px] font-bold px-1.5 py-0.5 rounded-md z-10">
                              #{idx + 1}
                            </span>
                            <button
                              type="button"
                              onClick={() => setQExistingImageUrls((prev) => prev.filter((_, i) => i !== idx))}
                              className="absolute top-1 right-1 p-1 bg-red-500/90 hover:bg-red-600 text-white rounded-md z-10 transition shadow-sm"
                              title="Remove image"
                              aria-label={`Remove image ${idx + 1}`}
                            >
                              <X className="w-3 h-3" />
                            </button>
                            <div className="w-full h-24 overflow-hidden rounded-lg flex items-center justify-center">
                              <img
                                src={url}
                                alt={`Question image ${idx + 1}`}
                                className="w-full h-full object-contain"
                              />
                            </div>
                          </div>
                        ))}
                        {qImageFiles.map((file, idx) => {
                          const displayIdx = qExistingImageUrls.length + idx + 1;
                          return (
                            <div
                              key={`file-img-${idx}`}
                              className="relative group rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-1.5 flex flex-col items-center"
                            >
                              <span className="absolute top-1 left-1 bg-[#0A192F]/80 text-white text-[9px] font-bold px-1.5 py-0.5 rounded-md z-10">
                                #{displayIdx}
                              </span>
                              <button
                                type="button"
                                onClick={() => setQImageFiles((prev) => prev.filter((_, i) => i !== idx))}
                                className="absolute top-1 right-1 p-1 bg-red-500/90 hover:bg-red-600 text-white rounded-md z-10 transition shadow-sm"
                                title="Remove image"
                                aria-label={`Remove image ${displayIdx}`}
                              >
                                <X className="w-3 h-3" />
                              </button>
                              <div className="w-full h-24 overflow-hidden rounded-lg flex items-center justify-center">
                                <img
                                  src={URL.createObjectURL(file)}
                                  alt={`Question upload ${displayIdx}`}
                                  className="w-full h-full object-contain"
                                />
                              </div>
                              <span className="text-[10px] text-slate-500 truncate w-full px-1 text-center mt-1">
                                {file.name}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={qOpt1}
                      onChange={(e) => setQOpt1(e.target.value)}
                      placeholder="Option A"
                      className="w-full min-w-0 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-900 dark:text-white"
                    />
                    <input
                      type="text"
                      value={qOpt2}
                      onChange={(e) => setQOpt2(e.target.value)}
                      placeholder="Option B"
                      className="w-full min-w-0 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-900 dark:text-white"
                    />
                    <input
                      type="text"
                      value={qOpt3}
                      onChange={(e) => setQOpt3(e.target.value)}
                      placeholder="Option C (optional)"
                      className="w-full min-w-0 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-900 dark:text-white"
                    />
                    <input
                      type="text"
                      value={qOpt4}
                      onChange={(e) => setQOpt4(e.target.value)}
                      placeholder="Option D (optional)"
                      className="w-full min-w-0 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-900 dark:text-white"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={qCorrect}
                      onChange={(e) => setQCorrect(Number(e.target.value))}
                      className="min-w-0 flex-1 h-9 px-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-900 dark:text-white"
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
                      className="w-16 sm:w-20 h-9 px-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-900 dark:text-white shrink-0"
                    />
                    <button
                      type="button"
                      disabled={isAddingQuestion}
                      onClick={addDraftQuestion}
                      className="px-3 h-9 rounded-lg bg-[#0A192F] text-white text-xs font-semibold shrink-0 disabled:opacity-60 inline-flex items-center gap-1.5"
                    >
                      {isAddingQuestion && <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />}
                      <span>{isAddingQuestion ? 'Adding...' : 'Add Q'}</span>
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={
                    (!testExternalUrl.trim() &&
                      draftQuestions.length === 0 &&
                      testAttachments.length === 0 &&
                      pendingTestFiles.length === 0) ||
                    isSavingTest
                  }
                  className="w-full h-11 rounded-xl bg-[#0A192F] dark:bg-amber-400 text-amber-400 dark:text-[#0A192F] text-sm font-semibold disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  {isSavingTest && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
                  <span className="truncate px-2">
                    {isSavingTest && testUploadProgressLabel
                      ? testUploadProgressLabel
                      : editingTestId
                        ? `Save Test Changes (${draftQuestions.length} Q · ${
                            testAttachments.length + pendingTestFiles.length
                          } Files${testExternalUrl.trim() ? ' · Web Link' : ''})`
                        : `Publish Test (${draftQuestions.length} Q · ${
                            testAttachments.length + pendingTestFiles.length
                          } Files${testExternalUrl.trim() ? ' · Web Link' : ''})`}
                  </span>
                </button>
              </form>

              <div className="min-w-0 space-y-4">
                {/* Test Folders (Nested) Manager */}
                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 font-display text-sm font-bold text-[#0A192F] dark:text-white">
                      <FolderPlus className="w-4 h-4 text-amber-500 shrink-0" />
                      <span>Test Folders {testFolders.length > 0 ? `(${testFolders.length})` : ''}</span>
                    </div>
                    {testFolders.length > 1 && (
                      <span className="text-[10px] text-slate-400 font-medium">Hold & drag to reorder</span>
                    )}
                  </div>
                  {testFolders.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
                      No test folders created yet. Use "Create New Test Folder" in the form to organize tests into chapters or topics.
                    </p>
                  ) : (
                    <div ref={testFolderDrag.containerRef} className="space-y-1.5 max-h-60 overflow-y-auto">
                      {testFolderDrag.displayItems.map((opt) => {
                        const isHeld = testFolderDrag.draggingId === opt.id;
                        return (
                          <div
                            key={opt.id}
                            {...testFolderDrag.getItemProps(opt.id)}
                            className={`flex items-center justify-between gap-2 p-2 rounded-xl text-xs transition select-none ${
                              isHeld
                                ? 'bg-amber-100 dark:bg-amber-950/60 ring-2 ring-amber-400 border border-amber-400 scale-[1.02] shadow-md z-10'
                                : 'bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 border border-transparent'
                            }`}
                            style={{ paddingLeft: `${Math.max(8, opt.depth * 18 + 8)}px` }}
                          >
                            <div className="flex items-center gap-2 min-w-0 flex-1">
                              <Folder className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                              <span className="font-semibold text-[#0A192F] dark:text-white truncate">
                                {opt.title}
                              </span>
                            </div>
                            <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                              {confirmDeleteFolderId === opt.id ? (
                                <div className="flex items-center gap-1 bg-red-50 dark:bg-red-950/60 p-1 rounded-lg">
                                  <button
                                    type="button"
                                    disabled={busyId === opt.id}
                                    onClick={() => void handleDeleteFolderConfirmed(opt.id, 'tests')}
                                    className="px-2 py-0.5 rounded bg-red-600 text-white text-[10px] font-bold"
                                  >
                                    {busyId === opt.id ? 'Deleting...' : 'Delete'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteFolderId(null)}
                                    className="px-1.5 py-0.5 rounded text-slate-500 text-[10px]"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteFolderId(opt.id)}
                                  className="p-1 text-slate-400 hover:text-red-600 rounded transition"
                                  title="Delete folder"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
                  <h3 className="font-display text-sm font-bold text-[#0A192F] dark:text-white">Published Tests ({tests.length})</h3>
                  {tests.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400 py-4 text-center">No tests created yet.</p>
                  ) : (
                    tests.map((t) => {
                      const fileCount = t.attachments?.length || 0;
                      const folderLabel = getFolderPathLabel(testFolders, t.folder_id);
                      return (
                      <div key={t.id} className="flex items-center justify-between gap-2.5 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70">
                        {t.thumbnail_url ? (
                          <img
                            src={t.thumbnail_url}
                            alt={t.title}
                            className="w-12 h-9 object-cover rounded-lg border border-slate-200 dark:border-slate-700 shrink-0"
                          />
                        ) : (
                          <div className="w-12 h-9 rounded-lg bg-[#0A192F]/5 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0">
                            {t.external_url ? (
                              <Globe className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                            ) : fileCount > 0 && t.question_count === 0 ? (
                              <FileText className="w-4 h-4 text-[#0A192F] dark:text-amber-400" />
                            ) : (
                              <ImageIcon className="w-4 h-4 text-slate-400" />
                            )}
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-[#0A192F] dark:text-white truncate">{t.title}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {t.subject}
                            {t.external_url ? ' · Website Test' : ''}
                            {t.question_count > 0 ? ` · ${t.question_count} Qs` : ''}
                            {fileCount > 0 ? ` · ${fileCount} File${fileCount === 1 ? '' : 's'}` : ''}
                            {t.total_marks > 0 ? ` · ${t.total_marks} Marks` : ''}
                            {folderLabel ? ` · 📁 ${folderLabel}` : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={busyId === t.id}
                            onClick={() => handleEditTest(t)}
                            aria-label={`Edit ${t.title}`}
                            className="text-[#0A192F] dark:text-slate-200 p-1.5 rounded-lg hover:bg-slate-200/60 dark:hover:bg-slate-700 shrink-0 disabled:opacity-50"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            disabled={busyId === t.id}
                            onClick={() => handleDeleteTest(t.id)}
                            aria-label={`Delete ${t.title}`}
                            className="text-red-600 p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/50 shrink-0 disabled:opacity-50"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                      );
                    })
                  )}
                </div>

                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
                  <h3 className="font-display text-sm font-bold text-[#0A192F] dark:text-white">Student Test Results</h3>
                  {testResults.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400">No student test submissions yet.</p>
                  ) : (
                    <div className="space-y-2 max-h-64 overflow-y-auto">
                      {testResults.map((r) => (
                        <div key={r.id} className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 flex items-center justify-between gap-2 text-xs">
                          <div className="min-w-0 flex-1">
                            <div className="font-semibold text-[#0A192F] dark:text-white truncate">{r.full_name}</div>
                            <div className="text-slate-500 dark:text-slate-400 truncate">{r.test_title}</div>
                          </div>
                          <div className="font-mono font-bold text-[#0A192F] dark:text-amber-400 tabular-nums shrink-0">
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
            <form onSubmit={handleSaveLiveClass} className="min-w-0 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-base font-bold text-[#0A192F] dark:text-white">
                  {editingLiveId ? 'Edit Live Class' : 'Create / Schedule Live Class'}
                </h2>
                {editingLiveId && (
                  <button
                    type="button"
                    onClick={resetLiveForm}
                    className="text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-[#0A192F] dark:hover:text-white"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>
              {courses.length > 0 && (
                <select
                  value={lcCourseId}
                  onChange={(e) => setLcCourseId(e.target.value)}
                  className="w-full min-w-0 h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-sm bg-white dark:bg-slate-800 dark:text-white"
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
                className="w-full min-w-0 h-11 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm"
              />
              <div className="grid sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  value={lcSubject}
                  onChange={(e) => setLcSubject(e.target.value)}
                  placeholder="Subject"
                  className="w-full min-w-0 h-11 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm"
                />
                <input
                  type="text"
                  value={lcTeacher}
                  onChange={(e) => setLcTeacher(e.target.value)}
                  placeholder="Educator Name (optional)"
                  className="w-full min-w-0 h-11 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm"
                />
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="min-w-0">
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Start Date &amp; Time</label>
                  <input
                    type="datetime-local"
                    required
                    value={lcStart}
                    onChange={(e) => setLcStart(e.target.value)}
                    className="w-full min-w-0 max-w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-xs"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">End Date &amp; Time</label>
                  <input
                    type="datetime-local"
                    required
                    value={lcEnd}
                    onChange={(e) => setLcEnd(e.target.value)}
                    className="w-full min-w-0 max-w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-xs"
                  />
                </div>
              </div>
              <input
                type="url"
                value={lcMeetingUrl}
                onChange={(e) => setLcMeetingUrl(e.target.value)}
                placeholder="Live Stream / HLS (.m3u8) / YouTube / Meeting Link (optional)"
                className="w-full min-w-0 h-11 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm"
              />
              <select
                value={lcStatus}
                onChange={(e) => setLcStatus(e.target.value as typeof lcStatus)}
                className="w-full min-w-0 h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-sm bg-white dark:bg-slate-800 dark:text-white"
              >
                <option value="auto">Auto Status by Schedule</option>
                <option value="live">Start Immediately (Live)</option>
                <option value="upcoming">Upcoming</option>
                <option value="completed">Completed</option>
              </select>
              <div className="min-w-0 space-y-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Upload Thumbnail (Optional)
                </label>
                <input
                  key={`lc-thumb-${lcThumbFileKey}`}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => readImageDataUrl(e, setLcThumbBase64)}
                  className="w-full max-w-full text-xs text-slate-600 dark:text-slate-300 file:mr-2.5 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-[#0A192F] file:text-white file:text-xs file:font-semibold"
                />
                {(lcThumbBase64 || lcThumbUrl) && (
                  <div className="flex items-center gap-3 p-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                    <img
                      src={lcThumbBase64 || lcThumbUrl}
                      alt="Live class thumbnail preview"
                      className="w-16 h-10 object-cover rounded-lg border border-slate-200 dark:border-slate-700 shrink-0"
                    />
                    <span className="text-[11px] text-slate-600 dark:text-slate-300 flex-1 truncate">Thumbnail ready</span>
                    <button
                      type="button"
                      onClick={() => {
                        setLcThumbBase64('');
                        setLcThumbUrl('');
                        setLcThumbFileKey((k) => k + 1);
                      }}
                      className="text-[11px] font-semibold text-red-600 hover:underline shrink-0"
                    >
                      Remove
                    </button>
                  </div>
                )}
              </div>
              <button
                type="submit"
                disabled={isSavingLive}
                className="w-full h-11 rounded-xl bg-[#0A192F] dark:bg-amber-400 text-amber-400 dark:text-[#0A192F] text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {isSavingLive && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
                <span>{editingLiveId ? 'Save Live Class Changes' : 'Save Live Class'}</span>
              </button>
            </form>

            <div className="min-w-0 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-[#0A192F] dark:text-white">
                Scheduled &amp; Live Classes ({liveClasses.length})
              </h3>
              {liveClasses.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">No live classes scheduled yet.</div>
              ) : (
                <div className="space-y-3 max-h-[560px] overflow-y-auto">
                  {liveClasses.map((lc) => (
                    <div key={lc.id} className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2.5">
                      <div className="flex items-start justify-between gap-2.5">
                        {lc.thumbnail_url && (
                          <img
                            src={lc.thumbnail_url}
                            alt={lc.title}
                            className="w-16 h-11 object-cover rounded-lg border border-slate-200 dark:border-slate-700 shrink-0"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-[11px] font-bold text-amber-600 dark:text-amber-400 truncate">
                            {lc.effective_status.toUpperCase()} · {lc.subject}
                          </div>
                          <div className="text-sm font-semibold text-[#0A192F] dark:text-white break-words">{lc.title}</div>
                          {lc.teacher_name && <div className="text-xs text-slate-500 dark:text-slate-400 truncate">{lc.teacher_name}</div>}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleEditLiveClass(lc)}
                            aria-label={`Edit ${lc.title}`}
                            className="text-[#0A192F] dark:text-slate-200 p-1 rounded hover:bg-slate-200/70 dark:hover:bg-slate-700 shrink-0"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            disabled={busyId === lc.id}
                            onClick={() => handleDeleteLiveClass(lc.id)}
                            aria-label={`Delete ${lc.title}`}
                            className="text-red-600 p-1 rounded hover:bg-red-50 dark:hover:bg-red-950/50 shrink-0 disabled:opacity-50"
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
                          className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 text-xs font-semibold disabled:opacity-50"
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
                          className="flex-1 min-w-0 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-900 dark:text-white"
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
            <form onSubmit={handleSendNotification} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4">
              <h2 className="font-display text-base font-bold text-[#0A192F] dark:text-white">Send Notification to All Students</h2>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Notification Type</label>
                  <select
                    value={notifType}
                    onChange={(e) => setNotifType(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-sm bg-white dark:bg-slate-800 dark:text-white"
                  >
                    <option value="announcement">General Announcement</option>
                    <option value="new_lecture">New Lecture Notification</option>
                    <option value="new_notes">Notes Notification</option>
                    <option value="new_dpp">DPP Notification</option>
                    <option value="new_test">Test Notification</option>
                    <option value="live_upcoming">Live Class Reminder</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Open Screen on Tap</label>
                  <select
                    value={notifTarget}
                    onChange={(e) => setNotifTarget(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-sm bg-white dark:bg-slate-800 dark:text-white"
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
                className="w-full h-11 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm"
              />
              <textarea
                rows={3}
                required
                value={notifMessage}
                onChange={(e) => setNotifMessage(e.target.value)}
                placeholder="Notification details..."
                className="w-full p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm"
              />
              <div className="min-w-0 space-y-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Upload Thumbnail (Optional)
                </label>
                <input
                  key={`notif-thumb-${notifThumbFileKey}`}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => readImageDataUrl(e, setNotifThumbBase64)}
                  className="w-full max-w-full text-xs text-slate-600 dark:text-slate-300 file:mr-2.5 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-[#0A192F] file:text-white file:text-xs file:font-semibold"
                />
                {notifThumbBase64 && (
                  <div className="flex items-center gap-3 p-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                    <img
                      src={notifThumbBase64}
                      alt="Notification thumbnail preview"
                      className="w-16 h-10 object-cover rounded-lg border border-slate-200 dark:border-slate-700 shrink-0"
                    />
                    <span className="text-[11px] text-slate-600 dark:text-slate-300 flex-1 truncate">Thumbnail ready</span>
                    <button
                      type="button"
                      onClick={() => {
                        setNotifThumbBase64('');
                        setNotifThumbFileKey((k) => k + 1);
                      }}
                      className="text-[11px] font-semibold text-red-600 hover:underline shrink-0"
                    >
                      Remove
                    </button>
                  </div>
                )}
              </div>
              <button
                type="submit"
                disabled={isSendingNotif}
                className="min-h-[44px] px-6 rounded-xl bg-[#0A192F] dark:bg-amber-400 text-amber-400 dark:text-[#0A192F] text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {isSendingNotif && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
                <span>Broadcast Notification</span>
              </button>
            </form>

            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[520px]">
              <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 font-display text-sm font-bold text-[#0A192F] dark:text-white">
                Broadcast Notifications ({notifications.length})
              </div>
              <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                {notifications.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">No broadcast notifications sent yet.</div>
                ) : (
                  notifications.map((n) => (
                    <div key={n.id} className="p-4 flex items-start justify-between gap-3">
                      {n.thumbnail_url && (
                        <img
                          src={n.thumbnail_url}
                          alt={n.title}
                          className="w-14 h-10 object-cover rounded-lg border border-slate-200 dark:border-slate-700 shrink-0"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">{n.type}</div>
                        <div className="text-xs font-bold text-[#0A192F] dark:text-white mt-0.5 break-words">{n.title}</div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 break-words">{n.message}</p>
                      </div>
                      <button
                        type="button"
                        disabled={busyId === n.id}
                        onClick={() => handleDeleteNotification(n.id)}
                        aria-label={`Delete ${n.title}`}
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/50 shrink-0 disabled:opacity-50"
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

        {/* 7. APP UPDATE MANAGER (APK & SUPABASE) */}
        {tab === 'updates' && (
          <div className="grid lg:grid-cols-3 gap-6">
            <form
              onSubmit={handleSaveAppUpdate}
              className="lg:col-span-2 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-bold text-[#0A192F] dark:text-white">
                    App Update Manager (APK)
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Publish new Android APK updates so students download directly via Chrome / Android Download Manager.
                  </p>
                </div>
                <span className="px-3 py-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-[#0A192F] dark:text-amber-400">
                  Installed App Version: v{CURRENT_APP_VERSION}
                </span>
              </div>

              {/* APK Upload to Supabase Storage */}
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-[#0A192F] dark:text-white">
                      Upload New .apk File to Supabase Storage
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Uploads to your public Supabase Storage bucket (or paste a direct .apk link below).
                    </div>
                  </div>
                  <label className="min-h-[40px] px-4 rounded-xl bg-[#0A192F] dark:bg-amber-400 text-amber-400 dark:text-[#0A192F] text-xs font-bold flex items-center gap-2 cursor-pointer hover:opacity-90 transition shrink-0">
                    {uploadingApk ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                    <span>{uploadingApk ? 'Uploading APK...' : 'Choose .apk File'}</span>
                    <input
                      key={`apk-upload-${apkFileInputKey}`}
                      type="file"
                      accept=".apk,application/vnd.android.package-archive"
                      disabled={uploadingApk}
                      onChange={handleUploadApkFile}
                      className="hidden"
                    />
                  </label>
                </div>
                {apkUploadInfo && (
                  <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span className="break-all">{apkUploadInfo}</span>
                  </div>
                )}
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    New Version Number
                  </label>
                  <input
                    type="text"
                    required
                    value={appUpdateVersion}
                    onChange={(e) => setAppUpdateVersion(e.target.value)}
                    placeholder="e.g. 1.1.0"
                    className="w-full h-11 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm"
                  />
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    {compareAppVersions(appUpdateVersion, CURRENT_APP_VERSION) > 0 ? (
                      <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                        Newer than installed v{CURRENT_APP_VERSION} (popup eligible)
                      </span>
                    ) : (
                      <span>Must be higher than v{CURRENT_APP_VERSION} to trigger popup for students</span>
                    )}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Direct .apk Download URL
                  </label>
                  <input
                    type="text"
                    value={appUpdateApkUrl}
                    onChange={(e) => setAppUpdateApkUrl(e.target.value)}
                    placeholder="https://.../prime-study-v1.1.0.apk"
                    className="w-full h-11 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm"
                  />
                  {(appUpdateApkUrl.trim().startsWith('/') ||
                    /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(appUpdateApkUrl.trim())) && (
                    <div className="text-[11px] text-amber-600 dark:text-amber-400 mt-1 font-medium">
                      Use a public HTTPS link (e.g. Supabase Storage, GitHub Releases, or Google Drive) so students on installed Android APKs can download it.
                    </div>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  What&apos;s New / Release Notes
                </label>
                <textarea
                  rows={4}
                  value={appUpdateNotes}
                  onChange={(e) => setAppUpdateNotes(e.target.value)}
                  placeholder="• Faster offline video & PDF loading&#10;• Bug fixes and performance improvements"
                  className="w-full p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm"
                />
              </div>

              {/* Toggles */}
              <div className="grid sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  role="switch"
                  aria-checked={appUpdateEnablePopup}
                  onClick={() => setAppUpdateEnablePopup((v) => !v)}
                  className={`p-3.5 rounded-xl border text-left transition flex items-center justify-between gap-3 ${
                    appUpdateEnablePopup
                      ? 'bg-emerald-50 dark:bg-emerald-950/35 border-emerald-300 dark:border-emerald-700'
                      : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#0A192F] dark:text-white">Enable Update Popup</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Show update alert when students open the app
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold shrink-0 ${
                      appUpdateEnablePopup
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {appUpdateEnablePopup ? 'ON' : 'OFF'}
                  </span>
                </button>

                <button
                  type="button"
                  role="switch"
                  aria-checked={appUpdateForceUpdate}
                  onClick={() => setAppUpdateForceUpdate((v) => !v)}
                  className={`p-3.5 rounded-xl border text-left transition flex items-center justify-between gap-3 ${
                    appUpdateForceUpdate
                      ? 'bg-amber-50 dark:bg-amber-950/35 border-amber-300 dark:border-amber-700'
                      : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#0A192F] dark:text-white">Force Update</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Lock popup on screen until student updates
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold shrink-0 ${
                      appUpdateForceUpdate
                        ? 'bg-amber-500 text-[#0A192F]'
                        : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {appUpdateForceUpdate ? 'ON' : 'OFF'}
                  </span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="submit"
                  disabled={savingAppUpdate || uploadingApk || deletingAppUpdate}
                  className="min-h-[44px] px-6 rounded-xl bg-[#0A192F] dark:bg-amber-400 text-amber-400 dark:text-[#0A192F] text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  {savingAppUpdate && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
                  <span>Save Update Settings</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewAppUpdateOpen(true)}
                  disabled={deletingAppUpdate}
                  className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-[#0A192F] dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5"
                >
                  <Eye className="w-4 h-4" />
                  <span>Preview Update Popup</span>
                </button>
                {(appUpdateUpdatedAt || appUpdateApkUrl || appUpdateEnablePopup) && !confirmDeleteAppUpdate && (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteAppUpdate(true)}
                    disabled={deletingAppUpdate || savingAppUpdate}
                    className="min-h-[44px] px-4 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs font-bold text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-950/60 flex items-center gap-1.5 transition"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Delete Update</span>
                  </button>
                )}
              </div>
              {confirmDeleteAppUpdate && (
                <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs font-medium text-red-800 dark:text-red-200">
                    Delete the published app update? It will be completely removed and hidden from students.
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteAppUpdate(false)}
                      disabled={deletingAppUpdate}
                      className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteAppUpdate()}
                      disabled={deletingAppUpdate}
                      className="min-h-[36px] px-3.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-60"
                    >
                      {deletingAppUpdate ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                      <span>{deletingAppUpdate ? 'Deleting...' : 'Confirm Delete'}</span>
                    </button>
                  </div>
                </div>
              )}
            </form>

            {/* Right Column: Live Status & Supabase Setup Info */}
            <div className="space-y-4">
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-amber-400/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                    <Download className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-[#0A192F] dark:text-white">Published Status</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {appUpdateUpdatedAt ? `Updated ${new Date(appUpdateUpdatedAt).toLocaleString()}` : 'Not published yet'}
                    </div>
                  </div>
                </div>

                <div className="space-y-2 text-xs pt-1">
                  <div className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-slate-800">
                    <span className="text-slate-500 dark:text-slate-400">Latest Version</span>
                    <span className="font-bold text-[#0A192F] dark:text-white">
                      {appUpdateUpdatedAt ? `v${appUpdateVersion || '—'}` : 'None'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-slate-800">
                    <span className="text-slate-500 dark:text-slate-400">Popup Active</span>
                    <span className={`font-bold ${appUpdateEnablePopup ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500'}`}>
                      {appUpdateEnablePopup ? 'Enabled' : 'Disabled'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-1.5">
                    <span className="text-slate-500 dark:text-slate-400">Force Update</span>
                    <span className={`font-bold ${appUpdateForceUpdate ? 'text-amber-600 dark:text-amber-400' : 'text-slate-500'}`}>
                      {appUpdateForceUpdate ? 'Required (Locked)' : 'Optional (Later)'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3">
                <button
                  type="button"
                  onClick={() => setShowSupabaseSql((v) => !v)}
                  className="w-full flex items-center justify-between text-left text-xs font-bold text-[#0A192F] dark:text-white"
                >
                  <span>Supabase Table &amp; Bucket SQL</span>
                  <span className="text-amber-600 dark:text-amber-400">{showSupabaseSql ? 'Hide' : 'Show'}</span>
                </button>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  Saves automatically to Supabase cloud sync and writes directly to your <code className="font-mono">app_updates</code> table when configured.
                </p>
                {showSupabaseSql && (
                  <pre className="p-3 rounded-xl bg-slate-950 text-slate-100 text-[10px] overflow-x-auto leading-relaxed font-mono select-all">
{`CREATE TABLE IF NOT EXISTS public.app_updates (
  id text PRIMARY KEY DEFAULT 'latest',
  version text NOT NULL,
  release_notes text DEFAULT '',
  apk_url text NOT NULL,
  enable_popup boolean DEFAULT false,
  force_update boolean DEFAULT false,
  updated_at timestamptz DEFAULT now()
);
ALTER TABLE public.app_updates ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Public read app_updates"
  ON public.app_updates FOR SELECT USING (true);
CREATE POLICY "Write app_updates"
  ON public.app_updates FOR ALL USING (true) WITH CHECK (true);`}
                  </pre>
                )}
              </div>

              {/* Update UI (Supabase Live UI Sync / OTA Web Bundle) */}
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-[#0A192F] dark:text-white">
                      Update UI (Supabase Live Sync)
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                      Compile and save the current web UI directly to Supabase, or upload a custom built <span className="font-semibold">dist.zip</span> bundle so connected apps pull UI updates automatically without rebuilding the APK.
                    </p>
                  </div>
                </div>

                {liveUiBundle ? (
                  <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 p-3 space-y-1 text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-emerald-700 dark:text-emerald-300">
                        Active UI v{liveUiBundle.version}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400">
                        {liveUiBundle.size_bytes > 0
                          ? `${(liveUiBundle.size_bytes / 1024).toFixed(0)} KB`
                          : 'Linked Bundle'}
                      </span>
                    </div>
                    <div className="text-slate-600 dark:text-slate-300 break-words">{liveUiBundle.notes}</div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                      Published {new Date(liveUiBundle.published_at).toLocaleString()}
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3 text-[11px] text-slate-500 dark:text-slate-400">
                    {liveUiDistReady
                      ? 'No UI bundle published in Supabase yet.'
                      : 'Running in standalone/mobile mode: upload a dist .zip bundle or paste a hosted .zip link below, or click Update UI from the web Admin Panel.'}
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    UI Update Note
                  </label>
                  <input
                    type="text"
                    value={liveUiNotes}
                    onChange={(e) => setLiveUiNotes(e.target.value)}
                    placeholder="e.g. Updated home layout & bug fixes"
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-xs"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handlePublishLiveUiBundle}
                    disabled={publishingLiveUi || resettingLiveUi}
                    className="flex-1 min-h-[40px] px-4 rounded-xl bg-[#0A192F] dark:bg-amber-400 text-amber-400 dark:text-[#0A192F] text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-60"
                  >
                    {publishingLiveUi ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>{publishingLiveUi ? 'Updating UI...' : 'Update UI'}</span>
                  </button>
                  {liveUiBundle && (
                    <button
                      type="button"
                      onClick={() => void handleResetLiveUiBundle()}
                      disabled={publishingLiveUi || resettingLiveUi}
                      className="min-h-[40px] px-3 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs font-bold text-red-600 dark:text-red-400 disabled:opacity-60"
                    >
                      {resettingLiveUi ? 'Clearing...' : 'Reset'}
                    </button>
                  )}
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                  <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                    Or Upload Custom UI Bundle (.zip) / Hosted Link
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="min-h-[38px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700">
                      <Upload className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {liveUiZipFileName ? `Uploading ${liveUiZipFileName}...` : 'Upload UI .zip (max 4 MB)'}
                      </span>
                      <input
                        key={liveUiZipInputKey}
                        type="file"
                        accept=".zip,application/zip"
                        onChange={handleUploadLiveUiZip}
                        disabled={publishingLiveUi || resettingLiveUi}
                        className="sr-only"
                      />
                    </label>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="url"
                      value={liveUiBundleUrl}
                      onChange={(e) => setLiveUiBundleUrl(e.target.value)}
                      placeholder="https://.../dist-ui-bundle.zip"
                      className="flex-1 h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-[11px]"
                    />
                    <button
                      type="button"
                      onClick={handleApplyLiveUiBundleUrl}
                      disabled={publishingLiveUi || resettingLiveUi || !liveUiBundleUrl.trim()}
                      className="h-9 px-3 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-[#0A192F] dark:text-white disabled:opacity-50 shrink-0"
                    >
                      Apply URL
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
        </main>
      </PullToRefresh>

      {/* Admin Preview of Student Update Popup */}
      <AppUpdateModal
        open={previewAppUpdateOpen}
        update={{
          id: 'latest',
          version: appUpdateVersion.trim().replace(/^v/i, '') || '1.1.0',
          release_notes: appUpdateNotes || 'Bug fixes and performance improvements.',
          apk_url: appUpdateApkUrl,
          enable_popup: true,
          force_update: appUpdateForceUpdate,
          updated_at: appUpdateUpdatedAt || new Date().toISOString(),
        }}
        onLater={() => setPreviewAppUpdateOpen(false)}
      />
      {previewAppUpdateOpen && appUpdateForceUpdate && (
        <button
          type="button"
          onClick={() => setPreviewAppUpdateOpen(false)}
          className="fixed bottom-5 right-5 z-[95] px-4 py-2.5 rounded-xl bg-white text-[#0A192F] text-xs font-bold shadow-2xl border border-slate-200 hover:bg-slate-100"
        >
          Close Force Preview
        </button>
      )}

      {/* In-Place Admin Passcode Verification Modal */}
      {needsPasscodeReauth && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn"
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-reverify-title"
        >
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden animate-scaleIn">
            <div className="bg-gradient-to-br from-[#0A192F] via-[#112240] to-[#0A192F] text-white p-5 flex items-start justify-between gap-3 border-b border-white/10">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-amber-400 text-[#0A192F] flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] font-bold text-amber-400 uppercase tracking-wider">
                    {pendingPasscodeAction ? 'Admin Passcode Confirmation' : 'In-Place Cloud Verification'}
                  </div>
                  <h2 id="admin-reverify-title" className="font-display text-base font-bold text-white truncate">
                    {pendingPasscodeAction?.title || 'Verify Server Admin Passcode'}
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={closePasscodePrompt}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-slate-300 hover:text-white hover:bg-white/10 shrink-0"
                aria-label="Close passcode dialog"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleReauthAdminPasscode} className="p-5 space-y-4">
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {pendingPasscodeAction?.description ||
                  'Your cloud admin passcode needs verification before saving changes. All your unsaved form inputs remain preserved in place.'}
              </p>
              {reauthError && (
                <div className="rounded-xl bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 px-3 py-2.5 flex items-start gap-2 text-xs font-medium text-red-700 dark:text-red-200">
                  <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                  <div className="flex-1 min-w-0 break-words">{reauthError}</div>
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Server Admin Passcode</label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    autoFocus
                    required
                    value={reauthPasscode}
                    onChange={(e) => {
                      setReauthPasscode(e.target.value);
                      if (reauthError) setReauthError(null);
                    }}
                    placeholder="Enter ADMIN_PASSCODE"
                    className="w-full h-11 pl-10 pr-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-amber-400"
                  />
                </div>
              </div>
              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={closePasscodePrompt}
                  className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={reauthing || !reauthPasscode.trim()}
                  className="flex-1 min-h-[44px] px-5 rounded-xl bg-[#0A192F] dark:bg-amber-400 text-amber-400 dark:text-[#0A192F] text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {reauthing ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Verifying...</span>
                    </>
                  ) : (
                    <span>Verify &amp; Continue</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
