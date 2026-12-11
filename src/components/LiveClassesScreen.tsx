import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Bell,
  BellRing,
  Calendar,
  Clock,
  Download,
  Edit3,
  FileText,
  KeyRound,
  Loader2,
  Lock,
  Play,
  Plus,
  Radio,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { requestNotificationPermission, sendBrowserNotification } from '../hooks/usePWAInstall';
import { apiRequest } from '../lib/api';
import {
  cacheGeneratedBlobOffline,
  createStudySummaryPdfBlob,
  downloadFileWithProgress,
  DownloadProgress,
  getOfflineCachedBlobUrl,
  hasOfflineCachedFile,
  saveOfflineDownloadRecord,
} from '../lib/offlineStorage';
import { Course, LiveClassItem, StudyMaterial } from '../types';
import { PullToRefresh } from './PullToRefresh';
import { SmartVideoPlayer } from './SmartVideoPlayer';

interface LiveClassesScreenProps {
  initialTab?: 0 | 1 | 2;
  classes: LiveClassItem[];
  courses?: Course[];
  isAdmin?: boolean;
  isBatchUnlocked?: boolean;
  onRequestUnlock?: (course?: Course | null) => void;
  onRefresh: () => Promise<void> | void;
  onWatchInternalRecording: (materialId: string) => void;
  onOpenPdf?: (material: StudyMaterial) => void;
  onAddLiveClass?: () => void;
  onEditLiveClass?: (lc: LiveClassItem) => void;
  onDeleteLiveClass?: (lcId: string) => Promise<void>;
}

