import React, { useState } from 'react';

export const PRIME_STUDY_LOGO_PATH = '/assets/aistudio/IMG_20261130_150159_fd398ca7.jpg';
export const DEFAULT_COURSE_TITLE = '10th Abhay Batch 2027';
export const DEFAULT_COURSE_BANNER = '/assets/aistudio/7275359_125_abhay_10th_banner_app_2026_cd7af1a2.png';

export const BrandMark: React.FC<{ size?: 'sm' | 'md' | 'lg' | 'splash'; className?: string }> = ({
  size = 'md',
  className = '',
}) => {
  const [imgError, setImgError] = useState(false);
  const dim =
    size === 'sm'
      ? 'w-10 h-10 rounded-xl'
      : size === 'lg'
        ? 'w-20 h-20 rounded-2xl'
        : size === 'splash'
          ? 'w-40 h-40 sm:w-44 sm:h-44 max-w-[176px] max-h-[176px] p-2.5 rounded-3xl shadow-2xl'
          : 'w-12 h-12 rounded-xl';

  if (imgError) {
    return (
      <div
        className={`${dim} bg-[#12151B] border border-amber-400/50 flex items-center justify-center shrink-0 ${className}`}
        aria-label="Prime Study logo"
      >
        <span className={`font-display font-bold text-amber-400 tracking-tight ${size === 'splash' ? 'text-4xl' : 'text-sm'}`}>
          PS
        </span>
      </div>
    );
  }

  return (
    <div
      className={`${dim} bg-[#12151B] border border-amber-400/40 overflow-hidden flex items-center justify-center shrink-0 ${className}`}
    >
      <img
        src={PRIME_STUDY_LOGO_PATH}
        alt="Prime Study Logo"
        referrerPolicy="no-referrer"
        onError={() => setImgError(true)}
        className="w-full h-full object-contain"
      />
    </div>
  );
};

export const StudentAvatar: React.FC<{
  fullName: string;
  avatarUrl?: string;
  size?: 'sm' | 'md' | 'lg';
}> = ({ fullName, avatarUrl, size = 'md' }) => {
  const [failed, setFailed] = useState(false);
  const dim =
    size === 'sm'
      ? 'w-9 h-9 text-xs'
      : size === 'lg'
        ? 'w-20 h-20 text-2xl'
        : 'w-12 h-12 text-base';

  const initials = fullName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || 'PS';

  if (avatarUrl && !failed) {
    return (
      <img
        src={avatarUrl}
        alt={fullName}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`${dim} rounded-full object-cover border-2 border-amber-400 shrink-0 bg-[#112240]`}
      />
    );
  }

  return (
    <div
      className={`${dim} rounded-full bg-[#0A192F] text-amber-400 border-2 border-amber-400 font-display font-bold flex items-center justify-center shrink-0`}
    >
      {initials}
    </div>
  );
};
