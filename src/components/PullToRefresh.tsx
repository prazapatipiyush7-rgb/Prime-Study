import React, { useRef, useState } from 'react';
import { ArrowDown, Loader2 } from 'lucide-react';

interface PullToRefreshProps {
  onRefresh: () => Promise<void> | void;
  children: React.ReactNode;
  mode?: 'window' | 'container';
  className?: string;
}

const THRESHOLD = 68;
const MAX_PULL = 112;

export const PullToRefresh: React.FC<PullToRefreshProps> = ({
  onRefresh,
  children,
  mode = 'window',
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const startXRef = useRef<number | null>(null);
  const startYRef = useRef<number | null>(null);
  const pullingRef = useRef(false);

  const [pullDistance, setPullDistance] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const isAtTop = (): boolean => {
    if (mode === 'container' && containerRef.current) {
      return containerRef.current.scrollTop <= 2;
    }
    return typeof window !== 'undefined' ? window.scrollY <= 2 : true;
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (refreshing) return;
    if (e.touches.length !== 1) return;
    if (!isAtTop()) {
      startXRef.current = null;
      startYRef.current = null;
      pullingRef.current = false;
      return;
    }
    startXRef.current = e.touches[0].clientX;
    startYRef.current = e.touches[0].clientY;
    pullingRef.current = true;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!pullingRef.current || startYRef.current === null || refreshing) return;
    if (!isAtTop()) {
      pullingRef.current = false;
      setPullDistance(0);
      return;
    }
    const deltaY = e.touches[0].clientY - startYRef.current;
    const deltaX = startXRef.current !== null ? Math.abs(e.touches[0].clientX - startXRef.current) : 0;
    if (deltaX > 10 && deltaX > Math.abs(deltaY)) {
      pullingRef.current = false;
      setPullDistance(0);
      return;
    }
    if (deltaY > 6) {
      const damped = Math.min(MAX_PULL, Math.round(deltaY * 0.52));
      setPullDistance(damped);
    } else if (deltaY < 0) {
      setPullDistance(0);
    }
  };

  const finishPull = async () => {
    if (!pullingRef.current) return;
    pullingRef.current = false;
    startYRef.current = null;

    if (pullDistance >= THRESHOLD && !refreshing) {
      setRefreshing(true);
      setPullDistance(54);
      try {
        await onRefresh();
      } catch {
        // Parent handler manages errors
      } finally {
        setRefreshing(false);
        setPullDistance(0);
      }
    } else {
      setPullDistance(0);
    }
  };

  const readyToRelease = pullDistance >= THRESHOLD;
  const indicatorVisible = pullDistance > 8 || refreshing;

  return (
    <div
      ref={containerRef}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={finishPull}
      onTouchCancel={finishPull}
      className={`relative ${className}`}
    >
      <div
        aria-live="polite"
        style={{
          height: indicatorVisible ? `${refreshing ? 52 : pullDistance}px` : '0px',
          opacity: indicatorVisible ? 1 : 0,
        }}
        className="w-full overflow-hidden flex items-center justify-center transition-[height,opacity] duration-200 ease-out"
      >
        <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-sm text-xs font-semibold text-[#0A192F] dark:text-slate-100">
          {refreshing ? (
            <>
              <Loader2 className="w-3.5 h-3.5 text-amber-500 animate-spin shrink-0" />
              <span>Refreshing data...</span>
            </>
          ) : (
            <>
              <ArrowDown
                className={`w-3.5 h-3.5 text-amber-500 transition-transform duration-200 shrink-0 ${
                  readyToRelease ? 'rotate-180' : ''
                }`}
              />
              <span>{readyToRelease ? 'Release to refresh' : 'Pull down to refresh'}</span>
            </>
          )}
        </div>
      </div>

      {children}
    </div>
  );
};
