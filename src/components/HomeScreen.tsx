import React from 'react';
import {
  ArrowRight,
  Bell,
  BookOpen,
  CheckCircle2,
  ClipboardList,
  FileCheck2,
  Megaphone,
  Menu,
  Play,
  Plus,
  Video,
} from 'lucide-react';
import {
  ActiveScreen,
  AdminTab,
  Course,
  NotificationItem,
  ProgressSummary,
  StudyMaterial,
  TestSummary,
  User,
} from '../types';
import { BrandMark } from './BrandMark';

interface HomeScreenProps {
  user: User;
  course: Course | null;
  progress: ProgressSummary | null;
  continueLearning: StudyMaterial[];
  recentLectures: StudyMaterial[];
  upcomingTests: TestSummary[];
  dppUpdates: StudyMaterial[];
  announcements: NotificationItem[];
  unreadCount: number;
  onOpenNotifications: () => void;
  onOpenDrawer: () => void;
  onNavigate: (screen: ActiveScreen) => void;
  onPlayLecture: (lecture: StudyMaterial) => void;
  onOpenMaterial: (material: StudyMaterial) => void;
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
  progress,
  continueLearning,
  recentLectures,
  upcomingTests,
  dppUpdates,
  announcements,
  unreadCount,
  onOpenNotifications,
  onOpenDrawer,
  onNavigate,
  onPlayLecture,
  onOpenMaterial,
  onAddContent,
}) => {
  const firstName = user.fullName.trim().split(/\s+/)[0] || user.fullName;
  const greeting = getTimeGreeting();
  const isAdmin = user.role === 'admin';

  const lecturePct =
    progress && progress.totalLectures > 0
      ? Math.round((progress.completedLectures / progress.totalLectures) * 100)
      : 0;

  return (
    <div className="min-h-screen w-full max-w-[100vw] overflow-x-clip bg-slate-50 pb-24">
      {/* Top Header */}
      <header className="sticky top-0 z-30 bg-[#0A192F] text-white border-b border-white/10">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <BrandMark size="sm" />
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-semibold text-amber-400 tracking-wide truncate">ABHAY BATCH</div>
              <h1 className="font-display text-base sm:text-lg font-bold text-white truncate">
                {greeting}, {firstName}!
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

      <main className="max-w-6xl mx-auto px-4 sm:px-6 pt-5 space-y-6">
        {/* Welcome / Active Course Hero */}
        <section className="bg-gradient-to-br from-[#0A192F] via-[#112240] to-[#0A192F] text-white rounded-2xl p-4 sm:p-7 border border-[#1B3358] flex flex-col md:flex-row md:items-center justify-between gap-5">
          <div className="max-w-xl min-w-0">
            {course ? (
              <>
                <div className="text-xs font-semibold text-amber-400">
                  Class {course.class_name}
                  {course.academic_session ? ` · Session ${course.academic_session}` : ''}
                </div>
                <h2 className="font-display text-2xl sm:text-3xl font-bold text-white mt-1.5 [text-wrap:balance] break-words">
                  {course.title}
                </h2>
                {course.description && (
                  <p className="text-xs sm:text-sm text-slate-300 mt-2 leading-relaxed break-words">
                    {course.description}
                  </p>
                )}
              </>
            ) : (
              <>
                <div className="text-xs font-semibold text-amber-400">ABHAY BATCH</div>
                <h2 className="font-display text-2xl sm:text-3xl font-bold text-white mt-1.5 [text-wrap:balance] break-words">
                  No courses available yet
                </h2>
                <p className="text-xs sm:text-sm text-slate-300 mt-2 leading-relaxed break-words">
                  {isAdmin
                    ? 'Add your first course, lecture, note, or test to start publishing study materials.'
                    : 'Real courses, lectures, notes, and tests will appear here once added.'}
                </p>
              </>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-2.5 sm:gap-3">
              <button
                type="button"
                onClick={() => onNavigate({ name: 'course_dashboard', courseId: course?.id })}
                className="min-h-[44px] px-4 sm:px-5 py-2.5 rounded-xl bg-amber-400 text-[#0A192F] font-semibold text-xs sm:text-sm flex items-center gap-2 hover:bg-amber-300 transition"
              >
                <BookOpen className="w-4 h-4 shrink-0" />
                <span>Open Course Dashboard</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate({ name: 'live_classes', initialTab: 0 })}
                className="min-h-[44px] px-4 py-2.5 rounded-xl bg-white/10 text-white font-semibold text-xs sm:text-sm hover:bg-white/15 transition"
              >
                Live Classes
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

          {/* Student Learning Progress Summary */}
          <div className="bg-[#061021]/80 border border-white/10 rounded-2xl p-4 sm:p-5 w-full md:w-80 shrink-0 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-amber-400 min-w-0 truncate">Student Learning Progress</span>
              <span className="font-mono text-xs font-bold text-white tabular-nums shrink-0">{lecturePct}%</span>
            </div>
            <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
              <div className="h-full bg-amber-400 rounded-full transition-all" style={{ width: `${lecturePct}%` }} />
            </div>
            <div className="grid grid-cols-3 gap-2 pt-1 text-center">
              <div className="bg-white/5 rounded-xl py-2 px-1 min-w-0">
                <div className="font-display text-sm sm:text-base font-bold text-white tabular-nums truncate">
                  {progress?.completedLectures ?? 0}/{progress?.totalLectures ?? 0}
                </div>
                <div className="text-[11px] text-slate-400 truncate">Lectures</div>
              </div>
              <div className="bg-white/5 rounded-xl py-2 px-1 min-w-0">
                <div className="font-display text-sm sm:text-base font-bold text-amber-400 tabular-nums truncate">
                  {progress?.completedDpps ?? 0}/{progress?.totalDpps ?? 0}
                </div>
                <div className="text-[11px] text-slate-400 truncate">DPPs</div>
              </div>
              <div className="bg-white/5 rounded-xl py-2 px-1 min-w-0">
                <div className="font-display text-sm sm:text-base font-bold text-white tabular-nums truncate">
                  {progress?.avgScorePercent ?? 0}%
                </div>
                <div className="text-[11px] text-slate-400 truncate">Test Avg</div>
              </div>
            </div>
          </div>
        </section>

        {/* Continue Learning */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-lg font-bold text-[#0A192F] min-w-0 truncate">Continue Learning</h3>
            <button
              type="button"
              onClick={() => onNavigate({ name: 'study_category', category: 'lectures', title: 'Lectures' })}
              className="text-xs font-semibold text-[#0A192F] hover:text-amber-600 shrink-0"
            >
              All Lectures
            </button>
          </div>
          {continueLearning.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 text-xs sm:text-sm text-slate-500 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <span>No lectures in progress yet.</span>
              <button
                type="button"
                onClick={() => onNavigate({ name: 'study_category', category: 'lectures', title: 'Lectures' })}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0A192F] text-white text-xs font-semibold shrink-0 self-start sm:self-auto"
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
                    onClick={() => onPlayLecture(lec)}
                    className="min-w-0 w-full text-left bg-white rounded-2xl border border-slate-200 overflow-hidden hover:border-[#0A192F] transition group"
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
                      <div className="text-[11px] font-semibold text-amber-600 truncate">{lec.subject}</div>
                      <div className="font-semibold text-sm text-[#0A192F] line-clamp-2 mt-0.5 break-words">{lec.title}</div>
                      <div className="mt-2.5 w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                        <div className="h-full bg-[#0A192F] rounded-full" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Recently Uploaded Lectures */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-lg font-bold text-[#0A192F] min-w-0 truncate">Recently Uploaded Lectures</h3>
            <button
              type="button"
              onClick={() => onNavigate({ name: 'study_category', category: 'lectures', title: 'Lectures' })}
              className="text-xs font-semibold text-[#0A192F] hover:text-amber-600 shrink-0"
            >
              View All
            </button>
          </div>
          {recentLectures.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-5 text-xs text-slate-500 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <span>No lectures available yet.</span>
              {isAdmin && onAddContent && (
                <button
                  type="button"
                  onClick={() => onAddContent('content')}
                  className="min-h-[38px] px-3.5 rounded-xl bg-[#0A192F] text-amber-400 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 self-start sm:self-auto"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Lecture</span>
                </button>
              )}
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {recentLectures.slice(0, 3).map((lec) => (
                <button
                  key={lec.id}
                  type="button"
                  onClick={() => onPlayLecture(lec)}
                  className="min-w-0 w-full text-left bg-white rounded-2xl border border-slate-200 overflow-hidden hover:border-[#0A192F] transition flex flex-col"
                >
                  <div className="relative aspect-video bg-[#0A192F]">
                    {lec.thumbnail_url ? (
                      <img
                        src={lec.thumbnail_url}
                        alt={lec.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full bg-gradient-to-br from-[#061021] via-[#0A192F] to-[#112240] flex items-center justify-center">
                        <Video className="w-9 h-9 text-amber-400/75" />
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent flex items-end justify-between gap-2 p-3 text-white">
                      <span className="text-xs font-semibold text-amber-400 truncate">{lec.subject}</span>
                      {lec.file_size_label && (
                        <span className="text-xs font-mono tabular-nums shrink-0">{lec.file_size_label}</span>
                      )}
                    </div>
                  </div>
                  <div className="p-4 flex-1 flex flex-col justify-between">
                    <div className="min-w-0">
                      <h4 className="font-display text-sm font-bold text-[#0A192F] line-clamp-2 break-words">{lec.title}</h4>
                      {lec.teacher_name && <p className="text-xs text-slate-500 mt-1 truncate">{lec.teacher_name}</p>}
                    </div>
                    <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between text-xs font-semibold text-[#0A192F]">
                      <span>Watch Lecture</span>
                      <Play className="w-4 h-4 text-amber-500" />
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Two-Column Row: Upcoming Tests & DPP Updates */}
        <div className="grid lg:grid-cols-2 gap-6">
          {/* Upcoming Tests */}
          <section className="min-w-0 bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <ClipboardList className="w-5 h-5 text-[#0A192F] shrink-0" />
                <h3 className="font-display text-base font-bold text-[#0A192F] truncate">Upcoming Tests</h3>
              </div>
              <button
                type="button"
                onClick={() => onNavigate({ name: 'tests' })}
                className="text-xs font-semibold text-[#0A192F] hover:text-amber-600 shrink-0"
              >
                Open Tests
              </button>
            </div>
            {upcomingTests.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 py-2">
                <p className="text-xs text-slate-500">No tests available yet.</p>
                {isAdmin && onAddContent && (
                  <button
                    type="button"
                    onClick={() => onAddContent('tests')}
                    className="text-xs font-semibold text-[#0A192F] hover:text-amber-600 inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Test
                  </button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {upcomingTests.slice(0, 3).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onNavigate({ name: 'tests', initialTestId: t.id })}
                    className="w-full py-3 text-left flex items-center justify-between gap-3 hover:bg-slate-50 rounded-xl px-2 transition"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-amber-600 truncate">
                        {t.subject} · {t.total_marks} Marks · {t.duration_minutes} mins
                      </div>
                      <div className="text-sm font-semibold text-[#0A192F] truncate mt-0.5">{t.title}</div>
                      <div className="text-[11px] text-slate-500 tabular-nums mt-0.5 truncate">
                        Scheduled: {t.scheduled_date}
                      </div>
                    </div>
                    <span className="px-3 py-1.5 rounded-lg bg-[#0A192F] text-white text-xs font-semibold shrink-0">
                      Attempt
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* DPP Updates */}
          <section className="min-w-0 bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <FileCheck2 className="w-5 h-5 text-[#0A192F] shrink-0" />
                <h3 className="font-display text-base font-bold text-[#0A192F] truncate">DPP Updates</h3>
              </div>
              <button
                type="button"
                onClick={() => onNavigate({ name: 'study_category', category: 'dpps', title: 'DPPs' })}
                className="text-xs font-semibold text-[#0A192F] hover:text-amber-600 shrink-0"
              >
                All DPPs
              </button>
            </div>
            {dppUpdates.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 py-2">
                <p className="text-xs text-slate-500">No DPPs available yet.</p>
                {isAdmin && onAddContent && (
                  <button
                    type="button"
                    onClick={() => onAddContent('content')}
                    className="text-xs font-semibold text-[#0A192F] hover:text-amber-600 inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add DPP
                  </button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {dppUpdates.slice(0, 3).map((dpp) => (
                  <button
                    key={dpp.id}
                    type="button"
                    onClick={() => onOpenMaterial(dpp)}
                    className="w-full py-3 text-left flex items-center justify-between gap-3 hover:bg-slate-50 rounded-xl px-2 transition"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-amber-600 truncate">
                        {dpp.subject}
                        {dpp.file_size_label ? ` · ${dpp.file_size_label}` : ''}
                      </div>
                      <div className="text-sm font-semibold text-[#0A192F] truncate mt-0.5">{dpp.title}</div>
                    </div>
                    {dpp.is_dpp_completed === 1 ? (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 shrink-0">
                        <CheckCircle2 className="w-4 h-4" /> Done
                      </span>
                    ) : (
                      <span className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-[#0A192F] shrink-0">
                        Solve
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Important Announcements */}
        <section className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Megaphone className="w-5 h-5 text-amber-500 shrink-0" />
              <h3 className="font-display text-base font-bold text-[#0A192F] truncate">Important Announcements</h3>
            </div>
            <button
              type="button"
              onClick={onOpenNotifications}
              className="text-xs font-semibold text-[#0A192F] hover:text-amber-600 shrink-0"
            >
              View History
            </button>
          </div>
          {announcements.length === 0 ? (
            <p className="text-xs text-slate-500">No announcements yet.</p>
          ) : (
            <div className="grid md:grid-cols-2 gap-3">
              {announcements.slice(0, 4).map((ann) => (
                <div key={ann.id} className="min-w-0 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-xs font-bold text-[#0A192F] break-words">{ann.title}</div>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed break-words">{ann.message}</p>
                  <div className="text-[11px] text-slate-400 mt-1.5 tabular-nums">
                    {new Date(ann.created_at).toLocaleDateString()}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
};
