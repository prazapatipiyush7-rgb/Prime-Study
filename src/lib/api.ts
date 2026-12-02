import { isNativeStandalone, localApiRequest } from './localBackend';

let inMemoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  if (isNativeStandalone() && path.startsWith('/api/')) {
    return localApiRequest<T>(path, options);
  }

  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body && typeof options.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'PRIME-STUDY-APP');
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }

  const res = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });

  const contentType = res.headers.get('content-type') || '';
  if (!res.ok) {
    if (contentType.includes('application/json')) {
      const data = (await res.json()) as { error?: string; code?: string; courseId?: string };
      if (
        res.status === 401 &&
        (data.code === 'SESSION_REPLACED' ||
          String(data.error || '').toLowerCase().includes('signed in on another device'))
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
