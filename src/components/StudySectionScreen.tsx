import React, { useState } from 'react';
import { ArrowLeft, CheckCircle2, Download, FileText, KeyRound, Lock, Play, Plus, Video } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { MaterialCategory, StudyMaterial } from '../types';

interface StudySectionScreenProps {
  category: MaterialCategory;
  title: string;
  materials: StudyMaterial[];
  isAdmin?: boolean;
  isBatchUnlocked?: boolean;
  onRequestUnlock?: () => void;
  onBack: () => void;
  onPlayLecture: (lecture: StudyMaterial) => void;
  onOpenPdf: (material: StudyMaterial) => void;
  onRefresh: () => void;
  onAddContent?: () => void;
}

export const StudySectionScreen: React.FC<StudySectionScreenProps> = ({
  category,
  title,
  materials,
  isAdmin = false,
  isBatchUnlocked = false,
  onRequestUnlock,
  onBack,
  onPlayLecture,
  onOpenPdf,
  onRefresh,
  onAddContent,
}) => {
  const hasAccess = isAdmin || isBatchUnlocked;
  const [selectedSubject, setSelectedSubject] = useState<string>('All');
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const filteredByCategory = materials.filter((m) => m.category === category);
  const subjects = ['All', ...Array.from(new Set(filteredByCategory.map((m) => m.subject)))];
  const visible =
    selectedSubject === 'All'
      ? filteredByCategory
      : filteredByCategory.filter((m) => m.subject === selectedSubject);

  const handleToggleDpp = async (mat: StudyMaterial) => {
    setTogglingId(mat.id);
    try {
      await apiRequest('/api/progress/dpp', {
        method: 'POST',
        body: JSON.stringify({
          materialId: mat.id,
          completed: mat.is_dpp_completed !== 1,
        }),
      });
      onRefresh();
    } finally {
      setTogglingId(null);
    }
  };

  return (
    <div className="min-h-screen w-full max-w-[100vw] overflow-x-clip bg-slate-50 pb-24">
      <header className="sticky top-0 z-30 bg-[#0A192F] text-white border-b border-white/10">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center rounded-xl hover:bg-white/10 shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="font-display text-lg font-bold truncate">{title}</h1>
            </div>
          </div>
          {isAdmin && onAddContent && (
            <button
              type="button"
              onClick={onAddContent}
              className="min-h-[36px] px-3 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold flex items-center gap-1.5 shrink-0"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>Add Content</span>
            </button>
          )}
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 pt-5 space-y-5">
        {!hasAccess ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 sm:p-10 text-center max-w-xl mx-auto space-y-3">
            <Lock className="w-9 h-9 text-amber-500 mx-auto" />
            <h2 className="font-display text-base sm:text-lg font-bold text-[#0A192F]">{title} Locked</h2>
            <p className="text-xs text-slate-500">
              Enter your Prime Study Access Key to unlock and view {title.toLowerCase()}.
            </p>
            <button
              type="button"
              onClick={() => onRequestUnlock?.()}
              className="min-h-[42px] px-5 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold inline-flex items-center gap-1.5"
            >
              <KeyRound className="w-4 h-4" />
              <span>Purchase</span>
            </button>
          </div>
        ) : (
          <>
            {subjects.length > 1 && (
              <div className="flex flex-wrap items-center gap-2">
                {subjects.map((subj) => (
                  <button
                    key={subj}
                    type="button"
                    onClick={() => setSelectedSubject(subj)}
                    className={`min-h-[40px] px-3.5 sm:px-4 py-1.5 rounded-xl text-xs font-semibold transition ${
                      selectedSubject === subj
                        ? 'bg-[#0A192F] text-amber-400'
                        : 'bg-white border border-slate-200 text-slate-700 hover:border-[#0A192F]'
                    }`}
                  >
                    {subj}
                  </button>
                ))}
              </div>
            )}

            {visible.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-8 sm:p-10 text-center max-w-xl mx-auto">
                <FileText className="w-9 h-9 text-slate-400 mx-auto" />
                <h2 className="font-display text-base font-bold text-[#0A192F] mt-3">
                  No {title.toLowerCase()} available yet
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Uploaded {title.toLowerCase()} will appear here once added.
                </p>
                {isAdmin && onAddContent && (
                  <button
                    type="button"
                    onClick={onAddContent}
                    className="mt-4 min-h-[42px] px-5 rounded-xl bg-[#0A192F] text-amber-400 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Add {title}</span>
                  </button>
                )}
              </div>
            ) : (
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
            {visible.map((item) => {
              const isLecture = item.category === 'lectures';
              const isDpp = item.category === 'dpps';
              const metaParts = [
                item.subject,
                `Chapter ${item.chapter_number}`,
                item.file_size_label || undefined,
              ].filter(Boolean);
              return (
                <div
                  key={item.id}
                  className="min-w-0 bg-white rounded-2xl border border-slate-200 overflow-hidden flex flex-col justify-between"
                >
                  {isLecture && (
                    <div className="relative aspect-video bg-[#0A192F]">
                      {item.thumbnail_url ? (
                        <img
                          src={item.thumbnail_url}
                          alt={item.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full bg-gradient-to-br from-[#061021] via-[#0A192F] to-[#112240] flex items-center justify-center">
                          <Video className="w-9 h-9 text-amber-400/75" />
                        </div>
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent flex items-end justify-between gap-2 p-3 text-white text-xs">
                        <span className="font-semibold text-amber-400 truncate">{item.subject}</span>
                        {item.file_size_label && (
                          <span className="font-mono tabular-nums shrink-0">{item.file_size_label}</span>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="p-4 sm:p-5 flex-1 flex flex-col justify-between gap-4 min-w-0">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-amber-600 break-words">
                        {metaParts.join(' · ')}
                      </div>
                      <h3 className="font-display text-base font-bold text-[#0A192F] mt-1 break-words">{item.title}</h3>
                      {item.description && (
                        <p className="text-xs text-slate-600 mt-1.5 leading-relaxed break-words">{item.description}</p>
                      )}
                      {item.teacher_name && (
                        <div className="text-[11px] text-slate-500 mt-2 truncate">Educator: {item.teacher_name}</div>
                      )}
                    </div>

                    <div className="space-y-2">
                      {isLecture ? (
                        <button
                          type="button"
                          onClick={() => onPlayLecture(item)}
                          className="w-full min-h-[44px] rounded-xl bg-[#0A192F] text-white text-xs font-semibold flex items-center justify-center gap-2 hover:bg-[#112240] transition"
                        >
                          <Play className="w-4 h-4 text-amber-400" />
                          <span>
                            {item.is_completed === 1
                              ? 'Rewatch Lecture'
                              : (item.watched_seconds || 0) > 0
                                ? 'Resume Lecture'
                                : 'Watch Lecture'}
                          </span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onOpenPdf(item)}
                          className="w-full min-h-[44px] rounded-xl bg-[#0A192F] text-white text-xs font-semibold flex items-center justify-center gap-2 hover:bg-[#112240] transition"
                        >
                          <Download className="w-4 h-4 text-amber-400" />
                          <span>View &amp; Download PDF</span>
                        </button>
                      )}

                      {isDpp && (
                        <button
                          type="button"
                          disabled={togglingId === item.id}
                          onClick={() => handleToggleDpp(item)}
                          className={`w-full min-h-[40px] rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 border transition ${
                            item.is_dpp_completed === 1
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                              : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-[#0A192F]'
                          }`}
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>{item.is_dpp_completed === 1 ? 'DPP Completed' : 'Mark DPP Solved'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
            )}
          </>
        )}
      </main>
    </div>
  );
};
