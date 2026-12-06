import type { CourseModuleConfig, CourseModuleIconKey } from '../types.ts';

export const DEFAULT_COURSE_MODULES: CourseModuleConfig[] = [
  {
    id: 'mod_lectures',
    title: 'Lectures',
    subtitle: 'Chapter video lessons',
    category: 'lectures',
    kind: 'category',
    iconKey: 'video',
  },
  {
    id: 'mod_notes',
    title: 'Notes',
    subtitle: 'Chapter PDFs & class notes',
    category: 'notes',
    kind: 'category',
    iconKey: 'file_text',
  },
  {
    id: 'mod_dpps',
    title: 'DPPs',
    subtitle: 'Daily Practice Problems',
    category: 'dpps',
    kind: 'category',
    iconKey: 'file_check',
  },
  {
    id: 'mod_pyqs',
    title: 'PYQs',
    subtitle: 'Previous Year Questions',
    category: 'pyqs',
    kind: 'category',
    iconKey: 'book_marked',
  },
  {
    id: 'mod_tests',
    title: 'Tests',
    subtitle: 'Timed evaluation tests',
    category: 'tests',
    kind: 'tests',
    iconKey: 'clipboard_list',
  },
  {
    id: 'mod_important_questions',
    title: 'Important Questions',
    subtitle: 'Key board questions',
    category: 'important_questions',
    kind: 'category',
    iconKey: 'file_question',
  },
  {
    id: 'mod_revision_materials',
    title: 'Revision Materials',
    subtitle: 'Quick revision sheets',
    category: 'revision_materials',
    kind: 'category',
    iconKey: 'layers',
  },
  {
    id: 'mod_sample_papers',
    title: 'Sample Papers',
    subtitle: 'Exam pattern paper sets',
    category: 'sample_papers',
    kind: 'category',
    iconKey: 'file_spreadsheet',
  },
  {
    id: 'mod_syllabus',
    title: 'Syllabus',
    subtitle: 'Unit & chapter overview',
    category: 'syllabus',
    kind: 'category',
    iconKey: 'book_open',
  },
];

export const EXTRA_PRESET_COURSE_MODULES: CourseModuleConfig[] = [
  {
    id: 'mod_assignments',
    title: 'Assignments',
    subtitle: 'Homework & practice tasks',
    category: 'assignments',
    kind: 'category',
    iconKey: 'folder',
  },
  {
    id: 'mod_ebooks',
    title: 'E-Books',
    subtitle: 'Reference textbooks & guides',
    category: 'ebooks',
    kind: 'category',
    iconKey: 'book_open',
  },
];

export const PRESET_COURSE_MODULES: CourseModuleConfig[] = [
  ...DEFAULT_COURSE_MODULES,
  ...EXTRA_PRESET_COURSE_MODULES,
];

export const COURSE_MODULE_ICON_OPTIONS: Array<{ key: CourseModuleIconKey; label: string }> = [
  { key: 'video', label: 'Video / Lectures' },
  { key: 'file_text', label: 'Notes / Document' },
  { key: 'file_check', label: 'Practice / DPPs' },
  { key: 'book_marked', label: 'Question Bank / PYQs' },
  { key: 'clipboard_list', label: 'Tests / Quiz' },
  { key: 'file_question', label: 'Important Questions' },
  { key: 'layers', label: 'Revision Sheets' },
  { key: 'file_spreadsheet', label: 'Sample Papers' },
  { key: 'book_open', label: 'Syllabus / E-Book' },
  { key: 'folder', label: 'Folder / Assignments' },
  { key: 'sparkles', label: 'Special / Highlights' },
  { key: 'graduation_cap', label: 'Exam Prep' },
];

const VALID_ICON_KEYS = new Set<string>(COURSE_MODULE_ICON_OPTIONS.map((o) => o.key));

export function cloneDefaultCourseModules(): CourseModuleConfig[] {
  return DEFAULT_COURSE_MODULES.map((m) => ({ ...m }));
}

export function sanitizeCourseModuleSlug(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  if (cleaned.length < 2) return 'custom_module';
  if (cleaned === '__proto__' || cleaned === 'constructor' || cleaned === 'prototype') {
    return 'custom_module';
  }
  return cleaned;
}

export function isValidCourseModuleSlug(slug: string): boolean {
  if (!slug || typeof slug !== 'string') return false;
  if (slug === '__proto__' || slug === 'constructor' || slug === 'prototype') return false;
  return /^[a-z0-9][a-z0-9_]{1,39}$/.test(slug);
}

export function normalizeCourseModules(
  raw: unknown,
  options?: { fallbackToDefaults?: boolean }
): CourseModuleConfig[] {
  const fallbackToDefaults = options?.fallbackToDefaults ?? true;
  if (!Array.isArray(raw)) {
    return fallbackToDefaults ? cloneDefaultCourseModules() : [];
  }

  const seenIds = new Set<string>();
  const normalized: CourseModuleConfig[] = [];

  for (let i = 0; i < raw.length && normalized.length < 30; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const title = String(rec.title || '').trim().slice(0, 60);
    if (!title) continue;

    const kind: 'category' | 'tests' = rec.kind === 'tests' ? 'tests' : 'category';
    const rawCategory = kind === 'tests' ? 'tests' : String(rec.category || title);
    const category = kind === 'tests' ? 'tests' : sanitizeCourseModuleSlug(rawCategory);
    const subtitle = String(rec.subtitle || '').trim().slice(0, 80) || (kind === 'tests' ? 'Timed evaluation tests' : 'Course study materials');
    const rawIcon = String(rec.iconKey || '').trim();
    const iconKey: CourseModuleIconKey = VALID_ICON_KEYS.has(rawIcon)
      ? (rawIcon as CourseModuleIconKey)
      : kind === 'tests'
        ? 'clipboard_list'
        : 'folder';

    let baseId = String(rec.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 50);
    if (!baseId) {
      baseId = `mod_${category}`;
    }
    let uniqueId = baseId;
    let suffix = 2;
    while (seenIds.has(uniqueId)) {
      uniqueId = `${baseId}_${suffix++}`;
    }
    seenIds.add(uniqueId);

    normalized.push({
      id: uniqueId,
      title,
      subtitle,
      category,
      kind,
      iconKey,
    });
  }

  return normalized;
}

export function parseCourseModulesJson(rawJson: unknown): CourseModuleConfig[] {
  if (typeof rawJson !== 'string' || !rawJson.trim()) {
    return cloneDefaultCourseModules();
  }
  try {
    const parsed = JSON.parse(rawJson);
    if (Array.isArray(parsed)) {
      return normalizeCourseModules(parsed, { fallbackToDefaults: false });
    }
  } catch {
    // ignore malformed json
  }
  return cloneDefaultCourseModules();
}
