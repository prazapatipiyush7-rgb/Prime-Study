import React, { useEffect, useState } from 'react';
import { CheckCircle2, Download, ExternalLink, FileText, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { generateLocalPdfBlob, isNativeStandalone } from '../lib/localBackend';
import { cacheMaterialOffline, getOfflineCachedBlobUrl } from '../lib/offlineStorage';
import { StudyMaterial } from '../types';

interface PdfViewerModalProps {
  material: StudyMaterial;
  onClose: () => void;
  onDownloaded: () => void;
}

export const PdfViewerModal: React.FC<PdfViewerModalProps> = ({ material, onClose, onDownloaded }) => {
  const rawUrl = material.file_url || `/api/files/pdf/${material.id}`;
  const pdfUrl =
    rawUrl.startsWith('/api/files/') || rawUrl.startsWith('https://') || rawUrl.startsWith('http://')
      ? rawUrl
      : `/api/files/pdf/${material.id}`;
  const isLocalNativePdf = isNativeStandalone() && pdfUrl.startsWith('/api/files/pdf/');
  const [viewerUrl, setViewerUrl] = useState<string>(isLocalNativePdf ? '' : pdfUrl);
  const [downloading, setDownloading] = useState(false);
  const [downloaded, setDownloaded] = useState(material.is_downloaded === 1);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    let revokeUrl: string | null = null;
    let active = true;
    getOfflineCachedBlobUrl(pdfUrl).then((cachedUrl) => {
      if (!active) {
        if (cachedUrl) URL.revokeObjectURL(cachedUrl);
        return;
      }
      if (cachedUrl) {
        revokeUrl = cachedUrl;
        setViewerUrl(cachedUrl);
      } else if (isLocalNativePdf) {
        const localBlobUrl = URL.createObjectURL(generateLocalPdfBlob(material.id));
        revokeUrl = localBlobUrl;
        setViewerUrl(localBlobUrl);
      }
    });
    return () => {
      active = false;
      if (revokeUrl) URL.revokeObjectURL(revokeUrl);
    };
  }, [pdfUrl, isLocalNativePdf, material.id]);

  const handleSaveOfflineAndDownload = async () => {
    setDownloading(true);
    setStatusMsg(null);
    try {
      await cacheMaterialOffline(pdfUrl);
      await apiRequest('/api/downloads', {
        method: 'POST',
        body: JSON.stringify({ materialId: material.id }),
      });
      setDownloaded(true);
      onDownloaded();

      const fileName = `${material.title.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48)}.pdf`;
      if (isLocalNativePdf) {
        const blob = generateLocalPdfBlob(material.id);
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
      } else {
        const downloadHref = pdfUrl.includes('/api/files/pdf/') ? `${pdfUrl}?download=1` : pdfUrl;
        const a = document.createElement('a');
        a.href = downloadHref;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      }

      setStatusMsg('Saved to My Downloads for offline access and downloaded to your device.');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Download failed.');
    } finally {
      setDownloading(false);
    }
  };

  const lines = (material.content_body || material.description || '').split('\n').filter(Boolean);

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-0 sm:p-4 overflow-x-hidden">
      <div className="w-full max-w-4xl bg-white sm:rounded-2xl overflow-hidden shadow-2xl border border-slate-200 flex flex-col h-screen sm:h-[90vh]">
        {/* Header */}
        <div className="bg-[#0A192F] text-white px-3 sm:px-4 py-3 flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
            <div className="w-9 h-9 rounded-lg bg-amber-400/15 text-amber-400 flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[11px] text-amber-400 font-medium truncate">
                {material.subject}
                {material.file_size_label ? ` · ${material.file_size_label}` : ''}
              </div>
              <h3 className="font-display text-sm sm:text-base font-bold truncate">{material.title}</h3>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={handleSaveOfflineAndDownload}
              disabled={downloading}
              className="min-h-[40px] px-2.5 sm:px-3.5 py-2 rounded-xl bg-amber-400 text-[#0A192F] font-semibold text-xs flex items-center gap-1.5 hover:bg-amber-300 transition"
            >
              {downloaded ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <Download className="w-4 h-4 shrink-0" />}
              <span>{downloading ? 'Saving...' : downloaded ? 'Saved' : 'Download'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close PDF viewer"
              className="min-h-[40px] min-w-[40px] sm:min-h-[44px] sm:min-w-[44px] flex items-center justify-center rounded-xl hover:bg-white/10 text-slate-200"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {statusMsg && (
          <div className="bg-emerald-50 border-b border-emerald-200 px-4 py-2 text-xs font-medium text-emerald-800 flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 break-words">{statusMsg}</span>
            {!isLocalNativePdf && (
              <a
                href={pdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold underline shrink-0"
              >
                Open in New Tab <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        )}

        {/* PDF Preview Frame + Accessible Structured Study Reader */}
        <div className="flex-1 grid lg:grid-cols-2 overflow-hidden bg-slate-100">
          <div className="min-w-0 h-60 sm:h-64 lg:h-full bg-slate-200 border-b lg:border-b-0 lg:border-r border-slate-300">
            {viewerUrl && <iframe title={material.title} src={viewerUrl} className="w-full h-full border-0 bg-white" />}
          </div>
          <div className="min-w-0 overflow-y-auto overflow-x-hidden p-4 sm:p-6 bg-white space-y-4">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-amber-600 break-words">
                {material.subject}
                {material.teacher_name ? ` · ${material.teacher_name}` : ''}
              </div>
              <h4 className="font-display text-lg font-bold text-[#0A192F] mt-1 break-words">{material.title}</h4>
              <p className="text-xs sm:text-sm text-slate-600 mt-1.5 leading-relaxed break-words">{material.description}</p>
            </div>
            <div className="border-t border-slate-200 pt-4 space-y-2.5">
              <div className="text-xs font-semibold text-slate-500">Key Study Content &amp; Summary</div>
              {lines.map((line, i) => (
                <div key={i} className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-800 leading-relaxed break-words">
                  {line}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
