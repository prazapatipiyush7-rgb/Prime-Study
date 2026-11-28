import React, { useEffect, useRef, useState } from 'react';
import { Bell, BellRing, Calendar, Clock, Play, Plus, Radio, Video, X } from 'lucide-react';
import { requestNotificationPermission, sendBrowserNotification } from '../hooks/usePWAInstall';
import { apiRequest } from '../lib/api';
import { LiveClassItem } from '../types';

interface LiveClassesScreenProps {
  initialTab?: 0 | 1 | 2;
  classes: LiveClassItem[];
  isAdmin?: boolean;
  onRefresh: () => void;
  onWatchInternalRecording: (materialId: string) => void;
  onAddLiveClass?: () => void;
}

function formatCountdown(targetIso: string, nowMs: number): string {
  const diff = Math.max(0, Date.parse(targetIso) - nowMs);
  if (diff <= 0) return 'Starting now';
  const totalSec = Math.floor(diff / 1000);
  const days = Math.floor(totalSec / 86400);
  const hrs = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (days > 0) return `${days}d ${hrs}h ${mins}m`;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const LiveClassesScreen: React.FC<LiveClassesScreenProps> = ({
  initialTab = 0,
  classes,
  isAdmin = false,
  onRefresh,
  onWatchInternalRecording,
  onAddLiveClass,
}) => {
  // Fixed order: 1. Live, 2. Upcoming, 3. Completed
  const [activeTab, setActiveTab] = useState<number>(initialTab);
  const [nowMs, setNowMs] = useState<number>(Date.now());
  const [activeLiveModal, setActiveLiveModal] = useState<LiveClassItem | null>(null);
  const [recordingModal, setRecordingModal] = useState<LiveClassItem | null>(null);

  const pointerStartX = useRef<number | null>(null);
  const pointerStartY = useRef<number | null>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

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

  const liveList = classes.filter((c) => c.effective_status === 'live');
  const upcomingList = classes.filter((c) => c.effective_status === 'upcoming');
  const completedList = classes.filter((c) => c.effective_status === 'completed');

  const handleToggleReminder = async (item: LiveClassItem) => {
    try {
      const perm = await requestNotificationPermission();
      const res = await apiRequest<{ hasReminder: boolean }>(`/api/live-classes/${item.id}/reminder`, {
        method: 'POST',
      });
      if (res.hasReminder && perm === 'granted') {
        sendBrowserNotification(
          `Reminder Set: ${item.title}`,
          `${item.subject}${item.teacher_name ? ` with ${item.teacher_name}` : ''} on ${new Date(item.scheduled_start).toLocaleString()}`
        );
      }
      onRefresh();
    } catch {
      // ignore
    }
  };

  const handleJoinLive = (item: LiveClassItem) => {
    setActiveLiveModal(item);
  };

  const handleWatchRecording = (item: LiveClassItem) => {
    if (!item.recording_url) return;
    if (item.recording_url.startsWith('internal-lesson://')) {
      const matId = item.recording_url.replace('internal-lesson://', '');
      onWatchInternalRecording(matId);
      return;
    }
    setRecordingModal(item);
  };

  const tabs = ['Live', 'Upcoming', 'Completed'];

  return (
    <div className="min-h-screen w-full max-w-[100vw] overflow-x-clip bg-slate-50 pb-24 flex flex-col">
      <header className="sticky top-0 z-30 bg-[#0A192F] text-white border-b border-white/10">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Radio className="w-5 h-5 text-amber-400 shrink-0" />
            <h1 className="font-display text-base sm:text-lg font-bold truncate">Live Classes</h1>
          </div>
          {isAdmin && onAddLiveClass ? (
            <button
              type="button"
              onClick={onAddLiveClass}
              className="min-h-[36px] px-3 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold flex items-center gap-1.5 shrink-0"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>Add Live Class</span>
            </button>
          ) : (
            <span className="text-[11px] sm:text-xs text-slate-300 font-medium truncate max-w-[48%] text-right">
              Class Schedule
            </span>
          )}
        </div>

        {/* Exact 3 Swipeable Slide Tabs: Live, Upcoming, Completed */}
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

      {/* Horizontally Swipeable Viewport */}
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
          {/* Slide 1: Live */}
          <div className="w-full min-w-0 shrink-0 px-4 sm:px-6 py-5 sm:py-6">
            <div className="max-w-6xl mx-auto">
              {liveList.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-200 p-8 sm:p-10 text-center max-w-xl mx-auto">
                  <Radio className="w-9 h-9 text-slate-400 mx-auto" />
                  <h2 className="font-display text-lg font-bold text-[#0A192F] mt-3">No live classes right now</h2>
                  <p className="text-xs text-slate-500 mt-1">
                    Swipe to Upcoming to check scheduled sessions and reminders.
                  </p>
                  {isAdmin && onAddLiveClass && (
                    <button
                      type="button"
                      onClick={onAddLiveClass}
                      className="mt-4 min-h-[42px] px-5 rounded-xl bg-[#0A192F] text-amber-400 text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Schedule Live Class</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid md:grid-cols-2 gap-4">
                  {liveList.map((lc) => (
                    <div
                      key={lc.id}
                      className="min-w-0 bg-white rounded-2xl border border-slate-200 overflow-hidden flex flex-col"
                    >
                      <div className="relative aspect-video bg-[#0A192F]">
                        {lc.thumbnail_url ? (
                          <img
                            src={lc.thumbnail_url}
                            alt={lc.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full bg-gradient-to-br from-[#061021] via-[#0A192F] to-[#112240] flex items-center justify-center">
                            <Radio className="w-10 h-10 text-amber-400/75" />
                          </div>
                        )}
                        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent flex flex-col justify-between p-4">
                          <div className="inline-flex items-center gap-2 self-start bg-red-600 text-white text-[11px] font-bold px-2.5 py-1 rounded-lg">
                            <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
                            <span>LIVE NOW</span>
                          </div>
                          <div className="text-xs text-amber-400 font-semibold truncate">{lc.subject}</div>
                        </div>
                      </div>
                      <div className="p-4 sm:p-5 flex-1 flex flex-col justify-between gap-4 min-w-0">
                        <div className="min-w-0">
                          <h3 className="font-display text-base font-bold text-[#0A192F] break-words">{lc.title}</h3>
                          {lc.teacher_name && (
                            <p className="text-xs text-slate-600 mt-1 truncate">Educator: {lc.teacher_name}</p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleJoinLive(lc)}
                          className="w-full min-h-[46px] rounded-xl bg-amber-400 text-[#0A192F] font-bold text-sm flex items-center justify-center gap-2 hover:bg-amber-300 transition"
                        >
                          <Video className="w-4 h-4 shrink-0" />
                          <span>Join Live Class</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Slide 2: Upcoming */}
          <div className="w-full min-w-0 shrink-0 px-4 sm:px-6 py-5 sm:py-6">
            <div className="max-w-6xl mx-auto">
              {upcomingList.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-200 p-8 sm:p-10 text-center max-w-xl mx-auto">
                  <Calendar className="w-9 h-9 text-slate-400 mx-auto" />
                  <h2 className="font-display text-lg font-bold text-[#0A192F] mt-3">No live classes scheduled</h2>
                  <p className="text-xs text-slate-500 mt-1">Upcoming live classes will appear here once scheduled.</p>
                  {isAdmin && onAddLiveClass && (
                    <button
                      type="button"
                      onClick={onAddLiveClass}
                      className="mt-4 min-h-[42px] px-5 rounded-xl bg-[#0A192F] text-amber-400 text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Schedule Live Class</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid md:grid-cols-2 gap-4">
                  {upcomingList.map((lc) => {
                    const startDt = new Date(lc.scheduled_start);
                    return (
                      <div
                        key={lc.id}
                        className="min-w-0 bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 flex flex-col justify-between gap-4"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-amber-600 truncate">{lc.subject}</span>
                            <span className="font-mono font-semibold text-[#0A192F] tabular-nums shrink-0">
                              Starts in {formatCountdown(lc.scheduled_start, nowMs)}
                            </span>
                          </div>
                          <h3 className="font-display text-base font-bold text-[#0A192F] mt-1.5 break-words">{lc.title}</h3>
                          {lc.teacher_name && (
                            <p className="text-xs text-slate-600 mt-1 truncate">Educator: {lc.teacher_name}</p>
                          )}
                          <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-slate-500 tabular-nums">
                            <span className="inline-flex items-center gap-1">
                              <Calendar className="w-3.5 h-3.5 shrink-0" /> {startDt.toLocaleDateString()}
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <Clock className="w-3.5 h-3.5 shrink-0" />{' '}
                              {startDt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleToggleReminder(lc)}
                          className={`w-full min-h-[44px] rounded-xl font-semibold text-xs flex items-center justify-center gap-2 transition ${
                            lc.has_reminder
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-[#0A192F] text-white hover:bg-[#112240]'
                          }`}
                        >
                          {lc.has_reminder ? <BellRing className="w-4 h-4 shrink-0" /> : <Bell className="w-4 h-4 text-amber-400 shrink-0" />}
                          <span>{lc.has_reminder ? 'Reminder Set' : 'Set Reminder'}</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Slide 3: Completed */}
          <div className="w-full min-w-0 shrink-0 px-4 sm:px-6 py-5 sm:py-6">
            <div className="max-w-6xl mx-auto">
              {completedList.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-200 p-8 sm:p-10 text-center max-w-xl mx-auto">
                  <Video className="w-9 h-9 text-slate-400 mx-auto" />
                  <h2 className="font-display text-lg font-bold text-[#0A192F] mt-3">No completed classes yet</h2>
                  <p className="text-xs text-slate-500 mt-1">Completed live sessions and recordings will appear here.</p>
                </div>
              ) : (
                <div className="grid md:grid-cols-2 gap-4">
                  {completedList.map((lc) => {
                    const endDt = new Date(lc.scheduled_end);
                    const hasRec = Boolean(lc.recording_url);
                    return (
                      <div
                        key={lc.id}
                        className="min-w-0 bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 flex flex-col justify-between gap-4"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-amber-600 truncate">
                            {lc.subject}
                            {lc.duration_label ? ` · ${lc.duration_label}` : ''}
                          </div>
                          <h3 className="font-display text-base font-bold text-[#0A192F] mt-1 break-words">{lc.title}</h3>
                          {lc.teacher_name && (
                            <p className="text-xs text-slate-600 mt-1 truncate">Educator: {lc.teacher_name}</p>
                          )}
                          <div className="text-xs text-slate-500 mt-2 tabular-nums">
                            Completed on {endDt.toLocaleDateString()}
                          </div>
                        </div>

                        {hasRec ? (
                          <button
                            type="button"
                            onClick={() => handleWatchRecording(lc)}
                            className="w-full min-h-[44px] rounded-xl bg-[#0A192F] text-white text-xs font-semibold flex items-center justify-center gap-2 hover:bg-[#112240] transition"
                          >
                            <Play className="w-4 h-4 text-amber-400 shrink-0" />
                            <span>Watch Recording</span>
                          </button>
                        ) : (
                          <div className="w-full min-h-[44px] rounded-xl bg-slate-100 text-slate-500 text-xs font-semibold flex items-center justify-center">
                            Recording Not Available
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Live Class Join / Stream Modal */}
      {activeLiveModal && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl bg-[#0A192F] text-white rounded-2xl border border-white/15 overflow-hidden shadow-2xl">
            <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs text-amber-400 font-semibold truncate">{activeLiveModal.subject} · Live Session</div>
                <h3 className="font-display text-base font-bold truncate">{activeLiveModal.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setActiveLiveModal(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-white/10 shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="aspect-video rounded-xl overflow-hidden bg-[#061021] border border-white/10 relative">
                {activeLiveModal.thumbnail_url && (
                  <img
                    src={activeLiveModal.thumbnail_url}
                    alt={activeLiveModal.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover opacity-50"
                  />
                )}
                <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center">
                  <div className="px-3 py-1 rounded-lg bg-red-600 text-white text-xs font-bold mb-3">
                    LIVE BROADCAST READY
                  </div>
                  <p className="text-sm font-semibold">
                    {activeLiveModal.teacher_name
                      ? `${activeLiveModal.teacher_name} is hosting this live session.`
                      : 'This live session is ready to join.'}
                  </p>
                  {activeLiveModal.meeting_url && (
                    <a
                      href={activeLiveModal.meeting_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-4 px-5 py-3 rounded-xl bg-amber-400 text-[#0A192F] font-bold text-sm hover:bg-amber-300 transition"
                    >
                      Launch Live Classroom Stream
                    </a>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* External Recording Modal */}
      {recordingModal && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl bg-[#0A192F] text-white rounded-2xl border border-white/15 overflow-hidden">
            <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
              <h3 className="font-display text-base font-bold truncate">{recordingModal.title}</h3>
              <button
                type="button"
                onClick={() => setRecordingModal(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              {recordingModal.recording_url.endsWith('.mp4') || recordingModal.recording_url.endsWith('.webm') ? (
                <video src={recordingModal.recording_url} controls className="w-full rounded-xl bg-black aspect-video" />
              ) : (
                <div className="p-6 text-center bg-[#061021] rounded-xl space-y-3">
                  <p className="text-sm text-slate-300">Recorded class playback is ready.</p>
                  <a
                    href={recordingModal.recording_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex px-5 py-2.5 rounded-xl bg-amber-400 text-[#0A192F] font-bold text-sm"
                  >
                    Open Recording Link
                  </a>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
