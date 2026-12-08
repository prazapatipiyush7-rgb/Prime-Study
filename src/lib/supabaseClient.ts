import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';

const DEFAULT_SUPABASE_URL = 'https://hpcjpczhqjsmygjuexzq.supabase.co';

function readEnv(name: string): string {
  const procEnv =
    typeof process !== 'undefined' && process.env ? (process.env as Record<string, string | undefined>) : undefined;
  const metaEnv =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env as Record<string, string | undefined>)
      : undefined;
  return (procEnv?.[name] ?? metaEnv?.[name] ?? '').trim().replace(/^["']|["']$/g, '');
}

export const SUPABASE_PROJECT_URL = (() => {
  const raw = readEnv('VITE_SUPABASE_URL') || readEnv('SUPABASE_URL');
  if (raw) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'https:') return parsed.toString().replace(/\/+$/, '');
    } catch {
      // fallback to default
    }
  }
  return DEFAULT_SUPABASE_URL;
})();

export function getSupabasePublicAnonKey(): string {
  const candidates = [
    readEnv('VITE_SUPABASE_PUBLISHABLE_KEY'),
    readEnv('SUPABASE_PUBLISHABLE_KEY'),
    readEnv('VITE_SUPABASE_ANON_KEY'),
    readEnv('SUPABASE_ANON_KEY'),
  ].filter(Boolean);
  return candidates.find((k) => k.startsWith('sb_publishable_')) || candidates[0] || '';
}

let cachedClient: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient | null {
  const key = getSupabasePublicAnonKey();
  if (!key) return null;
  if (cachedClient) return cachedClient;
  cachedClient = createClient(SUPABASE_PROJECT_URL, key, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
  return cachedClient;
}

export async function signOutSupabaseClient(): Promise<void> {
  const client = getSupabaseClient();
  if (client) {
    try {
      await Promise.race([
        client.auth.signOut({ scope: 'local' }),
        new Promise<void>((resolve) => setTimeout(resolve, 500)),
      ]);
    } catch {
      // ignore local signOut failure
    }
    try {
      await Promise.race([
        client.auth.signOut(),
        new Promise<void>((resolve) => setTimeout(resolve, 800)),
      ]);
    } catch {
      // ignore signOut failure when not using email/password Supabase session
    }
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const key = window.localStorage.key(i);
        if (key && (key.startsWith('sb-') || key.includes('supabase.auth'))) {
          keysToRemove.push(key);
        }
      }
      for (const key of keysToRemove) {
        window.localStorage.removeItem(key);
      }
    }
  } catch {
    // ignore storage errors
  }
}

export interface SupabaseUserSyncRecord {
  id: string;
  student_code?: string;
  full_name?: string;
  mobile: string;
  email?: string;
  avatar_url?: string;
  role?: string;
  class_name?: string;
  batch_name?: string;
  is_active?: boolean;
  batch_unlocked: boolean;
  active_session_token: string;
  updated_at: string;
}

export async function syncUserProfileToSupabase(record: SupabaseUserSyncRecord): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  try {
    const payload: Record<string, unknown> = {
      id: record.id,
      student_code: record.student_code || '',
      full_name: record.full_name || '',
      mobile: record.mobile,
      email: record.email || '',
      role: record.role || 'student',
      class_name: record.class_name || '10th',
      batch_name: record.batch_name && !/^prime\s*study$/i.test(record.batch_name.trim()) ? record.batch_name : 'Abhay Batch',
      is_active: record.is_active !== false,
      batch_unlocked: record.batch_unlocked,
      active_session_token: record.active_session_token,
      updated_at: record.updated_at,
    };
    if (record.avatar_url) {
      payload.avatar_url = record.avatar_url;
    }
    const { error } = await client.from('abhay_users').upsert(payload, { onConflict: 'mobile' });
    if (!error) return true;
    // Fallback without avatar_url / is_active if remote table omits optional columns
    const fallbackPayload = { ...payload };
    delete fallbackPayload.avatar_url;
    const retry1 = await client.from('abhay_users').upsert(fallbackPayload, { onConflict: 'mobile' });
    if (!retry1.error) return true;
    delete fallbackPayload.is_active;
    const retry2 = await client.from('abhay_users').upsert(fallbackPayload, { onConflict: 'mobile' });
    if (!retry2.error) return true;
  } catch {
    // ignore if abhay_users table is not provisioned or RLS rejects
  }
  return false;
}

