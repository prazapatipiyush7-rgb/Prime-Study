import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { SecurityShield } from './components/SecurityShield.tsx';
import './index.css';
import { isNativeStandalone } from './lib/localBackend';

if ('serviceWorker' in navigator && !isNativeStandalone()) {
  if (import.meta.env.DEV) {
    (async () => {
      try {
        const regs = await navigator.serviceWorker.getRegistrations();
        let hadStaleDevSw = false;
        for (const reg of regs) {
          const scriptUrl = reg.active?.scriptURL || reg.waiting?.scriptURL || reg.installing?.scriptURL || '';
          if (scriptUrl.includes('dev-sw.js') || scriptUrl.endsWith('/sw.js')) {
            hadStaleDevSw = true;
            await reg.unregister().catch(() => {});
          }
        }
        if (typeof caches !== 'undefined') {
          const keys = await caches.keys();
          await Promise.all(
            keys
              .filter((k) => k.includes('workbox') || k.includes('precache') || k.includes('vite-pwa'))
              .map((k) => caches.delete(k))
          );
        }
        if (hadStaleDevSw && !sessionStorage.getItem('ps_dev_sw_cleaned')) {
          sessionStorage.setItem('ps_dev_sw_cleaned', '1');
          window.location.reload();
          return;
        }
        await navigator.serviceWorker.register('/sw-push.js', { scope: '/' }).catch(() => {});
      } catch {
        // ignore SW errors in dev
      }
    })();
  } else {
    registerSW({
      immediate: true,
      onRegisteredSW(_swUrl, registration) {
        if (registration) {
          window.setInterval(() => {
            registration.update().catch(() => {});
          }, 30 * 60 * 1000);
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
              registration.update().catch(() => {});
            }
          });
        }
      },
      onRegisterError(err) {
        console.warn('Service worker registration error:', err);
      },
    });
  }
}

createRoot(document.getElementById('root')!).render(
  <SecurityShield>
    <App />
  </SecurityShield>
);

