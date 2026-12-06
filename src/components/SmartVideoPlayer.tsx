import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Film,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Settings,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { resolveVideoSource } from '../lib/videoSource';

interface SmartVideoPlayerProps {
  url?: string | null;
  title: string;
  initialPositionSec?: number;
  onProgressTick?: (currentSec: number, durationSec: number) => void;
  onVideoEnded?: (durationSec: number) => void;
}

interface HlsQualityLevel {
  index: number;
  height: number;
  bitrate: number;
  label: string;
}

interface ManualStreamVariant {
  slot: number;
  url: string;
  label: string;
}

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;

function findPreferredHlsLevelIndex(
  levels: Array<{ height?: number; bitrate?: number }>,
  targetHeight: number
): number {
  if (levels.length <= 1) return -1;

  const exactIdx = levels.findIndex((lvl) => lvl.height === targetHeight);
  if (exactIdx !== -1) return exactIdx;

  let bestIdx = -1;
  let bestDiff = Infinity;
  let bestHeight = 0;
  levels.forEach((lvl, idx) => {
    const h = lvl.height || 0;
    if (h <= 0) return;
    const diff = Math.abs(h - targetHeight);
    if (diff < bestDiff || (diff === bestDiff && h < bestHeight)) {
      bestDiff = diff;
      bestHeight = h;
      bestIdx = idx;
    }
  });
  if (bestIdx !== -1) return bestIdx;

  let bitrateIdx = -1;
  let bitrateDiff = Infinity;
  levels.forEach((lvl, idx) => {
    const br = lvl.bitrate || 0;
    if (br <= 0) return;
    const diff = Math.abs(br - 600_000);
    if (diff < bitrateDiff) {
      bitrateDiff = diff;
      bitrateIdx = idx;
    }
  });
  return bitrateIdx;
}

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

function formatResolutionLabel(height: number, bitrate: number, fallbackIndex: number): string {
  if (height > 0) return `${height}p`;
  if (bitrate > 0) {
    return bitrate >= 1_000_000
      ? `${(bitrate / 1_000_000).toFixed(1)} Mbps`
      : `${Math.round(bitrate / 1000)} kbps`;
  }
  return `Level ${fallbackIndex + 1}`;
}

type FullscreenDivElement = HTMLDivElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

type FullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

declare global {
  interface Window {
    AndroidBridge?: {
      setFullscreen?: (fullscreen: boolean) => void;
    };
  }
}

