import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Award,
  Bell,
  CheckCircle2,
  ChevronRight,
  Download,
  Eye,
  FileText,
  Folder,
  HardDrive,
  HelpCircle,
  KeyRound,
  Loader2,
  Lock,
  MessageSquare,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  ShieldCheck,
  Smartphone,
  SunMoon,
  Trash2,
  WifiOff,
} from 'lucide-react';
import {
  getNativeAndroidPermissions,
  hasActiveWebPushSubscription,
  isAndroidBatteryOptimizationIgnored,
  requestAndroidBatteryOptimizationExemption,
  requestNotificationPermission,
  sendBrowserNotification,
  subscribeToWebPush,
} from '../hooks/usePWAInstall';
import { apiRequest } from '../lib/api';
import { CURRENT_APP_VERSION } from '../lib/appVersion';
import {
  downloadFileWithProgress,
  DownloadProgress,
  formatBytesLabel,
  getDeviceStoragePermissionStatus,
  hasOfflineCachedFile,
  listOfflineDownloads,
  listOfflineFolders,
  removeOfflineCachedFile,
  removeOfflineDownloadRecord,
  requestPersistentDeviceStorage,
  saveOfflineDownloadRecord,
  saveOfflineDownloadsSnapshot,
  saveOfflineFoldersSnapshot,
} from '../lib/offlineStorage';
import { useHoldDragReorder } from '../lib/useHoldDragReorder';
import { resolveVideoSource } from '../lib/videoSource';
import {
  CertificateItem,
  Course,
  FolderItem,
  PurchaseItem,
  StudyMaterial,
  SupportTicket,
  User,
} from '../types';
import { BrandMark } from './BrandMark';

interface DrawerSubpageProps {
  title: string;
  onBack: () => void;
  rightAction?: React.ReactNode;
  children: React.ReactNode;
}

const PageFrame: React.FC<DrawerSubpageProps> = ({ title, onBack, rightAction, children }) => (
  <div className="min-h-screen w-full max-w-[100vw] overflow-x-clip bg-slate-50 dark:bg-slate-950 pb-24 animate-fadeIn">
    <header className="sticky top-0 z-30 bg-[#0A192F] text-white border-b border-white/10">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center rounded-xl hover:bg-white/10 shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="font-display text-lg font-bold truncate">{title}</h1>
        </div>
        {rightAction && <div className="shrink-0">{rightAction}</div>}
      </div>
    </header>
    <main className="max-w-4xl mx-auto px-4 sm:px-6 pt-5 animate-slideUp">{children}</main>
  </div>
);

function buildFolderPathMap(folders: FolderItem[]): Record<string, string> {
  const byId = new Map<string, FolderItem>();
  folders.forEach((f) => byId.set(f.id, f));
  const memo: Record<string, string> = {};
  const resolve = (id: string, seen = new Set<string>()): string => {
    if (!id) return 'Downloads Root';
    if (memo[id]) return memo[id];
    const f = byId.get(id);
    if (!f || seen.has(id)) return f?.title || '';
    seen.add(id);
    const parent = f.parent_folder_id ? resolve(f.parent_folder_id, seen) : '';
    memo[id] = parent ? `${parent} / ${f.title}` : f.title;
    return memo[id];
  };
  folders.forEach((f) => resolve(f.id));
  return memo;
}

