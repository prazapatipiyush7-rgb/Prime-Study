import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Download,
  FileText,
  Loader2,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  inferFileExtensionAndMime,
  ResolvedFileForViewer,
  resolveFileForDefaultViewer,
} from '../lib/fileViewer';
import {
  downloadFileWithProgress,
  DownloadProgress,
  formatBytesLabel,
  hasOfflineCachedFile,
  saveOfflineDownloadRecord,
  triggerDeviceBlobSave,
} from '../lib/offlineStorage';
import { StudyMaterial } from '../types';
import { InAppFileViewer } from './InAppFileViewer';

interface PdfViewerModalProps {
  material: StudyMaterial;
  onClose: () => void;
  onDownloaded: () => void;
}

export const PdfViewerModal: React.FC<PdfViewerModalProps> = ({ material, onClose, onDownloaded }) => {
  const rawUrl = material.file_url || `/api/files/pdf/${material.id}`;
  const pdfUrl =
    rawUrl.startsWith('/api/files/') ||
    rawUrl.startsWith('https://') ||
    rawUrl.startsWith('http://') ||
    rawUrl.startsWith('data:') ||
    rawUrl.startsWith('internal-lesson://')
      ? rawUrl
      : `/api/files/pdf/${material.id}`;

  const [resolvedFile, setResolvedFile] = useState<ResolvedFileForViewer | null>(null);
  const [resolving, setResolving] = useState<boolean>(true);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<DownloadProgress | null>(null);
  const [downloaded, setDownloaded] = useState(material.is_downloaded === 1);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'document' | 'summary'>('document');
  const revokeRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    setActiveTab('document');
    setErrorMsg(null);
    setStatusMsg(null);
    setResolving(true);
    setResolvedFile(null);

    if (revokeRef.current) {
      URL.revokeObjectURL(revokeRef.current);
      revokeRef.current = null;
    }

    hasOfflineCachedFile(pdfUrl).then((cached) => {
      if (active && cached) setDownloaded(true);
    });

    resolveFileForDefaultViewer({
      url: pdfUrl,
      fileName: material.title,
      mimeType: material.mime_type,
      material,
    })
      .then((resolved) => {
        if (!active) {
          if (resolved.kind === 'blob') URL.revokeObjectURL(resolved.blobUrl);
          return;
        }
        if (resolved.kind === 'blob') {
          revokeRef.current = resolved.blobUrl;
        }
        setResolvedFile(resolved);
        setResolving(false);
      })
      .catch((err) => {
        if (!active) return;
        setResolving(false);
        setErrorMsg(err instanceof Error ? err.message : 'Unable to open this file inside the app.');
      });

    return () => {
      active = false;
      if (revokeRef.current) {
        URL.revokeObjectURL(revokeRef.current);
        revokeRef.current = null;
      }
    };
  }, [pdfUrl, material]);

  const handleSaveOfflineAndDownload = async () => {
    setDownloading(true);
    setStatusMsg(null);
    setErrorMsg(null);
    setProgress({ receivedBytes: 0, totalBytes: 0, percent: 0 });
    const meta = inferFileExtensionAndMime(pdfUrl, material.title, resolvedFile?.mimeType || material.mime_type);

    try {
      let sizeBytes = 0;
      let sizeLabel = material.file_size_label || '';
      let mimeType = meta.mimeType;

      if (resolvedFile?.kind === 'blob') {
        await triggerDeviceBlobSave(resolvedFile.blob, resolvedFile.fileName);
        sizeBytes = resolvedFile.sizeBytes;
        sizeLabel = resolvedFile.sizeLabel;
        mimeType = resolvedFile.mimeType;
      } else {
        const res = await downloadFileWithProgress(pdfUrl, {
          fallbackMimeType: meta.mimeType,
          triggerDeviceSave: true,
          fileName: meta.cleanFileName,
          onProgress: (p) => setProgress(p),
        });
        sizeBytes = res.sizeBytes;
        sizeLabel = res.sizeLabel;
        mimeType = res.mimeType;
      }

      await saveOfflineDownloadRecord({
        ...material,
        file_url: pdfUrl,
        file_size_label: sizeLabel || formatBytesLabel(sizeBytes) || material.file_size_label,
        is_downloaded: 1,
        downloaded_at: new Date().toISOString(),
        mime_type: mimeType,
      });

      await apiRequest('/api/downloads', {
        method: 'POST',
        body: JSON.stringify({
          materialId: material.id.startsWith('note_') ? undefined : material.id,
          courseId: material.course_id || 'general',
          category: material.category,
          subject: material.subject,
          title: material.title,
          description: material.description,
          fileUrl: pdfUrl,
          fileSizeLabel: sizeLabel || formatBytesLabel(sizeBytes) || material.file_size_label,
          mimeType,
          itemType: material.item_type || material.category,
          folderId: material.download_folder_id || material.folder_id || '',
        }),
      }).catch(() => {});

      setDownloaded(true);
      onDownloaded();
      setStatusMsg(
        `Saved to My Downloads (${sizeLabel || formatBytesLabel(sizeBytes) || 'File'}) and downloaded to your device.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to download this resource right now.');
    } finally {
      setDownloading(false);
      setProgress(null);
    }
  };

  const lines = (material.content_body || material.description || '').split('\n').filter(Boolean);
  const hasStudyNotes = lines.length > 0;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-0 sm:p-4 overflow-x-hidden">
      <div className="w-full max-w-5xl bg-white dark:bg-slate-900 sm:rounded-2xl overflow-hidden shadow-2xl border border-slate-200 dark:border-slate-800 flex flex-col h-screen sm:h-[92vh]">
        {/* Header */}
        <div className="bg-[#0A192F] text-white px-3 sm:px-4 py-3 flex items-center justify-between gap-2 sm:gap-3 shrink-0">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
            <div className="w-9 h-9 rounded-lg bg-amber-400/15 text-amber-400 flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[11px] text-amber-400 font-medium truncate">
                {material.subject}
                {resolvedFile?.kind === 'blob' && resolvedFile.sizeLabel
                  ? ` · ${resolvedFile.sizeLabel}`
                  : material.file_size_label
                    ? ` · ${material.file_size_label}`
                    : ''}
              </div>
              <h3 className="font-display text-sm sm:text-base font-bold truncate">{material.title}</h3>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={handleSaveOfflineAndDownload}
              disabled={downloading}
              className="min-h-[40px] px-2.5 sm:px-3.5 py-2 rounded-xl bg-amber-400 text-[#0A192F] font-semibold text-xs flex items-center gap-1.5 hover:bg-amber-300 transition disabled:opacity-70"
            >
              {downloading ? (
                <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
              ) : downloaded ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <Download className="w-4 h-4 shrink-0" />
              )}
              <span>
                {downloading
                  ? progress?.percent !== null && progress?.percent !== undefined
                    ? `${progress.percent}%`
                    : `${formatBytesLabel(progress?.receivedBytes || 0) || 'Saving...'}`
                  : downloaded
                    ? 'Saved'
                    : 'Download'}
              </span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close file viewer"
              className="min-h-[40px] min-w-[40px] sm:min-h-[44px] sm:min-w-[44px] flex items-center justify-center rounded-xl hover:bg-white/10 text-slate-200"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {hasStudyNotes && (
          <div className="bg-slate-100 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 px-3 sm:px-4 flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('document')}
              className={`py-2.5 px-3 text-xs font-bold border-b-2 transition inline-flex items-center gap-1.5 ${
                activeTab === 'document'
                  ? 'border-[#0A192F] dark:border-amber-400 text-[#0A192F] dark:text-amber-400'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-[#0A192F] dark:hover:text-white'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>File Viewer</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('summary')}
              className={`py-2.5 px-3 text-xs font-bold border-b-2 transition inline-flex items-center gap-1.5 ${
                activeTab === 'summary'
                  ? 'border-[#0A192F] dark:border-amber-400 text-[#0A192F] dark:text-amber-400'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-[#0A192F] dark:hover:text-white'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>Study Summary</span>
            </button>
          </div>
        )}

        {downloading && progress && (
          <div className="bg-amber-50 dark:bg-slate-800 border-b border-amber-200 dark:border-slate-700 px-4 py-2 space-y-1 shrink-0">
            <div className="flex items-center justify-between text-[11px] font-semibold text-[#0A192F] dark:text-slate-200 tabular-nums">
              <span>Downloading to offline storage...</span>
              <span>
                {progress.percent !== null ? `${progress.percent}%` : ''}
                {progress.receivedBytes > 0
                  ? ` (${formatBytesLabel(progress.receivedBytes)}${
                      progress.totalBytes > 0 ? ` / ${formatBytesLabel(progress.totalBytes)}` : ''
                    })`
                  : ''}
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-amber-200/70 dark:bg-slate-700 overflow-hidden">
              <div
                className="h-full bg-[#0A192F] dark:bg-amber-400 transition-all duration-150"
                style={{ width: `${progress.percent ?? 50}%` }}
              />
            </div>
          </div>
        )}

        {statusMsg && !downloading && (
          <div className="bg-emerald-50 dark:bg-emerald-950/40 border-b border-emerald-200 dark:border-emerald-900 px-4 py-2 text-xs font-medium text-emerald-800 dark:text-emerald-300 flex items-center gap-2 shrink-0">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span className="min-w-0 break-words">{statusMsg}</span>
          </div>
        )}

        {errorMsg && !downloading && (
          <div className="bg-red-50 dark:bg-red-950/40 border-b border-red-200 dark:border-red-900 px-4 py-2 text-xs font-medium text-red-700 dark:text-red-300 flex items-center gap-2 shrink-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="min-w-0 break-words">{errorMsg}</span>
          </div>
        )}

        {/* Main In-App Viewer Body */}
        <div className="flex-1 min-h-0 overflow-hidden bg-slate-100 dark:bg-slate-950 flex flex-col">
          {activeTab === 'summary' && hasStudyNotes ? (
            <div className="flex-1 overflow-y-auto overflow-x-hidden p-4 sm:p-6 bg-white dark:bg-slate-900 space-y-4">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-amber-600 dark:text-amber-400 break-words">
                  {material.subject}
                  {material.teacher_name ? ` · ${material.teacher_name}` : ''}
                </div>
                <h4 className="font-display text-lg font-bold text-[#0A192F] dark:text-white mt-1 break-words">
                  {material.title}
                </h4>
                {material.description && (
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed break-words">
                    {material.description}
                  </p>
                )}
              </div>
              <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-2.5">
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Key Study Content &amp; Summary
                </div>
                {lines.map((line, i) => (
                  <div
                    key={i}
                    className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-800 dark:text-slate-200 leading-relaxed break-words"
                  >
                    {line}
                  </div>
                ))}
              </div>
            </div>
          ) : resolving ? (
            <div className="flex-1 flex items-center justify-center p-6">
              <div className="text-center space-y-2.5 max-w-xs">
                <Loader2 className="w-8 h-8 text-[#0A192F] dark:text-amber-400 animate-spin mx-auto" />
                <div className="text-xs font-bold text-[#0A192F] dark:text-white">
                  Opening file inside app...
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  Loading document securely from cache or server.
                </p>
              </div>
            </div>
          ) : errorMsg || !resolvedFile ? (
            <div className="flex-1 flex items-center justify-center p-6">
              <div className="text-center space-y-3 max-w-xs">
                <AlertCircle className="w-8 h-8 text-amber-500 mx-auto" />
                <div className="text-xs font-bold text-[#0A192F] dark:text-white">
                  Could not open file inside app
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  {errorMsg || 'Use Download above or check your network connection.'}
                </p>
              </div>
            </div>
          ) : (
            <InAppFileViewer
              resolvedFile={resolvedFile}
              onDownload={handleSaveOfflineAndDownload}
              downloading={downloading}
            />
          )}
        </div>
      </div>
    </div>
  );
};
