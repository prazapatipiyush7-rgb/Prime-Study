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

  const rows: Array<{ label: string; value: string }> = [
    { label: 'Full Name', value: user.fullName },
    { label: 'Mobile Number', value: `+91 ${user.mobile}` },
    ...(user.email ? [{ label: 'Email Address', value: user.email }] : []),
    { label: 'Class', value: user.className || '10th' },
    { label: 'Batch Name', value: user.batchName || 'ABHAY BATCH' },
    { label: 'Member Since', value: memberSince },
    { label: 'Student ID', value: user.studentCode },
  ];

  return (
    <div className="min-h-screen bg-slate-50 pb-24">
      <header className="sticky top-0 z-30 bg-[#0A192F] text-white border-b border-white/10">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between">
          <h1 className="font-display text-lg font-bold">Profile</h1>
          {user.role === 'admin' && (
            <button
              type="button"
              onClick={onOpenAdmin}
              className="px-3 py-1.5 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold flex items-center gap-1.5"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>Admin Panel</span>
            </button>
          )}
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 pt-6 space-y-6">
        {/* Profile Header: Circular photo + Full Name beside it + Mobile number below name */}
        <section className="bg-[#0A192F] text-white rounded-2xl p-5 sm:p-6 flex items-center gap-4 border border-[#1B3358]">
          <StudentAvatar fullName={user.fullName} avatarUrl={user.avatarUrl} size="lg" />
          <div className="min-w-0">
            <h2 className="font-display text-xl sm:text-2xl font-bold text-white truncate">{user.fullName}</h2>
            <div className="text-sm text-amber-400 font-medium tabular-nums mt-0.5">+91 {user.mobile}</div>
            <div className="text-xs text-slate-300 mt-1">
              Class {user.className} · {user.batchName}
            </div>
          </div>
        </section>

        {/* Learning Stats Strip */}
        <section className="grid grid-cols-3 gap-3">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 text-center">
            <div className="font-display text-xl font-bold text-[#0A192F] tabular-nums">
              {progress?.completedLectures ?? 0}
            </div>
            <div className="text-xs text-slate-500 mt-0.5">Lectures Done</div>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200 p-4 text-center">
            <div className="font-display text-xl font-bold text-[#0A192F] tabular-nums">
              {progress?.completedDpps ?? 0}
            </div>
            <div className="text-xs text-slate-500 mt-0.5">DPPs Solved</div>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200 p-4 text-center">
            <div className="font-display text-xl font-bold text-amber-600 tabular-nums">
              {progress?.avgScorePercent ?? 0}%
            </div>
            <div className="text-xs text-slate-500 mt-0.5">Test Average</div>
          </div>
        </section>

        {/* Account Details Card */}
        <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
            <h3 className="font-display text-base font-bold text-[#0A192F]">Account Details</h3>
            <Award className="w-4 h-4 text-amber-500" />
          </div>
          <div className="divide-y divide-slate-100">
            {rows.map((r) => (
              <div key={r.label} className="px-5 py-3.5 flex items-center justify-between gap-4">
                <span className="text-xs sm:text-sm text-slate-500">{r.label}</span>
                <span className="text-xs sm:text-sm font-semibold text-[#0A192F] text-right tabular-nums break-all">
                  {r.value}
                </span>
              </div>
            ))}
          </div>
          {/* EDIT DETAILS in RED at the bottom of Account Details */}
          <div className="px-5 py-4 border-t border-slate-100 bg-slate-50/70 flex justify-center">
            <button
              type="button"
              onClick={onEditDetails}
              className="min-h-[44px] px-6 py-2 text-sm font-extrabold tracking-wide text-red-600 hover:text-red-700 hover:bg-red-50 rounded-xl transition"
            >
              EDIT DETAILS
            </button>
          </div>
        </section>
      </main>
    </div>
  );
};
