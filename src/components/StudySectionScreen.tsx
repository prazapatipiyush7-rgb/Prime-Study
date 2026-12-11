import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  CheckCircle2,
  ChevronRight,
  Download,
  Edit3,
  FileText,
  Folder,
  KeyRound,
  Loader2,
  Lock,
  Play,
  Plus,
  Trash2,
  Video,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  cacheGeneratedBlobOffline,
  createStudySummaryPdfBlob,
  downloadFileWithProgress,
  DownloadProgress,
  hasOfflineCachedFile,
  saveOfflineDownloadRecord,
} from '../lib/offlineStorage';
import { getGoogleDriveDownloadUrl, resolveVideoSource } from '../lib/videoSource';
import { useHoldDragReorder } from '../lib/useHoldDragReorder';
import { Course, FolderItem, MaterialCategory, StudyMaterial } from '../types';
import { PullToRefresh } from './PullToRefresh';

interface StudySectionScreenProps {
  category: MaterialCategory;
  title: string;
  course?: Course | null;
  courses?: Course[];
  materials: StudyMaterial[];
  preloadedFolders?: FolderItem[];
  isAdmin?: boolean;
  isBatchUnlocked?: boolean;
  onRequestUnlock?: (course?: Course | null) => void;
  onBack: () => void;
  onPlayLecture: (lecture: StudyMaterial) => void;
  onOpenPdf: (material: StudyMaterial) => void;
  onRefresh: () => Promise<void> | void;
  onFoldersChanged?: () => void;
  onAddContent?: (folderId?: string) => void;
  onEditMaterial?: (material: StudyMaterial) => void;
  onDeleteMaterial?: (materialId: string) => Promise<void>;
}