function getSafeDownloadFileName(item: StudyMaterial, url: string): string {
  const cleanTitle = (item.title || 'study_material').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  const extMatch = url.split(/[?#]/)[0].match(/\.([a-zA-Z0-9]{2,5})$/);
  const fallbackExt = item.category === 'lectures' || item.category === 'recorded_classes' ? 'mp4' : 'pdf';
  return `${cleanTitle}.${extMatch?.[1] || fallbackExt}`;
}

export const DownloadsPage: React.FC<{
  isAdmin?: boolean;
  isOnline?: boolean;
  isBatchUnlocked?: boolean;
  onRequestUnlock?: () => void;
  onBack: () => void;
  onOpenPdf: (material: StudyMaterial) => void;
  onPlayLecture?: (material: StudyMaterial) => void;
  onAddContent?: () => void;
}> = ({
  isAdmin = false,
  isOnline = true,
  isBatchUnlocked = false,
  onRequestUnlock,
  onBack,
  onOpenPdf,
  onPlayLecture,
  onAddContent,
}) => {
  const [downloads, setDownloads] = useState<StudyMaterial[]>([]);
  const [catalogItems, setCatalogItems] = useState<StudyMaterial[]>([]);
  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [currentFolderId, setCurrentFolderId] = useState<string>('');
  const [breadcrumbs, setBreadcrumbs] = useState<Array<{ id: string; title: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  const [newFolderTitle, setNewFolderTitle] = useState('');
  const [folderError, setFolderError] = useState<string | null>(null);
  const [confirmDeleteFolderId, setConfirmDeleteFolderId] = useState<string | null>(null);
  const [deletingFolderId, setDeletingFolderId] = useState<string | null>(null);

  const [cachedOfflineMap, setCachedOfflineMap] = useState<Record<string, boolean>>({});
  const [dlProgressMap, setDlProgressMap] = useState<Record<string, DownloadProgress>>({});
  const [dlErrorMap, setDlErrorMap] = useState<Record<string, string>>({});

  const loadOfflineOnly = async () => {
    const [offDl, offFolders] = await Promise.all([
      listOfflineDownloads(),
      listOfflineFolders('downloads'),
    ]);
    setDownloads(offDl);
    setCatalogItems([]);
    setFolders(offFolders);
  };

  const load = async (forceRefresh = false) => {
    setLoading(true);
    try {
      if (!isOnline) {
        await loadOfflineOnly();
        return;
      }
      if (!isBatchUnlocked && !isAdmin) {
        const offDl = await listOfflineDownloads();
        if (offDl.length > 0) {
          setDownloads(offDl);
        } else {
          setDownloads([]);
        }
        setLoading(false);
        return;
      }
      const res = await apiRequest<{
        downloads: StudyMaterial[];
        folders?: FolderItem[];
        catalogItems?: StudyMaterial[];
      }>(`/api/downloads${forceRefresh ? '?refresh=1' : ''}`);
      const dlList = res.downloads || [];
      const folderList = res.folders || [];
      setDownloads(dlList);
      setCatalogItems(res.catalogItems || []);
      setFolders(folderList);
      await saveOfflineDownloadsSnapshot(dlList).catch(() => {});
      await saveOfflineFoldersSnapshot('downloads', folderList).catch(() => {});
    } catch {
      await loadOfflineOnly();
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [isBatchUnlocked, isAdmin, isOnline]);

  useEffect(() => {
    let active = true;
    const checkCached = async () => {
      const next: Record<string, boolean> = {};
      await Promise.all(
        downloads.map(async (d) => {
          const url =
            d.category === 'lectures' || d.category === 'recorded_classes'
              ? d.video_url || d.file_url
              : d.file_url || `/api/files/pdf/${d.material_id || d.id}`;
          if (url) {
            const ok = await hasOfflineCachedFile(url);
            if (ok) next[d.id] = true;
          }
        })
      );
      if (active) setCachedOfflineMap(next);
    };
    checkCached();
    return () => {
      active = false;
    };
  }, [downloads]);

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderTitle.trim() || !isOnline) return;
    setFolderError(null);
    try {
      await apiRequest('/api/admin/folders', {
        method: 'POST',
        body: JSON.stringify({
          courseId: 'general',
          category: 'downloads',
          parentFolderId: currentFolderId,
          title: newFolderTitle.trim(),
        }),
      });
      setNewFolderTitle('');
      setIsCreatingFolder(false);
      await load(true);
    } catch (err) {
      setFolderError(err instanceof Error ? err.message : 'Unable to create folder.');
    }
  };

  const handleDeleteFolderConfirmed = async (folderId: string) => {
    setDeletingFolderId(folderId);
    setFolderError(null);
    try {
      await apiRequest(`/api/admin/folders/${folderId}`, { method: 'DELETE' });
      setConfirmDeleteFolderId(null);
      if (currentFolderId === folderId) {
        setCurrentFolderId('');
        setBreadcrumbs([]);
      }
      await load(true);
    } catch (err) {
      setFolderError(err instanceof Error ? err.message : 'Failed to delete folder.');
    } finally {
      setDeletingFolderId(null);
    }
  };

  const handleRemove = async (mat: StudyMaterial) => {
    const url =
      mat.category === 'lectures' || mat.category === 'recorded_classes'
        ? mat.video_url || mat.file_url
        : mat.file_url || `/api/files/pdf/${mat.material_id || mat.id}`;
    if (url) {
      await removeOfflineCachedFile(url);
    }
    await removeOfflineDownloadRecord(mat.id);
    if (isOnline) {
      await apiRequest(`/api/downloads/${mat.material_id || mat.id}`, { method: 'DELETE' }).catch(() => {});
    }
    await load();
  };

  const handleDownloadCatalogItem = async (item: StudyMaterial) => {
    const isVideo =
      item.category === 'lectures' ||
      item.category === 'recorded_classes' ||
      item.item_type === 'recorded_class' ||
      item.item_type === 'lecture_video';
    const rawUrl = isVideo ? item.video_url || item.file_url : item.file_url || `/api/files/pdf/${item.id}`;
    if (!rawUrl || rawUrl.startsWith('internal-lesson://')) {
      setDlErrorMap((p) => ({ ...p, [item.id]: 'No downloadable file attached.' }));
      return;
    }
    if (isVideo && resolveVideoSource(rawUrl).kind !== 'direct_video') {
      setDlErrorMap((p) => ({
        ...p,
        [item.id]: 'External YouTube/embed stream cannot be saved as a raw offline file.',
      }));
      return;
    }

    setDlErrorMap((p) => {
      const next = { ...p };
      delete next[item.id];
      return next;
    });
    setDlProgressMap((p) => ({
      ...p,
      [item.id]: { receivedBytes: 0, totalBytes: 0, percent: 0 },
    }));

    try {
      const res = await downloadFileWithProgress(rawUrl, {
        fallbackMimeType: isVideo ? 'video/mp4' : 'application/pdf',
        triggerDeviceSave: true,
        fileName: getSafeDownloadFileName(item, rawUrl),
        onProgress: (prog) => setDlProgressMap((p) => ({ ...p, [item.id]: prog })),
      });

      await saveOfflineDownloadRecord({
        ...item,
        file_url: rawUrl,
        file_size_label: res.sizeLabel || item.file_size_label,
        is_downloaded: 1,
        downloaded_at: new Date().toISOString(),
        mime_type: res.mimeType,
      });

      await apiRequest('/api/downloads', {
        method: 'POST',
        body: JSON.stringify({
          materialId: item.id,
          courseId: item.course_id || 'general',
          category: item.category,
          subject: item.subject,
          title: item.title,
          description: item.description,
          fileUrl: rawUrl,
          videoUrl: isVideo ? rawUrl : '',
          fileSizeLabel: res.sizeLabel || item.file_size_label,
          mimeType: res.mimeType,
          itemType: item.item_type || (isVideo ? 'lecture_video' : item.category),
          folderId: item.download_folder_id || item.folder_id || '',
        }),
      });

      await load();
    } catch (err) {
      setDlErrorMap((p) => ({
        ...p,
        [item.id]: err instanceof Error ? err.message : 'Download failed.',
      }));
    } finally {
      setDlProgressMap((p) => {
        const next = { ...p };
        delete next[item.id];
        return next;
      });
    }
  };

  const handleOpenItem = (d: StudyMaterial) => {
    const isVideo =
      d.category === 'lectures' ||
      d.category === 'recorded_classes' ||
      d.item_type === 'lecture_video' ||
      d.item_type === 'recorded_class';
    if (isVideo && onPlayLecture) {
      onPlayLecture({
        ...d,
        video_url: d.video_url || d.file_url,
      });
    } else {
      onOpenPdf(d);
    }
  };

  const categories = [
    { id: 'all', label: 'All Downloads' },
    { id: 'lectures', label: 'Lectures' },
    { id: 'notes', label: 'Notes' },
    { id: 'recorded_classes', label: 'Recorded Classes' },
    { id: 'dpps', label: 'DPPs' },
    { id: 'pyqs', label: 'PYQs' },
    { id: 'tests', label: 'Test Files' },
    { id: 'important_questions', label: 'Important Questions' },
    { id: 'revision_materials', label: 'Revision Materials' },
    { id: 'sample_papers', label: 'Sample Papers' },
    { id: 'syllabus', label: 'Syllabus' },
    { id: 'ebooks', label: 'E-Books' },
    { id: 'downloads', label: 'Downloads Library' },
  ];

  // Merge user's downloaded records with online catalog items that aren't downloaded yet
  const downloadedMaterialIds = new Set(downloads.map((d) => d.material_id || d.id));
  const undownloadedCatalog = isOnline
    ? catalogItems.filter((m) => !downloadedMaterialIds.has(m.id))
    : [];

  const combinedItems: Array<StudyMaterial & { _isDownloadedRecord: boolean }> = [
    ...downloads.map((d) => ({ ...d, _isDownloadedRecord: true })),
    ...undownloadedCatalog.map((m) => ({
      ...m,
      folder_id: m.download_folder_id || m.folder_id || '',
      _isDownloadedRecord: false,
    })),
  ];

  const folderPathMap = buildFolderPathMap(folders);
  const query = searchQuery.trim().toLowerCase();
  const isFiltering = Boolean(query) || selectedCategory !== 'all';

  const getItemFolderId = (d: StudyMaterial) => d.download_folder_id || d.folder_id || '';

  const filteredItems = combinedItems.filter((d) => {
    if (selectedCategory !== 'all' && (d.category || '').toLowerCase() !== selectedCategory.toLowerCase()) {
      return false;
    }
    if (query) {
      const fName = (folderPathMap[getItemFolderId(d)] || '').toLowerCase();
      const match =
        (d.title || '').toLowerCase().includes(query) ||
        (d.subject || '').toLowerCase().includes(query) ||
        (d.category || '').toLowerCase().includes(query) ||
        fName.includes(query);
      if (!match) return false;
    } else if (selectedCategory === 'all') {
      // Folder browsing view when not searching/filtering across categories
      const fId = getItemFolderId(d);
      if (currentFolderId) {
        if (fId !== currentFolderId) return false;
      } else {
        // At root: show items whose folder_id is empty OR not matching an existing downloads folder
        if (fId && folders.some((f) => f.id === fId)) return false;
      }
    }
    return true;
  });

  const currentSubfolders = folders
    .filter((f) => (f.parent_folder_id || '') === currentFolderId)
    .sort(
      (a, b) =>
        (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
        (Date.parse(b.created_at || '') || 0) - (Date.parse(a.created_at || '') || 0)
    );

  const handleReorderSubfolders = async (nextFolders: FolderItem[]) => {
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
    } catch (err) {
      setFolders(prevFolders);
      setFolderError(err instanceof Error ? err.message : 'Unable to save folder order.');
    }
  };

  const dlSubfolderDrag = useHoldDragReorder<FolderItem>({
    items: currentSubfolders,
    getId: (f) => f.id,
    enabled: Boolean(isAdmin && isOnline && !isFiltering && currentSubfolders.length > 1 && !confirmDeleteFolderId),
    onCommit: handleReorderSubfolders,
  });

  const navigateIntoFolder = (folder: FolderItem) => {
    setCurrentFolderId(folder.id);
    setBreadcrumbs((prev) => [...prev, { id: folder.id, title: folder.title }]);
  };

  const navigateToCrumb = (index: number) => {
    if (index < 0) {
      setCurrentFolderId('');
      setBreadcrumbs([]);
    } else {
      const target = breadcrumbs[index];
      setCurrentFolderId(target.id);
      setBreadcrumbs((prev) => prev.slice(0, index + 1));
    }
  };

  const adminHeaderActions =
    isAdmin && isOnline ? (
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setIsCreatingFolder(true)}
          className="min-h-[34px] px-3 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold inline-flex items-center gap-1.5"
        >
          <Folder className="w-3.5 h-3.5" />
          <span>New Folder</span>
        </button>
        {onAddContent && (
          <button
            type="button"
            onClick={onAddContent}
            className="min-h-[34px] px-3 rounded-xl bg-[#112240] text-amber-400 border border-amber-400/30 text-xs font-bold hidden sm:inline-flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Files</span>
          </button>
        )}
      </div>
    ) : null;

  return (
    <PageFrame title="My Downloads" onBack={onBack} rightAction={adminHeaderActions}>
      <div className="space-y-4">
        {!isOnline && (
          <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-2xl p-3.5 flex items-center gap-3 text-xs text-amber-900 dark:text-amber-200">
            <WifiOff className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>
              <strong>Offline Mode:</strong> You can browse and open all your saved offline downloads here without internet.
            </span>
          </div>
        )}

        {!isBatchUnlocked && !isAdmin && downloads.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-8 sm:p-10 text-center space-y-3">
            <Lock className="w-8 h-8 text-amber-500 mx-auto" />
            <h2 className="font-display text-base font-bold text-[#0A192F] dark:text-white">Downloads Locked</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Enter your Access Key to unlock offline study downloads.
            </p>
            {isOnline && (
              <button
                type="button"
                onClick={() => onRequestUnlock?.()}
                className="min-h-[42px] px-5 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold inline-flex items-center gap-1.5"
              >
                <KeyRound className="w-4 h-4" />
                <span>Purchase</span>
              </button>
            )}
          </div>
        ) : loading ? (
          <div className="h-32 rounded-2xl bg-slate-200 dark:bg-slate-800 animate-pulse" />
        ) : (
          <>
            {/* Search Box */}
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search downloaded lectures, DPPs, test papers, or folders..."
                className="w-full h-11 pl-10 pr-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs sm:text-sm text-[#0A192F] dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#0A192F] dark:focus:border-amber-400"
              />
            </div>

            {/* Category Filter Chips */}
            <div className="flex flex-wrap items-center gap-2 overflow-x-auto pb-1">
              {categories.map((cat) => {
                const count =
                  cat.id === 'all'
                    ? combinedItems.length
                    : combinedItems.filter((d) => (d.category || '').toLowerCase() === cat.id).length;
                if (cat.id !== 'all' && count === 0) return null;
                const isActive = selectedCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCategory(cat.id)}
                    className={`min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-semibold transition shrink-0 ${
                      isActive
                        ? 'bg-[#0A192F] text-amber-400'
                        : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-[#0A192F] dark:hover:border-amber-400'
                    }`}
                  >
                    {cat.label} ({count})
                  </button>
                );
              })}
            </div>

            {folderError && (
              <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 px-4 py-2.5 text-xs text-red-700 dark:text-red-300">
                {folderError}
              </div>
            )}

            {/* Admin Create Folder / Subfolder Form directly on Downloads Page */}
            {isCreatingFolder && isAdmin && isOnline && (
              <form
                onSubmit={handleCreateFolder}
                className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-amber-300 dark:border-amber-500/40 shadow-sm space-y-3 min-w-0"
              >
                <h3 className="font-display text-sm font-bold text-[#0A192F] dark:text-white break-words [overflow-wrap:anywhere]">
                  Create New Folder in {breadcrumbs.length > 0 ? breadcrumbs[breadcrumbs.length - 1].title : 'My Downloads'}
                </h3>
                <div className="flex flex-wrap sm:flex-nowrap gap-2">
                  <input
                    type="text"
                    value={newFolderTitle}
                    onChange={(e) => setNewFolderTitle(e.target.value)}
                    placeholder="Folder Name (e.g. Science Notes, Chapter 1)"
                    className="flex-1 min-w-0 min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0A192F] dark:text-white text-xs"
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

            {/* Folder Breadcrumbs */}
            {!isFiltering && (folders.length > 0 || isAdmin) && (
              <div className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-400 overflow-x-auto py-1 min-w-0">
                <button
                  type="button"
                  onClick={() => navigateToCrumb(-1)}
                  className="hover:text-[#0A192F] dark:hover:text-white font-bold text-[#0A192F] dark:text-white shrink-0"
                >
                  My Downloads
                </button>
                {breadcrumbs.map((crumb, idx) => (
                  <React.Fragment key={crumb.id}>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <button
                      type="button"
                      onClick={() => navigateToCrumb(idx)}
                      className={`hover:text-[#0A192F] dark:hover:text-white max-w-[180px] sm:max-w-[260px] truncate shrink-0 ${
                        idx === breadcrumbs.length - 1 ? 'font-bold text-[#0A192F] dark:text-amber-400' : ''
                      }`}
                    >
                      {crumb.title}
                    </button>
                  </React.Fragment>
                ))}
              </div>
            )}

            {/* Nested Folders Grid */}
            {!isFiltering && currentSubfolders.length > 0 && (
              <div
                ref={dlSubfolderDrag.containerRef}
                className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 min-w-0"
              >
                {dlSubfolderDrag.displayItems.map((folder) => {
                  const confirming = confirmDeleteFolderId === folder.id;
                  const isHeld = dlSubfolderDrag.draggingId === folder.id;
                  return (
                    <div
                      key={folder.id}
                      {...dlSubfolderDrag.getItemProps(folder.id)}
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
                            if (dlSubfolderDrag.wasRecentlyDragged()) return;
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
                        {isAdmin && isOnline && !confirming && (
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
                          <span className="text-red-600 dark:text-red-400 font-semibold">Delete folder?</span>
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

            {/* Downloaded & Organized Materials List */}
            {filteredItems.length === 0 && (isFiltering || currentSubfolders.length === 0) ? (
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-10 text-center space-y-2">
                <Download className="w-8 h-8 text-slate-400 mx-auto" />
                <h2 className="font-display text-base font-bold text-[#0A192F] dark:text-white">
                  {query ? 'No matching downloads found' : 'No Offline Downloads Here Yet'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {query
                    ? 'Try a different keyword or folder name.'
                    : 'Download any Lecture, DPP, Test file, or Study Material for offline access.'}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredItems.map((d) => {
                  const prog = dlProgressMap[d.id];
                  const dlErr = dlErrorMap[d.id];
                  const isOfflineBlobReady = Boolean(cachedOfflineMap[d.id]);
                  const folderPath = folderPathMap[getItemFolderId(d)];
                  const isVideo =
                    d.category === 'lectures' ||
                    d.category === 'recorded_classes' ||
                    d.item_type === 'lecture_video' ||
                    d.item_type === 'recorded_class';

                  return (
                    <div
                      key={`${d._isDownloadedRecord ? 'dl' : 'cat'}_${d.id}`}
                      className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5"
                    >
                      <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3">
                        <div className="text-left min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-semibold text-amber-600 dark:text-amber-400 truncate">
                              {(d.category || 'material').replace(/_/g, ' ').toUpperCase()} · {d.subject || 'General'}
                              {d.file_size_label ? ` · ${d.file_size_label}` : ''}
                            </span>
                            {isOfflineBlobReady && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                                Saved on Device
                              </span>
                            )}
                          </div>
                          <div className="font-semibold text-sm text-[#0A192F] dark:text-white truncate mt-0.5">
                            {d.title}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-2 tabular-nums">
                            {d._isDownloadedRecord && d.downloaded_at && (
                              <span>Downloaded {new Date(d.downloaded_at).toLocaleDateString()}</span>
                            )}
                            {folderPath && <span>Folder: {folderPath}</span>}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {d._isDownloadedRecord ? (
                            <>
                              <button
                                type="button"
                                onClick={() => handleOpenItem(d)}
                                className="min-h-[40px] px-3.5 rounded-xl bg-[#0A192F] text-white text-xs font-semibold hover:bg-[#112240]"
                              >
                                {isVideo ? 'Watch' : 'Open'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemove(d)}
                                aria-label="Remove download"
                                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              disabled={Boolean(prog) || !isOnline}
                              onClick={() => handleDownloadCatalogItem(d)}
                              className="min-h-[40px] px-3.5 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold inline-flex items-center gap-1.5 hover:bg-amber-300 disabled:opacity-60"
                            >
                              {prog ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                              <span>{prog ? `${prog.percent ?? 0}%` : 'Download Offline'}</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {prog && (
                        <div className="space-y-1 bg-slate-50 dark:bg-slate-800 p-2 rounded-xl border border-slate-200 dark:border-slate-700">
                          <div className="flex items-center justify-between text-[11px] font-semibold text-[#0A192F] dark:text-slate-200 tabular-nums">
                            <span>Downloading to offline storage...</span>
                            <span>
                              {prog.percent !== null ? `${prog.percent}%` : formatBytesLabel(prog.receivedBytes)}
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                            <div
                              className="h-full bg-amber-400 transition-all duration-150"
                              style={{ width: `${prog.percent ?? 55}%` }}
                            />
                          </div>
                        </div>
                      )}

                      {dlErr && (
                        <div className="text-[11px] text-red-600 dark:text-red-400 font-medium">{dlErr}</div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </PageFrame>
  );
};

export const PurchaseHistoryPage: React.FC<{
  courses?: Course[];
  isBatchUnlocked?: boolean;
  onRequestUnlock?: () => void;
  onBack: () => void;
}> = ({ courses = [], isBatchUnlocked = false, onRequestUnlock, onBack }) => {
  const [purchases, setPurchases] = useState<PurchaseItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiRequest<{ purchases: PurchaseItem[] }>('/api/profile/purchases')
      .then((res) => setPurchases(res.purchases || []))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [isBatchUnlocked]);

  return (
    <PageFrame title="Purchase History" onBack={onBack}>
      <div className="space-y-4">
        {!isBatchUnlocked && (
          <div className="bg-[#0A192F] text-white rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-bold text-amber-400">Prime Study Batch Locked</div>
              <div className="text-xs text-slate-300 mt-0.5">
                Enter your Access Key to unlock full access across all your devices.
              </div>
            </div>
            <button
              type="button"
              onClick={() => onRequestUnlock?.()}
              className="min-h-[40px] px-4 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>Purchase</span>
            </button>
          </div>
        )}

        {loading ? (
          <div className="h-32 rounded-2xl bg-slate-200 dark:bg-slate-800 animate-pulse" />
        ) : purchases.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No batch purchases found yet.
          </div>
        ) : (
          <div className="space-y-4">
            {purchases.map((p) => {
              const matchedCourse = p.course_id ? courses.find((c) => c.id === p.course_id) : undefined;
              const resolvedBanner = p.banner_url || matchedCourse?.banner_url || '';
              return (
                <div
                  key={p.id}
                  className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm"
                >
                  {resolvedBanner && (
                    <div className="w-full h-36 sm:h-44 bg-[#0A192F] relative overflow-hidden">
                      <img
                        src={resolvedBanner}
                        alt={p.course_title || matchedCourse?.title || 'Course banner'}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover opacity-90"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/75 to-transparent flex items-end p-4">
                        <span className="text-xs font-bold text-amber-400 bg-black/45 px-2.5 py-1 rounded-md backdrop-blur-xs">
                          Class {p.class_name || matchedCourse?.class_name || '10th'} · Batch Access Unlocked
                        </span>
                      </div>
                    </div>
                  )}
                  <div className="p-4 sm:p-5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 sm:gap-4">
                    <div className="flex items-center gap-3.5 min-w-0 flex-1">
                      {!resolvedBanner && (
                        <div className="w-11 h-11 rounded-xl bg-[#0A192F] text-amber-400 flex items-center justify-center shrink-0">
                          <Receipt className="w-5 h-5" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="font-display text-base font-bold text-[#0A192F] dark:text-white break-words">
                          {p.course_title || matchedCourse?.title || '10th Abhay Batch 2027'} (Class{' '}
                          {p.class_name || matchedCourse?.class_name || '10th'})
                        </div>
                        {(p.description || matchedCourse?.description) && (
                          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 line-clamp-2 break-words">
                            {p.description || matchedCourse?.description}
                          </p>
                        )}
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums break-words">
                          Order: {p.order_code} · Session {p.academic_session} ·{' '}
                          {new Date(p.purchased_at).toLocaleDateString()}
                        </div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-display text-sm font-bold text-[#0A192F] dark:text-white tabular-nums">
                        Unlocked
                      </div>
                      <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                        {p.status || 'Active'}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </PageFrame>
  );
};

export const CertificatesPage: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const [certs, setCerts] = useState<CertificateItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiRequest<{ certificates: CertificateItem[] }>('/api/profile/certificates')
      .then((res) => setCerts(res.certificates))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  return (
    <PageFrame title="Certificates" onBack={onBack}>
      {loading ? (
        <div className="h-32 rounded-2xl bg-slate-200 dark:bg-slate-800 animate-pulse" />
      ) : certs.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-10 text-center">
          <Award className="w-9 h-9 text-amber-500 mx-auto" />
          <h2 className="font-display text-base font-bold text-[#0A192F] dark:text-white mt-2">
            Earn Your First Merit Certificate
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Score 60% or above in any Prime Study Major Test to automatically unlock an official certificate.
          </p>
        </div>
      ) : (
        <div className="grid md:grid-cols-2 gap-4">
          {certs.map((c) => (
            <div
              key={c.id}
              className="min-w-0 bg-gradient-to-br from-[#0A192F] to-[#112240] text-white rounded-2xl p-5 sm:p-6 border border-amber-400/40 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Award className="w-7 h-7 text-amber-400 shrink-0" />
                <span className="font-mono text-xs text-amber-400 break-all">{c.certificate_code}</span>
              </div>
              <div className="min-w-0">
                <div className="text-xs text-slate-300">Prime Study · Class 10th</div>
                <h3 className="font-display text-lg font-bold text-white mt-0.5 break-words">{c.title}</h3>
              </div>
              <div className="text-xs text-slate-400 tabular-nums">
                Issued on {new Date(c.issued_at).toLocaleDateString()}
              </div>
            </div>
          ))}
        </div>
      )}
    </PageFrame>
  );
};

export const StudyMaterialsHubPage: React.FC<{
  materials: StudyMaterial[];
  isAdmin?: boolean;
  isBatchUnlocked?: boolean;
  onRequestUnlock?: () => void;
  onBack: () => void;
  onOpenPdf: (m: StudyMaterial) => void;
  onAddContent?: () => void;
}> = ({ materials, isAdmin = false, isBatchUnlocked = false, onRequestUnlock, onBack, onOpenPdf, onAddContent }) => {
  const hasAccess = isAdmin || isBatchUnlocked;
  const docs = materials.filter((m) => m.category !== 'lectures');
  const [dlProgMap, setDlProgMap] = useState<Record<string, DownloadProgress>>({});
  const [dlSavedMap, setDlSavedMap] = useState<Record<string, boolean>>({});
  const [dlStatusMap, setDlStatusMap] = useState<Record<string, string>>({});
  const [dlErrorMap, setDlErrorMap] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;
    Promise.all(
      docs.slice(0, 60).map(async (m) => {
        const url = m.file_url || `/api/files/pdf/${m.id}`;
        const ok = await hasOfflineCachedFile(url);
        return [m.id, ok] as const;
      })
    ).then((entries) => {
      if (!active) return;
      const next: Record<string, boolean> = {};
      for (const [id, ok] of entries) {
        if (ok) next[id] = true;
      }
      setDlSavedMap(next);
    });
    return () => {
      active = false;
    };
  }, [materials]);

  const handleDownloadDoc = async (m: StudyMaterial) => {
    const url = m.file_url || `/api/files/pdf/${m.id}`;
    setDlErrorMap((p) => {
      const next = { ...p };
      delete next[m.id];
      return next;
    });
    setDlProgMap((p) => ({
      ...p,
      [m.id]: { receivedBytes: 0, totalBytes: 0, percent: 0 },
    }));
    const safeName = `${(m.title || 'study_material').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48)}.pdf`;
    try {
      const res = await downloadFileWithProgress(url, {
        fallbackMimeType: 'application/pdf',
        triggerDeviceSave: true,
        fileName: safeName,
        onProgress: (prog) => setDlProgMap((p) => ({ ...p, [m.id]: prog })),
      });
      await saveOfflineDownloadRecord({
        ...m,
        file_url: url,
        file_size_label: res.sizeLabel || m.file_size_label,
        is_downloaded: 1,
        downloaded_at: new Date().toISOString(),
        mime_type: res.mimeType,
      });
      await apiRequest('/api/downloads', {
        method: 'POST',
        body: JSON.stringify({
          materialId: m.id,
          courseId: m.course_id || 'general',
          category: m.category,
          subject: m.subject,
          title: m.title,
          description: m.description,
          fileUrl: url,
          fileSizeLabel: res.sizeLabel || m.file_size_label,
          mimeType: res.mimeType,
          itemType: m.item_type || m.category,
          folderId: m.download_folder_id || m.folder_id || '',
        }),
      }).catch(() => {});
      setDlSavedMap((p) => ({ ...p, [m.id]: true }));
      setDlStatusMap((p) => ({
        ...p,
        [m.id]: `Saved offline (${res.sizeLabel || formatBytesLabel(res.sizeBytes)})`,
      }));
    } catch (err) {
      setDlErrorMap((p) => ({
        ...p,
        [m.id]: err instanceof Error ? err.message : 'Download failed.',
      }));
    } finally {
      setDlProgMap((p) => {
        const next = { ...p };
        delete next[m.id];
        return next;
      });
    }
  };

  return (
    <PageFrame title="Study Materials" onBack={onBack}>
      {!hasAccess ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-8 sm:p-10 text-center max-w-xl mx-auto space-y-3">
          <Lock className="w-9 h-9 text-amber-500 mx-auto" />
          <h2 className="font-display text-base font-bold text-[#0A192F] dark:text-white">Study Materials Locked</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Enter your Prime Study Access Key to unlock DPPs, PYQs, notes, sample papers, and e-books.
          </p>
          <button
            type="button"
            onClick={() => onRequestUnlock?.()}
            className="min-h-[42px] px-5 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold inline-flex items-center gap-1.5"
          >
            <KeyRound className="w-4 h-4" />
            <span>Purchase</span>
          </button>
        </div>
      ) : docs.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-8 sm:p-10 text-center max-w-xl mx-auto">
          <FileText className="w-9 h-9 text-slate-400 mx-auto" />
          <h2 className="font-display text-base font-bold text-[#0A192F] dark:text-white mt-3">
            No study materials available yet
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Uploaded notes, DPPs, PYQs, sample papers, and e-books will appear here.
          </p>
          {isAdmin && onAddContent && (
            <button
              type="button"
              onClick={onAddContent}
              className="mt-4 min-h-[42px] px-5 rounded-xl bg-[#0A192F] text-amber-400 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>Add Content</span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid md:grid-cols-2 gap-4">
          {docs.map((m) => {
            const prog = dlProgMap[m.id];
            const isSaved = Boolean(dlSavedMap[m.id] || m.is_downloaded === 1);
            const status = dlStatusMap[m.id];
            const errMsg = dlErrorMap[m.id];
            return (
              <div
                key={m.id}
                className="min-w-0 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 flex flex-col justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-amber-600 dark:text-amber-400 truncate">
                      {m.category.replace(/_/g, ' ').toUpperCase()} · {m.subject}
                    </div>
                    {isSaved && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 shrink-0">
                        Offline Ready
                      </span>
                    )}
                  </div>
                  <h3 className="font-display text-sm font-bold text-[#0A192F] dark:text-white mt-1 break-words">
                    {m.title}
                  </h3>
                  {m.description && (
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 break-words">{m.description}</p>
                  )}
                </div>
                {status && !prog && (
                  <div className="text-[11px] text-emerald-700 dark:text-emerald-300 font-medium">{status}</div>
                )}
                {errMsg && (
                  <div className="text-[11px] text-red-600 dark:text-red-400 font-medium">{errMsg}</div>
                )}
                <div className="flex flex-col sm:flex-row gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenPdf(m)}
                    className="flex-1 min-h-[40px] rounded-xl bg-[#0A192F] text-white text-xs font-semibold flex items-center justify-center gap-2"
                  >
                    <FileText className="w-4 h-4 text-amber-400 shrink-0" />
                    <span>{m.category === 'notes' ? 'Open Notes' : 'Open Material'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(prog)}
                    onClick={() => void handleDownloadDoc(m)}
                    className="min-h-[40px] px-3.5 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-amber-300 transition disabled:opacity-60"
                  >
                    {prog ? <Loader2 className="w-4 h-4 animate-spin shrink-0" /> : <Download className="w-4 h-4 shrink-0" />}
                    <span>{prog ? `${prog.percent ?? 0}%` : isSaved ? 'Saved' : 'Download'}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </PageFrame>
  );
};

export const HelpSupportPage: React.FC<{ onBack: () => void; initialTicketId?: string }> = ({
  onBack,
  initialTicketId,
}) => {
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(initialTicketId || null);
  const [loadingTickets, setLoadingTickets] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const loadTickets = () => {
    setLoadingTickets(true);
    apiRequest<{ tickets: SupportTicket[] }>('/api/support')
      .then((r) => setTickets(r.tickets || []))
      .catch(() => {})
      .finally(() => setLoadingTickets(false));
  };

  useEffect(() => {
    loadTickets();
  }, []);

  useEffect(() => {
    if (initialTicketId) {
      setSelectedTicketId(initialTicketId);
    }
  }, [initialTicketId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    setSubmitError(null);
    try {
      const res = await apiRequest<{ success?: boolean; id?: string; ticket?: SupportTicket }>('/api/support', {
        method: 'POST',
        body: JSON.stringify({ subject, message }),
      });
      setSubject('');
      setMessage('');
      setFeedback('Your support ticket has been sent to the Admin. Open it below anytime to check for replies.');
      if (res.ticket?.id) {
        setSelectedTicketId(res.ticket.id);
      }
      loadTickets();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Unable to submit support ticket.');
    } finally {
      setSubmitting(false);
    }
  };

  const selectedTicket = selectedTicketId ? tickets.find((t) => t.id === selectedTicketId) || null : null;

  const getTicketBadge = (status: string, hasReply: boolean) => {
    if (status === 'Resolved') {
      return {
        label: 'Solved',
        cls: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
      };
    }
    if (status === 'Replied' || hasReply) {
      return {
        label: 'Admin Replied',
        cls: 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800',
      };
    }
    return {
      label: 'Open',
      cls: 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800',
    };
  };

  if (selectedTicket) {
    const hasReply = Boolean(selectedTicket.admin_reply && selectedTicket.admin_reply.trim());
    const badge = getTicketBadge(selectedTicket.status, hasReply);
    return (
      <PageFrame title="Support Ticket Details" onBack={() => setSelectedTicketId(null)}>
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-semibold text-slate-400 tabular-nums">
                  Ticket raised on {new Date(selectedTicket.created_at).toLocaleString()}
                </div>
                <h2 className="font-display text-lg font-bold text-[#0A192F] dark:text-white mt-1 break-words">
                  {selectedTicket.subject}
                </h2>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className={`px-2.5 py-1 rounded-lg border text-xs font-bold ${badge.cls}`}>
                  {badge.label}
                </span>
                <button
                  type="button"
                  onClick={loadTickets}
                  disabled={loadingTickets}
                  className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                  aria-label="Refresh ticket status"
                >
                  <RefreshCw className={`w-4 h-4 ${loadingTickets ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-4 space-y-1.5">
              <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
                Your Message
              </div>
              <p className="text-sm text-[#0A192F] dark:text-slate-100 leading-relaxed whitespace-pre-wrap break-words">
                {selectedTicket.message}
              </p>
            </div>

            <div
              className={`rounded-xl border p-4 space-y-2 ${
                hasReply || selectedTicket.status === 'Resolved'
                  ? 'bg-[#0A192F]/[0.03] dark:bg-slate-800/80 border-[#0A192F]/20 dark:border-slate-700'
                  : 'bg-amber-50/50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/60'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-[#0A192F] dark:text-white">
                  {selectedTicket.status === 'Resolved' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  ) : (
                    <MessageSquare className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  )}
                  <span>Prime Study Admin Reply</span>
                </div>
                {selectedTicket.replied_at && (
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {new Date(selectedTicket.replied_at).toLocaleString()}
                  </span>
                )}
              </div>

              {hasReply ? (
                <p className="text-sm text-[#0A192F] dark:text-slate-100 leading-relaxed whitespace-pre-wrap break-words bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 p-3.5">
                  {selectedTicket.admin_reply}
                </p>
              ) : selectedTicket.status === 'Resolved' ? (
                <p className="text-xs text-emerald-800 dark:text-emerald-300 font-medium">
                  Your issue has been marked as solved by the Admin.
                </p>
              ) : (
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  Your ticket has been sent to the Admin in Student Activity. When the Admin replies or resolves your
                  issue, the message will appear right here.
                </p>
              )}

              {selectedTicket.status === 'Resolved' && selectedTicket.resolved_at && (
                <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 pt-1 tabular-nums">
                  Marked Solved on {new Date(selectedTicket.resolved_at).toLocaleString()}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setSelectedTicketId(null)}
              className="w-full h-11 rounded-xl bg-[#0A192F] text-amber-400 text-xs font-semibold hover:bg-[#112240] transition"
            >
              Back to Support Requests
            </button>
          </div>
        </div>
      </PageFrame>
    );
  }

  return (
    <PageFrame title="Help & Support" onBack={onBack}>
      <div className="space-y-5">
        <form
          onSubmit={handleSubmit}
          className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4"
        >
          <div className="flex items-center gap-2.5">
            <HelpCircle className="w-5 h-5 text-[#0A192F] dark:text-amber-400" />
            <h2 className="font-display text-base font-bold text-[#0A192F] dark:text-white">
              Raise a Student Support Ticket
            </h2>
          </div>
          {feedback && (
            <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 p-3 text-xs text-emerald-800 dark:text-emerald-300">
              {feedback}
            </div>
          )}
          {submitError && (
            <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 p-3 text-xs text-red-700 dark:text-red-300">
              {submitError}
            </div>
          )}
          <input
            type="text"
            required
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Subject (e.g., Video playback, Test query, Notes request)"
            className="w-full h-11 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0A192F] dark:text-white text-sm"
          />
          <textarea
            rows={4}
            required
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Describe your question or issue..."
            className="w-full p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0A192F] dark:text-white text-sm"
          />
          <button
            type="submit"
            disabled={submitting}
            className="min-h-[44px] px-6 rounded-xl bg-[#0A192F] text-amber-400 text-sm font-semibold disabled:opacity-60"
          >
            {submitting ? 'Submitting...' : 'Submit Ticket'}
          </button>
        </form>

        {tickets.length > 0 && (
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-sm font-bold text-[#0A192F] dark:text-white">
                Your Support Requests ({tickets.length})
              </h3>
              <button
                type="button"
                onClick={loadTickets}
                disabled={loadingTickets}
                className="text-xs font-semibold text-[#0A192F] dark:text-amber-400 inline-flex items-center gap-1 hover:underline"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingTickets ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>
            {tickets.map((t) => {
              const hasReply = Boolean(t.admin_reply && t.admin_reply.trim());
              const badge = getTicketBadge(t.status, hasReply);
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSelectedTicketId(t.id)}
                  className="w-full text-left p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-[#0A192F]/40 dark:hover:border-amber-400/50 transition flex items-start justify-between gap-3"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-[#0A192F] dark:text-white break-words">{t.subject}</span>
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${badge.cls}`}>
                        {badge.label}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 break-words">{t.message}</p>
                    {hasReply && (
                      <div className="text-[11px] font-semibold text-sky-700 dark:text-sky-400 inline-flex items-center gap-1 pt-0.5">
                        <MessageSquare className="w-3 h-3 shrink-0" />
                        <span>Admin replied — tap to open ticket</span>
                      </div>
                    )}
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0 mt-1" />
                </button>
              );
            })}
          </div>
        )}
      </div>
    </PageFrame>
  );
};

export const ContactUsPage: React.FC<{ onBack: () => void; onOpenSupport?: () => void }> = ({
  onBack,
  onOpenSupport,
}) => (
  <PageFrame title="Contact Us" onBack={onBack}>
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-6 space-y-5">
      <div className="flex items-center gap-3.5">
        <BrandMark size="md" />
        <div className="min-w-0">
          <h2 className="font-display text-lg font-bold text-[#0A192F] dark:text-white break-words">
            Prime Study Academic Desk
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">Student Support &amp; Mentorship</p>
        </div>
      </div>
      <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 space-y-3">
        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed break-words">
          Need assistance with lectures, study notes, tests, or your student account? Submit a support request directly
          through the in-app Help &amp; Support portal.
        </p>
        {onOpenSupport && (
          <button
            type="button"
            onClick={onOpenSupport}
            className="min-h-[42px] px-5 rounded-xl bg-[#0A192F] text-amber-400 text-xs font-semibold inline-flex items-center gap-2"
          >
            <HelpCircle className="w-4 h-4 shrink-0" />
            <span>Open Help &amp; Support</span>
          </button>
        )}
      </div>
    </div>
  </PageFrame>
);

export const AboutPage: React.FC<{ onBack: () => void }> = ({ onBack }) => (
  <PageFrame title="About Prime Study" onBack={onBack}>
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 space-y-4">
      <div className="flex items-center gap-4">
        <BrandMark size="lg" />
        <div>
          <h2 className="font-display text-xl font-bold text-[#0A192F] dark:text-white">Prime Study</h2>
          <p className="text-xs text-amber-600 dark:text-amber-400 font-semibold">
            Dedicated Class 10th Board Excellence Program
          </p>
        </div>
      </div>
      <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
        Prime Study is built exclusively for Class 10th students preparing for Board Examinations. Every student gets
        structured Live Classes, HD Recorded Video Lectures with attached notes and progress resume, Daily Practice
        Problems (DPPs), Previous Year Questions (PYQs), timed Tests, Sample Papers, and Digital E-Books.
      </p>
    </div>
  </PageFrame>
);

export const SettingsPage: React.FC<{
  user: User;
  isRealAdmin?: boolean;
  studentTestingMode?: boolean;
  testingUnlocked?: boolean;
  onToggleStudentTestingMode?: (enabled: boolean) => void;
  onChangeTestingUnlocked?: (unlocked: boolean) => void;
  onPreviewStudentHome?: () => void;
  theme: 'light' | 'dark' | 'system';
  onChangeTheme: (theme: 'light' | 'dark' | 'system') => void;
  onBack: () => void;
  onOpenAdmin: () => void;
  checkingForUpdate?: boolean;
  updateCheckMessage?: string | null;
  onCheckForUpdates?: () => void;
}> = ({
  user,
  isRealAdmin: isRealAdminProp,
  studentTestingMode = false,
  testingUnlocked = true,
  onToggleStudentTestingMode,
  onChangeTestingUnlocked,
  onPreviewStudentHome,
  theme,
  onChangeTheme,
  onBack,
  onOpenAdmin,
  checkingForUpdate = false,
  updateCheckMessage = null,
  onCheckForUpdates,
}) => {
  const isRealAdmin = isRealAdminProp ?? user.role === 'admin';
  const [notifPerm, setNotifPerm] = useState<string>(() => {
    const native = getNativeAndroidPermissions();
    if (native) return native.notifications;
    return typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
  });
  const [storagePerm, setStoragePerm] = useState<'granted' | 'denied' | 'unsupported'>(() => {
    const native = getNativeAndroidPermissions();
    if (native) return native.storage;
    return 'denied';
  });
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [batteryUnrestricted, setBatteryUnrestricted] = useState<boolean | null>(() =>
    isAndroidBatteryOptimizationIgnored()
  );

  useEffect(() => {
    let active = true;
    const syncPerms = () => {
      const native = getNativeAndroidPermissions();
      if (active) {
        setBatteryUnrestricted(isAndroidBatteryOptimizationIgnored());
      }
      if (native && active) {
        setNotifPerm(native.notifications);
        setStoragePerm(native.storage);
        return;
      }
      if (active) {
        setNotifPerm(typeof Notification !== 'undefined' ? Notification.permission : 'unsupported');
      }
      void hasActiveWebPushSubscription().then((subOk) => {
        if (active) setPushSubscribed(subOk);
      });
      void getDeviceStoragePermissionStatus().then((st) => {
        if (active) setStoragePerm(st);
      });
    };
    syncPerms();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') syncPerms();
    };
    window.addEventListener('prime-study-android-permissions', syncPerms);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      window.removeEventListener('prime-study-android-permissions', syncPerms);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const handleEnableNotifications = async () => {
    const res = await requestNotificationPermission();
    setNotifPerm(res);
    const st = await getDeviceStoragePermissionStatus();
    setStoragePerm(st);
    if (res === 'granted') {
      const ok = await subscribeToWebPush();
      setPushSubscribed(ok);
      if (batteryUnrestricted === false) {
        requestAndroidBatteryOptimizationExemption();
      }
      sendBrowserNotification(
        'Prime Study Notifications Active',
        'Live classes, tests, and batch announcements will appear here in your status bar.'
      );
    }
  };

  const handleEnableStorage = async () => {
    const res = await requestPersistentDeviceStorage();
    setStoragePerm(res);
    const native = getNativeAndroidPermissions();
    if (native) {
      setNotifPerm(native.notifications);
    }
  };

  return (
    <PageFrame title="Settings" onBack={onBack}>
      <div className="space-y-4">
        {/* Theme Mode Selector (3 modes: Light, Dark, System) */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#0A192F] text-amber-400 flex items-center justify-center shrink-0">
              <SunMoon className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-display text-sm font-bold text-[#0A192F] dark:text-white">Theme Mode</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">Choose between Light, Dark, or System mode</p>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2 pt-1">
            {[
              { id: 'light' as const, label: 'Light Mode' },
              { id: 'dark' as const, label: 'Dark Mode' },
              { id: 'system' as const, label: 'System' },
            ].map((m) => {
              const active = theme === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onChangeTheme(m.id)}
                  className={`min-h-[42px] px-3 py-2 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 border ${
                    active
                      ? 'bg-[#0A192F] text-amber-400 border-[#0A192F] dark:border-amber-400'
                      : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                >
                  <span>{m.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Device Storage Permission */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <HardDrive className="w-5 h-5 text-[#0A192F] dark:text-amber-400 shrink-0" />
            <div className="min-w-0">
              <div className="font-semibold text-sm text-[#0A192F] dark:text-white">
                Device Storage &amp; Offline Downloads
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Status:{' '}
                {storagePerm === 'granted'
                  ? 'Allowed (Saves to phone Downloads/PrimeStudy & offline cache)'
                  : storagePerm === 'unsupported'
                    ? 'Browser cache active'
                    : 'Permission needed to save files to phone storage'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleEnableStorage()}
            className="min-h-[40px] px-4 rounded-xl bg-[#0A192F] text-amber-400 text-xs font-semibold shrink-0 self-start sm:self-auto"
          >
            {storagePerm === 'granted' ? 'Storage Allowed' : 'Allow Storage'}
          </button>
        </div>

        {/* Notifications Permission */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <Bell className="w-5 h-5 text-[#0A192F] dark:text-amber-400 shrink-0" />
            <div className="min-w-0">
              <div className="font-semibold text-sm text-[#0A192F] dark:text-white">
                Live Class &amp; Batch Notifications
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Status:{' '}
                {notifPerm === 'granted'
                  ? pushSubscribed
                    ? 'Active (Background push alerts enabled)'
                    : 'Enabled (Status bar alerts active)'
                  : notifPerm === 'denied'
                    ? 'Permission required for status bar alerts'
                    : 'Not enabled yet'}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 self-start sm:self-auto">
            {batteryUnrestricted === false && (
              <button
                type="button"
                onClick={() => requestAndroidBatteryOptimizationExemption()}
                className="min-h-[40px] px-3 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold shrink-0"
              >
                Allow Background Delivery
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleEnableNotifications()}
              className="min-h-[40px] px-4 rounded-xl bg-[#0A192F] text-amber-400 text-xs font-semibold shrink-0"
            >
              {notifPerm === 'granted' ? 'Test Notification' : 'Enable Alerts'}
            </button>
          </div>
        </div>

        {/* Admin-Only App Testing Mode (Student View Preview) */}
        {isRealAdmin && (
          <div className="bg-white dark:bg-slate-900 rounded-2xl border-2 border-amber-400/70 dark:border-amber-500/50 p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-amber-400/15 border border-amber-400/40 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                  <Eye className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-display text-sm font-bold text-[#0A192F] dark:text-white">
                      App Testing Mode (Student View)
                    </h3>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide border ${
                        studentTestingMode
                          ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {studentTestingMode ? 'Active' : 'Off'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                    Test, run, and play the full app as a student without creating a student account. Only visible to Admin.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onToggleStudentTestingMode?.(!studentTestingMode)}
                className={`min-h-[42px] px-4 rounded-xl text-xs font-bold shrink-0 self-start sm:self-auto transition ${
                  studentTestingMode
                    ? 'bg-red-600 text-white hover:bg-red-700'
                    : 'bg-amber-400 text-[#0A192F] hover:bg-amber-300'
                }`}
              >
                {studentTestingMode ? 'Exit Testing Mode' : 'Enter Student Mode'}
              </button>
            </div>

            {studentTestingMode && (
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div>
                  <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wide mb-2">
                    Simulated Student Batch Access
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => onChangeTestingUnlocked?.(true)}
                      className={`min-h-[40px] px-3 py-2 rounded-xl text-xs font-bold border transition ${
                        testingUnlocked
                          ? 'bg-[#0A192F] text-amber-400 border-[#0A192F] dark:border-amber-400'
                          : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      Unlocked Student
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeTestingUnlocked?.(false)}
                      className={`min-h-[40px] px-3 py-2 rounded-xl text-xs font-bold border transition ${
                        !testingUnlocked
                          ? 'bg-[#0A192F] text-amber-400 border-[#0A192F] dark:border-amber-400'
                          : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      Locked Student
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5">
                    {testingUnlocked
                      ? 'Simulates an enrolled student with full access to lectures, notes, DPPs, tests, live classes & downloads.'
                      : 'Simulates a newly signed-up student before entering an Access Key.'}
                  </p>
                </div>

                {onPreviewStudentHome && (
                  <button
                    type="button"
                    onClick={onPreviewStudentHome}
                    className="w-full min-h-[42px] rounded-xl bg-[#0A192F] dark:bg-slate-800 text-white text-xs font-bold hover:bg-[#112240] dark:hover:bg-slate-700 transition"
                  >
                    Open Student Home View
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Admin Panel Entry */}
        {isRealAdmin && (
          <div className="bg-[#0A192F] text-white rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <ShieldCheck className="w-5 h-5 text-amber-400 shrink-0" />
              <div className="min-w-0">
                <div className="font-semibold text-sm">Prime Study Admin Panel</div>
                <div className="text-xs text-slate-300 break-words">
                  Manage students, lectures, PDFs, tests, live classes &amp; alerts
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenAdmin}
              className="min-h-[40px] px-4 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold shrink-0 self-start sm:self-auto"
            >
              Open Admin
            </button>
          </div>
        )}

        {/* App Version & Check for Updates */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[#0A192F] text-amber-400 flex items-center justify-center shrink-0">
                <Smartphone className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="font-semibold text-sm text-[#0A192F] dark:text-white">
                  App Version &amp; Updates
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Installed Version: <span className="font-bold text-[#0A192F] dark:text-slate-200">v{CURRENT_APP_VERSION}</span>
                </div>
              </div>
            </div>
            <button
              type="button"
              disabled={checkingForUpdate || !onCheckForUpdates}
              onClick={() => onCheckForUpdates?.()}
              className="min-h-[40px] px-4 rounded-xl bg-[#0A192F] dark:bg-amber-400 text-amber-400 dark:text-[#0A192F] text-xs font-bold flex items-center justify-center gap-1.5 shrink-0 self-start sm:self-auto disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingForUpdate ? 'animate-spin' : ''}`} />
              <span>{checkingForUpdate ? 'Checking...' : 'Check for Updates'}</span>
            </button>
          </div>
          {updateCheckMessage && (
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-200">
              {updateCheckMessage}
            </div>
          )}
        </div>
      </div>
    </PageFrame>
  );
};

export const PrivacyPolicyPage: React.FC<{ onBack: () => void }> = ({ onBack }) => (
  <PageFrame title="Privacy Policy" onBack={onBack}>
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 space-y-3 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
      <h2 className="font-display text-lg font-bold text-[#0A192F] dark:text-white">Student Data &amp; Privacy</h2>
      <p>
        Prime Study collects only the information necessary to maintain your Class 10th student account, including your
        name, verified mobile number, optional email address, lecture watch progress, test scores, and downloaded files.
      </p>
      <p>
        Your personal account details and test attempts are isolated to your authenticated session and are never shared
        with third-party advertisers.
      </p>
    </div>
  </PageFrame>
);

export const TermsPage: React.FC<{ onBack: () => void }> = ({ onBack }) => (
  <PageFrame title="Terms & Conditions" onBack={onBack}>
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 space-y-3 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
      <h2 className="font-display text-lg font-bold text-[#0A192F] dark:text-white">Terms of Learning Access</h2>
      <p>
        All Prime Study Class 10th lectures, PDFs, DPPs, PYQs, sample papers, and e-books are provided for personal
        academic preparation. Account sharing or unauthorized commercial redistribution of course material is prohibited.
      </p>
    </div>
  </PageFrame>
);

