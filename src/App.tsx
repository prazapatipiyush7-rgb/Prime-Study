import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AccessKeyModal } from './components/AccessKeyModal';
import { AdminPanel } from './components/AdminPanel';
import { AppUpdateModal } from './components/AppUpdateModal';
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
import { PullToRefresh } from './components/PullToRefresh';
import { StudySectionScreen } from './components/StudySectionScreen';
import { TestsView } from './components/TestsView';
import { VideoLecturePlayer } from './components/VideoLecturePlayer';
import {
  getNativeAndroidPermissions,
  markAndroidNotificationSeen,
  requestNativeAndroidPermissions,
  requestNotificationPermission,
  sendBrowserNotification,
  setAndroidActiveUserId,
  subscribeToWebPush,
  unsubscribeFromWebPush,
  useOnlineStatus,
} from './hooks/usePWAInstall';
import { apiRequest, setAuthToken } from './lib/api';
import { fetchLatestAppUpdate } from './lib/appUpdates';
import { compareAppVersions, CURRENT_APP_VERSION } from './lib/appVersion';
import {
  getDeviceStoragePermissionStatus,
  listOfflineFolders,
  requestPersistentDeviceStorage,
  saveOfflineFoldersSnapshot,
} from './lib/offlineStorage';
import {
  clearAuthSessionToken,
  clearDeviceSessionToken,
  loadAuthSessionToken,
  loadDeviceSessionToken,
  saveAuthSessionToken,
  saveDeviceSessionToken,
} from './lib/persistentSession';
import {
  signOutSupabaseClient,
  subscribeToRealtimeNotifications,
  subscribeToSessionTokenChanges,
} from './lib/supabaseClient';
import {
  ActiveScreen,
  AdminTab,
  AppUpdateConfig,
  Course,
  FolderItem,
  LiveClassItem,
  MainTab,
  MaterialCategory,
  NotificationItem,
  ProgressSummary,
  StudyMaterial,
  TestSummary,
  User,
} from './types';
import { AlertCircle, ArrowLeft, BellRing, Download, Eye, HardDrive, Lock, LogOut, Plus, RefreshCw, ShieldCheck, X } from 'lucide-react';

const CACHED_USER_KEY = 'prime_study_cached_user';
const TESTING_MODE_KEY = 'prime_study_admin_testing_mode';
const TESTING_UNLOCKED_KEY = 'prime_study_admin_testing_unlocked';
const SHOWN_TRAY_NOTIFS_KEY = 'prime_study_shown_tray_notifs_v1';

