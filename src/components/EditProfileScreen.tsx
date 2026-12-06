import React, { useState } from 'react';
import { ArrowLeft, Camera, CheckCircle2, Lock, Mail, Phone, User as UserIcon } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { User } from '../types';
import { StudentAvatar } from './BrandMark';

interface EditProfileScreenProps {
  user: User;
  onBack: () => void;
  onSaved: (updated: User) => void;
}

export const EditProfileScreen: React.FC<EditProfileScreenProps> = ({ user, onBack, onSaved }) => {
  const [fullName, setFullName] = useState(user.fullName);
  const [avatarUrl, setAvatarUrl] = useState(user.avatarUrl || '');

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2.5 * 1024 * 1024) {
      setError('Please choose an image smaller than 2.5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setAvatarUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (!fullName.trim()) {
      setError('Full name is required.');
      return;
    }
    setSaving(true);
    try {
      const res = await apiRequest<{ user: User }>('/api/profile', {
        method: 'PUT',
        body: JSON.stringify({
          fullName: fullName.trim(),
          avatarUrl,
        }),
      });
      onSaved(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save changes.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen w-full max-w-[100vw] overflow-x-clip bg-slate-50 dark:bg-slate-950 pb-24">
      <header className="sticky top-0 z-30 bg-[#0A192F] text-white border-b border-white/10">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 h-14 flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center rounded-xl hover:bg-white/10 shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="font-display text-lg font-bold truncate">Edit Profile</h1>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 sm:px-6 pt-6">
        <form onSubmit={handleSave} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-7 space-y-5">
          {error && (
            <div className="rounded-xl bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 px-4 py-3 text-xs font-medium text-red-700 dark:text-red-300 break-words">
              {error}
            </div>
          )}
          {info && (
            <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 px-4 py-3 text-xs font-medium text-emerald-800 dark:text-emerald-300 space-y-2 break-words">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>{info}</span>
              </div>
            </div>
          )}

          {/* Avatar Picker */}
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-3.5 sm:gap-4">
            <StudentAvatar fullName={fullName || user.fullName} avatarUrl={avatarUrl} size="lg" />
            <div className="min-w-0">
              <label className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-[#0A192F] dark:bg-slate-800 text-white text-xs font-semibold cursor-pointer hover:bg-[#112240] dark:hover:bg-slate-700">
                <Camera className="w-4 h-4 text-amber-400 shrink-0" />
                <span>Change Profile Picture</span>
                <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleFileChange} className="hidden" />
              </label>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5">PNG, JPG or WEBP up to 2.5 MB</p>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Full Name</label>
            <div className="relative">
              <UserIcon className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full h-11 pl-10 pr-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-amber-400"
              />
            </div>
          </div>

          {/* Registered Mobile Number (Locked - Cannot Be Edited) */}
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Registered Mobile Number
              </label>
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                <Lock className="w-3 h-3 text-amber-500" />
                Locked
              </span>
            </div>
            <div className="relative">
              <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={user.role === 'admin' ? 'Admin (Owner)' : (user.mobile ? `+91 ${user.mobile}` : '')}
                readOnly
                disabled
                aria-readonly="true"
                className="w-full h-11 pl-10 pr-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 text-sm tabular-nums cursor-not-allowed select-none"
              />
              <Lock className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Your registered mobile number cannot be changed after account creation. Only your name and profile picture can be updated.
            </p>
          </div>

          {user.email && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Email Address (Read Only)</label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  value={user.email}
                  readOnly
                  disabled
                  aria-readonly="true"
                  className="w-full h-11 pl-10 pr-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 text-sm cursor-not-allowed"
                />
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={saving}
            className="w-full h-12 rounded-xl bg-[#0A192F] dark:bg-amber-400 text-amber-400 dark:text-[#0A192F] font-semibold text-sm hover:bg-[#112240] dark:hover:bg-amber-300 transition disabled:opacity-50"
          >
            {saving ? 'Saving Profile...' : 'Save Changes'}
          </button>
        </form>
      </main>
    </div>
  );
};
