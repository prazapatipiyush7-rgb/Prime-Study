import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Award,
  Bell,
  BookOpen,
  Check,
  Copy,
  Download,
  FileText,
  HelpCircle,
  KeyRound,
  Lock,
  Plus,
  Receipt,
  ShieldCheck,
  Smartphone,
  Trash2,
} from 'lucide-react';
import { requestNotificationPermission, usePWAInstall } from '../hooks/usePWAInstall';
import { apiRequest, getAuthToken } from '../lib/api';
import { removeOfflineCachedFile } from '../lib/offlineStorage';
import { CertificateItem, PurchaseItem, StudyMaterial, User } from '../types';
import { BrandMark } from './BrandMark';

interface DrawerSubpageProps {
  title: string;
  onBack: () => void;
  children: React.ReactNode;
}

const PageFrame: React.FC<DrawerSubpageProps> = ({ title, onBack, children }) => (
  <div className="min-h-screen w-full max-w-[100vw] overflow-x-clip bg-slate-50 pb-24">
    <header className="sticky top-0 z-30 bg-[#0A192F] text-white border-b border-white/10">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 h-14 flex items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center rounded-xl hover:bg-white/10 shrink-0"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="font-display text-lg font-bold truncate">{title}</h1>
      </div>
    </header>
    <main className="max-w-4xl mx-auto px-4 sm:px-6 pt-5">{children}</main>
  </div>
);

