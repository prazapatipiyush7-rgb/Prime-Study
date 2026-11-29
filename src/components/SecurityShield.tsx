import React, { useEffect, useState } from 'react';
import { ShieldAlert } from 'lucide-react';

interface SecurityShieldProps {
  children: React.ReactNode;
}

export const SecurityShield: React.FC<SecurityShieldProps> = ({ children }) => {
  const [isSecurelyBlocked, setIsSecurelyBlocked] = useState(false);

  useEffect(() => {
    // 1. Prevent right-click context menu
    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };

    // 2. Prevent copy, cut, paste, and text drag
    const handleCopyCutPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return;
      }
      e.preventDefault();
    };

    const handleDragStart = (e: DragEvent) => {
      e.preventDefault();
    };

    // 3. Block screenshot and developer tool keyboard shortcuts
    const handleKeyDown = (e: KeyboardEvent) => {
      const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0;
      const ctrlOrCmd = isMac ? e.metaKey : e.ctrlKey;

      if (e.key === 'PrintScreen') {
        e.preventDefault();
        setIsSecurelyBlocked(true);
        setTimeout(() => setIsSecurelyBlocked(false), 2000);
        return;
      }

      if (
        e.key === 'F12' ||
        (ctrlOrCmd && e.shiftKey && ['I', 'J', 'C', 'S'].includes(e.key.toUpperCase())) ||
        (ctrlOrCmd && ['U', 'S', 'P'].includes(e.key.toUpperCase()))
      ) {
        e.preventDefault();
        return;
      }
    };

    // 4. Robust Visibility & Focus Reset Logic (prevents stuck overlay)
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        setIsSecurelyBlocked(true);
        pauseAllMedia();
      } else if (document.visibilityState === 'visible') {
        setIsSecurelyBlocked(false);
      }
    };

    const handleWindowFocus = () => {
      if (document.visibilityState === 'visible' || document.hasFocus()) {
        setIsSecurelyBlocked(false);
      }
    };

    const handlePageShow = () => {
      setIsSecurelyBlocked(false);
    };

    const pauseAllMedia = () => {
      const mediaElements = document.querySelectorAll('video, audio');
      mediaElements.forEach((el) => {
        try {
          (el as HTMLMediaElement).pause();
        } catch {
          // ignore
        }
      });
    };

    // 5. Intercept screen capture API (getDisplayMedia)
    if (navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function') {
      navigator.mediaDevices.getDisplayMedia = async () => {
        setIsSecurelyBlocked(true);
        pauseAllMedia();
        throw new Error('Screen sharing and recording of this protected educational app is prohibited by DRM policy.');
      };
    }

    window.addEventListener('contextmenu', handleContextMenu);
    document.addEventListener('copy', handleCopyCutPaste);
    document.addEventListener('cut', handleCopyCutPaste);
    document.addEventListener('paste', handleCopyCutPaste);
    document.addEventListener('dragstart', handleDragStart);
    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleWindowFocus);
    window.addEventListener('pageshow', handlePageShow);

    return () => {
      window.removeEventListener('contextmenu', handleContextMenu);
      document.removeEventListener('copy', handleCopyCutPaste);
      document.removeEventListener('cut', handleCopyCutPaste);
      document.removeEventListener('paste', handleCopyCutPaste);
      document.removeEventListener('dragstart', handleDragStart);
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleWindowFocus);
      window.removeEventListener('pageshow', handlePageShow);
    };
  }, []);

  const dismissOverlay = () => {
    if (document.visibilityState === 'visible' || document.hasFocus()) {
      setIsSecurelyBlocked(false);
    }
  };

  return (
    <div className="relative w-full h-full min-h-screen select-none">
      {children}

      {/* Security Overlay with auto-dismiss on tap/click when active */}
      {isSecurelyBlocked && (
        <div
          onClick={dismissOverlay}
          onTouchStart={dismissOverlay}
          className="fixed inset-0 z-[99999] bg-[#061021] text-white flex flex-col items-center justify-center p-6 text-center select-none backdrop-blur-2xl cursor-pointer"
        >
          <div className="w-16 h-16 rounded-2xl bg-amber-400/10 border border-amber-400/30 flex items-center justify-center text-amber-400 mb-4 animate-pulse">
            <ShieldAlert className="w-8 h-8" />
          </div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-white mb-2">
            Protected Educational Content
          </h2>
          <p className="text-sm text-slate-300 max-w-sm leading-relaxed">
            Screen capture, recording, and multi-window projection are strictly prohibited by ABHAY BATCH DRM policy.
          </p>
          <div className="mt-6 px-4 py-2.5 rounded-xl bg-white/10 border border-white/20 text-xs text-amber-400 font-semibold shadow-md">
            Tap anywhere or return to the app window to continue.
          </div>
        </div>
      )}
    </div>
  );
};
