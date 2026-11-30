import React, { useEffect, useState } from 'react';
import { AlertCircle, ArrowRight, KeyRound, Loader2, Lock, ShieldCheck, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { User } from '../types';
import { BrandMark } from './BrandMark';

interface AccessKeyModalProps {
  open: boolean;
  onClose: () => void;
  onUnlocked: (user: User) => void;
}

export const AccessKeyModal: React.FC<AccessKeyModalProps> = ({ open, onClose, onUnlocked }) => {
  const [accessKey, setAccessKey] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setError(null);
      setAccessKey('');
    }
  }, [open]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = accessKey.trim();
    if (!trimmed) {
      setError('Please enter your Access Key.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ success: boolean; user: User; message?: string }>('/api/batch/unlock', {
        method: 'POST',
        body: JSON.stringify({ accessKey: trimmed }),
      });
      onUnlocked(res.user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid Access Key. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="access-key-modal-title"
    >
      <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden">
        <div className="bg-gradient-to-br from-[#0A192F] via-[#112240] to-[#0A192F] text-white p-5 flex items-start justify-between gap-3 border-b border-white/10">
          <div className="flex items-center gap-3 min-w-0">
            <BrandMark size="sm" />
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold text-amber-400 uppercase tracking-wider">
                <Lock className="w-3.5 h-3.5" />
                <span>Batch Purchase Required</span>
              </div>
              <h2 id="access-key-modal-title" className="font-display text-lg font-bold text-white truncate mt-0.5">
                Unlock Prime Study
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close access key popup"
            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-slate-300 hover:text-white hover:bg-white/10 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 sm:p-6 space-y-4">
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <p className="text-xs text-slate-700 leading-relaxed">
              Enter your Prime Study batch Access Key to permanently unlock all Lectures, Live Classes, Notes, DPPs,
              Tests, and E-Books across all your devices.
            </p>
          </div>

          {error && (
            <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 flex items-start gap-2 text-xs font-medium text-red-700">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span className="min-w-0 break-words">{error}</span>
            </div>
          )}

          <div>
            <label htmlFor="batch-access-key-input" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Access Key
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                id="batch-access-key-input"
                type="text"
                autoFocus
                autoComplete="off"
                value={accessKey}
                onChange={(e) => setAccessKey(e.target.value)}
                placeholder="Enter your Access Key"
                className="w-full h-11 pl-10 pr-4 rounded-xl border border-slate-300 text-sm font-mono tracking-wide text-[#0A192F] focus:outline-none focus:ring-2 focus:ring-amber-400 focus:border-amber-400"
              />
            </div>
          </div>

          <div className="flex items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading || !accessKey.trim()}
              className="flex-1 min-h-[44px] px-5 rounded-xl bg-[#0A192F] text-amber-400 font-bold text-sm flex items-center justify-center gap-2 hover:bg-[#112240] transition disabled:opacity-50"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>Verifying Key...</span>
                </>
              ) : (
                <>
                  <span>Unlock Batch</span>
                  <ArrowRight className="w-4 h-4 shrink-0" />
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
