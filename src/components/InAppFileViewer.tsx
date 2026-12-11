import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  AlertCircle,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  launchInDefaultFileViewer,
  ResolvedFileForViewer,
} from '../lib/fileViewer';
import { extractGoogleDriveFileId } from '../lib/videoSource';

if (pdfjsLib.GlobalWorkerOptions) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${pdfjsLib.version || '3.11.174'}/pdf.worker.min.mjs`;
}

interface PdfPageCanvasProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  containerWidth: number;
  zoom: number;
}

const PdfPageCanvas: React.FC<PdfPageCanvasProps> = ({
  pdfDoc,
  pageNumber,
  containerWidth,
  zoom,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isNearViewport, setIsNearViewport] = useState(pageNumber <= 3);
  const [pageSize, setPageSize] = useState<{ width: number; height: number }>({
    width: Math.max(260, containerWidth - 24),
    height: Math.round(Math.max(260, containerWidth - 24) * 1.414),
  });
  const [rendering, setRendering] = useState(false);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setIsNearViewport(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setIsNearViewport(true);
          }
        }
      },
      { rootMargin: '600px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!isNearViewport) return;
    let cancelled = false;
    let activeTask: pdfjsLib.RenderTask | null = null;
    setRendering(true);

    pdfDoc
      .getPage(pageNumber)
      .then((page) => {
        if (cancelled) return;
        const baseViewport = page.getViewport({ scale: 1 });
        const targetBaseWidth = Math.max(240, Math.min(containerWidth - 24, 900));
        const fitScale = targetBaseWidth / Math.max(1, baseViewport.width);
        const effectiveScale = Math.max(0.4, fitScale * zoom);
        const viewport = page.getViewport({ scale: effectiveScale });
        const widthPx = Math.floor(viewport.width);
        const heightPx = Math.floor(viewport.height);
        setPageSize({ width: widthPx, height: heightPx });

        const canvas = canvasRef.current;
        if (!canvas) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.max(1, Math.floor(widthPx * dpr));
        canvas.height = Math.max(1, Math.floor(heightPx * dpr));
        canvas.style.width = `${widthPx}px`;
        canvas.style.height = `${heightPx}px`;

        activeTask = page.render({
          canvas,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        });
        return activeTask.promise;
      })
      .catch(() => {
        // ignore cancelled render errors
      })
      .finally(() => {
        if (!cancelled) setRendering(false);
      });

    return () => {
      cancelled = true;
      try {
        activeTask?.cancel();
      } catch {
        // ignore cancel error
      }
    };
  }, [pdfDoc, pageNumber, containerWidth, zoom, isNearViewport]);

  return (
    <div
      ref={wrapperRef}
      className="relative mx-auto bg-white shadow-md rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700"
      style={{ width: pageSize.width, minHeight: pageSize.height }}
    >
      <canvas ref={canvasRef} className="block" />
      {rendering && (
        <div className="absolute inset-0 flex items-center justify-center bg-white/60 pointer-events-none">
          <Loader2 className="w-5 h-5 animate-spin text-[#0A192F]" />
        </div>
      )}
      <div className="absolute bottom-2 right-2 px-2 py-0.5 rounded-md bg-slate-900/75 text-white text-[10px] font-semibold tabular-nums">
        Page {pageNumber}
      </div>
    </div>
  );
};

interface InAppFileViewerProps {
  resolvedFile: ResolvedFileForViewer;
  onDownload?: () => void;
  downloading?: boolean;
}

function getEmbeddableExternalUrl(rawUrl: string): string {
  const driveId = extractGoogleDriveFileId(rawUrl);
  if (driveId) {
    return `https://drive.google.com/file/d/${encodeURIComponent(driveId)}/preview`;
  }
  return rawUrl;
}