export const SmartVideoPlayer: React.FC<SmartVideoPlayerProps> = ({
  url,
  title,
  initialPositionSec = 0,
  onProgressTick,
  onVideoEnded,
}) => {
  const playerContainerRef = useRef<FullscreenDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const scrubberRef = useRef<HTMLDivElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const lastTouchTimeRef = useRef<number>(0);
  const pendingResumeTimeRef = useRef<number | null>(null);
  const pendingResumePlayRef = useRef<boolean>(false);
  const lastTapRef = useRef<{ time: number; side: 'left' | 'right' | 'center' }>({
    time: 0,
    side: 'center',
  });
  const skipIndicatorTimerRef = useRef<number | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const holdStartRef = useRef<{ x: number; y: number; pointerId: number } | null>(null);
  const isHolding2xRef = useRef<boolean>(false);
  const suppressNextSurfaceClickRef = useRef<boolean>(false);
  const userSelectedQualityRef = useRef<number | null>(null);

  const resolved = useMemo(() => resolveVideoSource(url), [url]);

  const [speed, setSpeed] = useState<number>(1);
  const [speedMenuOpen, setSpeedMenuOpen] = useState<boolean>(false);
  const [qualityMenuOpen, setQualityMenuOpen] = useState<boolean>(false);
  const [resolvedStreamUrl, setResolvedStreamUrl] = useState<string>('');
  const [activeStreamOverride, setActiveStreamOverride] = useState<string | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [embedError, setEmbedError] = useState<boolean>(false);
  const [appliedResume, setAppliedResume] = useState<boolean>(false);

  const [hlsLevels, setHlsLevels] = useState<HlsQualityLevel[]>([]);
  const [selectedHlsLevel, setSelectedHlsLevel] = useState<number>(-1);
  const [activeStreamHeight, setActiveStreamHeight] = useState<number>(0);
  const [manualVariants, setManualVariants] = useState<ManualStreamVariant[]>([]);

  const [playing, setPlaying] = useState<boolean>(false);
  const [buffering, setBuffering] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [bufferedEnd, setBufferedEnd] = useState<number>(0);
  const [isScrubbing, setIsScrubbing] = useState<boolean>(false);
  const [scrubTime, setScrubTime] = useState<number | null>(null);

  const [volume, setVolume] = useState<number>(1);
  const [muted, setMuted] = useState<boolean>(false);
  const [isNativeFullscreen, setIsNativeFullscreen] = useState<boolean>(false);
  const [isPseudoFullscreen, setIsPseudoFullscreen] = useState<boolean>(false);
  const [controlsVisible, setControlsVisible] = useState<boolean>(true);
  const [isHolding2x, setIsHolding2x] = useState<boolean>(false);
  const [skipOverlay, setSkipOverlay] = useState<{ side: 'left' | 'right'; text: string } | null>(null);

  const isFullscreen = isNativeFullscreen || isPseudoFullscreen;

  // Reset per-video state when source URL changes
  useEffect(() => {
    setStreamError(null);
    setEmbedError(false);
    setAppliedResume(false);
    setSpeed(1);
    setSpeedMenuOpen(false);
    setQualityMenuOpen(false);
    setActiveStreamOverride(null);
    setHlsLevels([]);
    setSelectedHlsLevel(-1);
    setActiveStreamHeight(0);
    setManualVariants([]);
    userSelectedQualityRef.current = null;
    setPlaying(false);
    setBuffering(false);
    setCurrentTime(0);
    setDuration(0);
    setBufferedEnd(0);
    setScrubTime(null);
    setControlsVisible(true);
    setIsHolding2x(false);
    isHolding2xRef.current = false;
    holdStartRef.current = null;
    suppressNextSurfaceClickRef.current = false;
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    pendingResumeTimeRef.current = null;
    pendingResumePlayRef.current = false;
  }, [url]);

  // Clear timers on unmount
  useEffect(() => {
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      if (skipIndicatorTimerRef.current) window.clearTimeout(skipIndicatorTimerRef.current);
      if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
    };
  }, []);

  // Pass through resolved stream URLs (direct video or HLS .m3u8)
  useEffect(() => {
    if (resolved.kind !== 'direct_video' && resolved.kind !== 'hls') {
      setResolvedStreamUrl('');
      return;
    }
    setResolvedStreamUrl(resolved.streamUrl);
  }, [resolved]);

  const effectiveStreamUrl = activeStreamOverride || resolvedStreamUrl;

  // Probe sibling index_1.m3u8..index_4.m3u8 streams when a numbered single-quality HLS URL is used
  useEffect(() => {
    if (resolved.kind !== 'hls' || !resolvedStreamUrl || !resolvedStreamUrl.startsWith('http')) {
      setManualVariants([]);
      return;
    }
    const pattern = /^(.*\/index[_-]?)([1-4])(\.m3u8(?:[?#].*)?)$/i;
    const match = resolvedStreamUrl.match(pattern);
    if (!match) {
      setManualVariants([]);
      return;
    }

    const [, prefix, currentSlotStr, suffix] = match;
    const currentSlot = Number(currentSlotStr);
    const controller = new AbortController();
    let cancelled = false;

    const checkVariants = async () => {
      const found: ManualStreamVariant[] = [];
      await Promise.all(
        [1, 2, 3, 4].map(async (slot) => {
          const candidateUrl = `${prefix}${slot}${suffix}`;
          if (slot === currentSlot) {
            found.push({ slot, url: candidateUrl, label: `Stream ${slot}` });
            return;
          }
          try {
            const timeout = window.setTimeout(() => controller.abort(), 2500);
            const res = await fetch(candidateUrl, {
              method: 'HEAD',
              signal: controller.signal,
            });
            window.clearTimeout(timeout);
            if (res.ok) {
              found.push({ slot, url: candidateUrl, label: `Stream ${slot}` });
            }
          } catch {
            // Variant not available or CORS prevented HEAD
          }
        })
      );

      if (!cancelled) {
        found.sort((a, b) => a.slot - b.slot);
        setManualVariants(found.length > 1 ? found : []);
      }
    };

    checkVariants();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [resolved.kind, resolvedStreamUrl]);

  // Auto-hide controls after 3 seconds (whether playing or paused) unless a menu or scrub is active
  const scheduleHideControls = useCallback(() => {
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (speedMenuOpen || qualityMenuOpen || isScrubbing) return;
    hideTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
    }, 3000);
  }, [speedMenuOpen, qualityMenuOpen, isScrubbing]);

  const revealControls = useCallback(() => {
    setControlsVisible(true);
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (speedMenuOpen || qualityMenuOpen || isScrubbing) {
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
  }, [controlsVisible, speedMenuOpen, qualityMenuOpen, isScrubbing, revealControls, scheduleHideControls]);

  // Sync fullscreen state, AndroidBridge, orientation unlock, and back-button exit event
  useEffect(() => {
    const syncFsState = () => {
      const doc = document as FullscreenDocument;
      const fsEl = document.fullscreenElement || doc.webkitFullscreenElement;
      const active = Boolean(fsEl);
      setIsNativeFullscreen(active);
      if (!active) {
        setIsPseudoFullscreen(false);
        try {
          window.AndroidBridge?.setFullscreen?.(false);
        } catch {
          // ignore bridge error
        }
        try {
          (screen.orientation as { unlock?: () => void } | undefined)?.unlock?.();
        } catch {
          // orientation unlock unsupported
        }
      }
    };

    const handleNativeBackExit = () => {
      setIsPseudoFullscreen(false);
      setIsNativeFullscreen(false);
      try {
        if (document.fullscreenElement && document.exitFullscreen) {
          document.exitFullscreen().catch(() => {});
        }
      } catch {
        // ignore
      }
      try {
        window.AndroidBridge?.setFullscreen?.(false);
      } catch {
        // ignore
      }
    };

    document.addEventListener('fullscreenchange', syncFsState);
    document.addEventListener('webkitfullscreenchange', syncFsState);
    window.addEventListener('prime-study-exit-fullscreen', handleNativeBackExit);

    return () => {
      document.removeEventListener('fullscreenchange', syncFsState);
      document.removeEventListener('webkitfullscreenchange', syncFsState);
      window.removeEventListener('prime-study-exit-fullscreen', handleNativeBackExit);
      try {
        window.AndroidBridge?.setFullscreen?.(false);
      } catch {
        // ignore
      }
    };
  }, []);

  // Lock body scroll in pseudo-fullscreen fallback
  useEffect(() => {
    if (!isPseudoFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isPseudoFullscreen]);

  // Wire up HTML5 / HLS (.m3u8) video playback
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !effectiveStreamUrl) return;
    if (resolved.kind !== 'direct_video' && resolved.kind !== 'hls') return;

    let hls: Hls | null = null;
    hlsRef.current = null;
    setBuffering(true);
    setHlsLevels([]);
    setSelectedHlsLevel(-1);
    userSelectedQualityRef.current = null;

    const syncHlsLevels = (instance: Hls) => {
      const mapped: HlsQualityLevel[] = instance.levels
        .map((lvl, idx) => ({
          index: idx,
          height: lvl.height || 0,
          bitrate: lvl.bitrate || 0,
          label: formatResolutionLabel(lvl.height || 0, lvl.bitrate || 0, idx),
        }))
        .sort((a, b) => (b.height - a.height) || (b.bitrate - a.bitrate));
      setHlsLevels(mapped);
    };

    const applyDefault360Quality = (instance: Hls) => {
      if (userSelectedQualityRef.current !== null || instance.levels.length <= 1) return;
      const defaultIdx = findPreferredHlsLevelIndex(instance.levels, 360);
      if (defaultIdx === -1) return;
      userSelectedQualityRef.current = defaultIdx;
      instance.currentLevel = defaultIdx;
      instance.nextLevel = defaultIdx;
      instance.loadLevel = defaultIdx;
      setSelectedHlsLevel(defaultIdx);
      const chosenHeight = instance.levels[defaultIdx]?.height || 0;
      if (chosenHeight > 0) {
        setActiveStreamHeight(chosenHeight);
      }
    };

    if (resolved.kind === 'hls') {
      if (Hls.isSupported()) {
        let networkRecoveries = 0;
        let mediaRecoveries = 0;
        hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          backBufferLength: 60,
          maxBufferLength: 30,
          fragLoadingMaxRetry: 4,
          manifestLoadingMaxRetry: 3,
          levelLoadingMaxRetry: 3,
        });
        hlsRef.current = hls;
        hls.loadSource(effectiveStreamUrl);
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (!hls) return;
          syncHlsLevels(hls);
          applyDefault360Quality(hls);
          if (pendingResumeTimeRef.current !== null) {
            video.currentTime = pendingResumeTimeRef.current;
            pendingResumeTimeRef.current = null;
          }
          if (pendingResumePlayRef.current) {
            pendingResumePlayRef.current = false;
            video.play().catch(() => {});
          }
        });
        hls.on(Hls.Events.LEVELS_UPDATED, () => {
          if (!hls) return;
          syncHlsLevels(hls);
          applyDefault360Quality(hls);
        });
        hls.on(Hls.Events.LEVEL_SWITCHED, (_evt, data) => {
          if (!hls) return;
          const active = hls.levels[data.level];
          if (active?.height) {
            setActiveStreamHeight(active.height);
          }
        });
        hls.on(Hls.Events.ERROR, (_evt, data) => {
          if (!data.fatal || !hls) return;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRecoveries < 2) {
            networkRecoveries += 1;
            hls.startLoad();
            return;
          }
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries < 2) {
            mediaRecoveries += 1;
            hls.recoverMediaError();
            return;
          }
          setBuffering(false);
          setStreamError(
            `Unable to load HLS (.m3u8) stream (${data.details || 'network/CORS error'}). Try opening the source link directly.`
          );
        });
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = effectiveStreamUrl;
      } else {
        setBuffering(false);
        setStreamError('HLS (.m3u8) playback is not supported in this browser.');
      }
    } else {
      video.src = effectiveStreamUrl;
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
      hlsRef.current = null;
      if (hls) {
        hls.destroy();
      }
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  }, [resolved.kind, effectiveStreamUrl]);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    setSpeedMenuOpen(false);
    setQualityMenuOpen(false);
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
      scheduleHideControls();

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
    [duration, scheduleHideControls]
  );

  const handleSpeedSelect = (nextRate: number) => {
    setSpeed(nextRate);
    setSpeedMenuOpen(false);
    if (videoRef.current) {
      videoRef.current.playbackRate = nextRate;
    }
    setControlsVisible(true);
    scheduleHideControls();
  };

  const handleHlsLevelSelect = (levelIndex: number) => {
    userSelectedQualityRef.current = levelIndex;
    setSelectedHlsLevel(levelIndex);
    setQualityMenuOpen(false);
    if (hlsRef.current) {
      hlsRef.current.currentLevel = levelIndex;
      hlsRef.current.nextLevel = levelIndex;
      if (levelIndex >= 0) {
        const chosenHeight = hlsRef.current.levels[levelIndex]?.height || 0;
        if (chosenHeight > 0) setActiveStreamHeight(chosenHeight);
      }
    }
    setControlsVisible(true);
    scheduleHideControls();
  };

  const handleManualVariantSelect = (variantUrl: string) => {
    setQualityMenuOpen(false);
    if (variantUrl === effectiveStreamUrl) return;
    const video = videoRef.current;
    pendingResumeTimeRef.current = video ? video.currentTime : currentTime;
    pendingResumePlayRef.current = video ? !video.paused : playing;
    setActiveStreamOverride(variantUrl);
    setControlsVisible(true);
    scheduleHideControls();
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
    scheduleHideControls();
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
    scheduleHideControls();
  };

  const enterFullscreen = useCallback(async () => {
    const container = playerContainerRef.current;
    if (!container) return;

    try {
      window.AndroidBridge?.setFullscreen?.(true);
    } catch {
      // ignore bridge error
    }

    let enteredNative = false;
    try {
      if (container.requestFullscreen) {
        try {
          await container.requestFullscreen({ navigationUI: 'hide' });
          enteredNative = true;
        } catch {
          await container.requestFullscreen();
          enteredNative = true;
        }
      } else if (container.webkitRequestFullscreen) {
        await container.webkitRequestFullscreen();
        enteredNative = true;
      }
    } catch {
      enteredNative = false;
    }

    if (!enteredNative || window.AndroidBridge?.setFullscreen) {
      setIsPseudoFullscreen(true);
    }

    try {
      await (screen.orientation as { lock?: (mode: string) => Promise<void> } | undefined)?.lock?.('landscape');
    } catch {
      // Orientation lock optional on unsupported desktop browsers/webviews
    }
    setControlsVisible(true);
  }, []);

  const exitFullscreen = useCallback(async () => {
    const doc = document as FullscreenDocument;
    setIsPseudoFullscreen(false);
    try {
      window.AndroidBridge?.setFullscreen?.(false);
    } catch {
      // ignore bridge error
    }
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen();
      } else if (doc.webkitFullscreenElement && doc.webkitExitFullscreen) {
        await doc.webkitExitFullscreen();
      }
    } catch {
      // ignore exit errors
    }
    try {
      (screen.orientation as { unlock?: () => void } | undefined)?.unlock?.();
    } catch {
      // orientation unlock unsupported
    }
    setControlsVisible(true);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    if (isFullscreen) {
      await exitFullscreen();
    } else {
      await enterFullscreen();
    }
  }, [isFullscreen, enterFullscreen, exitFullscreen]);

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
    setQualityMenuOpen(false);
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

  const triggerHoldVibration = useCallback(() => {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(25);
      }
    } catch {
      // ignore unsupported or blocked vibration
    }
  }, []);

  const finishHold2x = useCallback(() => {
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    holdStartRef.current = null;
    if (!isHolding2xRef.current) return;

    isHolding2xRef.current = false;
    setIsHolding2x(false);
    triggerHoldVibration();
    suppressNextSurfaceClickRef.current = true;
    lastTapRef.current = { time: 0, side: 'center' };
    window.setTimeout(() => {
      suppressNextSurfaceClickRef.current = false;
    }, 150);

    if (videoRef.current) {
      videoRef.current.playbackRate = 1;
    }
    setSpeed(1);
  }, [triggerHoldVibration]);

  useEffect(() => {
    const handleGlobalRelease = () => {
      finishHold2x();
    };
    window.addEventListener('pointerup', handleGlobalRelease);
    window.addEventListener('pointercancel', handleGlobalRelease);
    window.addEventListener('blur', handleGlobalRelease);
    return () => {
      window.removeEventListener('pointerup', handleGlobalRelease);
      window.removeEventListener('pointercancel', handleGlobalRelease);
      window.removeEventListener('blur', handleGlobalRelease);
    };
  }, [finishHold2x]);

  const handleSurfacePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    holdStartRef.current = { x: e.clientX, y: e.clientY, pointerId: e.pointerId };
    holdTimerRef.current = window.setTimeout(() => {
      holdTimerRef.current = null;
      const video = videoRef.current;
      if (!video || !holdStartRef.current) return;
      isHolding2xRef.current = true;
      setIsHolding2x(true);
      triggerHoldVibration();
      setSpeedMenuOpen(false);
      setQualityMenuOpen(false);
      setControlsVisible(false);
      video.playbackRate = 2;
      setSpeed(2);
      if (video.paused || video.ended) {
        video
          .play()
          .then(() => setPlaying(true))
          .catch(() => {});
      }
    }, 320);
  };

  const handleSurfacePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isHolding2xRef.current || !holdStartRef.current || !holdTimerRef.current) return;
    const dx = e.clientX - holdStartRef.current.x;
    const dy = e.clientY - holdStartRef.current.y;
    if (dx * dx + dy * dy > 196) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
      holdStartRef.current = null;
    }
  };

  const handleSurfacePointerEnd = () => {
    finishHold2x();
  };

  // Transparent surface tap / double-tap handler
  const handleSurfaceClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (suppressNextSurfaceClickRef.current) {
      suppressNextSurfaceClickRef.current = false;
      return;
    }
    if (speedMenuOpen || qualityMenuOpen) {
      setSpeedMenuOpen(false);
      setQualityMenuOpen(false);
      setControlsVisible(false);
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
    setControlsVisible((prev) => !prev);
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
    } else if (e.key === 'Escape' && isPseudoFullscreen) {
      e.preventDefault();
      exitFullscreen();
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
    if (embedError) {
      return (
        <div className="w-full aspect-video bg-[#061021] flex flex-col items-center justify-center p-6 text-center text-slate-300">
          <AlertCircle className="w-9 h-9 text-amber-400/85 mb-2.5" />
          <p className="text-sm font-semibold text-white">Unable to load this video right now</p>
          <p className="text-xs text-slate-400 mt-1 max-w-md">
            This video resource could not be opened due to a playback error. Please contact your Administrator.
          </p>
        </div>
      );
    }
    return (
      <div className="w-full max-w-full bg-black overflow-hidden">
        <div
          ref={playerContainerRef}
          className={`relative w-full bg-black ${
            isFullscreen ? 'fixed inset-0 z-[9999] w-screen h-[100dvh]' : 'aspect-video'
          }`}
          style={
            isFullscreen
              ? { width: '100vw', height: '100dvh', position: 'fixed', inset: 0, zIndex: 9999, background: 'black' }
              : undefined
          }
        >
          <iframe
            key={resolved.embedUrl}
            src={resolved.embedUrl}
            title={title}
            onError={() => setEmbedError(true)}
            className="w-full h-full border-0 block"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        </div>
      </div>
    );
  }

  const displayTime = scrubTime !== null ? scrubTime : currentTime;
  const forceHours = duration >= 3600 || displayTime >= 3600;
  const progressPct = duration > 0 ? Math.min(100, Math.max(0, (displayTime / duration) * 100)) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, Math.max(0, (bufferedEnd / duration) * 100)) : 0;
  const showOverlay = controlsVisible || speedMenuOpen || qualityMenuOpen || isScrubbing;

  const activeResolutionBadge = (() => {
    if (hlsLevels.length > 1) {
      if (selectedHlsLevel === -1) {
        return activeStreamHeight > 0 ? `Auto (${activeStreamHeight}p)` : 'Auto';
      }
      const match = hlsLevels.find((l) => l.index === selectedHlsLevel);
      return match?.label || 'Auto';
    }
    if (manualVariants.length > 1) {
      const currentVar = manualVariants.find((v) => v.url === effectiveStreamUrl);
      if (activeStreamHeight > 0 && currentVar) return `${currentVar.label} · ${activeStreamHeight}p`;
      return currentVar?.label || 'Auto';
    }
    return activeStreamHeight > 0 ? `${activeStreamHeight}p` : 'HD';
  })();

  // Custom responsive HTML5 / HLS <video> player (no native browser controls)
  return (
    <div className="w-full max-w-full bg-black overflow-hidden">
      <div
        ref={playerContainerRef}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onTouchStart={() => {
          lastTouchTimeRef.current = Date.now();
        }}
        onMouseMove={() => {
          if (Date.now() - lastTouchTimeRef.current < 800) return;
          if (isHolding2xRef.current) return;
          setControlsVisible(true);
          scheduleHideControls();
        }}
        style={
          isFullscreen
            ? { width: '100vw', height: '100dvh', position: 'fixed', inset: 0, zIndex: 9999, background: 'black' }
            : undefined
        }
        className={`bg-black select-none outline-none overflow-hidden ${
          isFullscreen
            ? 'fixed inset-0 z-[9999] w-screen h-[100dvh] flex items-center justify-center'
            : 'relative w-full aspect-video'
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
            if (video.videoHeight > 0) {
              setActiveStreamHeight(video.videoHeight);
            }
            const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
            setDuration(dur);
            if (pendingResumeTimeRef.current !== null) {
              video.currentTime = pendingResumeTimeRef.current;
              setCurrentTime(pendingResumeTimeRef.current);
              pendingResumeTimeRef.current = null;
            } else if (!appliedResume && initialPositionSec > 2 && dur > 0 && initialPositionSec < dur - 3) {
              video.currentTime = initialPositionSec;
              setCurrentTime(initialPositionSec);
              setAppliedResume(true);
            }
            if (pendingResumePlayRef.current) {
              pendingResumePlayRef.current = false;
              video.play().catch(() => {});
            }
          }}
          onResize={() => {
            const video = videoRef.current;
            if (video && video.videoHeight > 0) {
              setActiveStreamHeight(video.videoHeight);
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
            if (effectiveStreamUrl) {
              setStreamError('Unable to play this video format directly in the browser.');
            }
          }}
          className="w-full h-full object-contain bg-black block"
        />

        {/* Transparent Full-Size Tap / Double-Tap / Hold-2x Gesture Overlay (z-10) */}
        <div
          onClick={handleSurfaceClick}
          onPointerDown={handleSurfacePointerDown}
          onPointerMove={handleSurfacePointerMove}
          onPointerUp={handleSurfacePointerEnd}
          onPointerCancel={handleSurfacePointerEnd}
          onContextMenu={(e) => e.preventDefault()}
          className="absolute inset-0 z-10 cursor-pointer touch-pan-y"
          aria-label="Toggle playback controls or hold for 2x speed"
        />

        {/* Press-and-Hold 2x Playback Indicator */}
        {isHolding2x && (
          <div className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 z-30 px-3.5 py-1.5 rounded-xl bg-black/80 border border-amber-400/50 text-amber-400 text-xs font-mono font-bold inline-flex items-center gap-1.5 shadow-lg backdrop-blur-xs">
            <span>2x Speed</span>
            <span aria-hidden="true">&gt;&gt;</span>
          </div>
        )}

        {/* Top Bar Overlay (Back / Exit Fullscreen + Title + Resolution Badge) (z-20) */}
        <div
          onClick={(e) => e.stopPropagation()}
          className={`absolute inset-x-0 top-0 z-20 bg-gradient-to-b from-black/85 via-black/45 to-transparent px-3 sm:px-4 pt-2.5 pb-6 text-white flex items-center justify-between gap-2 transition-opacity duration-200 ${
            showOverlay ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {isFullscreen && (
              <button
                type="button"
                onClick={exitFullscreen}
                aria-label="Exit fullscreen"
                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl bg-black/45 hover:bg-white/20 text-white shrink-0 transition"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            )}
            <span className="text-xs sm:text-sm font-semibold text-white truncate drop-shadow-xs">
              {title}
            </span>
          </div>
          <span className="px-2 py-0.5 rounded-md bg-black/55 border border-white/15 text-[10px] font-mono font-semibold text-amber-300 shrink-0">
            {activeResolutionBadge}
          </span>
        </div>

        {/* Double-Tap -10s / +10s Visual Feedback */}
        {skipOverlay && (
          <div
            className={`pointer-events-none absolute top-1/2 -translate-y-1/2 z-20 flex flex-col items-center justify-center px-4 py-2.5 rounded-2xl bg-black/75 text-white font-mono text-sm font-bold backdrop-blur-xs ${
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

        {/* Center Play / Pause Tap Button (z-20) */}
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

        {/* Bottom Overlay Study Controls Bar (z-20) */}
        <div
          onClick={(e) => e.stopPropagation()}
          className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/75 to-transparent pt-8 pb-2.5 px-3 sm:px-4 text-white transition-opacity duration-200 ${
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
            <div className="flex items-center gap-0.5 sm:gap-1.5 min-w-0">
              <button
                type="button"
                onClick={togglePlay}
                aria-label={playing ? 'Pause' : 'Play'}
                className="min-h-[36px] min-w-[34px] flex items-center justify-center rounded-lg hover:bg-white/15 text-white transition"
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

            {/* Right Group: Volume Slider + Mute, Speed Menu, Quality/Settings Gear, Fullscreen */}
            <div className="flex items-center gap-1 sm:gap-1.5 ml-auto">
              {/* Mute + Volume Slider */}
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handleToggleMute}
                  aria-label={muted || volume === 0 ? 'Unmute' : 'Mute'}
                  className="min-h-[36px] min-w-[32px] flex items-center justify-center rounded-lg hover:bg-white/15 text-slate-200 transition"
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
                  className="w-11 sm:w-20 h-1 accent-amber-400 cursor-pointer"
                />
              </div>

              {/* Playback Speed Menu */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setQualityMenuOpen(false);
                    setSpeedMenuOpen((o) => !o);
                  }}
                  aria-label="Playback speed"
                  aria-expanded={speedMenuOpen}
                  className={`min-h-[32px] px-2 rounded-lg text-[11px] sm:text-xs font-mono font-bold transition ${
                    speedMenuOpen ? 'bg-amber-400 text-[#0A192F]' : 'bg-white/15 hover:bg-white/25 text-white'
                  }`}
                >
                  {speed}x
                </button>

                {speedMenuOpen && (
                  <div className="absolute right-0 bottom-full mb-2 w-32 max-h-44 sm:max-h-60 overflow-y-auto rounded-xl bg-[#0A192F]/95 border border-white/15 shadow-2xl p-1.5 flex flex-col gap-0.5 backdrop-blur-md z-30">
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

              {/* Quality / Settings Gear Selector */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setSpeedMenuOpen(false);
                    setQualityMenuOpen((o) => !o);
                  }}
                  aria-label="Video quality settings"
                  aria-expanded={qualityMenuOpen}
                  title={`Quality: ${activeResolutionBadge}`}
                  className={`min-h-[32px] px-2 rounded-lg text-[11px] font-mono font-semibold flex items-center gap-1 transition ${
                    qualityMenuOpen ? 'bg-amber-400 text-[#0A192F]' : 'bg-white/15 hover:bg-white/25 text-white'
                  }`}
                >
                  <Settings className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">{activeResolutionBadge}</span>
                </button>

                {qualityMenuOpen && (
                  <div className="absolute right-0 bottom-full mb-2 w-44 max-h-44 sm:max-h-60 overflow-y-auto rounded-xl bg-[#0A192F]/95 border border-white/15 shadow-2xl p-1.5 flex flex-col gap-0.5 backdrop-blur-md z-30">
                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Video Quality
                    </div>

                    {hlsLevels.length > 1 ? (
                      <>
                        <button
                          type="button"
                          onClick={() => handleHlsLevelSelect(-1)}
                          className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-between transition ${
                            selectedHlsLevel === -1
                              ? 'bg-amber-400 text-[#0A192F]'
                              : 'text-slate-200 hover:bg-white/10'
                          }`}
                        >
                          <span>
                            Auto{activeStreamHeight > 0 ? ` (${activeStreamHeight}p)` : ''}
                          </span>
                          {selectedHlsLevel === -1 && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                        {hlsLevels.map((lvl) => (
                          <button
                            key={lvl.index}
                            type="button"
                            onClick={() => handleHlsLevelSelect(lvl.index)}
                            className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-mono font-semibold flex items-center justify-between transition ${
                              selectedHlsLevel === lvl.index
                                ? 'bg-amber-400 text-[#0A192F]'
                                : 'text-slate-200 hover:bg-white/10'
                            }`}
                          >
                            <span>{lvl.label}</span>
                            {selectedHlsLevel === lvl.index && <Check className="w-3.5 h-3.5 shrink-0" />}
                          </button>
                        ))}
                      </>
                    ) : manualVariants.length > 1 ? (
                      manualVariants.map((variant) => {
                        const isSelected = variant.url === effectiveStreamUrl;
                        return (
                          <button
                            key={variant.slot}
                            type="button"
                            onClick={() => handleManualVariantSelect(variant.url)}
                            className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-between transition ${
                              isSelected
                                ? 'bg-amber-400 text-[#0A192F]'
                                : 'text-slate-200 hover:bg-white/10'
                            }`}
                          >
                            <span>
                              {variant.label}
                              {isSelected && activeStreamHeight > 0 ? ` (${activeStreamHeight}p)` : ''}
                            </span>
                            {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                          </button>
                        );
                      })
                    ) : (
                      <div className="px-2.5 py-2 rounded-lg bg-white/5 text-xs text-slate-200 flex items-center justify-between">
                        <span>{activeStreamHeight > 0 ? `${activeStreamHeight}p` : 'Original Source'}</span>
                        <Check className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Fullscreen / Landscape Toggle */}
              <button
                type="button"
                onClick={toggleFullscreen}
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                className="min-h-[36px] min-w-[34px] flex items-center justify-center rounded-lg hover:bg-white/15 text-white transition"
              >
                {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Stream Error Banner (if playback fails - never expose resource URL) */}
      {streamError && (
        <div className="bg-[#0A192F] border-t border-white/10 px-3 sm:px-4 py-2.5 flex items-center gap-2 text-xs text-amber-300">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{streamError}</span>
        </div>
      )}
    </div>
  );
};
