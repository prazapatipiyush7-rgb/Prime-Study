import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  Award,
  BarChart3,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  Clock,
  Download,
  Edit3,
  FileText,
  Folder,
  KeyRound,
  Loader2,
  Lock,
  MinusCircle,
  Paperclip,
  Play,
  Plus,
  Target,
  Timer,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  cacheGeneratedBlobOffline,
  createStudySummaryPdfBlob,
  downloadFileWithProgress,
  DownloadProgress,
  formatBytesLabel,
  getOfflineCachedBlobUrl,
  saveOfflineDownloadRecord,
} from '../lib/offlineStorage';
import { useHoldDragReorder } from '../lib/useHoldDragReorder';
import { Course, FolderItem, StudyMaterial, TestAttachment, TestDetail, TestResultResponse, TestSummary } from '../types';

interface TestsViewProps {
  initialTestId?: string;
  courses?: Course[];
  isAdmin?: boolean;
  isBatchUnlocked?: boolean;
  onRequestUnlock?: (course?: Course | null) => void;
  onTestCompleted?: () => void;
  onAddTest?: () => void;
  onEditTest?: (test: TestSummary) => void;
  onDeleteTest?: (testId: string) => Promise<void>;
  preloadedFolders?: FolderItem[];
  onFoldersChanged?: () => void;
}

function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins === 0) return `${secs}s`;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

