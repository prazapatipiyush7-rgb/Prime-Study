import React, { useState } from 'react';
import { ArrowLeft, Camera, CheckCircle2, Mail, Phone, User as UserIcon } from 'lucide-react';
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
  const [email, setEmail] = useState(user.email || '');
  const [avatarUrl, setAvatarUrl] = useState(user.avatarUrl || '');
  const [newMobile, setNewMobile] = useState(user.mobile);
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [sessionId, setSessionId] = useState('');

  const [saving, setSaving] = useState(false);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const mobileChanged = newMobile.trim() !== user.mobile;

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

  const handleRequestMobileOtp = async () => {
    setError(null);
    setInfo(null);
    setSendingOtp(true);
    try {
      const res = await apiRequest<{ message: string; sessionId?: string }>('/api/auth/request-otp', {
        method: 'POST',
        body: JSON.stringify({ mobile: newMobile, purpose: 'change_mobile' }),
      });
      setOtpSent(true);
      setSessionId(res.sessionId || '');
      setInfo(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send OTP.');
    } finally {
      setSendingOtp(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (mobileChanged && !otpSent) {
      setError('Please verify your new mobile number via OTP before saving.');
      return;
    }
    setSaving(true);
    try {
      const res = await apiRequest<{ user: User }>('/api/profile', {
        method: 'PUT',
        body: JSON.stringify({
          fullName,
          email,
          avatarUrl,
          ...(mobileChanged ? { newMobile, otp, sessionId } : {}),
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

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Email Address</label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Enter email address"
                className="w-full h-11 pl-10 pr-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-amber-400"
              />
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Mobile Number (OTP verification required if changed)
            </label>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  required
                  value={newMobile}
                  onChange={(e) => {
                    setNewMobile(e.target.value.replace(/\D/g, ''));
                    setOtpSent(false);
                    setSessionId('');
                    setOtp('');
                  }}
                  className="w-full h-11 pl-10 pr-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-400"
                />
              </div>
              {mobileChanged && (
                <button
                  type="button"
                  disabled={sendingOtp || newMobile.length !== 10}
                  onClick={handleRequestMobileOtp}
                  className="min-h-[44px] px-4 rounded-xl border border-[#0A192F] dark:border-amber-400 text-[#0A192F] dark:text-amber-400 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 disabled:opacity-50"
                >
                  {sendingOtp ? 'Sending...' : otpSent ? 'Resend OTP' : 'Verify via OTP'}
                </button>
              )}
            </div>

            {mobileChanged && otpSent && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Enter 6-Digit Mobile Change OTP</label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                  placeholder="6-digit OTP"
                  className="w-full h-11 px-4 rounded-xl border border-amber-400 bg-amber-50/40 dark:bg-amber-950/30 text-slate-900 dark:text-white font-mono text-sm tracking-widest"
                />
              </div>
            )}
          </div>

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
