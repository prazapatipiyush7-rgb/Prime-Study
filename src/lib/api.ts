import { isNativeStandalone, localApiRequest } from './localBackend';
import { probePublicBackendServer } from './remoteOrigin';

let inMemoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

function isOfflineReadFallbackEligible(path: string, method: string): boolean {
  if (method.toUpperCase() !== 'GET') return false;
  return (
    path.startsWith('/api/courses') ||
    path.startsWith('/api/materials') ||
    path.startsWith('/api/tests') ||
    path.startsWith('/api/live-classes') ||
    path.startsWith('/api/notifications') ||
    path.startsWith('/api/progress') ||
    path.startsWith('/api/downloads') ||
    path.startsWith('/api/auth/me') ||
    path.startsWith('/api/app-update')
  );
}

export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const nativeMode = isNativeStandalone();
  let requestUrl = path;
  let credentialsMode: RequestCredentials = 'include';

  if (nativeMode && path.startsWith('/api/')) {
    const publicOrigin = await probePublicBackendServer();
    if (!publicOrigin) {
      return localApiRequest<T>(path, options);
    }
    requestUrl = `${publicOrigin}${path}`;
    credentialsMode = 'omit';
  }

  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body && typeof options.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'PRIME-STUDY-APP');
  if (inMemoryToken && !inMemoryToken.startsWith('mem_')) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }

  let res: Response;
  try {
    res = await fetch(requestUrl, {
      ...options,
      headers,
      credentials: credentialsMode,
    });
  } catch (err) {
    if (nativeMode && isOfflineReadFallbackEligible(path, String(options.method || 'GET'))) {
      return localApiRequest<T>(path, options);
    }
    throw err;
  }

  const contentType = res.headers.get('content-type') || '';
  if (!res.ok) {
    if (contentType.includes('application/json')) {
      const data = (await res.json()) as { error?: string; code?: string; courseId?: string };
      const lowerErr = String(data.error || '').toLowerCase();
      if (
        res.status === 401 &&
        (data.code === 'SESSION_REPLACED' || lowerErr.includes('signed in on another device'))
      ) {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('prime-study-session-replaced', {
              detail: {
                message:
                  data.error ||
                  'You have been logged out because your account was signed in on another device.',
              },
            })
          );
        }
      }
      if (
        (data.code === 'ACCOUNT_SUSPENDED' ||
          ((res.status === 401 || res.status === 403) &&
            (lowerErr.includes('suspended') || lowerErr.includes('disabled')))) &&
        !path.startsWith('/api/auth/login') &&
        !path.startsWith('/api/auth/signup')
      ) {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('prime-study-account-suspended', {
              detail: {
                message: data.error || 'Your account has been suspended by an administrator.',
              },
            })
          );
        }
      }
      if (
        (data.code === 'ADMIN_CLOUD_SESSION_EXPIRED' || (res.status === 401 && path.startsWith('/api/admin/'))) &&
        typeof window !== 'undefined'
      ) {
        window.dispatchEvent(
          new CustomEvent('prime-study-admin-reverify', {
            detail: {
              message: data.error || 'Admin session expired. Please verify your Server Admin Passcode to continue.',
            },
          })
        );
      }
      if (res.status === 403 && (data.code === 'BATCH_LOCKED' || data.code === 'COURSE_LOCKED') && typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('prime-study-batch-locked', {
            detail: {
              message: data.error || 'Please enter your Access Key to unlock study resources.',
              courseId: data.courseId || '',
            },
          })
        );
      }
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    if (res.status === 404 && path.startsWith('/api/')) {
      return localApiRequest<T>(path, options);
    }
    if (nativeMode && path.startsWith('/api/') && contentType.includes('text/html')) {
      return localApiRequest<T>(path, options);
    }
    throw new Error(`Request failed (${res.status})`);
  }

  if (contentType.includes('application/json')) {
    return (await res.json()) as T;
  }
  if (path.startsWith('/api/') && contentType.includes('text/html')) {
    return localApiRequest<T>(path, options);
  }
  return {} as T;
}
