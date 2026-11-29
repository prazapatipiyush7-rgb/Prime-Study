import React, { useRef, useState } from 'react';
import { CheckCircle2, FileText, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { StudyMaterial } from '../types';
import { SmartVideoPlayer } from './SmartVideoPlayer';

interface VideoLecturePlayerProps {
  lecture: StudyMaterial;
  relatedMaterials: StudyMaterial[];
  onClose: () => void;
  onProgressUpdated: () => void;
  onOpenMaterial: (material: StudyMaterial) => void;
}

export const VideoLecturePlayer: React.FC<VideoLecturePlayerProps> = ({
  lecture,
  relatedMaterials,
  onClose,
  onProgressUpdated,
  onOpenMaterial,
}) => {
  const initialDuration = lecture.duration_seconds > 0 ? lecture.duration_seconds : 1800;
  const startPos = Math.min(lecture.watched_seconds || 0, Math.max(0, initialDuration - 5));

  const [completed, setCompleted] = useState(lecture.is_completed === 1);
  const progressStateRef = useRef<{ currentSec: number; durationSec: number; lastSavedAt: number }>({
    currentSec: startPos,
    durationSec: initialDuration,
    lastSavedAt: 0,
  });

  const saveProgress = async (pos: number, dur: number, done: boolean) => {
    try {
      await apiRequest('/api/progress/lecture', {
        method: 'POST',
        body: JSON.stringify({
          materialId: lecture.id,
          watchedSeconds: Math.floor(pos),
          durationSeconds: Math.floor(dur > 0 ? dur : initialDuration),
          completed: done,
        }),
      });
      onProgressUpdated();
    } catch {
      // ignore transient error
    }
  };

  const handleProgressTick = (currentSec: number, durationSec: number) => {
    const effectiveDur = durationSec > 0 ? durationSec : progressStateRef.current.durationSec;
    progressStateRef.current.currentSec = currentSec;
    progressStateRef.current.durationSec = effectiveDur;

    const now = Date.now();
    const isNearlyDone = effectiveDur > 0 && currentSec >= effectiveDur * 0.9;
    if (isNearlyDone && !completed) {
      setCompleted(true);
      progressStateRef.current.lastSavedAt = now;
      saveProgress(currentSec, effectiveDur, true);
      return;
    }

    if (now - progressStateRef.current.lastSavedAt >= 8000) {
      progressStateRef.current.lastSavedAt = now;
      saveProgress(currentSec, effectiveDur, completed || isNearlyDone);
    }
  };

  const handleVideoEnded = (durationSec: number) => {
    const effectiveDur = durationSec > 0 ? durationSec : progressStateRef.current.durationSec;
    progressStateRef.current.currentSec = effectiveDur;
    progressStateRef.current.durationSec = effectiveDur;
    setCompleted(true);
    saveProgress(effectiveDur, effectiveDur, true);
  };

  const handleMarkCompleted = async () => {
    const dur = progressStateRef.current.durationSec || initialDuration;
    setCompleted(true);
    await saveProgress(dur, dur, true);
  };

  const handleClose = async () => {
    const { currentSec, durationSec } = progressStateRef.current;
    if (currentSec > startPos || completed) {
      await saveProgress(
        currentSec,
        durationSec,
        completed || (durationSec > 0 && currentSec >= durationSec * 0.9)
      );
    }
    onClose();
  };

  const lessonNotes = (lecture.content_body || '').split('\n').filter(Boolean);

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-start sm:items-center justify-center p-0 sm:p-4 overflow-y-auto overflow-x-hidden">
      <div className="w-full max-w-4xl bg-white sm:rounded-2xl overflow-hidden shadow-2xl border-0 sm:border sm:border-slate-200 flex flex-col h-full sm:h-auto sm:max-h-[92vh]">
        {/* Player Top Header */}
        <div className="bg-[#0A192F] text-white px-4 py-3 flex items-center justify-between gap-3 shrink-0">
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

        {/* Responsive 16:9 Smart Video Player */}
        <div className="w-full shrink-0">
          <SmartVideoPlayer
            url={lecture.video_url}
            title={lecture.title}
            initialPositionSec={startPos}
            onProgressTick={handleProgressTick}
            onVideoEnded={handleVideoEnded}
          />
        </div>

        {/* Lecture Details & Related Study Materials */}
        <div className="p-4 sm:p-6 overflow-y-auto overflow-x-hidden space-y-5 bg-slate-50 flex-1 min-h-0">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 rounded-xl border border-slate-200">
            <div className="min-w-0">
              <h4 className="font-display text-base font-bold text-[#0A192F] break-words">{lecture.title}</h4>
              {lecture.description && (
                <p className="text-xs sm:text-sm text-slate-600 mt-1 leading-relaxed break-words">
                  {lecture.description}
                </p>
              )}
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

          {lessonNotes.length > 0 && (
            <div className="bg-white p-4 rounded-xl border border-slate-200 space-y-1.5">
              <h5 className="font-display text-xs font-bold uppercase tracking-wide text-slate-500">
                Lecture Notes & Key Points
              </h5>
              <div className="text-xs sm:text-sm text-slate-700 space-y-1 leading-relaxed break-words">
                {lessonNotes.map((line, i) => (
                  <p key={i}>{line}</p>
                ))}
              </div>
            </div>
          )}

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
