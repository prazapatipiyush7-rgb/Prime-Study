import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Bell,
  BookMarked,
  BookOpen,
  ClipboardList,
  Edit3,
  FileCheck2,
  FileQuestion,
  FileSpreadsheet,
  FileText,
  Folder,
  GraduationCap,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { apiRequest, setAuthToken } from '../lib/api';
import {
  cloneDefaultCourseModules,
  COURSE_MODULE_ICON_OPTIONS,
  PRESET_COURSE_MODULES,
  sanitizeCourseModuleSlug,
} from '../lib/courseModules';
import { saveAuthSessionToken } from '../lib/persistentSession';
import { useHoldDragReorder } from '../lib/useHoldDragReorder';
import { Course, CourseModuleConfig, CourseModuleIconKey, MaterialCategory } from '../types';
import { DEFAULT_COURSE_BANNER } from './BrandMark';
import { PullToRefresh } from './PullToRefresh';

interface CourseDashboardScreenProps {
  course: Course | null;
  unreadCount: number;
  isAdmin?: boolean;
  isBatchUnlocked?: boolean;
  onRequestUnlock?: (course?: Course | null) => void;
  onRefresh?: () => Promise<void> | void;
  onBack: () => void;
  onOpenNotifications: () => void;
  onSelectCategory: (category: MaterialCategory, title: string) => void;
  onSelectTests: () => void;
  onAddContent?: (courseId?: string) => void;
}

export function getModuleIconComponent(iconKey?: string): React.ComponentType<{ className?: string }> {
  switch (iconKey) {
    case 'video':
      return Video;
    case 'file_text':
      return FileText;
    case 'file_check':
      return FileCheck2;
    case 'book_marked':
      return BookMarked;
    case 'clipboard_list':
      return ClipboardList;
    case 'file_question':
      return FileQuestion;
    case 'layers':
      return Layers;
    case 'file_spreadsheet':
      return FileSpreadsheet;
    case 'book_open':
      return BookOpen;
    case 'sparkles':
      return Sparkles;
    case 'graduation_cap':
      return GraduationCap;
    case 'folder':
    default:
      return Folder;
  }
}

