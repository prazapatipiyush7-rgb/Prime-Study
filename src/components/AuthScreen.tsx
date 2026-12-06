import React, { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, KeyRound, Phone, ShieldCheck, User as UserIcon } from 'lucide-react';
import { apiRequest, setAuthToken } from '../lib/api';
import { saveAuthSessionToken } from '../lib/persistentSession';
import { User } from '../types';
import { BrandMark } from './BrandMark';

interface AuthScreenProps {
  sessionNotice?: string | null;
  onDismissNotice?: () => void;
  onAccountSuspended?: (message: string, mobile?: string) => void;
  onSuccess: (user: User, sessionToken?: string) => void;
}

type AuthTab = 'signup' | 'admin';

export const AuthScreen: React.FC<AuthScreenProps> = ({
  sessionNotice,
  onDismissNotice,
  onAccountSuspended,
  onSuccess,
}) => {
  const [tab, setTab] = useState<AuthTab>('signup');

  const [fullName, setFullName] = useState('');
  const [mobile, setMobile] = useState('');
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [sessionId, setSessionId] = useState('');

  const [adminBootstrap, setAdminBootstrap] = useState<{ hasAdmin: boolean; envPasscodeConfigured: boolean } | null>(
    null
  );
  const [adminPasscode, setAdminPasscode] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  useEffect(() => {
    if (tab === 'admin') {
      apiRequest<{ hasAdmin: boolean; envPasscodeConfigured: boolean }>('/api/admin/bootstrap-status')
        .then(setAdminBootstrap)
        .catch(() => {});
    }
  }, [tab]);

  const resetMessages = () => {
    setError(null);
    setInfoMsg(null);
  };

  const handleMobileChange = (raw: string) => {
    setMobile(raw.replace(/\D/g, ''));
    setOtpSent(false);
    setOtp('');
    setSessionId('');
  };

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    if (!/^\d{10}$/.test(mobile)) {
      setError('Please enter a valid 10-digit mobile number.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest<{ success: boolean; message: string; sessionId?: string }>(
        '/api/auth/request-otp',
        {
          method: 'POST',
          body: JSON.stringify({ mobile, purpose: 'signup' }),
        }
      );
      setOtpSent(true);
      setSessionId(res.sessionId || '');
      setInfoMsg(
        res.message ||
          'We are calling on your mobile number now. Please answer the automated voice call to hear the 6 digit code.'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to send OTP.';
      setError(msg);
      if (/suspended/i.test(msg)) {
        onAccountSuspended?.(msg, mobile);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyAndAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    if (!otpSent || !sessionId) {
      setError('Please request and receive your 6-digit OTP first.');
      return;
    }
    if (!/^\d{4,6}$/.test(otp)) {
      setError('Please enter the 6-digit OTP.');
      return;
    }

    setLoading(true);
    try {
      const res = await apiRequest<{ user: User; token: string; sessionToken?: string }>('/api/auth/signup', {
        method: 'POST',
        body: JSON.stringify({
          fullName: fullName.trim() || `Student ${mobile.slice(-4)}`,
          mobile,
          email: '',
          password: 'passwordless_student_auth',
          otp,
          sessionId,
        }),
      });
      setAuthToken(res.token);
      if (res.token) {
        await saveAuthSessionToken(res.token).catch(() => {});
      }
      onSuccess(res.user, res.sessionToken || res.user.activeSessionToken);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Verification failed.';
      setError(msg);
      if (/suspended/i.test(msg)) {
        onAccountSuspended?.(msg, mobile);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    setLoading(true);
    try {
      const res = await apiRequest<{ user: User; token: string }>('/api/admin/login', {
        method: 'POST',
        body: JSON.stringify({
          passcode: adminPasscode,
        }),
      });
      setAuthToken(res.token);
      if (res.token) {
        await saveAuthSessionToken(res.token).catch(() => {});
      }
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Admin authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  const switchTab = (next: AuthTab) => {
    setTab(next);
    setOtp('');
    setOtpSent(false);
    setSessionId('');
    resetMessages();
  };

  return (
    <div className="min-h-screen w-full max-w-[100vw] overflow-x-clip bg-[#0A192F] text-white flex flex-col lg:flex-row animate-fadeIn">
      {/* Left Hero Column */}
      <div className="w-full lg:w-5/12 bg-gradient-to-br from-[#061021] via-[#0A192F] to-[#112240] p-5 sm:p-10 lg:p-12 flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-white/10">
        <div className="min-w-0">
          <div className="flex items-center gap-3.5 min-w-0">
            <BrandMark size="md" />
            <div className="min-w-0">
              <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-white truncate">
                Prime Study
              </h1>
              <p className="text-xs text-amber-400 font-medium">Class 10th Board Preparation</p>
            </div>
          </div>

          <div className="mt-6 lg:mt-14 max-w-md">
            <h2 className="font-display text-2xl sm:text-4xl font-bold leading-tight text-white [text-wrap:balance] break-words">
              Built for Class 10th Board Mastery.
            </h2>
            <p className="mt-3 sm:mt-4 text-xs sm:text-base text-slate-300 leading-relaxed break-words">
              Live interactive classes, structured video lectures, daily practice problems (DPPs), previous year papers,
              and timed Board tests — synced seamlessly to your student account with instant mobile OTP verification.
            </p>
          </div>
        </div>

        <div className="mt-6 sm:mt-8 pt-5 sm:pt-6 border-t border-white/10 grid grid-cols-3 gap-2 sm:gap-4 text-left">
          <div className="min-w-0">
            <div className="font-display text-lg sm:text-xl font-bold text-amber-400 tabular-nums">10th</div>
            <div className="text-[11px] sm:text-xs text-slate-400 mt-0.5 truncate">Board Focus</div>
          </div>
          <div className="min-w-0">
            <div className="font-display text-lg sm:text-xl font-bold text-white tabular-nums">100%</div>
            <div className="text-[11px] sm:text-xs text-slate-400 mt-0.5 truncate">Passwordless OTP</div>
          </div>
          <div className="min-w-0">
            <div className="font-display text-lg sm:text-xl font-bold text-amber-400 tabular-nums">Live</div>
            <div className="text-[11px] sm:text-xs text-slate-400 mt-0.5 truncate">&amp; Recorded</div>
          </div>
        </div>
      </div>

      {/* Right Auth Form Column */}
      <div className="flex-1 min-w-0 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex items-center justify-center p-4 sm:p-10">
        <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-8 shadow-sm min-w-0 animate-slideUp">
          {/* Two Options / Tabs: Sign Up & Admin Portal */}
          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl mb-5 sm:mb-6">
            <button
              type="button"
              onClick={() => switchTab('signup')}
              className={`min-w-0 px-3 py-2.5 text-xs font-semibold rounded-lg transition-colors text-center leading-tight ${
                tab === 'signup' ? 'bg-[#0A192F] text-white shadow-sm' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Student Sign Up / Login
            </button>
            <button
              type="button"
              onClick={() => switchTab('admin')}
              className={`min-w-0 px-3 py-2.5 text-xs font-semibold rounded-lg transition-colors text-center leading-tight ${
                tab === 'admin' ? 'bg-[#0A192F] text-amber-400 shadow-sm' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Admin Portal
            </button>
          </div>

          {sessionNotice && (
            <div className="mb-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 px-3.5 py-3 text-xs font-semibold text-amber-900 dark:text-amber-200 flex items-start justify-between gap-2 break-words">
              <span>{sessionNotice}</span>
              {onDismissNotice && (
                <button
                  type="button"
                  onClick={onDismissNotice}
                  className="text-amber-700 dark:text-amber-300 hover:text-amber-950 font-bold shrink-0"
                  aria-label="Dismiss alert"
                >
                  ×
                </button>
              )}
            </div>
          )}
          {error && (
            <div className="mb-4 rounded-xl bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 px-3.5 py-3 text-xs font-medium text-red-700 dark:text-red-300 break-words">
              {error}
            </div>
          )}
          {infoMsg && (
            <div className="mb-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 px-3.5 py-3 text-xs font-medium text-emerald-800 dark:text-emerald-300 break-words">
              <div className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400 mt-0.5" />
                <span className="min-w-0">{infoMsg}</span>
              </div>
            </div>
          )}

          {/* STUDENT SIGN UP / LOGIN FORM (100% PASSWORDLESS OTP) */}
          {tab === 'signup' && (
            <form onSubmit={otpSent ? handleVerifyAndAuth : handleRequestOtp} className="space-y-4">
              <div>
                <h3 className="font-display text-xl font-bold text-[#0A192F] dark:text-white">Student Access</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Enter your mobile number to sign up or continue with your existing Prime Study account securely via OTP.
                </p>
              </div>

              {!otpSent && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Full Name (For New Students)</label>
                  <div className="relative">
                    <UserIcon className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Enter your full name (optional for existing users)"
                      className="w-full h-11 pl-10 pr-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-amber-400"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Mobile Number</label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    required
                    disabled={otpSent}
                    value={mobile}
                    onChange={(e) => handleMobileChange(e.target.value)}
                    placeholder="10-digit mobile number"
                    className="w-full h-11 pl-10 pr-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-amber-400 disabled:bg-slate-100 dark:disabled:bg-slate-800/60"
                  />
                </div>
              </div>

              {otpSent && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">Enter 6-Digit OTP</label>
                    <button
                      type="button"
                      onClick={() => {
                        setOtpSent(false);
                        setOtp('');
                        setSessionId('');
                        resetMessages();
                      }}
                      className="text-xs font-semibold text-[#0A192F] dark:text-amber-400 hover:underline"
                    >
                      Change Mobile Number
                    </button>
                  </div>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                    placeholder="Enter 6-digit OTP code"
                    className="w-full h-12 px-4 rounded-xl border border-amber-400 bg-amber-50/40 dark:bg-amber-950/30 text-slate-900 dark:text-white font-mono text-base tracking-widest text-center focus:outline-none focus:ring-2 focus:ring-amber-400"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={loading || mobile.length !== 10}
                className="w-full h-12 rounded-xl bg-[#0A192F] dark:bg-amber-400 text-white dark:text-[#0A192F] font-semibold text-sm flex items-center justify-center gap-2 hover:bg-[#112240] dark:hover:bg-amber-300 active:scale-[0.99] transition disabled:opacity-50"
              >
                <span>
                  {loading
                    ? 'Processing...'
                    : otpSent
                      ? 'Verify OTP & Continue'
                      : 'Send Mobile Verification OTP'}
                </span>
                <ArrowRight className="w-4 h-4 text-amber-400 dark:text-[#0A192F]" />
              </button>
            </form>
          )}

          {/* ADMIN PORTAL FORM */}
          {tab === 'admin' && (
            <form onSubmit={handleAdminSubmit} className="space-y-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#0A192F] text-amber-400 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-display text-lg font-bold text-[#0A192F] dark:text-white">Administrator Sign In</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Restricted access for Prime Study faculty &amp; administrators.</p>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Server Admin Passcode</label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    value={adminPasscode}
                    onChange={(e) => setAdminPasscode(e.target.value)}
                    placeholder="Enter ADMIN_PASSCODE"
                    className="w-full h-11 pl-10 pr-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-amber-400"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full h-12 rounded-xl bg-[#0A192F] dark:bg-amber-400 text-amber-400 dark:text-[#0A192F] font-semibold text-sm hover:bg-[#112240] dark:hover:bg-amber-300 transition disabled:opacity-50"
              >
                {loading ? 'Verifying...' : 'Access Admin Panel'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
