import React, { useState } from 'react';
import { AlertTriangle, Check, Copy, Download, ShieldAlert, Sparkles, X } from 'lucide-react';
import {
  CURRENT_APP_VERSION,
  extractApkFileName,
  isNativeAndroidWebView,
  isSafeApkDownloadUrl,
  resolveNativeApkDownloadUrl,
} from '../lib/appVersion';
import { AppUpdateConfig } from '../types';

interface AppUpdateModalProps {
  open: boolean;
  update: AppUpdateConfig | null;
  onLater: () => void;
}

interface AndroidBridgeWithDownload {
  downloadApk?: (url: string, fileName: string) => void;
  openInBrowser?: (url: string) => void;
}

export const AppUpdateModal: React.FC<AppUpdateModalProps> = ({ open, update, onLater }) => {
  const [downloadStarted, setDownloadStarted] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  if (!open || !update) return null;

  const isForced = Boolean(update.force_update);
  const hasValidApkUrl = isSafeApkDownloadUrl(update.apk_url);
  const downloadHref = hasValidApkUrl ? resolveNativeApkDownloadUrl(update.apk_url, update.version) : '';
  const apkFileName = hasValidApkUrl ? extractApkFileName(update.apk_url, update.version) : 'PrimeStudy.apk';
  const notes = (update.release_notes || '').trim();

  const handleDownloadClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (!downloadHref) {
      e.preventDefault();
      return;
    }
    setDownloadStarted(true);

    const w = window as unknown as { AndroidBridge?: AndroidBridgeWithDownload };
    const absoluteUrl = downloadHref.startsWith('/')
      ? `${window.location.origin}${downloadHref}`
      : downloadHref;

    // 1. Updated Android APK: trigger native DownloadManager directly into phone Downloads folder
    if (w.AndroidBridge?.downloadApk) {
      e.preventDefault();
      w.AndroidBridge.downloadApk(absoluteUrl, apkFileName);
      return;
    }

    // 2. Older Android APK WebView: hand external HTTPS URL directly to Capacitor ShouldOverrideUrlLoading -> Chrome
    if (isNativeAndroidWebView() && /^https?:\/\//i.test(downloadHref)) {
      const targetOrigin = (() => {
        try {
          return new URL(downloadHref).origin;
        } catch {
          return '';
        }
      })();
      if (targetOrigin && targetOrigin !== window.location.origin) {
        e.preventDefault();
        window.location.assign(downloadHref);
        return;
      }
    }

    // 3. Standard mobile/desktop Chrome: default <a href download target="_blank"> handles download natively
  };

  const handleCopyDownloadLink = async () => {
    if (!downloadHref) return;
    const absoluteUrl = downloadHref.startsWith('/')
      ? `${window.location.origin}${downloadHref}`
      : downloadHref;
    try {
      await navigator.clipboard.writeText(absoluteUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div
      className="fixed inset-0 z-[90] bg-black/80 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn"
      role="dialog"
      aria-modal="true"
      aria-labelledby="app-update-modal-title"
      onClick={() => {
        if (!isForced) onLater();
      }}
    >
      <div
        className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden animate-scaleIn"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-gradient-to-br from-[#0A192F] via-[#112240] to-[#0A192F] text-white p-5 flex items-start justify-between gap-3 border-b border-white/10">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-amber-400 text-[#0A192F] flex items-center justify-center shrink-0 shadow-md">
              {isForced ? <ShieldAlert className="w-5 h-5" /> : <Sparkles className="w-5 h-5" />}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
                  v{CURRENT_APP_VERSION} &rarr; v{update.version}
                </span>
                {isForced && (
                  <span className="px-2 py-0.5 rounded-md bg-red-500/20 border border-red-400/50 text-red-200 text-[10px] font-bold uppercase">
                    Force Update
                  </span>
                )}
              </div>
              <h2 id="app-update-modal-title" className="font-display text-lg font-bold text-white mt-0.5">
                New App Update Available
              </h2>
            </div>
          </div>
          {!isForced && (
            <button
              type="button"
              onClick={onLater}
              aria-label="Close update popup"
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-slate-300 hover:text-white hover:bg-white/10 shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 space-y-4">
          {notes && (
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 p-3.5 space-y-1.5">
              <div className="text-[11px] font-bold uppercase tracking-wide text-amber-600 dark:text-amber-400">
                What&apos;s New in v{update.version}
              </div>
              <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 whitespace-pre-line leading-relaxed break-words">
                {notes}
              </p>
            </div>
          )}

          {isForced && (
            <div className="rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/60 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <span>This is a required update. Download and install v{update.version} to continue using Prime Study.</span>
            </div>
          )}

          <div className="space-y-2.5 pt-1">
            {hasValidApkUrl ? (
              <a
                href={downloadHref}
                download={apkFileName}
                target="_blank"
                rel="noopener noreferrer"
                onClick={handleDownloadClick}
                className="w-full min-h-[48px] px-5 rounded-xl bg-amber-400 text-[#0A192F] font-bold text-sm flex items-center justify-center gap-2 hover:bg-amber-300 transition shadow-md"
              >
                <Download className="w-4 h-4 shrink-0" />
                <span>Download Update</span>
              </a>
            ) : (
              <div className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 text-xs font-semibold text-center flex items-center justify-center">
                APK download link is not available yet.
              </div>
            )}

            {downloadStarted && (
              <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 px-3.5 py-2 text-[11px] font-medium text-emerald-800 dark:text-emerald-200 text-center">
                Download started! Check your phone&apos;s notification tray or Downloads folder.
              </div>
            )}

            <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center leading-relaxed">
              Once downloaded, tap the APK file in your notification bar or Downloads folder to install.
            </p>

            {hasValidApkUrl && (
              <button
                type="button"
                onClick={() => void handleCopyDownloadLink()}
                className="w-full min-h-[36px] rounded-xl text-[11px] font-semibold text-slate-500 dark:text-slate-400 hover:text-[#0A192F] dark:hover:text-amber-400 flex items-center justify-center gap-1.5 transition"
              >
                {copiedLink ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                    <span className="text-emerald-600 dark:text-emerald-400">APK Link Copied — Paste in Chrome if needed</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Direct APK Link</span>
                  </>
                )}
              </button>
            )}

            {!isForced && (
              <button
                type="button"
                onClick={onLater}
                className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition"
              >
                Later
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
