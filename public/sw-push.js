function urlBase64ToUint8ArraySw(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {
      title: 'Prime Study',
      body: event.data ? event.data.text() : 'New update from Prime Study',
    };
  }

  const title = payload.title || 'Prime Study';
  const baseOptions = {
    body: payload.body || '',
    icon: payload.icon || '/pwa-192x192.png',
    badge: payload.badge || '/pwa-192x192.png',
    tag: payload.tag || `prime-study-${Date.now()}`,
    renotify: true,
    vibrate: [180, 90, 180],
    data: payload.data || { url: '/' },
  };
  const withImageOptions = payload.image ? { ...baseOptions, image: payload.image } : baseOptions;

  event.waitUntil(
    self.registration.showNotification(title, withImageOptions).catch(() =>
      self.registration.showNotification(title, baseOptions)
    )
  );
});

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil((async () => {
    try {
      let appServerKey = event.oldSubscription && event.oldSubscription.options
        ? event.oldSubscription.options.applicationServerKey
        : null;
      if (!appServerKey) {
        const keyRes = await fetch('/api/push/vapid-public-key', { cache: 'no-store' });
        if (keyRes.ok) {
          const data = await keyRes.json();
          if (data && data.publicKey) {
            appServerKey = urlBase64ToUint8ArraySw(data.publicKey);
          }
        }
      }
      if (!appServerKey) return;
      const nextSub = await self.registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appServerKey,
      });
      const subJson = nextSub.toJSON();
      if (!subJson.endpoint || !subJson.keys || !subJson.keys.p256dh || !subJson.keys.auth) return;
      await fetch('/api/push/subscribe', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'PRIME-STUDY-APP',
        },
        body: JSON.stringify({
          endpoint: subJson.endpoint,
          keys: subJson.keys,
        }),
      });
    } catch {
      // ignore background subscription refresh errors
    }
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const targetUrl = data.url || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientsArr) => {
      for (const client of clientsArr) {
        if ('focus' in client) {
          client.postMessage({
            type: 'PRIME_STUDY_NOTIFICATION_CLICK',
            data,
          });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
