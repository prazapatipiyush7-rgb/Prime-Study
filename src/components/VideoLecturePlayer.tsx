import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, FileText, Loader2, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  cacheGeneratedBlobOffline,
  createStudySummaryPdfBlob,
  downloadFileWithProgress,
  DownloadProgress,
  formatBytesLabel,
  getOfflineCachedBlobUrl,
  hasOfflineCachedFile,
  saveOfflineDownloadRecord,
} from '../lib/offlineStorage';
import { getGoogleDriveDownloadUrl, resolveVideoSource } from '../lib/videoSource';
import { StudyMaterial } from '../types';
import { SmartVideoPlayer } from './SmartVideoPlayer';

interface VideoLecturePlayerProps {
  lecture: StudyMaterial;
  relatedMaterials: StudyMaterial[];
  onClose: () => void;
  onProgressUpdated: () => void;
  onOpenMaterial: (material: StudyMaterial) => void;
}

export const VideoLecturePlayer: React.FC<VideoLecturePlayerProps> = ({
  lecture,
  relatedMaterials,
  onClose,
  onProgressUpdated,
  onOpenMaterial,
}) => {
  const initialDuration = lecture.duration_seconds > 0 ? lecture.duration_seconds : 1800;
  const startPos = Math.min(lecture.watched_seconds || 0, Math.max(0, initialDuration - 5));

  const [completed, setCompleted] = useState(lecture.is_completed === 1);
  const [resolvedVideoUrl, setResolvedVideoUrl] = useState<string>(lecture.video_url || '');
  const [videoDownloaded, setVideoDownloaded] = useState<boolean>(lecture.is_downloaded === 1);
  const [videoProgress, setVideoProgress] = useState<DownloadProgress | null>(null);
  const [noteProgress, setNoteProgress] = useState<DownloadProgress | null>(null);
  const [relatedDlId, setRelatedDlId] = useState<string | null>(null);
  const [downloadMsg, setDownloadMsg] = useState<string | null>(null);
  const [downloadErr, setDownloadErr] = useState<string | null>(null);

  const progressStateRef = useRef<{ currentSec: number; durationSec: number; lastSavedAt: number }>({
    currentSec: startPos,
    durationSec: initialDuration,
    lastSavedAt: 0,
  });

  const videoSource = resolveVideoSource(lecture.video_url);
  const isDirectOrDriveVideo =
    videoSource.kind === 'direct_video' || Boolean(getGoogleDriveDownloadUrl(lecture.video_url));

  useEffect(() => {
    let active = true;
    let revokeUrl: string | null = null;
    const rawUrl = lecture.video_url || '';
    setResolvedVideoUrl(rawUrl);

    if (rawUrl) {
      hasOfflineCachedFile(rawUrl).then((cached) => {
        if (active && cached) setVideoDownloaded(true);
      });
      getOfflineCachedBlobUrl(rawUrl).then((blobUrl) => {
        if (!active) {
          if (blobUrl) URL.revokeObjectURL(blobUrl);
          return;
        }
        if (blobUrl) {
          revokeUrl = blobUrl;
          setResolvedVideoUrl(blobUrl);
        }
      });
    }

    return () => {
      active = false;
      if (revokeUrl) URL.revokeObjectURL(revokeUrl);
    };
  }, [lecture.id, lecture.video_url]);

  const saveProgress = async (pos: number, dur: number, done: boolean) => {
    try {
      await apiRequest('/api/progress/lecture', {
        method: 'POST',
        body: JSON.stringify({
          materialId: lecture.id,
          watchedSeconds: Math.floor(pos),
          durationSeconds: Math.floor(dur > 0 ? dur : initialDuration),
          completed: done,
        }),
      });
      onProgressUpdated();
    } catch {
      // ignore transient error
    }
  };

  const handleProgressTick = (currentSec: number, durationSec: number) => {
    const effectiveDur = durationSec > 0 ? durationSec : progressStateRef.current.durationSec;
    progressStateRef.current.currentSec = currentSec;
    progressStateRef.current.durationSec = effectiveDur;

    const now = Date.now();
    const isNearlyDone = effectiveDur > 0 && currentSec >= effectiveDur * 0.9;
    if (isNearlyDone && !completed) {
      setCompleted(true);
      progressStateRef.current.lastSavedAt = now;
      saveProgress(currentSec, effectiveDur, true);
      return;
    }

    if (now - progressStateRef.current.lastSavedAt >= 8000) {
      progressStateRef.current.lastSavedAt = now;
      saveProgress(currentSec, effectiveDur, completed || isNearlyDone);
    }
  };

  const handleVideoEnded = (durationSec: number) => {
    const effectiveDur = durationSec > 0 ? durationSec : progressStateRef.current.durationSec;
    progressStateRef.current.currentSec = effectiveDur;
    progressStateRef.current.durationSec = effectiveDur;
    setCompleted(true);
    saveProgress(effectiveDur, effectiveDur, true);
  };

  const handleMarkCompleted = async () => {
    const dur = progressStateRef.current.durationSec || initialDuration;
    setCompleted(true);
    await saveProgress(dur, dur, true);
  };

  const handleDownloadLectureOffline = async () => {
    setDownloadErr(null);
    setDownloadMsg(null);
    setVideoProgress({ receivedBytes: 0, totalBytes: 0, percent: 0 });

    try {
      if (!isDirectOrDriveVideo) {
        if (lecture.attached_note_file_url) {
          await handleDownloadAttachedNotes();
          return;
        }
        const virtualUrl = `/api/files/pdf/${lecture.id}`;
        const lines = [
          `Subject: ${lecture.subject} | Chapter ${lecture.chapter_number}`,
          lecture.teacher_name ? `Educator: ${lecture.teacher_name}` : '',
          '',
          lecture.description || '',
          '',
          ...(lecture.content_body || '').split('\n').filter(Boolean),
        ].filter((x, idx) => idx === 0 || Boolean(x) || idx < 4);
        const blob = createStudySummaryPdfBlob(lecture.title, lines);
        const cleanName = lecture.title.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'lecture';
        const res = await cacheGeneratedBlobOffline(virtualUrl, blob, {
          triggerDeviceSave: true,
          fileName: `${cleanName}_notes.pdf`,
        });
        await saveOfflineDownloadRecord({
          ...lecture,
          file_url: virtualUrl,
          file_size_label: res.sizeLabel || 'PDF',
          is_downloaded: 1,
          downloaded_at: new Date().toISOString(),
          mime_type: res.mimeType,
          item_type: 'lecture_notes',
        });
        await apiRequest('/api/downloads', {
          method: 'POST',
          body: JSON.stringify({
            materialId: lecture.id,
            courseId: lecture.course_id || 'general',
            category: 'lectures',
            subject: lecture.subject,
            title: `${lecture.title} (Notes PDF)`,
            description: lecture.description,
            fileUrl: virtualUrl,
            fileSizeLabel: res.sizeLabel || 'PDF',
            mimeType: res.mimeType,
            itemType: 'lecture_notes',
            folderId: lecture.download_folder_id || lecture.folder_id || '',
          }),
        }).catch(() => {});
        setVideoDownloaded(true);
        setDownloadMsg(`Lecture summary PDF saved to My Downloads (${res.sizeLabel || 'PDF'}) and your device.`);
        onProgressUpdated();
        return;
      }

      const rawUrl = lecture.video_url || '';
      const cleanName = lecture.title.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'lecture';
      const extMatch = rawUrl.split(/[?#]/)[0].match(/\.([a-zA-Z0-9]{2,5})$/);
      const fileName = `${cleanName}.${extMatch?.[1] || 'mp4'}`;

      const res = await downloadFileWithProgress(rawUrl, {
        fallbackMimeType: 'video/mp4',
        triggerDeviceSave: true,
        fileName,
        onProgress: (p) => setVideoProgress(p),
      });

      if (lecture.attached_note_file_url) {
        await downloadFileWithProgress(lecture.attached_note_file_url, {
          fallbackMimeType: 'application/pdf',
        }).catch(() => {});
      }

      await saveOfflineDownloadRecord({
        ...lecture,
        file_size_label: res.sizeLabel || lecture.file_size_label,
        is_downloaded: 1,
        downloaded_at: new Date().toISOString(),
        mime_type: res.mimeType,
        item_type: 'lecture_video',
      });

      await apiRequest('/api/downloads', {
        method: 'POST',
        body: JSON.stringify({
          materialId: lecture.id,
          courseId: lecture.course_id || 'general',
          category: 'lectures',
          subject: lecture.subject,
          title: lecture.title,
          description: lecture.description,
          fileUrl: rawUrl,
          videoUrl: rawUrl,
          fileSizeLabel: res.sizeLabel || lecture.file_size_label,
          mimeType: res.mimeType,
          itemType: 'lecture_video',
          folderId: lecture.download_folder_id || lecture.folder_id || '',
        }),
      }).catch(() => {});

      const blobUrl = await getOfflineCachedBlobUrl(rawUrl);
      if (blobUrl) setResolvedVideoUrl(blobUrl);

      setVideoDownloaded(true);
      setDownloadMsg(`Lecture saved to My Downloads (${res.sizeLabel || formatBytesLabel(res.sizeBytes)}) and your device.`);
      onProgressUpdated();
    } catch (err) {
      setDownloadErr(err instanceof Error ? err.message : 'Unable to download lecture.');
    } finally {
      setVideoProgress(null);
    }
  };

  const handleDownloadAttachedNotes = async () => {
    if (!lecture.attached_note_file_url) return;
    setDownloadErr(null);
    setDownloadMsg(null);
    setNoteProgress({ receivedBytes: 0, totalBytes: 0, percent: 0 });
    const noteTitle = lecture.attached_note_title || `${lecture.title} Notes`;
    const fileName = `${noteTitle.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'lecture_notes'}.pdf`;

    try {
      const res = await downloadFileWithProgress(lecture.attached_note_file_url, {
        fallbackMimeType: 'application/pdf',
        triggerDeviceSave: true,
        fileName,
        onProgress: (p) => setNoteProgress(p),
      });

      await saveOfflineDownloadRecord({
        id: lecture.attached_note_id || `note_${lecture.id}`,
        course_id: lecture.course_id,
        category: 'lectures',
        subject: lecture.subject,
        title: noteTitle,
        description: `Attached notes for ${lecture.title}`,
        teacher_name: lecture.teacher_name,
        file_url: lecture.attached_note_file_url,
        video_url: '',
        thumbnail_url: '',
        duration_seconds: 0,
        file_size_label: res.sizeLabel || 'PDF',
        chapter_number: lecture.chapter_number,
        content_body: '',
        created_at: lecture.created_at,
        is_downloaded: 1,
        downloaded_at: new Date().toISOString(),
        mime_type: res.mimeType,
        item_type: 'attached_note',
      });

      await apiRequest('/api/downloads', {
        method: 'POST',
        body: JSON.stringify({
          courseId: lecture.course_id || 'general',
          category: 'lectures',
          subject: lecture.subject,
          title: noteTitle,
          description: `Attached notes for ${lecture.title}`,
          fileUrl: lecture.attached_note_file_url,
          fileSizeLabel: res.sizeLabel || 'PDF',
          mimeType: res.mimeType,
          itemType: 'attached_note',
          folderId: lecture.download_folder_id || lecture.folder_id || '',
          parentId: lecture.id,
        }),
      }).catch(() => {});

      setDownloadMsg(`Lecture notes saved offline (${res.sizeLabel || 'PDF'}) and downloaded to your device.`);
      onProgressUpdated();
    } catch (err) {
      setDownloadErr(err instanceof Error ? err.message : 'Unable to download lecture notes.');
    } finally {
      setNoteProgress(null);
    }
  };

  const handleDownloadRelatedNote = async (mat: StudyMaterial) => {
    setDownloadErr(null);
    setDownloadMsg(null);
    setRelatedDlId(mat.id);
    const cleanName = mat.title.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'notes';
    const targetUrl = mat.file_url || `/api/files/pdf/${mat.id}`;

    try {
      let res;
      if (!mat.file_url && mat.content_body) {
        const blob = createStudySummaryPdfBlob(mat.title, [
          `Subject: ${mat.subject} | Chapter ${mat.chapter_number}`,
          '',
          mat.description || '',
          '',
          ...mat.content_body.split('\n').filter(Boolean),
        ]);
        res = await cacheGeneratedBlobOffline(targetUrl, blob, {
          triggerDeviceSave: true,
          fileName: `${cleanName}.pdf`,
        });
      } else {
        res = await downloadFileWithProgress(targetUrl, {
          fallbackMimeType: 'application/pdf',
          triggerDeviceSave: true,
          fileName: `${cleanName}.pdf`,
        });
      }

      await saveOfflineDownloadRecord({
        ...mat,
        file_url: targetUrl,
        file_size_label: res.sizeLabel || mat.file_size_label || 'PDF',
        is_downloaded: 1,
        downloaded_at: new Date().toISOString(),
        mime_type: res.mimeType,
        item_type: mat.item_type || 'notes',
      });

      await apiRequest('/api/downloads', {
        method: 'POST',
        body: JSON.stringify({
          materialId: mat.id,
          courseId: mat.course_id || 'general',
          category: mat.category || 'notes',
          subject: mat.subject,
          title: mat.title,
          description: mat.description,
          fileUrl: targetUrl,
          fileSizeLabel: res.sizeLabel || mat.file_size_label || 'PDF',
          mimeType: res.mimeType,
          itemType: mat.item_type || 'notes',
          folderId: mat.download_folder_id || mat.folder_id || '',
        }),
      }).catch(() => {});

      setDownloadMsg(`"${mat.title}" downloaded (${res.sizeLabel || 'PDF'}) and saved to My Downloads.`);
      onProgressUpdated();
    } catch (err) {
      setDownloadErr(err instanceof Error ? err.message : 'Unable to download notes.');
    } finally {
      setRelatedDlId(null);
    }
  };

  const handleClose = async () => {
    const { currentSec, durationSec } = progressStateRef.current;
    if (currentSec > startPos || completed) {
      await saveProgress(
        currentSec,
        durationSec,
        completed || (durationSec > 0 && currentSec >= durationSec * 0.9)
      );
    }
    onClose();
  };

  const lessonNotes = (lecture.content_body || '').split('\n').filter(Boolean);

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-start sm:items-center justify-center p-0 sm:p-4 overflow-y-auto overflow-x-hidden">
      <div className="w-full max-w-4xl bg-white dark:bg-slate-900 sm:rounded-2xl overflow-hidden shadow-2xl border-0 sm:border sm:border-slate-200 dark:sm:border-slate-800 flex flex-col h-full sm:h-auto sm:max-h-[92vh]">
        {/* Player Top Header */}
        <div className="bg-[#0A192F] text-white px-4 py-3 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0 flex-1">
            <div className="text-[11px] text-amber-400 font-semibold truncate">
              {lecture.subject} · Chapter {lecture.chapter_number}
              {lecture.teacher_name ? ` · ${lecture.teacher_name}` : ''}
            </div>
            <h3 className="font-display text-sm sm:text-base font-bold truncate">{lecture.title}</h3>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close lecture player"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-white/10 text-slate-200 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Responsive 16:9 Smart Video Player */}
        <div className="w-full shrink-0">
          <SmartVideoPlayer
            url={resolvedVideoUrl}
            title={lecture.title}
            initialPositionSec={startPos}
            onProgressTick={handleProgressTick}
            onVideoEnded={handleVideoEnded}
          />
        </div>

        {/* Lecture Details & Attached Lecture Notes & Related Study Materials */}
        <div className="p-4 sm:p-6 overflow-y-auto overflow-x-hidden space-y-5 bg-slate-50 dark:bg-slate-950 flex-1 min-h-0">
          <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <h4 className="font-display text-base font-bold text-[#0A192F] dark:text-white break-words">{lecture.title}</h4>
                {lecture.description && (
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1 leading-relaxed break-words">
                    {lecture.description}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={Boolean(videoProgress)}
                  onClick={handleDownloadLectureOffline}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold flex items-center justify-center gap-2 hover:bg-amber-300 transition disabled:opacity-70"
                >
                  {videoProgress ? (
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  ) : (
                    <Download className="w-4 h-4 shrink-0" />
                  )}
                  <span>
                    {videoProgress
                      ? `Downloading ${videoProgress.percent ?? ''}%`
                      : videoDownloaded
                        ? 'Saved Offline (Re-download)'
                        : isDirectOrDriveVideo
                          ? 'Download Lecture'
                          : 'Download Notes / PDF'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleMarkCompleted}
                  disabled={completed}
                  className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition ${
                    completed
                      ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                      : 'bg-[#0A192F] text-white hover:bg-[#112240]'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{completed ? 'Lecture Completed' : 'Mark Completed'}</span>
                </button>
              </div>
            </div>

            {videoProgress && (
              <div className="space-y-1 bg-slate-50 dark:bg-slate-800 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700">
                <div className="flex items-center justify-between text-[11px] font-semibold text-[#0A192F] dark:text-slate-200 tabular-nums">
                  <span>Downloading lecture video for offline viewing...</span>
                  <span>
                    {videoProgress.percent !== null ? `${videoProgress.percent}%` : ''}{' '}
                    {videoProgress.receivedBytes > 0 ? `(${formatBytesLabel(videoProgress.receivedBytes)})` : ''}
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                  <div
                    className="h-full bg-amber-400 transition-all duration-150"
                    style={{ width: `${videoProgress.percent ?? 55}%` }}
                  />
                </div>
              </div>
            )}

            {downloadMsg && (
              <div className="text-xs font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 rounded-xl px-3 py-2">
                {downloadMsg}
              </div>
            )}
            {downloadErr && (
              <div className="text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl px-3 py-2">
                {downloadErr}
              </div>
            )}
          </div>

          {(lecture.attached_note_file_url || lecture.attached_note_title) && (
            <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 p-4 rounded-xl space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[11px] font-bold text-amber-800 dark:text-amber-300 uppercase tracking-wide">
                    Attached Lecture Notes
                  </div>
                  <div className="font-display text-sm font-bold text-[#0A192F] dark:text-white truncate mt-0.5">
                    {lecture.attached_note_title || 'Class Notes PDF'}
                  </div>
                </div>
                {lecture.attached_note_file_url && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        onOpenMaterial({
                          ...lecture,
                          id: lecture.attached_note_id || `note_${lecture.id}`,
                          title: lecture.attached_note_title || `${lecture.title} Notes`,
                          file_url: lecture.attached_note_file_url || '',
                          category: 'notes',
                          item_type: 'attached_note',
                        })
                      }
                      className="min-h-[40px] px-4 rounded-xl bg-[#0A192F] text-white text-xs font-bold inline-flex items-center gap-1.5 hover:bg-[#112240] transition"
                    >
                      <FileText className="w-4 h-4 text-amber-400 shrink-0" />
                      <span>Open Notes</span>
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(noteProgress)}
                      onClick={handleDownloadAttachedNotes}
                      className="min-h-[40px] px-3.5 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold inline-flex items-center gap-1.5 hover:bg-amber-300 transition disabled:opacity-60"
                    >
                      {noteProgress ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                      <span>{noteProgress ? `${noteProgress.percent ?? 0}%` : 'Download'}</span>
                    </button>
                  </div>
                )}
              </div>
              {noteProgress && (
                <div className="h-1.5 w-full rounded-full bg-amber-200 dark:bg-slate-700 overflow-hidden">
                  <div
                    className="h-full bg-[#0A192F] dark:bg-amber-400 transition-all duration-150"
                    style={{ width: `${noteProgress.percent ?? 55}%` }}
                  />
                </div>
              )}
            </div>
          )}

          {lessonNotes.length > 0 && (
            <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1.5">
              <h5 className="font-display text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Lecture Notes &amp; Key Points
              </h5>
              <div className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 space-y-1 leading-relaxed break-words">
                {lessonNotes.map((line, i) => (
                  <p key={i}>{line}</p>
                ))}
              </div>
            </div>
          )}

          <div>
            <h5 className="font-display text-sm font-bold text-[#0A192F] dark:text-white mb-2.5">
              Related Study Materials ({lecture.subject})
            </h5>
            {relatedMaterials.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4">
                No additional PDFs linked to this subject yet.
              </p>
            ) : (
              <div className="grid sm:grid-cols-2 gap-3">
                {relatedMaterials.map((mat) => {
                  const isBusy = relatedDlId === mat.id;
                  return (
                    <div
                      key={mat.id}
                      className="min-w-0 w-full bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-[#0A192F] dark:hover:border-amber-400 transition flex items-center gap-2.5"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenMaterial(mat)}
                        className="min-w-0 flex-1 text-left flex items-center gap-3"
                      >
                        <div className="w-10 h-10 rounded-lg bg-[#0A192F]/5 dark:bg-slate-800 text-[#0A192F] dark:text-amber-400 flex items-center justify-center shrink-0">
                          <FileText className="w-5 h-5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-[#0A192F] dark:text-white truncate">{mat.title}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                            {mat.category.toUpperCase()} · Open
                            {mat.file_size_label ? ` · ${mat.file_size_label}` : ''}
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDownloadRelatedNote(mat)}
                        aria-label={`Download ${mat.title}`}
                        title="Download"
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg bg-amber-400 text-[#0A192F] hover:bg-amber-300 transition shrink-0 disabled:opacity-60"
                      >
                        {isBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

