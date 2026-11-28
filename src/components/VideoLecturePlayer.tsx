import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  FileText,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { StudyMaterial } from '../types';

interface VideoLecturePlayerProps {
  lecture: StudyMaterial;
  relatedMaterials: StudyMaterial[];
  onClose: () => void;
  onProgressUpdated: () => void;
  onOpenMaterial: (material: StudyMaterial) => void;
}

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export const VideoLecturePlayer: React.FC<VideoLecturePlayerProps> = ({
  lecture,
  relatedMaterials,
  onClose,
  onProgressUpdated,
  onOpenMaterial,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const isInternalStream = !lecture.video_url || lecture.video_url.startsWith('internal-lesson://');

  const initialDuration = lecture.duration_seconds > 0 ? lecture.duration_seconds : 1800;
  const startPos = Math.min(lecture.watched_seconds || 0, Math.max(0, initialDuration - 5));

  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [currentTime, setCurrentTime] = useState<number>(startPos);
  const [duration, setDuration] = useState<number>(initialDuration);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [completed, setCompleted] = useState(lecture.is_completed === 1);

  const saveProgress = async (pos: number, dur: number, done: boolean) => {
    try {
      await apiRequest('/api/progress/lecture', {
        method: 'POST',
        body: JSON.stringify({
          materialId: lecture.id,
          watchedSeconds: Math.floor(pos),
          durationSeconds: Math.floor(dur),
          completed: done,
        }),
      });
      onProgressUpdated();
    } catch {
      // ignore transient error
    }
  };

  // Internal Board Lesson Stream ticker when no external MP4 is attached
  useEffect(() => {
    if (!isInternalStream || !playing) return;
    const interval = window.setInterval(() => {
      setCurrentTime((prev) => {
        const next = Math.min(duration, prev + speed);
        if (next >= duration - 10 && !completed) {
          setCompleted(true);
          saveProgress(next, duration, true);
        }
        return next;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [isInternalStream, playing, speed, duration, completed]);

  // Periodic progress persistence every 8 seconds while playing
  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      saveProgress(currentTime, duration, completed || currentTime >= duration * 0.9);
    }, 8000);
    return () => window.clearInterval(id);
  }, [playing, currentTime, duration, completed]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Resume position on native <video> metadata load
  const handleLoadedMetadata = () => {
    if (!videoRef.current) return;
    const vidDur = videoRef.current.duration || initialDuration;
    setDuration(vidDur);
    if (startPos > 0 && startPos < vidDur - 3) {
      videoRef.current.currentTime = startPos;
      setCurrentTime(startPos);
    }
    videoRef.current.playbackRate = speed;
  };

  const togglePlay = () => {
    if (isInternalStream) {
      setPlaying((p) => !p);
      return;
    }
    if (!videoRef.current) return;
    if (videoRef.current.paused) {
      videoRef.current.play().catch(() => {});
      setPlaying(true);
    } else {
      videoRef.current.pause();
      setPlaying(false);
    }
  };

  const handleSpeedChange = (nextSpeed: number) => {
    setSpeed(nextSpeed);
    if (videoRef.current) {
      videoRef.current.playbackRate = nextSpeed;
    }
  };

  const handleSeek = (nextSec: number) => {
    setCurrentTime(nextSec);
    if (videoRef.current) {
      videoRef.current.currentTime = nextSec;
    }
  };

  const toggleFullscreen = async () => {
    if (!containerRef.current) return;
    try {
      if (!document.fullscreenElement) {
        await containerRef.current.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Fullscreen unavailable in restricted iframe
    }
  };

  const handleMarkCompleted = async () => {
    setCompleted(true);
    await saveProgress(duration, duration, true);
  };

  const handleClose = async () => {
    await saveProgress(currentTime, duration, completed || currentTime >= duration * 0.9);
    onClose();
  };

  const lessonNotes = (lecture.content_body || lecture.description || '')
    .split('\n')
    .filter(Boolean);

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-0 sm:p-4 overflow-y-auto overflow-x-hidden">
      <div className="w-full max-w-4xl bg-white sm:rounded-2xl overflow-hidden shadow-2xl border border-slate-200 flex flex-col max-h-screen sm:max-h-[92vh]">
        {/* Player Top Header */}
        <div className="bg-[#0A192F] text-white px-4 py-3 flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-[11px] text-amber-400 font-semibold truncate">
              {lecture.subject} · Chapter {lecture.chapter_number}
              {lecture.teacher_name ? ` · ${lecture.teacher_name}` : ''}
            </div>
            <h3 className="font-display text-sm sm:text-base font-bold truncate">{lecture.title}</h3>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close lecture player"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-white/10 text-slate-200 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Video Viewport */}
        <div ref={containerRef} className="relative bg-[#061021] w-full flex flex-col justify-between overflow-hidden">
          {!isInternalStream ? (
            <video
              ref={videoRef}
              src={lecture.video_url}
              poster={lecture.thumbnail_url}
              muted={muted}
              playsInline
              onLoadedMetadata={handleLoadedMetadata}
              onTimeUpdate={() => {
                if (videoRef.current) {
                  setCurrentTime(videoRef.current.currentTime);
                }
              }}
              onEnded={() => {
                setPlaying(false);
                setCompleted(true);
                saveProgress(duration, duration, true);
              }}
              onClick={togglePlay}
              className="w-full aspect-video object-contain cursor-pointer"
            />
          ) : (
            <div
              onClick={togglePlay}
              className="relative w-full min-h-[220px] sm:aspect-video cursor-pointer flex flex-col justify-between p-4 sm:p-8 bg-gradient-to-br from-[#061021] via-[#0A192F] to-[#112240]"
            >
              {lecture.thumbnail_url && (
                <img
                  src={lecture.thumbnail_url}
                  alt={lecture.title}
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 w-full h-full object-cover opacity-20 pointer-events-none"
                />
              )}
              <div className="relative z-10 flex items-center justify-between gap-2 text-xs text-slate-300">
                <span className="font-semibold text-amber-400 truncate">ABHAY BATCH Smart Board</span>
                <span className="tabular-nums shrink-0">
                  {startPos > 0 ? `Resumed at ${formatTime(startPos)}` : lecture.file_size_label}
                </span>
              </div>

              <div className="relative z-10 my-3 max-w-2xl min-w-0">
                <h4 className="font-display text-base sm:text-2xl font-bold text-white leading-snug break-words">
                  {lecture.title}
                </h4>
                <div className="mt-2.5 space-y-1 bg-[#061021]/80 border border-white/10 rounded-xl p-3 text-[11px] sm:text-sm text-slate-200 font-mono break-words">
                  {lessonNotes.slice(0, 4).map((line, i) => (
                    <div key={i}>{line}</div>
                  ))}
                </div>
              </div>

              <div className="relative z-10 flex items-center justify-center">
                {!playing && (
                  <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-amber-400 text-[#0A192F] flex items-center justify-center shadow-lg">
                    <Play className="w-5 h-5 sm:w-6 sm:h-6 ml-0.5 fill-current" />
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Custom Video Controls Bar */}
          <div className="bg-[#0A192F]/95 border-t border-white/10 px-3 sm:px-4 py-2.5 text-white space-y-2">
            <input
              type="range"
              min={0}
              max={duration}
              value={Math.min(currentTime, duration)}
              onChange={(e) => handleSeek(Number(e.target.value))}
              aria-label="Seek lecture timeline"
              className="w-full accent-amber-400 h-1.5 cursor-pointer"
            />
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={togglePlay}
                  className="min-h-[40px] min-w-[40px] px-2.5 rounded-lg bg-amber-400 text-[#0A192F] font-semibold text-xs flex items-center gap-1.5"
                >
                  {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                  <span>{playing ? 'Pause' : 'Play'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSeek(0)}
                  title="Restart"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-white/10 text-slate-300"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
                {!isInternalStream && (
                  <button
                    type="button"
                    onClick={() => setMuted((m) => !m)}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-white/10 text-slate-300"
                  >
                    {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                  </button>
                )}
                <span className="text-xs font-mono tabular-nums text-slate-300 ml-1">
                  {formatTime(currentTime)} / {formatTime(duration)}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1">
                {[0.75, 1, 1.25, 1.5, 2].map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => handleSpeedChange(rate)}
                    className={`px-2 py-1.5 rounded-lg text-[11px] font-mono font-semibold transition-colors ${
                      speed === rate
                        ? 'bg-amber-400 text-[#0A192F]'
                        : 'bg-white/10 text-slate-300 hover:bg-white/20'
                    }`}
                  >
                    {rate}x
                  </button>
                ))}
                <button
                  type="button"
                  onClick={toggleFullscreen}
                  aria-label="Toggle fullscreen"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-white/10 text-slate-200"
                >
                  {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Lecture Details & Related Study Materials */}
        <div className="p-4 sm:p-6 overflow-y-auto overflow-x-hidden space-y-5 bg-slate-50">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 rounded-xl border border-slate-200">
            <div className="min-w-0">
              <h4 className="font-display text-base font-bold text-[#0A192F] break-words">{lecture.title}</h4>
              <p className="text-xs sm:text-sm text-slate-600 mt-1 leading-relaxed break-words">{lecture.description}</p>
            </div>
            <button
              type="button"
              onClick={handleMarkCompleted}
              disabled={completed}
              className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 shrink-0 transition ${
                completed
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-[#0A192F] text-white hover:bg-[#112240]'
              }`}
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{completed ? 'Lecture Completed' : 'Mark Completed'}</span>
            </button>
          </div>

          <div>
            <h5 className="font-display text-sm font-bold text-[#0A192F] mb-2.5">
              Related Study Materials ({lecture.subject})
            </h5>
            {relatedMaterials.length === 0 ? (
              <p className="text-xs text-slate-500 bg-white rounded-xl border border-slate-200 p-4">
                No additional PDFs linked to this subject yet.
              </p>
            ) : (
              <div className="grid sm:grid-cols-2 gap-3">
                {relatedMaterials.map((mat) => (
                  <button
                    key={mat.id}
                    type="button"
                    onClick={() => onOpenMaterial(mat)}
                    className="min-w-0 w-full text-left bg-white p-3.5 rounded-xl border border-slate-200 hover:border-[#0A192F] transition flex items-center gap-3"
                  >
                    <div className="w-10 h-10 rounded-lg bg-[#0A192F]/5 text-[#0A192F] flex items-center justify-center shrink-0">
                      <FileText className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-[#0A192F] truncate">{mat.title}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                        {mat.category.toUpperCase()}
                        {mat.file_size_label ? ` · ${mat.file_size_label}` : ''}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
