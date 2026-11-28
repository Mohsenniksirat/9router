import { registerSW } from 'virtual:pwa-register';

export interface PwaStatusState {
  registered: boolean;
  offlineReady: boolean;
  needRefresh: boolean;
}

const PWA_STATUS_EVENT = '9router:pwa-status-changed';

let state: PwaStatusState = {
  registered: false,
  offlineReady: false,
  needRefresh: false,
};

let updateSwFn: ((reloadPage?: boolean) => Promise<void>) | null = null;
let initialized = false;

function emitStatus(): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(PWA_STATUS_EVENT));
  }
}

export function getPwaStatus(): PwaStatusState {
  return { ...state };
}

export function subscribePwaStatus(listener: (next: PwaStatusState) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = () => listener(getPwaStatus());
  window.addEventListener(PWA_STATUS_EVENT, handler);
  return () => window.removeEventListener(PWA_STATUS_EVENT, handler);
}

/**
 * Registers the VitePWA Workbox service worker so the application shell and
 * static assets remain cached and functional offline.
 */
export function initPwaServiceWorker(): void {
  if (initialized || typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return;
  }
  initialized = true;

  // Avoid dev service worker caching stale Vite pre-bundled deps or firing HMR send-before-connect.
  // If an earlier dev session registered a SW, unregister it, purge its caches, and reload once.
  if (import.meta.env.DEV) {
    (async () => {
      try {
        const registrations = await navigator.serviceWorker.getRegistrations();
        let cleaned = false;
        for (const reg of registrations) {
          const ok = await reg.unregister();
          if (ok) cleaned = true;
        }
        if ('caches' in window) {
          const cacheKeys = await window.caches.keys();
          for (const key of cacheKeys) {
            if (
              key.includes('app-static-assets') ||
              key.includes('workbox') ||
              key.includes('vite-pwa')
            ) {
              await window.caches.delete(key);
              cleaned = true;
            }
          }
        }
        if (cleaned && !sessionStorage.getItem('9router_dev_sw_cleaned')) {
          sessionStorage.setItem('9router_dev_sw_cleaned', '1');
          window.location.reload();
        }
      } catch {
        // Ignore SW cleanup errors in restricted environments
      }
    })();
    return;
  }

  try {
    updateSwFn = registerSW({
      immediate: true,
      onRegisteredSW(_swUrl, registration) {
        state = { ...state, registered: Boolean(registration) };
        emitStatus();
      },
      onOfflineReady() {
        state = { ...state, registered: true, offlineReady: true };
        emitStatus();
      },
      onNeedRefresh() {
        state = { ...state, needRefresh: true };
        emitStatus();
      },
      onRegisterError() {
        // Keep app running normally if SW registration is unavailable in a restricted WebView
      },
    });
  } catch {
    // Fallback gracefully if virtual:pwa-register is unavailable
  }
}

export async function applyPwaUpdate(): Promise<void> {
  if (updateSwFn) {
    await updateSwFn(true);
  }
}