function loadShownTrayNotifIds(): Set<string> {
  try {
    const raw = localStorage.getItem(SHOWN_TRAY_NOTIFS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((x): x is string => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function persistShownTrayNotifIds(ids: Set<string>): void {
  try {
    const arr = Array.from(ids);
    const trimmed = arr.length > 250 ? arr.slice(arr.length - 200) : arr;
    localStorage.setItem(SHOWN_TRAY_NOTIFS_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage errors
  }
}

function persistCachedUser(u: User | null) {
  try {
    if (!u) {
      localStorage.removeItem(CACHED_USER_KEY);
    } else {
      localStorage.setItem(CACHED_USER_KEY, JSON.stringify(u));
    }
  } catch {
    // ignore storage errors
  }
}

function loadCachedUser(): User | null {
  try {
    const raw = localStorage.getItem(CACHED_USER_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as User;
  } catch {
    return null;
  }
}

const LOCKED_STUDY_SCREENS = new Set<ActiveScreen['name']>([
  'course_dashboard',
  'study_category',
  'tests',
  'live_classes',
  'downloads',
  'study_materials_hub',
]);

export default function App() {
  const { isOnline, isChecking, retryConnection } = useOnlineStatus();
  const [authChecking, setAuthChecking] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const userRoleRef = useRef<'student' | 'admin' | null>(null);
  userRoleRef.current = user?.role ?? null;
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [suspendedNotice, setSuspendedNotice] = useState<string | null>(null);
  const [suspendedMobile, setSuspendedMobile] = useState<string | null>(null);
  const [checkingSuspension, setCheckingSuspension] = useState(false);
  const [suspensionCheckFeedback, setSuspensionCheckFeedback] = useState<string | null>(null);

  const [theme, setTheme] = useState<'light' | 'dark' | 'system'>(() => {
    return (localStorage.getItem('prime_study_theme') as 'light' | 'dark' | 'system') || 'system';
  });

  useEffect(() => {
    localStorage.setItem('prime_study_theme', theme);
    const root = document.documentElement;
    const applyTheme = () => {
      if (theme === 'dark') {
        root.classList.add('dark');
      } else if (theme === 'light') {
        root.classList.remove('dark');
      } else {
        const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
        if (prefersDark) {
          root.classList.add('dark');
        } else {
          root.classList.remove('dark');
        }
      }
    };
    applyTheme();
    if (theme === 'system' && typeof window.matchMedia === 'function') {
      const media = window.matchMedia('(prefers-color-scheme: dark)');
      const onChange = () => applyTheme();
      media.addEventListener('change', onChange);
      return () => media.removeEventListener('change', onChange);
    }
  }, [theme]);

  const [screen, setScreen] = useState<ActiveScreen>({ name: 'home' });
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [accessModalOpen, setAccessModalOpen] = useState(false);
  const [unlockTargetCourse, setUnlockTargetCourse] = useState<Course | null>(null);
  const [exitConfirmOpen, setExitConfirmOpen] = useState(false);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [showFirstTimePermsModal, setShowFirstTimePermsModal] = useState(false);
  const [grantingPerms, setGrantingPerms] = useState(false);
  const [studentTestingMode, setStudentTestingMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem(TESTING_MODE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [testingUnlocked, setTestingUnlocked] = useState<boolean>(() => {
    try {
      return localStorage.getItem(TESTING_UNLOCKED_KEY) !== '0';
    } catch {
      return true;
    }
  });

  const [courses, setCourses] = useState<Course[]>([]);
  const [folders, setFolders] = useState<FolderItem[]>([]);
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

  const [availableUpdate, setAvailableUpdate] = useState<AppUpdateConfig | null>(null);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [dismissedUpdateVersion, setDismissedUpdateVersion] = useState<string | null>(null);
  const [checkingForUpdate, setCheckingForUpdate] = useState(false);
  const [updateCheckMessage, setUpdateCheckMessage] = useState<string | null>(null);
  const [readyUiUpdate, setReadyUiUpdate] = useState<{ version: string; notes?: string } | null>(null);

  const loggingOutRef = useRef(false);
  const isExitingRef = useRef(false);
  const permsPromptedThisLaunchRef = useRef(false);
  const isInitialNotifLoad = useRef(true);
  const seenNotificationIds = useRef<Set<string>>(loadShownTrayNotifIds());
  const screenRef = useRef<ActiveScreen>(screen);
  const coursesRef = useRef<Course[]>(courses);
  const dismissedUpdateVersionRef = useRef<string | null>(dismissedUpdateVersion);
  const availableUpdateRef = useRef<AppUpdateConfig | null>(availableUpdate);
  const overlayStateRef = useRef({
    drawerOpen: false,
    notifOpen: false,
    accessModalOpen: false,
    exitConfirmOpen: false,
    hasActiveLecture: false,
    hasActivePdf: false,
    updateModalOpen: false,
    isForceUpdateLocked: false,
    isAccountSuspended: false,
  });

  screenRef.current = screen;
  coursesRef.current = courses;
  dismissedUpdateVersionRef.current = dismissedUpdateVersion;
  availableUpdateRef.current = availableUpdate;
  overlayStateRef.current = {
    drawerOpen,
    notifOpen,
    accessModalOpen,
    exitConfirmOpen,
    hasActiveLecture: Boolean(activeLecture),
    hasActivePdf: Boolean(activePdf),
    updateModalOpen,
    isForceUpdateLocked: Boolean(updateModalOpen && availableUpdate?.force_update),
    isAccountSuspended: Boolean(suspendedNotice),
  };

  const isRealAdmin = Boolean(user && user.role === 'admin');
  const isTestingStudent = isRealAdmin && studentTestingMode;
  const effectiveIsAdmin = isRealAdmin && !isTestingStudent;

  const hasBatchAccess = Boolean(
    user &&
      (effectiveIsAdmin ||
        (isTestingStudent
          ? testingUnlocked || courses.some((c) => !c.has_access_key)
          : user.batchUnlocked || courses.some((c) => c.is_locked === false)))
  );

  const openUnlockModal = useCallback((targetCourse?: Course | null) => {
    setUnlockTargetCourse(targetCourse || null);
    setAccessModalOpen(true);
  }, []);

  const isCourseLocked = useCallback(
    (course?: Course | null): boolean => {
      if (!user) return true;
      if (effectiveIsAdmin) return false;
      if (course) {
        if (!course.has_access_key) return false;
        if (isTestingStudent) return !testingUnlocked;
        if (course.is_locked !== undefined) return Boolean(course.is_locked);
        return true;
      }
      if (isTestingStudent) return !testingUnlocked && !courses.some((c) => !c.has_access_key);
      return !user.batchUnlocked && !courses.some((c) => c.is_locked === false);
    },
    [courses, effectiveIsAdmin, isTestingStudent, testingUnlocked, user]
  );

  const forceRemoteSessionLogout = useCallback(async (message?: string) => {
    if (loggingOutRef.current) return;
    loggingOutRef.current = true;
    try {
      await signOutSupabaseClient().catch(() => {});
      await clearDeviceSessionToken().catch(() => {});
      await clearAuthSessionToken().catch(() => {});
      persistCachedUser(null);
      try {
        localStorage.removeItem(TESTING_MODE_KEY);
      } catch {
        // ignore
      }
      setStudentTestingMode(false);
      setAuthToken(null);
      setUser(null);
      setActiveLecture(null);
      setActivePdf(null);
      setAccessModalOpen(false);
      setUnlockTargetCourse(null);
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

  useEffect(() => {
    void listOfflineFolders('all_folders')
      .then((cached) => {
        if (Array.isArray(cached) && cached.length > 0) {
          setFolders((prev) => (prev.length === 0 ? cached : prev));
        }
      })
      .catch(() => {});
  }, []);

  const loadDashboardData = useCallback(async (forceRefresh = false) => {
    setIsSyncing(true);
    try {
      const qs = forceRefresh ? '?refresh=1' : '';
      const [coursesRes, foldersRes, matsRes, testsRes, liveRes, notifRes, progRes] = await Promise.all([
        apiRequest<{ courses: Course[] }>(`/api/courses${qs}`),
        apiRequest<{ folders: FolderItem[] }>(`/api/folders${qs}`).catch(() => ({ folders: [] as FolderItem[] })),
        apiRequest<{ materials: StudyMaterial[] }>(`/api/materials${qs}`),
        apiRequest<{ tests: TestSummary[] }>(`/api/tests${qs}`),
        apiRequest<{ classes: LiveClassItem[] }>(`/api/live-classes${qs}`),
        apiRequest<{ notifications: NotificationItem[]; unreadCount: number }>(`/api/notifications${qs}`),
        apiRequest<{ summary: ProgressSummary; continueLearning: StudyMaterial[] }>(`/api/progress${qs}`),
      ]);
      setCourses(coursesRes.courses);
      if (Array.isArray(foldersRes.folders)) {
        setFolders(foldersRes.folders);
        void saveOfflineFoldersSnapshot('all_folders', foldersRes.folders).catch(() => {});
      }
      setMaterials(matsRes.materials);
      setTests(testsRes.tests);
      setLiveClasses(liveRes.classes);
      setNotifications(notifRes.notifications);
      setUnreadCount(notifRes.unreadCount);
      setProgress(progRes.summary);
      setContinueLearning(progRes.continueLearning);

      const newNotifs = notifRes.notifications || [];
      const unseenUnread = newNotifs.filter((n) => n.is_read === 0 && !seenNotificationIds.current.has(n.id));
      const maxBurst = isInitialNotifLoad.current ? 3 : unseenUnread.length;
      let sentCount = 0;

      for (const n of newNotifs) {
        if (!seenNotificationIds.current.has(n.id)) {
          seenNotificationIds.current.add(n.id);
          markAndroidNotificationSeen(n.id);
          if (n.is_read === 0 && sentCount < maxBurst) {
            sendBrowserNotification(n.title, n.message, n.thumbnail_url, n.target_screen, n.target_id);
            sentCount += 1;
          }
        }
      }
      if (unseenUnread.length > 0 || isInitialNotifLoad.current) {
        persistShownTrayNotifIds(seenNotificationIds.current);
      }
      isInitialNotifLoad.current = false;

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
    (async () => {
      try {
        const savedJwt = await loadAuthSessionToken().catch(() => null);
        if (savedJwt) {
          setAuthToken(savedJwt);
        }
        const res = await apiRequest<{ user: User; token?: string }>('/api/auth/me');
        if (res.token) {
          setAuthToken(res.token);
          await saveAuthSessionToken(res.token).catch(() => {});
        }
        if (res.user.activeSessionToken) {
          await saveDeviceSessionToken(res.user.activeSessionToken).catch(() => {});
        }
        setUser(res.user);
        persistCachedUser(res.user);
        if (res.user.role === 'admin') {
          setSuspendedNotice(null);
          setSuspendedMobile(null);
          setSuspensionCheckFeedback(null);
        } else if (res.user.isActive === false) {
          setSuspendedMobile(res.user.mobile || null);
          setSuspendedNotice('Your account has been suspended by an administrator.');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        const cached = loadCachedUser();
        if (msg.toLowerCase().includes('signed in on another device')) {
          await signOutSupabaseClient().catch(() => {});
          await clearDeviceSessionToken().catch(() => {});
          await clearAuthSessionToken().catch(() => {});
          persistCachedUser(null);
          setAuthToken(null);
          setSessionNotice(msg);
          setUser(null);
        } else if (/suspended/i.test(msg) && cached?.role !== 'admin') {
          if (cached?.mobile) {
            setSuspendedMobile(cached.mobile);
          }
          setUser(cached);
          setSuspendedNotice(msg);
        } else if (
          /unauthorized|invalid.*token|session expired|not authenticated|authentication required|account unavailable|disabled/i.test(
            msg
          )
        ) {
          await clearAuthSessionToken().catch(() => {});
          persistCachedUser(null);
          setAuthToken(null);
          setSuspendedNotice(null);
          setUser(null);
        } else if (!navigator.onLine || err instanceof TypeError || /failed to fetch|network/i.test(msg)) {
          setUser(cached);
        } else {
          setUser(null);
        }
      } finally {
        setAuthChecking(false);
      }
    })();
  }, []);

  useEffect(() => {
    const handleSessionReplacedEvent = (evt: Event) => {
      const custom = evt as CustomEvent<{ message?: string }>;
      void forceRemoteSessionLogout(custom.detail?.message);
    };
    const handleAccountSuspendedEvent = (evt: Event) => {
      if (userRoleRef.current === 'admin' || loadCachedUser()?.role === 'admin') {
        setSuspendedNotice(null);
        return;
      }
      const custom = evt as CustomEvent<{ message?: string }>;
      setSuspendedNotice(
        custom.detail?.message || 'Your account has been suspended by an administrator.'
      );
      setSuspensionCheckFeedback(null);
      setActiveLecture(null);
      setActivePdf(null);
      setDrawerOpen(false);
      setNotifOpen(false);
      setAccessModalOpen(false);
    };
    const handleBatchLockedEvent = (evt: Event) => {
      const custom = evt as CustomEvent<{ courseId?: string }>;
      const courseId = custom.detail?.courseId;
      const target = courseId ? coursesRef.current.find((c) => c.id === courseId) || null : null;
      setActiveLecture(null);
      setActivePdf(null);
      openUnlockModal(target);
    };
    window.addEventListener('prime-study-session-replaced', handleSessionReplacedEvent);
    window.addEventListener('prime-study-account-suspended', handleAccountSuspendedEvent);
    window.addEventListener('prime-study-batch-locked', handleBatchLockedEvent);
    return () => {
      window.removeEventListener('prime-study-session-replaced', handleSessionReplacedEvent);
      window.removeEventListener('prime-study-account-suspended', handleAccountSuspendedEvent);
      window.removeEventListener('prime-study-batch-locked', handleBatchLockedEvent);
    };
  }, [forceRemoteSessionLogout, openUnlockModal]);

  useEffect(() => {
    setAndroidActiveUserId(user?.id || '');
  }, [user?.id]);

  useEffect(() => {
    if (!user) return;
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      void subscribeToWebPush();
    }

    const openTargetFromPayload = (payload: { targetScreen?: string; targetId?: string }) => {
      const tScreen = payload.targetScreen || '';
      const tId = payload.targetId || '';
      if (tScreen === 'live_classes') {
        setScreen({ name: 'live_classes', initialTab: 0 });
      } else if (tScreen === 'tests') {
        setScreen({ name: 'tests', initialTestId: tId || undefined });
      } else if (tScreen === 'course_dashboard') {
        setScreen({ name: 'course_dashboard', courseId: tId || undefined });
      } else if (tScreen === 'course_category') {
        const cat = (tId || 'lectures') as MaterialCategory;
        const catTitle = cat === 'dpps' ? 'DPPs' : cat === 'notes' ? 'Notes' : 'Lectures';
        setScreen({ name: 'study_category', category: cat, title: catTitle });
      } else if (tScreen === 'help_support') {
        setScreen({ name: 'help_support', initialTicketId: tId || undefined });
      } else if (tScreen === 'downloads') {
        setScreen({ name: 'downloads' });
      } else {
        setScreen({ name: 'home' });
      }
    };

    const onNativeNotifOpen = (evt: Event) => {
      const custom = evt as CustomEvent<{ targetScreen?: string; targetId?: string }>;
      if (custom.detail) {
        openTargetFromPayload(custom.detail);
      }
    };
    window.addEventListener('prime-study-notification-open', onNativeNotifOpen);

    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const onSwMessage = (event: MessageEvent) => {
        const raw = event.data as
          | {
              type?: string;
              targetScreen?: string;
              targetId?: string;
              data?: { targetScreen?: string; targetId?: string };
            }
          | undefined;
        if (raw?.type !== 'PRIME_STUDY_NOTIFICATION_CLICK') return;
        openTargetFromPayload(raw.data ?? raw);
      };
      navigator.serviceWorker.addEventListener('message', onSwMessage);
      return () => {
        window.removeEventListener('prime-study-notification-open', onNativeNotifOpen);
        navigator.serviceWorker.removeEventListener('message', onSwMessage);
      };
    }

    return () => {
      window.removeEventListener('prime-study-notification-open', onNativeNotifOpen);
    };
  }, [user?.id]);

  // Permissions prompt on app startup: re-asks on EVERY launch if Storage or Notification permission was denied
  useEffect(() => {
    const onNativePermChange = (evt: Event) => {
      const custom = evt as CustomEvent<{ storage?: string; notifications?: string }>;
      if (custom.detail?.storage === 'granted' && custom.detail?.notifications === 'granted') {
        setShowFirstTimePermsModal(false);
      }
    };
    window.addEventListener('prime-study-android-permissions', onNativePermChange);

    if (authChecking || permsPromptedThisLaunchRef.current) {
      return () => {
        window.removeEventListener('prime-study-android-permissions', onNativePermChange);
      };
    }
    let cancelled = false;
    const isNative = Boolean(getNativeAndroidPermissions());

    const timer = window.setTimeout(
      async () => {
        const native = getNativeAndroidPermissions();
        if (native) {
          if (native.storage === 'granted' && native.notifications === 'granted') {
            return;
          }
          if (!cancelled) setShowFirstTimePermsModal(true);
          return;
        }

        const notifGranted = typeof Notification !== 'undefined' && Notification.permission === 'granted';
        const storageStatus = await getDeviceStoragePermissionStatus().catch(() => 'denied' as const);
        if (notifGranted && storageStatus === 'granted') {
          return;
        }
        if (!cancelled) {
          setShowFirstTimePermsModal(true);
        }
      },
      isNative ? 1500 : 350
    );

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener('prime-study-android-permissions', onNativePermChange);
    };
  }, [authChecking, user?.id]);

  // Real-time & background notifications sync so broadcasts appear in the user's status bar tray
  useEffect(() => {
    if (!user || !isOnline) return;
    const unsubRealtime = subscribeToRealtimeNotifications(user.id, (incoming) => {
      if (seenNotificationIds.current.has(incoming.id)) return;
      seenNotificationIds.current.add(incoming.id);
      persistShownTrayNotifIds(seenNotificationIds.current);
      markAndroidNotificationSeen(incoming.id);
      sendBrowserNotification(
        incoming.title,
        incoming.message,
        incoming.thumbnail_url,
        incoming.target_screen,
        incoming.target_id
      );
      void loadDashboardData(true);
    });
    const pollTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadDashboardData(false);
      }
    }, 10000);
    return () => {
      unsubRealtime();
      window.clearInterval(pollTimer);
    };
  }, [user?.id, isOnline, loadDashboardData]);

  useEffect(() => {
    if (!user || !isOnline) return;
    loadDashboardData(false);
    const checkNativeUi = () => {
      const bridge = (window as { AndroidBridge?: { checkLiveUiUpdate?: () => void } }).AndroidBridge;
      bridge?.checkLiveUiUpdate?.();
    };
    checkNativeUi();
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        loadDashboardData(false);
        checkNativeUi();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [user?.id, user?.batchUnlocked, user?.role, isOnline, loadDashboardData]);

  // Check Supabase app_updates when online (runs for students & admin in Student Testing Mode)
  useEffect(() => {
    if (!user || !isOnline || effectiveIsAdmin) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetchLatestAppUpdate({ forceRefresh: false });
        if (cancelled) return;
        const remote = res.update;
        if (
          remote &&
          remote.enable_popup &&
          compareAppVersions(remote.version, CURRENT_APP_VERSION) > 0
        ) {
          setAvailableUpdate(remote);
          if (remote.force_update || dismissedUpdateVersionRef.current !== remote.version) {
            setUpdateModalOpen(true);
          }
        } else {
          setAvailableUpdate(null);
          setUpdateModalOpen(false);
        }
      } catch {
        // ignore background update check failure
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id, isOnline, effectiveIsAdmin]);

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
          if (res.user.isActive === false) {
            setSuspendedMobile(res.user.mobile || null);
            setSuspendedNotice('Your account has been suspended by an administrator.');
            setUser((prev) => {
              if (!prev) return prev;
              const nextUser = { ...prev, ...res.user!, isActive: false };
              persistCachedUser(nextUser);
              return nextUser;
            });
            return;
          }
          setSuspendedNotice(null);
          setSuspensionCheckFeedback(null);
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
              prev.activeSessionToken !== res.user!.activeSessionToken ||
              prev.isActive !== res.user!.isActive
            ) {
              persistCachedUser(res.user!);
              return res.user!;
            }
            return prev;
          });
        }
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : '';
        if (/suspended|disabled/i.test(msg)) {
          setSuspendedNotice(msg);
          return;
        }
        if (/signed in on another device/i.test(msg)) {
          await forceRemoteSessionLogout(msg);
        }
      }
    };

    const unsubscribeRealtime = subscribeToSessionTokenChanges(
      user.id,
      user.mobile,
      async (update) => {
        if (cancelled) return;
        if (update.isActive === false) {
          setSuspendedNotice('Your account has been suspended by an administrator.');
          setSuspensionCheckFeedback(null);
          setActiveLecture(null);
          setActivePdf(null);
          return;
        }
        if (update.isActive === true) {
          setSuspendedNotice(null);
          setSuspensionCheckFeedback(null);
          void verifyActiveSession();
        }
        if (update.activeSessionToken) {
          const localToken = await loadDeviceSessionToken();
          if (localToken && update.activeSessionToken !== localToken) {
            await forceRemoteSessionLogout();
          }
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

  // Foreground student presence tracker: Active only while app is visible in foreground, Inactive when backgrounded/closed
  const currentPresenceActivity = React.useMemo(() => {
    if (activeLecture) {
      return `Watching: ${activeLecture.title}`;
    }
    if (activePdf) {
      return `Viewing: ${activePdf.title}`;
    }
    switch (screen.name) {
      case 'home':
        return 'Browsing Home';
      case 'my_library':
        return 'Viewing My Courses';
      case 'course_dashboard':
        return 'Viewing Course Modules';
      case 'study_category':
        return screen.title ? `Exploring ${screen.title}` : 'Exploring Study Materials';
      case 'tests':
        return 'Taking / Viewing Tests';
      case 'live_classes':
        return 'Viewing Live Classes';
      case 'downloads':
        return 'Viewing Downloads';
      case 'profile':
      case 'edit_profile':
        return 'Viewing Profile';
      case 'help_support':
        return 'Using Help & Support';
      default:
        return 'Using App';
    }
  }, [activeLecture, activePdf, screen]);

  const presenceActivityRef = useRef(currentPresenceActivity);
  presenceActivityRef.current = currentPresenceActivity;

  useEffect(() => {
    if (!user || user.role !== 'student' || suspendedNotice) return;
    let disposed = false;

    const sendPresence = (status: 'active' | 'inactive', keepalive = false) => {
      if (disposed && status === 'active') return;
      if (status === 'active' && (!isOnline || document.visibilityState !== 'visible')) return;
      void apiRequest('/api/student/presence', {
        method: 'POST',
        keepalive,
        body: JSON.stringify({
          status,
          activity: status === 'active' ? presenceActivityRef.current : '',
        }),
      }).catch(() => {});
    };

    if (document.visibilityState === 'visible' && isOnline) {
      sendPresence('active');
    }

    const heartbeatTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && isOnline) {
        sendPresence('active');
      }
    }, 10_000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        sendPresence('active');
      } else {
        sendPresence('inactive', true);
      }
    };

    const handleAppPause = () => {
      sendPresence('inactive', true);
    };

    const handleAppResume = () => {
      if (document.visibilityState === 'visible') {
        sendPresence('active');
      }
    };

    const handlePageHide = () => {
      sendPresence('inactive', true);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    document.addEventListener('pause', handleAppPause);
    document.addEventListener('resume', handleAppResume);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);

    return () => {
      disposed = true;
      window.clearInterval(heartbeatTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      document.removeEventListener('pause', handleAppPause);
      document.removeEventListener('resume', handleAppResume);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
    };
  }, [user?.id, user?.role, isOnline, suspendedNotice]);

  useEffect(() => {
    if (!user || user.role !== 'student' || suspendedNotice) return;
    if (!isOnline || document.visibilityState !== 'visible') return;
    void apiRequest('/api/student/presence', {
      method: 'POST',
      body: JSON.stringify({
        status: 'active',
        activity: currentPresenceActivity,
      }),
    }).catch(() => {});
  }, [user?.id, user?.role, isOnline, suspendedNotice, currentPresenceActivity]);

  // Smart back button navigation & exit confirmation (Browser Popstate + Android Hardware Back)
  const handleBackNavigation = useCallback(() => {
    const overlays = overlayStateRef.current;
    if (overlays.isAccountSuspended || overlays.isForceUpdateLocked) {
      return;
    }
    if (overlays.updateModalOpen) {
      setDismissedUpdateVersion(availableUpdateRef.current?.version || null);
      setUpdateModalOpen(false);
      return;
    }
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

  useEffect(() => {
    const bridge = (
      window as {
        AndroidBridge?: {
          confirmUiBooted?: () => void;
          applyDownloadedUiUpdateNow?: () => void;
        };
      }
    ).AndroidBridge;
    bridge?.confirmUiBooted?.();

    const onUiBundleReady = (ev: Event) => {
      const detail = (ev as CustomEvent<{ version?: string; notes?: string }>).detail;
      if (detail?.version) {
        setReadyUiUpdate({ version: detail.version, notes: detail.notes });
      }
    };
    window.addEventListener('prime-study-ui-bundle-ready', onUiBundleReady);
    return () => {
      window.removeEventListener('prime-study-ui-bundle-ready', onUiBundleReady);
    };
  }, []);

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
      if (!isOnline && nextScreen.name !== 'downloads') {
        return;
      }
      if (nextScreen.name === 'course_dashboard') {
        const targetCourse = nextScreen.courseId
          ? courses.find((c) => c.id === nextScreen.courseId) || courses[0] || null
          : courses[0] || null;
        if (isCourseLocked(targetCourse)) {
          openUnlockModal(targetCourse);
          return;
        }
      } else if (nextScreen.name === 'study_category') {
        const targetCourse = nextScreen.courseId
          ? courses.find((c) => c.id === nextScreen.courseId) || null
          : null;
        if (targetCourse ? isCourseLocked(targetCourse) : !hasBatchAccess) {
          openUnlockModal(targetCourse || courses[0] || null);
          return;
        }
      } else if (nextScreen.name !== 'downloads' && !hasBatchAccess && LOCKED_STUDY_SCREENS.has(nextScreen.name)) {
        openUnlockModal(courses[0] || null);
        return;
      }
      setScreen(nextScreen);
    },
    [courses, hasBatchAccess, isCourseLocked, isOnline, openUnlockModal]
  );

  const handlePlayLecture = useCallback(
    (lecture: StudyMaterial) => {
      if (screenRef.current.name === 'downloads' || !isOnline) {
        setActiveLecture(lecture);
        return;
      }
      const targetCourse = lecture.course_id
        ? courses.find((c) => c.id === lecture.course_id) || null
        : courses[0] || null;
      if (isCourseLocked(targetCourse)) {
        openUnlockModal(targetCourse);
        return;
      }
      setActiveLecture(lecture);
    },
    [courses, isCourseLocked, isOnline, openUnlockModal]
  );

  const handleOpenPdf = useCallback(
    (mat: StudyMaterial) => {
      if (screenRef.current.name === 'downloads' || !isOnline) {
        setActivePdf(mat);
        return;
      }
      const targetCourse = mat.course_id
        ? courses.find((c) => c.id === mat.course_id) || null
        : courses[0] || null;
      if (isCourseLocked(targetCourse)) {
        openUnlockModal(targetCourse);
        return;
      }
      setActivePdf(mat);
    },
    [courses, isCourseLocked, isOnline, openUnlockModal]
  );

  const handleLogout = () => {
    setDrawerOpen(false);
    setLogoutConfirmOpen(true);
  };

  const executeLogout = async () => {
    if (loggingOut || loggingOutRef.current) return;
    loggingOutRef.current = true;
    setLoggingOut(true);
    try {
      const withTimeout = (promise: Promise<unknown>, ms = 800) =>
        Promise.race([
          promise.catch(() => {}),
          new Promise<void>((resolve) => window.setTimeout(resolve, ms)),
        ]);

      await Promise.allSettled([
        withTimeout(unsubscribeFromWebPush(), 600),
        withTimeout(apiRequest('/api/auth/logout', { method: 'POST' }), 800),
        withTimeout(signOutSupabaseClient(), 800),
        withTimeout(clearDeviceSessionToken(), 800),
        withTimeout(clearAuthSessionToken(), 800),
      ]);
    } finally {
      persistCachedUser(null);
      try {
        localStorage.removeItem(TESTING_MODE_KEY);
        localStorage.removeItem(TESTING_UNLOCKED_KEY);
        localStorage.removeItem('prime_study_auth_jwt');
      } catch {
        // ignore
      }
      setStudentTestingMode(false);
      setAuthToken(null);
      setUser(null);
      setSessionNotice(null);
      setSuspendedNotice(null);
      setSuspendedMobile(null);
      setSuspensionCheckFeedback(null);
      setActiveLecture(null);
      setActivePdf(null);
      setNotifOpen(false);
      setAccessModalOpen(false);
      setUnlockTargetCourse(null);
      setExitConfirmOpen(false);
      setLogoutConfirmOpen(false);
      setScreen({ name: 'home' });
      setDrawerOpen(false);
      setLoggingOut(false);
      loggingOutRef.current = false;
    }
  };

  const handleBottomTab = (tab: MainTab) => {
    if (!isOnline) return;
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
      const cat = (notif.target_id || 'lectures') as MaterialCategory;
      const labels: Record<string, string> = {
        lectures: 'Lectures',
        dpps: 'DPPs',
        notes: 'Notes',
      };
      navigateScreen({ name: 'study_category', category: cat, title: labels[cat] || 'Study Materials' });
    } else if (notif.target_screen === 'help_support') {
      navigateScreen({ name: 'help_support', initialTicketId: notif.target_id || undefined });
    } else {
      setScreen({ name: 'home' });
    }
  };

  const handleMarkAllRead = async () => {
    await apiRequest('/api/notifications/read-all', { method: 'POST' });
    loadDashboardData();
  };

  const handleWatchRecordingById = (materialId: string) => {
    const found = materials.find((m) => m.id === materialId);
    if (!found) return;
    handlePlayLecture(found);
  };

  const handleToggleStudentTestingMode = (enabled: boolean, goHome = false) => {
    if (!isRealAdmin) return;
    setStudentTestingMode(enabled);
    try {
      if (enabled) {
        localStorage.setItem(TESTING_MODE_KEY, '1');
      } else {
        localStorage.removeItem(TESTING_MODE_KEY);
      }
    } catch {
      // ignore
    }
    if (enabled && (goHome || screen.name === 'admin')) {
      setScreen({ name: 'home' });
    }
  };

  const handleChangeTestingUnlocked = (unlocked: boolean) => {
    setTestingUnlocked(unlocked);
    try {
      localStorage.setItem(TESTING_UNLOCKED_KEY, unlocked ? '1' : '0');
    } catch {
      // ignore
    }
  };

  const [adminInitialMaterialId, setAdminInitialMaterialId] = useState<string | undefined>(undefined);
  const [adminInitialTestId, setAdminInitialTestId] = useState<string | undefined>(undefined);
  const [adminInitialLiveClassId, setAdminInitialLiveClassId] = useState<string | undefined>(undefined);
  const [adminInitialCategory, setAdminInitialCategory] = useState<MaterialCategory | undefined>(undefined);
  const [adminInitialCourseId, setAdminInitialCourseId] = useState<string | undefined>(undefined);
  const [adminInitialFolderId, setAdminInitialFolderId] = useState<string | undefined>(undefined);

  const openAdmin = (
    initialTab: AdminTab = 'content',
    options?: { category?: MaterialCategory; courseId?: string; folderId?: string }
  ) => {
    if (!isRealAdmin) return;
    setAdminInitialMaterialId(undefined);
    setAdminInitialTestId(undefined);
    setAdminInitialLiveClassId(undefined);
    setAdminInitialCategory(options?.category);
    setAdminInitialCourseId(options?.courseId);
    setAdminInitialFolderId(options?.folderId);
    if (studentTestingMode) {
      handleToggleStudentTestingMode(false);
    }
    setScreen({ name: 'admin', initialTab });
  };

  const openAdminContentWithMaterial = (mat: StudyMaterial) => {
    if (!isRealAdmin) return;
    setAdminInitialMaterialId(mat.id);
    setAdminInitialTestId(undefined);
    setAdminInitialLiveClassId(undefined);
    setAdminInitialCategory(undefined);
    setAdminInitialCourseId(undefined);
    if (studentTestingMode) {
      handleToggleStudentTestingMode(false);
    }
    setScreen({ name: 'admin', initialTab: 'content' });
  };

  const handleDeleteMaterialFromSection = async (id: string) => {
    await apiRequest(`/api/admin/materials/${id}`, { method: 'DELETE' });
    await loadDashboardData(true);
  };

  const openAdminTestWithTest = (test: TestSummary) => {
    if (!isRealAdmin) return;
    setAdminInitialTestId(test.id);
    setAdminInitialMaterialId(undefined);
    setAdminInitialLiveClassId(undefined);
    if (studentTestingMode) {
      handleToggleStudentTestingMode(false);
    }
    setScreen({ name: 'admin', initialTab: 'tests' });
  };

  const handleDeleteTestFromView = async (testId: string) => {
    await apiRequest(`/api/admin/tests/${testId}`, { method: 'DELETE' });
    await loadDashboardData(true);
  };

  const openAdminLiveClassWithClass = (lc: LiveClassItem) => {
    if (!isRealAdmin) return;
    setAdminInitialLiveClassId(lc.id);
    setAdminInitialMaterialId(undefined);
    setAdminInitialTestId(undefined);
    if (studentTestingMode) {
      handleToggleStudentTestingMode(false);
    }
    setScreen({ name: 'admin', initialTab: 'live' });
  };

  const handleDeleteLiveClassFromView = async (lcId: string) => {
    try {
      await apiRequest(`/api/admin/live-classes/${lcId}`, { method: 'DELETE' });
      await loadDashboardData(true);
    } catch (err) {
      console.error(err);
    }
  };

  const handleGrantFirstTimePerms = async () => {
    setGrantingPerms(true);
    try {
      const nativeBefore = getNativeAndroidPermissions();
      let notifPerm: NotificationPermission | 'unsupported' = 'denied';
      if (nativeBefore) {
        const nativeAfter = await requestNativeAndroidPermissions().catch(() => null);
        notifPerm = nativeAfter?.notifications === 'granted' ? 'granted' : 'denied';
      } else {
        await requestPersistentDeviceStorage().catch(() => 'denied');
        notifPerm = await requestNotificationPermission().catch(() => 'denied' as const);
      }
      if (notifPerm === 'granted') {
        await subscribeToWebPush().catch(() => false);
        sendBrowserNotification(
          'Prime Study Notifications Enabled',
          'Live classes, tests, and study announcements will appear right here in your status bar.'
        );
      }
    } finally {
      permsPromptedThisLaunchRef.current = true;
      setGrantingPerms(false);
      setShowFirstTimePermsModal(false);
    }
  };

  const handleDismissFirstTimePerms = () => {
    permsPromptedThisLaunchRef.current = true;
    setShowFirstTimePermsModal(false);
  };

  const handleCheckForUpdates = async () => {
    if (!isOnline) {
      setUpdateCheckMessage('You are offline. Connect to the internet to check for updates.');
      return;
    }
    setCheckingForUpdate(true);
    setUpdateCheckMessage(null);
    try {
      const res = await fetchLatestAppUpdate({ forceRefresh: true });
      const remote = res.update;
      if (
        remote &&
        remote.enable_popup &&
        compareAppVersions(remote.version, CURRENT_APP_VERSION) > 0
      ) {
        setAvailableUpdate(remote);
        setUpdateModalOpen(true);
        setUpdateCheckMessage(`Update v${remote.version} is available!`);
      } else {
        setAvailableUpdate(null);
        setUpdateModalOpen(false);
        setUpdateCheckMessage(`You are on the latest version (v${CURRENT_APP_VERSION}).`);
      }
    } catch {
      setUpdateCheckMessage('Unable to check for updates right now. Please try again.');
    } finally {
      setCheckingForUpdate(false);
    }
  };

  const offlineOverlay =
    !isOnline && screen.name !== 'downloads' ? (
      <div
        className="fixed inset-0 z-[100] bg-[#0A192F]/98 backdrop-blur-sm text-white flex flex-col items-center justify-center gap-6 px-6 py-10 text-center select-none animate-fadeIn"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="offline-title"
      >
        <div className="animate-scaleIn">
          <BrandMark size="splash" />
        </div>
        <div className="space-y-2 max-w-md animate-slideUp">
          <h1 id="offline-title" className="font-display text-2xl sm:text-3xl font-bold text-white">
            No Internet Connection
          </h1>
          <p className="text-sm text-slate-300 leading-relaxed">
            {user
              ? 'You are currently offline. Online classes and batch content are paused until your connection returns, but you can still open your downloaded study materials.'
              : 'No Internet Connection. Please check your network and try again.'}
          </p>
        </div>
        <div className="flex flex-col sm:flex-row items-center gap-3 w-full max-w-sm">
          {user && (
            <button
              type="button"
              onClick={() => setScreen({ name: 'downloads' })}
              className="w-full sm:flex-1 min-h-[48px] px-5 rounded-2xl bg-amber-400 text-[#0A192F] font-bold text-sm flex items-center justify-center gap-2 hover:bg-amber-300 transition shadow-xl"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>Open My Downloads</span>
            </button>
          )}
          <button
            type="button"
            disabled={isChecking}
            onClick={() => void retryConnection()}
            className={`${user ? 'w-full sm:w-auto bg-white/10 text-white hover:bg-white/20 border border-white/15' : 'bg-amber-400 text-[#0A192F] hover:bg-amber-300 shadow-xl'} min-h-[48px] px-7 rounded-2xl font-bold text-sm flex items-center justify-center gap-2.5 transition disabled:opacity-70`}
          >
            <RefreshCw className={`w-4 h-4 shrink-0 ${isChecking ? 'animate-spin' : ''}`} />
            <span>{isChecking ? 'Checking...' : 'Retry'}</span>
          </button>
        </div>
      </div>
    ) : null;

  const firstTimePermsModal = showFirstTimePermsModal ? (
    <div
      className="fixed inset-0 z-[110] bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn"
      role="dialog"
      aria-modal="true"
      aria-labelledby="first-time-perms-title"
    >
      <div className="w-full max-w-sm bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden animate-scaleIn">
        <div className="bg-[#0A192F] text-white px-5 py-4 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-400/15 border border-amber-400/40 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5 text-amber-400" />
          </div>
          <div>
            <h2 id="first-time-perms-title" className="font-display text-base font-bold">
              Enable App Permissions
            </h2>
            <p className="text-[11px] text-amber-300">Required for saving downloads &amp; status bar alerts</p>
          </div>
        </div>
        <div className="p-5 space-y-4">
          <div className="space-y-3 text-xs text-slate-600 dark:text-slate-300">
            <div className="flex items-start gap-2.5 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
              <HardDrive className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold text-[#0A192F] dark:text-white">Device Storage Access</div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Save downloaded lectures, classes, DPPs, and PDFs directly into your phone&apos;s Downloads storage for offline access.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-2.5 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
              <BellRing className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold text-[#0A192F] dark:text-white">Push Notifications</div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Receive live class, test, and broadcast notifications directly in your phone&apos;s notification tray.
                </p>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleDismissFirstTimePerms}
              disabled={grantingPerms}
              className="flex-1 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition"
            >
              Not Now
            </button>
            <button
              type="button"
              onClick={() => void handleGrantFirstTimePerms()}
              disabled={grantingPerms}
              className="flex-[1.4] min-h-[44px] rounded-xl bg-[#0A192F] dark:bg-amber-400 text-amber-400 dark:text-[#0A192F] text-xs font-bold hover:bg-[#112240] dark:hover:bg-amber-300 transition disabled:opacity-60"
            >
              {grantingPerms ? 'Requesting...' : 'Allow Storage & Notifications'}
            </button>
          </div>
        </div>
      </div>
    </div>
  ) : null;

  const handleCheckSuspensionStatus = async () => {
    setCheckingSuspension(true);
    setSuspensionCheckFeedback(null);
    try {
      const targetMobile = user?.mobile || suspendedMobile || '';
      if (user) {
        const res = await apiRequest<{ ok?: boolean; valid?: boolean; user?: User }>('/api/auth/session-check');
        if (res.user && res.user.isActive !== false) {
          setSuspendedNotice(null);
          setSuspendedMobile(null);
          setSuspensionCheckFeedback(null);
          setUser(res.user);
          persistCachedUser(res.user);
          void loadDashboardData(true);
          return;
        }
        setSuspensionCheckFeedback('Your account is still suspended. Please contact your administrator.');
      } else if (targetMobile) {
        const res = await apiRequest<{ isActive: boolean }>('/api/auth/check-suspension', {
          method: 'POST',
          body: JSON.stringify({ mobile: targetMobile }),
        });
        if (res.isActive) {
          setSuspendedNotice(null);
          setSuspendedMobile(null);
          setSuspensionCheckFeedback(null);
          try {
            const meRes = await apiRequest<{ user: User; token?: string }>('/api/auth/me');
            if (meRes.token) {
              setAuthToken(meRes.token);
              await saveAuthSessionToken(meRes.token).catch(() => {});
            }
            if (meRes.user.activeSessionToken) {
              await saveDeviceSessionToken(meRes.user.activeSessionToken).catch(() => {});
            }
            setUser(meRes.user);
            persistCachedUser(meRes.user);
            void loadDashboardData(true);
          } catch {
            // Re-activated user can now sign in cleanly on AuthScreen
          }
          return;
        }
        setSuspensionCheckFeedback('Your account is still suspended. Please contact your administrator.');
      } else {
        setSuspensionCheckFeedback('Please contact your administrator to reactivate your account.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (/suspended|disabled/i.test(msg)) {
        setSuspensionCheckFeedback('Your account is still suspended. Please contact your administrator.');
      } else {
        setSuspensionCheckFeedback(msg || 'Unable to verify account status right now.');
      }
    } finally {
      setCheckingSuspension(false);
    }
  };

  const accountSuspendedModal =
    suspendedNotice && user?.role !== 'admin' ? (
      <div
        className="fixed inset-0 z-[200] bg-[#0A192F]/95 backdrop-blur-sm flex items-center justify-center p-4 animate-fadeIn select-none"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="account-suspended-title"
    >
      <div className="w-full max-w-sm bg-white dark:bg-slate-900 rounded-2xl border border-red-200 dark:border-red-900/70 shadow-2xl overflow-hidden animate-scaleIn">
        <div className="bg-red-700 text-white px-5 py-4 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
            <Lock className="w-5 h-5 text-white" />
          </div>
          <div className="min-w-0">
            <h2 id="account-suspended-title" className="font-display text-base font-bold">
              Account Suspended
            </h2>
            <p className="text-[11px] text-red-100 truncate">
              {user?.fullName ? `${user.fullName} · ${user.mobile}` : suspendedMobile || 'Access Restricted'}
            </p>
          </div>
        </div>
        <div className="p-5 space-y-4">
          <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed break-words">
            {suspendedNotice}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            You cannot access lectures, notes, DPPs, tests, or live classes while your account is suspended. Once your administrator reactivates your account, tap &ldquo;Check Account Status&rdquo; below to continue.
          </p>
          {suspensionCheckFeedback && (
            <div className="rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 px-3 py-2 text-[11px] font-medium text-amber-800 dark:text-amber-200">
              {suspensionCheckFeedback}
            </div>
          )}
          <div className="flex flex-col gap-2.5 pt-1">
            <button
              type="button"
              disabled={checkingSuspension}
              onClick={() => void handleCheckSuspensionStatus()}
              className="w-full min-h-[44px] rounded-xl bg-[#0A192F] dark:bg-amber-400 text-amber-400 dark:text-[#0A192F] text-xs font-bold flex items-center justify-center gap-2 hover:bg-[#112240] dark:hover:bg-amber-300 transition disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 shrink-0 ${checkingSuspension ? 'animate-spin' : ''}`} />
              <span>{checkingSuspension ? 'Checking Status...' : 'Check Account Status'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (user) {
                  void executeLogout();
                } else {
                  setSuspendedNotice(null);
                  setSuspendedMobile(null);
                  setSuspensionCheckFeedback(null);
                }
              }}
              className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition"
            >
              {user ? 'Sign Out' : 'Back to Sign In'}
            </button>
          </div>
        </div>
      </div>
    </div>
  ) : null;

  if (authChecking) {
    return (
      <>
        {offlineOverlay}
        <div className="min-h-screen bg-[#0A192F] text-white flex flex-col items-center justify-center gap-5 px-6 py-8 animate-fadeIn">
          <div className="animate-scaleIn">
            <BrandMark size="splash" />
          </div>
          <div className="w-7 h-7 rounded-full border-2 border-amber-400 border-t-transparent animate-spin" />
          <div className="font-display text-sm font-semibold text-amber-400">Loading Prime Study...</div>
        </div>
      </>
    );
  }

  if (!user) {
    return (
      <>
        {offlineOverlay}
        {firstTimePermsModal}
        {accountSuspendedModal}
        <AuthScreen
          sessionNotice={sessionNotice}
          onDismissNotice={() => setSessionNotice(null)}
          onAccountSuspended={(msg, mob) => {
            setSuspendedMobile(mob || null);
            setSuspensionCheckFeedback(null);
            setSuspendedNotice(msg);
          }}
          onSuccess={(authenticatedUser, sessionToken) => {
            const tokenToPersist = sessionToken || authenticatedUser.activeSessionToken;
            if (tokenToPersist) {
              void saveDeviceSessionToken(tokenToPersist).catch(() => {});
            }
            setSessionNotice(null);
            setSuspendedNotice(null);
            setSuspendedMobile(null);
            setSuspensionCheckFeedback(null);
            setUser(authenticatedUser);
            persistCachedUser(authenticatedUser);
            setScreen(
              authenticatedUser.role === 'admin' ? { name: 'admin', initialTab: 'content' } : { name: 'home' }
            );
          }}
        />
      </>
    );
  }

  const isAdmin = effectiveIsAdmin;
  const effectiveUser: User = isTestingStudent
    ? {
        ...user,
        role: 'student',
        batchUnlocked: testingUnlocked,
      }
    : user;
  const effectiveCourses: Course[] = isTestingStudent
    ? courses.map((c) => ({
        ...c,
        is_locked: c.has_access_key ? !testingUnlocked : false,
        access_key: undefined,
      }))
    : courses;
  const primaryCourse = effectiveCourses[0] || null;
  const activeDashboardCourse =
    screen.name === 'course_dashboard' && screen.courseId
      ? effectiveCourses.find((c) => c.id === screen.courseId) || primaryCourse
      : primaryCourse;
  const activeCategoryCourse =
    screen.name === 'study_category' && screen.courseId
      ? effectiveCourses.find((c) => c.id === screen.courseId) || null
      : null;

  const ebooks = materials.filter((m) => m.category === 'ebooks');

  return (
    <div className="min-h-screen w-full max-w-[100vw] overflow-x-clip bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors">
      {offlineOverlay}

      {isTestingStudent && isOnline && (
        <div className="relative z-40 bg-amber-400 text-[#0A192F] border-b border-amber-500/40 px-3 sm:px-5 py-2">
          <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
            <div className="flex items-center gap-2 min-w-0">
              <Eye className="w-4 h-4 shrink-0" />
              <span className="truncate">
                App Testing Mode · Student View ({testingUnlocked ? 'Unlocked' : 'Locked'})
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => handleChangeTestingUnlocked(!testingUnlocked)}
                className="px-2.5 py-1 rounded-lg bg-[#0A192F]/10 hover:bg-[#0A192F]/20 text-[#0A192F] font-bold transition"
              >
                {testingUnlocked ? 'Test Locked View' : 'Test Unlocked View'}
              </button>
              <button
                type="button"
                onClick={() => setScreen({ name: 'settings' })}
                className="px-2.5 py-1 rounded-lg bg-[#0A192F]/10 hover:bg-[#0A192F]/20 text-[#0A192F] font-bold transition"
              >
                Settings
              </button>
              <button
                type="button"
                onClick={() => handleToggleStudentTestingMode(false)}
                className="px-2.5 py-1 rounded-lg bg-[#0A192F] text-amber-400 hover:bg-[#112240] font-bold transition"
              >
                Exit
              </button>
            </div>
          </div>
        </div>
      )}

      {isOnline && syncError && screen.name !== 'admin' && (
        <div className="fixed top-16 left-4 right-4 z-40 max-w-2xl mx-auto rounded-xl bg-red-50 dark:bg-red-950/90 border border-red-300 dark:border-red-800 text-red-900 dark:text-red-100 px-3.5 py-2.5 text-xs shadow-lg flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <div className="font-bold">Cloud Sync Error</div>
            <div className="text-red-700 dark:text-red-300 break-words">{syncError}</div>
          </div>
          <button
            type="button"
            onClick={() => void loadDashboardData(true)}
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
          user={effectiveUser}
          course={primaryCourse}
          courses={effectiveCourses}
          progress={progress}
          continueLearning={continueLearning}
          announcements={notifications}
          unreadCount={unreadCount}
          isAdmin={isAdmin}
          isBatchUnlocked={hasBatchAccess}
          onRequestUnlock={(c) => openUnlockModal(c)}
          onRefresh={() => loadDashboardData(true)}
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
          courses={effectiveCourses}
          ebooks={ebooks}
          preloadedFolders={folders}
          isAdmin={isAdmin}
          isBatchUnlocked={hasBatchAccess}
          onRequestUnlock={(c) => openUnlockModal(c)}
          onRefresh={() => loadDashboardData(true)}
          onFoldersChanged={() => void loadDashboardData(true)}
          onBack={() => setScreen({ name: 'home' })}
          onViewCourse={(courseId) => navigateScreen({ name: 'course_dashboard', courseId })}
          onOpenEbook={handleOpenPdf}
          onTestCompleted={() => void loadDashboardData(true)}
          onAddContent={isAdmin ? openAdmin : undefined}
        />
      )}

      {screen.name === 'course_dashboard' && (
        <CourseDashboardScreen
          course={activeDashboardCourse}
          unreadCount={unreadCount}
          isAdmin={isAdmin}
          isBatchUnlocked={hasBatchAccess}
          onRequestUnlock={(c) => openUnlockModal(c)}
          onRefresh={() => loadDashboardData(true)}
          onBack={() => setScreen({ name: 'my_library', initialTab: 0 })}
          onOpenNotifications={() => setNotifOpen(true)}
          onSelectCategory={(category, title) =>
            navigateScreen({ name: 'study_category', category, title, courseId: activeDashboardCourse?.id })
          }
          onSelectTests={() => navigateScreen({ name: 'tests', courseId: activeDashboardCourse?.id })}
          onAddContent={
            isAdmin ? (courseId) => openAdmin('content', { courseId: courseId || activeDashboardCourse?.id }) : undefined
          }
        />
      )}

      {screen.name === 'study_category' && (
        <StudySectionScreen
          category={screen.category}
          title={screen.title}
          course={activeCategoryCourse}
          courses={effectiveCourses}
          materials={materials}
          preloadedFolders={folders}
          isAdmin={isAdmin}
          isBatchUnlocked={hasBatchAccess}
          onRequestUnlock={(c) => openUnlockModal(c)}
          onBack={() => setScreen({ name: 'course_dashboard', courseId: screen.courseId })}
          onPlayLecture={handlePlayLecture}
          onOpenPdf={handleOpenPdf}
          onRefresh={() => loadDashboardData(true)}
          onFoldersChanged={() => void loadDashboardData(true)}
          onAddContent={
            isAdmin
              ? (folderId) => openAdmin('content', { category: screen.category, courseId: screen.courseId, folderId })
              : undefined
          }
          onEditMaterial={isAdmin ? openAdminContentWithMaterial : undefined}
          onDeleteMaterial={isAdmin ? handleDeleteMaterialFromSection : undefined}
        />
      )}

      {screen.name === 'tests' && (
        <div className="min-h-screen w-full max-w-[100vw] overflow-x-clip bg-slate-50 dark:bg-slate-950 pb-24 animate-fadeIn">
          <header className="sticky top-0 z-30 bg-[#0A192F] text-white border-b border-white/10">
            <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setScreen({ name: 'course_dashboard', courseId: screen.courseId })}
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
          <PullToRefresh onRefresh={() => loadDashboardData(true)} mode="window">
          <main className="max-w-6xl mx-auto px-4 sm:px-6 pt-5">
            <TestsView
              initialTestId={adminInitialTestId || screen.initialTestId}
              courses={effectiveCourses}
              isAdmin={isAdmin}
              isBatchUnlocked={hasBatchAccess}
              onRequestUnlock={(c) => openUnlockModal(c)}
              onTestCompleted={() => void loadDashboardData(true)}
              onAddTest={isAdmin ? () => openAdmin('tests') : undefined}
              onEditTest={isAdmin ? openAdminTestWithTest : undefined}
              onDeleteTest={isAdmin ? handleDeleteTestFromView : undefined}
              preloadedFolders={folders}
              onFoldersChanged={() => void loadDashboardData(true)}
            />
          </main>
          </PullToRefresh>
        </div>
      )}

      {screen.name === 'live_classes' && (
        <LiveClassesScreen
          initialTab={screen.initialTab ?? 0}
          classes={liveClasses}
          courses={effectiveCourses}
          isAdmin={isAdmin}
          isBatchUnlocked={hasBatchAccess}
          onRequestUnlock={(c) => openUnlockModal(c)}
          onRefresh={() => loadDashboardData(true)}
          onWatchInternalRecording={handleWatchRecordingById}
          onAddLiveClass={isAdmin ? () => openAdmin('live') : undefined}
        />
      )}

      {screen.name === 'profile' && (
        <ProfileScreen
          user={effectiveUser}
          progress={progress}
          onEditDetails={() => setScreen({ name: 'edit_profile' })}
          onOpenAdmin={() => openAdmin('content')}
        />
      )}

      {screen.name === 'edit_profile' && (
        <EditProfileScreen
          user={effectiveUser}
          onBack={() => setScreen({ name: 'profile' })}
          onSaved={(updated) => {
            setUser(updated);
            persistCachedUser(updated);
            setScreen({ name: 'profile' });
          }}
        />
      )}

      {screen.name === 'downloads' && (
        <DownloadsPage
          isAdmin={isAdmin}
          isOnline={isOnline}
          isBatchUnlocked={hasBatchAccess}
          onRequestUnlock={() => openUnlockModal(null)}
          onBack={() => setScreen({ name: 'home' })}
          onOpenPdf={handleOpenPdf}
          onPlayLecture={handlePlayLecture}
          onAddContent={isAdmin ? () => openAdmin('content') : undefined}
        />
      )}
      {screen.name === 'purchases' && (
        <PurchaseHistoryPage
          courses={effectiveCourses}
          isBatchUnlocked={hasBatchAccess}
          onRequestUnlock={() => openUnlockModal(null)}
          onBack={() => setScreen({ name: 'home' })}
        />
      )}
      {screen.name === 'certificates' && <CertificatesPage onBack={() => setScreen({ name: 'home' })} />}
      {screen.name === 'study_materials_hub' && (
        <StudyMaterialsHubPage
          materials={materials}
          isAdmin={isAdmin}
          isBatchUnlocked={hasBatchAccess}
          onRequestUnlock={() => openUnlockModal(null)}
          onBack={() => setScreen({ name: 'home' })}
          onOpenPdf={handleOpenPdf}
          onAddContent={isAdmin ? () => openAdmin('content') : undefined}
        />
      )}
      {screen.name === 'help_support' && (
        <HelpSupportPage
          initialTicketId={screen.initialTicketId}
          onBack={() => setScreen({ name: 'home' })}
        />
      )}
      {screen.name === 'contact_us' && (
        <ContactUsPage
          onBack={() => setScreen({ name: 'home' })}
          onOpenSupport={() => setScreen({ name: 'help_support' })}
        />
      )}
      {screen.name === 'about' && <AboutPage onBack={() => setScreen({ name: 'home' })} />}
      {screen.name === 'settings' && (
        <SettingsPage
          user={effectiveUser}
          isRealAdmin={isRealAdmin}
          studentTestingMode={studentTestingMode}
          testingUnlocked={testingUnlocked}
          onToggleStudentTestingMode={(enabled) => handleToggleStudentTestingMode(enabled, enabled)}
          onChangeTestingUnlocked={handleChangeTestingUnlocked}
          onPreviewStudentHome={() => setScreen({ name: 'home' })}
          theme={theme}
          onChangeTheme={setTheme}
          onBack={() => setScreen({ name: 'home' })}
          onOpenAdmin={() => openAdmin('content')}
          checkingForUpdate={checkingForUpdate}
          updateCheckMessage={updateCheckMessage}
          onCheckForUpdates={handleCheckForUpdates}
        />
      )}
      {screen.name === 'privacy_policy' && <PrivacyPolicyPage onBack={() => setScreen({ name: 'home' })} />}
      {screen.name === 'terms' && <TermsPage onBack={() => setScreen({ name: 'home' })} />}

      {screen.name === 'admin' && isAdmin && (
        <AdminPanel
          courses={courses}
          initialTab={screen.initialTab ?? 'content'}
          initialMaterialId={adminInitialMaterialId}
          initialTestId={adminInitialTestId}
          initialLiveClassId={adminInitialLiveClassId}
          initialCategory={adminInitialCategory}
          initialCourseId={adminInitialCourseId}
          initialFolderId={adminInitialFolderId}
          onBack={() => setScreen({ name: 'home' })}
          onDataChanged={() => void loadDashboardData(true)}
        />
      )}

      {/* Consistent Bottom Navigation throughout main app screens (hidden while offline so user stays inside My Downloads) */}
      {screen.name !== 'admin' && isOnline && <BottomNav activeTab={activeBottomTab} onSelect={handleBottomTab} />}

      {/* Side Drawer */}
      <SideDrawer
        open={drawerOpen}
        user={effectiveUser}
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
        onRefresh={() => loadDashboardData(true)}
      />

      {/* Batch / Course Purchase Access Key Modal */}
      <AccessKeyModal
        open={accessModalOpen}
        course={unlockTargetCourse}
        onClose={() => {
          setAccessModalOpen(false);
          setUnlockTargetCourse(null);
        }}
        onUnlocked={(updatedUser) => {
          setUser(updatedUser);
          persistCachedUser(updatedUser);
          if (isTestingStudent) {
            handleChangeTestingUnlocked(true);
          }
          void loadDashboardData(true);
        }}
      />

      {/* First-Time Student Permissions Modal (Device Storage + System Push Notifications) */}
      {firstTimePermsModal}

      {/* Exit App Confirmation Modal */}
      {exitConfirmOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn"
          role="dialog"
          aria-modal="true"
          aria-labelledby="exit-app-confirm-title"
        >
          <div className="w-full max-w-sm bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden animate-scaleIn">
            <div className="bg-[#0A192F] text-white px-5 py-4 flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-400/15 border border-amber-400/40 flex items-center justify-center shrink-0">
                <LogOut className="w-5 h-5 text-amber-400" />
              </div>
              <h2 id="exit-app-confirm-title" className="font-display text-base font-bold">
                Exit Prime Study
              </h2>
            </div>
            <div className="p-5 space-y-5">
              <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                Are you sure you want to exit Prime Study?
              </p>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setExitConfirmOpen(false)}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmExitApp}
                  className="flex-1 min-h-[44px] rounded-xl bg-[#0A192F] dark:bg-amber-400 text-amber-400 dark:text-[#0A192F] text-xs font-bold hover:bg-[#112240] dark:hover:bg-amber-300 transition"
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
          className="fixed inset-0 z-[120] bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn"
          role="dialog"
          aria-modal="true"
          aria-labelledby="logout-confirm-title"
        >
          <div className="w-full max-w-sm bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden animate-scaleIn">
            <div className="bg-[#0A192F] text-white px-5 py-4 flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-400/15 border border-amber-400/40 flex items-center justify-center shrink-0">
                <LogOut className="w-5 h-5 text-amber-400" />
              </div>
              <h2 id="logout-confirm-title" className="font-display text-base font-bold">
                Logout
              </h2>
            </div>
            <div className="p-5 space-y-5">
              <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                Are you sure you want to logout?
              </p>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  disabled={loggingOut}
                  onClick={() => setLogoutConfirmOpen(false)}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={loggingOut}
                  onClick={() => void executeLogout()}
                  className="flex-1 min-h-[44px] rounded-xl bg-[#0A192F] dark:bg-amber-400 text-amber-400 dark:text-[#0A192F] text-xs font-bold hover:bg-[#112240] dark:hover:bg-amber-300 transition disabled:opacity-60"
                >
                  {loggingOut ? 'Logging out...' : 'Logout'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Video Lecture Player Modal */}
      {activeLecture && (hasBatchAccess || screen.name === 'downloads' || !isOnline) && (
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
      {activePdf && (hasBatchAccess || screen.name === 'downloads' || !isOnline) && (
        <PdfViewerModal
          material={activePdf}
          onClose={() => setActivePdf(null)}
          onDownloaded={loadDashboardData}
        />
      )}

      {/* APK App Update Popup (from Supabase app_updates) */}
      <AppUpdateModal
        open={updateModalOpen}
        update={availableUpdate}
        onLater={() => {
          if (!availableUpdate?.force_update) {
            setDismissedUpdateVersion(availableUpdate?.version || null);
            setUpdateModalOpen(false);
          }
        }}
      />
      {/* Live Supabase UI Update Ready Toast (Android OTA) */}
      {readyUiUpdate && !activeLecture && (
        <div className="fixed bottom-20 left-4 right-4 sm:left-auto sm:right-6 sm:w-96 z-40 rounded-2xl bg-[#0A192F] text-white border border-amber-400/40 shadow-2xl p-4 flex items-center justify-between gap-3 animate-slideUp">
          <div className="min-w-0">
            <div className="text-xs font-bold text-amber-400">UI Update Ready (v{readyUiUpdate.version})</div>
            <div className="text-[11px] text-slate-200 mt-0.5 break-words">
              {readyUiUpdate.notes || 'New UI layout synced from Supabase.'}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                const bridge = (
                  window as { AndroidBridge?: { applyDownloadedUiUpdateNow?: () => void } }
                ).AndroidBridge;
                bridge?.applyDownloadedUiUpdateNow?.();
                setReadyUiUpdate(null);
              }}
              className="px-3 py-1.5 rounded-xl bg-amber-400 text-[#0A192F] text-[11px] font-bold"
            >
              Reload
            </button>
            <button
              type="button"
              onClick={() => setReadyUiUpdate(null)}
              aria-label="Dismiss UI update"
              className="p-1.5 rounded-lg text-slate-300 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Non-dismissible Account Suspended Blocking Modal */}
      {accountSuspendedModal}
    </div>
  );
}
