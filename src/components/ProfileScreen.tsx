import React from 'react';
import { Award, ShieldCheck } from 'lucide-react';
import { ProgressSummary, User } from '../types';
import { StudentAvatar } from './BrandMark';

interface ProfileScreenProps {
  user: User;
  progress: ProgressSummary | null;
  onEditDetails: () => void;
  onOpenAdmin: () => void;
}

export const ProfileScreen: React.FC<ProfileScreenProps> = ({
  user,
  progress,
  onEditDetails,
  onOpenAdmin,
}) => {
  const memberSince = new Date(user.createdAt).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  const displayBatchName =
    !user.batchName || /^prime\s*study$/i.test(user.batchName.trim()) ? 'Abhay Batch' : user.batchName;

  const rows: Array<{ label: string; value: string }> = [
    { label: 'Full Name', value: user.fullName },
    { label: 'Mobile Number', value: user.role === 'admin' ? 'Admin (Owner)' : `+91 ${user.mobile}` },
    ...(user.email ? [{ label: 'Email Address', value: user.email }] : []),
    { label: 'Class', value: user.className || '10th' },
    { label: 'Batch Name', value: displayBatchName },
    { label: 'Member Since', value: memberSince },
    { label: 'Student ID', value: user.studentCode },
  ];

  return (
    <div className="min-h-screen w-full max-w-[100vw] overflow-x-clip bg-slate-50 dark:bg-slate-950 pb-24">
      <header className="sticky top-0 z-30 bg-[#0A192F] text-white border-b border-white/10">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-2">
          <h1 className="font-display text-lg font-bold truncate">Profile</h1>
          {user.role === 'admin' && (
            <button
              type="button"
              onClick={onOpenAdmin}
              className="px-3 py-1.5 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold flex items-center gap-1.5 shrink-0"
            >
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>Admin Panel</span>
            </button>
          )}
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 pt-6 space-y-6">
        {/* Profile Header: Circular photo + Full Name beside it + Mobile number below name */}
        <section className="bg-[#0A192F] text-white rounded-2xl p-4 sm:p-6 flex items-center gap-3.5 sm:gap-4 border border-[#1B3358]">
          <StudentAvatar fullName={user.fullName} avatarUrl={user.avatarUrl} size="lg" />
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-lg sm:text-2xl font-bold text-white truncate">{user.fullName}</h2>
            <div className="text-sm text-amber-400 font-medium tabular-nums mt-0.5 truncate">
              {user.role === 'admin' ? 'Admin (Owner)' : `+91 ${user.mobile}`}
            </div>
            <div className="text-xs text-slate-300 mt-1 truncate">
              Class {user.className || '10th'} · {displayBatchName}
            </div>
          </div>
        </section>

        {/* Learning Stats Strip */}
        <section className="grid grid-cols-3 gap-2 sm:gap-3">
          <div className="min-w-0 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-3 sm:p-4 text-center">
            <div className="font-display text-lg sm:text-xl font-bold text-[#0A192F] dark:text-white tabular-nums truncate">
              {progress?.completedLectures ?? 0}
            </div>
            <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5 break-words leading-tight">Lectures Done</div>
          </div>
          <div className="min-w-0 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-3 sm:p-4 text-center">
            <div className="font-display text-lg sm:text-xl font-bold text-[#0A192F] dark:text-white tabular-nums truncate">
              {progress?.completedDpps ?? 0}
            </div>
            <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5 break-words leading-tight">DPPs Solved</div>
          </div>
          <div className="min-w-0 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-3 sm:p-4 text-center">
            <div className="font-display text-lg sm:text-xl font-bold text-amber-600 dark:text-amber-400 tabular-nums truncate">
              {progress?.avgScorePercent ?? 0}%
            </div>
            <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5 break-words leading-tight">Test Average</div>
          </div>
        </section>

        {/* Account Details Card */}
        <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-4 sm:px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
            <h3 className="font-display text-base font-bold text-[#0A192F] dark:text-white truncate">Account Details</h3>
            <Award className="w-4 h-4 text-amber-500 shrink-0" />
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {rows.map((r) => (
              <div key={r.label} className="px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 sm:gap-4">
                <span className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 shrink-0">{r.label}</span>
                <span className="text-xs sm:text-sm font-semibold text-[#0A192F] dark:text-white text-right tabular-nums break-all min-w-0">
                  {r.value}
                </span>
              </div>
            ))}
          </div>
          {/* EDIT DETAILS in RED at the bottom of Account Details */}
          <div className="px-4 sm:px-5 py-4 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 flex justify-center">
            <button
              type="button"
              onClick={onEditDetails}
              className="min-h-[44px] px-6 py-2 text-sm font-extrabold tracking-wide text-red-600 dark:text-red-400 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-xl transition"
            >
              EDIT DETAILS
            </button>
          </div>
        </section>
      </main>
    </div>
  );
};
