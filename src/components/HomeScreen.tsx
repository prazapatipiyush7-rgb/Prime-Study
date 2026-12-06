import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Bell,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  KeyRound,
  Lock,
  Megaphone,
  Menu,
  Play,
  Plus,
  TrendingUp,
  Video,
} from 'lucide-react';
import {
  ActiveScreen,
  AdminTab,
  Course,
  NotificationItem,
  ProgressSummary,
  StudyMaterial,
  User,
} from '../types';
import { BrandMark, DEFAULT_COURSE_BANNER, DEFAULT_COURSE_TITLE } from './BrandMark';
import { PullToRefresh } from './PullToRefresh';

interface HomeScreenProps {
  user: User;
  course: Course | null;
  courses?: Course[];
  progress: ProgressSummary | null;
  continueLearning: StudyMaterial[];
  announcements: NotificationItem[];
  unreadCount: number;
  isAdmin?: boolean;
  isBatchUnlocked?: boolean;
  onRequestUnlock?: (course?: Course | null) => void;
  onRefresh?: () => Promise<void> | void;
  onOpenNotifications: () => void;
  onOpenDrawer: () => void;
  onNavigate: (screen: ActiveScreen) => void;
  onPlayLecture: (lecture: StudyMaterial) => void;
  onAddContent?: (tab: AdminTab) => void;
}

function getTimeGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good Morning';
  if (hour < 17) return 'Good Afternoon';
  return 'Good Evening';
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  user,
  course,
  courses,
  progress,
  continueLearning,
  announcements,
  unreadCount,
  isAdmin: isAdminProp,
  isBatchUnlocked = false,
  onRequestUnlock,
  onRefresh,
  onOpenNotifications,
  onOpenDrawer,
  onNavigate,
  onPlayLecture,
  onAddContent,
}) => {
  const [failedBanners, setFailedBanners] = useState<Record<string, boolean>>({});
  const [activeCourseIdx, setActiveCourseIdx] = useState(0);
  const sliderRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{ active: boolean; startX: number; scrollLeft: number; moved: boolean }>({
    active: false,
    startX: 0,
    scrollLeft: 0,
    moved: false,
  });

  const greeting = getTimeGreeting();
  const isAdmin = isAdminProp ?? user.role === 'admin';

  const courseSlides: Array<Course | null> = courses && courses.length > 0 ? courses : [course];
  const hasMultipleCourses = courseSlides.length > 1;
  const safeCourseIdx = Math.min(activeCourseIdx, Math.max(0, courseSlides.length - 1));
  const activeCourse = courseSlides[safeCourseIdx] ?? course;

  const isCourseUnlocked = (c: Course | null): boolean => {
    if (isAdmin) return true;
    if (c && !c.has_access_key) return true;
    if (c && c.is_locked !== undefined) return !c.is_locked;
    return isBatchUnlocked;
  };

  const hasAccess = isAdmin || isBatchUnlocked || courseSlides.some((c) => isCourseUnlocked(c));

  const goToSlide = useCallback(
    (nextIdx: number) => {
      const clamped = Math.max(0, Math.min(courseSlides.length - 1, nextIdx));
      setActiveCourseIdx(clamped);
      const track = sliderRef.current;
      if (track) {
        track.scrollTo({
          left: clamped * track.clientWidth,
          behavior: 'smooth',
        });
      }
    },
    [courseSlides.length]
  );

  useEffect(() => {
    if (activeCourseIdx >= courseSlides.length) {
      setActiveCourseIdx(Math.max(0, courseSlides.length - 1));
    }
  }, [activeCourseIdx, courseSlides.length]);

  useEffect(() => {
    const handleResize = () => {
      const track = sliderRef.current;
      if (!track) return;
      track.scrollTo({ left: safeCourseIdx * track.clientWidth, behavior: 'auto' });
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [safeCourseIdx]);

  const handleSliderScroll = () => {
    const track = sliderRef.current;
    if (!track || track.clientWidth <= 0) return;
    const nextIdx = Math.round(track.scrollLeft / track.clientWidth);
    const clamped = Math.max(0, Math.min(courseSlides.length - 1, nextIdx));
    if (clamped !== activeCourseIdx) {
      setActiveCourseIdx(clamped);
    }
  };

  const handleSliderMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!hasMultipleCourses || e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button, a')) return;
    const track = sliderRef.current;
    if (!track) return;
    dragStateRef.current = {
      active: true,
      startX: e.clientX,
      scrollLeft: track.scrollLeft,
      moved: false,
    };
  };

  const handleSliderMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!dragStateRef.current.active) return;
    const track = sliderRef.current;
    if (!track) return;
    const dx = e.clientX - dragStateRef.current.startX;
    if (Math.abs(dx) > 4) dragStateRef.current.moved = true;
    track.scrollLeft = dragStateRef.current.scrollLeft - dx;
  };

  const handleSliderMouseUp = () => {
    if (!dragStateRef.current.active) return;
    const wasMoved = dragStateRef.current.moved;
    dragStateRef.current.active = false;
    dragStateRef.current.moved = false;
    if (wasMoved && sliderRef.current && sliderRef.current.clientWidth > 0) {
      const snapped = Math.round(sliderRef.current.scrollLeft / sliderRef.current.clientWidth);
      goToSlide(snapped);
    }
  };

  const lecturePct =
    progress && progress.totalLectures > 0
      ? Math.round((progress.completedLectures / progress.totalLectures) * 100)
      : 0;

  const guardAction = (fn: () => void) => {
    if (!hasAccess) {
      onRequestUnlock?.(activeCourse);
      return;
    }
    fn();
  };

  return (
    <div className="min-h-screen w-full max-w-[100vw] overflow-x-clip bg-slate-50 dark:bg-slate-950 pb-24 animate-fadeIn">
      {/* Top Header */}
      <header className="sticky top-0 z-30 bg-[#0A192F] text-white border-b border-white/10">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <BrandMark size="sm" />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-amber-400 leading-tight">{greeting},</div>
              <h1 className="font-display text-base sm:text-lg font-bold text-white leading-tight break-words">
                {user.fullName}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onOpenNotifications}
              aria-label="Open notifications"
              className="relative min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-white/10 transition"
            >
              <Bell className="w-5 h-5 text-white" />
              {unreadCount > 0 && (
                <span className="absolute top-1.5 right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-amber-400 text-[#0A192F] text-[10px] font-bold flex items-center justify-center tabular-nums">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={onOpenDrawer}
              aria-label="Open menu"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-white/10 transition"
            >
              <Menu className="w-6 h-6 text-white" />
            </button>
          </div>
        </div>
      </header>

      <PullToRefresh onRefresh={onRefresh || (() => {})} mode="window">
      <main className="max-w-6xl mx-auto px-4 sm:px-6 pt-5 space-y-6">
        {/* Course Dashboard / Featured Batch Slider */}
        <section className="space-y-2.5 animate-slideUp">
          <div className="relative bg-gradient-to-br from-[#0A192F] via-[#112240] to-[#0A192F] text-white rounded-2xl border border-[#1B3358] overflow-hidden">
            {hasMultipleCourses && (
              <div className="flex items-center justify-between gap-2 px-4 py-2 bg-black/25 border-b border-white/10 text-xs">
                <span className="font-semibold text-amber-400">
                  Courses · Slide to explore ({safeCourseIdx + 1} of {courseSlides.length})
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => goToSlide(safeCourseIdx - 1)}
                    disabled={safeCourseIdx === 0}
                    aria-label="Previous course"
                    className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg bg-white/10 hover:bg-white/20 text-white disabled:opacity-35 transition"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => goToSlide(safeCourseIdx + 1)}
                    disabled={safeCourseIdx >= courseSlides.length - 1}
                    aria-label="Next course"
                    className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg bg-white/10 hover:bg-white/20 text-white disabled:opacity-35 transition"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            <div
              ref={sliderRef}
              onScroll={handleSliderScroll}
              onMouseDown={handleSliderMouseDown}
              onMouseMove={handleSliderMouseMove}
              onMouseUp={handleSliderMouseUp}
              onMouseLeave={handleSliderMouseUp}
              className={`flex w-full overflow-x-auto snap-x snap-mandatory scroll-smooth no-scrollbar ${
                hasMultipleCourses ? 'cursor-grab active:cursor-grabbing' : ''
              }`}
            >
              {courseSlides.map((slideCourse, idx) => {
                const slideKey = slideCourse?.id || `course-slide-${idx}`;
                const slideFree = Boolean(slideCourse && !slideCourse.has_access_key);
                const slideAccess = isCourseUnlocked(slideCourse);
                const slideTitle = slideCourse?.title || DEFAULT_COURSE_TITLE;
                const slideBanner = slideCourse?.banner_url || DEFAULT_COURSE_BANNER;
                const bannerFailed = Boolean(failedBanners[slideKey]);

                return (
                  <div key={slideKey} className="w-full shrink-0 snap-center grid lg:grid-cols-12 items-center">
                    <div className="lg:col-span-6 w-full aspect-video bg-[#061021] overflow-hidden">
                      {!bannerFailed ? (
                        <img
                          src={slideBanner}
                          alt={slideTitle}
                          draggable={false}
                          referrerPolicy="no-referrer"
                          onError={() => setFailedBanners((prev) => ({ ...prev, [slideKey]: true }))}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full bg-gradient-to-br from-[#061021] via-[#112240] to-[#0A192F] flex flex-col items-center justify-center p-6 text-center">
                          <BookOpen className="w-10 h-10 text-amber-400 mb-2" />
                          <span className="font-display text-lg font-bold text-white">{slideTitle}</span>
                        </div>
                      )}
                    </div>

                    <div className="lg:col-span-6 p-4 sm:p-6 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        {slideCourse ? (
                          <div className="text-xs font-semibold text-amber-400">
                            Class {slideCourse.class_name}
                            {slideCourse.academic_session ? ` · Session ${slideCourse.academic_session}` : ''}
                          </div>
                        ) : (
                          <div className="text-xs font-semibold text-amber-400">Class 10th · Session 2026-27</div>
                        )}
                        {slideFree && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-emerald-500/20 border border-emerald-400/50 text-emerald-300 text-[11px] font-extrabold tracking-wide">
                            <span>Free Course</span>
                          </span>
                        )}
                        {!slideAccess && (
                          <button
                            type="button"
                            onClick={() => onRequestUnlock?.(slideCourse)}
                            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-amber-400 text-[#0A192F] text-[11px] font-extrabold tracking-wide hover:bg-amber-300 transition"
                          >
                            <Lock className="w-3 h-3 shrink-0" />
                            <span>Purchase</span>
                          </button>
                        )}
                      </div>

                      <h2 className="font-display text-2xl sm:text-3xl font-bold text-white mt-1.5 [text-wrap:balance] break-words">
                        {slideTitle}
                      </h2>
                      <p className="text-xs sm:text-sm text-slate-300 mt-2 leading-relaxed break-words">
                        {slideCourse?.description ||
                          (!slideAccess
                            ? 'Enter your batch Access Key to unlock all live classes, lectures, notes, DPPs, and board tests.'
                            : 'Complete Class 10th board preparation with live classes, recorded lectures, notes, DPPs, and mock tests.')}
                      </p>

                      <div className="mt-4 flex flex-wrap items-center gap-2.5 sm:gap-3">
                        {!slideAccess ? (
                          <button
                            type="button"
                            onClick={() => onRequestUnlock?.(slideCourse)}
                            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-amber-400 text-[#0A192F] font-bold text-xs sm:text-sm flex items-center gap-2 hover:bg-amber-300 transition shadow-sm"
                          >
                            <KeyRound className="w-4 h-4 shrink-0" />
                            <span>Purchase</span>
                            <ArrowRight className="w-4 h-4 shrink-0" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onNavigate({ name: 'course_dashboard', courseId: slideCourse?.id })}
                            className="min-h-[44px] px-4 sm:px-5 py-2.5 rounded-xl bg-amber-400 text-[#0A192F] font-semibold text-xs sm:text-sm flex items-center gap-2 hover:bg-amber-300 transition"
                          >
                            <BookOpen className="w-4 h-4 shrink-0" />
                            <span>Open Course Dashboard</span>
                            <ArrowRight className="w-4 h-4 shrink-0" />
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            if (!slideAccess) {
                              onRequestUnlock?.(slideCourse);
                              return;
                            }
                            onNavigate({ name: 'live_classes', initialTab: 0 });
                          }}
                          className="min-h-[44px] px-4 py-2.5 rounded-xl bg-white/10 text-white font-semibold text-xs sm:text-sm hover:bg-white/15 transition inline-flex items-center gap-1.5"
                        >
                          {!slideAccess && <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                          <span>Live Classes</span>
                        </button>

                        {isAdmin && onAddContent && (
                          <button
                            type="button"
                            onClick={() => onAddContent('content')}
                            className="min-h-[44px] px-4 py-2.5 rounded-xl bg-amber-400/15 border border-amber-400/40 text-amber-300 font-semibold text-xs sm:text-sm flex items-center gap-1.5 hover:bg-amber-400/25 transition"
                          >
                            <Plus className="w-4 h-4 shrink-0" />
                            <span>Add Content</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {hasMultipleCourses && (
            <div className="flex items-center justify-center gap-1.5 pt-0.5" role="tablist" aria-label="Courses slider">
              {courseSlides.map((slideCourse, idx) => {
                const isSelected = idx === safeCourseIdx;
                return (
                  <button
                    key={slideCourse?.id || `dot-${idx}`}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    aria-label={`View ${slideCourse?.title || `Course ${idx + 1}`}`}
                    onClick={() => goToSlide(idx)}
                    className="py-1.5 px-0.5 flex items-center justify-center"
                  >
                    <span
                      className={`block h-1.5 rounded-sm transition-all duration-200 ${
                        isSelected
                          ? 'w-7 bg-[#0A192F] dark:bg-amber-400'
                          : 'w-2.5 bg-slate-300 dark:bg-slate-700 hover:bg-slate-400 dark:hover:bg-slate-500'
                      }`}
                    />
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Separate Student Learning Progress Card */}
        <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <TrendingUp className="w-5 h-5 text-amber-500 shrink-0" />
              <h3 className="font-display text-base font-bold text-[#0A192F] dark:text-white truncate">
                Student Learning Progress
              </h3>
            </div>
            <span className="font-mono text-xs sm:text-sm font-bold text-[#0A192F] dark:text-amber-400 tabular-nums shrink-0">
              {lecturePct}%
            </span>
          </div>

          <div className="w-full h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-amber-400 rounded-full transition-all"
              style={{ width: `${lecturePct}%` }}
            />
          </div>

          <div className="grid grid-cols-3 gap-2.5 sm:gap-3 pt-0.5 text-center">
            <div className="bg-slate-50 dark:bg-slate-800/80 border border-slate-100 dark:border-slate-700 rounded-xl py-2.5 px-2 min-w-0">
              <div className="font-display text-sm sm:text-base font-bold text-[#0A192F] dark:text-white tabular-nums truncate">
                {progress?.completedLectures ?? 0}/{progress?.totalLectures ?? 0}
              </div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate mt-0.5">Lectures</div>
            </div>
            <div className="bg-slate-50 dark:bg-slate-800/80 border border-slate-100 dark:border-slate-700 rounded-xl py-2.5 px-2 min-w-0">
              <div className="font-display text-sm sm:text-base font-bold text-amber-600 dark:text-amber-400 tabular-nums truncate">
                {progress?.completedDpps ?? 0}/{progress?.totalDpps ?? 0}
              </div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate mt-0.5">DPPs</div>
            </div>
            <div className="bg-slate-50 dark:bg-slate-800/80 border border-slate-100 dark:border-slate-700 rounded-xl py-2.5 px-2 min-w-0">
              <div className="font-display text-sm sm:text-base font-bold text-[#0A192F] dark:text-white tabular-nums truncate">
                {progress?.avgScorePercent ?? 0}%
              </div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate mt-0.5">Test Avg</div>
            </div>
          </div>
        </section>

        {/* Continue Learning */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-lg font-bold text-[#0A192F] dark:text-white min-w-0 truncate">Continue Learning</h3>
            <button
              type="button"
              onClick={() =>
                guardAction(() =>
                  onNavigate({ name: 'study_category', category: 'lectures', title: 'Lectures', courseId: activeCourse?.id })
                )
              }
              className="text-xs font-semibold text-[#0A192F] dark:text-amber-400 hover:text-amber-600 dark:hover:text-amber-300 shrink-0 inline-flex items-center gap-1"
            >
              {!hasAccess && <Lock className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />}
              <span>All Lectures</span>
            </button>
          </div>
          {!hasAccess ? (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 text-xs sm:text-sm text-slate-600 dark:text-slate-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <Lock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>Batch study materials are locked. Unlock access with your batch key to start watching lectures.</span>
              </div>
              <button
                type="button"
                onClick={() => onRequestUnlock?.(activeCourse)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0A192F] dark:bg-amber-400 text-amber-400 dark:text-[#0A192F] text-xs font-bold shrink-0 self-start sm:self-auto inline-flex items-center gap-1.5"
              >
                <KeyRound className="w-3.5 h-3.5 shrink-0" />
                <span>Purchase</span>
              </button>
            </div>
          ) : continueLearning.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 text-xs sm:text-sm text-slate-500 dark:text-slate-400 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <span>No lectures in progress yet.</span>
              <button
                type="button"
                onClick={() =>
                  onNavigate({ name: 'study_category', category: 'lectures', title: 'Lectures', courseId: activeCourse?.id })
                }
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0A192F] dark:bg-amber-400 text-white dark:text-[#0A192F] text-xs font-semibold shrink-0 self-start sm:self-auto"
              >
                Browse Lectures
              </button>
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {continueLearning.map((lec) => {
                const dur = lec.duration_seconds || 1800;
                const watched = lec.watched_seconds || 0;
                const pct = Math.min(100, Math.round((watched / dur) * 100));
                return (
                  <button
                    key={lec.id}
                    type="button"
                    onClick={() => guardAction(() => onPlayLecture(lec))}
                    className="min-w-0 w-full text-left bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden hover:border-[#0A192F] dark:hover:border-amber-400/50 transition group"
                  >
                    <div className="relative aspect-video bg-[#0A192F]">
                      {lec.thumbnail_url ? (
                        <img
                          src={lec.thumbnail_url}
                          alt={lec.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover opacity-85 group-hover:opacity-100 transition"
                        />
                      ) : (
                        <div className="w-full h-full bg-gradient-to-br from-[#061021] via-[#0A192F] to-[#112240] flex items-center justify-center">
                          <Video className="w-8 h-8 text-amber-400/75" />
                        </div>
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent flex items-end p-3">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-400">
                          <Play className="w-3.5 h-3.5 fill-current" /> Resume ({pct}%)
                        </span>
                      </div>
                    </div>
                    <div className="p-3.5">
                      <div className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 truncate">{lec.subject}</div>
                      <div className="font-semibold text-sm text-[#0A192F] dark:text-white line-clamp-2 mt-0.5 break-words">{lec.title}</div>
                      <div className="mt-2.5 w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div className="h-full bg-[#0A192F] dark:bg-amber-400 rounded-full" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Important Announcements */}
        <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Megaphone className="w-5 h-5 text-amber-500 shrink-0" />
              <h3 className="font-display text-base font-bold text-[#0A192F] dark:text-white truncate">Important Announcements</h3>
            </div>
            <button
              type="button"
              onClick={onOpenNotifications}
              className="text-xs font-semibold text-[#0A192F] dark:text-amber-400 hover:text-amber-600 dark:hover:text-amber-300 shrink-0"
            >
              View History
            </button>
          </div>
          {announcements.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">No announcements yet.</p>
          ) : (
            <div className="grid md:grid-cols-2 gap-3">
              {announcements.slice(0, 4).map((ann) => (
                <div key={ann.id} className="min-w-0 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 animate-cardEnter">
                  {ann.thumbnail_url && (
                    <div className="mb-2.5 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 h-32">
                      <img
                        src={ann.thumbnail_url}
                        alt={ann.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </div>
                  )}
                  <div className="text-xs font-bold text-[#0A192F] dark:text-white break-words">{ann.title}</div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed break-words">{ann.message}</p>
                  <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-1.5 tabular-nums">
                    {new Date(ann.created_at).toLocaleDateString()}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Warm Footer */}
        <footer className="pt-2 pb-4 text-center space-y-1">
          <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">Made with ❤️ by Prime Study</p>
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Created by One &amp; Only Piyush❤️❤️</p>
        </footer>
      </main>
      </PullToRefresh>
    </div>
  );
};
