import React, { useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import { AlertCircle, ExternalLink, Film } from 'lucide-react';
import { loadLocalVideoObjectUrl } from '../lib/idbVideoStore';
import { resolveVideoSource } from '../lib/videoSource';

interface SmartVideoPlayerProps {
  url?: string | null;
  title: string;
  initialPositionSec?: number;
  onProgressTick?: (currentSec: number, durationSec: number) => void;
  onVideoEnded?: (durationSec: number) => void;
}

const SPEED_OPTIONS = [1, 1.25, 1.5, 2] as const;

export const SmartVideoPlayer: React.FC<SmartVideoPlayerProps> = ({
  url,
  title,
  initialPositionSec = 0,
  onProgressTick,
  onVideoEnded,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const resolved = useMemo(() => resolveVideoSource(url), [url]);

  const [speed, setSpeed] = useState<number>(1);
  const [resolvedStreamUrl, setResolvedStreamUrl] = useState<string>('');
  const [streamError, setStreamError] = useState<string | null>(null);
  const [appliedResume, setAppliedResume] = useState<boolean>(false);

  // Reset per-video state when source changes
  useEffect(() => {
    setStreamError(null);
    setAppliedResume(false);
    setSpeed(1);
  }, [url]);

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

  // Wire up HTML5 / HLS (.m3u8) video playback
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !resolvedStreamUrl) return;
    if (resolved.kind !== 'direct_video' && resolved.kind !== 'hls') return;

    let hls: Hls | null = null;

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
            setStreamError('Unable to load HLS (.m3u8) stream. Try opening the source link directly.');
          }
        });
      } else {
        setStreamError('HLS (.m3u8) playback is not supported in this browser.');
      }
    } else {
      video.src = resolvedStreamUrl;
    }

    video.playbackRate = speed;
    video.play().catch(() => {
      // Browser autoplay policy blocked unmuted autoplay; native controls remain active for user click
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

  const handleSpeedSelect = (nextRate: number) => {
    setSpeed(nextRate);
    if (videoRef.current) {
      videoRef.current.playbackRate = nextRate;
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
      <div className="w-full max-w-full bg-[#061021] overflow-hidden">
        <div className="relative w-full aspect-video bg-black">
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

  // Direct HTML5 / HLS <video> player (.mp4, .webm, .m3u8, uploaded video files)
  return (
    <div className="w-full max-w-full bg-[#061021] overflow-hidden">
      <div className="relative w-full aspect-video bg-black">
        <video
          ref={videoRef}
          controls
          playsInline
          autoPlay
          preload="metadata"
          onLoadedMetadata={() => {
            const video = videoRef.current;
            if (!video) return;
            video.playbackRate = speed;
            if (!appliedResume && initialPositionSec > 2 && Number.isFinite(video.duration) && initialPositionSec < video.duration - 3) {
              video.currentTime = initialPositionSec;
              setAppliedResume(true);
            }
          }}
          onRateChange={() => {
            if (videoRef.current) {
              setSpeed(videoRef.current.playbackRate);
            }
          }}
          onTimeUpdate={() => {
            const video = videoRef.current;
            if (!video || !onProgressTick) return;
            const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
            onProgressTick(video.currentTime, dur);
          }}
          onEnded={() => {
            const video = videoRef.current;
            if (!video || !onVideoEnded) return;
            const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : video.currentTime;
            onVideoEnded(dur);
          }}
          onError={() => {
            if (resolvedStreamUrl) {
              setStreamError('Unable to play this video format directly in the browser.');
            }
          }}
          className="w-full h-full object-contain bg-black block"
        />
      </div>

      {/* Playback Speed Controls & Error Fallback */}
      <div className="bg-[#0A192F] border-t border-white/10 px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-white">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold text-slate-300 mr-1">Speed:</span>
          {SPEED_OPTIONS.map((rate) => (
            <button
              key={rate}
              type="button"
              onClick={() => handleSpeedSelect(rate)}
              className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-mono font-semibold transition-colors ${
                speed === rate
                  ? 'bg-amber-400 text-[#0A192F]'
                  : 'bg-white/10 text-slate-200 hover:bg-white/20'
              }`}
            >
              {rate}x
            </button>
          ))}
        </div>

        {streamError && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-amber-300">
            <span className="inline-flex items-center gap-1">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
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
    </div>
  );
};
