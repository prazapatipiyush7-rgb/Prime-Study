import React, { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, KeyRound, Lock, Phone, ShieldCheck, User as UserIcon, Mail } from 'lucide-react';
import { apiRequest, setAuthToken } from '../lib/api';
import { User } from '../types';
import { BrandMark } from './BrandMark';

interface AuthScreenProps {
  onSuccess: (user: User) => void;
}

type AuthTab = 'login' | 'signup' | 'forgot' | 'admin';

export const AuthScreen: React.FC<AuthScreenProps> = ({ onSuccess }) => {
  const [tab, setTab] = useState<AuthTab>('login');
  const [loginMode, setLoginMode] = useState<'password' | 'otp'>('password');

  const [fullName, setFullName] = useState('');
  const [mobile, setMobile] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [previewOtp, setPreviewOtp] = useState<string | null>(null);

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

  const handleRequestOtp = async (purpose: 'signup' | 'login' | 'reset') => {
    resetMessages();
    setLoading(true);
    try {
      const res = await apiRequest<{ success: boolean; message: string; previewOtp?: string }>(
        '/api/auth/request-otp',
        {
          method: 'POST',
          body: JSON.stringify({ mobile, purpose }),
        }
      );
      setOtpSent(true);
      setInfoMsg(res.message);
      setPreviewOtp(res.previewOtp || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send OTP.');
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    setLoading(true);
    try {
      const res = await apiRequest<{ user: User; token: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          mobile,
          mode: loginMode,
          password: loginMode === 'password' ? password : '',
          otp: loginMode === 'otp' ? otp : '',
        }),
      });
      setAuthToken(res.token);
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    if (!otpSent) {
      await handleRequestOtp('signup');
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest<{ user: User; token: string }>('/api/auth/signup', {
        method: 'POST',
        body: JSON.stringify({ fullName, mobile, email, password, otp }),
      });
      setAuthToken(res.token);
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Signup failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    if (!otpSent) {
      await handleRequestOtp('reset');
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest<{ success: boolean; message: string }>('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ mobile, otp, newPassword: password }),
      });
      setInfoMsg(res.message);
      setTab('login');
      setOtp('');
      setOtpSent(false);
      setPreviewOtp(null);
      setPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password reset failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    setLoading(true);
    try {
      const shouldClaim = adminBootstrap && !adminBootstrap.hasAdmin && !adminBootstrap.envPasscodeConfigured;
      const endpoint = shouldClaim ? '/api/admin/claim' : '/api/admin/login';
      const res = await apiRequest<{ user: User; token: string }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({
          fullName: fullName || 'ABHAY Administrator',
          mobile,
          password,
          passcode: adminPasscode,
        }),
      });
      setAuthToken(res.token);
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
    setPreviewOtp(null);
    resetMessages();
  };

  return (
    <div className="min-h-screen w-full max-w-[100vw] overflow-x-clip bg-[#0A192F] text-white flex flex-col lg:flex-row">
      {/* Left Hero Column */}
      <div className="w-full lg:w-5/12 bg-gradient-to-br from-[#061021] via-[#0A192F] to-[#112240] p-5 sm:p-10 lg:p-12 flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-white/10">
        <div className="min-w-0">
          <div className="flex items-center gap-3.5 min-w-0">
            <BrandMark size="md" />
            <div className="min-w-0">
              <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-white truncate">
                ABHAY BATCH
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
              and timed Board tests — synced seamlessly to your student account.
            </p>
          </div>
        </div>

        <div className="mt-6 sm:mt-8 pt-5 sm:pt-6 border-t border-white/10 grid grid-cols-3 gap-2 sm:gap-4 text-left">
          <div className="min-w-0">
            <div className="font-display text-lg sm:text-xl font-bold text-amber-400 tabular-nums">10th</div>
            <div className="text-[11px] sm:text-xs text-slate-400 mt-0.5 truncate">Board Focus</div>
          </div>
          <div className="min-w-0">
            <div className="font-display text-lg sm:text-xl font-bold text-white tabular-nums">10+</div>
            <div className="text-[11px] sm:text-xs text-slate-400 mt-0.5 truncate">Study Modules</div>
          </div>
          <div className="min-w-0">
            <div className="font-display text-lg sm:text-xl font-bold text-amber-400 tabular-nums">Live</div>
            <div className="text-[11px] sm:text-xs text-slate-400 mt-0.5 truncate">&amp; Recorded</div>
          </div>
        </div>
      </div>

      {/* Right Auth Form Column */}
      <div className="flex-1 min-w-0 bg-slate-50 text-slate-900 flex items-center justify-center p-4 sm:p-10">
        <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 p-4 sm:p-8 shadow-sm min-w-0">
          {/* Mode Tabs */}
          <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-xl mb-5 sm:mb-6">
            <button
              type="button"
              onClick={() => switchTab('login')}
              className={`min-w-0 px-1.5 py-2 text-[11px] sm:text-xs font-semibold rounded-lg transition-colors text-center leading-tight ${
                tab === 'login' ? 'bg-[#0A192F] text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Student Login
            </button>
            <button
              type="button"
              onClick={() => switchTab('signup')}
              className={`min-w-0 px-1.5 py-2 text-[11px] sm:text-xs font-semibold rounded-lg transition-colors text-center leading-tight ${
                tab === 'signup' ? 'bg-[#0A192F] text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              New Student
            </button>
            <button
              type="button"
              onClick={() => switchTab('admin')}
              className={`min-w-0 px-1.5 py-2 text-[11px] sm:text-xs font-semibold rounded-lg transition-colors text-center leading-tight ${
                tab === 'admin' ? 'bg-[#0A192F] text-amber-400 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Admin Portal
            </button>
          </div>

          {error && (
            <div className="mb-4 rounded-xl bg-red-50 border border-red-200 px-3.5 py-3 text-xs font-medium text-red-700 break-words">
              {error}
            </div>
          )}
          {infoMsg && (
            <div className="mb-4 rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-3 text-xs font-medium text-emerald-800 break-words">
              <div className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 mt-0.5" />
                <span className="min-w-0">{infoMsg}</span>
              </div>
              {previewOtp && (
                <div className="mt-2 pt-2 border-t border-emerald-200 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-emerald-700">Verification OTP Code:</span>
                  <button
                    type="button"
                    onClick={() => setOtp(previewOtp)}
                    className="font-mono font-bold text-xs sm:text-sm text-[#0A192F] bg-amber-300/60 px-2.5 py-1 rounded-md hover:bg-amber-300"
                  >
                    {previewOtp} (Tap to fill)
                  </button>
                </div>
              )}
            </div>
          )}

          {/* LOGIN FORM */}
          {tab === 'login' && (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <h3 className="font-display text-xl font-bold text-[#0A192F]">Welcome back</h3>
                <p className="text-xs text-slate-500 mt-1">Sign in with your registered Class 10th mobile number.</p>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setLoginMode('password');
                    setOtpSent(false);
                    resetMessages();
                  }}
                  className={`px-3 py-1.5 rounded-lg font-medium border ${
                    loginMode === 'password'
                      ? 'border-[#0A192F] bg-[#0A192F]/5 text-[#0A192F]'
                      : 'border-slate-200 text-slate-600'
                  }`}
                >
                  Use Password
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLoginMode('otp');
                    resetMessages();
                  }}
                  className={`px-3 py-1.5 rounded-lg font-medium border ${
                    loginMode === 'otp'
                      ? 'border-[#0A192F] bg-[#0A192F]/5 text-[#0A192F]'
                      : 'border-slate-200 text-slate-600'
                  }`}
                >
                  Use Mobile OTP
                </button>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Mobile Number</label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    required
                    value={mobile}
                    onChange={(e) => setMobile(e.target.value.replace(/\D/g, ''))}
                    placeholder="10-digit mobile number"
                    className="w-full h-11 pl-10 pr-4 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400 focus:border-[#0A192F]"
                  />
                </div>
              </div>

              {loginMode === 'password' ? (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-semibold text-slate-700">Password</label>
                    <button
                      type="button"
                      onClick={() => switchTab('forgot')}
                      className="text-xs font-semibold text-[#0A192F] hover:text-amber-600"
                    >
                      Forgot Password?
                    </button>
                  </div>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full h-11 pl-10 pr-4 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400 focus:border-[#0A192F]"
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={loading || mobile.length !== 10}
                      onClick={() => handleRequestOtp('login')}
                      className="w-full h-11 rounded-xl border border-[#0A192F] text-[#0A192F] text-xs font-semibold hover:bg-slate-100 disabled:opacity-50"
                    >
                      {otpSent ? 'Resend Login OTP' : 'Send 6-Digit Login OTP'}
                    </button>
                  </div>
                  {otpSent && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">Enter 6-Digit OTP</label>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        required
                        value={otp}
                        onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                        placeholder="6-digit OTP"
                        className="w-full h-11 px-4 rounded-xl border border-slate-200 font-mono text-sm tracking-widest focus:outline-none focus:ring-2 focus:ring-amber-400"
                      />
                    </div>
                  )}
                </div>
              )}

              <button
                type="submit"
                disabled={loading || (loginMode === 'otp' && !otpSent)}
                className="w-full h-12 rounded-xl bg-[#0A192F] text-white font-semibold text-sm flex items-center justify-center gap-2 hover:bg-[#112240] active:scale-[0.99] transition disabled:opacity-50"
              >
                <span>{loading ? 'Signing in...' : 'Sign In to ABHAY BATCH'}</span>
                <ArrowRight className="w-4 h-4 text-amber-400" />
              </button>
            </form>
          )}

          {/* SIGNUP FORM */}
          {tab === 'signup' && (
            <form onSubmit={handleSignup} className="space-y-3.5">
              <div>
                <h3 className="font-display text-xl font-bold text-[#0A192F]">Create Student Account</h3>
                <p className="text-xs text-slate-500 mt-1">Register for Class 10th ABHAY BATCH with OTP verification.</p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name</label>
                <div className="relative">
                  <UserIcon className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Enter your full name"
                    className="w-full h-11 pl-10 pr-4 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Mobile Number</label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    required
                    value={mobile}
                    onChange={(e) => setMobile(e.target.value.replace(/\D/g, ''))}
                    placeholder="10-digit mobile number"
                    className="w-full h-11 pl-10 pr-4 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Email Address (Optional)</label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Enter email address"
                    className="w-full h-11 pl-10 pr-4 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Create Password</label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    minLength={6}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full h-11 pl-10 pr-4 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400"
                  />
                </div>
              </div>

              {otpSent && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Verify Mobile OTP</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                    placeholder="Enter 6-digit OTP"
                    className="w-full h-11 px-4 rounded-xl border border-amber-400 bg-amber-50/40 font-mono text-sm tracking-widest focus:outline-none focus:ring-2 focus:ring-amber-400"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full h-12 rounded-xl bg-[#0A192F] text-white font-semibold text-sm flex items-center justify-center gap-2 hover:bg-[#112240] active:scale-[0.99] transition disabled:opacity-50"
              >
                <span>{loading ? 'Please wait...' : otpSent ? 'Verify OTP & Register' : 'Send OTP to Verify Mobile'}</span>
                <ArrowRight className="w-4 h-4 text-amber-400" />
              </button>
            </form>
          )}

          {/* FORGOT PASSWORD FORM */}
          {tab === 'forgot' && (
            <form onSubmit={handleResetPassword} className="space-y-4">
              <div>
                <h3 className="font-display text-xl font-bold text-[#0A192F]">Reset Password</h3>
                <p className="text-xs text-slate-500 mt-1">Verify your registered mobile number via OTP to set a new password.</p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Registered Mobile Number</label>
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  required
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value.replace(/\D/g, ''))}
                  placeholder="10-digit mobile number"
                  className="w-full h-11 px-4 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400"
                />
              </div>

              {otpSent && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">6-Digit OTP</label>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      value={otp}
                      onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                      placeholder="Enter 6-digit OTP"
                      className="w-full h-11 px-4 rounded-xl border border-slate-200 font-mono text-sm tracking-widest"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">New Password</label>
                    <input
                      type="password"
                      minLength={6}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Minimum 6 characters"
                      className="w-full h-11 px-4 rounded-xl border border-slate-200 text-sm"
                    />
                  </div>
                </>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full h-12 rounded-xl bg-[#0A192F] text-white font-semibold text-sm hover:bg-[#112240] transition disabled:opacity-50"
              >
                {loading ? 'Processing...' : otpSent ? 'Verify OTP & Update Password' : 'Send Recovery OTP'}
              </button>

              <button
                type="button"
                onClick={() => switchTab('login')}
                className="w-full text-xs font-semibold text-slate-600 hover:text-[#0A192F] py-1"
              >
                Back to Student Login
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
                  <h3 className="font-display text-lg font-bold text-[#0A192F]">
                    {adminBootstrap && !adminBootstrap.hasAdmin && !adminBootstrap.envPasscodeConfigured
                      ? 'First-Run Admin Setup'
                      : 'Administrator Sign In'}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {adminBootstrap && !adminBootstrap.hasAdmin && !adminBootstrap.envPasscodeConfigured
                      ? 'No admin account exists yet. Claim the primary ABHAY BATCH administrator role.'
                      : 'Restricted access for ABHAY BATCH faculty & administrators.'}
                  </p>
                </div>
              </div>

              {adminBootstrap && !adminBootstrap.hasAdmin && !adminBootstrap.envPasscodeConfigured && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Admin Full Name</label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Enter administrator full name"
                    className="w-full h-11 px-4 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
              )}

              {adminBootstrap?.envPasscodeConfigured ? (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Server Admin Passcode</label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="password"
                      required
                      value={adminPasscode}
                      onChange={(e) => setAdminPasscode(e.target.value)}
                      placeholder="Enter ADMIN_PASSCODE"
                      className="w-full h-11 pl-10 pr-4 rounded-xl border border-slate-200 text-sm"
                    />
                  </div>
                </div>
              ) : (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Admin Mobile Number</label>
                    <input
                      type="tel"
                      inputMode="numeric"
                      maxLength={10}
                      required
                      value={mobile}
                      onChange={(e) => setMobile(e.target.value.replace(/\D/g, ''))}
                      placeholder="10-digit mobile number"
                      className="w-full h-11 px-4 rounded-xl border border-slate-200 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Admin Password</label>
                    <input
                      type="password"
                      minLength={6}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Minimum 6 characters"
                      className="w-full h-11 px-4 rounded-xl border border-slate-200 text-sm"
                    />
                  </div>
                </>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full h-12 rounded-xl bg-[#0A192F] text-amber-400 font-semibold text-sm hover:bg-[#112240] transition disabled:opacity-50"
              >
                {loading
                  ? 'Verifying...'
                  : adminBootstrap && !adminBootstrap.hasAdmin && !adminBootstrap.envPasscodeConfigured
                    ? 'Claim Admin Account & Enter Panel'
                    : 'Access Admin Panel'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
