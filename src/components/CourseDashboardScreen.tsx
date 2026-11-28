import React, { useState } from 'react';
import {
  ArrowLeft,
  Bell,
  BookMarked,
  BookOpen,
  ClipboardCheck,
  ClipboardList,
  FileCheck2,
  FileQuestion,
  FileSpreadsheet,
  FileText,
  Layers,
  Plus,
  Video,
} from 'lucide-react';
import { Course, MaterialCategory } from '../types';

interface CourseDashboardScreenProps {
  course: Course | null;
  unreadCount: number;
  isAdmin?: boolean;
  onBack: () => void;
  onOpenNotifications: () => void;
  onSelectCategory: (category: MaterialCategory, title: string) => void;
  onSelectTests: () => void;
  onAddContent?: () => void;
}

export const CourseDashboardScreen: React.FC<CourseDashboardScreenProps> = ({
  course,
  unreadCount,
  isAdmin = false,
  onBack,
  onOpenNotifications,
  onSelectCategory,
  onSelectTests,
  onAddContent,
}) => {
  const [bannerError, setBannerError] = useState(false);

  // Exact 10 cards in exact order
  const cards: Array<{
    title: string;
    subtitle: string;
    icon: React.ComponentType<{ className?: string }>;
    onClick: () => void;
  }> = [
    {
      title: 'Lectures',
      subtitle: 'Chapter video lessons',
      icon: Video,
      onClick: () => onSelectCategory('lectures', 'Lectures'),
    },
    {
      title: 'Notes',
      subtitle: 'Class study PDFs',
      icon: FileText,
      onClick: () => onSelectCategory('notes', 'Notes'),
    },
    {
      title: 'DPPs',
      subtitle: 'Daily Practice Problems',
      icon: FileCheck2,
      onClick: () => onSelectCategory('dpps', 'DPPs'),
    },
    {
      title: 'PYQs',
      subtitle: 'Previous Year Questions',
      icon: BookMarked,
      onClick: () => onSelectCategory('pyqs', 'PYQs'),
    },
    {
      title: 'Tests',
      subtitle: 'Timed evaluation tests',
      icon: ClipboardList,
      onClick: onSelectTests,
    },
    {
      title: 'Assignments',
      subtitle: 'Subjective practice sheets',
      icon: ClipboardCheck,
      onClick: () => onSelectCategory('assignments', 'Assignments'),
    },
    {
      title: 'Important Questions',
      subtitle: 'Key board questions',
      icon: FileQuestion,
      onClick: () => onSelectCategory('important_questions', 'Important Questions'),
    },
    {
      title: 'Revision Materials',
      subtitle: 'Quick revision sheets',
      icon: Layers,
      onClick: () => onSelectCategory('revision_materials', 'Revision Materials'),
    },
    {
      title: 'Sample Papers',
      subtitle: 'Exam pattern paper sets',
      icon: FileSpreadsheet,
      onClick: () => onSelectCategory('sample_papers', 'Sample Papers'),
    },
    {
      title: 'Syllabus',
      subtitle: 'Unit & chapter overview',
      icon: BookOpen,
      onClick: () => onSelectCategory('syllabus', 'Syllabus'),
    },
  ];

  const hasBannerImage = Boolean(course?.banner_url && !bannerError);

  return (
    <div className="min-h-screen w-full max-w-[100vw] overflow-x-clip bg-slate-50 pb-24">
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
            <h1 className="font-display text-lg font-bold tracking-tight truncate">
              {course?.title || 'Course Dashboard'}
            </h1>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isAdmin && onAddContent && (
              <button
                type="button"
                onClick={onAddContent}
                className="min-h-[36px] px-3 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>Add Content</span>
              </button>
            )}
            <button
              type="button"
              onClick={onOpenNotifications}
              aria-label="Notifications"
              className="relative min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-white/10 shrink-0"
            >
              <Bell className="w-5 h-5" />
              {unreadCount > 0 && (
                <span className="absolute top-1.5 right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-amber-400 text-[#0A192F] text-[10px] font-bold flex items-center justify-center tabular-nums">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 pt-5 space-y-6">
        {/* Course Header */}
        <section className="relative rounded-2xl overflow-hidden bg-[#0A192F] text-white border border-slate-200">
          {hasBannerImage ? (
            <img
              src={course!.banner_url}
              alt={course!.title}
              referrerPolicy="no-referrer"
              onError={() => setBannerError(true)}
              className="w-full h-48 sm:h-60 object-cover opacity-55"
            />
          ) : (
            <div className="w-full h-44 sm:h-52 bg-gradient-to-br from-[#061021] via-[#0A192F] to-[#112240]" />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#061021] via-[#0A192F]/70 to-transparent flex flex-col justify-end p-4 sm:p-7">
            {course ? (
              <>
                <div className="text-xs font-semibold text-amber-400">
                  Class {course.class_name}
                  {course.academic_session ? ` · Academic Session ${course.academic_session}` : ''}
                </div>
                <h2 className="font-display text-2xl sm:text-3xl font-bold text-white mt-1 truncate">
                  {course.title}
                </h2>
                {course.description && (
                  <p className="text-xs sm:text-sm text-slate-200 mt-1 max-w-2xl line-clamp-2 break-words">
                    {course.description}
                  </p>
                )}
              </>
            ) : (
              <>
                <div className="text-xs font-semibold text-amber-400">Course Workspace</div>
                <h2 className="font-display text-xl sm:text-2xl font-bold text-white mt-1">
                  No courses available yet
                </h2>
                <p className="text-xs sm:text-sm text-slate-300 mt-1 max-w-2xl break-words">
                  Select any module below to view or add study materials.
                </p>
              </>
            )}
          </div>
        </section>

        {/* Responsive Grid of 10 Exact Cards */}
        <section className="space-y-3">
          <h3 className="font-display text-base font-bold text-[#0A192F]">Course Modules</h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
            {cards.map((card, idx) => {
              const Icon = card.icon;
              return (
                <button
                  key={card.title}
                  type="button"
                  onClick={card.onClick}
                  className="min-w-0 w-full text-left bg-white rounded-2xl border border-slate-200 p-3.5 sm:p-5 hover:border-[#0A192F] hover:shadow-sm transition flex flex-col justify-between gap-3 sm:gap-4 min-h-[126px] sm:min-h-[132px] group"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-[#0A192F] text-amber-400 flex items-center justify-center group-hover:bg-[#112240] transition shrink-0">
                      <Icon className="w-5 h-5" />
                    </div>
                    <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <div className="font-display text-sm sm:text-base font-bold text-[#0A192F] break-words leading-snug">
                      {card.title}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 break-words">{card.subtitle}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      </main>
    </div>
  );
};