export const DownloadsPage: React.FC<{
  isBatchUnlocked?: boolean;
  onRequestUnlock?: () => void;
  onBack: () => void;
  onOpenPdf: (material: StudyMaterial) => void;
}> = ({ isBatchUnlocked = false, onRequestUnlock, onBack, onOpenPdf }) => {
  const [downloads, setDownloads] = useState<StudyMaterial[]>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    if (!isBatchUnlocked) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest<{ downloads: StudyMaterial[] }>('/api/downloads');
      setDownloads(res.downloads);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [isBatchUnlocked]);

  const handleRemove = async (mat: StudyMaterial) => {
    await removeOfflineCachedFile(mat.file_url || `/api/files/pdf/${mat.id}`);
    await apiRequest(`/api/downloads/${mat.id}`, { method: 'DELETE' });
    load();
  };

  return (
    <PageFrame title="My Downloads" onBack={onBack}>
      {!isBatchUnlocked ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 sm:p-10 text-center space-y-3">
          <Lock className="w-8 h-8 text-amber-500 mx-auto" />
          <h2 className="font-display text-base font-bold text-[#0A192F]">Downloads Locked</h2>
          <p className="text-xs text-slate-500">Enter your Access Key to unlock offline study downloads.</p>
          <button
            type="button"
            onClick={() => onRequestUnlock?.()}
            className="min-h-[42px] px-5 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold inline-flex items-center gap-1.5"
          >
            <KeyRound className="w-4 h-4" />
            <span>Purchase</span>
          </button>
        </div>
      ) : loading ? (
        <div className="h-32 rounded-2xl bg-slate-200 animate-pulse" />
      ) : downloads.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center">
          <Download className="w-8 h-8 text-slate-400 mx-auto" />
          <h2 className="font-display text-base font-bold text-[#0A192F] mt-2">No Offline Downloads Yet</h2>
          <p className="text-xs text-slate-500 mt-1">Download any Note, DPP, PYQ, or E-Book to open it offline here.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {downloads.map((d) => (
            <div
              key={d.id}
              className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3"
            >
              <button type="button" onClick={() => onOpenPdf(d)} className="text-left min-w-0 flex-1">
                <div className="text-xs font-semibold text-amber-600 truncate">
                  {d.subject} · {d.file_size_label}
                </div>
                <div className="font-semibold text-sm text-[#0A192F] truncate mt-0.5">{d.title}</div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  Downloaded {d.downloaded_at ? new Date(d.downloaded_at).toLocaleDateString() : ''}
                </div>
              </button>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onOpenPdf(d)}
                  className="min-h-[40px] px-3.5 rounded-xl bg-[#0A192F] text-white text-xs font-semibold"
                >
                  Open
                </button>
                <button
                  type="button"
                  onClick={() => handleRemove(d)}
                  aria-label="Remove download"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-slate-200 text-red-600 hover:bg-red-50"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </PageFrame>
  );
};

export const PurchaseHistoryPage: React.FC<{
  isBatchUnlocked?: boolean;
  onRequestUnlock?: () => void;
  onBack: () => void;
}> = ({ isBatchUnlocked = false, onRequestUnlock, onBack }) => {
  const [purchases, setPurchases] = useState<PurchaseItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiRequest<{ purchases: PurchaseItem[] }>('/api/profile/purchases')
      .then((res) => setPurchases(res.purchases))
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
          <div className="h-32 rounded-2xl bg-slate-200 animate-pulse" />
        ) : purchases.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">
            No batch purchases found yet.
          </div>
        ) : (
          <div className="space-y-3">
            {purchases.map((p) => (
              <div key={p.id} className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 sm:gap-4">
                <div className="flex items-center gap-3.5 min-w-0 flex-1">
                  <div className="w-11 h-11 rounded-xl bg-[#0A192F] text-amber-400 flex items-center justify-center shrink-0">
                    <Receipt className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-display text-base font-bold text-[#0A192F] break-words">
                      {p.course_title || '10th Abhay Batch 2027'} (Class {p.class_name || '10th'})
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5 tabular-nums break-words">
                      Order: {p.order_code} · Session {p.academic_session} · {new Date(p.purchased_at).toLocaleDateString()}
                    </div>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-display text-sm font-bold text-[#0A192F] tabular-nums">
                    {isBatchUnlocked ? 'Unlocked' : 'Purchase'}
                  </div>
                  <div className={`text-xs font-semibold ${isBatchUnlocked ? 'text-emerald-700' : 'text-amber-600'}`}>
                    {isBatchUnlocked ? 'Active' : p.status}
                  </div>
                </div>
              </div>
            ))}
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
      .finally(() => setLoading(false));
  }, []);

  return (
    <PageFrame title="Certificates" onBack={onBack}>
      {loading ? (
        <div className="h-32 rounded-2xl bg-slate-200 animate-pulse" />
      ) : certs.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center">
          <Award className="w-9 h-9 text-amber-500 mx-auto" />
          <h2 className="font-display text-base font-bold text-[#0A192F] mt-2">Earn Your First Merit Certificate</h2>
          <p className="text-xs text-slate-500 mt-1">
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
  return (
    <PageFrame title="Study Materials" onBack={onBack}>
      {!hasAccess ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 sm:p-10 text-center max-w-xl mx-auto space-y-3">
          <Lock className="w-9 h-9 text-amber-500 mx-auto" />
          <h2 className="font-display text-base font-bold text-[#0A192F]">Study Materials Locked</h2>
          <p className="text-xs text-slate-500">
            Enter your Prime Study Access Key to unlock notes, DPPs, PYQs, sample papers, and e-books.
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
        <div className="bg-white rounded-2xl border border-slate-200 p-8 sm:p-10 text-center max-w-xl mx-auto">
          <FileText className="w-9 h-9 text-slate-400 mx-auto" />
          <h2 className="font-display text-base font-bold text-[#0A192F] mt-3">
            No study materials available yet
          </h2>
          <p className="text-xs text-slate-500 mt-1">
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
          {docs.map((m) => (
            <div key={m.id} className="min-w-0 bg-white rounded-2xl border border-slate-200 p-4 flex flex-col justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-amber-600 truncate">
                  {m.category.replace(/_/g, ' ').toUpperCase()} · {m.subject}
                </div>
                <h3 className="font-display text-sm font-bold text-[#0A192F] mt-1 break-words">{m.title}</h3>
                {m.description && <p className="text-xs text-slate-600 mt-1 break-words">{m.description}</p>}
              </div>
              <button
                type="button"
                onClick={() => onOpenPdf(m)}
                className="w-full min-h-[40px] rounded-xl bg-[#0A192F] text-white text-xs font-semibold flex items-center justify-center gap-2"
              >
                <FileText className="w-4 h-4 text-amber-400 shrink-0" />
                <span>View / Download PDF</span>
              </button>
            </div>
          ))}
        </div>
      )}
    </PageFrame>
  );
};

export const HelpSupportPage: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [tickets, setTickets] = useState<Array<{ id: string; subject: string; message: string; status: string; created_at: string }>>([]);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadTickets = () => {
    apiRequest<{ tickets: typeof tickets }>('/api/support').then((r) => setTickets(r.tickets)).catch(() => {});
  };

  useEffect(() => {
    loadTickets();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiRequest('/api/support', {
        method: 'POST',
        body: JSON.stringify({ subject, message }),
      });
      setSubject('');
      setMessage('');
      setFeedback('Your support request has been submitted to Prime Study Student Support.');
      loadTickets();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PageFrame title="Help & Support" onBack={onBack}>
      <div className="space-y-5">
        <form onSubmit={handleSubmit} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
          <div className="flex items-center gap-2.5">
            <HelpCircle className="w-5 h-5 text-[#0A192F]" />
            <h2 className="font-display text-base font-bold text-[#0A192F]">Raise a Student Support Ticket</h2>
          </div>
          {feedback && (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-800">{feedback}</div>
          )}
          <input
            type="text"
            required
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Subject (e.g., Video playback, Test query, Notes request)"
            className="w-full h-11 px-4 rounded-xl border border-slate-200 text-sm"
          />
          <textarea
            rows={4}
            required
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Describe your question or issue..."
            className="w-full p-4 rounded-xl border border-slate-200 text-sm"
          />
          <button
            type="submit"
            disabled={submitting}
            className="min-h-[44px] px-6 rounded-xl bg-[#0A192F] text-amber-400 text-sm font-semibold"
          >
            {submitting ? 'Submitting...' : 'Submit Ticket'}
          </button>
        </form>

        {tickets.length > 0 && (
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
            <h3 className="font-display text-sm font-bold text-[#0A192F]">Your Support Requests</h3>
            {tickets.map((t) => (
              <div key={t.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className="text-[#0A192F]">{t.subject}</span>
                  <span className="text-amber-600">{t.status}</span>
                </div>
                <p className="text-xs text-slate-600 mt-1">{t.message}</p>
              </div>
            ))}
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
    <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6 space-y-5">
      <div className="flex items-center gap-3.5">
        <BrandMark size="md" />
        <div className="min-w-0">
          <h2 className="font-display text-lg font-bold text-[#0A192F] break-words">Prime Study Academic Desk</h2>
          <p className="text-xs text-slate-500">Student Support &amp; Mentorship</p>
        </div>
      </div>
      <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
        <p className="text-xs sm:text-sm text-slate-600 leading-relaxed break-words">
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
    <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
      <div className="flex items-center gap-4">
        <BrandMark size="lg" />
        <div>
          <h2 className="font-display text-xl font-bold text-[#0A192F]">Prime Study</h2>
          <p className="text-xs text-amber-600 font-semibold">Dedicated Class 10th Board Excellence Program</p>
        </div>
      </div>
      <p className="text-sm text-slate-700 leading-relaxed">
        Prime Study is built exclusively for Class 10th students preparing for Board Examinations. Every student gets
        structured Live Classes, HD Recorded Video Lectures with progress resume, chapter-wise Notes, Daily Practice
        Problems (DPPs), Previous Year Questions (PYQs), timed Tests, Sample Papers, and Digital E-Books.
      </p>
    </div>
  </PageFrame>
);

export const SettingsPage: React.FC<{
  user: User;
  onBack: () => void;
  onOpenAdmin: () => void;
}> = ({ user, onBack, onOpenAdmin }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [notifPerm, setNotifPerm] = useState<string>(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );
  const [showInstallGuide, setShowInstallGuide] = useState(false);
  const [showApkGuide, setShowApkGuide] = useState(false);
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [zipError, setZipError] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const liveUrl = typeof window !== 'undefined' ? window.location.origin : '';
  const pwaBuilderUrl = `https://www.pwabuilder.com/reportcard?site=${encodeURIComponent(liveUrl)}`;

  const handleEnableNotifications = async () => {
    const res = await requestNotificationPermission();
    setNotifPerm(res);
  };

  const handleInstallClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (!accepted) setShowInstallGuide(true);
    } else {
      setShowInstallGuide((v) => !v);
    }
  };

  const handleDownloadApkPackage = async () => {
    setDownloadingZip(true);
    setZipError(null);
    setShowApkGuide(true);
    try {
      const token = getAuthToken();
      const res = await fetch('/api/export/android-project.zip', {
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error('Unable to export Android APK builder package.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'prime-study-android-apk-builder.zip';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      setZipError(err instanceof Error ? err.message : 'Download failed.');
    } finally {
      setDownloadingZip(false);
    }
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(liveUrl);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <PageFrame title="Settings" onBack={onBack}>
      <div className="space-y-4">
        {/* Branded Download App Section */}
        <section aria-labelledby="download-app-heading" className="bg-[#0A192F] text-white rounded-2xl border border-[#1B3358] p-4 sm:p-6 space-y-4">
          <div className="flex items-start gap-3.5">
            <BrandMark size="md" />
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-amber-400 tracking-wide">Prime Study · Class 10th</div>
              <h2 id="download-app-heading" className="font-display text-lg font-bold text-white">
                Download App
              </h2>
              <p className="text-xs text-slate-300 mt-1 leading-relaxed break-words">
                Download the Android APK builder package for Prime Study or install the app directly on your mobile device.
              </p>
            </div>
          </div>

          {zipError && (
            <div className="rounded-xl bg-red-500/20 border border-red-400/40 px-3.5 py-2.5 text-xs text-red-200 break-words">
              {zipError}
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5">
            <button
              type="button"
              disabled={downloadingZip}
              onClick={handleDownloadApkPackage}
              className="min-h-[46px] px-4 sm:px-5 rounded-xl bg-amber-400 text-[#0A192F] text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2.5 shadow-md hover:bg-amber-300 active:scale-[0.98] transition disabled:opacity-50"
            >
              <Download className="w-4 h-4 stroke-[2.5] shrink-0" />
              <span>{downloadingZip ? 'Preparing Download...' : 'Download Prime Study APK'}</span>
            </button>

            {!isInstalled && (
              <button
                type="button"
                onClick={handleInstallClick}
                className="min-h-[46px] px-4 rounded-xl bg-[#112240] border border-white/15 text-white text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 hover:bg-[#1B3358] transition"
              >
                <Smartphone className="w-4 h-4 text-amber-400 shrink-0" />
                <span>Install App on Phone</span>
              </button>
            )}
          </div>

          {showInstallGuide && !isInstalled && (
            <div className="rounded-xl bg-[#112240] border border-white/10 p-3.5 text-xs text-slate-200 space-y-1.5">
              <div className="font-semibold text-amber-400">
                {isIOS ? 'Install on iPhone / iPad Safari:' : 'Install on Android Chrome:'}
              </div>
              {isIOS ? (
                <p>1. Tap the Share button in Safari. 2. Scroll down and tap Add to Home Screen.</p>
              ) : (
                <p>1. Tap the Chrome 3-dot menu (⋮) in the top right. 2. Tap Install app or Add to Home screen.</p>
              )}
            </div>
          )}

          {showApkGuide && (
            <div className="rounded-xl bg-[#112240] border border-amber-400/30 p-4 text-xs text-slate-200 space-y-2.5">
              <div className="font-semibold text-amber-400 break-words">
                Downloaded prime-study-android-apk-builder.zip — How to get your .apk:
              </div>
              <p className="leading-relaxed break-words">
                This web server cannot compile native Gradle binaries directly. For a 1-minute signed{' '}
                <span className="font-mono text-white">.apk</span> without Android Studio, open PWABuilder with your
                app URL, or upload the downloaded ZIP to GitHub and run the included{' '}
                <span className="font-mono text-white">build-apk.yml</span> Action.
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <a
                  href={pwaBuilderUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[38px] px-3.5 rounded-lg bg-amber-400 text-[#0A192F] font-bold inline-flex items-center gap-1.5 hover:bg-amber-300"
                >
                  Open PWABuilder APK Generator
                </a>
                <button
                  type="button"
                  onClick={handleCopyUrl}
                  className="min-h-[38px] px-3.5 rounded-lg bg-white/10 text-white font-semibold inline-flex items-center gap-1.5 hover:bg-white/15"
                >
                  {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedUrl ? 'URL Copied' : 'Copy App URL'}</span>
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Notifications Permission */}
        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <Bell className="w-5 h-5 text-[#0A192F] shrink-0" />
            <div className="min-w-0">
              <div className="font-semibold text-sm text-[#0A192F]">Live Class &amp; Batch Notifications</div>
              <div className="text-xs text-slate-500">
                Status: {notifPerm === 'granted' ? 'Enabled' : notifPerm === 'denied' ? 'Blocked in browser' : 'Not enabled'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={handleEnableNotifications}
            className="min-h-[40px] px-4 rounded-xl bg-[#0A192F] text-amber-400 text-xs font-semibold shrink-0 self-start sm:self-auto"
          >
            {notifPerm === 'granted' ? 'Enabled' : 'Enable Alerts'}
          </button>
        </div>

        {/* Admin Panel Entry */}
        {user.role === 'admin' && (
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
      </div>
    </PageFrame>
  );
};

export const PrivacyPolicyPage: React.FC<{ onBack: () => void }> = ({ onBack }) => (
  <PageFrame title="Privacy Policy" onBack={onBack}>
    <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-3 text-sm text-slate-700 leading-relaxed">
      <h2 className="font-display text-lg font-bold text-[#0A192F]">Student Data &amp; Privacy</h2>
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
    <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-3 text-sm text-slate-700 leading-relaxed">
      <h2 className="font-display text-lg font-bold text-[#0A192F]">Terms of Learning Access</h2>
      <p>
        All Prime Study Class 10th lectures, PDFs, DPPs, PYQs, sample papers, and e-books are provided for personal
        academic preparation. Account sharing or unauthorized commercial redistribution of course material is prohibited.
      </p>
    </div>
  </PageFrame>
);
