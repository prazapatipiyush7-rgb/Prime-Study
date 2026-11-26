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
} from 'lucide-react';
import {
  ActiveScreen,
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
}) => {
  const firstName = user.fullName.trim().split(/\s+/)[0] || user.fullName;
  const greeting = getTimeGreeting();

  const lecturePct =
    progress && progress.totalLectures > 0
      ? Math.round((progress.completedLectures / progress.totalLectures) * 100)
      : 0;

  return (
    <div className="min-h-screen bg-slate-50 pb-24">
      {/* Top Header */}
      <header className="sticky top-0 z-30 bg-[#0A192F] text-white border-b border-white/10">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <BrandMark size="sm" />
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-amber-400 tracking-wide">ABHAY BATCH</div>
              <h1 className="font-display text-base sm:text-lg font-bold text-white truncate">
                {greeting}, {firstName}!
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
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
        {/* Welcome Section */}
        <section className="bg-gradient-to-br from-[#0A192F] via-[#112240] to-[#0A192F] text-white rounded-2xl p-5 sm:p-7 border border-[#1B3358] flex flex-col md:flex-row md:items-center justify-between gap-5">
          <div className="max-w-xl">
            <div className="text-xs font-semibold text-amber-400">
              Class {course?.class_name || '10th'} · Session {course?.academic_session || '2026-27'}
            </div>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-white mt-1.5 [text-wrap:balance]">
              Welcome to {course?.title || 'ABHAY BATCH'}
            </h2>
            <p className="text-xs sm:text-sm text-slate-300 mt-2 leading-relaxed">
              {course?.description ||
                'Your complete Class 10th Board companion for daily live classes, HD video lectures, DPPs, and timed tests.'}
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onNavigate({ name: 'course_dashboard' })}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-amber-400 text-[#0A192F] font-semibold text-xs sm:text-sm flex items-center gap-2 hover:bg-amber-300 transition"
              >
                <BookOpen className="w-4 h-4" />
                <span>Open Course Dashboard</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate({ name: 'live_classes', initialTab: 0 })}
                className="min-h-[44px] px-4 py-2.5 rounded-xl bg-white/10 text-white font-semibold text-xs sm:text-sm hover:bg-white/15 transition"
              >
                Live Classes
              </button>
            </div>
          </div>

          {/* Student Learning Progress Summary */}
          <div className="bg-[#061021]/80 border border-white/10 rounded-2xl p-4 sm:p-5 md:w-80 shrink-0 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-amber-400">Student Learning Progress</span>
              <span className="font-mono text-xs font-bold text-white tabular-nums">{lecturePct}%</span>
            </div>
            <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
              <div className="h-full bg-amber-400 rounded-full transition-all" style={{ width: `${lecturePct}%` }} />
            </div>
            <div className="grid grid-cols-3 gap-2 pt-1 text-center">
              <div className="bg-white/5 rounded-xl py-2 px-1">
                <div className="font-display text-base font-bold text-white tabular-nums">
                  {progress?.completedLectures ?? 0}/{progress?.totalLectures ?? 0}
                </div>
                <div className="text-[11px] text-slate-400">Lectures</div>
              </div>
              <div className="bg-white/5 rounded-xl py-2 px-1">
                <div className="font-display text-base font-bold text-amber-400 tabular-nums">
                  {progress?.completedDpps ?? 0}/{progress?.totalDpps ?? 0}
                </div>
                <div className="text-[11px] text-slate-400">DPPs</div>
              </div>
              <div className="bg-white/5 rounded-xl py-2 px-1">
                <div className="font-display text-base font-bold text-white tabular-nums">
                  {progress?.avgScorePercent ?? 0}%
                </div>
                <div className="text-[11px] text-slate-400">Test Avg</div>
              </div>
            </div>
          </div>
        </section>

        {/* Continue Learning */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-lg font-bold text-[#0A192F]">Continue Learning</h3>
            <button
              type="button"
              onClick={() => onNavigate({ name: 'study_category', category: 'lectures', title: 'Lectures' })}
              className="text-xs font-semibold text-[#0A192F] hover:text-amber-600"
            >
              All Lectures
            </button>
          </div>
          {continueLearning.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-5 text-xs sm:text-sm text-slate-600 flex items-center justify-between gap-3">
              <span>Start any Class 10th lecture to resume right where you left off.</span>
              <button
                type="button"
                onClick={() => onNavigate({ name: 'study_category', category: 'lectures', title: 'Lectures' })}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0A192F] text-white text-xs font-semibold shrink-0"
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
                    className="text-left bg-white rounded-2xl border border-slate-200 overflow-hidden hover:border-[#0A192F] transition group"
                  >
                    <div className="relative aspect-video bg-[#0A192F]">
                      <img
                        src={lec.thumbnail_url}
                        alt={lec.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover opacity-85 group-hover:opacity-100 transition"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent flex items-end p-3">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-400">
                          <Play className="w-3.5 h-3.5 fill-current" /> Resume ({pct}%)
                        </span>
                      </div>
                    </div>
                    <div className="p-3.5">
                      <div className="text-[11px] font-semibold text-amber-600">{lec.subject}</div>
                      <div className="font-semibold text-sm text-[#0A192F] line-clamp-2 mt-0.5">{lec.title}</div>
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
          <div className="flex items-center justify-between">
            <h3 className="font-display text-lg font-bold text-[#0A192F]">Recently Uploaded Lectures</h3>
            <button
              type="button"
              onClick={() => onNavigate({ name: 'study_category', category: 'lectures', title: 'Lectures' })}
              className="text-xs font-semibold text-[#0A192F] hover:text-amber-600"
            >
              View All
            </button>
          </div>
          {recentLectures.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-5 text-xs text-slate-500">
              No lectures uploaded yet.
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {recentLectures.slice(0, 3).map((lec) => (
                <button
                  key={lec.id}
                  type="button"
                  onClick={() => onPlayLecture(lec)}
                  className="text-left bg-white rounded-2xl border border-slate-200 overflow-hidden hover:border-[#0A192F] transition flex flex-col"
                >
                  <div className="relative aspect-video bg-[#0A192F]">
                    <img
                      src={lec.thumbnail_url}
                      alt={lec.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent flex items-end justify-between p-3 text-white">
                      <span className="text-xs font-semibold text-amber-400">{lec.subject}</span>
                      <span className="text-xs font-mono tabular-nums">{lec.file_size_label}</span>
                    </div>
                  </div>
                  <div className="p-4 flex-1 flex flex-col justify-between">
                    <div>
                      <h4 className="font-display text-sm font-bold text-[#0A192F] line-clamp-2">{lec.title}</h4>
                      <p className="text-xs text-slate-500 mt-1">{lec.teacher_name}</p>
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
          <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ClipboardList className="w-5 h-5 text-[#0A192F]" />
                <h3 className="font-display text-base font-bold text-[#0A192F]">Upcoming Tests</h3>
              </div>
              <button
                type="button"
                onClick={() => onNavigate({ name: 'tests' })}
                className="text-xs font-semibold text-[#0A192F] hover:text-amber-600"
              >
                Open Tests
              </button>
            </div>
            {upcomingTests.length === 0 ? (
              <p className="text-xs text-slate-500">No tests scheduled right now.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {upcomingTests.slice(0, 3).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onNavigate({ name: 'tests', initialTestId: t.id })}
                    className="w-full py-3 text-left flex items-center justify-between gap-3 hover:bg-slate-50 rounded-xl px-2 transition"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-amber-600">
                        {t.subject} · {t.total_marks} Marks · {t.duration_minutes} mins
                      </div>
                      <div className="text-sm font-semibold text-[#0A192F] truncate mt-0.5">{t.title}</div>
                      <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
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
          <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileCheck2 className="w-5 h-5 text-[#0A192F]" />
                <h3 className="font-display text-base font-bold text-[#0A192F]">DPP Updates</h3>
              </div>
              <button
                type="button"
                onClick={() => onNavigate({ name: 'study_category', category: 'dpps', title: 'DPPs' })}
                className="text-xs font-semibold text-[#0A192F] hover:text-amber-600"
              >
                All DPPs
              </button>
            </div>
            {dppUpdates.length === 0 ? (
              <p className="text-xs text-slate-500">No DPP sheets uploaded yet.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {dppUpdates.slice(0, 3).map((dpp) => (
                  <button
                    key={dpp.id}
                    type="button"
                    onClick={() => onOpenMaterial(dpp)}
                    className="w-full py-3 text-left flex items-center justify-between gap-3 hover:bg-slate-50 rounded-xl px-2 transition"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-amber-600">
                        {dpp.subject} · {dpp.file_size_label}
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
        <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Megaphone className="w-5 h-5 text-amber-500" />
              <h3 className="font-display text-base font-bold text-[#0A192F]">Important Announcements</h3>
            </div>
            <button
              type="button"
              onClick={onOpenNotifications}
              className="text-xs font-semibold text-[#0A192F] hover:text-amber-600"
            >
              View History
            </button>
          </div>
          {announcements.length === 0 ? (
            <p className="text-xs text-slate-500">No announcements right now.</p>
          ) : (
            <div className="grid md:grid-cols-2 gap-3">
              {announcements.slice(0, 4).map((ann) => (
                <div key={ann.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-xs font-bold text-[#0A192F]">{ann.title}</div>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">{ann.message}</p>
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