export async function fetchUserProfileFromSupabase(
  userId: string,
  mobile: string
): Promise<{
  id?: string;
  is_active?: boolean;
  batch_unlocked?: boolean;
  active_session_token?: string;
  avatar_url?: string;
  updated_at?: string;
} | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  const queryByColumn = async (col: 'mobile' | 'id', val: string) => {
    const res = await client
      .from('abhay_users')
      .select('id, is_active, batch_unlocked, active_session_token, updated_at')
      .eq(col, val)
      .maybeSingle();
    if (!res.error && res.data) {
      return res.data as {
        id?: string;
        is_active?: boolean;
        batch_unlocked?: boolean;
        active_session_token?: string;
        updated_at?: string;
      };
    }
    if (res.error) {
      const fallback = await client
        .from('abhay_users')
        .select('id, batch_unlocked, active_session_token, updated_at')
        .eq(col, val)
        .maybeSingle();
      if (fallback.data) {
        return fallback.data as {
          id?: string;
          batch_unlocked?: boolean;
          active_session_token?: string;
          updated_at?: string;
        };
      }
    }
    return null;
  };
  try {
    if (mobile) {
      const byMobile = await queryByColumn('mobile', mobile);
      if (byMobile) return byMobile;
    }
    if (userId) {
      const byId = await queryByColumn('id', userId);
      if (byId) return byId;
    }
  } catch {
    // ignore if table not present
  }
  return null;
}

export async function fetchAllUserProfilesFromSupabase(): Promise<
  Array<{
    id: string;
    student_code?: string;
    full_name?: string;
    mobile: string;
    email?: string;
    avatar_url?: string;
    role?: string;
    class_name?: string;
    batch_name?: string;
    is_active?: boolean;
    batch_unlocked?: boolean;
    active_session_token?: string;
    created_at?: string;
    updated_at?: string;
  }>
> {
  const client = getSupabaseClient();
  if (!client) return [];
  try {
    const { data, error } = await client
      .from('abhay_users')
      .select('id, student_code, full_name, mobile, email, avatar_url, role, class_name, batch_name, is_active, batch_unlocked, active_session_token, created_at, updated_at')
      .limit(500);
    if (!error && Array.isArray(data)) {
      return data as Array<{
        id: string;
        student_code?: string;
        full_name?: string;
        mobile: string;
        email?: string;
        avatar_url?: string;
        role?: string;
        class_name?: string;
        batch_name?: string;
        is_active?: boolean;
        batch_unlocked?: boolean;
        active_session_token?: string;
        created_at?: string;
        updated_at?: string;
      }>;
    }
    if (error) {
      const fallback = await client
        .from('abhay_users')
        .select('id, student_code, full_name, mobile, email, avatar_url, role, class_name, batch_name, batch_unlocked, active_session_token, created_at, updated_at')
        .limit(500);
      if (!fallback.error && Array.isArray(fallback.data)) {
        return fallback.data as Array<{
          id: string;
          student_code?: string;
          full_name?: string;
          mobile: string;
          email?: string;
          avatar_url?: string;
          role?: string;
          class_name?: string;
          batch_name?: string;
          is_active?: boolean;
          batch_unlocked?: boolean;
          active_session_token?: string;
          created_at?: string;
          updated_at?: string;
        }>;
      }
    }
  } catch {
    // ignore if abhay_users table or RLS isn't open
  }
  return [];
}

export async function syncStudentActivityDirectToSupabase(snapshot: {
  student: { id: string; full_name?: string };
  syncedAt: string;
}): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client || !snapshot?.student?.id) return false;
  try {
    const { error } = await client.from('abhay_notifications').upsert(
      {
        id: `stu_act_${snapshot.student.id}`,
        user_id: '__student_activity__',
        type: 'student_activity_sync',
        title: snapshot.student.full_name || 'Student',
        message: JSON.stringify(snapshot),
        target_screen: 'admin',
        target_id: snapshot.student.id,
        created_at: snapshot.syncedAt,
      },
      { onConflict: 'id' }
    );
    return !error;
  } catch {
    return false;
  }
}

