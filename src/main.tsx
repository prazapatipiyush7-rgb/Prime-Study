import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { SecurityShield } from './components/SecurityShield.tsx';
import './index.css';
import { isNativeStandalone } from './lib/localBackend';

if ('serviceWorker' in navigator && !isNativeStandalone()) {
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

createRoot(document.getElementById('root')!).render(
  <SecurityShield>
    <App />
  </SecurityShield>
);

