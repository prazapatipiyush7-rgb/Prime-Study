const DB_NAME = 'prime_study_persistent_v1';
const STORE_NAME = 'session_kv';
const DB_VERSION = 1;

const DEVICE_TOKEN_KEY = 'device_session_token';
const AUTH_TOKEN_KEY = 'auth_session_jwt';
const NATIVE_STATE_KEY = 'native_auth_state';

function openPersistentDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open persistent DB'));
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  try {
    return await Promise.race([
      (async () => {
        const db = await openPersistentDb();
        return await new Promise<T | null>((resolve) => {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const store = tx.objectStore(STORE_NAME);
          const req = store.get(key);
          req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
          req.onerror = () => resolve(null);
        });
      })(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 800)),
    ]);
  } catch {
    return null;
  }
}

async function idbSet<T>(key: string, value: T): Promise<void> {
  try {
    await Promise.race([
      (async () => {
        const db = await openPersistentDb();
        await new Promise<void>((resolve) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          store.put(value, key);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        });
      })(),
      new Promise<void>((resolve) => setTimeout(resolve, 800)),
    ]);
  } catch {
    // ignore storage errors
  }
}

async function idbDelete(key: string): Promise<void> {
  try {
    await Promise.race([
      (async () => {
        const db = await openPersistentDb();
        await new Promise<void>((resolve) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          store.delete(key);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        });
      })(),
      new Promise<void>((resolve) => setTimeout(resolve, 800)),
    ]);
  } catch {
    // ignore storage errors
  }
}

export async function saveDeviceSessionToken(token: string): Promise<void> {
  if (!token) {
    await idbDelete(DEVICE_TOKEN_KEY);
    return;
  }
  await idbSet(DEVICE_TOKEN_KEY, token);
}

export async function loadDeviceSessionToken(): Promise<string | null> {
  return idbGet<string>(DEVICE_TOKEN_KEY);
}

export async function clearDeviceSessionToken(): Promise<void> {
  await idbDelete(DEVICE_TOKEN_KEY);
}

export async function saveAuthSessionToken(token: string): Promise<void> {
  if (!token) {
    await idbDelete(AUTH_TOKEN_KEY);
    return;
  }
  await idbSet(AUTH_TOKEN_KEY, token);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem('prime_study_auth_jwt', token);
    }
  } catch {
    // ignore storage errors
  }
}

export async function loadAuthSessionToken(): Promise<string | null> {
  const fromIdb = await idbGet<string>(AUTH_TOKEN_KEY);
  if (fromIdb) return fromIdb;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem('prime_study_auth_jwt');
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export async function clearAuthSessionToken(): Promise<void> {
  await idbDelete(AUTH_TOKEN_KEY);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem('prime_study_auth_jwt');
    }
  } catch {
    // ignore storage errors
  }
}

export async function saveNativeDbState<T>(state: T): Promise<void> {
  await idbSet(NATIVE_STATE_KEY, state);
}

export async function loadNativeDbState<T>(): Promise<T | null> {
  return idbGet<T>(NATIVE_STATE_KEY);
}

export async function clearNativeDbState(): Promise<void> {
  await idbDelete(NATIVE_STATE_KEY);
}

let cachedCloudAdminPasscode = '';

export function setCloudAdminPasscodeCache(passcode: string): void {
  cachedCloudAdminPasscode = passcode.trim();
}

export async function loadCloudAdminPasscode(): Promise<string> {
  if (cachedCloudAdminPasscode) {
    return cachedCloudAdminPasscode;
  }
  const saved = await loadNativeDbState<{ cloudAdminPasscode?: string }>();
  const passcode = typeof saved?.cloudAdminPasscode === 'string' ? saved.cloudAdminPasscode.trim() : '';
  if (passcode) {
    cachedCloudAdminPasscode = passcode;
  }
  return passcode;
}
