import React, { useState } from 'react';

export const ABHAY_LOGO_PATH = '/src/assets/images/abhay_batch_logo_1795701898777.jpg';
export const ABHAY_BANNER_PATH = '/src/assets/images/abhay_course_banner_1795701899615.jpg';

export const BrandMark: React.FC<{ size?: 'sm' | 'md' | 'lg'; className?: string }> = ({
  size = 'md',
  className = '',
}) => {
  const [imgError, setImgError] = useState(false);
  const dim =
    size === 'sm' ? 'w-9 h-9 rounded-xl' : size === 'lg' ? 'w-16 h-16 rounded-2xl' : 'w-11 h-11 rounded-xl';

  if (imgError) {
    return (
      <div
        className={`${dim} bg-[#0A192F] border border-amber-400/50 flex items-center justify-center shrink-0 ${className}`}
        aria-label="ABHAY BATCH logo"
      >
        <svg viewBox="0 0 64 64" className="w-7 h-7">
          <path
            d="M32 6L52 14V31C52 44 43 54 32 58C21 54 12 44 12 31V14L32 6Z"
            fill="#112240"
            stroke="#F59E0B"
            strokeWidth="3"
          />
          <path d="M20 30C25 30 29 33 31 36V48C28 45 24 43 20 43V30Z" fill="#FFFFFF" />
          <path d="M44 30C39 30 35 33 33 36V48C36 45 40 43 44 43V30Z" fill="#F59E0B" />
        </svg>
      </div>
    );
  }

  return (
    <img
      src={ABHAY_LOGO_PATH}
      alt="ABHAY BATCH Logo"
      referrerPolicy="no-referrer"
      onError={() => setImgError(true)}
      className={`${dim} object-cover border border-amber-400/40 shrink-0 ${className}`}
    />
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
    .join('') || 'AB';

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
