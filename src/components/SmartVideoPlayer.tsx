import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  AlertCircle,
  ExternalLink,
  Film,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { loadLocalVideoObjectUrl } from '../lib/idbVideoStore';
import { resolveVideoSource } from '../lib/videoSource';

interface SmartVideoPlayerProps {
  url?: string | null;
  title: string;
  initialPositionSec?: number;
  onProgressTick?: (currentSec: number, durationSec: number) => void;
  onVideoEnded?: (durationSec: number) => void;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 1.75, 2] as const;

function formatVideoTime(totalSeconds: number, forceHours = false): string {
  const safe = Number.isFinite(totalSeconds) && totalSeconds > 0 ? Math.floor(totalSeconds) : 0;
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0 || forceHours) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

type FullscreenVideoElement = HTMLVideoElement & {
  webkitEnterFullscreen?: () => void;
  webkitExitFullscreen?: () => void;
};

type FullscreenDivElement = HTMLDivElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

type FullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

export const SmartVideoPlayer: React.FC<SmartVideoPlayerProps> = ({
  url,
  title,
  initialPositionSec = 0,
  onProgressTick,
  onVideoEnded,
}) => {
  const playerContainerRef = useRef<FullscreenDivElement | null>(null);
  const videoRef = useRef<FullscreenVideoElement | null>(null);
  const scrubberRef = useRef<HTMLDivElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const lastTapRef = useRef<{ time: number; side: 'left' | 'right' | 'center' }>({
    time: 0,
    side: 'center',
  });
  const skipIndicatorTimerRef = useRef<number | null>(null);

  const resolved = useMemo(() => resolveVideoSource(url), [url]);

  const [speed, setSpeed] = useState<number>(1);
  const [speedMenuOpen, setSpeedMenuOpen] = useState<boolean>(false);
  const [resolvedStreamUrl, setResolvedStreamUrl] = useState<string>('');
  const [streamError, setStreamError] = useState<string | null>(null);
  const [appliedResume, setAppliedResume] = useState<boolean>(false);

  const [playing, setPlaying] = useState<boolean>(false);
  const [buffering, setBuffering] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [bufferedEnd, setBufferedEnd] = useState<number>(0);
  const [isScrubbing, setIsScrubbing] = useState<boolean>(false);
  const [scrubTime, setScrubTime] = useState<number | null>(null);

  const [volume, setVolume] = useState<number>(1);
  const [muted, setMuted] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [controlsVisible, setControlsVisible] = useState<boolean>(true);
  const [skipOverlay, setSkipOverlay] = useState<{ side: 'left' | 'right'; text: string } | null>(null);

  // Reset per-video state when source changes
  useEffect(() => {
    setStreamError(null);
    setAppliedResume(false);
    setSpeed(1);
    setSpeedMenuOpen(false);
    setPlaying(false);
    setBuffering(false);
    setCurrentTime(0);
    setDuration(0);
    setBufferedEnd(0);
    setScrubTime(null);
    setControlsVisible(true);
  }, [url]);

  // Clear timers on unmount
  useEffect(() => {
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      if (skipIndicatorTimerRef.current) window.clearTimeout(skipIndicatorTimerRef.current);
    };
  }, []);

  // Resolve idb-video:// URLs or pass through standard stream URLs
  useEffect(() => {
    if (resolved.kind !== 'direct_video' && resolved.kind !== 'hls') {
      setResolvedStreamUrl('');
      return;
    }

    let cancelled = false;
    let objectUrlToRevoke: string | null = null;

    if (resolved.streamUrl.startsWith('idb-video://')) {
      const id = resolved.streamUrl.replace('idb-video://', '');
      loadLocalVideoObjectUrl(id).then((objUrl) => {
        if (cancelled) {
          if (objUrl) URL.revokeObjectURL(objUrl);
          return;
        }
        if (objUrl) {
          objectUrlToRevoke = objUrl;
          setResolvedStreamUrl(objUrl);
        } else {
          setStreamError('Local uploaded video could not be found on this device.');
          setResolvedStreamUrl('');
        }
      });
    } else {
      setResolvedStreamUrl(resolved.streamUrl);
    }

    return () => {
      cancelled = true;
      if (objectUrlToRevoke) {
        URL.revokeObjectURL(objectUrlToRevoke);
      }
    };
  }, [resolved]);

  // Auto-hide controls after 3 seconds of active playback
  const scheduleHideControls = useCallback(() => {
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (!playing || speedMenuOpen || isScrubbing) return;
    hideTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
    }, 3000);
  }, [playing, speedMenuOpen, isScrubbing]);

  const revealControls = useCallback(() => {
    setControlsVisible(true);
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!playing || speedMenuOpen || isScrubbing) {
      revealControls();
      return;
    }
    if (controlsVisible) {
      scheduleHideControls();
    }
    return () => {
      if (hideTimerRef.current) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };
  }, [playing, controlsVisible, speedMenuOpen, isScrubbing, revealControls, scheduleHideControls]);

  // Fullscreen change listener (standard + webkit)
  useEffect(() => {
    const syncFsState = () => {
      const doc = document as FullscreenDocument;
      const fsEl = document.fullscreenElement || doc.webkitFullscreenElement;
      const active = Boolean(fsEl);
      setIsFullscreen(active);
      if (!active) {
        try {
          (screen.orientation as { unlock?: () => void } | undefined)?.unlock?.();
        } catch {
          // orientation unlock unsupported
        }
      }
    };

    document.addEventListener('fullscreenchange', syncFsState);
    document.addEventListener('webkitfullscreenchange', syncFsState);

    const videoEl = videoRef.current;
    const onWebkitBegin = () => setIsFullscreen(true);
    const onWebkitEnd = () => setIsFullscreen(false);
    videoEl?.addEventListener('webkitbeginfullscreen', onWebkitBegin);
    videoEl?.addEventListener('webkitendfullscreen', onWebkitEnd);

    return () => {
      document.removeEventListener('fullscreenchange', syncFsState);
      document.removeEventListener('webkitfullscreenchange', syncFsState);
      videoEl?.removeEventListener('webkitbeginfullscreen', onWebkitBegin);
      videoEl?.removeEventListener('webkitendfullscreen', onWebkitEnd);
    };
  }, [resolvedStreamUrl]);

  // Wire up HTML5 / HLS (.m3u8) video playback
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !resolvedStreamUrl) return;
    if (resolved.kind !== 'direct_video' && resolved.kind !== 'hls') return;

    let hls: Hls | null = null;
    setBuffering(true);

    if (resolved.kind === 'hls') {
      if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = resolvedStreamUrl;
      } else if (Hls.isSupported()) {
        hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
        });
        hls.loadSource(resolvedStreamUrl);
        hls.attachMedia(video);
        hls.on(Hls.Events.ERROR, (_evt, data) => {
          if (data.fatal) {
            setBuffering(false);
            setStreamError('Unable to load HLS (.m3u8) stream. Try opening the source link directly.');
          }
        });
      } else {
        setBuffering(false);
        setStreamError('HLS (.m3u8) playback is not supported in this browser.');
      }
    } else {
      video.src = resolvedStreamUrl;
    }

    video.playbackRate = speed;
    video.volume = volume;
    video.muted = muted;
    video
      .play()
      .then(() => {
        setPlaying(true);
        setBuffering(false);
      })
      .catch(() => {
        setPlaying(false);
        setBuffering(false);
      });

    return () => {
      if (hls) {
        hls.destroy();
      }
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  }, [resolved.kind, resolvedStreamUrl]);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    setSpeedMenuOpen(false);
    if (video.paused || video.ended) {
      video
        .play()
        .then(() => {
          setPlaying(true);
          setControlsVisible(true);
        })
        .catch(() => {});
    } else {
      video.pause();
      setPlaying(false);
      setControlsVisible(true);
    }
  }, []);

  const seekTo = useCallback(
    (targetSec: number) => {
      const video = videoRef.current;
      if (!video) return;
      const maxDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : duration;
      const clamped = Math.max(0, maxDur > 0 ? Math.min(maxDur, targetSec) : targetSec);
      video.currentTime = clamped;
      setCurrentTime(clamped);
    },
    [duration]
  );

  const skipBy = useCallback(
    (deltaSec: number, sideHint?: 'left' | 'right') => {
      const video = videoRef.current;
      if (!video) return;
      const maxDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : duration;
      const base = video.currentTime || 0;
      const target = Math.max(0, maxDur > 0 ? Math.min(maxDur, base + deltaSec) : base + deltaSec);
      video.currentTime = target;
      setCurrentTime(target);
      setControlsVisible(true);

      const side = sideHint ?? (deltaSec < 0 ? 'left' : 'right');
      setSkipOverlay({
        side,
        text: deltaSec < 0 ? `${deltaSec}s` : `+${deltaSec}s`,
      });
      if (skipIndicatorTimerRef.current) window.clearTimeout(skipIndicatorTimerRef.current);
      skipIndicatorTimerRef.current = window.setTimeout(() => {
        setSkipOverlay(null);
      }, 650);
    },
    [duration]
  );

  const handleSpeedSelect = (nextRate: number) => {
    setSpeed(nextRate);
    setSpeedMenuOpen(false);
    if (videoRef.current) {
      videoRef.current.playbackRate = nextRate;
    }
    setControlsVisible(true);
  };

  const handleToggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    if (muted || volume === 0) {
      const restoredVol = volume > 0 ? volume : 1;
      setMuted(false);
      setVolume(restoredVol);
      video.muted = false;
      video.volume = restoredVol;
    } else {
      setMuted(true);
      video.muted = true;
    }
    setControlsVisible(true);
  };

  const handleVolumeChange = (nextVol: number) => {
    const clamped = Math.max(0, Math.min(1, nextVol));
    setVolume(clamped);
    setMuted(clamped === 0);
    if (videoRef.current) {
      videoRef.current.volume = clamped;
      videoRef.current.muted = clamped === 0;
    }
    setControlsVisible(true);
  };

  const toggleFullscreen = useCallback(async () => {
    const container = playerContainerRef.current;
    const video = videoRef.current;
    const doc = document as FullscreenDocument;
    if (!container && !video) return;

    try {
      const activeFs = document.fullscreenElement || doc.webkitFullscreenElement;
      if (!activeFs) {
        if (container?.requestFullscreen) {
          await container.requestFullscreen();
        } else if (container?.webkitRequestFullscreen) {
          await container.webkitRequestFullscreen();
        } else if (video?.webkitEnterFullscreen) {
          video.webkitEnterFullscreen();
          return;
        }
        try {
          await (screen.orientation as { lock?: (mode: string) => Promise<void> } | undefined)?.lock?.('landscape');
        } catch {
          // Orientation lock optional (desktop/restricted webviews ignore safely)
        }
      } else {
        if (document.exitFullscreen) {
          await document.exitFullscreen();
        } else if (doc.webkitExitFullscreen) {
          await doc.webkitExitFullscreen();
        }
      }
    } catch {
      if (video?.webkitEnterFullscreen) {
        try {
          video.webkitEnterFullscreen();
        } catch {
          // ignore
        }
      }
    }
  }, []);

  // Scrubber pointer/touch drag handling
  const computeTimeFromPointerX = useCallback(
    (clientX: number): number => {
      const track = scrubberRef.current;
      const total = duration > 0 ? duration : 0;
      if (!track || total <= 0) return 0;
      const rect = track.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      return ratio * total;
    },
    [duration]
  );

  const handleScrubberPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setSpeedMenuOpen(false);
    setIsScrubbing(true);
    const nextSec = computeTimeFromPointerX(e.clientX);
    setScrubTime(nextSec);
    seekTo(nextSec);
  };

  const handleScrubberPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbing) return;
    e.stopPropagation();
    const nextSec = computeTimeFromPointerX(e.clientX);
    setScrubTime(nextSec);
    seekTo(nextSec);
  };

  const handleScrubberPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbing) return;
    e.stopPropagation();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setIsScrubbing(false);
    setScrubTime(null);
  };

  // Surface tap / double-tap handler
  const handleSurfaceClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (speedMenuOpen) {
      setSpeedMenuOpen(false);
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
    const side: 'left' | 'right' | 'center' = relX < 0.35 ? 'left' : relX > 0.65 ? 'right' : 'center';
    const now = Date.now();

    if (side !== 'center' && lastTapRef.current.side === side && now - lastTapRef.current.time < 300) {
      lastTapRef.current = { time: 0, side: 'center' };
      skipBy(side === 'left' ? -10 : 10, side);
      return;
    }

    lastTapRef.current = { time: now, side };
    setControlsVisible((prev) => {
      if (!playing) return true;
      return !prev;
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLButtonElement) {
      if (e.key === ' ') return;
    }
    if (e.key === ' ' || e.key.toLowerCase() === 'k') {
      e.preventDefault();
      togglePlay();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      skipBy(-10, 'left');
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      skipBy(10, 'right');
    } else if (e.key.toLowerCase() === 'f') {
      e.preventDefault();
      toggleFullscreen();
    } else if (e.key.toLowerCase() === 'm') {
      e.preventDefault();
      handleToggleMute();
    }
  };

  if (resolved.kind === 'none') {
    return (
      <div className="w-full aspect-video bg-[#061021] flex flex-col items-center justify-center p-6 text-center text-slate-300">
        <Film className="w-9 h-9 text-amber-400/75 mb-2.5" />
        <p className="text-sm font-semibold text-white">No video source attached yet</p>
        <p className="text-xs text-slate-400 mt-1 max-w-md">
          Upload an MP4/WebM lecture or add a YouTube, Google Drive, .m3u8, or external link from the Admin Panel.
        </p>
      </div>
    );
  }

  if (resolved.kind === 'youtube' || resolved.kind === 'gdrive' || resolved.kind === 'external_iframe') {
    return (
      <div className="w-full max-w-full bg-black overflow-hidden">
        <div
          ref={playerContainerRef}
          className={`relative w-full bg-black ${isFullscreen ? 'h-screen w-screen' : 'aspect-video'}`}
        >
          <iframe
            key={resolved.embedUrl}
            src={resolved.embedUrl}
            title={title}
            className="w-full h-full border-0 block"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        </div>

        {resolved.kind === 'external_iframe' && (
          <div className="bg-[#0A192F] border-t border-white/10 px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
            <span className="text-[11px] sm:text-xs text-slate-300 min-w-0">
              If the external website blocks embedded playback, open it directly:
            </span>
            <a
              href={resolved.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-amber-400 text-[#0A192F] hover:bg-amber-300 font-bold text-xs inline-flex items-center gap-1.5 shrink-0 transition"
            >
              <ExternalLink className="w-3.5 h-3.5 shrink-0" />
              <span>Open Source Link</span>
            </a>
          </div>
        )}
      </div>
    );
  }

  const displayTime = scrubTime !== null ? scrubTime : currentTime;
  const forceHours = duration >= 3600 || displayTime >= 3600;
  const progressPct = duration > 0 ? Math.min(100, Math.max(0, (displayTime / duration) * 100)) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, Math.max(0, (bufferedEnd / duration) * 100)) : 0;
  const showOverlay = controlsVisible || !playing || speedMenuOpen || isScrubbing;

  // Custom responsive HTML5 / HLS <video> player (no native browser controls)
  return (
    <div className="w-full max-w-full bg-black overflow-hidden">
      <div
        ref={playerContainerRef}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onMouseMove={() => {
          if (playing) {
            setControlsVisible(true);
            scheduleHideControls();
          }
        }}
        className={`relative w-full bg-black select-none outline-none overflow-hidden ${
          isFullscreen ? 'w-screen h-screen flex items-center justify-center' : 'aspect-video'
        }`}
      >
        <video
          ref={videoRef}
          playsInline
          autoPlay
          preload="metadata"
          onLoadedMetadata={() => {
            const video = videoRef.current;
            if (!video) return;
            video.playbackRate = speed;
            video.volume = volume;
            video.muted = muted;
            const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
            setDuration(dur);
            if (!appliedResume && initialPositionSec > 2 && dur > 0 && initialPositionSec < dur - 3) {
              video.currentTime = initialPositionSec;
              setCurrentTime(initialPositionSec);
              setAppliedResume(true);
            }
          }}
          onDurationChange={() => {
            const video = videoRef.current;
            if (!video) return;
            if (Number.isFinite(video.duration) && video.duration > 0) {
              setDuration(video.duration);
            }
          }}
          onProgress={() => {
            const video = videoRef.current;
            if (!video || video.buffered.length === 0) return;
            const end = video.buffered.end(video.buffered.length - 1);
            if (Number.isFinite(end)) setBufferedEnd(end);
          }}
          onPlay={() => {
            setPlaying(true);
            setBuffering(false);
          }}
          onPause={() => {
            setPlaying(false);
            setControlsVisible(true);
          }}
          onWaiting={() => setBuffering(true)}
          onPlaying={() => {
            setBuffering(false);
            setPlaying(true);
          }}
          onCanPlay={() => setBuffering(false)}
          onRateChange={() => {
            if (videoRef.current) {
              setSpeed(videoRef.current.playbackRate);
            }
          }}
          onTimeUpdate={() => {
            const video = videoRef.current;
            if (!video) return;
            const cur = video.currentTime;
            const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : duration;
            if (!isScrubbing) {
              setCurrentTime(cur);
            }
            if (dur > 0 && dur !== duration) {
              setDuration(dur);
            }
            onProgressTick?.(cur, dur);
          }}
          onEnded={() => {
            const video = videoRef.current;
            setPlaying(false);
            setControlsVisible(true);
            if (!video) return;
            const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : video.currentTime;
            setCurrentTime(dur);
            onVideoEnded?.(dur);
          }}
          onError={() => {
            setBuffering(false);
            setPlaying(false);
            if (resolvedStreamUrl) {
              setStreamError('Unable to play this video format directly in the browser.');
            }
          }}
          className="w-full h-full object-contain bg-black block"
        />

        {/* Tap / Double-Tap Gesture Surface */}
        <div
          onClick={handleSurfaceClick}
          className="absolute inset-0 z-10 cursor-pointer"
          aria-label="Video playback surface"
        />

        {/* Double-Tap -10s / +10s Visual Feedback */}
        {skipOverlay && (
          <div
            className={`pointer-events-none absolute top-1/2 -translate-y-1/2 z-20 flex flex-col items-center justify-center px-4 py-2.5 rounded-2xl bg-black/70 text-white font-mono text-sm font-bold backdrop-blur-xs ${
              skipOverlay.side === 'left' ? 'left-6 sm:left-12' : 'right-6 sm:right-12'
            }`}
          >
            {skipOverlay.side === 'left' ? <RotateCcw className="w-5 h-5 mb-0.5" /> : <RotateCw className="w-5 h-5 mb-0.5" />}
            <span>{skipOverlay.text}</span>
          </div>
        )}

        {/* Buffering Spinner */}
        {buffering && !streamError && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
            <div className="w-12 h-12 rounded-full bg-black/60 flex items-center justify-center text-amber-400">
              <Loader2 className="w-6 h-6 animate-spin" />
            </div>
          </div>
        )}

        {/* Center Play / Pause Tap Button */}
        {!buffering && !streamError && (
          <div
            className={`pointer-events-none absolute inset-0 z-20 flex items-center justify-center transition-opacity duration-200 ${
              showOverlay ? 'opacity-100' : 'opacity-0'
            }`}
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                togglePlay();
              }}
              aria-label={playing ? 'Pause lecture' : 'Play lecture'}
              className={`w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-amber-400/95 hover:bg-amber-300 text-[#0A192F] shadow-xl flex items-center justify-center transition-transform active:scale-95 ${
                showOverlay ? 'pointer-events-auto' : 'pointer-events-none'
              }`}
            >
              {playing ? (
                <Pause className="w-6 h-6 sm:w-7 sm:h-7 fill-current" />
              ) : (
                <Play className="w-6 h-6 sm:w-7 sm:h-7 ml-0.5 fill-current" />
              )}
            </button>
          </div>
        )}

        {/* Bottom Overlay Study Controls Bar */}
        <div
          onClick={(e) => e.stopPropagation()}
          className={`absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-black/95 via-black/75 to-transparent pt-8 pb-2.5 px-3 sm:px-4 text-white transition-opacity duration-200 ${
            showOverlay ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
          }`}
        >
          {/* Touch-Friendly Timeline Scrubber */}
          <div
            ref={scrubberRef}
            role="slider"
            tabIndex={0}
            aria-label="Seek video timeline"
            aria-valuemin={0}
            aria-valuemax={Math.floor(duration)}
            aria-valuenow={Math.floor(displayTime)}
            onPointerDown={handleScrubberPointerDown}
            onPointerMove={handleScrubberPointerMove}
            onPointerUp={handleScrubberPointerEnd}
            onPointerCancel={handleScrubberPointerEnd}
            className="group relative w-full py-2.5 cursor-pointer touch-none flex items-center"
          >
            <div className="relative w-full h-1.5 group-hover:h-2 bg-white/25 rounded-full overflow-hidden transition-all">
              <div
                className="absolute inset-y-0 left-0 bg-white/35 rounded-full"
                style={{ width: `${bufferedPct}%` }}
              />
              <div
                className="absolute inset-y-0 left-0 bg-amber-400 rounded-full"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <div
              className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 rounded-full bg-amber-400 shadow-md transition-transform ${
                isScrubbing ? 'w-4 h-4 scale-110' : 'w-3.5 h-3.5 group-hover:scale-110'
              }`}
              style={{ left: `${progressPct}%` }}
            />
          </div>

          {/* Controls Row */}
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
            {/* Left Group: Play/Pause, -10s, +10s, Time */}
            <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
              <button
                type="button"
                onClick={togglePlay}
                aria-label={playing ? 'Pause' : 'Play'}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-white/15 text-white transition"
              >
                {playing ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
              </button>

              <button
                type="button"
                onClick={() => skipBy(-10, 'left')}
                aria-label="Rewind 10 seconds"
                title="Rewind 10s"
                className="min-h-[36px] px-1.5 flex items-center gap-0.5 rounded-lg hover:bg-white/15 text-slate-200 text-[11px] font-mono font-semibold transition"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                <span>10s</span>
              </button>

              <button
                type="button"
                onClick={() => skipBy(10, 'right')}
                aria-label="Forward 10 seconds"
                title="Forward 10s"
                className="min-h-[36px] px-1.5 flex items-center gap-0.5 rounded-lg hover:bg-white/15 text-slate-200 text-[11px] font-mono font-semibold transition"
              >
                <span>10s</span>
                <RotateCw className="w-3.5 h-3.5 shrink-0" />
              </button>

              <span className="text-[11px] sm:text-xs font-mono tabular-nums text-slate-200 ml-1 whitespace-nowrap">
                {formatVideoTime(displayTime, forceHours)} / {formatVideoTime(duration, forceHours)}
              </span>
            </div>

            {/* Right Group: Volume Slider + Mute, Speed Menu, Fullscreen */}
            <div className="flex items-center gap-1 sm:gap-2 ml-auto">
              {/* Mute + Volume Slider */}
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handleToggleMute}
                  aria-label={muted || volume === 0 ? 'Unmute' : 'Mute'}
                  className="min-h-[36px] min-w-[34px] flex items-center justify-center rounded-lg hover:bg-white/15 text-slate-200 transition"
                >
                  {muted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={muted ? 0 : volume}
                  onChange={(e) => handleVolumeChange(Number(e.target.value))}
                  aria-label="Volume"
                  className="w-12 sm:w-20 h-1 accent-amber-400 cursor-pointer"
                />
              </div>

              {/* Playback Speed Menu */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setSpeedMenuOpen((o) => !o)}
                  aria-label="Playback speed"
                  aria-expanded={speedMenuOpen}
                  className={`min-h-[32px] px-2 rounded-lg text-[11px] sm:text-xs font-mono font-bold transition ${
                    speedMenuOpen ? 'bg-amber-400 text-[#0A192F]' : 'bg-white/15 hover:bg-white/25 text-white'
                  }`}
                >
                  {speed}x
                </button>

                {speedMenuOpen && (
                  <div className="absolute right-0 bottom-full mb-2 w-28 rounded-xl bg-[#0A192F]/95 border border-white/15 shadow-2xl p-1.5 flex flex-col gap-0.5 backdrop-blur-md z-40">
                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Speed
                    </div>
                    {SPEED_OPTIONS.map((rate) => (
                      <button
                        key={rate}
                        type="button"
                        onClick={() => handleSpeedSelect(rate)}
                        className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-mono font-semibold flex items-center justify-between transition ${
                          speed === rate
                            ? 'bg-amber-400 text-[#0A192F]'
                            : 'text-slate-200 hover:bg-white/10'
                        }`}
                      >
                        <span>{rate}x</span>
                        {rate === 1 && <span className="text-[10px] opacity-75">Normal</span>}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Fullscreen / Landscape Toggle */}
              <button
                type="button"
                onClick={toggleFullscreen}
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-white/15 text-white transition"
              >
                {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Stream Error Banner (if playback fails) */}
      {streamError && (
        <div className="bg-[#0A192F] border-t border-white/10 px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-300">
          <span className="inline-flex items-center gap-1.5">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{streamError}</span>
          </span>
          {resolved.sourceUrl.startsWith('http') && (
            <a
              href={resolved.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1.5 rounded-lg bg-amber-400 text-[#0A192F] font-bold inline-flex items-center gap-1"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Open Source Link</span>
            </a>
          )}
        </div>
      )}
    </div>
  );
};
