import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AccessKeyModal } from './components/AccessKeyModal';
import { AdminPanel } from './components/AdminPanel';
import { AuthScreen } from './components/AuthScreen';
import { BottomNav } from './components/BottomNav';
import { BrandMark } from './components/BrandMark';
import { CourseDashboardScreen } from './components/CourseDashboardScreen';
import {
  AboutPage,
  CertificatesPage,
  ContactUsPage,
  DownloadsPage,
  HelpSupportPage,
  PrivacyPolicyPage,
  PurchaseHistoryPage,
  SettingsPage,
  StudyMaterialsHubPage,
  TermsPage,
} from './components/DrawerPages';
import { EditProfileScreen } from './components/EditProfileScreen';
import { HomeScreen } from './components/HomeScreen';
import { LiveClassesScreen } from './components/LiveClassesScreen';
import { MyLibraryScreen } from './components/MyLibraryScreen';
import { NotificationsModal } from './components/NotificationsModal';
import { PdfViewerModal } from './components/PdfViewerModal';
import { ProfileScreen } from './components/ProfileScreen';
import { SideDrawer } from './components/SideDrawer';
import { StudySectionScreen } from './components/StudySectionScreen';
import { TestsView } from './components/TestsView';
import { VideoLecturePlayer } from './components/VideoLecturePlayer';
import { requestNotificationPermission, sendBrowserNotification, useOnlineStatus } from './hooks/usePWAInstall';
import { apiRequest, setAuthToken } from './lib/api';
import {
  clearDeviceSessionToken,
  loadDeviceSessionToken,
  saveDeviceSessionToken,
} from './lib/persistentSession';
import { signOutSupabaseClient, subscribeToSessionTokenChanges } from './lib/supabaseClient';
import {
  ActiveScreen,
  AdminTab,
  Course,
  LiveClassItem,
  MainTab,
  NotificationItem,
  ProgressSummary,
  StudyMaterial,
  TestSummary,
  User,
} from './types';
import { AlertCircle, ArrowLeft, LogOut, Plus, RefreshCw, X } from 'lucide-react';

const LOCKED_STUDY_SCREENS = new Set<ActiveScreen['name']>([
  'course_dashboard',
  'study_category',
  'tests',
  'live_classes',
  'downloads',
  'study_materials_hub',
]);

