import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, BookOpen, Download, FileText } from 'lucide-react';
import { Course, StudyMaterial } from '../types';
import { BrandMark } from './BrandMark';
import { TestsView } from './TestsView';

interface MyLibraryScreenProps {
  initialTab?: 0 | 1 | 2;
  course: Course | null;
  ebooks: StudyMaterial[];
  onBack: () => void;
  onViewCourse: () => void;
  onOpenEbook: (material: StudyMaterial) => void;
  onTestCompleted: () => void;
}

export const MyLibraryScreen: React.FC<MyLibraryScreenProps> = ({
  initialTab = 0,
  course,
  ebooks,
  onBack,
  onViewCourse,
  onOpenEbook,
  onTestCompleted,
}) => {
  // Exact 3 tabs in exact order: 1. Courses, 2. Tests, 3. E-Books
  // Courses (index 0) selected by default whenever My Library opens
  const [activeTab, setActiveTab] = useState<number>(initialTab);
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
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center gap-3">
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
              <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden max-w-2xl">
                <div className="bg-[#0A192F] text-white p-4 sm:p-6 flex items-center gap-3.5 sm:gap-4">
                  <BrandMark size="lg" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-amber-400">Enrolled Batch</div>
                    <h2 className="font-display text-xl sm:text-2xl font-bold text-white mt-0.5 truncate">
                      {course?.title || 'ABHAY BATCH'}
                    </h2>
                    <div className="text-xs sm:text-sm text-slate-300 mt-1 break-words">
                      Class: {course?.class_name || '10th'} · Session: {course?.academic_session || '2026-27'}
                    </div>
                  </div>
                </div>
                <div className="p-4 sm:p-6 space-y-4">
                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed break-words">
                    {course?.description ||
                      'Complete Class 10th curriculum featuring Lectures, Notes, DPPs, PYQs, Tests, Assignments, Important Questions, Revision Materials, Sample Papers & Syllabus.'}
                  </p>
                  <button
                    type="button"
                    onClick={onViewCourse}
                    className="w-full sm:w-auto min-h-[48px] px-6 py-3 rounded-xl bg-[#0A192F] text-amber-400 font-semibold text-sm flex items-center justify-center gap-2 hover:bg-[#112240] transition"
                  >
                    <BookOpen className="w-4 h-4 shrink-0" />
                    <span>View Course</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Slide 2: Tests (Connected directly to existing Tests feature) */}
          <div className="w-full min-w-0 shrink-0 px-4 sm:px-6 py-5 sm:py-6">
            <div className="max-w-6xl mx-auto min-w-0">
              <TestsView onTestCompleted={onTestCompleted} />
            </div>
          </div>

          {/* Slide 3: E-Books */}
          <div className="w-full min-w-0 shrink-0 px-4 sm:px-6 py-5 sm:py-6">
            <div className="max-w-6xl mx-auto">
              {ebooks.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center">
                  <FileText className="w-8 h-8 text-slate-400 mx-auto" />
                  <h3 className="font-display text-base font-bold text-[#0A192F] mt-2">No E-Books Available</h3>
                  <p className="text-xs text-slate-500 mt-1">New Class 10th E-Books will appear here once uploaded.</p>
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
                            {book.subject} · {book.file_size_label}
                          </div>
                          <h3 className="font-display text-base font-bold text-[#0A192F] mt-0.5 break-words">{book.title}</h3>
                          <p className="text-xs text-slate-600 mt-1 leading-relaxed break-words">{book.description}</p>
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
