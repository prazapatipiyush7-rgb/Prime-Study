import { useCallback, useEffect, useState } from 'react';
import { getAuthToken } from '../lib/api';
import { isNativeStandalone } from '../lib/localBackend';
import { SUPABASE_BATCH_API_URL } from '../lib/supabaseBatch';
import { getSupabasePublicAnonKey } from '../lib/supabaseClient';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const onAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: !!deferredPrompt,
    isInstalled,
    isIOS,
    install,
  };
}

async function probeNetworkReachability(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 4500);
  try {
    if (isNativeStandalone()) {
      const res = await fetch(SUPABASE_BATCH_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'pull' }),
        cache: 'no-store',
        signal: controller.signal,
      });
      return res.ok || res.status > 0;
    }
    const res = await fetch(`/api/health?_t=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    return res.ok || res.status < 500;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return typeof navigator !== 'undefined' ? navigator.onLine : true;
    }
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [isChecking, setIsChecking] = useState(false);

  const retryConnection = useCallback(async (): Promise<boolean> => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setIsOnline(false);
      return false;
    }
    setIsChecking(true);
    try {
      const reachable = await probeNetworkReachability();
      setIsOnline(reachable);
      return reachable;
    } finally {
      setIsChecking(false);
    }
  }, []);

  useEffect(() => {
    const onOnline = () => {
      void retryConnection();
    };
    const onOffline = () => setIsOnline(false);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void retryConnection();
      }
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('focus', onOnline);
    document.addEventListener('visibilitychange', onVisibility);

    void retryConnection();
    const interval = window.setInterval(() => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setIsOnline(false);
        return;
      }
      void probeNetworkReachability().then((reachable) => {
        setIsOnline(reachable);
      });
    }, 15000);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('focus', onOnline);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(interval);
    };
  }, [retryConnection]);

  return { isOnline, isChecking, retryConnection };
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(new ArrayBuffer(rawData.length));
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function uint8ArraysEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function doesSubMatchVapidKey(sub: PushSubscription, expectedKey: Uint8Array): boolean {
  try {
    const existingRaw = sub.options?.applicationServerKey;
    if (!existingRaw) return true;
    const existingBytes = new Uint8Array(existingRaw);
    return uint8ArraysEqual(existingBytes, expectedKey);
  } catch {
    return true;
  }
}

export async function hasActiveWebPushSubscription(): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    isNativeStandalone() ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    typeof Notification === 'undefined' ||
    Notification.permission !== 'granted'
  ) {
    return false;
  }
  try {
    const reg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<undefined>((resolve) => window.setTimeout(() => resolve(undefined), 1500)),
    ]);
    if (!reg?.pushManager) return false;
    const sub = await reg.pushManager.getSubscription();
    return Boolean(sub?.endpoint);
  } catch {
    return false;
  }
}

export async function subscribeToWebPush(): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    isNativeStandalone() ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    typeof Notification === 'undefined' ||
    Notification.permission !== 'granted'
  ) {
    return false;
  }

  try {
    const token = getAuthToken();
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;

    const keyRes = await fetch('/api/push/vapid-public-key', {
      credentials: 'include',
      cache: 'no-store',
      headers,
    });
    if (!keyRes.ok) return false;
    const { publicKey } = (await keyRes.json()) as { publicKey?: string };
    if (!publicKey) return false;

    const reg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<undefined>((resolve) => window.setTimeout(() => resolve(undefined), 4000)),
    ]);
    if (!reg?.pushManager) return false;

    const targetKeyBytes = urlBase64ToUint8Array(publicKey);
    let sub = await reg.pushManager.getSubscription();
    if (sub && !doesSubMatchVapidKey(sub, targetKeyBytes)) {
      await sub.unsubscribe().catch(() => false);
      sub = null;
    }

    if (!sub) {
      try {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: targetKeyBytes,
        });
      } catch {
        const stale = await reg.pushManager.getSubscription().catch(() => null);
        if (stale) {
          await stale.unsubscribe().catch(() => false);
        }
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: targetKeyBytes,
        });
      }
    }

    const subJson = sub.toJSON();
    if (!subJson.endpoint || !subJson.keys?.p256dh || !subJson.keys?.auth) {
      return false;
    }

    const saveHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'PRIME-STUDY-APP',
    };
    if (token) saveHeaders.Authorization = `Bearer ${token}`;

    const saveRes = await fetch('/api/push/subscribe', {
      method: 'POST',
      credentials: 'include',
      headers: saveHeaders,
      body: JSON.stringify({
        endpoint: subJson.endpoint,
        keys: subJson.keys,
      }),
    });
    return saveRes.ok;
  } catch {
    return false;
  }
}

export async function unsubscribeFromWebPush(): Promise<void> {
  if (typeof window === 'undefined' || isNativeStandalone() || !('serviceWorker' in navigator)) return;
  try {
    const reg = await Promise.race([
      navigator.serviceWorker.getRegistration?.().then((r) => r || navigator.serviceWorker.ready) ??
        navigator.serviceWorker.ready,
      new Promise<undefined>((resolve) => window.setTimeout(() => resolve(undefined), 1000)),
    ]);
    if (!reg || !('pushManager' in reg)) return;
    const sub = await reg.pushManager?.getSubscription();
    if (!sub) return;
    const endpoint = sub.endpoint;
    const token = getAuthToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'PRIME-STUDY-APP',
    };
    if (token) headers.Authorization = `Bearer ${token}`;

    await fetch('/api/push/unsubscribe', {
      method: 'DELETE',
      credentials: 'include',
      headers,
      body: JSON.stringify({ endpoint }),
    }).catch(() => {});
  } catch {
    // ignore errors
  }
}

interface AndroidNativeBridge {
  requestAppPermissions?: () => void;
  getPermissionStatus?: () => string;
  showNotification?: (title: string, body: string, targetScreen?: string, targetId?: string) => void;
  setActiveUserId?: (userId: string) => void;
  markNotificationSeen?: (notifId: string) => void;
  setNotificationPollConfig?: (batchApiUrl: string, supabaseApiKey: string) => void;
  isBatteryOptimizationIgnored?: () => boolean;
  requestBatteryOptimizationExemption?: () => void;
}

function getAndroidBridge(): AndroidNativeBridge | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { AndroidBridge?: AndroidNativeBridge };
  return w.AndroidBridge || null;
}

export function isAndroidBatteryOptimizationIgnored(): boolean | null {
  const bridge = getAndroidBridge();
  if (!bridge?.isBatteryOptimizationIgnored) return null;
  try {
    return Boolean(bridge.isBatteryOptimizationIgnored());
  } catch {
    return null;
  }
}

export function requestAndroidBatteryOptimizationExemption(): void {
  try {
    getAndroidBridge()?.requestBatteryOptimizationExemption?.();
  } catch {
    // ignore native bridge error
  }
}

export function setAndroidActiveUserId(userId: string): void {
  try {
    const bridge = getAndroidBridge();
    bridge?.setNotificationPollConfig?.(SUPABASE_BATCH_API_URL, getSupabasePublicAnonKey());
    bridge?.setActiveUserId?.(userId);
  } catch {
    // ignore native bridge error
  }
}

export function markAndroidNotificationSeen(notifId: string): void {
  if (!notifId) return;
  try {
    getAndroidBridge()?.markNotificationSeen?.(notifId);
  } catch {
    // ignore native bridge error
  }
}

export function getNativeAndroidPermissions(): {
  storage: 'granted' | 'denied';
  notifications: 'granted' | 'denied';
} | null {
  const bridge = getAndroidBridge();
  if (!bridge?.getPermissionStatus) return null;
  try {
    const raw = bridge.getPermissionStatus();
    const parsed = JSON.parse(raw) as { storage?: string; notifications?: string };
    return {
      storage: parsed.storage === 'granted' ? 'granted' : 'denied',
      notifications: parsed.notifications === 'granted' ? 'granted' : 'denied',
    };
  } catch {
    return null;
  }
}

export function requestNativeAndroidPermissions(): Promise<{
  storage: 'granted' | 'denied';
  notifications: 'granted' | 'denied';
} | null> {
  const bridge = getAndroidBridge();
  if (!bridge?.requestAppPermissions) return Promise.resolve(null);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (status: { storage: 'granted' | 'denied'; notifications: 'granted' | 'denied' } | null) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('prime-study-android-permissions', onEvent);
      resolve(status ?? getNativeAndroidPermissions());
    };
    const onEvent = (evt: Event) => {
      const custom = evt as CustomEvent<{ storage?: 'granted' | 'denied'; notifications?: 'granted' | 'denied' }>;
      finish({
        storage: custom.detail?.storage === 'granted' ? 'granted' : 'denied',
        notifications: custom.detail?.notifications === 'granted' ? 'granted' : 'denied',
      });
    };
    window.addEventListener('prime-study-android-permissions', onEvent);
    bridge.requestAppPermissions?.();
    window.setTimeout(() => finish(getNativeAndroidPermissions()), 2500);
  });
}

export async function requestNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined') return 'unsupported';

  const nativeStatus = getNativeAndroidPermissions();
  if (nativeStatus) {
    if (nativeStatus.notifications === 'granted') {
      return 'granted';
    }
    const updated = await requestNativeAndroidPermissions();
    return updated?.notifications === 'granted' ? 'granted' : 'denied';
  }

  if (!('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'granted') {
    void subscribeToWebPush();
    return 'granted';
  }
  try {
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      void subscribeToWebPush();
    }
    return perm;
  } catch {
    return 'denied';
  }
}

export function sendBrowserNotification(
  title: string,
  body: string,
  thumbnailUrl?: string,
  targetScreen?: string,
  targetId?: string
): void {
  if (typeof window === 'undefined') return;

  const bridge = getAndroidBridge();
  if (bridge?.showNotification) {
    try {
      bridge.showNotification(title, body, targetScreen || 'home', targetId || '');
      return;
    } catch {
      // fall back to Web Notification API below
    }
  }

  if (!('Notification' in window)) return;
  if (Notification.permission === 'granted') {
    const options: NotificationOptions & { image?: string } = {
      body,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: `prime-study-local-${Date.now()}`,
      ...(thumbnailUrl ? { image: thumbnailUrl } : {}),
      data: {
        targetScreen: targetScreen || 'home',
        targetId: targetId || '',
        url: '/',
      },
    };
    if (navigator.serviceWorker?.controller) {
      navigator.serviceWorker.ready
        .then((reg) => reg.showNotification(title, options))
        .catch(() => {
          try {
            new Notification(title, options);
          } catch {
            // ignore
          }
        });
      return;
    }
    try {
      new Notification(title, options);
    } catch {
      navigator.serviceWorker?.ready
        .then((reg) => reg.showNotification(title, options))
        .catch(() => {});
    }
  }
}