export const InAppFileViewer: React.FC<InAppFileViewerProps> = ({
  resolvedFile,
  onDownload,
  downloading = false,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(640);
  const [zoom, setZoom] = useState<number>(1);

  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pdfNumPages, setPdfNumPages] = useState<number>(0);
  const [pdfLoading, setPdfLoading] = useState<boolean>(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  const [textContent, setTextContent] = useState<string | null>(null);
  const [textLoading, setTextLoading] = useState<boolean>(false);
  const [imgError, setImgError] = useState<boolean>(false);
  const [iframeError, setIframeError] = useState<boolean>(false);

  const mimeLower = resolvedFile.mimeType.toLowerCase();
  const extLower = resolvedFile.ext.toLowerCase();

  const isPdf = mimeLower.includes('pdf') || extLower === 'pdf';
  const isImage =
    mimeLower.startsWith('image/') ||
    ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'].includes(extLower);
  const isText =
    mimeLower.startsWith('text/') ||
    mimeLower.includes('json') ||
    ['txt', 'csv', 'md', 'json', 'log', 'xml'].includes(extLower);
  const isVideo = mimeLower.startsWith('video/') || ['mp4', 'webm', 'mov', 'm4v'].includes(extLower);
  const isAudio = mimeLower.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'm4a'].includes(extLower);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 0) setContainerWidth(el.clientWidth);
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  useEffect(() => {
    setZoom(1);
    setImgError(false);
    setIframeError(false);
  }, [resolvedFile]);

  // Load PDF document in-app using pdfjs-dist
  useEffect(() => {
    if (resolvedFile.kind !== 'blob' || !isPdf) {
      setPdfDoc(null);
      setPdfNumPages(0);
      setPdfLoading(false);
      setPdfError(null);
      return;
    }

    let cancelled = false;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    setPdfLoading(true);
    setPdfError(null);
    setPdfDoc(null);
    setPdfNumPages(0);

    resolvedFile.blob
      .arrayBuffer()
      .then((buf) => {
        if (cancelled) return undefined;
        loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buf) });
        return loadingTask.promise;
      })
      .then((doc) => {
        if (!doc || cancelled) return;
        setPdfDoc(doc);
        setPdfNumPages(doc.numPages);
      })
      .catch((err) => {
        if (!cancelled) {
          setPdfError(err instanceof Error ? err.message : 'Unable to render this PDF in-app.');
        }
      })
      .finally(() => {
        if (!cancelled) setPdfLoading(false);
      });

    return () => {
      cancelled = true;
      if (loadingTask) {
        void loadingTask.destroy().catch(() => {});
      }
    };
  }, [resolvedFile, isPdf]);

  // Load plain text/CSV/JSON files in-app
  useEffect(() => {
    if (resolvedFile.kind !== 'blob' || !isText) {
      setTextContent(null);
      setTextLoading(false);
      return;
    }
    let active = true;
    setTextLoading(true);
    resolvedFile.blob
      .text()
      .then((txt) => {
        if (active) setTextContent(txt);
      })
      .catch(() => {
        if (active) setTextContent(null);
      })
      .finally(() => {
        if (active) setTextLoading(false);
      });
    return () => {
      active = false;
    };
  }, [resolvedFile, isText]);

  const handleExternalFallback = () => {
    void launchInDefaultFileViewer(resolvedFile);
  };

  if (resolvedFile.kind === 'external_url') {
    const embedUrl = getEmbeddableExternalUrl(resolvedFile.openUrl);
    if (iframeError) {
      return (
        <div className="w-full h-full flex items-center justify-center p-6">
          <div className="text-center space-y-3 max-w-sm">
            <AlertCircle className="w-9 h-9 text-amber-500 mx-auto" />
            <div className="text-sm font-bold text-[#0A192F] dark:text-white break-words">
              {resolvedFile.fileName}
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              This external host prevented embedded viewing inside the app.
            </p>
            <button
              type="button"
              onClick={handleExternalFallback}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0A192F] text-amber-400 text-xs font-bold"
            >
              <ExternalLink className="w-4 h-4" />
              <span>Open Externally</span>
            </button>
          </div>
        </div>
      );
    }
    return (
      <div className="w-full h-full flex flex-col">
        <iframe
          title={resolvedFile.fileName}
          src={embedUrl}
          onError={() => setIframeError(true)}
          className="w-full flex-1 min-h-[60vh] border-0 bg-white"
        />
      </div>
    );
  }

  // Blob PDF In-App Viewer
  if (isPdf) {
    return (
      <div className="w-full h-full flex flex-col min-h-0">
        {/* In-App PDF Toolbar */}
        <div className="bg-slate-200/80 dark:bg-slate-800/90 border-b border-slate-300 dark:border-slate-700 px-3 py-1.5 flex items-center justify-between gap-2 shrink-0">
          <div className="text-[11px] font-semibold text-[#0A192F] dark:text-slate-200 tabular-nums">
            {pdfNumPages > 0 ? `${pdfNumPages} ${pdfNumPages === 1 ? 'Page' : 'Pages'}` : 'PDF Document'}
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.2).toFixed(2))))}
              aria-label="Zoom out"
              className="p-1.5 rounded-lg bg-white dark:bg-slate-700 text-[#0A192F] dark:text-white border border-slate-300 dark:border-slate-600 hover:bg-slate-100"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              className="px-2 py-1 rounded-lg bg-white dark:bg-slate-700 text-[11px] font-bold text-[#0A192F] dark:text-white border border-slate-300 dark:border-slate-600 tabular-nums"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2.4, Number((z + 0.2).toFixed(2))))}
              aria-label="Zoom in"
              className="p-1.5 rounded-lg bg-white dark:bg-slate-700 text-[#0A192F] dark:text-white border border-slate-300 dark:border-slate-600 hover:bg-slate-100"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div
          ref={scrollContainerRef}
          className="flex-1 overflow-auto p-3 sm:p-4 space-y-4 bg-slate-200 dark:bg-slate-950"
        >
          {pdfLoading ? (
            <div className="h-full min-h-[260px] flex flex-col items-center justify-center gap-2.5 text-center">
              <Loader2 className="w-8 h-8 animate-spin text-[#0A192F] dark:text-amber-400" />
              <div className="text-xs font-semibold text-[#0A192F] dark:text-slate-200">
                Rendering PDF pages inside app...
              </div>
            </div>
          ) : pdfError || !pdfDoc ? (
            <div className="h-full min-h-[260px] flex items-center justify-center p-6">
              <div className="text-center space-y-3 max-w-sm">
                <AlertCircle className="w-9 h-9 text-amber-500 mx-auto" />
                <div className="text-xs font-bold text-[#0A192F] dark:text-white">
                  Unable to render PDF pages inside viewer
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  {pdfError || 'You can download this file to view it offline.'}
                </p>
                {onDownload && (
                  <button
                    type="button"
                    disabled={downloading}
                    onClick={onDownload}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold"
                  >
                    <Download className="w-4 h-4" />
                    <span>Download File</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            Array.from({ length: pdfNumPages }, (_, idx) => (
              <PdfPageCanvas
                key={idx + 1}
                pdfDoc={pdfDoc}
                pageNumber={idx + 1}
                containerWidth={containerWidth}
                zoom={zoom}
              />
            ))
          )}
        </div>
      </div>
    );
  }

  // Image In-App Viewer
  if (isImage && !imgError) {
    return (
      <div className="w-full h-full flex flex-col min-h-0">
        <div className="bg-slate-200/80 dark:bg-slate-800/90 border-b border-slate-300 dark:border-slate-700 px-3 py-1.5 flex items-center justify-between gap-2 shrink-0">
          <div className="text-[11px] font-semibold text-[#0A192F] dark:text-slate-200 truncate">
            {resolvedFile.fileName}
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
              aria-label="Zoom out"
              className="p-1.5 rounded-lg bg-white dark:bg-slate-700 text-[#0A192F] dark:text-white border border-slate-300 dark:border-slate-600"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              className="px-2 py-1 rounded-lg bg-white dark:bg-slate-700 text-[11px] font-bold text-[#0A192F] dark:text-white border border-slate-300 dark:border-slate-600 tabular-nums"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
              aria-label="Zoom in"
              className="p-1.5 rounded-lg bg-white dark:bg-slate-700 text-[#0A192F] dark:text-white border border-slate-300 dark:border-slate-600"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-auto p-3 flex items-center justify-center bg-slate-100 dark:bg-slate-950">
          <img
            src={resolvedFile.blobUrl}
            alt={resolvedFile.fileName}
            onError={() => setImgError(true)}
            style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
            className="max-w-full max-h-full object-contain rounded-lg shadow transition-transform duration-150"
          />
        </div>
      </div>
    );
  }

  // Text / CSV / JSON In-App Viewer
  if (isText) {
    return (
      <div className="w-full h-full overflow-auto p-4 bg-white dark:bg-slate-900">
        {textLoading ? (
          <div className="h-full min-h-[200px] flex items-center justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-[#0A192F] dark:text-amber-400" />
          </div>
        ) : textContent !== null ? (
          <pre className="text-xs sm:text-sm font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words leading-relaxed">
            {textContent}
          </pre>
        ) : (
          <div className="text-xs text-slate-500">Unable to read text content.</div>
        )}
      </div>
    );
  }

  // Video In-App Viewer
  if (isVideo) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-black p-2">
        <video
          src={resolvedFile.blobUrl}
          controls
          playsInline
          className="max-w-full max-h-[75vh] rounded-lg"
        />
      </div>
    );
  }

  // Audio In-App Viewer
  if (isAudio) {
    return (
      <div className="w-full h-full flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-3 text-center">
          <div className="text-sm font-bold text-[#0A192F] dark:text-white break-words">
            {resolvedFile.fileName}
          </div>
          <audio src={resolvedFile.blobUrl} controls className="w-full" />
        </div>
      </div>
    );
  }

  // Non-renderable binary formats (e.g. .docx, .xlsx, .pptx, .zip)
  return (
    <div className="w-full h-full flex items-center justify-center p-6">
      <div className="p-6 text-center space-y-3.5 max-w-sm bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm">
        <div className="w-12 h-12 rounded-2xl bg-[#0A192F] text-amber-400 flex items-center justify-center mx-auto">
          <FileText className="w-6 h-6" />
        </div>
        <div>
          <div className="text-sm font-bold text-[#0A192F] dark:text-white break-words">
            {resolvedFile.fileName}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 uppercase">
            {resolvedFile.ext}
            {resolvedFile.sizeLabel ? ` · ${resolvedFile.sizeLabel}` : ''}
          </div>
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
          In-app preview is not available for .{resolvedFile.ext} files. You can download it to your device.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {onDownload && (
            <button
              type="button"
              disabled={downloading}
              onClick={onDownload}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold inline-flex items-center gap-1.5 hover:bg-amber-300 transition disabled:opacity-60"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>Download</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleExternalFallback}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0A192F] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#112240] transition"
          >
            <ExternalLink className="w-4 h-4 text-amber-400 shrink-0" />
            <span>Open Externally</span>
          </button>
        </div>
      </div>
    </div>
  );
};
