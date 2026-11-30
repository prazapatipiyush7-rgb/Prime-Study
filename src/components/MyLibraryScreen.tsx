import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, BookOpen, Download, FileText, KeyRound, Lock, Plus } from 'lucide-react';
import { AdminTab, Course, StudyMaterial } from '../types';
import { BrandMark, DEFAULT_COURSE_BANNER } from './BrandMark';
import { TestsView } from './TestsView';

interface MyLibraryScreenProps {
  initialTab?: 0 | 1 | 2;
  courses: Course[];
  ebooks: StudyMaterial[];
  isAdmin?: boolean;
  isBatchUnlocked?: boolean;
  onRequestUnlock?: () => void;
  onBack: () => void;
  onViewCourse: (courseId: string) => void;
  onOpenEbook: (material: StudyMaterial) => void;
  onTestCompleted: () => void;
  onAddContent?: (tab: AdminTab) => void;
}

export const MyLibraryScreen: React.FC<MyLibraryScreenProps> = ({
  initialTab = 0,
  courses,
  ebooks,
  isAdmin = false,
  isBatchUnlocked = false,
  onRequestUnlock,
  onBack,
  onViewCourse,
  onOpenEbook,
  onTestCompleted,
  onAddContent,
}) => {
  const hasAccess = isAdmin || isBatchUnlocked;
  // Exact 3 tabs in exact order: 1. Courses, 2. Tests, 3. E-Books
  const [activeTab, setActiveTab] = useState<number>(initialTab);
  const [failedBanners, setFailedBanners] = useState<Record<string, boolean>>({});
  const pointerStartX = useRef<number | null>(null);
  const pointerStartY = useRef<number | null>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const handleTouchStart = (e: React.TouchEvent) => {
    pointerStartX.current = e.touches[0].clientX;
    pointerStartY.current = e.touches[0].clientY;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (pointerStartX.current === null || pointerStartY.current === null) return;
    const dx = e.changedTouches[0].clientX - pointerStartX.current;
    const dy = e.changedTouches[0].clientY - pointerStartY.current;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      if (dx < 0 && activeTab < 2) setActiveTab((t) => t + 1);
      if (dx > 0 && activeTab > 0) setActiveTab((t) => t - 1);
    }
    pointerStartX.current = null;
    pointerStartY.current = null;
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') return;
    pointerStartX.current = e.clientX;
    pointerStartY.current = e.clientY;
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') return;
    if (pointerStartX.current === null || pointerStartY.current === null) return;
    const dx = e.clientX - pointerStartX.current;
    const dy = e.clientY - pointerStartY.current;
    if (Math.abs(dx) > 64 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      if (dx < 0 && activeTab < 2) setActiveTab((t) => t + 1);
      if (dx > 0 && activeTab > 0) setActiveTab((t) => t - 1);
    }
    pointerStartX.current = null;
    pointerStartY.current = null;
  };

  const tabs = ['Courses', 'Tests', 'E-Books'];

  return (
    <div className="min-h-screen w-full max-w-[100vw] overflow-x-clip bg-slate-50 pb-24 flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 bg-[#0A192F] text-white border-b border-white/10">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBack}
              aria-label="Go back"
              className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center rounded-xl hover:bg-white/10 shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <h1 className="font-display text-lg font-bold tracking-tight truncate">My Library</h1>
          </div>
          {isAdmin && onAddContent ? (
            <button
              type="button"
              onClick={() => onAddContent(activeTab === 0 ? 'course' : activeTab === 1 ? 'tests' : 'content')}
              className="min-h-[36px] px-3 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold flex items-center gap-1.5 shrink-0"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>Add Content</span>
            </button>
          ) : !hasAccess ? (
            <button
              type="button"
              onClick={() => onRequestUnlock?.()}
              className="min-h-[36px] px-3 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold flex items-center gap-1.5 shrink-0"
            >
              <KeyRound className="w-3.5 h-3.5 shrink-0" />
              <span>Purchase</span>
            </button>
          ) : null}
        </div>

        {/* Swipeable Tab Labels */}
        <div className="max-w-6xl mx-auto px-4 sm:px-6 grid grid-cols-3 border-t border-white/10">
          {tabs.map((label, idx) => {
            const isActive = activeTab === idx;
            return (
              <button
                key={label}
                type="button"
                onClick={() => setActiveTab(idx)}
                className={`relative min-h-[44px] min-w-0 py-3 px-1 text-xs sm:text-sm font-semibold transition-colors truncate ${
                  isActive ? 'text-amber-400' : 'text-slate-300 hover:text-white'
                }`}
              >
                {label}
                {isActive && <span className="absolute bottom-0 left-3 right-3 h-0.5 bg-amber-400 rounded-full" />}
              </button>
            );
          })}
        </div>
      </header>

      {/* Horizontally Swipeable Content Viewport */}
      <div
        className="flex-1 w-full max-w-full min-w-0 overflow-hidden select-none sm:select-auto"
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
      >
        <div
          className="flex w-full transition-transform duration-300 ease-out h-full"
          style={{ transform: `translateX(-${activeTab * 100}%)` }}
        >
          {/* Slide 1: Courses */}
          <div className="w-full min-w-0 shrink-0 px-4 sm:px-6 py-5 sm:py-6">
            <div className="max-w-6xl mx-auto">
              {courses.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-200 p-8 sm:p-10 text-center max-w-xl mx-auto">
                  <BookOpen className="w-9 h-9 text-slate-400 mx-auto" />
                  <h2 className="font-display text-base sm:text-lg font-bold text-[#0A192F] mt-3">
                    {hasAccess ? 'No courses available yet' : 'Unlock Prime Study Batch'}
                  </h2>
                  <p className="text-xs text-slate-500 mt-1">
                    {hasAccess
                      ? 'Courses and batches added to the curriculum will appear here.'
                      : 'Enter your batch Access Key to unlock courses and all study resources.'}
                  </p>
                  {!hasAccess ? (
                    <button
                      type="button"
                      onClick={() => onRequestUnlock?.()}
                      className="mt-4 min-h-[42px] px-5 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <KeyRound className="w-4 h-4" />
                      <span>Purchase</span>
                    </button>
                  ) : (
                    isAdmin &&
                    onAddContent && (
                      <button
                        type="button"
                        onClick={() => onAddContent('course')}
                        className="mt-4 min-h-[42px] px-5 rounded-xl bg-[#0A192F] text-amber-400 text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Add Course</span>
                      </button>
                    )
                  )}
                </div>
              ) : (
                <div className="grid md:grid-cols-2 gap-4">
                  {courses.map((c) => {
                    const bannerSrc = c.banner_url || DEFAULT_COURSE_BANNER;
                    const bannerFailed = Boolean(failedBanners[c.id]);
                    return (
                      <div key={c.id} className="min-w-0 bg-white rounded-2xl border border-slate-200 overflow-hidden flex flex-col justify-between">
                        <div>
                          <div className="w-full aspect-video bg-[#061021] overflow-hidden">
                            {!bannerFailed ? (
                              <img
                                src={bannerSrc}
                                alt={c.title}
                                referrerPolicy="no-referrer"
                                onError={() => setFailedBanners((prev) => ({ ...prev, [c.id]: true }))}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full bg-gradient-to-br from-[#061021] via-[#112240] to-[#0A192F] flex flex-col items-center justify-center p-4 text-center">
                                <BookOpen className="w-8 h-8 text-amber-400 mb-1.5" />
                                <span className="font-display text-sm font-bold text-white">{c.title}</span>
                              </div>
                            )}
                          </div>
                          <div className="bg-[#0A192F] text-white p-4 sm:p-5 flex items-center justify-between gap-3.5">
                            <div className="flex items-center gap-3.5 min-w-0">
                              <BrandMark size="md" />
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-amber-400">Course</div>
                                <h2 className="font-display text-lg sm:text-xl font-bold text-white mt-0.5 truncate">
                                  {c.title}
                                </h2>
                                <div className="text-xs text-slate-300 mt-0.5 break-words">
                                  Class {c.class_name}
                                  {c.academic_session ? ` · Session ${c.academic_session}` : ''}
                                </div>
                              </div>
                            </div>
                            {!hasAccess && (
                              <button
                                type="button"
                                onClick={() => onRequestUnlock?.()}
                                className="px-2.5 py-1 rounded-lg bg-amber-400 text-[#0A192F] text-[11px] font-extrabold shrink-0"
                              >
                                Purchase
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="p-4 sm:p-5 space-y-4">
                          {c.description && (
                            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed break-words">{c.description}</p>
                          )}
                          {hasAccess ? (
                            <button
                              type="button"
                              onClick={() => onViewCourse(c.id)}
                              className="w-full min-h-[44px] px-5 py-2.5 rounded-xl bg-[#0A192F] text-amber-400 font-semibold text-sm flex items-center justify-center gap-2 hover:bg-[#112240] transition"
                            >
                              <BookOpen className="w-4 h-4 shrink-0" />
                              <span>View Course</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onRequestUnlock?.()}
                              className="w-full min-h-[44px] px-5 py-2.5 rounded-xl bg-amber-400 text-[#0A192F] font-bold text-sm flex items-center justify-center gap-2 hover:bg-amber-300 transition"
                            >
                              <Lock className="w-4 h-4 shrink-0" />
                              <span>Purchase</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Slide 2: Tests */}
          <div className="w-full min-w-0 shrink-0 px-4 sm:px-6 py-5 sm:py-6">
            <div className="max-w-6xl mx-auto min-w-0">
              <TestsView
                isAdmin={isAdmin}
                isBatchUnlocked={hasAccess}
                onRequestUnlock={onRequestUnlock}
                onTestCompleted={onTestCompleted}
                onAddTest={onAddContent ? () => onAddContent('tests') : undefined}
              />
            </div>
          </div>

          {/* Slide 3: E-Books */}
          <div className="w-full min-w-0 shrink-0 px-4 sm:px-6 py-5 sm:py-6">
            <div className="max-w-6xl mx-auto">
              {!hasAccess ? (
                <div className="bg-white rounded-2xl border border-slate-200 p-8 sm:p-10 text-center max-w-xl mx-auto space-y-3">
                  <Lock className="w-9 h-9 text-amber-500 mx-auto" />
                  <h3 className="font-display text-base sm:text-lg font-bold text-[#0A192F]">
                    E-Books Locked
                  </h3>
                  <p className="text-xs text-slate-500">
                    Enter your Access Key to unlock all E-Books and downloadable board references.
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
              ) : ebooks.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-200 p-8 sm:p-10 text-center max-w-xl mx-auto">
                  <FileText className="w-9 h-9 text-slate-400 mx-auto" />
                  <h3 className="font-display text-base sm:text-lg font-bold text-[#0A192F] mt-3">
                    No e-books available yet
                  </h3>
                  <p className="text-xs text-slate-500 mt-1">E-Books will appear here once uploaded.</p>
                  {isAdmin && onAddContent && (
                    <button
                      type="button"
                      onClick={() => onAddContent('content')}
                      className="mt-4 min-h-[42px] px-5 rounded-xl bg-[#0A192F] text-amber-400 text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Add E-Book</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid md:grid-cols-2 gap-4">
                  {ebooks.map((book) => (
                    <div
                      key={book.id}
                      className="min-w-0 bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 flex flex-col justify-between gap-4"
                    >
                      <div className="flex items-start gap-3.5 sm:gap-4 min-w-0">
                        <div className="w-12 h-16 sm:w-14 sm:h-18 rounded-xl bg-[#0A192F] text-amber-400 flex items-center justify-center shrink-0 border border-amber-400/30">
                          <BookOpen className="w-6 h-6" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-amber-600 truncate">
                            {book.subject}
                            {book.file_size_label ? ` · ${book.file_size_label}` : ''}
                          </div>
                          <h3 className="font-display text-base font-bold text-[#0A192F] mt-0.5 break-words">{book.title}</h3>
                          {book.description && (
                            <p className="text-xs text-slate-600 mt-1 leading-relaxed break-words">{book.description}</p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => onOpenEbook(book)}
                          className="flex-1 min-h-[44px] rounded-xl bg-[#0A192F] text-white text-xs font-semibold flex items-center justify-center gap-2 hover:bg-[#112240] transition"
                        >
                          <Download className="w-4 h-4 text-amber-400 shrink-0" />
                          <span>Open / Download E-Book</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