export const TestsView: React.FC<TestsViewProps> = ({
  initialTestId,
  courses = [],
  isAdmin = false,
  isBatchUnlocked = false,
  onRequestUnlock,
  onTestCompleted,
  onAddTest,
  onEditTest,
  onDeleteTest,
  preloadedFolders,
  onFoldersChanged,
}) => {
  const hasAnyCourseUnlocked = courses.some((c) => c.is_locked === false);
  const hasAccess = isAdmin || isBatchUnlocked || hasAnyCourseUnlocked;
  const [tests, setTests] = useState<TestSummary[]>([]);
  const [sortOrder, setSortOrder] = useState<'latest' | 'oldest' | 'title_asc'>('latest');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const filterMatchingFolders = (list?: FolderItem[]) =>
    (list || []).filter((f) => f.category === 'tests');

  const [folders, setFolders] = useState<FolderItem[]>(() => filterMatchingFolders(preloadedFolders));
  const [currentFolderId, setCurrentFolderId] = useState<string>('');
  const [folderBreadcrumbs, setFolderBreadcrumbs] = useState<Array<{ id: string; title: string }>>([]);
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  const [newFolderTitle, setNewFolderTitle] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [confirmDeleteFolderId, setConfirmDeleteFolderId] = useState<string | null>(null);
  const [deletingFolderId, setDeletingFolderId] = useState<string | null>(null);
  const [confirmDeleteTest, setConfirmDeleteTest] = useState<TestSummary | null>(null);
  const [deletingTestId, setDeletingTestId] = useState<string | null>(null);
  const [deleteTestError, setDeleteTestError] = useState<string | null>(null);

  useEffect(() => {
    if (!Array.isArray(preloadedFolders)) return;
    const matching = filterMatchingFolders(preloadedFolders);
    if (matching.length === 0) return;
    setFolders((prev) => {
      if (
        prev.length === matching.length &&
        prev.every(
          (f, idx) =>
            f.id === matching[idx].id &&
            f.sort_order === matching[idx].sort_order &&
            f.title === matching[idx].title &&
            (f.parent_folder_id || '') === (matching[idx].parent_folder_id || '')
        )
      ) {
        return prev;
      }
      return matching;
    });
  }, [preloadedFolders]);

  const loadFolders = async (forceRefresh = false) => {
    try {
      const refreshParam = forceRefresh ? '&refresh=1' : '';
      const res = await apiRequest<{ folders: FolderItem[] }>(`/api/folders?category=tests${refreshParam}`);
      setFolders((res.folders || []).filter((f) => f.category === 'tests'));
    } catch {
      // ignore
    }
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderTitle.trim() || creatingFolder) return;
    setCreatingFolder(true);
    setFolderError(null);
    try {
      await apiRequest('/api/admin/folders', {
        method: 'POST',
        body: JSON.stringify({
          courseId: 'general',
          category: 'tests',
          parentFolderId: currentFolderId,
          title: newFolderTitle.trim(),
        }),
      });
      setNewFolderTitle('');
      setIsCreatingFolder(false);
      await loadFolders(true);
      onFoldersChanged?.();
    } catch (err) {
      setFolderError(err instanceof Error ? err.message : 'Failed to create test folder.');
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleDeleteFolderConfirmed = async (folderId: string) => {
    setDeletingFolderId(folderId);
    setFolderError(null);
    try {
      await apiRequest(`/api/admin/folders/${folderId}`, { method: 'DELETE' });
      setConfirmDeleteFolderId(null);
      if (currentFolderId === folderId) {
        navigateToCrumb(-1);
      }
      await loadFolders(true);
      onFoldersChanged?.();
      await loadTests();
    } catch (err) {
      setFolderError(err instanceof Error ? err.message : 'Failed to delete folder.');
    } finally {
      setDeletingFolderId(null);
    }
  };

  const handleDeleteTestConfirmed = async (testId: string) => {
    if (!onDeleteTest || deletingTestId) return;
    setDeletingTestId(testId);
    setDeleteTestError(null);
    try {
      await onDeleteTest(testId);
      setConfirmDeleteTest(null);
      await loadTests();
    } catch (err) {
      setDeleteTestError(err instanceof Error ? err.message : 'Unable to delete test.');
    } finally {
      setDeletingTestId(null);
    }
  };

  const handleReorderFolders = async (nextFolders: FolderItem[]) => {
    const prevFolders = [...folders];
    const orderMap = new Map<string, number>();
    const orderedIds = nextFolders.map((f, idx) => {
      orderMap.set(f.id, idx);
      return f.id;
    });
    setFolders((prev) =>
      prev.map((f) => (orderMap.has(f.id) ? { ...f, sort_order: orderMap.get(f.id)! } : f))
    );
    setFolderError(null);
    try {
      await apiRequest('/api/admin/folders/reorder', {
        method: 'PATCH',
        body: JSON.stringify({ orderedIds }),
      });
      onFoldersChanged?.();
    } catch (err) {
      setFolders(prevFolders);
      setFolderError(err instanceof Error ? err.message : 'Unable to save folder order.');
    }
  };

  const currentFolders = folders.filter((f) => (currentFolderId ? f.parent_folder_id === currentFolderId : !f.parent_folder_id || f.parent_folder_id === ''));

  const folderDrag = useHoldDragReorder<FolderItem>({
    items: currentFolders,
    getId: (f) => f.id,
    enabled: Boolean(isAdmin && currentFolders.length > 1 && !confirmDeleteFolderId),
    onCommit: handleReorderFolders,
  });

  const navigateIntoFolder = (folder: FolderItem) => {
    setCurrentFolderId(folder.id);
    setFolderBreadcrumbs((prev) => [...prev, { id: folder.id, title: folder.title }]);
  };

  const navigateToCrumb = (index: number) => {
    if (index < 0) {
      setCurrentFolderId('');
      setFolderBreadcrumbs([]);
    } else {
      const target = folderBreadcrumbs[index];
      setCurrentFolderId(target.id);
      setFolderBreadcrumbs((prev) => prev.slice(0, index + 1));
    }
  };

  const visibleTests = tests.filter((t) => (currentFolderId ? t.folder_id === currentFolderId : !t.folder_id || t.folder_id === ''));

  const [activeTest, setActiveTest] = useState<TestDetail | null>(null);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [secondsLeft, setSecondsLeft] = useState<number>(0);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<TestResultResponse | null>(null);
  const [resultFilter, setResultFilter] = useState<'all' | 'correct' | 'wrong' | 'skipped'>('all');
  const [previewAttachment, setPreviewAttachment] = useState<TestAttachment | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [previewFailed, setPreviewFailed] = useState<boolean>(false);
  const [attProgressMap, setAttProgressMap] = useState<Record<string, DownloadProgress>>({});
  const [attStatusMap, setAttStatusMap] = useState<Record<string, string>>({});
  const [attErrorMap, setAttErrorMap] = useState<Record<string, string>>({});

  const isPdfAttachment = (att: TestAttachment) =>
    att.mimeType.toLowerCase().includes('pdf') || /\.pdf(\?|$)/i.test(att.url) || /\.pdf$/i.test(att.name);

  const isImageAttachment = (att: TestAttachment) =>
    att.mimeType.toLowerCase().startsWith('image/') || /\.(png|jpe?g|webp|gif)(\?|$)/i.test(att.url);

  useEffect(() => {
    let active = true;
    let revokeUrl: string | null = null;
    setPreviewFailed(false);
    if (!previewAttachment) {
      setPreviewUrl('');
      return;
    }
    setPreviewUrl(previewAttachment.url);
    getOfflineCachedBlobUrl(previewAttachment.url).then((blobUrl) => {
      if (!active) {
        if (blobUrl) URL.revokeObjectURL(blobUrl);
        return;
      }
      if (blobUrl) {
        revokeUrl = blobUrl;
        setPreviewUrl(blobUrl);
      }
    });
    return () => {
      active = false;
      if (revokeUrl) URL.revokeObjectURL(revokeUrl);
    };
  }, [previewAttachment]);

  const handleDownloadAttachment = async (
    att: TestAttachment,
    meta?: { testId?: string; courseId?: string; subject?: string; testTitle?: string }
  ) => {
    setAttErrorMap((p) => {
      const next = { ...p };
      delete next[att.id];
      return next;
    });
    setAttProgressMap((p) => ({
      ...p,
      [att.id]: { receivedBytes: 0, totalBytes: 0, percent: 0 },
    }));

    try {
      const res = await downloadFileWithProgress(att.url, {
        fallbackMimeType: att.mimeType || 'application/pdf',
        triggerDeviceSave: true,
        fileName: att.name || 'test_file.pdf',
        onProgress: (prog) => setAttProgressMap((p) => ({ ...p, [att.id]: prog })),
      });

      const offlineRecord: StudyMaterial = {
        id: `testfile_${att.id}`,
        course_id: meta?.courseId || activeTest?.course_id || 'general',
        category: 'tests',
        subject: meta?.subject || activeTest?.subject || 'Test Paper',
        title: att.name || meta?.testTitle || 'Test File',
        description: meta?.testTitle ? `Attached file for ${meta.testTitle}` : 'Test Paper / Attachment',
        teacher_name: '',
        file_url: att.url,
        video_url: '',
        thumbnail_url: '',
        duration_seconds: 0,
        file_size_label: res.sizeLabel || att.sizeLabel || '',
        chapter_number: 1,
        content_body: '',
        created_at: new Date().toISOString(),
        is_downloaded: 1,
        downloaded_at: new Date().toISOString(),
        mime_type: res.mimeType || att.mimeType,
        item_type: 'test_file',
      };
      await saveOfflineDownloadRecord(offlineRecord);

      await apiRequest('/api/downloads', {
        method: 'POST',
        body: JSON.stringify({
          courseId: offlineRecord.course_id,
          category: 'tests',
          subject: offlineRecord.subject,
          title: offlineRecord.title,
          description: offlineRecord.description,
          fileUrl: att.url,
          fileSizeLabel: offlineRecord.file_size_label,
          mimeType: res.mimeType || att.mimeType,
          itemType: 'test_file',
          parentId: meta?.testId || activeTest?.id || '',
        }),
      }).catch(() => {});

      setAttStatusMap((p) => ({
        ...p,
        [att.id]: `Saved offline (${res.sizeLabel || formatBytesLabel(res.sizeBytes)})`,
      }));
    } catch (err) {
      setAttErrorMap((p) => ({
        ...p,
        [att.id]: err instanceof Error ? err.message : 'Download failed.',
      }));
    } finally {
      setAttProgressMap((p) => {
        const next = { ...p };
        delete next[att.id];
        return next;
      });
    }
  };

  const handleDownloadTestPaper = async (test: TestSummary) => {
    const key = `testpaper_${test.id}`;
    setAttErrorMap((p) => {
      const next = { ...p };
      delete next[key];
      return next;
    });
    setAttProgressMap((p) => ({
      ...p,
      [key]: { receivedBytes: 0, totalBytes: 0, percent: 25 },
    }));
    try {
      if (test.attachments && test.attachments.length > 0 && test.question_count === 0) {
        await handleDownloadAttachment(test.attachments[0], {
          testId: test.id,
          courseId: test.course_id,
          subject: test.subject,
          testTitle: test.title,
        });
        setAttStatusMap((p) => ({ ...p, [key]: 'Saved offline' }));
        return;
      }
      const resDetail = await apiRequest<{ test: TestDetail }>(`/api/tests/${test.id}`);
      const detail = resDetail.test;
      const lines: string[] = [
        `Subject: ${detail.subject} | Duration: ${detail.duration_minutes} mins | Total Marks: ${detail.total_marks}`,
        detail.scheduled_date ? `Scheduled: ${detail.scheduled_date}` : '',
        detail.description || '',
        '',
      ];
      detail.questions.forEach((q, idx) => {
        lines.push(`Q${idx + 1}. ${q.question} (${q.marks} Marks)`);
        q.options.forEach((opt, optIdx) => {
          lines.push(`   ${String.fromCharCode(65 + optIdx)}. ${opt}`);
        });
        lines.push('');
      });
      const pdfBlob = createStudySummaryPdfBlob(detail.title, lines.filter((x, i) => i < 4 || Boolean(x)));
      const virtualUrl = `/api/files/pdf/${key}`;
      const cleanName = detail.title.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'test_paper';
      const saved = await cacheGeneratedBlobOffline(virtualUrl, pdfBlob, {
        triggerDeviceSave: true,
        fileName: `${cleanName}.pdf`,
      });
      const offlineRecord: StudyMaterial = {
        id: key,
        course_id: detail.course_id || 'general',
        category: 'tests',
        subject: detail.subject,
        title: `${detail.title} (Question Paper)`,
        description: detail.description || 'Offline test paper PDF',
        teacher_name: '',
        file_url: virtualUrl,
        video_url: '',
        thumbnail_url: detail.thumbnail_url || '',
        duration_seconds: 0,
        file_size_label: saved.sizeLabel || 'PDF',
        chapter_number: 1,
        content_body: '',
        created_at: new Date().toISOString(),
        is_downloaded: 1,
        downloaded_at: new Date().toISOString(),
        mime_type: 'application/pdf',
        item_type: 'test_file',
      };
      await saveOfflineDownloadRecord(offlineRecord);
      await apiRequest('/api/downloads', {
        method: 'POST',
        body: JSON.stringify({
          courseId: offlineRecord.course_id,
          category: 'tests',
          subject: offlineRecord.subject,
          title: offlineRecord.title,
          description: offlineRecord.description,
          fileUrl: virtualUrl,
          fileSizeLabel: offlineRecord.file_size_label,
          mimeType: 'application/pdf',
          itemType: 'test_file',
          parentId: detail.id,
        }),
      }).catch(() => {});
      setAttStatusMap((p) => ({
        ...p,
        [key]: `Saved offline (${saved.sizeLabel || 'PDF'})`,
      }));
    } catch (err) {
      setAttErrorMap((p) => ({
        ...p,
        [key]: err instanceof Error ? err.message : 'Unable to download test paper.',
      }));
    } finally {
      setAttProgressMap((p) => {
        const next = { ...p };
        delete next[key];
        return next;
      });
    }
  };

  const loadTests = async () => {
    if (!hasAccess) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [res] = await Promise.all([
        apiRequest<{ tests: TestSummary[] }>('/api/tests'),
        loadFolders(false),
      ]);
      setTests(res.tests);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load tests.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTests();
  }, [hasAccess]);

  useEffect(() => {
    if (initialTestId && tests.length > 0 && !activeTest) {
      const target = tests.find((t) => t.id === initialTestId);
      if (target) {
        if (target.attempt_count > 0 && target.question_count > 0) {
          viewResults(target.id);
        } else if (target.question_count > 0) {
          startTest(target.id);
        } else if (target.attachments && target.attachments.length > 0) {
          setPreviewAttachment(target.attachments[0]);
        }
      }
    }
  }, [initialTestId, tests]);

  useEffect(() => {
    if (!activeTest || result || secondsLeft <= 0) return;
    const timer = window.setInterval(() => {
      setSecondsLeft((s) => {
        if (s <= 1) {
          handleSubmitTest();
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [activeTest, result, secondsLeft]);

  const startTest = async (testId: string) => {
    setLoading(true);
    setError(null);
    setResult(null);
    setResultFilter('all');
    setAnswers({});
    try {
      const res = await apiRequest<{ test: TestDetail }>(`/api/tests/${testId}`);
      if (res.test.questions.length === 0) {
        const firstFile = res.test.attachments?.[0];
        if (firstFile) {
          setPreviewAttachment(firstFile);
        } else {
          setError('This test has no questions or files attached yet.');
        }
        return;
      }
      setActiveTest(res.test);
      setSecondsLeft(res.test.duration_minutes * 60);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start test.');
    } finally {
      setLoading(false);
    }
  };

  const viewResults = async (testId: string) => {
    setLoading(true);
    setError(null);
    setResult(null);
    setResultFilter('all');
    try {
      const res = await apiRequest<TestResultResponse>(`/api/tests/${testId}/result`);
      const summary = tests.find((t) => t.id === testId);
      const headerMeta: TestDetail = {
        id: res.test?.id || testId,
        course_id: res.test?.course_id || summary?.course_id,
        title: res.test?.title || summary?.title || 'Test Results',
        subject: res.test?.subject || summary?.subject || 'Test',
        description: res.test?.description || summary?.description || '',
        duration_minutes: res.test?.duration_minutes || summary?.duration_minutes || 30,
        total_marks: res.test?.total_marks || res.attempt.total_marks,
        scheduled_date: res.test?.scheduled_date || summary?.scheduled_date || '',
        attachments: res.test?.attachments || summary?.attachments || [],
        questions: [],
      };
      setActiveTest(headerMeta);
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load test results.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmitTest = async () => {
    if (!activeTest || submitting) return;
    setSubmitting(true);
    try {
      const totalDuration = activeTest.duration_minutes * 60;
      const timeTakenSeconds = Math.max(1, totalDuration - secondsLeft);
      const res = await apiRequest<TestResultResponse>(`/api/tests/${activeTest.id}/submit`, {
        method: 'POST',
        body: JSON.stringify({ answers, timeTakenSeconds }),
      });
      setResult(res);
      setResultFilter('all');
      await loadTests();
      onTestCompleted?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit test.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!hasAccess) {
    return (
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-8 sm:p-10 text-center max-w-xl mx-auto space-y-3 animate-slideUp">
        <Lock className="w-9 h-9 text-amber-500 mx-auto" />
        <h4 className="font-display text-base font-bold text-[#0A192F] dark:text-white">Tests Locked</h4>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Enter your Prime Study Access Key to unlock and attempt all board tests.
        </p>
        <button
          type="button"
          onClick={() => onRequestUnlock?.(courses[0] || null)}
          className="min-h-[42px] px-5 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold inline-flex items-center gap-1.5 hover:bg-amber-300 transition"
        >
          <KeyRound className="w-4 h-4" />
          <span>Purchase</span>
        </button>
      </div>
    );
  }

  if (loading && tests.length === 0 && folders.length === 0 && !activeTest) {
    return (
      <div className="space-y-3">
        {[1, 2].map((n) => (
          <div key={n} className="h-28 rounded-2xl bg-slate-200/70 dark:bg-slate-800 animate-pulse" />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 p-5 text-sm text-red-700 dark:text-red-300 flex flex-wrap items-center justify-between gap-3">
        <span>{error}</span>
        <button
          type="button"
          onClick={() => {
            setError(null);
            setActiveTest(null);
            setResult(null);
            loadTests();
          }}
          className="px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-red-200 dark:border-red-800 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900/40 transition"
        >
          Back to Tests
        </button>
      </div>
    );
  }

  const attachmentModal = previewAttachment && (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6">
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
        <div className="bg-[#0A192F] text-white px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <FileText className="w-4 h-4 text-amber-400 shrink-0" />
            <span className="text-xs sm:text-sm font-semibold truncate">{previewAttachment.name}</span>
            {previewAttachment.sizeLabel && (
              <span className="text-[11px] text-slate-300 shrink-0">({previewAttachment.sizeLabel})</span>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={Boolean(attProgressMap[previewAttachment.id])}
              onClick={() => handleDownloadAttachment(previewAttachment)}
              className="px-3 py-1.5 rounded-lg bg-amber-400 text-[#0A192F] text-xs font-bold inline-flex items-center gap-1.5 hover:bg-amber-300 transition disabled:opacity-70"
            >
              {attProgressMap[previewAttachment.id] ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>
                {attProgressMap[previewAttachment.id]
                  ? `${attProgressMap[previewAttachment.id].percent ?? 0}%`
                  : attStatusMap[previewAttachment.id]
                    ? 'Saved'
                    : 'Download'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setPreviewAttachment(null)}
              className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white transition"
              aria-label="Close file preview"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
        {attStatusMap[previewAttachment.id] && (
          <div className="bg-emerald-50 dark:bg-emerald-950/40 border-b border-emerald-200 dark:border-emerald-900 px-4 py-1.5 text-xs text-emerald-800 dark:text-emerald-300 font-medium">
            {attStatusMap[previewAttachment.id]} — Available offline in My Downloads.
          </div>
        )}
        {attErrorMap[previewAttachment.id] && (
          <div className="bg-red-50 dark:bg-red-950/40 border-b border-red-200 dark:border-red-900 px-4 py-1.5 text-xs text-red-700 dark:text-red-300 font-medium">
            {attErrorMap[previewAttachment.id]}
          </div>
        )}
        <div className="flex-1 bg-slate-100 dark:bg-slate-950 overflow-auto flex items-center justify-center min-h-[60vh]">
          {previewFailed ? (
            <div className="p-8 text-center space-y-3 max-w-sm">
              <FileText className="w-10 h-10 text-amber-500 mx-auto" />
              <div className="text-sm font-bold text-[#0A192F] dark:text-white break-words">
                Unable to open {previewAttachment.name}
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                This file could not be previewed due to an error. Please try downloading it or contact your Administrator.
              </p>
            </div>
          ) : isPdfAttachment(previewAttachment) ? (
            <iframe
              src={previewUrl || previewAttachment.url}
              title={previewAttachment.name}
              onError={() => setPreviewFailed(true)}
              className="w-full h-[75vh] border-0 bg-white"
            />
          ) : isImageAttachment(previewAttachment) ? (
            <img
              src={previewUrl || previewAttachment.url}
              alt={previewAttachment.name}
              referrerPolicy="no-referrer"
              onError={() => setPreviewFailed(true)}
              className="max-w-full max-h-[75vh] object-contain p-3"
            />
          ) : (
            <div className="p-8 text-center space-y-3 max-w-sm">
              <FileText className="w-10 h-10 text-[#0A192F] dark:text-amber-400 mx-auto" />
              <div className="text-sm font-bold text-[#0A192F] dark:text-white break-words">{previewAttachment.name}</div>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Download this file to save it offline and view it on your device.
              </p>
              <button
                type="button"
                disabled={Boolean(attProgressMap[previewAttachment.id])}
                onClick={() => handleDownloadAttachment(previewAttachment)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0A192F] text-amber-400 text-xs font-bold"
              >
                <Download className="w-4 h-4" />
                <span>Download File</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  const renderAttachmentBar = (
    attachments?: TestAttachment[],
    meta?: { testId?: string; courseId?: string; subject?: string; testTitle?: string }
  ) => {
    if (!attachments || attachments.length === 0) return null;
    return (
      <div className="rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5 sm:p-4 space-y-2.5">
        <div className="flex items-center gap-1.5 text-xs font-bold text-[#0A192F] dark:text-white">
          <Paperclip className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
          <span>Test Paper / Attached Files ({attachments.length})</span>
        </div>
        <div className="grid sm:grid-cols-2 gap-2">
          {attachments.map((att) => {
            const prog = attProgressMap[att.id];
            return (
              <div
                key={att.id}
                className="flex flex-col gap-1.5 bg-white dark:bg-slate-800 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setPreviewAttachment(att)}
                    className="flex items-center gap-2 min-w-0 flex-1 text-left hover:text-[#0A192F] dark:hover:text-white"
                  >
                    <FileText className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span className="truncate font-semibold text-[#0A192F] dark:text-white">{att.name}</span>
                    {att.sizeLabel && <span className="text-[10px] text-slate-400 shrink-0">{att.sizeLabel}</span>}
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(prog)}
                    onClick={() => handleDownloadAttachment(att, meta)}
                    className="px-2.5 py-1.5 rounded-lg bg-amber-400 text-[#0A192F] hover:bg-amber-300 font-bold inline-flex items-center gap-1 shrink-0 disabled:opacity-70"
                    title={`Download ${att.name}`}
                    aria-label={`Download ${att.name}`}
                  >
                    {prog ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                    <span>{prog ? `${prog.percent ?? 0}%` : attStatusMap[att.id] ? 'Saved' : 'Download'}</span>
                  </button>
                </div>
                {attErrorMap[att.id] && (
                  <div className="text-[10px] text-red-600 dark:text-red-400">{attErrorMap[att.id]}</div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  // Active Test Runner or Comprehensive Result & Analysis View
  if (activeTest) {
    const mins = Math.floor(secondsLeft / 60);
    const secs = secondsLeft % 60;

    if (result) {
      const totalQuestions = result.attempt.total_questions ?? result.breakdown.length;
      const correctCount = result.attempt.correct_count;
      const wrongCount = result.attempt.wrong_count;
      const skippedCount =
        result.attempt.unattempted_count ?? Math.max(0, totalQuestions - correctCount - wrongCount);
      const attemptedCount = correctCount + wrongCount;
      const percentage =
        result.attempt.percentage ??
        (result.attempt.total_marks > 0
          ? Math.round((result.attempt.score / result.attempt.total_marks) * 1000) / 10
          : 0);
      const accuracy =
        result.attempt.accuracy_percent ??
        (attemptedCount > 0 ? Math.round((correctCount / attemptedCount) * 1000) / 10 : 0);
      const timeTakenSeconds = result.attempt.time_taken_seconds || 0;
      const avgTimePerQuestion = totalQuestions > 0 ? Math.round(timeTakenSeconds / totalQuestions) : 0;

      const performanceBadge =
        percentage >= 90
          ? { label: 'Outstanding', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' }
          : percentage >= 75
            ? { label: 'Very Good', cls: 'bg-sky-50 text-sky-700 border-sky-200' }
            : percentage >= 60
              ? { label: 'Good Pass', cls: 'bg-amber-50 text-amber-700 border-amber-200' }
              : { label: 'Needs Practice', cls: 'bg-rose-50 text-rose-700 border-rose-200' };

      const correctBarPct = totalQuestions > 0 ? (correctCount / totalQuestions) * 100 : 0;
      const wrongBarPct = totalQuestions > 0 ? (wrongCount / totalQuestions) * 100 : 0;
      const skippedBarPct = totalQuestions > 0 ? (skippedCount / totalQuestions) * 100 : 0;

      const analysisNotes: string[] = [];
      if (attemptedCount === 0) {
        analysisNotes.push('No questions were attempted in this submission.');
      } else if (accuracy >= 85) {
        analysisNotes.push(
          `Strong conceptual accuracy (${accuracy}%). Most of your attempted answers were right.`
        );
      } else if (accuracy >= 60) {
        analysisNotes.push(
          `Balanced accuracy (${accuracy}%). Reviewing your ${wrongCount} incorrect ${
            wrongCount === 1 ? 'question' : 'questions'
          } below will push your score higher.`
        );
      } else {
        analysisNotes.push(
          `Accuracy is currently ${accuracy}%. Revisit chapter notes and check the explanations below for the ${wrongCount} missed ${
            wrongCount === 1 ? 'question' : 'questions'
          }.`
        );
      }
      if (skippedCount > 0) {
        analysisNotes.push(
          `You skipped ${skippedCount} ${skippedCount === 1 ? 'question' : 'questions'}. Check their solutions below so you are prepared next time.`
        );
      }
      const allocatedSeconds = (activeTest.duration_minutes || 30) * 60;
      if (timeTakenSeconds <= allocatedSeconds * 0.5 && wrongCount > 0) {
        analysisNotes.push(
          `Finished in ${formatDuration(timeTakenSeconds)} (~${avgTimePerQuestion}s/question). Taking a few extra seconds to verify options can cut down avoidable mistakes.`
        );
      } else {
        analysisNotes.push(
          `Average pace: ~${avgTimePerQuestion}s per question (${formatDuration(timeTakenSeconds)} of ${activeTest.duration_minutes}m total).`
        );
      }

      const filteredBreakdown = result.breakdown
        .map((item, idx) => ({ item, qNumber: idx + 1 }))
        .filter(({ item }) => {
          const isSkipped = item.isSkipped ?? item.chosenIndex === -1;
          if (resultFilter === 'correct') return item.isCorrect;
          if (resultFilter === 'wrong') return !isSkipped && !item.isCorrect;
          if (resultFilter === 'skipped') return isSkipped;
          return true;
        });

      return (
        <div className="space-y-5 animate-slideUp">
          {attachmentModal}
          <div className="bg-[#0A192F] text-white rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <button
                type="button"
                onClick={() => {
                  setActiveTest(null);
                  setResult(null);
                }}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 shrink-0"
                aria-label="Back to tests"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div className="min-w-0 flex-1">
                <div className="text-xs text-amber-400 font-semibold truncate">
                  {activeTest.subject} · Test Result & Analysis
                </div>
                <h3 className="font-display text-base sm:text-lg font-bold truncate">{activeTest.title}</h3>
              </div>
            </div>

            <div className="text-right shrink-0">
              <div className="text-[11px] text-slate-300">Submitted</div>
              <div className="text-xs font-medium text-amber-300 tabular-nums">
                {new Date(result.attempt.submitted_at).toLocaleString([], {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                })}
              </div>
            </div>
          </div>

          {renderAttachmentBar(result.test?.attachments || activeTest.attachments)}

          {/* Score, Percentage, Accuracy & Breakdown Card */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-amber-600 dark:text-amber-400">Scorecard Overview</div>
                <div className="mt-1 flex items-baseline gap-3 flex-wrap">
                  <div className="font-display text-3xl sm:text-4xl font-bold text-[#0A192F] dark:text-white tabular-nums">
                    {result.attempt.score} / {result.attempt.total_marks}
                  </div>
                  <span className="text-sm font-semibold text-slate-500 dark:text-slate-400">Marks</span>
                </div>
              </div>
              <span
                className={`px-3 py-1 rounded-lg border text-xs font-bold ${performanceBadge.cls}`}
              >
                {performanceBadge.label}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  <BarChart3 className="w-3.5 h-3.5 text-[#0A192F] dark:text-amber-400" />
                  <span>Percentage</span>
                </div>
                <div className="mt-1 font-display text-xl sm:text-2xl font-bold text-[#0A192F] dark:text-white tabular-nums">
                  {percentage}%
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {result.attempt.score} of {result.attempt.total_marks} marks
                </div>
              </div>

              <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                  <Target className="w-3.5 h-3.5" />
                  <span>Accuracy</span>
                </div>
                <div className="mt-1 font-display text-xl sm:text-2xl font-bold text-emerald-800 dark:text-emerald-200 tabular-nums">
                  {accuracy}%
                </div>
                <div className="text-[11px] text-emerald-700/80 dark:text-emerald-300/80 tabular-nums">
                  {correctCount} of {attemptedCount} attempted
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Response Split</span>
                </div>
                <div className="mt-1 font-display text-lg sm:text-xl font-bold text-[#0A192F] dark:text-white tabular-nums">
                  <span className="text-emerald-700 dark:text-emerald-400">{correctCount}</span>
                  <span className="text-slate-400 mx-1">/</span>
                  <span className="text-red-600 dark:text-red-400">{wrongCount}</span>
                  <span className="text-slate-400 mx-1">/</span>
                  <span className="text-slate-600 dark:text-slate-300">{skippedCount}</span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Right / Wrong / Skipped</div>
              </div>

              <div className="rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  <Timer className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  <span>Time Taken</span>
                </div>
                <div className="mt-1 font-display text-xl sm:text-2xl font-bold text-[#0A192F] dark:text-white tabular-nums">
                  {formatDuration(timeTakenSeconds)}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  ~{avgTimePerQuestion}s per question
                </div>
              </div>
            </div>

            {/* Visual Accuracy & Attempt Distribution Bar */}
            {totalQuestions > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
                  <span className="font-semibold text-[#0A192F] dark:text-white">Question Distribution ({totalQuestions} Qs)</span>
                  <span className="tabular-nums">
                    Attempted {attemptedCount}/{totalQuestions}
                  </span>
                </div>
                <div className="h-3 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
                  {correctBarPct > 0 && (
                    <div
                      style={{ width: `${correctBarPct}%` }}
                      className="h-full bg-emerald-500 transition-all duration-500"
                      title={`Correct: ${correctCount}`}
                    />
                  )}
                  {wrongBarPct > 0 && (
                    <div
                      style={{ width: `${wrongBarPct}%` }}
                      className="h-full bg-red-500 transition-all duration-500"
                      title={`Wrong: ${wrongCount}`}
                    />
                  )}
                  {skippedBarPct > 0 && (
                    <div
                      style={{ width: `${skippedBarPct}%` }}
                      className="h-full bg-slate-300 dark:bg-slate-600 transition-all duration-500"
                      title={`Skipped: ${skippedCount}`}
                    />
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-600 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> Correct ({correctCount})
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-red-500" /> Wrong ({wrongCount})
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-slate-300 dark:bg-slate-600" /> Skipped ({skippedCount})
                  </span>
                </div>
              </div>
            )}

            {/* Performance Analysis Summary */}
            <div className="rounded-xl bg-[#0A192F]/[0.03] dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 p-4 space-y-2">
              <div className="text-xs font-bold text-[#0A192F] dark:text-white">Performance Analysis</div>
              <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                {analysisNotes.map((note, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                    <span>{note}</span>
                  </li>
                ))}
              </ul>
            </div>

            {result.newCertificate && (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 p-3.5 sm:p-4 flex items-center gap-3">
                <Award className="w-6 h-6 text-amber-600 dark:text-amber-400 shrink-0" />
                <div className="min-w-0">
                  <div className="text-sm font-bold text-[#0A192F] dark:text-white">Merit Certificate Unlocked</div>
                  <div className="text-xs text-slate-600 dark:text-slate-300 break-words">
                    {result.newCertificate.title} ({result.newCertificate.certificate_code}) — View in Certificates.
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Filter Tabs for Question-by-Question Review */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h4 className="font-display text-sm sm:text-base font-bold text-[#0A192F] dark:text-white">
              Question-by-Question Answer Key &amp; Analysis
            </h4>
            <div className="flex flex-wrap gap-2">
              {[
                { id: 'all' as const, label: `All (${totalQuestions})` },
                { id: 'correct' as const, label: `Correct (${correctCount})` },
                { id: 'wrong' as const, label: `Wrong (${wrongCount})` },
                { id: 'skipped' as const, label: `Skipped (${skippedCount})` },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setResultFilter(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
                    resultFilter === tab.id
                      ? 'bg-[#0A192F] text-amber-400 border-[#0A192F]'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {filteredBreakdown.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No questions match this filter.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredBreakdown.map(({ item, qNumber }) => {
                const isSkipped = item.isSkipped ?? item.chosenIndex === -1;
                const correctLetter = String.fromCharCode(65 + Math.max(0, item.correctIndex));
                const correctOptionText = item.options[item.correctIndex] || '';

                return (
                  <div
                    key={item.questionId}
                    className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="text-sm font-semibold text-[#0A192F] dark:text-white min-w-0 break-words">
                        Q{qNumber}. {item.question}
                      </div>
                      {item.isCorrect ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 px-2 py-0.5 rounded-md shrink-0">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Correct (+{item.marks})
                        </span>
                      ) : isSkipped ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-2 py-0.5 rounded-md shrink-0">
                          <MinusCircle className="w-3.5 h-3.5" /> Skipped (0)
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-600 dark:text-red-300 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 px-2 py-0.5 rounded-md shrink-0">
                          <XCircle className="w-3.5 h-3.5" /> Wrong (0)
                        </span>
                      )}
                    </div>

                    <div className="grid sm:grid-cols-2 gap-2 text-xs">
                      {item.options.map((opt, optIdx) => {
                        const isCorrectOpt = optIdx === item.correctIndex;
                        const isChosenOpt = optIdx === item.chosenIndex;
                        const optionLabel = String.fromCharCode(65 + optIdx);

                        return (
                          <div
                            key={optIdx}
                            className={`min-w-0 px-3 py-2.5 rounded-xl border flex items-start justify-between gap-2 break-words ${
                              isCorrectOpt
                                ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200 font-semibold'
                                : isChosenOpt
                                  ? 'bg-red-50 dark:bg-red-950/50 border-red-300 dark:border-red-700 text-red-800 dark:text-red-200 font-medium'
                                  : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            <span className="min-w-0 break-words">
                              <span className="font-mono font-bold mr-1.5">{optionLabel}.</span>
                              {opt}
                            </span>
                            {isCorrectOpt && isChosenOpt ? (
                              <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-900/60 px-1.5 py-0.5 rounded shrink-0">
                                Your Answer · Right
                              </span>
                            ) : isCorrectOpt ? (
                              <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-900/60 px-1.5 py-0.5 rounded shrink-0">
                                Right Answer
                              </span>
                            ) : isChosenOpt ? (
                              <span className="text-[10px] font-bold text-red-700 dark:text-red-300 bg-red-100 dark:bg-red-900/60 px-1.5 py-0.5 rounded shrink-0">
                                Your Answer
                              </span>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>

                    <div className="text-xs text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800 rounded-xl p-3 border border-slate-200/80 dark:border-slate-700 space-y-1 break-words">
                      <div className="font-semibold text-emerald-800 dark:text-emerald-300">
                        Right Answer: Option {correctLetter}
                        {correctOptionText ? ` — ${correctOptionText}` : ''}
                      </div>
                      {item.explanation ? (
                        <div className="text-slate-600 dark:text-slate-300 leading-relaxed">
                          <span className="font-semibold text-[#0A192F] dark:text-white">Analysis / Explanation:</span>{' '}
                          {item.explanation}
                        </div>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              setActiveTest(null);
              setResult(null);
            }}
            className="w-full h-11 rounded-xl bg-[#0A192F] text-amber-400 text-xs font-semibold hover:bg-[#112240] transition"
          >
            Back to All Tests
          </button>
        </div>
      );
    }

    return (
      <div className="space-y-5">
        {attachmentModal}
        <div className="bg-[#0A192F] text-white rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => {
                setActiveTest(null);
                setResult(null);
              }}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0 flex-1">
              <div className="text-xs text-amber-400 font-semibold truncate">{activeTest.subject}</div>
              <h3 className="font-display text-base sm:text-lg font-bold truncate">{activeTest.title}</h3>
            </div>
          </div>

          <div className="flex items-center gap-2 bg-[#112240] border border-amber-400/40 px-3.5 py-2 rounded-xl font-mono text-sm font-bold text-amber-400 tabular-nums shrink-0">
            <Clock className="w-4 h-4 shrink-0" />
            <span>
              {String(mins).padStart(2, '0')}:{String(secs).padStart(2, '0')}
            </span>
          </div>
        </div>

        {renderAttachmentBar(activeTest.attachments, {
          testId: activeTest.id,
          courseId: activeTest.course_id,
          subject: activeTest.subject,
          testTitle: activeTest.title,
        })}

        <div className="space-y-4">
          {activeTest.questions.map((q, idx) => (
            <div key={q.id} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="text-sm font-semibold text-[#0A192F] dark:text-white min-w-0 break-words">
                  Q{idx + 1}. {q.question}
                </div>
                <span className="text-xs text-slate-500 dark:text-slate-400 font-mono shrink-0 tabular-nums">{q.marks} Marks</span>
              </div>
              <div className="grid sm:grid-cols-2 gap-2.5">
                {q.options.map((opt, optIdx) => {
                  const selected = answers[q.id] === optIdx;
                  return (
                    <button
                      key={optIdx}
                      type="button"
                      onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: optIdx }))}
                      className={`min-w-0 w-full min-h-[44px] text-left px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-medium transition break-words ${
                        selected
                          ? 'bg-[#0A192F] text-white border-[#0A192F] dark:border-amber-400'
                          : 'bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-[#0A192F] dark:hover:border-amber-400'
                      }`}
                    >
                      {opt}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}

          <button
            type="button"
            disabled={submitting}
            onClick={handleSubmitTest}
            className="w-full h-12 rounded-xl bg-[#0A192F] text-amber-400 font-semibold text-sm hover:bg-[#112240] transition disabled:opacity-50"
          >
            {submitting ? 'Submitting & Grading...' : 'Submit Test'}
          </button>
        </div>
      </div>
    );
  }

  // Unified Test List
  const toTestTimeMs = (t: TestSummary): number => {
    const raw = t.created_at || t.scheduled_date || '';
    const parsed = raw ? Date.parse(raw) : NaN;
    return Number.isFinite(parsed) ? parsed : 0;
  };

  const sortedTests = [...visibleTests].sort((a, b) => {
    if (sortOrder === 'oldest') return toTestTimeMs(a) - toTestTimeMs(b);
    if (sortOrder === 'title_asc') return a.title.localeCompare(b.title);
    return toTestTimeMs(b) - toTestTimeMs(a);
  });

  return (
    <>
      {attachmentModal}
      {isCreatingFolder && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateFolder}
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-md p-5 space-y-4 shadow-2xl animate-scaleUp"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-[#0A192F] dark:text-white">
                {currentFolderId ? 'Create Test Subfolder' : 'Create Test Folder'}
              </h3>
              <button
                type="button"
                onClick={() => setIsCreatingFolder(false)}
                className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {folderError && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 text-xs text-red-700 dark:text-red-300">
                {folderError}
              </div>
            )}
            <input
              type="text"
              required
              placeholder="Folder Title (e.g. Chapter 1 Tests)"
              value={newFolderTitle}
              onChange={(e) => setNewFolderTitle(e.target.value)}
              className="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-[#0A192F] dark:text-white font-medium"
              autoFocus
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsCreatingFolder(false)}
                className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingFolder || !newFolderTitle.trim()}
                className="px-4 py-2.5 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold hover:bg-amber-300 transition disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                {creatingFolder && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{creatingFolder ? 'Creating...' : 'Create Folder'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {confirmDeleteFolderId && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-md p-5 space-y-4 shadow-2xl animate-scaleUp">
            <h3 className="font-display text-base font-bold text-[#0A192F] dark:text-white">Delete Test Folder?</h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Deleting this folder will remove all subfolders and unassign tests inside it. This action cannot be undone.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteFolderId(null)}
                className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(deletingFolderId)}
                onClick={() => handleDeleteFolderConfirmed(confirmDeleteFolderId)}
                className="px-4 py-2.5 rounded-xl bg-red-600 text-white text-xs font-bold hover:bg-red-700 transition disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                {deletingFolderId ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                <span>Delete Folder</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmDeleteTest && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-md p-5 space-y-4 shadow-2xl animate-scaleUp">
            <h3 className="font-display text-base font-bold text-[#0A192F] dark:text-white">
              Delete "{confirmDeleteTest.title}"?
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Deleting this test will remove it for all students. This action cannot be undone.
            </p>
            {deleteTestError && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {deleteTestError}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={Boolean(deletingTestId)}
                onClick={() => {
                  setConfirmDeleteTest(null);
                  setDeleteTestError(null);
                }}
                className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(deletingTestId)}
                onClick={() => void handleDeleteTestConfirmed(confirmDeleteTest.id)}
                className="px-4 py-2.5 rounded-xl bg-red-600 text-white text-xs font-bold hover:bg-red-700 transition disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                {deletingTestId ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                <span>{deletingTestId ? 'Deleting...' : 'Delete Test'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="space-y-5">
        {(folderBreadcrumbs.length > 0 || currentFolderId) && (
          <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 overflow-x-auto py-1">
            <button
              type="button"
              onClick={() => navigateToCrumb(-1)}
              className="hover:text-[#0A192F] dark:hover:text-white font-semibold transition shrink-0"
            >
              All Tests
            </button>
            {folderBreadcrumbs.map((crumb, idx) => (
              <React.Fragment key={crumb.id}>
                <ChevronRight className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                <button
                  type="button"
                  onClick={() => navigateToCrumb(idx)}
                  className={`truncate transition shrink-0 ${
                    idx === folderBreadcrumbs.length - 1
                      ? 'font-bold text-[#0A192F] dark:text-white'
                      : 'hover:text-[#0A192F] dark:hover:text-white'
                  }`}
                >
                  {crumb.title}
                </button>
              </React.Fragment>
            ))}
          </nav>
        )}

        {(currentFolders.length > 0 || isAdmin) && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-sm font-bold text-[#0A192F] dark:text-white">
                {currentFolderId ? 'Subfolders' : 'Folders'} {currentFolders.length > 0 ? `(${currentFolders.length})` : ''}
              </h3>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setFolderError(null);
                    setIsCreatingFolder(true);
                  }}
                  className="min-h-[36px] px-3 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold flex items-center gap-1.5 hover:bg-amber-300 transition"
                >
                  <Plus className="w-4 h-4" />
                  <span>{currentFolderId ? 'Create Subfolder' : 'Create Test Folder'}</span>
                </button>
              )}
            </div>
            {currentFolders.length > 0 && (
              <div
                ref={folderDrag.containerRef}
                className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3"
              >
                {folderDrag.displayItems.map((folder) => {
                  const isHeld = folderDrag.draggingId === folder.id;
                  return (
                    <div
                      key={folder.id}
                      {...(isAdmin ? folderDrag.getItemProps(folder.id) : {})}
                      className={`bg-white dark:bg-slate-900 rounded-2xl border p-4 flex items-center justify-between gap-3 transition shadow-sm ${
                        isHeld
                          ? 'scale-[1.03] shadow-xl ring-2 ring-amber-400 border-amber-400 z-20 cursor-grabbing opacity-95'
                          : 'border-slate-200 dark:border-slate-800 hover:border-[#0A192F]/40 dark:hover:border-amber-400/50 cursor-pointer'
                      }`}
                      onClick={() => {
                        if (folderDrag.wasRecentlyDragged()) return;
                        navigateIntoFolder(folder);
                      }}
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                          <Folder className="w-5 h-5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <h4 className="font-display text-sm font-bold text-[#0A192F] dark:text-white truncate">
                            {folder.title}
                          </h4>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">Folder</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0" onClick={(e) => e.stopPropagation()}>
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteFolderId(folder.id)}
                            className="p-2 rounded-xl text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition"
                            title="Delete Folder"
                            aria-label="Delete Folder"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                        <ChevronRight className="w-4 h-4 text-slate-400" />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {tests.length === 0 && folders.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-8 sm:p-10 text-center max-w-xl mx-auto">
            <ClipboardList className="w-8 h-8 text-slate-400 mx-auto" />
            <h4 className="font-display text-base font-bold text-[#0A192F] dark:text-white mt-2">No tests available yet</h4>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Published tests will appear here once added.</p>
            {isAdmin && onAddTest && (
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={onAddTest}
                  className="min-h-[42px] px-5 rounded-xl bg-[#0A192F] text-amber-400 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Test</span>
                </button>
              </div>
            )}
          </div>
        ) : sortedTests.length === 0 && currentFolders.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            <p>{currentFolderId ? 'This folder is empty.' : 'No root tests outside folders yet.'}</p>
            {isAdmin && onAddTest && (
              <button
                type="button"
                onClick={onAddTest}
                className="mt-3 min-h-[38px] px-4 rounded-xl bg-[#0A192F] text-amber-400 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Test</span>
              </button>
            )}
          </div>
        ) : sortedTests.length > 0 ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {sortedTests.length} {sortedTests.length === 1 ? 'test' : 'tests'}
              </span>
              <label className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-[#0A192F] dark:text-white">
                <ArrowUpDown className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                <span className="text-slate-500 dark:text-slate-400">Sort:</span>
                <select
                  aria-label="Sort Tests"
                  value={sortOrder}
                  onChange={(e) => setSortOrder(e.target.value as 'latest' | 'oldest' | 'title_asc')}
                  className="bg-transparent text-[#0A192F] dark:text-white font-semibold focus:outline-none cursor-pointer pr-1"
                >
                  <option value="latest" className="bg-white dark:bg-slate-900 text-[#0A192F] dark:text-white">
                    Latest to Oldest
                  </option>
                  <option value="oldest" className="bg-white dark:bg-slate-900 text-[#0A192F] dark:text-white">
                    Oldest to Latest
                  </option>
                  <option value="title_asc" className="bg-white dark:bg-slate-900 text-[#0A192F] dark:text-white">
                    Title (A–Z)
                  </option>
                </select>
              </label>
            </div>
            <div className="grid md:grid-cols-2 gap-4">
              {sortedTests.map((test) => {
          const matchingCourse = test.course_id ? courses.find((c) => c.id === test.course_id) || null : null;
          const isLocked =
            !isAdmin &&
            (matchingCourse
              ? (matchingCourse.has_access_key ? (matchingCourse.is_locked ?? true) : false)
              : !isBatchUnlocked);
          const hasAttempted = test.attempt_count > 0;
          const attachments = test.attachments || [];
          const hasQuestions = test.question_count > 0;
          const scorePct =
            test.latest_score !== null && test.total_marks > 0
              ? Math.round((test.latest_score / test.total_marks) * 100)
              : null;

          return (
            <div
              key={test.id}
              className="min-w-0 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col justify-between hover:border-[#0A192F]/40 dark:hover:border-amber-400/50 transition animate-cardEnter"
            >
              <div>
                {test.thumbnail_url && (
                  <div className="relative aspect-video bg-[#0A192F] overflow-hidden">
                    <img
                      src={test.thumbnail_url}
                      alt={test.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent flex items-end justify-between p-3">
                      <span className="text-xs font-semibold text-amber-400 truncate">{test.subject}</span>
                      {test.total_marks > 0 && (
                        <span className="text-[11px] font-mono font-semibold text-white bg-black/50 px-2 py-0.5 rounded-md tabular-nums">
                          {test.total_marks} Marks
                        </span>
                      )}
                    </div>
                  </div>
                )}
                <div className="p-4 sm:p-5 min-w-0">
                  <div className="text-xs text-amber-600 dark:text-amber-400 font-semibold break-words">
                    {test.subject}
                    {hasQuestions ? ` · ${test.question_count} Questions` : ''}
                    {attachments.length > 0
                      ? ` · ${attachments.length} File${attachments.length === 1 ? '' : 's'}`
                      : ''}
                    {test.total_marks > 0 ? ` · ${test.total_marks} Marks` : ''}
                  </div>
                  <h4 className="font-display text-base font-bold text-[#0A192F] dark:text-white mt-1 break-words">{test.title}</h4>
                  {test.description && (
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed break-words">{test.description}</p>
                  )}
                  <div className="mt-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums break-words">
                    Duration: {test.duration_minutes} mins · Scheduled: {test.scheduled_date}
                    {test.latest_score !== null && hasQuestions && (
                      <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                        {' '}
                        · Score: {test.latest_score}/{test.total_marks}
                        {scorePct !== null ? ` (${scorePct}%)` : ''}
                      </span>
                    )}
                  </div>

                  {!isLocked && attachments.length > 0 && (
                    <div className="mt-3 space-y-1.5">
                      {attachments.map((att) => {
                        const prog = attProgressMap[att.id];
                        return (
                          <div
                            key={att.id}
                            className="flex flex-col gap-1 bg-slate-50 dark:bg-slate-800 px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => setPreviewAttachment(att)}
                                className="flex items-center gap-2 min-w-0 flex-1 text-left"
                              >
                                <FileText className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                                <span className="truncate font-medium text-[#0A192F] dark:text-white">{att.name}</span>
                                {att.sizeLabel && (
                                  <span className="text-[10px] text-slate-400 shrink-0">{att.sizeLabel}</span>
                                )}
                              </button>
                              <button
                                type="button"
                                disabled={Boolean(prog)}
                                onClick={() =>
                                  handleDownloadAttachment(att, {
                                    testId: test.id,
                                    courseId: test.course_id,
                                    subject: test.subject,
                                    testTitle: test.title,
                                  })
                                }
                                className="px-2.5 py-1 rounded-lg bg-amber-400 text-[#0A192F] text-[11px] font-bold hover:bg-amber-300 inline-flex items-center gap-1 shrink-0 disabled:opacity-70"
                              >
                                {prog ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Download className="w-3 h-3" />
                                )}
                                <span>
                                  {prog
                                    ? `${prog.percent ?? 0}%`
                                    : attStatusMap[att.id]
                                      ? 'Saved'
                                      : 'Download'}
                                </span>
                              </button>
                            </div>
                            {attStatusMap[att.id] && !prog && (
                              <div className="text-[10px] text-emerald-700 dark:text-emerald-300 font-medium">
                                {attStatusMap[att.id]}
                              </div>
                            )}
                            {attErrorMap[att.id] && (
                              <div className="text-[10px] text-red-600 dark:text-red-400 font-medium">
                                {attErrorMap[att.id]}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              <div className="px-4 sm:px-5 pb-4 sm:pb-5 space-y-2">
                {attStatusMap[`testpaper_${test.id}`] && !attProgressMap[`testpaper_${test.id}`] && (
                  <div className="text-[11px] text-emerald-700 dark:text-emerald-300 font-medium">
                    {attStatusMap[`testpaper_${test.id}`]}
                  </div>
                )}
                {attErrorMap[`testpaper_${test.id}`] && (
                  <div className="text-[11px] text-red-600 dark:text-red-400 font-medium">
                    {attErrorMap[`testpaper_${test.id}`]}
                  </div>
                )}
                {isLocked ? (
                  <button
                    type="button"
                    onClick={() => onRequestUnlock?.(matchingCourse)}
                    className="w-full min-h-[44px] rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold flex items-center justify-center gap-2 hover:bg-amber-300 transition"
                  >
                    <Lock className="w-4 h-4 shrink-0" />
                    <span>Unlock Course to Start</span>
                  </button>
                ) : !hasQuestions && attachments.length > 0 ? (
                  <div className="flex flex-col sm:flex-row gap-2">
                    <button
                      type="button"
                      onClick={() => setPreviewAttachment(attachments[0])}
                      className="flex-1 min-h-[44px] rounded-xl bg-[#0A192F] text-white text-xs font-semibold flex items-center justify-center gap-2 hover:bg-[#112240] transition"
                    >
                      <FileText className="w-4 h-4 text-amber-400 shrink-0" />
                      <span>{attachments.length > 1 ? `Open Test File (${attachments.length})` : 'Open Test File'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(attProgressMap[`testpaper_${test.id}`])}
                      onClick={() => void handleDownloadTestPaper(test)}
                      className="min-h-[44px] px-3.5 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-amber-300 transition disabled:opacity-60"
                    >
                      <Download className="w-4 h-4 shrink-0" />
                      <span>{attProgressMap[`testpaper_${test.id}`] ? 'Saving...' : 'Download'}</span>
                    </button>
                  </div>
                ) : hasAttempted ? (
                  <div className="flex flex-col sm:flex-row gap-2">
                    <button
                      type="button"
                      onClick={() => viewResults(test.id)}
                      className="flex-1 min-h-[44px] rounded-xl bg-emerald-700 text-white text-xs font-semibold flex items-center justify-center gap-2 hover:bg-emerald-800 transition"
                    >
                      <BarChart3 className="w-4 h-4 text-amber-300 shrink-0" />
                      <span>See Results</span>
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(attProgressMap[`testpaper_${test.id}`])}
                      onClick={() => void handleDownloadTestPaper(test)}
                      className="min-h-[44px] px-3.5 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-amber-300 transition disabled:opacity-60"
                    >
                      <Download className="w-4 h-4 shrink-0" />
                      <span>{attProgressMap[`testpaper_${test.id}`] ? 'Saving...' : 'Download'}</span>
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-col sm:flex-row gap-2">
                    <button
                      type="button"
                      onClick={() => startTest(test.id)}
                      className="flex-1 min-h-[44px] rounded-xl bg-[#0A192F] text-white text-xs font-semibold flex items-center justify-center gap-2 hover:bg-[#112240] transition"
                    >
                      <Play className="w-4 h-4 text-amber-400 shrink-0" />
                      <span>Start Test</span>
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(attProgressMap[`testpaper_${test.id}`])}
                      onClick={() => void handleDownloadTestPaper(test)}
                      className="min-h-[44px] px-3.5 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-amber-300 transition disabled:opacity-60"
                    >
                      <Download className="w-4 h-4 shrink-0" />
                      <span>{attProgressMap[`testpaper_${test.id}`] ? 'Saving...' : 'Download'}</span>
                    </button>
                  </div>
                )}

                {isAdmin && (
                  <div className="pt-2.5 mt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                    <span className="text-[11px] font-semibold text-slate-500">Admin Control</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onEditTest?.(test)}
                        className="px-2.5 py-1 rounded-lg bg-[#0A192F] text-white font-semibold flex items-center gap-1 text-[11px]"
                      >
                        <Edit3 className="w-3.5 h-3.5 text-amber-400" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        disabled={deletingTestId === test.id}
                        onClick={() => {
                          setDeleteTestError(null);
                          setConfirmDeleteTest(test);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold flex items-center gap-1 text-[11px] disabled:opacity-50 transition"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })}
            </div>
          </div>
        ) : null}
      </div>
    </>
  );
};