function formatCountdown(targetIso: string, nowMs: number): string {
  const diff = Math.max(0, Date.parse(targetIso) - nowMs);
  if (diff <= 0) return 'Starting now';
  const totalSec = Math.floor(diff / 1000);
  const days = Math.floor(totalSec / 86400);
  const hrs = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (days > 0) return `${days}d ${hrs}h ${mins}m`;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatCompletedDateTime(iso?: string): string {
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

export const LiveClassesScreen: React.FC<LiveClassesScreenProps> = ({
  initialTab = 0,
  classes,
  courses = [],
  isAdmin = false,
  isBatchUnlocked = false,
  onRequestUnlock,
  onRefresh,
  onWatchInternalRecording,
  onOpenPdf,
  onAddLiveClass,
  onEditLiveClass,
  onDeleteLiveClass,
}) => {
  const hasAnyCourseUnlocked = courses.some((c) => c.is_locked === false);
  const hasAccess = isAdmin || isBatchUnlocked || hasAnyCourseUnlocked;
  const getLockedCourse = (lc: LiveClassItem): Course | null => {
    if (isAdmin) return null;
    if (lc.course_id) {
      const match = courses.find((c) => c.id === lc.course_id);
      if (match) {
        if (!match.has_access_key) return null;
        const locked = match.is_locked ?? true;
        return locked ? match : null;
      }
    }
    return isBatchUnlocked ? null : courses.find((c) => c.has_access_key) || null;
  };
  // Fixed order: 1. Live, 2. Upcoming, 3. Completed
  const [activeTab, setActiveTab] = useState<number>(initialTab);
  const [completedSort, setCompletedSort] = useState<'latest' | 'oldest' | 'title_asc'>('latest');
  const [nowMs, setNowMs] = useState<number>(Date.now());
  const [activeLiveModal, setActiveLiveModal] = useState<LiveClassItem | null>(null);
  const [recordingModal, setRecordingModal] = useState<LiveClassItem | null>(null);
  const [resolvedRecordingUrl, setResolvedRecordingUrl] = useState<string>('');
  const [dlProgressMap, setDlProgressMap] = useState<Record<string, DownloadProgress>>({});
  const [dlSavedMap, setDlSavedMap] = useState<Record<string, boolean>>({});
  const [dlStatusMap, setDlStatusMap] = useState<Record<string, string>>({});
  const [dlErrorMap, setDlErrorMap] = useState<Record<string, string>>({});

  const pointerStartX = useRef<number | null>(null);
  const pointerStartY = useRef<number | null>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    let active = true;
    const checkCached = async () => {
      const next: Record<string, boolean> = {};
      await Promise.all(
        classes.map(async (lc) => {
          if (lc.recording_url && !lc.recording_url.startsWith('internal-lesson://')) {
            const ok = await hasOfflineCachedFile(lc.recording_url);
            if (ok) next[lc.id] = true;
          }
        })
      );
      if (active) setDlSavedMap(next);
    };
    checkCached();
    return () => {
      active = false;
    };
  }, [classes]);

  useEffect(() => {
    let active = true;
    let revokeUrl: string | null = null;
    if (!recordingModal?.recording_url) {
      setResolvedRecordingUrl('');
      return;
    }
    const raw = recordingModal.recording_url;
    setResolvedRecordingUrl(raw);
    getOfflineCachedBlobUrl(raw).then((blobUrl) => {
      if (!active) {
        if (blobUrl) URL.revokeObjectURL(blobUrl);
        return;
      }
      if (blobUrl) {
        revokeUrl = blobUrl;
        setResolvedRecordingUrl(blobUrl);
      }
    });
    return () => {
      active = false;
      if (revokeUrl) URL.revokeObjectURL(revokeUrl);
    };
  }, [recordingModal]);

  const handleTouchStart = (e: React.TouchEvent) => {
    pointerStartX.current = e.touches[0].clientX;
    pointerStartY.current = e.touches[0].clientY;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (pointerStartX.current === null || pointerStartY.current === null) return;
    const dx = e.changedTouches[0].clientX - pointerStartX.current;
    const dy = e.changedTouches[0].clientY - pointerStartY.current;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      if (dx < 0 && activeTab < 2) setActiveTab((t) => t + 1);
      if (dx > 0 && activeTab > 0) setActiveTab((t) => t - 1);
    }
    pointerStartX.current = null;
    pointerStartY.current = null;
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') return;
    pointerStartX.current = e.clientX;
    pointerStartY.current = e.clientY;
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') return;
    if (pointerStartX.current === null || pointerStartY.current === null) return;
    const dx = e.clientX - pointerStartX.current;
    const dy = e.clientY - pointerStartY.current;
    if (Math.abs(dx) > 64 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      if (dx < 0 && activeTab < 2) setActiveTab((t) => t + 1);
      if (dx > 0 && activeTab > 0) setActiveTab((t) => t - 1);
    }
    pointerStartX.current = null;
    pointerStartY.current = null;
  };

  const toClassTimeMs = (iso?: string): number => {
    if (!iso) return 0;
    const parsed = Date.parse(iso);
    return Number.isFinite(parsed) ? parsed : 0;
  };

  const liveList = classes
    .filter((c) => c.effective_status === 'live')
    .sort(
      (a, b) =>
        toClassTimeMs(b.scheduled_start || b.created_at) - toClassTimeMs(a.scheduled_start || a.created_at)
    );
  const upcomingList = classes
    .filter((c) => c.effective_status === 'upcoming')
    .sort(
      (a, b) =>
        toClassTimeMs(b.scheduled_start || b.created_at) - toClassTimeMs(a.scheduled_start || a.created_at)
    );
  const completedList = classes
    .filter((c) => c.effective_status === 'completed')
    .sort((a, b) => {
      if (completedSort === 'oldest') {
        return (
          toClassTimeMs(a.scheduled_end || a.scheduled_start || a.created_at) -
          toClassTimeMs(b.scheduled_end || b.scheduled_start || b.created_at)
        );
      }
      if (completedSort === 'title_asc') {
        return a.title.localeCompare(b.title);
      }
      return (
        toClassTimeMs(b.scheduled_end || b.scheduled_start || b.created_at) -
        toClassTimeMs(a.scheduled_end || a.scheduled_start || a.created_at)
      );
    });

  const handleToggleReminder = async (item: LiveClassItem) => {
    try {
      const perm = await requestNotificationPermission();
      const res = await apiRequest<{ hasReminder: boolean }>(`/api/live-classes/${item.id}/reminder`, {
        method: 'POST',
      });
      if (res.hasReminder && perm === 'granted') {
        sendBrowserNotification(
          `Reminder Set: ${item.title}`,
          `${item.subject}${item.teacher_name ? ` with ${item.teacher_name}` : ''} on ${new Date(item.scheduled_start).toLocaleString()}`
        );
      }
      onRefresh();
    } catch {
      // ignore
    }
  };

  const handleJoinLive = (item: LiveClassItem) => {
    setActiveLiveModal(item);
  };

  const handleWatchRecording = (item: LiveClassItem) => {
    if (!item.recording_url) return;
    if (item.recording_url.startsWith('internal-lesson://')) {
      const matId = item.recording_url.replace('internal-lesson://', '');
      onWatchInternalRecording(matId);
      return;
    }
    setRecordingModal(item);
  };

  const handleDownloadCompletedNotes = async (lc: LiveClassItem) => {
    setDlErrorMap((p) => {
      const next = { ...p };
      delete next[lc.id];
      return next;
    });
    setDlProgressMap((p) => ({
      ...p,
      [lc.id]: { receivedBytes: 0, totalBytes: 0, percent: 0 },
    }));

    try {
      const recUrl = lc.recording_url || '';
      const cleanBase = lc.title.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'lecture_notes';

      if (recUrl.startsWith('internal-lesson://')) {
        const matId = recUrl.replace('internal-lesson://', '');
        const matRes = await apiRequest<{ material?: StudyMaterial }>(`/api/materials/${matId}`).catch(() => null);
        const linkedNoteUrl = matRes?.material?.attached_note_file_url || '';
        const linkedNoteTitle = matRes?.material?.attached_note_title || `${lc.title} Notes`;
        if (linkedNoteUrl) {
          const extMatch = linkedNoteUrl.split(/[?#]/)[0].match(/\.([a-zA-Z0-9]{2,5})$/);
          const fileName = `${linkedNoteTitle.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || cleanBase}.${extMatch?.[1] || 'pdf'}`;
          const res = await downloadFileWithProgress(linkedNoteUrl, {
            fallbackMimeType: 'application/pdf',
            triggerDeviceSave: true,
            fileName,
            onProgress: (prog) => setDlProgressMap((p) => ({ ...p, [lc.id]: prog })),
          });
          const offlineRecord: StudyMaterial = {
            id: `rec_notes_${lc.id}`,
            course_id: lc.course_id || 'general',
            category: 'notes',
            subject: lc.subject,
            title: linkedNoteTitle,
            description: lc.teacher_name ? `Notes by ${lc.teacher_name}` : 'Lecture notes',
            teacher_name: lc.teacher_name,
            file_url: linkedNoteUrl,
            video_url: '',
            thumbnail_url: lc.thumbnail_url || '',
            duration_seconds: 0,
            file_size_label: res.sizeLabel || 'PDF',
            chapter_number: 1,
            content_body: '',
            created_at: lc.scheduled_end || lc.scheduled_start,
            is_downloaded: 1,
            downloaded_at: new Date().toISOString(),
            mime_type: res.mimeType,
            item_type: 'attached_note',
          };
          await saveOfflineDownloadRecord(offlineRecord);
          await apiRequest('/api/downloads', {
            method: 'POST',
            body: JSON.stringify({
              courseId: lc.course_id || 'general',
              category: 'notes',
              subject: lc.subject,
              title: linkedNoteTitle,
              description: offlineRecord.description,
              fileUrl: linkedNoteUrl,
              fileSizeLabel: res.sizeLabel || 'PDF',
              mimeType: res.mimeType,
              itemType: 'attached_note',
              parentId: lc.id,
            }),
          }).catch(() => {});
          setDlSavedMap((p) => ({ ...p, [lc.id]: true }));
          setDlStatusMap((p) => ({
            ...p,
            [lc.id]: `Notes saved (${res.sizeLabel || 'PDF'})`,
          }));
          await onRefresh();
          return;
        }
      }

      const virtualUrl = `/api/files/pdf/rec_${lc.id}`;
      const pdfBlob = createStudySummaryPdfBlob(
        lc.title,
        [
          `Subject: ${lc.subject}`,
          lc.teacher_name ? `Educator: ${lc.teacher_name}` : '',
          lc.duration_label ? `Duration: ${lc.duration_label}` : '',
          `Session Date: ${formatCompletedDateTime(lc.scheduled_end || lc.scheduled_start) || new Date(lc.scheduled_end || lc.scheduled_start).toLocaleDateString()}`,
          '',
          'Completed lecture summary notes saved for offline revision.',
        ].filter(Boolean)
      );
      const res = await cacheGeneratedBlobOffline(virtualUrl, pdfBlob, {
        triggerDeviceSave: true,
        fileName: `${cleanBase}_notes.pdf`,
      });
      const offlineRecord: StudyMaterial = {
        id: `rec_${lc.id}`,
        course_id: lc.course_id || 'general',
        category: 'notes',
        subject: lc.subject,
        title: `${lc.title} Notes`,
        description: lc.teacher_name ? `Lecture notes by ${lc.teacher_name}` : 'Lecture notes',
        teacher_name: lc.teacher_name,
        file_url: virtualUrl,
        video_url: '',
        thumbnail_url: lc.thumbnail_url || '',
        duration_seconds: 0,
        file_size_label: res.sizeLabel || 'PDF',
        chapter_number: 1,
        content_body: '',
        created_at: lc.scheduled_end || lc.scheduled_start,
        is_downloaded: 1,
        downloaded_at: new Date().toISOString(),
        mime_type: res.mimeType,
        item_type: 'lecture_notes',
      };
      await saveOfflineDownloadRecord(offlineRecord);
      await apiRequest('/api/downloads', {
        method: 'POST',
        body: JSON.stringify({
          courseId: lc.course_id || 'general',
          category: 'notes',
          subject: lc.subject,
          title: offlineRecord.title,
          description: offlineRecord.description,
          fileUrl: virtualUrl,
          fileSizeLabel: res.sizeLabel || 'PDF',
          mimeType: res.mimeType,
          itemType: 'lecture_notes',
          parentId: lc.id,
        }),
      }).catch(() => {});
      setDlSavedMap((p) => ({ ...p, [lc.id]: true }));
      setDlStatusMap((p) => ({
        ...p,
        [lc.id]: `Notes saved (${res.sizeLabel || 'PDF'})`,
      }));
      await onRefresh();
    } catch (err) {
      setDlErrorMap((p) => ({
        ...p,
        [lc.id]: err instanceof Error ? err.message : 'Unable to download notes.',
      }));
    } finally {
      setDlProgressMap((p) => {
        const next = { ...p };
        delete next[lc.id];
        return next;
      });
    }
  };

  const tabs = ['Live', 'Upcoming', 'Completed'];

  return (
    <div className="min-h-screen w-full max-w-[100vw] overflow-x-clip bg-slate-50 dark:bg-slate-950 pb-24 flex flex-col animate-fadeIn">
      <header className="sticky top-0 z-30 bg-[#0A192F] text-white border-b border-white/10">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Radio className="w-5 h-5 text-amber-400 shrink-0" />
            <h1 className="font-display text-base sm:text-lg font-bold truncate">Live Classes</h1>
          </div>
          {isAdmin && onAddLiveClass ? (
            <button
              type="button"
              onClick={onAddLiveClass}
              className="min-h-[36px] px-3 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold flex items-center gap-1.5 shrink-0"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>Add Live Class</span>
            </button>
          ) : (
            <span className="text-[11px] sm:text-xs text-slate-300 font-medium truncate max-w-[48%] text-right">
              Class Schedule
            </span>
          )}
        </div>

        {/* Exact 3 Swipeable Slide Tabs: Live, Upcoming, Completed */}
        <div className="max-w-6xl mx-auto px-4 sm:px-6 grid grid-cols-3 border-t border-white/10">
          {tabs.map((label, idx) => {
            const isActive = activeTab === idx;
            return (
              <button
                key={label}
                type="button"
                onClick={() => setActiveTab(idx)}
                className={`relative min-h-[44px] min-w-0 py-3 px-1 text-xs sm:text-sm font-semibold transition-colors truncate ${
                  isActive ? 'text-amber-400' : 'text-slate-300 hover:text-white'
                }`}
              >
                {label}
                {isActive && <span className="absolute bottom-0 left-3 right-3 h-0.5 bg-amber-400 rounded-full" />}
              </button>
            );
          })}
        </div>
      </header>

      <PullToRefresh onRefresh={onRefresh} mode="window" className="flex-1 flex flex-col">
      {/* Horizontally Swipeable Viewport */}
      {!hasAccess ? (
        <div className="flex-1 px-4 sm:px-6 py-8">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-8 sm:p-10 text-center max-w-xl mx-auto space-y-3 animate-slideUp">
            <Lock className="w-9 h-9 text-amber-500 mx-auto" />
            <h2 className="font-display text-lg font-bold text-[#0A192F] dark:text-white">Live Classes Locked</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Enter your Prime Study Access Key to join live sessions, view upcoming schedules, and watch class recordings.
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
        </div>
      ) : (
      <div
        className="flex-1 w-full max-w-full min-w-0 overflow-hidden select-none sm:select-auto"
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
      >
        <div
          className="flex w-full transition-transform duration-300 ease-out h-full"
          style={{ transform: `translateX(-${activeTab * 100}%)` }}
        >
          {/* Slide 1: Live */}
          <div className="w-full min-w-0 shrink-0 px-4 sm:px-6 py-5 sm:py-6">
            <div className="max-w-6xl mx-auto">
              {liveList.length === 0 ? (
                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-8 sm:p-10 text-center max-w-xl mx-auto animate-fadeIn">
                  <Radio className="w-9 h-9 text-slate-400 mx-auto" />
                  <h2 className="font-display text-lg font-bold text-[#0A192F] dark:text-white mt-3">No live classes right now</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Swipe to Upcoming to check scheduled sessions and reminders.
                  </p>
                  {isAdmin && onAddLiveClass && (
                    <button
                      type="button"
                      onClick={onAddLiveClass}
                      className="mt-4 min-h-[42px] px-5 rounded-xl bg-[#0A192F] text-amber-400 text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Schedule Live Class</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid md:grid-cols-2 gap-4">
                  {liveList.map((lc) => {
                    const lockedCourse = getLockedCourse(lc);
                    return (
                    <div
                      key={lc.id}
                      className="min-w-0 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col hover:border-[#0A192F]/35 dark:hover:border-amber-400/50 transition animate-cardEnter"
                    >
                      <div className="relative aspect-video bg-[#0A192F]">
                        {lc.thumbnail_url ? (
                          <img
                            src={lc.thumbnail_url}
                            alt={lc.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full bg-gradient-to-br from-[#061021] via-[#0A192F] to-[#112240] flex items-center justify-center">
                            <Radio className="w-10 h-10 text-amber-400/75" />
                          </div>
                        )}
                        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent flex flex-col justify-between p-4">
                          <div className="inline-flex items-center gap-2 self-start bg-red-600 text-white text-[11px] font-bold px-2.5 py-1 rounded-lg">
                            <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
                            <span>LIVE NOW</span>
                          </div>
                          <div className="text-xs text-amber-400 font-semibold truncate">{lc.subject}</div>
                        </div>
                      </div>
                      <div className="p-4 sm:p-5 flex-1 flex flex-col justify-between gap-4 min-w-0">
                        <div className="min-w-0">
                          <h3 className="font-display text-base font-bold text-[#0A192F] dark:text-white break-words">{lc.title}</h3>
                          {lc.teacher_name && (
                            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 truncate">Educator: {lc.teacher_name}</p>
                          )}
                        </div>
                        {lockedCourse ? (
                          <button
                            type="button"
                            onClick={() => onRequestUnlock?.(lockedCourse)}
                            className="w-full min-h-[46px] rounded-xl bg-amber-400 text-[#0A192F] font-bold text-sm flex items-center justify-center gap-2 hover:bg-amber-300 transition"
                          >
                            <Lock className="w-4 h-4 shrink-0" />
                            <span>Unlock Course to Join</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleJoinLive(lc)}
                            className="w-full min-h-[46px] rounded-xl bg-amber-400 text-[#0A192F] font-bold text-sm flex items-center justify-center gap-2 hover:bg-amber-300 transition"
                          >
                            <Video className="w-4 h-4 shrink-0" />
                            <span>Join Live Class</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Slide 2: Upcoming */}
          <div className="w-full min-w-0 shrink-0 px-4 sm:px-6 py-5 sm:py-6">
            <div className="max-w-6xl mx-auto">
              {upcomingList.length === 0 ? (
                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-8 sm:p-10 text-center max-w-xl mx-auto">
                  <Calendar className="w-9 h-9 text-slate-400 mx-auto" />
                  <h2 className="font-display text-lg font-bold text-[#0A192F] dark:text-white mt-3">No live classes scheduled</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Upcoming live classes will appear here once scheduled.</p>
                  {isAdmin && onAddLiveClass && (
                    <button
                      type="button"
                      onClick={onAddLiveClass}
                      className="mt-4 min-h-[42px] px-5 rounded-xl bg-[#0A192F] text-amber-400 text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Schedule Live Class</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid md:grid-cols-2 gap-4">
                  {upcomingList.map((lc) => {
                    const startDt = new Date(lc.scheduled_start);
                    const lockedCourse = getLockedCourse(lc);
                    return (
                      <div
                        key={lc.id}
                        className="min-w-0 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col justify-between hover:border-[#0A192F]/35 dark:hover:border-amber-400/50 transition animate-cardEnter"
                      >
                        <div>
                          {lc.thumbnail_url && (
                            <div className="relative aspect-video bg-[#0A192F] overflow-hidden">
                              <img
                                src={lc.thumbnail_url}
                                alt={lc.title}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                              <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent flex items-end justify-between p-3">
                                <span className="text-xs font-semibold text-amber-400 truncate">{lc.subject}</span>
                                <span className="font-mono text-[11px] font-semibold text-white bg-black/50 px-2 py-0.5 rounded-md tabular-nums shrink-0">
                                  {formatCountdown(lc.scheduled_start, nowMs)}
                                </span>
                              </div>
                            </div>
                          )}
                          <div className="p-4 sm:p-5 min-w-0">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <span className="font-semibold text-amber-600 dark:text-amber-400 truncate">{lc.subject}</span>
                              <span className="font-mono font-semibold text-[#0A192F] dark:text-slate-200 tabular-nums shrink-0">
                                Starts in {formatCountdown(lc.scheduled_start, nowMs)}
                              </span>
                            </div>
                            <h3 className="font-display text-base font-bold text-[#0A192F] dark:text-white mt-1.5 break-words">{lc.title}</h3>
                            {lc.teacher_name && (
                              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 truncate">Educator: {lc.teacher_name}</p>
                            )}
                            <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                              <span className="inline-flex items-center gap-1">
                                <Calendar className="w-3.5 h-3.5 shrink-0" /> {startDt.toLocaleDateString()}
                              </span>
                              <span className="inline-flex items-center gap-1">
                                <Clock className="w-3.5 h-3.5 shrink-0" />{' '}
                                {startDt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="px-4 sm:px-5 pb-4 sm:pb-5">
                          {lockedCourse ? (
                            <button
                              type="button"
                              onClick={() => onRequestUnlock?.(lockedCourse)}
                              className="w-full min-h-[44px] rounded-xl bg-amber-400 text-[#0A192F] font-bold text-xs flex items-center justify-center gap-2 hover:bg-amber-300 transition"
                            >
                              <Lock className="w-4 h-4 shrink-0" />
                              <span>Unlock Course</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleToggleReminder(lc)}
                              className={`w-full min-h-[44px] rounded-xl font-semibold text-xs flex items-center justify-center gap-2 transition ${
                                lc.has_reminder
                                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                                  : 'bg-[#0A192F] text-white hover:bg-[#112240]'
                              }`}
                            >
                              {lc.has_reminder ? <BellRing className="w-4 h-4 shrink-0" /> : <Bell className="w-4 h-4 text-amber-400 shrink-0" />}
                              <span>{lc.has_reminder ? 'Reminder Set' : 'Set Reminder'}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Slide 3: Completed */}
          <div className="w-full min-w-0 shrink-0 px-4 sm:px-6 py-5 sm:py-6">
            <div className="max-w-6xl mx-auto">
              {completedList.length === 0 ? (
                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-8 sm:p-10 text-center max-w-xl mx-auto animate-fadeIn">
                  <Video className="w-9 h-9 text-slate-400 mx-auto" />
                  <h2 className="font-display text-lg font-bold text-[#0A192F] dark:text-white mt-3">No completed classes yet</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Completed live sessions and recordings will appear here.</p>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      {completedList.length} completed {completedList.length === 1 ? 'lecture' : 'lectures'}
                    </span>
                    <label className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-[#0A192F] dark:text-white">
                      <ArrowUpDown className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                      <span className="text-slate-500 dark:text-slate-400">Sort:</span>
                      <select
                        aria-label="Sort Completed Lectures"
                        value={completedSort}
                        onChange={(e) => setCompletedSort(e.target.value as 'latest' | 'oldest' | 'title_asc')}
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
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {completedList.map((lc) => {
                    const completedDateLabel = formatCompletedDateTime(lc.scheduled_end || lc.scheduled_start);
                    const hasRec = Boolean(lc.recording_url);
                    const lockedCourse = getLockedCourse(lc);
                    const dlProg = dlProgressMap[lc.id];
                    const dlStatus = dlStatusMap[lc.id];
                    const dlError = dlErrorMap[lc.id];

                    return (
                      <div
                        key={lc.id}
                        className="min-w-0 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 flex flex-col justify-between gap-3.5 hover:border-[#0A192F]/35 dark:hover:border-amber-400/50 transition animate-cardEnter"
                      >
                        <div className="flex items-start gap-3.5 sm:gap-4 min-w-0">
                          <button
                            type="button"
                            onClick={() => {
                              if (lockedCourse) {
                                onRequestUnlock?.(lockedCourse);
                              } else if (hasRec) {
                                handleWatchRecording(lc);
                              }
                            }}
                            disabled={!lockedCourse && !hasRec}
                            className="w-[44%] max-w-[172px] sm:max-w-[192px] shrink-0 aspect-video rounded-xl overflow-hidden bg-[#0A192F] relative group text-left disabled:cursor-default"
                            aria-label={`Watch ${lc.title}`}
                          >
                            {lc.thumbnail_url ? (
                              <img
                                src={lc.thumbnail_url}
                                alt={lc.title}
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
                              {lc.title}
                            </h3>
                            {(completedDateLabel || lc.subject) && (
                              <div className="text-xs font-medium text-slate-600 dark:text-slate-400 tabular-nums leading-relaxed break-words">
                                {completedDateLabel}
                                {completedDateLabel && lc.subject ? (
                                  <span className="text-slate-400 dark:text-slate-500"> · {lc.subject}</span>
                                ) : !completedDateLabel ? (
                                  lc.subject
                                ) : null}
                              </div>
                            )}
                            {lc.teacher_name && (
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                {lc.teacher_name}
                              </div>
                            )}
                          </div>
                        </div>

                        {dlProg && (
                          <div className="space-y-1 bg-slate-50 dark:bg-slate-800 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700">
                            <div className="flex items-center justify-between text-[11px] font-semibold text-[#0A192F] dark:text-slate-200 tabular-nums">
                              <span className="inline-flex items-center gap-1.5">
                                <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-500" />
                                Downloading notes...
                              </span>
                              <span>{dlProg.percent !== null ? `${dlProg.percent}%` : '...'}</span>
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                              <div
                                className="h-full bg-amber-400 transition-all duration-150"
                                style={{ width: `${dlProg.percent ?? 55}%` }}
                              />
                            </div>
                          </div>
                        )}

                        {dlStatus && !dlProg && (
                          <div className="text-[11px] text-emerald-700 dark:text-emerald-300 font-medium">
                            {dlStatus}
                          </div>
                        )}
                        {dlError && (
                          <div className="text-[11px] text-red-600 dark:text-red-400 font-medium">
                            {dlError}
                          </div>
                        )}

                        <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                          {lockedCourse ? (
                            <button
                              type="button"
                              onClick={() => onRequestUnlock?.(lockedCourse)}
                              className="w-full min-h-[42px] rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold flex items-center justify-center gap-2 hover:bg-amber-300 transition"
                            >
                              <Lock className="w-4 h-4 shrink-0" />
                              <span>Unlock Course to Watch</span>
                            </button>
                          ) : (
                            <div className="flex items-center gap-2.5">
                              {hasRec ? (
                                <button
                                  type="button"
                                  onClick={() => handleWatchRecording(lc)}
                                  className="min-h-[42px] px-4 rounded-xl bg-[#0A192F] text-white text-xs font-semibold flex-1 sm:flex-initial sm:min-w-[120px] inline-flex items-center justify-center gap-2 hover:bg-[#112240] transition whitespace-nowrap"
                                >
                                  <Play className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                  <span>Watch</span>
                                </button>
                              ) : (
                                <div className="min-h-[42px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 text-xs font-semibold flex-1 sm:flex-initial sm:min-w-[120px] inline-flex items-center justify-center whitespace-nowrap">
                                  Unavailable
                                </div>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenPdf?.(
                                    lc.recording_url && lc.recording_url.startsWith('internal-lesson://')
                                      ? {
                                          id: lc.recording_url.replace('internal-lesson://', ''),
                                          course_id: lc.course_id || 'general',
                                          category: 'notes',
                                          subject: lc.subject,
                                          title: `${lc.title} Notes`,
                                          description: `Notes for ${lc.title}`,
                                          teacher_name: lc.teacher_name,
                                          file_url: '',
                                          video_url: '',
                                          thumbnail_url: lc.thumbnail_url || '',
                                          duration_seconds: 0,
                                          file_size_label: 'PDF',
                                          chapter_number: 1,
                                          content_body: `Live class notes and summary for ${lc.title} (${lc.subject}).`,
                                          created_at: lc.created_at,
                                          is_downloaded: 0,
                                          mime_type: 'application/pdf',
                                          item_type: 'attached_note',
                                        }
                                      : {
                                          id: `lc_note_${lc.id}`,
                                          course_id: lc.course_id || 'general',
                                          category: 'notes',
                                          subject: lc.subject,
                                          title: `${lc.title} Notes`,
                                          description: `Completed class notes for ${lc.title}`,
                                          teacher_name: lc.teacher_name,
                                          file_url: lc.recording_url && !lc.recording_url.includes('youtube') && !lc.recording_url.includes('drive') ? lc.recording_url : '',
                                          video_url: '',
                                          thumbnail_url: lc.thumbnail_url || '',
                                          duration_seconds: 0,
                                          file_size_label: 'PDF',
                                          chapter_number: 1,
                                          content_body: `Completed live class summary and notes for ${lc.title} (${lc.subject}).`,
                                          created_at: lc.created_at,
                                          is_downloaded: 0,
                                          mime_type: 'application/pdf',
                                          item_type: 'attached_note',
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
                                disabled={Boolean(dlProg)}
                                onClick={() => handleDownloadCompletedNotes(lc)}
                                aria-label={`Download ${lc.title} notes`}
                                title="Download Notes"
                                className="min-h-[42px] min-w-[42px] px-3 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold inline-flex items-center justify-center hover:bg-amber-300 transition disabled:opacity-60"
                              >
                                {dlProg ? (
                                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                                ) : (
                                  <Download className="w-4 h-4 shrink-0" />
                                )}
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      )}
      </PullToRefresh>

      {/* Live Class Join / Stream Modal */}
      {activeLiveModal && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-0 sm:p-4 overflow-y-auto animate-fadeIn">
          <div className="w-full max-w-4xl bg-[#0A192F] text-white sm:rounded-2xl border border-white/15 overflow-hidden shadow-2xl animate-scaleIn">
            <div className="px-4 sm:px-5 py-3.5 border-b border-white/10 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs text-amber-400 font-semibold truncate">{activeLiveModal.subject} · Live Session</div>
                <h3 className="font-display text-sm sm:text-base font-bold truncate">{activeLiveModal.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setActiveLiveModal(null)}
                aria-label="Close live class player"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-white/10 shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {activeLiveModal.meeting_url ? (
              <SmartVideoPlayer url={activeLiveModal.meeting_url} title={activeLiveModal.title} />
            ) : (
              <div className="aspect-video bg-[#061021] flex flex-col items-center justify-center p-6 text-center">
                <div className="px-3 py-1 rounded-lg bg-red-600 text-white text-xs font-bold mb-3">
                  LIVE SESSION
                </div>
                <p className="text-sm font-semibold">
                  {activeLiveModal.teacher_name
                    ? `${activeLiveModal.teacher_name} is hosting this live session.`
                    : 'No live stream link attached to this session yet.'}
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Recorded Live Class Modal */}
      {recordingModal && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-0 sm:p-4 overflow-y-auto">
          <div className="w-full max-w-4xl bg-[#0A192F] text-white sm:rounded-2xl border border-white/15 overflow-hidden shadow-2xl">
            <div className="px-4 sm:px-5 py-3.5 border-b border-white/10 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs text-amber-400 font-semibold truncate">{recordingModal.subject} · Recorded Class</div>
                <h3 className="font-display text-sm sm:text-base font-bold truncate">{recordingModal.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setRecordingModal(null)}
                aria-label="Close recording player"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-white/10 shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <SmartVideoPlayer url={resolvedRecordingUrl || recordingModal.recording_url} title={recordingModal.title} />
          </div>
        </div>
      )}
    </div>
  );
};

