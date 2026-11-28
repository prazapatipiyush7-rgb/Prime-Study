import React, { useCallback, useEffect, useState } from 'react';
import { AdminPanel } from './components/AdminPanel';
import { AuthScreen } from './components/AuthScreen';
import { BottomNav } from './components/BottomNav';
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
import { useOnlineStatus } from './hooks/usePWAInstall';
import { apiRequest, setAuthToken } from './lib/api';
import {
  ActiveScreen,
  Course,
  LiveClassItem,
  MainTab,
  NotificationItem,
  ProgressSummary,
  StudyMaterial,
  TestSummary,
  User,
} from './types';
import { ArrowLeft } from 'lucide-react';

export default function App() {
  const isOnline = useOnlineStatus();
  const [authChecking, setAuthChecking] = useState(true);
  const [user, setUser] = useState<User | null>(null);

  const [screen, setScreen] = useState<ActiveScreen>({ name: 'home' });
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);

  const [course, setCourse] = useState<Course | null>(null);
  const [materials, setMaterials] = useState<StudyMaterial[]>([]);
  const [tests, setTests] = useState<TestSummary[]>([]);
  const [liveClasses, setLiveClasses] = useState<LiveClassItem[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [progress, setProgress] = useState<ProgressSummary | null>(null);
  const [continueLearning, setContinueLearning] = useState<StudyMaterial[]>([]);

  const [activeLecture, setActiveLecture] = useState<StudyMaterial | null>(null);
  const [activePdf, setActivePdf] = useState<StudyMaterial | null>(null);

  const loadDashboardData = useCallback(async () => {
    try {
      const [coursesRes, matsRes, testsRes, liveRes, notifRes, progRes] = await Promise.all([
        apiRequest<{ courses: Course[] }>('/api/courses'),
        apiRequest<{ materials: StudyMaterial[] }>('/api/materials'),
        apiRequest<{ tests: TestSummary[] }>('/api/tests'),
        apiRequest<{ classes: LiveClassItem[] }>('/api/live-classes'),
        apiRequest<{ notifications: NotificationItem[]; unreadCount: number }>('/api/notifications'),
        apiRequest<{ summary: ProgressSummary; continueLearning: StudyMaterial[] }>('/api/progress'),
      ]);
      setCourse(coursesRes.courses[0] || null);
      setMaterials(matsRes.materials);
      setTests(testsRes.tests);
      setLiveClasses(liveRes.classes);
      setNotifications(notifRes.notifications);
      setUnreadCount(notifRes.unreadCount);
      setProgress(progRes.summary);
      setContinueLearning(progRes.continueLearning);
    } catch {
      // ignore transient fetch errors
    }
  }, []);

  useEffect(() => {
    apiRequest<{ user: User }>('/api/auth/me')
      .then((res) => {
        setUser(res.user);
      })
      .catch(() => {
        setUser(null);
      })
      .finally(() => {
        setAuthChecking(false);
      });
  }, []);

  useEffect(() => {
    if (user) {
      loadDashboardData();
    }
  }, [user, loadDashboardData]);

  const handleLogout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setAuthToken(null);
    setUser(null);
    setScreen({ name: 'home' });
    setDrawerOpen(false);
  };

  const handleBottomTab = (tab: MainTab) => {
    if (tab === 'home') setScreen({ name: 'home' });
    if (tab === 'my_courses') setScreen({ name: 'my_library', initialTab: 0 });
    if (tab === 'live_classes') setScreen({ name: 'live_classes', initialTab: 0 });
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
      setScreen({ name: 'live_classes', initialTab: 0 });
    } else if (notif.target_screen === 'tests') {
      setScreen({ name: 'tests', initialTestId: notif.target_id || undefined });
    } else if (notif.target_screen === 'course_dashboard') {
      setScreen({ name: 'course_dashboard' });
    } else if (notif.target_screen === 'course_category') {
      const cat = (notif.target_id || 'lectures') as StudyMaterial['category'];
      const labels: Record<string, string> = {
        lectures: 'Lectures',
        dpps: 'DPPs',
        notes: 'Notes',
      };
      setScreen({ name: 'study_category', category: cat, title: labels[cat] || 'Study Materials' });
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
    if (found) {
      setActiveLecture(found);
    }
  };

  if (authChecking) {
    return (
      <div className="min-h-screen bg-[#0A192F] text-white flex flex-col items-center justify-center gap-3">
        <div className="w-10 h-10 rounded-full border-3 border-amber-400 border-t-transparent animate-spin" />
        <div className="font-display text-sm font-semibold text-amber-400">Loading ABHAY BATCH...</div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        onSuccess={(authenticatedUser) => {
          setUser(authenticatedUser);
          setScreen(authenticatedUser.role === 'admin' ? { name: 'admin' } : { name: 'home' });
        }}
      />
    );
  }

  const lectures = materials.filter((m) => m.category === 'lectures');
  const dpps = materials.filter((m) => m.category === 'dpps');
  const ebooks = materials.filter((m) => m.category === 'ebooks');

  return (
    <div className="min-h-screen w-full max-w-[100vw] overflow-x-clip bg-slate-50 text-slate-900">
      {!isOnline && (
        <div className="fixed top-14 left-4 right-4 z-50 max-w-md mx-auto rounded-xl bg-amber-500 text-[#0A192F] px-3.5 py-2 text-xs font-bold shadow-lg text-center">
          Offline Mode — Downloaded materials remain accessible in My Downloads.
        </div>
      )}

      {screen.name === 'home' && (
        <HomeScreen
          user={user}
          course={course}
          progress={progress}
          continueLearning={continueLearning}
          recentLectures={lectures}
          upcomingTests={tests}
          dppUpdates={dpps}
          announcements={notifications}
          unreadCount={unreadCount}
          onOpenNotifications={() => setNotifOpen(true)}
          onOpenDrawer={() => setDrawerOpen(true)}
          onNavigate={setScreen}
          onPlayLecture={(lec) => setActiveLecture(lec)}
          onOpenMaterial={(mat) => setActivePdf(mat)}
        />
      )}

      {screen.name === 'my_library' && (
        <MyLibraryScreen
          initialTab={screen.initialTab ?? 0}
          course={course}
          ebooks={ebooks}
          onBack={() => setScreen({ name: 'home' })}
          onViewCourse={() => setScreen({ name: 'course_dashboard' })}
          onOpenEbook={(book) => setActivePdf(book)}
          onTestCompleted={loadDashboardData}
        />
      )}

      {screen.name === 'course_dashboard' && (
        <CourseDashboardScreen
          course={course}
          unreadCount={unreadCount}
          onBack={() => setScreen({ name: 'my_library', initialTab: 0 })}
          onOpenNotifications={() => setNotifOpen(true)}
          onSelectCategory={(category, title) => setScreen({ name: 'study_category', category, title })}
          onSelectTests={() => setScreen({ name: 'tests' })}
        />
      )}

      {screen.name === 'study_category' && (
        <StudySectionScreen
          category={screen.category}
          title={screen.title}
          materials={materials}
          onBack={() => setScreen({ name: 'course_dashboard' })}
          onPlayLecture={(lec) => setActiveLecture(lec)}
          onOpenPdf={(mat) => setActivePdf(mat)}
          onRefresh={loadDashboardData}
        />
      )}

      {screen.name === 'tests' && (
        <div className="min-h-screen w-full max-w-[100vw] overflow-x-clip bg-slate-50 pb-24">
          <header className="sticky top-0 z-30 bg-[#0A192F] text-white border-b border-white/10">
            <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center gap-3">
              <button
                type="button"
                onClick={() => setScreen({ name: 'course_dashboard' })}
                className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center rounded-xl hover:bg-white/10 shrink-0"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <h1 className="font-display text-lg font-bold truncate">Tests</h1>
            </div>
          </header>
          <main className="max-w-6xl mx-auto px-4 sm:px-6 pt-5">
            <TestsView initialTestId={screen.initialTestId} onTestCompleted={loadDashboardData} />
          </main>
        </div>
      )}

      {screen.name === 'live_classes' && (
        <LiveClassesScreen
          initialTab={screen.initialTab ?? 0}
          classes={liveClasses}
          onRefresh={loadDashboardData}
          onWatchInternalRecording={handleWatchRecordingById}
        />
      )}

      {screen.name === 'profile' && (
        <ProfileScreen
          user={user}
          progress={progress}
          onEditDetails={() => setScreen({ name: 'edit_profile' })}
          onOpenAdmin={() => setScreen({ name: 'admin' })}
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
        <DownloadsPage onBack={() => setScreen({ name: 'home' })} onOpenPdf={(mat) => setActivePdf(mat)} />
      )}
      {screen.name === 'purchases' && <PurchaseHistoryPage onBack={() => setScreen({ name: 'home' })} />}
      {screen.name === 'certificates' && <CertificatesPage onBack={() => setScreen({ name: 'home' })} />}
      {screen.name === 'study_materials_hub' && (
        <StudyMaterialsHubPage
          materials={materials}
          onBack={() => setScreen({ name: 'home' })}
          onOpenPdf={(mat) => setActivePdf(mat)}
        />
      )}
      {screen.name === 'help_support' && <HelpSupportPage onBack={() => setScreen({ name: 'home' })} />}
      {screen.name === 'contact_us' && <ContactUsPage onBack={() => setScreen({ name: 'home' })} />}
      {screen.name === 'about' && <AboutPage onBack={() => setScreen({ name: 'home' })} />}
      {screen.name === 'settings' && (
        <SettingsPage
          user={user}
          onBack={() => setScreen({ name: 'home' })}
          onOpenAdmin={() => setScreen({ name: 'admin' })}
        />
      )}
      {screen.name === 'privacy_policy' && <PrivacyPolicyPage onBack={() => setScreen({ name: 'home' })} />}
      {screen.name === 'terms' && <TermsPage onBack={() => setScreen({ name: 'home' })} />}

      {screen.name === 'admin' && user.role === 'admin' && (
        <AdminPanel
          course={course}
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
        onNavigate={setScreen}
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

      {/* Video Lecture Player Modal */}
      {activeLecture && (
        <VideoLecturePlayer
          lecture={activeLecture}
          relatedMaterials={materials.filter(
            (m) => m.category !== 'lectures' && m.subject.toLowerCase() === activeLecture.subject.toLowerCase()
          )}
          onClose={() => setActiveLecture(null)}
          onProgressUpdated={loadDashboardData}
          onOpenMaterial={(mat) => {
            setActiveLecture(null);
            setActivePdf(mat);
          }}
        />
      )}

      {/* PDF Viewer & Offline Downloader Modal */}
      {activePdf && (
        <PdfViewerModal
          material={activePdf}
          onClose={() => setActivePdf(null)}
          onDownloaded={loadDashboardData}
        />
      )}
    </div>
  );
}