function getSafeFileName(title: string, url: string, fallbackExt: string): string {
  const cleanTitle = title.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'study_material';
  const extMatch = url.split(/[?#]/)[0].match(/\.([a-zA-Z0-9]{2,5})$/);
  const ext = extMatch?.[1] || fallbackExt;
  return `${cleanTitle}.${ext}`;
}

type ModuleSortOrder = 'latest' | 'oldest' | 'chapter' | 'title_asc';

function toTimestampMs(iso?: string): number {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatLectureDateTime(iso?: string): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  const datePart = dt.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const timePart = dt.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  return `${datePart}, ${timePart}`;
}

export const StudySectionScreen: React.FC<StudySectionScreenProps> = ({
  category,
  title,
  course = null,
  courses = [],
  materials,
  preloadedFolders,
  isAdmin = false,
  isBatchUnlocked = false,
  onRequestUnlock,
  onBack,
  onPlayLecture,
  onOpenPdf,
  onRefresh,
  onFoldersChanged,
  onAddContent,
  onEditMaterial,
  onDeleteMaterial,
}: StudySectionScreenProps) => {
  const hasAccess =
    isAdmin ||
    (course
      ? !course.has_access_key || (course.is_locked !== undefined ? !course.is_locked : isBatchUnlocked)
      : isBatchUnlocked || courses.some((c) => c.is_locked === false || !c.has_access_key));
  const [selectedSubject, setSelectedSubject] = useState<string>('All');
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const filterMatchingFolders = (list?: FolderItem[]) =>
    (list || []).filter(
      (f) => f.category === category && (!course?.id || f.course_id === course.id)
    );

  const [folders, setFolders] = useState<FolderItem[]>(() => filterMatchingFolders(preloadedFolders));
  const [currentFolderId, setCurrentFolderId] = useState<string>('');
  const [folderBreadcrumbs, setFolderBreadcrumbs] = useState<Array<{ id: string; title: string }>>([]);
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  const [newFolderTitle, setNewFolderTitle] = useState('');
  const [folderError, setFolderError] = useState<string | null>(null);
  const [confirmDeleteFolderId, setConfirmDeleteFolderId] = useState<string | null>(null);
  const [deletingFolderId, setDeletingFolderId] = useState<string | null>(null);
  const [confirmDeleteMaterial, setConfirmDeleteMaterial] = useState<StudyMaterial | null>(null);
  const [deletingMaterialId, setDeletingMaterialId] = useState<string | null>(null);
  const [deleteMaterialError, setDeleteMaterialError] = useState<string | null>(null);

  const [downloadProgressMap, setDownloadProgressMap] = useState<Record<string, DownloadProgress>>({});
  const [downloadStatusMap, setDownloadStatusMap] = useState<Record<string, string>>({});
  const [downloadErrorMap, setDownloadErrorMap] = useState<Record<string, string>>({});
  const [offlineReadyMap, setOfflineReadyMap] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!Array.isArray(preloadedFolders)) return;
    const matching = filterMatchingFolders(preloadedFolders);
    if (matching.length > 0) {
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
    }
  }, [preloadedFolders, category, course?.id]);

  const loadFolders = async (forceRefresh = false) => {
    try {
      const courseIdParam = course?.id ? `&course_id=${encodeURIComponent(course.id)}` : '';
      const refreshParam = forceRefresh ? '&refresh=1' : '';
      const res = await apiRequest<{ folders: FolderItem[] }>(
        `/api/folders?category=${encodeURIComponent(category)}${courseIdParam}${refreshParam}`
      );
      setFolders(res.folders || []);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void loadFolders(false);
  }, [course?.id, category]);

  useEffect(() => {
    let active = true;
    const checkCached = async () => {
      const updates: Record<string, boolean> = {};
      await Promise.all(
        materials.slice(0, 60).map(async (m) => {
          const isLect = m.category === 'lectures';
          const targetUrl = isLect
            ? m.attached_note_file_url || `/api/files/pdf/${m.id}`
            : m.file_url || `/api/files/pdf/${m.id}`;
          if (targetUrl && !targetUrl.startsWith('internal-lesson://')) {
            const ok = await hasOfflineCachedFile(targetUrl);
            if (ok) updates[m.id] = true;
          }
        })
      );
      if (active) setOfflineReadyMap((prev) => ({ ...prev, ...updates }));
    };
    checkCached();
    return () => {
      active = false;
    };
  }, [materials]);

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderTitle.trim()) return;
    setFolderError(null);
    try {
      await apiRequest('/api/admin/folders', {
        method: 'POST',
        body: JSON.stringify({
          courseId: course?.id || 'general',
          category,
          parentFolderId: currentFolderId,
          title: newFolderTitle.trim(),
        }),
      });
      setNewFolderTitle('');
      setIsCreatingFolder(false);
      await loadFolders(true);
      onFoldersChanged?.();
    } catch (err) {
      setFolderError(err instanceof Error ? err.message : 'Failed to create folder.');
    }
  };

  const handleDeleteFolderConfirmed = async (folderId: string) => {
    setDeletingFolderId(folderId);
    setFolderError(null);
    try {
      await apiRequest(`/api/admin/folders/${folderId}`, { method: 'DELETE' });
      setConfirmDeleteFolderId(null);
      await loadFolders(true);
      onFoldersChanged?.();
      await onRefresh();
    } catch (err) {
      setFolderError(err instanceof Error ? err.message : 'Failed to delete folder.');
    } finally {
      setDeletingFolderId(null);
    }
  };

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

  const handleHeaderBack = () => {
    if (currentFolderId) {
      navigateToCrumb(folderBreadcrumbs.length - 2);
      return;
    }
    onBack();
  };

  const handleDownloadLectureNotes = async (item: StudyMaterial) => {
    setDownloadErrorMap((p) => {
      const next = { ...p };
      delete next[item.id];
      return next;
    });
    setDownloadProgressMap((p) => ({
      ...p,
      [item.id]: { receivedBytes: 0, totalBytes: 0, percent: 0 },
    }));

    try {
      if (item.attached_note_file_url) {
        const noteTitle = item.attached_note_title || `${item.title} Notes`;
        const noteFileName = getSafeFileName(noteTitle, item.attached_note_file_url, 'pdf');
        const res = await downloadFileWithProgress(item.attached_note_file_url, {
          fallbackMimeType: 'application/pdf',
          triggerDeviceSave: true,
          fileName: noteFileName,
          onProgress: (prog) => setDownloadProgressMap((p) => ({ ...p, [item.id]: prog })),
        });
        await saveOfflineDownloadRecord({
          ...item,
          id: `note_${item.id}`,
          title: noteTitle,
          file_url: item.attached_note_file_url,
          file_size_label: res.sizeLabel || 'PDF',
          is_downloaded: 1,
          downloaded_at: new Date().toISOString(),
          mime_type: res.mimeType,
          item_type: 'attached_note',
        });
        await apiRequest('/api/downloads', {
          method: 'POST',
          body: JSON.stringify({
            materialId: item.id,
            courseId: item.course_id || course?.id || 'general',
            category: 'notes',
            subject: item.subject,
            title: noteTitle,
            description: `Lecture notes for ${item.title}`,
            fileUrl: item.attached_note_file_url,
            fileSizeLabel: res.sizeLabel || 'PDF',
            mimeType: res.mimeType,
            itemType: 'attached_note',
            folderId: item.download_folder_id || item.folder_id || '',
            parentId: item.id,
          }),
        }).catch(() => {});
        setOfflineReadyMap((p) => ({ ...p, [item.id]: true }));
        setDownloadStatusMap((p) => ({
          ...p,
          [item.id]: `Notes saved (${res.sizeLabel || 'PDF'})`,
        }));
        await onRefresh();
        return;
      }

      const pdfVirtualUrl = `/api/files/pdf/${item.id}`;
      const summaryLines = [
        `Subject: ${item.subject} | Chapter ${item.chapter_number}`,
        item.teacher_name ? `Educator: ${item.teacher_name}` : '',
        '',
        item.description || '',
        '',
        ...(item.content_body || '').split('\n').filter(Boolean),
      ].filter((x, idx) => idx === 0 || Boolean(x) || idx < 4);
      const pdfBlob = createStudySummaryPdfBlob(item.title, summaryLines);
      const fileName = getSafeFileName(`${item.title} Notes`, pdfVirtualUrl, 'pdf');
      const res = await cacheGeneratedBlobOffline(pdfVirtualUrl, pdfBlob, {
        triggerDeviceSave: true,
        fileName,
      });
      await saveOfflineDownloadRecord({
        ...item,
        id: `note_${item.id}`,
        title: `${item.title} Notes`,
        file_url: pdfVirtualUrl,
        file_size_label: res.sizeLabel || 'PDF',
        is_downloaded: 1,
        downloaded_at: new Date().toISOString(),
        mime_type: res.mimeType,
        item_type: 'lecture_notes',
      });
      await apiRequest('/api/downloads', {
        method: 'POST',
        body: JSON.stringify({
          materialId: item.id,
          courseId: item.course_id || course?.id || 'general',
          category: 'notes',
          subject: item.subject,
          title: `${item.title} Notes`,
          description: item.description || `Lecture notes for ${item.title}`,
          fileUrl: pdfVirtualUrl,
          fileSizeLabel: res.sizeLabel || 'PDF',
          mimeType: res.mimeType,
          itemType: 'lecture_notes',
          folderId: item.download_folder_id || item.folder_id || '',
          parentId: item.id,
        }),
      }).catch(() => {});
      setOfflineReadyMap((p) => ({ ...p, [item.id]: true }));
      setDownloadStatusMap((p) => ({
        ...p,
        [item.id]: `Notes saved (${res.sizeLabel || 'PDF'})`,
      }));
      await onRefresh();
    } catch (err) {
      setDownloadErrorMap((p) => ({
        ...p,
        [item.id]: err instanceof Error ? err.message : 'Unable to download notes.',
      }));
    } finally {
      setDownloadProgressMap((p) => {
        const next = { ...p };
        delete next[item.id];
        return next;
      });
    }
  };

  const handleDownloadMaterial = async (item: StudyMaterial, overrideUrl?: string, customTitle?: string) => {
    const isLecture = item.category === 'lectures' && !overrideUrl;
    const rawUrl = overrideUrl || (isLecture ? item.video_url : item.file_url || `/api/files/pdf/${item.id}`);

    const resolved = isLecture && rawUrl ? resolveVideoSource(rawUrl) : null;
    const canDownloadDirectVideo =
      isLecture &&
      rawUrl &&
      !rawUrl.startsWith('internal-lesson://') &&
      (resolved?.kind === 'direct_video' || Boolean(getGoogleDriveDownloadUrl(rawUrl)));

    setDownloadErrorMap((p) => {
      const next = { ...p };
      delete next[item.id];
      return next;
    });
    setDownloadProgressMap((p) => ({
      ...p,
      [item.id]: { receivedBytes: 0, totalBytes: 0, percent: 0 },
    }));

    try {
      // Case 1: Lecture without direct raw video file -> download attached notes or generated Lecture Summary PDF
      if (isLecture && !canDownloadDirectVideo) {
        if (item.attached_note_file_url) {
          const noteTitle = item.attached_note_title || `${item.title} Notes`;
          const noteFileName = getSafeFileName(noteTitle, item.attached_note_file_url, 'pdf');
          const res = await downloadFileWithProgress(item.attached_note_file_url, {
            fallbackMimeType: 'application/pdf',
            triggerDeviceSave: true,
            fileName: noteFileName,
            onProgress: (prog) => setDownloadProgressMap((p) => ({ ...p, [item.id]: prog })),
          });
          await saveOfflineDownloadRecord({
            ...item,
            id: `note_${item.id}`,
            title: noteTitle,
            file_url: item.attached_note_file_url,
            file_size_label: res.sizeLabel || 'PDF',
            is_downloaded: 1,
            downloaded_at: new Date().toISOString(),
            mime_type: res.mimeType,
            item_type: 'attached_note',
          });
          await apiRequest('/api/downloads', {
            method: 'POST',
            body: JSON.stringify({
              materialId: item.id,
              courseId: item.course_id || course?.id || 'general',
              category: 'notes',
              subject: item.subject,
              title: noteTitle,
              description: `Attached notes for ${item.title}`,
              fileUrl: item.attached_note_file_url,
              fileSizeLabel: res.sizeLabel || 'PDF',
              mimeType: res.mimeType,
              itemType: 'attached_note',
              folderId: item.download_folder_id || item.folder_id || '',
              parentId: item.id,
            }),
          }).catch(() => {});
          setOfflineReadyMap((p) => ({ ...p, [item.id]: true }));
          setDownloadStatusMap((p) => ({
            ...p,
            [item.id]: `Saved lecture notes offline (${res.sizeLabel || 'Complete'})`,
          }));
          await onRefresh();
          return;
        }

        const pdfVirtualUrl = `/api/files/pdf/${item.id}`;
        const summaryLines = [
          `Subject: ${item.subject} | Chapter ${item.chapter_number}`,
          item.teacher_name ? `Educator: ${item.teacher_name}` : '',
          '',
          item.description || '',
          '',
          ...(item.content_body || '').split('\n').filter(Boolean),
        ].filter((x, idx) => idx === 0 || Boolean(x) || idx < 4);
        const pdfBlob = createStudySummaryPdfBlob(item.title, summaryLines);
        const fileName = getSafeFileName(item.title, pdfVirtualUrl, 'pdf');
        const res = await cacheGeneratedBlobOffline(pdfVirtualUrl, pdfBlob, {
          triggerDeviceSave: true,
          fileName,
        });
        await saveOfflineDownloadRecord({
          ...item,
          file_url: pdfVirtualUrl,
          file_size_label: res.sizeLabel || 'PDF',
          is_downloaded: 1,
          downloaded_at: new Date().toISOString(),
          mime_type: res.mimeType,
          item_type: 'lecture_notes',
        });
        await apiRequest('/api/downloads', {
          method: 'POST',
          body: JSON.stringify({
            materialId: item.id,
            courseId: item.course_id || course?.id || 'general',
            category: 'lectures',
            subject: item.subject,
            title: `${item.title} (Summary PDF)`,
            description: item.description,
            fileUrl: pdfVirtualUrl,
            fileSizeLabel: res.sizeLabel || 'PDF',
            mimeType: res.mimeType,
            itemType: 'lecture_notes',
            folderId: item.download_folder_id || item.folder_id || '',
          }),
        }).catch(() => {});
        setOfflineReadyMap((p) => ({ ...p, [item.id]: true }));
        setDownloadStatusMap((p) => ({
          ...p,
          [item.id]: `Saved lecture summary PDF offline (${res.sizeLabel || 'Complete'})`,
        }));
        await onRefresh();
        return;
      }

      const targetUrl =
        !rawUrl || rawUrl.startsWith('internal-lesson://') ? `/api/files/pdf/${item.id}` : rawUrl;
      const fallbackMime = isLecture ? 'video/mp4' : 'application/pdf';
      const fallbackExt = isLecture ? 'mp4' : 'pdf';
      const fileName = getSafeFileName(customTitle || item.title, targetUrl, fallbackExt);

      const res = await downloadFileWithProgress(targetUrl, {
        fallbackMimeType: fallbackMime,
        triggerDeviceSave: true,
        fileName,
        onProgress: (prog) => {
          setDownloadProgressMap((p) => ({ ...p, [item.id]: prog }));
        },
      });

      const savedRecord: StudyMaterial = {
        ...item,
        id: overrideUrl ? `note_${item.id}` : item.id,
        title: customTitle || item.title,
        file_url: overrideUrl ? overrideUrl : isLecture ? item.file_url : targetUrl,
        video_url: isLecture ? targetUrl : item.video_url,
        file_size_label: res.sizeLabel || item.file_size_label,
        is_downloaded: 1,
        downloaded_at: new Date().toISOString(),
        mime_type: res.mimeType,
        item_type: overrideUrl ? 'attached_note' : isLecture ? 'lecture_video' : item.category,
      };
      await saveOfflineDownloadRecord(savedRecord);

      await apiRequest('/api/downloads', {
        method: 'POST',
        body: JSON.stringify({
          materialId: overrideUrl ? undefined : item.id,
          courseId: item.course_id || course?.id || 'general',
          category: item.category,
          subject: item.subject,
          title: customTitle || item.title,
          description: item.description,
          fileUrl: overrideUrl || targetUrl,
          videoUrl: isLecture ? targetUrl : '',
          fileSizeLabel: res.sizeLabel || item.file_size_label,
          mimeType: res.mimeType,
          itemType: overrideUrl ? 'attached_note' : isLecture ? 'lecture_video' : item.category,
          folderId: item.download_folder_id || item.folder_id || '',
          parentId: overrideUrl ? item.id : undefined,
        }),
      });

      setOfflineReadyMap((p) => ({ ...p, [item.id]: true }));
      setDownloadStatusMap((p) => ({
        ...p,
        [item.id]: `Saved offline (${res.sizeLabel || 'Complete'})`,
      }));
      await onRefresh();
    } catch (err) {
      setDownloadErrorMap((p) => ({
        ...p,
        [item.id]: err instanceof Error ? err.message : 'Download failed.',
      }));
    } finally {
      setDownloadProgressMap((p) => {
        const next = { ...p };
        delete next[item.id];
        return next;
      });
    }
  };

  const isLecturesSection = category === 'lectures';
  const scopedMaterials = course?.id
    ? materials.filter((m) => !m.course_id || m.course_id === course.id)
    : materials;
  const filteredByCategory = scopedMaterials.filter((m) => m.category === category);
  const subjects = ['All', ...Array.from(new Set(filteredByCategory.map((m) => m.subject)))];
  const subjectFiltered =
    isLecturesSection || selectedSubject === 'All'
      ? filteredByCategory
      : filteredByCategory.filter((m) => m.subject === selectedSubject);

  const [sortOrder, setSortOrder] = useState<ModuleSortOrder>('latest');

  const currentFolders = folders
    .filter((f) => f.parent_folder_id === currentFolderId)
    .sort(
      (a, b) =>
        (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
        toTimestampMs(b.created_at) - toTimestampMs(a.created_at)
    );

  const handleReorderFolders = async (nextFolders: FolderItem[]) => {
    const orderedIds = nextFolders.map((f) => f.id);
    if (orderedIds.length === 0) return;
    const orderMap = new Map(orderedIds.map((id, idx) => [id, idx]));
    const prevFolders = folders;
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

  const folderDrag = useHoldDragReorder<FolderItem>({
    items: currentFolders,
    getId: (f) => f.id,
    enabled: Boolean(isAdmin && currentFolders.length > 1 && !confirmDeleteFolderId),
    onCommit: handleReorderFolders,
  });

  const visibleMaterials = subjectFiltered
    .filter((m) => (currentFolderId ? m.folder_id === currentFolderId : !m.folder_id || m.folder_id === ''))
    .sort((a, b) => {
      if (sortOrder === 'oldest') {
        return toTimestampMs(a.created_at) - toTimestampMs(b.created_at);
      }
      if (sortOrder === 'chapter') {
        return (a.chapter_number - b.chapter_number) || (toTimestampMs(b.created_at) - toTimestampMs(a.created_at));
      }
      if (sortOrder === 'title_asc') {
        return a.title.localeCompare(b.title);
      }
      return toTimestampMs(b.created_at) - toTimestampMs(a.created_at);
    });

  const handleToggleDpp = async (mat: StudyMaterial) => {
    setTogglingId(mat.id);
    try {
      await apiRequest('/api/progress/dpp', {
        method: 'POST',
        body: JSON.stringify({
          materialId: mat.id,
          completed: mat.is_dpp_completed !== 1,
        }),
      });
      onRefresh();
    } finally {
      setTogglingId(null);
    }
  };

  const handleDeleteMaterialConfirmed = async (materialId: string) => {
    if (!onDeleteMaterial || deletingMaterialId) return;
    setDeletingMaterialId(materialId);
    setDeleteMaterialError(null);
    try {
      await onDeleteMaterial(materialId);
      setConfirmDeleteMaterial(null);
    } catch (err) {
      setDeleteMaterialError(err instanceof Error ? err.message : 'Unable to delete module.');
    } finally {
      setDeletingMaterialId(null);
    }
  };

  return (
    <div className="min-h-screen w-full max-w-[100vw] overflow-x-clip bg-slate-50 dark:bg-slate-950 pb-24 animate-fadeIn">
      <header className="sticky top-0 z-30 bg-[#0A192F] text-white border-b border-white/10">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={handleHeaderBack}
              className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center rounded-xl hover:bg-white/10 shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="font-display text-lg font-bold truncate">{title}</h1>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {isAdmin && (
              <button
                type="button"
                onClick={() => setIsCreatingFolder(true)}
                className="min-h-[36px] px-3 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold flex items-center gap-1.5"
              >
                <Folder className="w-3.5 h-3.5 shrink-0" />
                <span>New Folder</span>
              </button>
            )}
            {isAdmin && onAddContent && (
              <button
                type="button"
                onClick={() => onAddContent(currentFolderId)}
                className="min-h-[36px] px-3 rounded-xl bg-[#112240] text-amber-400 border border-amber-400/30 text-xs font-bold flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>Add Content</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <PullToRefresh
        onRefresh={async () => {
          await Promise.all([onRefresh(), loadFolders(true)]);
        }}
        mode="window"
      >
      <main className="max-w-6xl mx-auto px-4 sm:px-6 pt-5 space-y-5 min-w-0">
        {!hasAccess ? (
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-8 sm:p-10 text-center max-w-xl mx-auto space-y-3 animate-slideUp">
            <Lock className="w-9 h-9 text-amber-500 mx-auto" />
            <h2 className="font-display text-base sm:text-lg font-bold text-[#0A192F] dark:text-white">{title} Locked</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Enter your Prime Study Access Key to unlock and view {title.toLowerCase()}.
            </p>
            <button
              type="button"
              onClick={() => onRequestUnlock?.(course)}
              className="min-h-[42px] px-5 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold inline-flex items-center gap-1.5"
            >
              <KeyRound className="w-4 h-4" />
              <span>Purchase</span>
            </button>
          </div>
        ) : (
          <>
            {/* Breadcrumb Navigation */}
            <div className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-400 overflow-x-auto py-1 min-w-0">
              <button
                type="button"
                onClick={() => navigateToCrumb(-1)}
                className="hover:text-[#0A192F] dark:hover:text-white font-bold text-[#0A192F] dark:text-white shrink-0"
              >
                {title}
              </button>
              {folderBreadcrumbs.map((crumb, idx) => (
                <React.Fragment key={crumb.id}>
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <button
                    type="button"
                    onClick={() => navigateToCrumb(idx)}
                    className={`hover:text-[#0A192F] dark:hover:text-white max-w-[180px] sm:max-w-[260px] truncate shrink-0 ${
                      idx === folderBreadcrumbs.length - 1 ? 'font-bold text-[#0A192F] dark:text-amber-400' : ''
                    }`}
                  >
                    {crumb.title}
                  </button>
                </React.Fragment>
              ))}
            </div>

            {folderError && (
              <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 px-4 py-2.5 text-xs text-red-700 dark:text-red-300">
                {folderError}
              </div>
            )}

            {/* Admin Create Folder Form */}
            {isCreatingFolder && (
              <form onSubmit={handleCreateFolder} className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-amber-300 dark:border-amber-500/40 shadow-sm space-y-3 min-w-0">
                <h3 className="font-display text-sm font-bold text-[#0A192F] dark:text-white break-words [overflow-wrap:anywhere]">
                  Create New Folder in {folderBreadcrumbs.length > 0 ? folderBreadcrumbs[folderBreadcrumbs.length - 1].title : title}
                </h3>
                <div className="flex flex-wrap sm:flex-nowrap gap-2">
                  <input
                    type="text"
                    value={newFolderTitle}
                    onChange={(e) => setNewFolderTitle(e.target.value)}
                    placeholder="Folder Name (e.g. Chapter 1, Extra Practice)"
                    className="flex-1 min-w-0 min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0A192F] dark:text-white text-xs focus:outline-none focus:border-[#0A192F] dark:focus:border-amber-400"
                    autoFocus
                  />
                  <button
                    type="submit"
                    className="min-h-[40px] px-4 rounded-xl bg-[#0A192F] text-amber-400 text-xs font-bold"
                  >
                    Create
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsCreatingFolder(false);
                      setNewFolderTitle('');
                    }}
                    className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-semibold"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}

            {!isLecturesSection && subjects.length > 1 && (
              <div className="flex flex-wrap items-center gap-2">
                {subjects.map((subj) => (
                  <button
                    key={subj}
                    type="button"
                    onClick={() => setSelectedSubject(subj)}
                    className={`min-h-[40px] px-3.5 sm:px-4 py-1.5 rounded-xl text-xs font-semibold transition ${
                      selectedSubject === subj
                        ? 'bg-[#0A192F] text-amber-400'
                        : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-[#0A192F] dark:hover:border-amber-400'
                    }`}
                  >
                    {subj}
                  </button>
                ))}
              </div>
            )}

            {isLecturesSection && !currentFolderId && currentFolders.length > 0 && (
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Choose a folder to view and watch lectures inside.
              </div>
            )}

            {currentFolders.length === 0 && visibleMaterials.length === 0 ? (
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-8 sm:p-10 text-center max-w-xl mx-auto">
                <FileText className="w-9 h-9 text-slate-400 mx-auto" />
                <h2 className="font-display text-base font-bold text-[#0A192F] dark:text-white mt-3">
                  {isLecturesSection && !currentFolderId
                    ? 'No lecture folders yet'
                    : 'No items in this folder yet'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {isLecturesSection && !currentFolderId
                    ? 'Create folders and add lectures inside them to organize this section.'
                    : 'Upload folders or materials to populate this section.'}
                </p>
                {isAdmin && (
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => setIsCreatingFolder(true)}
                      className="min-h-[40px] px-4 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <Folder className="w-4 h-4" />
                      <span>Create Folder</span>
                    </button>
                    {onAddContent && (
                      <button
                        type="button"
                        onClick={() => onAddContent(currentFolderId)}
                        className="min-h-[40px] px-4 rounded-xl bg-[#0A192F] text-amber-400 text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Add Content</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    {visibleMaterials.length > 0
                      ? `${visibleMaterials.length} ${visibleMaterials.length === 1 ? 'item' : 'items'}`
                      : `${currentFolders.length} ${currentFolders.length === 1 ? 'folder' : 'folders'}`}
                  </span>
                  {visibleMaterials.length > 0 && (
                    <label className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-[#0A192F] dark:text-white">
                      <ArrowUpDown className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                      <span className="text-slate-500 dark:text-slate-400">Sort:</span>
                      <select
                        aria-label={`Sort ${title}`}
                        value={sortOrder}
                        onChange={(e) => setSortOrder(e.target.value as ModuleSortOrder)}
                        className="bg-transparent text-[#0A192F] dark:text-white font-semibold focus:outline-none cursor-pointer pr-1"
                      >
                        <option value="latest" className="bg-white dark:bg-slate-900 text-[#0A192F] dark:text-white">
                          Latest to Oldest
                        </option>
                        <option value="oldest" className="bg-white dark:bg-slate-900 text-[#0A192F] dark:text-white">
                          Oldest to Latest
                        </option>
                        <option value="chapter" className="bg-white dark:bg-slate-900 text-[#0A192F] dark:text-white">
                          Chapter Order
                        </option>
                        <option value="title_asc" className="bg-white dark:bg-slate-900 text-[#0A192F] dark:text-white">
                          Title (A–Z)
                        </option>
                      </select>
                    </label>
                  )}
                </div>
                {/* Folders Grid */}
                {currentFolders.length > 0 && (
                  <div
                    ref={folderDrag.containerRef}
                    className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 min-w-0"
                  >
                    {folderDrag.displayItems.map((folder) => {
                      const confirming = confirmDeleteFolderId === folder.id;
                      const isHeld = folderDrag.draggingId === folder.id;
                      return (
                        <div
                          key={folder.id}
                          {...folderDrag.getItemProps(folder.id)}
                          className={`min-w-0 w-full bg-white dark:bg-slate-900 p-4 rounded-2xl border transition space-y-2.5 ${
                            isHeld
                              ? 'scale-[1.03] shadow-xl ring-2 ring-amber-400 border-amber-400 z-20 cursor-grabbing opacity-95'
                              : 'border-slate-200 dark:border-slate-800 hover:border-[#0A192F] dark:hover:border-amber-400/60'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2.5 min-w-0">
                            <button
                              type="button"
                              onClick={() => {
                                if (folderDrag.wasRecentlyDragged()) return;
                                navigateIntoFolder(folder);
                              }}
                              className="flex items-start gap-3 min-w-0 flex-1 text-left"
                            >
                              <div className="w-10 h-10 rounded-xl bg-amber-400/20 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0">
                                <Folder className="w-5 h-5 fill-amber-400 text-amber-600" />
                              </div>
                              <div className="min-w-0 flex-1">
                                <h3 className="font-display text-sm font-bold text-[#0A192F] dark:text-white break-words [overflow-wrap:anywhere] whitespace-normal leading-snug">
                                  {folder.title}
                                </h3>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">Folder</div>
                              </div>
                            </button>
                            {isAdmin && !confirming && (
                              <button
                                type="button"
                                data-no-drag="true"
                                onClick={() => setConfirmDeleteFolderId(folder.id)}
                                className="p-2 -mr-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 shrink-0"
                                aria-label="Delete folder"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                          {confirming && (
                            <div
                              data-no-drag="true"
                              className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px]"
                            >
                              <span className="text-red-600 dark:text-red-400 font-semibold">Delete folder &amp; subfolders?</span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  disabled={deletingFolderId === folder.id}
                                  onClick={() => handleDeleteFolderConfirmed(folder.id)}
                                  className="px-2.5 py-1 rounded-lg bg-red-600 text-white font-bold"
                                >
                                  {deletingFolderId === folder.id ? 'Deleting...' : 'Delete'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteFolderId(null)}
                                  className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Materials Grid */}
                {visibleMaterials.length > 0 && (
                  <div className={isLecturesSection ? 'grid grid-cols-1 md:grid-cols-2 gap-4' : 'grid md:grid-cols-2 lg:grid-cols-3 gap-4'}>
                    {visibleMaterials.map((item) => {
                      const isLecture = item.category === 'lectures';
                      const isDpp = item.category === 'dpps';
                      const matchingCourse = item.course_id
                        ? courses.find((c) => c.id === item.course_id)
                        : undefined;
                      const lockedByCourse =
                        !isAdmin &&
                        matchingCourse &&
                        matchingCourse.has_access_key &&
                        matchingCourse.is_locked;
                      const isDownloading = Boolean(downloadProgressMap[item.id]);
                      const dlProg = downloadProgressMap[item.id];
                      const isOffline = Boolean(offlineReadyMap[item.id] || (!isLecture && item.is_downloaded === 1));
                      const dlStatus = downloadStatusMap[item.id];
                      const dlError = downloadErrorMap[item.id];

                      if (isLecture) {
                        const lectureDateLabel = formatLectureDateTime(item.created_at);
                        return (
                          <div
                            key={item.id}
                            className="min-w-0 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 flex flex-col justify-between gap-3.5 hover:border-[#0A192F]/35 dark:hover:border-amber-400/50 transition animate-cardEnter"
                          >
                            <div className="flex items-start gap-3.5 sm:gap-4 min-w-0">
                              <button
                                type="button"
                                onClick={() =>
                                  lockedByCourse
                                    ? onRequestUnlock?.(courses.find((c) => c.id === item.course_id) || null)
                                    : onPlayLecture(item)
                                }
                                className="w-[44%] max-w-[172px] sm:max-w-[192px] shrink-0 aspect-video rounded-xl overflow-hidden bg-[#0A192F] relative group text-left"
                                aria-label={`Watch ${item.title}`}
                              >
                                {item.thumbnail_url ? (
                                  <img
                                    src={item.thumbnail_url}
                                    alt={item.title}
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-contain group-hover:scale-[1.02] transition-transform duration-200"
                                  />
                                ) : (
                                  <div className="w-full h-full bg-gradient-to-br from-[#061021] via-[#0A192F] to-[#112240] flex items-center justify-center">
                                    <Video className="w-7 h-7 text-amber-400/80" />
                                  </div>
                                )}
                              </button>

                              <div className="min-w-0 flex-1 flex flex-col justify-center gap-1.5">
                                <h3 className="font-display text-sm sm:text-base font-bold text-[#0A192F] dark:text-white leading-snug line-clamp-2 break-words">
                                  {item.title}
                                </h3>
                                {(lectureDateLabel || item.subject) && (
                                  <div className="text-xs font-medium text-slate-600 dark:text-slate-400 tabular-nums leading-relaxed break-words">
                                    {lectureDateLabel}
                                    {lectureDateLabel && item.subject ? (
                                      <span className="text-slate-400 dark:text-slate-500"> · {item.subject}</span>
                                    ) : !lectureDateLabel ? (
                                      item.subject
                                    ) : null}
                                  </div>
                                )}
                                {item.teacher_name && (
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                    {item.teacher_name}
                                  </div>
                                )}
                              </div>
                            </div>

                            {isDownloading && dlProg && (
                              <div className="space-y-1 bg-slate-50 dark:bg-slate-800/80 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700">
                                <div className="flex items-center justify-between text-[11px] font-semibold text-[#0A192F] dark:text-slate-200 tabular-nums">
                                  <span className="inline-flex items-center gap-1.5">
                                    <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-500" />
                                    Downloading notes...
                                  </span>
                                  <span>
                                    {dlProg.percent !== null
                                      ? `${dlProg.percent}%`
                                      : `${Math.max(1, Math.round(dlProg.receivedBytes / 1024))} KB`}
                                  </span>
                                </div>
                                <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                                  <div
                                    className="h-full bg-amber-400 transition-all duration-150"
                                    style={{ width: `${dlProg.percent ?? 55}%` }}
                                  />
                                </div>
                              </div>
                            )}

                            {dlStatus && !isDownloading && (
                              <div className="text-[11px] text-emerald-700 dark:text-emerald-300 font-medium">
                                {dlStatus}
                              </div>
                            )}

                            {dlError && (
                              <div className="text-[11px] text-red-600 dark:text-red-400 font-medium">
                                {dlError}
                              </div>
                            )}

                            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                              {lockedByCourse ? (
                                <button
                                  type="button"
                                  onClick={() => onRequestUnlock?.(courses.find((c) => c.id === item.course_id) || null)}
                                  className="w-full min-h-[42px] rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold flex items-center justify-center gap-2 hover:bg-amber-300 transition"
                                >
                                  <Lock className="w-4 h-4 shrink-0" />
                                  <span>Unlock Course</span>
                                </button>
                              ) : (
                                <div className="flex items-center gap-2.5">
                                  <button
                                    type="button"
                                    onClick={() => onPlayLecture(item)}
                                    className="min-h-[42px] px-4 rounded-xl bg-[#0A192F] text-white text-xs font-semibold flex-1 sm:flex-initial sm:min-w-[120px] inline-flex items-center justify-center gap-2 hover:bg-[#112240] transition whitespace-nowrap"
                                  >
                                    <Play className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                    <span>
                                      {item.is_completed === 1
                                        ? 'Rewatch'
                                        : (item.watched_seconds || 0) > 0
                                          ? 'Resume'
                                          : 'Watch'}
                                    </span>
                                  </button>
                                  <button
                                     type="button"
                                     onClick={() =>
                                       onOpenPdf(
                                         item.attached_note_file_url
                                           ? {
                                               ...item,
                                               id: item.attached_note_id || `note_${item.id}`,
                                               title: item.attached_note_title || `${item.title} Notes`,
                                               file_url: item.attached_note_file_url,
                                               category: 'notes',
                                               item_type: 'attached_note',
                                             }
                                           : {
                                               ...item,
                                               file_url: `/api/files/pdf/${item.id}`,
                                             }
                                       )
                                     }
                                     className="min-h-[42px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 text-[#0A192F] dark:text-white border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-2 hover:bg-amber-400 hover:text-[#0A192F] hover:border-amber-400 dark:hover:bg-amber-400 dark:hover:text-[#0A192F] transition whitespace-nowrap"
                                   >
                                     <FileText className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                                     <span>Notes</span>
                                   </button>
                                   <button
                                     type="button"
                                     disabled={isDownloading}
                                     onClick={() => handleDownloadLectureNotes(item)}
                                     aria-label={`Download ${item.title} notes`}
                                     title="Download Notes"
                                     className="min-h-[42px] min-w-[42px] px-3 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold inline-flex items-center justify-center hover:bg-amber-300 transition disabled:opacity-60"
                                   >
                                     {isDownloading ? (
                                       <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                                     ) : (
                                       <Download className="w-4 h-4 shrink-0" />
                                     )}
                                   </button>
                                 </div>
                              )}

                              {isAdmin && (
                                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                                  <span className="text-[11px] font-semibold text-slate-500">Admin Control</span>
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => onEditMaterial?.(item)}
                                      className="px-2.5 py-1 rounded-lg bg-[#0A192F] text-white font-semibold flex items-center gap-1 text-[11px]"
                                    >
                                      <Edit3 className="w-3.5 h-3.5 text-amber-400" />
                                      <span>Edit</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={deletingMaterialId === item.id}
                                      onClick={() => {
                                        setDeleteMaterialError(null);
                                        setConfirmDeleteMaterial(item);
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
                      }

                      const metaParts = [
                        item.subject,
                        `Chapter ${item.chapter_number}`,
                        item.file_size_label || undefined,
                      ].filter(Boolean);
                      return (
                        <div
                          key={item.id}
                          className="min-w-0 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col justify-between hover:border-[#0A192F]/35 dark:hover:border-amber-400/50 transition animate-cardEnter"
                        >
                          <div className="p-4 sm:p-5 flex-1 flex flex-col justify-between gap-4 min-w-0">
                            <div className="min-w-0">
                              <div className="flex items-center justify-between gap-2">
                                <div className="text-xs font-semibold text-amber-600 dark:text-amber-400 break-words">
                                  {metaParts.join(' · ')}
                                </div>
                                {isOffline && (
                                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 shrink-0">
                                    Offline Ready
                                  </span>
                                )}
                              </div>
                              <h3 className="font-display text-base font-bold text-[#0A192F] dark:text-white mt-1 break-words">{item.title}</h3>
                              {item.description && (
                                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed break-words">{item.description}</p>
                              )}
                              {item.teacher_name && (
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-2 truncate">Educator: {item.teacher_name}</div>
                              )}
                            </div>

                            <div className="space-y-2">
                              {isDownloading && dlProg && (
                                <div className="space-y-1 bg-slate-50 dark:bg-slate-800/80 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700">
                                  <div className="flex items-center justify-between text-[11px] font-semibold text-[#0A192F] dark:text-slate-200 tabular-nums">
                                    <span className="inline-flex items-center gap-1.5">
                                      <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-500" />
                                      Downloading...
                                    </span>
                                    <span>
                                      {dlProg.percent !== null
                                        ? `${dlProg.percent}%`
                                        : `${Math.max(1, Math.round(dlProg.receivedBytes / 1024))} KB`}
                                    </span>
                                  </div>
                                  <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                                    <div
                                      className="h-full bg-amber-400 transition-all duration-150"
                                      style={{ width: `${dlProg.percent ?? 55}%` }}
                                    />
                                  </div>
                                </div>
                              )}

                              {dlStatus && !isDownloading && (
                                <div className="text-[11px] text-emerald-700 dark:text-emerald-300 font-medium">
                                  {dlStatus}
                                </div>
                              )}

                              {dlError && (
                                <div className="text-[11px] text-red-600 dark:text-red-400 font-medium">
                                  {dlError}
                                </div>
                              )}

                              {lockedByCourse ? (
                                <button
                                  type="button"
                                  onClick={() => onRequestUnlock?.(courses.find((c) => c.id === item.course_id) || null)}
                                  className="w-full min-h-[44px] rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold flex items-center justify-center gap-2 hover:bg-amber-300 transition"
                                >
                                  <Lock className="w-4 h-4 shrink-0" />
                                  <span>Unlock Course</span>
                                </button>
                              ) : (
                                <div className="flex flex-col sm:flex-row gap-2">
                                  <button
                                    type="button"
                                    onClick={() => onOpenPdf(item)}
                                    className="flex-1 min-h-[44px] rounded-xl bg-[#0A192F] text-white text-xs font-semibold flex items-center justify-center gap-2 hover:bg-[#112240] transition"
                                  >
                                    <FileText className="w-4 h-4 text-amber-400" />
                                    <span>{item.category === 'notes' ? 'Open Notes' : 'Open Material'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isDownloading}
                                    onClick={() => handleDownloadMaterial(item)}
                                    className="min-h-[44px] px-3.5 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-amber-300 transition disabled:opacity-60"
                                  >
                                    {isDownloading ? (
                                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                                    ) : (
                                      <Download className="w-4 h-4 shrink-0" />
                                    )}
                                    <span>{isDownloading ? `${dlProg?.percent ?? 0}%` : isOffline ? 'Saved' : 'Download'}</span>
                                  </button>
                                </div>
                              )}

                              {isDpp && (
                                <button
                                  type="button"
                                  disabled={togglingId === item.id}
                                  onClick={() => handleToggleDpp(item)}
                                  className={`w-full min-h-[40px] rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 border transition ${
                                    item.is_dpp_completed === 1
                                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                                      : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-[#0A192F] dark:hover:border-amber-400'
                                  }`}
                                >
                                  <CheckCircle2 className="w-4 h-4" />
                                  <span>{item.is_dpp_completed === 1 ? 'DPP Completed' : 'Mark DPP Solved'}</span>
                                </button>
                              )}

                              {isAdmin && (
                                <div className="pt-2.5 mt-1 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                                  <span className="text-[11px] font-semibold text-slate-500">Admin Control</span>
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => onEditMaterial?.(item)}
                                      className="px-2.5 py-1 rounded-lg bg-[#0A192F] text-white font-semibold flex items-center gap-1 text-[11px]"
                                    >
                                      <Edit3 className="w-3.5 h-3.5 text-amber-400" />
                                      <span>Edit</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={deletingMaterialId === item.id}
                                      onClick={() => {
                                        setDeleteMaterialError(null);
                                        setConfirmDeleteMaterial(item);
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
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </main>
      </PullToRefresh>

      {confirmDeleteMaterial && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-md p-5 space-y-4 shadow-2xl animate-scaleUp">
            <h3 className="font-display text-base font-bold text-[#0A192F] dark:text-white">
              Delete "{confirmDeleteMaterial.title}"?
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              This will permanently remove this study item from this section. This action cannot be undone.
            </p>
            {deleteMaterialError && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {deleteMaterialError}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={Boolean(deletingMaterialId)}
                onClick={() => {
                  setConfirmDeleteMaterial(null);
                  setDeleteMaterialError(null);
                }}
                className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(deletingMaterialId)}
                onClick={() => void handleDeleteMaterialConfirmed(confirmDeleteMaterial.id)}
                className="px-4 py-2.5 rounded-xl bg-red-600 text-white text-xs font-bold hover:bg-red-700 transition disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                {deletingMaterialId ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                <span>{deletingMaterialId ? 'Deleting...' : 'Delete'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