export const CourseDashboardScreen: React.FC<CourseDashboardScreenProps> = ({
  course,
  unreadCount,
  isAdmin = false,
  isBatchUnlocked = false,
  onRequestUnlock,
  onRefresh,
  onBack,
  onOpenNotifications,
  onSelectCategory,
  onSelectTests,
  onAddContent,
}) => {
  const [bannerError, setBannerError] = useState(false);
  const isFreeCourse = Boolean(course && !course.has_access_key);
  const hasAccess =
    isAdmin || isFreeCourse || (course && course.is_locked !== undefined ? !course.is_locked : isBatchUnlocked);

  const resolvedServerModules = Array.isArray(course?.modules) ? course.modules : cloneDefaultCourseModules();
  const [modules, setModules] = useState<CourseModuleConfig[]>(resolvedServerModules);

  useEffect(() => {
    setModules(Array.isArray(course?.modules) ? course.modules : cloneDefaultCourseModules());
  }, [course?.id, course?.modules]);

  const [moduleModalOpen, setModuleModalOpen] = useState(false);
  const [editingModuleId, setEditingModuleId] = useState<string | null>(null);
  const [modTitle, setModTitle] = useState('');
  const [modSubtitle, setModSubtitle] = useState('');
  const [modKind, setModKind] = useState<'category' | 'tests'>('category');
  const [modCategory, setModCategory] = useState('');
  const [modIconKey, setModIconKey] = useState<CourseModuleIconKey>('folder');

  const [savingModules, setSavingModules] = useState(false);
  const [moduleError, setModuleError] = useState<string | null>(null);
  const [moduleSuccess, setModuleSuccess] = useState<string | null>(null);
  const [confirmRemoveModuleId, setConfirmRemoveModuleId] = useState<string | null>(null);

  const [passcodePromptOpen, setPasscodePromptOpen] = useState(false);
  const [adminPasscode, setAdminPasscode] = useState('');
  const [passcodeError, setPasscodeError] = useState<string | null>(null);
  const [verifyingPasscode, setVerifyingPasscode] = useState(false);
  const [pendingModulesAction, setPendingModulesAction] = useState<(() => Promise<void>) | null>(null);

  const guardAction = (fn: () => void) => {
    if (!hasAccess) {
      onRequestUnlock?.(course);
      return;
    }
    fn();
  };

  const persistModules = async (
    nextModules: CourseModuleConfig[],
    resetDefaults = false,
    revertOnFailure?: CourseModuleConfig[]
  ) => {
    if (!course?.id) return;
    setSavingModules(true);
    setModuleError(null);
    setModuleSuccess(null);

    const executeRequest = async () => {
      const res = await apiRequest<{ success: boolean; modules: CourseModuleConfig[] }>(
        `/api/admin/courses/${course.id}/modules`,
        {
          method: 'PATCH',
          body: JSON.stringify(resetDefaults ? { resetDefaults: true } : { modules: nextModules }),
        }
      );
      if (Array.isArray(res.modules)) {
        setModules(res.modules);
      } else {
        setModules(nextModules);
      }
      setModuleSuccess(resetDefaults ? 'Default course modules restored.' : 'Course modules updated.');
      setConfirmRemoveModuleId(null);
      setModuleModalOpen(false);
      await onRefresh?.();
    };

    try {
      await executeRequest();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to update course modules.';
      if (msg.includes('ADMIN_CLOUD_SESSION_EXPIRED') || /passcode/i.test(msg)) {
        setPendingModulesAction(() => async () => {
          await executeRequest();
        });
        setPasscodeError(null);
        setAdminPasscode('');
        setPasscodePromptOpen(true);
      } else {
        if (revertOnFailure) {
          setModules(revertOnFailure);
        }
        setModuleError(msg);
      }
    } finally {
      setSavingModules(false);
    }
  };

  const moduleDrag = useHoldDragReorder<CourseModuleConfig>({
    items: modules,
    getId: (m) => m.id,
    enabled: Boolean(isAdmin && course && !savingModules && !confirmRemoveModuleId),
    onCommit: async (nextModules) => {
      const prevModules = modules;
      setModules(nextModules);
      await persistModules(nextModules, false, prevModules);
    },
  });

  const handleVerifyPasscodeAndRetry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminPasscode.trim()) return;
    setVerifyingPasscode(true);
    setPasscodeError(null);
    try {
      const res = await apiRequest<{ success?: boolean; token?: string }>('/api/admin/reverify', {
        method: 'POST',
        body: JSON.stringify({ passcode: adminPasscode.trim() }),
      });
      if (res.token) {
        setAuthToken(res.token);
        await saveAuthSessionToken(res.token);
      }
      const action = pendingModulesAction;
      setPasscodePromptOpen(false);
      setPendingModulesAction(null);
      setAdminPasscode('');
      if (action) {
        setSavingModules(true);
        try {
          await action();
        } finally {
          setSavingModules(false);
        }
      }
    } catch (err) {
      setPasscodeError(err instanceof Error ? err.message : 'Invalid Server Admin Passcode.');
    } finally {
      setVerifyingPasscode(false);
    }
  };

  const openAddModuleModal = () => {
    setEditingModuleId(null);
    setModTitle('');
    setModSubtitle('');
    setModKind('category');
    setModCategory('');
    setModIconKey('folder');
    setModuleError(null);
    setModuleModalOpen(true);
  };

  const openEditModuleModal = (mod: CourseModuleConfig) => {
    setEditingModuleId(mod.id);
    setModTitle(mod.title);
    setModSubtitle(mod.subtitle);
    setModKind(mod.kind);
    setModCategory(mod.category);
    setModIconKey((mod.iconKey as CourseModuleIconKey) || 'folder');
    setModuleError(null);
    setModuleModalOpen(true);
  };

  const applyPresetToModal = (preset: CourseModuleConfig) => {
    setModTitle(preset.title);
    setModSubtitle(preset.subtitle);
    setModKind(preset.kind);
    setModCategory(preset.category);
    setModIconKey((preset.iconKey as CourseModuleIconKey) || 'folder');
  };

  const handleSaveModuleModal = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = modTitle.trim().slice(0, 60);
    if (!cleanTitle) {
      setModuleError('Module title is required.');
      return;
    }
    const resolvedCategory =
      modKind === 'tests' ? 'tests' : sanitizeCourseModuleSlug(modCategory.trim() || cleanTitle);
    const cleanSubtitle =
      modSubtitle.trim().slice(0, 80) ||
      (modKind === 'tests' ? 'Timed evaluation tests' : 'Course study materials');

    let nextModules: CourseModuleConfig[];
    if (editingModuleId) {
      nextModules = modules.map((m) =>
        m.id === editingModuleId
          ? {
              ...m,
              title: cleanTitle,
              subtitle: cleanSubtitle,
              kind: modKind,
              category: resolvedCategory,
              iconKey: modIconKey,
            }
          : m
      );
    } else {
      const existingIds = new Set(modules.map((m) => m.id));
      let newId = `mod_${resolvedCategory}`;
      let suffix = 2;
      while (existingIds.has(newId)) {
        newId = `mod_${resolvedCategory}_${suffix++}`;
      }
      nextModules = [
        ...modules,
        {
          id: newId,
          title: cleanTitle,
          subtitle: cleanSubtitle,
          kind: modKind,
          category: resolvedCategory,
          iconKey: modIconKey,
        },
      ];
    }

    await persistModules(nextModules, false);
  };

  const handleRemoveModule = async (modId: string) => {
    const nextModules = modules.filter((m) => m.id !== modId);
    await persistModules(nextModules, false);
  };

  const handleRestoreDefaultModules = async () => {
    await persistModules(cloneDefaultCourseModules(), true);
  };

  const existingCategoriesSet = new Set(modules.map((m) => m.category));
  const missingPresets = PRESET_COURSE_MODULES.filter((p) => !existingCategoriesSet.has(p.category));

  const bannerSrc = course?.banner_url || DEFAULT_COURSE_BANNER;
  const hasBannerImage = Boolean(bannerSrc && !bannerError);

  return (
    <div className="min-h-screen w-full max-w-[100vw] overflow-x-clip bg-slate-50 dark:bg-slate-950 pb-24 animate-fadeIn">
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
            {!hasAccess && (
              <button
                type="button"
                onClick={() => onRequestUnlock?.(course)}
                className="min-h-[36px] px-3 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold flex items-center gap-1.5"
              >
                <KeyRound className="w-3.5 h-3.5 shrink-0" />
                <span>Purchase</span>
              </button>
            )}
            {isAdmin && onAddContent && (
              <button
                type="button"
                onClick={() => onAddContent(course?.id)}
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

      <PullToRefresh onRefresh={onRefresh || (() => {})} mode="window">
        <main className="max-w-6xl mx-auto px-4 sm:px-6 pt-5 space-y-6">
          {/* Course Header */}
          <section className="relative rounded-2xl overflow-hidden bg-[#0A192F] text-white border border-slate-200 dark:border-slate-800 animate-slideUp">
            {hasBannerImage ? (
              <img
                src={bannerSrc}
                alt={course?.title || '10th Abhay Batch 2027'}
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
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="text-xs font-semibold text-amber-400">
                      Class {course.class_name}
                      {course.academic_session ? ` · Academic Session ${course.academic_session}` : ''}
                    </div>
                    {isFreeCourse && (
                      <span className="px-2.5 py-0.5 rounded-lg bg-emerald-500/20 border border-emerald-400/50 text-emerald-300 text-[11px] font-extrabold">
                        Free Course
                      </span>
                    )}
                    {!hasAccess && (
                      <button
                        type="button"
                        onClick={() => onRequestUnlock?.(course)}
                        className="px-2.5 py-0.5 rounded-lg bg-amber-400 text-[#0A192F] text-[11px] font-extrabold"
                      >
                        Purchase
                      </button>
                    )}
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
                    {hasAccess ? 'No courses available yet' : 'Batch Access Locked'}
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-300 mt-1 max-w-2xl break-words">
                    {hasAccess
                      ? 'Select any module below to view or add study materials.'
                      : 'Enter your batch Access Key to unlock lectures, notes, DPPs, and tests.'}
                  </p>
                </>
              )}
            </div>
          </section>

          {/* Dynamic Course Modules Grid + Admin Controls */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-base font-bold text-[#0A192F] dark:text-white">Course Modules</h3>
                {isAdmin && course && (
                  <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                    ({modules.length})
                  </span>
                )}
                {isAdmin && course && modules.length > 1 && (
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    · Hold &amp; drag to reorder
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {!hasAccess && (
                  <button
                    type="button"
                    onClick={() => onRequestUnlock?.(course)}
                    className="text-xs font-bold text-amber-700 dark:text-amber-400 hover:text-amber-800 dark:hover:text-amber-300 inline-flex items-center gap-1"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>Purchase to Unlock All Modules</span>
                  </button>
                )}
                {isAdmin && course && (
                  <>
                    <button
                      type="button"
                      disabled={savingModules}
                      onClick={openAddModuleModal}
                      className="min-h-[34px] px-3 rounded-xl bg-[#0A192F] dark:bg-amber-400 text-amber-400 dark:text-[#0A192F] text-xs font-bold inline-flex items-center gap-1.5 hover:opacity-95 disabled:opacity-50"
                    >
                      <Plus className="w-3.5 h-3.5 shrink-0" />
                      <span>Add Module</span>
                    </button>
                    <button
                      type="button"
                      disabled={savingModules}
                      onClick={() => void handleRestoreDefaultModules()}
                      title="Restore default 9 course modules"
                      className="min-h-[34px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                    >
                      <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                      <span className="hidden sm:inline">Defaults</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {moduleError && (
              <div className="rounded-xl bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span className="break-words">{moduleError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setModuleError(null)}
                  className="p-1 rounded hover:bg-red-100 dark:hover:bg-red-900/40 shrink-0"
                  aria-label="Dismiss error"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {moduleSuccess && (
              <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2">
                <span className="font-medium">{moduleSuccess}</span>
                <button
                  type="button"
                  onClick={() => setModuleSuccess(null)}
                  className="p-1 rounded hover:bg-emerald-100 dark:hover:bg-emerald-900/40 shrink-0"
                  aria-label="Dismiss notice"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {modules.length === 0 ? (
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-8 text-center space-y-3">
                <Folder className="w-8 h-8 text-slate-400 mx-auto" />
                <div className="font-display text-sm font-bold text-[#0A192F] dark:text-white">
                  No Course Modules Configured
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                  {isAdmin
                    ? 'Add modules like Lectures, DPPs, Notes, Tests, or create a custom module for this course.'
                    : 'Modules for this course will appear here once added.'}
                </p>
                {isAdmin && course && (
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={savingModules}
                      onClick={openAddModuleModal}
                      className="min-h-[38px] px-4 rounded-xl bg-[#0A192F] dark:bg-amber-400 text-amber-400 dark:text-[#0A192F] text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Module</span>
                    </button>
                    <button
                      type="button"
                      disabled={savingModules}
                      onClick={() => void handleRestoreDefaultModules()}
                      className="min-h-[38px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Restore Default Modules</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div
                ref={moduleDrag.containerRef}
                className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4"
              >
                {moduleDrag.displayItems.map((mod) => {
                  const Icon = getModuleIconComponent(mod.iconKey);
                  const isConfirmingRemove = confirmRemoveModuleId === mod.id;
                  const isHeld = moduleDrag.draggingId === mod.id;
                  return (
                    <div
                      key={mod.id}
                      {...moduleDrag.getItemProps(mod.id)}
                      className={`relative min-w-0 w-full bg-white dark:bg-slate-900 rounded-2xl border transition flex flex-col justify-between min-h-[126px] sm:min-h-[132px] group ${
                        isHeld
                          ? 'scale-[1.03] shadow-xl ring-2 ring-amber-400 border-amber-400 z-20 cursor-grabbing opacity-95'
                          : 'border-slate-200 dark:border-slate-800 hover:border-[#0A192F] dark:hover:border-amber-400/50 hover:shadow-sm animate-cardEnter'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (moduleDrag.wasRecentlyDragged()) return;
                          guardAction(() =>
                            mod.kind === 'tests'
                              ? onSelectTests()
                              : onSelectCategory(mod.category as MaterialCategory, mod.title)
                          );
                        }}
                        className="w-full h-full text-left p-3.5 sm:p-5 flex flex-col justify-between gap-3 sm:gap-4 rounded-2xl"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-[#0A192F] text-amber-400 flex items-center justify-center group-hover:bg-[#112240] transition shrink-0">
                            <Icon className="w-5 h-5" />
                          </div>
                          {!hasAccess && <Lock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />}
                        </div>
                        <div className="min-w-0">
                          <div className="font-display text-sm sm:text-base font-bold text-[#0A192F] dark:text-white break-words leading-snug">
                            {mod.title}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 break-words">
                            {mod.subtitle}
                          </div>
                        </div>
                      </button>

                      {isAdmin && course && (
                        <div
                          data-no-drag="true"
                          className="absolute top-2.5 right-2.5 flex items-center gap-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {isConfirmingRemove ? (
                            <div className="flex items-center gap-1 bg-white dark:bg-slate-900 border border-red-200 dark:border-red-800 rounded-lg px-1.5 py-1 shadow-md">
                              <button
                                type="button"
                                disabled={savingModules}
                                onClick={() => void handleRemoveModule(mod.id)}
                                className="px-2 py-0.5 rounded bg-red-600 text-white text-[10px] font-bold hover:bg-red-700 disabled:opacity-50"
                              >
                                Remove
                              </button>
                              <button
                                type="button"
                                disabled={savingModules}
                                onClick={() => setConfirmRemoveModuleId(null)}
                                className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[10px] font-semibold"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <>
                              <button
                                type="button"
                                disabled={savingModules}
                                onClick={() => openEditModuleModal(mod)}
                                aria-label={`Edit ${mod.title} module`}
                                title={`Edit ${mod.title}`}
                                className="w-7 h-7 rounded-lg bg-slate-100/90 dark:bg-slate-800/90 text-slate-700 dark:text-slate-200 hover:bg-amber-400 hover:text-[#0A192F] flex items-center justify-center transition"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={savingModules}
                                onClick={() => setConfirmRemoveModuleId(mod.id)}
                                aria-label={`Remove ${mod.title} module`}
                                title={`Remove ${mod.title}`}
                                className="w-7 h-7 rounded-lg bg-slate-100/90 dark:bg-slate-800/90 text-red-600 dark:text-red-400 hover:bg-red-600 hover:text-white flex items-center justify-center transition"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </main>
      </PullToRefresh>

      {/* Add / Edit Course Module Modal */}
      {isAdmin && moduleModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden my-auto">
            <div className="px-5 py-4 bg-[#0A192F] text-white flex items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold">
                  {editingModuleId ? 'Edit Course Module' : 'Add Course Module'}
                </h3>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  Customize modules visible inside {course?.title || 'this course'}.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModuleModalOpen(false)}
                aria-label="Close module editor"
                className="p-1.5 rounded-lg hover:bg-white/10 text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveModuleModal} className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
              {!editingModuleId && missingPresets.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                    Quick Add Standard Module
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {missingPresets.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => applyPresetToModal(preset)}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:border-amber-400 text-[11px] font-semibold text-[#0A192F] dark:text-slate-100 transition"
                      >
                        + {preset.title}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Module Name *
                </label>
                <input
                  type="text"
                  required
                  value={modTitle}
                  onChange={(e) => {
                    const val = e.target.value;
                    setModTitle(val);
                    if (!editingModuleId && modKind === 'category') {
                      setModCategory(sanitizeCourseModuleSlug(val));
                    }
                  }}
                  placeholder="e.g. Lectures, DPPs, Mind Maps, Assignments"
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Subtitle / Description
                </label>
                <input
                  type="text"
                  value={modSubtitle}
                  onChange={(e) => setModSubtitle(e.target.value)}
                  placeholder="e.g. Chapter video lessons"
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm"
                />
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Module Behavior
                  </label>
                  <select
                    value={modKind}
                    onChange={(e) => {
                      const nextKind = e.target.value === 'tests' ? 'tests' : 'category';
                      setModKind(nextKind);
                      if (nextKind === 'tests') {
                        setModCategory('tests');
                        setModIconKey('clipboard_list');
                      } else if (modCategory === 'tests') {
                        setModCategory(sanitizeCourseModuleSlug(modTitle || 'custom_module'));
                      }
                    }}
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-xs font-semibold"
                  >
                    <option value="category">Study Materials (Videos, PDFs, Folders)</option>
                    <option value="tests">Timed Tests Section</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Category Key (Slug)
                  </label>
                  <input
                    type="text"
                    disabled={modKind === 'tests' || Boolean(editingModuleId)}
                    value={modKind === 'tests' ? 'tests' : modCategory}
                    onChange={(e) => setModCategory(sanitizeCourseModuleSlug(e.target.value))}
                    placeholder="e.g. formula_sheets"
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 dark:text-slate-200 text-xs font-mono disabled:opacity-65"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Module Icon
                </label>
                <div className="grid grid-cols-6 gap-2">
                  {COURSE_MODULE_ICON_OPTIONS.map((opt) => {
                    const IconComp = getModuleIconComponent(opt.key);
                    const active = modIconKey === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        title={opt.label}
                        onClick={() => setModIconKey(opt.key)}
                        className={`h-10 rounded-xl border flex items-center justify-center transition ${
                          active
                            ? 'bg-[#0A192F] text-amber-400 border-[#0A192F] dark:bg-amber-400 dark:text-[#0A192F] dark:border-amber-400'
                            : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-400'
                        }`}
                      >
                        <IconComp className="w-4 h-4" />
                      </button>
                    );
                  })}
                </div>
              </div>

              {moduleError && (
                <div className="rounded-xl bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                  {moduleError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={savingModules}
                  onClick={() => setModuleModalOpen(false)}
                  className="min-h-[40px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingModules}
                  className="min-h-[40px] px-5 rounded-xl bg-[#0A192F] dark:bg-amber-400 text-amber-400 dark:text-[#0A192F] text-xs font-bold inline-flex items-center gap-2 disabled:opacity-60"
                >
                  {savingModules && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{editingModuleId ? 'Save Module' : 'Add Module'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Server Admin Passcode Re-Verification Modal */}
      {passcodePromptOpen && (
        <div className="fixed inset-0 z-[60] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-amber-500" />
                <h3 className="font-display text-sm font-bold text-[#0A192F] dark:text-white">
                  Verify Admin Passcode
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPasscodePromptOpen(false);
                  setPendingModulesAction(null);
                }}
                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Enter your Server Admin Passcode to save course module changes to the cloud.
            </p>
            <form onSubmit={handleVerifyPasscodeAndRetry} className="space-y-3">
              <input
                type="password"
                required
                value={adminPasscode}
                onChange={(e) => setAdminPasscode(e.target.value)}
                placeholder="Enter Server Admin Passcode"
                className="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm"
              />
              {passcodeError && (
                <div className="text-xs text-red-600 dark:text-red-400 font-medium">{passcodeError}</div>
              )}
              <button
                type="submit"
                disabled={verifyingPasscode}
                className="w-full h-11 rounded-xl bg-[#0A192F] dark:bg-amber-400 text-amber-400 dark:text-[#0A192F] text-xs font-bold flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {verifyingPasscode && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Verify & Save</span>
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