export async function syncEntityMetaDirectToSupabase(meta: {
  id: string;
  title: string;
  payload: Record<string, unknown>;
  targetId: string;
  createdAt: string;
}): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client || !meta?.id) return false;
  try {
    const { error } = await client.from('abhay_notifications').upsert(
      {
        id: meta.id,
        user_id: '__entity_meta__',
        type: 'entity_meta_sync',
        title: meta.title || 'Metadata',
        message: JSON.stringify(meta.payload),
        target_screen: 'admin',
        target_id: meta.targetId,
        created_at: meta.createdAt,
      },
      { onConflict: 'id' }
    );
    return !error;
  } catch {
    return false;
  }
}

export async function deleteEntityMetaDirectFromSupabase(metaId: string): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client || !metaId) return false;
  try {
    const { error } = await client.from('abhay_notifications').delete().eq('id', metaId);
    return !error;
  } catch {
    return false;
  }
}

export function subscribeToSessionTokenChanges(
  userId: string,
  mobile: string,
  onRemoteAccountUpdate: (update: { activeSessionToken?: string; isActive?: boolean }) => void
): () => void {
  const client = getSupabaseClient();
  if (!client || !userId) return () => {};
  const cleanMobile = (mobile || '').trim();

  const channel: RealtimeChannel = client
    .channel(`prime-study-session-${userId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'abhay_users',
        filter: cleanMobile ? `mobile=eq.${cleanMobile}` : `id=eq.${userId}`,
      },
      (payload) => {
        const nextRow = payload.new as { active_session_token?: string; is_active?: boolean | number } | undefined;
        if (!nextRow) return;
        const parsedIsActive =
          nextRow.is_active === false || nextRow.is_active === 0
            ? false
            : nextRow.is_active === true || nextRow.is_active === 1
              ? true
              : undefined;
        if (nextRow.active_session_token || parsedIsActive !== undefined) {
          onRemoteAccountUpdate({
            activeSessionToken: nextRow.active_session_token,
            isActive: parsedIsActive,
          });
        }
      }
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'abhay_notifications',
        filter: 'type=eq.student_activity_sync',
      },
      (payload) => {
        const nextRow = payload.new as { target_id?: string; message?: string } | undefined;
        if (!nextRow?.message) return;
        try {
          const parsed = JSON.parse(nextRow.message) as {
            student?: {
              id?: string;
              mobile?: string;
              is_active?: number | boolean;
              active_session_token?: string;
            };
          };
          const stu = parsed.student;
          if (!stu) return;
          const matchesUser =
            (cleanMobile && String(stu.mobile || '').trim() === cleanMobile) ||
            stu.id === userId ||
            nextRow.target_id === userId;
          if (!matchesUser) return;
          const parsedIsActive =
            stu.is_active === 0 || stu.is_active === false
              ? false
              : stu.is_active === 1 || stu.is_active === true
                ? true
                : undefined;
          if (stu.active_session_token || parsedIsActive !== undefined) {
            onRemoteAccountUpdate({
              activeSessionToken: stu.active_session_token,
              isActive: parsedIsActive,
            });
          }
        } catch {
          // ignore malformed snapshot
        }
      }
    )
    .subscribe();

  return () => {
    client.removeChannel(channel).catch(() => {});
  };
}

export function subscribeToRealtimeNotifications(
  userId: string,
  onNotification: (notif: {
    id: string;
    title: string;
    message: string;
    thumbnail_url?: string;
    target_screen?: string;
    target_id?: string;
  }) => void
): () => void {
  const client = getSupabaseClient();
  if (!client || !userId) return () => {};

  const channel: RealtimeChannel = client
    .channel(`prime-study-notifs-${userId}`)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'abhay_notifications',
      },
      (payload) => {
        const row = payload.new as
          | {
              id?: string;
              user_id?: string | null;
              type?: string;
              title?: string;
              message?: string;
              thumbnail_url?: string;
              target_screen?: string;
              target_id?: string;
            }
          | undefined;
        if (!row?.id) return;
        if (row.type === 'entity_meta_sync' || row.user_id === '__entity_meta__' || row.id.startsWith('stu_act_')) {
          return;
        }
        if (row.user_id && row.user_id !== userId) {
          return;
        }
        onNotification({
          id: row.id,
          title: row.title || 'Prime Study',
          message: row.message || '',
          thumbnail_url: row.thumbnail_url || undefined,
          target_screen: row.target_screen || 'home',
          target_id: row.target_id || '',
        });
      }
    )
    .subscribe();

  return () => {
    client.removeChannel(channel).catch(() => {});
  };
}
