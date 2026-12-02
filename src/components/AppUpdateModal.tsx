import React from 'react';
import { AlertTriangle, Download, ShieldAlert, Sparkles, X } from 'lucide-react';
import {
  CURRENT_APP_VERSION,
  extractApkFileName,
  isSafeApkDownloadUrl,
  resolveNativeApkDownloadUrl,
} from '../lib/appVersion';
import { AppUpdateConfig } from '../types';

interface AppUpdateModalProps {
  open: boolean;
  update: AppUpdateConfig | null;
  onLater: () => void;
}

export const AppUpdateModal: React.FC<AppUpdateModalProps> = ({ open, update, onLater }) => {
  if (!open || !update) return null;

  const isForced = Boolean(update.force_update);
  const hasValidApkUrl = isSafeApkDownloadUrl(update.apk_url);
  const downloadHref = hasValidApkUrl ? resolveNativeApkDownloadUrl(update.apk_url) : '';
  const apkFileName = hasValidApkUrl ? extractApkFileName(update.apk_url, update.version) : 'PrimeStudy.apk';
  const notes = (update.release_notes || '').trim();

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

            <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center leading-relaxed">
              Once downloaded, tap the APK file in your notification bar or Downloads folder to install.
            </p>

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