export default function App() {
  const isOnline = useOnlineStatus();
  const [authChecking, setAuthChecking] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  const [screen, setScreen] = useState<ActiveScreen>({ name: 'home' });
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [accessModalOpen, setAccessModalOpen] = useState(false);
  const [exitConfirmOpen, setExitConfirmOpen] = useState(false);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);

  const [courses, setCourses] = useState<Course[]>([]);
  const [materials, setMaterials] = useState<StudyMaterial[]>([]);
  const [tests, setTests] = useState<TestSummary[]>([]);
  const [liveClasses, setLiveClasses] = useState<LiveClassItem[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [progress, setProgress] = useState<ProgressSummary | null>(null);
  const [continueLearning, setContinueLearning] = useState<StudyMaterial[]>([]);

  const [activeLecture, setActiveLecture] = useState<StudyMaterial | null>(null);
  const [activePdf, setActivePdf] = useState<StudyMaterial | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  const loggingOutRef = useRef(false);
  const isExitingRef = useRef(false);
  const isInitialNotifLoad = useRef(true);
  const seenNotificationIds = useRef<Set<string>>(new Set());
  const screenRef = useRef<ActiveScreen>(screen);
  const overlayStateRef = useRef({
    drawerOpen: false,
    notifOpen: false,
    accessModalOpen: false,
    exitConfirmOpen: false,
    hasActiveLecture: false,
    hasActivePdf: false,
  });

  screenRef.current = screen;
  overlayStateRef.current = {
    drawerOpen,
    notifOpen,
    accessModalOpen,
    exitConfirmOpen,
    hasActiveLecture: Boolean(activeLecture),
    hasActivePdf: Boolean(activePdf),
  };

  const hasBatchAccess = Boolean(user && (user.role === 'admin' || user.batchUnlocked));

  const forceRemoteSessionLogout = useCallback(async (message?: string) => {
    if (loggingOutRef.current) return;
    loggingOutRef.current = true;
    try {
      await signOutSupabaseClient().catch(() => {});
      await clearDeviceSessionToken().catch(() => {});
      setAuthToken(null);
      setUser(null);
      setActiveLecture(null);
      setActivePdf(null);
      setAccessModalOpen(false);
      setExitConfirmOpen(false);
      setDrawerOpen(false);
      setNotifOpen(false);
      setScreen({ name: 'home' });
      setSessionNotice(
        message || 'You have been logged out because your account was signed in on another device.'
      );
    } finally {
      loggingOutRef.current = false;
    }
  }, []);

  const loadDashboardData = useCallback(async () => {
    setIsSyncing(true);
    try {
      const [coursesRes, matsRes, testsRes, liveRes, notifRes, progRes] = await Promise.all([
        apiRequest<{ courses: Course[] }>('/api/courses'),
        apiRequest<{ materials: StudyMaterial[] }>('/api/materials'),
        apiRequest<{ tests: TestSummary[] }>('/api/tests'),
        apiRequest<{ classes: LiveClassItem[] }>('/api/live-classes'),
        apiRequest<{ notifications: NotificationItem[]; unreadCount: number }>('/api/notifications'),
        apiRequest<{ summary: ProgressSummary; continueLearning: StudyMaterial[] }>('/api/progress'),
      ]);
      setCourses(coursesRes.courses);
      setMaterials(matsRes.materials);
      setTests(testsRes.tests);
      setLiveClasses(liveRes.classes);
      setNotifications(notifRes.notifications);
      setUnreadCount(notifRes.unreadCount);
      setProgress(progRes.summary);
      setContinueLearning(progRes.continueLearning);

      const newNotifs = notifRes.notifications || [];
      if (isInitialNotifLoad.current) {
        for (const n of newNotifs) {
          seenNotificationIds.current.add(n.id);
        }
        isInitialNotifLoad.current = false;
      } else {
        for (const n of newNotifs) {
          if (!seenNotificationIds.current.has(n.id)) {
            seenNotificationIds.current.add(n.id);
            if (n.is_read === 0) {
              sendBrowserNotification(n.title, n.message);
            }
          }
        }
      }

      setSyncError(null);
    } catch (err) {
      setSyncError(
        err instanceof Error ? err.message : 'Failed to load batch content from Supabase cloud. Please retry.'
      );
    } finally {
      setIsSyncing(false);
    }
  }, []);

  useEffect(() => {
    apiRequest<{ user: User }>('/api/auth/me')
      .then(async (res) => {
        if (res.user.activeSessionToken) {
          await saveDeviceSessionToken(res.user.activeSessionToken).catch(() => {});
        }
        setUser(res.user);
      })
      .catch(async (err) => {
        const msg = err instanceof Error ? err.message : '';
        if (msg.toLowerCase().includes('signed in on another device')) {
          await signOutSupabaseClient().catch(() => {});
          await clearDeviceSessionToken().catch(() => {});
          setSessionNotice(msg);
        }
        setUser(null);
      })
      .finally(() => {
        setAuthChecking(false);
      });
  }, []);

  useEffect(() => {
    const handleSessionReplacedEvent = (evt: Event) => {
      const custom = evt as CustomEvent<{ message?: string }>;
      void forceRemoteSessionLogout(custom.detail?.message);
    };
    const handleBatchLockedEvent = () => {
      setActiveLecture(null);
      setActivePdf(null);
      setAccessModalOpen(true);
    };
    window.addEventListener('prime-study-session-replaced', handleSessionReplacedEvent);
    window.addEventListener('prime-study-batch-locked', handleBatchLockedEvent);
    return () => {
      window.removeEventListener('prime-study-session-replaced', handleSessionReplacedEvent);
      window.removeEventListener('prime-study-batch-locked', handleBatchLockedEvent);
    };
  }, [forceRemoteSessionLogout]);

  useEffect(() => {
    if (!user) return;
    loadDashboardData();
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        loadDashboardData();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [user?.id, user?.batchUnlocked, user?.role, loadDashboardData]);

  // Single-device login enforcement for students: Realtime + periodic server/cloud check
  useEffect(() => {
    if (!user || user.role !== 'student') return;

    let cancelled = false;

    const verifyActiveSession = async () => {
      if (cancelled) return;
      try {
        const localToken = await loadDeviceSessionToken();
        const res = await apiRequest<{
          ok?: boolean;
          valid?: boolean;
          user?: User;
        }>('/api/auth/session-check');
        if (cancelled) return;
        if (res.valid === false) {
          await forceRemoteSessionLogout();
          return;
        }
        if (res.user) {
          if (
            localToken &&
            res.user.activeSessionToken &&
            res.user.activeSessionToken !== localToken
          ) {
            await forceRemoteSessionLogout();
            return;
          }
          setUser((prev) => {
            if (!prev) return prev;
            if (
              prev.batchUnlocked !== res.user!.batchUnlocked ||
              prev.activeSessionToken !== res.user!.activeSessionToken
            ) {
              return res.user!;
            }
            return prev;
          });
        }
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : '';
        if (msg.toLowerCase().includes('signed in on another device')) {
          await forceRemoteSessionLogout(msg);
        }
      }
    };

    const unsubscribeRealtime = subscribeToSessionTokenChanges(
      user.id,
      user.mobile,
      async (remoteToken) => {
        if (cancelled || !remoteToken) return;
        const localToken = await loadDeviceSessionToken();
        if (localToken && remoteToken !== localToken) {
          await forceRemoteSessionLogout();
        }
      }
    );

    const intervalId = window.setInterval(verifyActiveSession, 8000);
    const handleFocusOrResume = () => {
      if (document.visibilityState === 'visible') {
        void verifyActiveSession();
      }
    };
    window.addEventListener('focus', handleFocusOrResume);
    document.addEventListener('visibilitychange', handleFocusOrResume);

    return () => {
      cancelled = true;
      unsubscribeRealtime();
      window.clearInterval(intervalId);
      window.removeEventListener('focus', handleFocusOrResume);
      document.removeEventListener('visibilitychange', handleFocusOrResume);
    };
  }, [user?.id, user?.role, user?.mobile, forceRemoteSessionLogout]);

  // Smart back button navigation & exit confirmation (Browser Popstate + Android Hardware Back)
  const handleBackNavigation = useCallback(() => {
    const overlays = overlayStateRef.current;
    if (overlays.exitConfirmOpen) {
      setExitConfirmOpen(false);
      return;
    }
    if (overlays.hasActiveLecture) {
      setActiveLecture(null);
      return;
    }
    if (overlays.hasActivePdf) {
      setActivePdf(null);
      return;
    }
    if (overlays.accessModalOpen) {
      setAccessModalOpen(false);
      return;
    }
    if (overlays.notifOpen) {
      setNotifOpen(false);
      return;
    }
    if (overlays.drawerOpen) {
      setDrawerOpen(false);
      return;
    }
    if (screenRef.current.name !== 'home') {
      setScreen({ name: 'home' });
      return;
    }
    setExitConfirmOpen(true);
  }, []);

  useEffect(() => {
    if (!user) return;
    isExitingRef.current = false;

    const currentState = window.history.state as { primeStudyGuard?: boolean } | null;
    if (!currentState?.primeStudyGuard) {
      window.history.pushState({ primeStudyGuard: true }, '', window.location.href);
    }

    const onPopState = () => {
      if (isExitingRef.current) return;
      window.history.pushState({ primeStudyGuard: true }, '', window.location.href);
      handleBackNavigation();
    };

    const onHardwareBack = () => {
      handleBackNavigation();
    };

    window.addEventListener('popstate', onPopState);
    window.addEventListener('prime-study-hardware-back', onHardwareBack);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('prime-study-hardware-back', onHardwareBack);
    };
  }, [user?.id, handleBackNavigation]);

  const handleConfirmExitApp = () => {
    setExitConfirmOpen(false);
    const bridge = (window as { AndroidBridge?: { exitApp?: () => void } }).AndroidBridge;
    if (bridge?.exitApp) {
      bridge.exitApp();
      return;
    }
    isExitingRef.current = true;
    window.history.back();
  };

  const navigateScreen = useCallback(
    (nextScreen: ActiveScreen) => {
      if (!hasBatchAccess && LOCKED_STUDY_SCREENS.has(nextScreen.name)) {
        setAccessModalOpen(true);
        return;
      }
      setScreen(nextScreen);
    },
    [hasBatchAccess]
  );

  const handlePlayLecture = useCallback(
    (lecture: StudyMaterial) => {
      if (!hasBatchAccess) {
        setAccessModalOpen(true);
        return;
      }
      setActiveLecture(lecture);
    },
    [hasBatchAccess]
  );

  const handleOpenPdf = useCallback(
    (mat: StudyMaterial) => {
      if (!hasBatchAccess) {
        setAccessModalOpen(true);
        return;
      }
      setActivePdf(mat);
    },
    [hasBatchAccess]
  );

  const handleLogout = () => {
    setDrawerOpen(false);
    setLogoutConfirmOpen(true);
  };

  const executeLogout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    await signOutSupabaseClient().catch(() => {});
    await clearDeviceSessionToken().catch(() => {});
    setAuthToken(null);
    setUser(null);
    setSessionNotice(null);
    setAccessModalOpen(false);
    setExitConfirmOpen(false);
    setLogoutConfirmOpen(false);
    setScreen({ name: 'home' });
    setDrawerOpen(false);
  };

  const handleBottomTab = (tab: MainTab) => {
    if (tab === 'home') setScreen({ name: 'home' });
    if (tab === 'my_courses') setScreen({ name: 'my_library', initialTab: 0 });
    if (tab === 'live_classes') navigateScreen({ name: 'live_classes', initialTab: 0 });
    if (tab === 'profile') setScreen({ name: 'profile' });
  };

  const activeBottomTab: MainTab =
    screen.name === 'my_library' ||
    screen.name === 'course_dashboard' ||
    screen.name === 'study_category' ||
    screen.name === 'tests'
      ? 'my_courses'
      : screen.name === 'live_classes'
        ? 'live_classes'
        : screen.name === 'profile' || screen.name === 'edit_profile'
          ? 'profile'
          : 'home';

  const handleTapNotification = async (notif: NotificationItem) => {
    setNotifOpen(false);
    if (notif.is_read === 0) {
      await apiRequest(`/api/notifications/${notif.id}/read`, { method: 'POST' }).catch(() => {});
      loadDashboardData();
    }
    if (notif.target_screen === 'live_classes') {
      navigateScreen({ name: 'live_classes', initialTab: 0 });
    } else if (notif.target_screen === 'tests') {
      navigateScreen({ name: 'tests', initialTestId: notif.target_id || undefined });
    } else if (notif.target_screen === 'course_dashboard') {
      navigateScreen({ name: 'course_dashboard' });
    } else if (notif.target_screen === 'course_category') {
      const cat = (notif.target_id || 'lectures') as StudyMaterial['category'];
      const labels: Record<string, string> = {
        lectures: 'Lectures',
        dpps: 'DPPs',
        notes: 'Notes',
      };
      navigateScreen({ name: 'study_category', category: cat, title: labels[cat] || 'Study Materials' });
    } else {
      setScreen({ name: 'home' });
    }
  };

  const handleMarkAllRead = async () => {
    await apiRequest('/api/notifications/read-all', { method: 'POST' });
    loadDashboardData();
  };

  const handleWatchRecordingById = (materialId: string) => {
    if (!hasBatchAccess) {
      setAccessModalOpen(true);
      return;
    }
    const found = materials.find((m) => m.id === materialId);
    if (found) {
      setActiveLecture(found);
    }
  };

  const openAdmin = (initialTab: AdminTab = 'content') => {
    setScreen({ name: 'admin', initialTab });
  };

  if (!isOnline) {
    return (
      <div className="min-h-screen bg-[#0A192F] text-white flex flex-col items-center justify-center gap-6 px-6 py-10 text-center select-none animate-fadeIn">
        <BrandMark size="splash" />
        <div className="space-y-2 max-w-md">
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">No Internet Connection</h1>
          <p className="text-sm text-slate-300 leading-relaxed">
            No Internet Connection. Please check your network and try again.
          </p>
        </div>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="min-h-[48px] px-8 rounded-2xl bg-amber-400 text-[#0A192F] font-bold text-sm flex items-center gap-2.5 hover:bg-amber-300 transition shadow-xl"
        >
          <RefreshCw className="w-4 h-4 shrink-0" />
          <span>Retry</span>
        </button>
      </div>
    );
  }

  if (authChecking) {
    return (
      <div className="min-h-screen bg-[#0A192F] text-white flex flex-col items-center justify-center gap-5 px-6 py-8">
        <BrandMark size="splash" />
        <div className="w-7 h-7 rounded-full border-2 border-amber-400 border-t-transparent animate-spin" />
        <div className="font-display text-sm font-semibold text-amber-400">Loading Prime Study...</div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        sessionNotice={sessionNotice}
        onDismissNotice={() => setSessionNotice(null)}
        onSuccess={(authenticatedUser, sessionToken) => {
          void requestNotificationPermission().catch(() => {});
          const tokenToPersist = sessionToken || authenticatedUser.activeSessionToken;
          if (tokenToPersist) {
            void saveDeviceSessionToken(tokenToPersist).catch(() => {});
          }
          setSessionNotice(null);
          setUser(authenticatedUser);
          setScreen(
            authenticatedUser.role === 'admin' ? { name: 'admin', initialTab: 'content' } : { name: 'home' }
          );
        }}
      />
    );
  }

  const isAdmin = user.role === 'admin';
  const primaryCourse = courses[0] || null;
  const activeDashboardCourse =
    screen.name === 'course_dashboard' && screen.courseId
      ? courses.find((c) => c.id === screen.courseId) || primaryCourse
      : primaryCourse;

  const ebooks = materials.filter((m) => m.category === 'ebooks');

  return (
    <div className="min-h-screen w-full max-w-[100vw] overflow-x-clip bg-slate-50 text-slate-900">
      {!isOnline && (
        <div className="fixed top-14 left-4 right-4 z-50 max-w-md mx-auto rounded-xl bg-amber-500 text-[#0A192F] px-3.5 py-2 text-xs font-bold shadow-lg text-center">
          Offline Mode — Downloaded materials remain accessible in My Downloads.
        </div>
      )}

      {syncError && screen.name !== 'admin' && (
        <div className="fixed top-16 left-4 right-4 z-40 max-w-2xl mx-auto rounded-xl bg-red-50 border border-red-300 text-red-900 px-3.5 py-2.5 text-xs shadow-lg flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <div className="font-bold">Cloud Sync Error</div>
            <div className="text-red-700 break-words">{syncError}</div>
          </div>
          <button
            type="button"
            onClick={loadDashboardData}
            disabled={isSyncing}
            className="px-2.5 py-1 rounded-lg bg-red-600 text-white font-semibold flex items-center gap-1 shrink-0 disabled:opacity-60"
          >
            <RefreshCw className={`w-3 h-3 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>Retry</span>
          </button>
          <button
            type="button"
            onClick={() => setSyncError(null)}
            aria-label="Dismiss sync error"
            className="p-1 text-red-400 hover:text-red-700 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {screen.name === 'home' && (
        <HomeScreen
          user={user}
          course={primaryCourse}
          progress={progress}
          continueLearning={continueLearning}
          announcements={notifications}
          unreadCount={unreadCount}
          isBatchUnlocked={hasBatchAccess}
          onRequestUnlock={() => setAccessModalOpen(true)}
          onOpenNotifications={() => setNotifOpen(true)}
          onOpenDrawer={() => setDrawerOpen(true)}
          onNavigate={navigateScreen}
          onPlayLecture={handlePlayLecture}
          onAddContent={isAdmin ? openAdmin : undefined}
        />
      )}

      {screen.name === 'my_library' && (
        <MyLibraryScreen
          initialTab={screen.initialTab ?? 0}
          courses={courses}
          ebooks={ebooks}
          isAdmin={isAdmin}
          isBatchUnlocked={hasBatchAccess}
          onRequestUnlock={() => setAccessModalOpen(true)}
          onBack={() => setScreen({ name: 'home' })}
          onViewCourse={(courseId) => navigateScreen({ name: 'course_dashboard', courseId })}
          onOpenEbook={handleOpenPdf}
          onTestCompleted={loadDashboardData}
          onAddContent={isAdmin ? openAdmin : undefined}
        />
      )}

      {screen.name === 'course_dashboard' && (
        <CourseDashboardScreen
          course={activeDashboardCourse}
          unreadCount={unreadCount}
          isAdmin={isAdmin}
          isBatchUnlocked={hasBatchAccess}
          onRequestUnlock={() => setAccessModalOpen(true)}
          onBack={() => setScreen({ name: 'my_library', initialTab: 0 })}
          onOpenNotifications={() => setNotifOpen(true)}
          onSelectCategory={(category, title) => navigateScreen({ name: 'study_category', category, title })}
          onSelectTests={() => navigateScreen({ name: 'tests' })}
          onAddContent={isAdmin ? () => openAdmin('content') : undefined}
        />
      )}

      {screen.name === 'study_category' && (
        <StudySectionScreen
          category={screen.category}
          title={screen.title}
          materials={materials}
          isAdmin={isAdmin}
          isBatchUnlocked={hasBatchAccess}
          onRequestUnlock={() => setAccessModalOpen(true)}
          onBack={() => setScreen({ name: 'course_dashboard' })}
          onPlayLecture={handlePlayLecture}
          onOpenPdf={handleOpenPdf}
          onRefresh={loadDashboardData}
          onAddContent={isAdmin ? () => openAdmin('content') : undefined}
        />
      )}

      {screen.name === 'tests' && (
        <div className="min-h-screen w-full max-w-[100vw] overflow-x-clip bg-slate-50 pb-24">
          <header className="sticky top-0 z-30 bg-[#0A192F] text-white border-b border-white/10">
            <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setScreen({ name: 'course_dashboard' })}
                  className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center rounded-xl hover:bg-white/10 shrink-0"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <h1 className="font-display text-lg font-bold truncate">Tests</h1>
              </div>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => openAdmin('tests')}
                  className="min-h-[36px] px-3 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold flex items-center gap-1.5 shrink-0"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span>Add Test</span>
                </button>
              )}
            </div>
          </header>
          <main className="max-w-6xl mx-auto px-4 sm:px-6 pt-5">
            <TestsView
              initialTestId={screen.initialTestId}
              isAdmin={isAdmin}
              isBatchUnlocked={hasBatchAccess}
              onRequestUnlock={() => setAccessModalOpen(true)}
              onTestCompleted={loadDashboardData}
              onAddTest={isAdmin ? () => openAdmin('tests') : undefined}
            />
          </main>
        </div>
      )}

      {screen.name === 'live_classes' && (
        <LiveClassesScreen
          initialTab={screen.initialTab ?? 0}
          classes={liveClasses}
          isAdmin={isAdmin}
          isBatchUnlocked={hasBatchAccess}
          onRequestUnlock={() => setAccessModalOpen(true)}
          onRefresh={loadDashboardData}
          onWatchInternalRecording={handleWatchRecordingById}
          onAddLiveClass={isAdmin ? () => openAdmin('live') : undefined}
        />
      )}

      {screen.name === 'profile' && (
        <ProfileScreen
          user={user}
          progress={progress}
          onEditDetails={() => setScreen({ name: 'edit_profile' })}
          onOpenAdmin={() => openAdmin('content')}
        />
      )}

      {screen.name === 'edit_profile' && (
        <EditProfileScreen
          user={user}
          onBack={() => setScreen({ name: 'profile' })}
          onSaved={(updated) => {
            setUser(updated);
            setScreen({ name: 'profile' });
          }}
        />
      )}

      {screen.name === 'downloads' && (
        <DownloadsPage
          isBatchUnlocked={hasBatchAccess}
          onRequestUnlock={() => setAccessModalOpen(true)}
          onBack={() => setScreen({ name: 'home' })}
          onOpenPdf={handleOpenPdf}
        />
      )}
      {screen.name === 'purchases' && (
        <PurchaseHistoryPage
          isBatchUnlocked={hasBatchAccess}
          onRequestUnlock={() => setAccessModalOpen(true)}
          onBack={() => setScreen({ name: 'home' })}
        />
      )}
      {screen.name === 'certificates' && <CertificatesPage onBack={() => setScreen({ name: 'home' })} />}
      {screen.name === 'study_materials_hub' && (
        <StudyMaterialsHubPage
          materials={materials}
          isAdmin={isAdmin}
          isBatchUnlocked={hasBatchAccess}
          onRequestUnlock={() => setAccessModalOpen(true)}
          onBack={() => setScreen({ name: 'home' })}
          onOpenPdf={handleOpenPdf}
          onAddContent={isAdmin ? () => openAdmin('content') : undefined}
        />
      )}
      {screen.name === 'help_support' && <HelpSupportPage onBack={() => setScreen({ name: 'home' })} />}
      {screen.name === 'contact_us' && (
        <ContactUsPage
          onBack={() => setScreen({ name: 'home' })}
          onOpenSupport={() => setScreen({ name: 'help_support' })}
        />
      )}
      {screen.name === 'about' && <AboutPage onBack={() => setScreen({ name: 'home' })} />}
      {screen.name === 'settings' && (
        <SettingsPage
          user={user}
          onBack={() => setScreen({ name: 'home' })}
          onOpenAdmin={() => openAdmin('content')}
        />
      )}
      {screen.name === 'privacy_policy' && <PrivacyPolicyPage onBack={() => setScreen({ name: 'home' })} />}
      {screen.name === 'terms' && <TermsPage onBack={() => setScreen({ name: 'home' })} />}

      {screen.name === 'admin' && isAdmin && (
        <AdminPanel
          courses={courses}
          initialTab={screen.initialTab ?? 'content'}
          onBack={() => setScreen({ name: 'home' })}
          onDataChanged={loadDashboardData}
        />
      )}

      {/* Consistent Bottom Navigation throughout main app screens */}
      {screen.name !== 'admin' && <BottomNav activeTab={activeBottomTab} onSelect={handleBottomTab} />}

      {/* Side Drawer */}
      <SideDrawer
        open={drawerOpen}
        user={user}
        onClose={() => setDrawerOpen(false)}
        onNavigate={navigateScreen}
        onLogout={handleLogout}
      />

      {/* Notification History Modal */}
      <NotificationsModal
        open={notifOpen}
        notifications={notifications}
        onClose={() => setNotifOpen(false)}
        onMarkAllRead={handleMarkAllRead}
        onTapNotification={handleTapNotification}
      />

      {/* Batch Purchase Access Key Modal */}
      <AccessKeyModal
        open={accessModalOpen}
        onClose={() => setAccessModalOpen(false)}
        onUnlocked={(updatedUser) => {
          setUser(updatedUser);
          void loadDashboardData();
        }}
      />

      {/* Exit App Confirmation Modal */}
      {exitConfirmOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="exit-app-confirm-title"
        >
          <div className="w-full max-w-sm bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden">
            <div className="bg-[#0A192F] text-white px-5 py-4 flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-400/15 border border-amber-400/40 flex items-center justify-center shrink-0">
                <LogOut className="w-5 h-5 text-amber-400" />
              </div>
              <h2 id="exit-app-confirm-title" className="font-display text-base font-bold">
                Exit Prime Study
              </h2>
            </div>
            <div className="p-5 space-y-5">
              <p className="text-sm text-slate-700 leading-relaxed">
                Are you sure you want to exit Prime Study?
              </p>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setExitConfirmOpen(false)}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 transition"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmExitApp}
                  className="flex-1 min-h-[44px] rounded-xl bg-[#0A192F] text-amber-400 text-xs font-bold hover:bg-[#112240] transition"
                >
                  Exit
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Logout Confirmation Modal */}
      {logoutConfirmOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn"
          role="dialog"
          aria-modal="true"
          aria-labelledby="logout-confirm-title"
        >
          <div className="w-full max-w-sm bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden">
            <div className="bg-[#0A192F] text-white px-5 py-4 flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-400/15 border border-amber-400/40 flex items-center justify-center shrink-0">
                <LogOut className="w-5 h-5 text-amber-400" />
              </div>
              <h2 id="logout-confirm-title" className="font-display text-base font-bold">
                Logout
              </h2>
            </div>
            <div className="p-5 space-y-5">
              <p className="text-sm text-slate-700 leading-relaxed">
                Are you sure you want to logout?
              </p>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setLogoutConfirmOpen(false)}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 transition"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={executeLogout}
                  className="flex-1 min-h-[44px] rounded-xl bg-[#0A192F] text-amber-400 text-xs font-bold hover:bg-[#112240] transition"
                >
                  Logout
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Video Lecture Player Modal */}
      {activeLecture && hasBatchAccess && (
        <VideoLecturePlayer
          lecture={activeLecture}
          relatedMaterials={materials.filter(
            (m) => m.category !== 'lectures' && m.subject.toLowerCase() === activeLecture.subject.toLowerCase()
          )}
          onClose={() => setActiveLecture(null)}
          onProgressUpdated={loadDashboardData}
          onOpenMaterial={(mat) => {
            setActiveLecture(null);
            handleOpenPdf(mat);
          }}
        />
      )}

      {/* PDF Viewer & Offline Downloader Modal */}
      {activePdf && hasBatchAccess && (
        <PdfViewerModal
          material={activePdf}
          onClose={() => setActivePdf(null)}
          onDownloaded={loadDashboardData}
        />
      )}
    </div>
  );
}
