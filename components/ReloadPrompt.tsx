
import React, { useEffect, useRef } from 'react';
// @ts-ignore: virtual module provided by vite-plugin-pwa
import { useRegisterSW } from 'virtual:pwa-register/react';
import { useLanguage } from '../utils/LanguageContext';

const SW_UPDATE_INTERVAL_MS = 60 * 60 * 1000;
const SW_VISIBILITY_COOLDOWN_MS = 60 * 1000;

const ReloadPrompt: React.FC = () => {
  const { t, isRtl } = useLanguage();
  const updateIntervalRef = useRef<number | null>(null);
  const lastUpdateCheckRef = useRef<number>(0);

  const runSafeUpdate = (reg?: ServiceWorkerRegistration | null) => {
    if (!reg || typeof reg.update !== 'function') return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    lastUpdateCheckRef.current = Date.now();
    reg.update().catch((err) => {
      console.warn('SW update check failed (non-fatal):', err);
    });
  };

  const {
    offlineReady: [offlineReady, setOfflineReady],
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegistered(r) {
      if (!r) return;
      if (updateIntervalRef.current !== null) {
        window.clearInterval(updateIntervalRef.current);
      }
      lastUpdateCheckRef.current = Date.now();
      // Check for updates every hour while the app is running
      updateIntervalRef.current = window.setInterval(() => {
        runSafeUpdate(r);
      }, SW_UPDATE_INTERVAL_MS);
    },
    onRegisterError(error) {
      // Common in sandboxes (origin mismatch or transient restart) - safe to ignore for local/prod
      console.warn('PWA Registration notice:', error);
    },
  });

  useEffect(() => {
    return () => {
      if (updateIntervalRef.current !== null) {
        window.clearInterval(updateIntervalRef.current);
        updateIntervalRef.current = null;
      }
    };
  }, []);

  const close = () => {
    setOfflineReady(false);
    setNeedRefresh(false);
  };

  // iOS Reliability Fix: Force a service worker update check whenever the user
  // opens the app from their home screen (re-entry).
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (Date.now() - lastUpdateCheckRef.current < SW_VISIBILITY_COOLDOWN_MS) return;
      try {
        if (navigator.serviceWorker && typeof navigator.serviceWorker.getRegistration === 'function') {
          navigator.serviceWorker.getRegistration()
            .then((reg) => {
              runSafeUpdate(reg);
            })
            .catch((err) => {
              console.warn('SW getRegistration failed (non-fatal):', err);
            });
        }
      } catch (e) {
        console.warn('SW registration access blocked (non-fatal):', e);
      }
    };
    window.addEventListener('visibilitychange', handleVisibility);
    return () => window.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  if (!offlineReady && !needRefresh) return null;

  return (
    <div dir={isRtl ? 'rtl' : 'ltr'} className="fixed safe-toast-bottom start-4 end-4 md:start-auto md:end-8 md:bottom-8 z-[2000] animate-fadeIn no-print">
      <div className="bg-slate-900 text-white p-5 rounded-[2rem] shadow-2xl border border-white/10 flex items-center justify-between gap-4 max-w-md">
        <div className="flex items-center gap-4 min-w-0">
          <div className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${needRefresh ? 'bg-indigo-500 animate-pulse' : 'bg-emerald-500'}`}>
            <i className={`fa-solid ${needRefresh ? 'fa-cloud-arrow-down' : 'fa-check'} text-sm`}></i>
          </div>
          <div className="text-start min-w-0">
            <p className="text-xs font-black uppercase tracking-widest leading-none mb-1">
              {needRefresh ? t('updateAvailableTitle') : t('appReadyTitle')}
            </p>
            <p className="text-[10px] font-medium text-slate-400">
              {needRefresh ? t('updateAvailableDesc') : t('appReadyDesc')}
            </p>
          </div>
        </div>
        
        <div className="flex gap-2 shrink-0">
          {needRefresh && (
            <button
              onClick={() => updateServiceWorker(true)}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-[10px] font-black uppercase tracking-widest transition-all shadow-lg active:scale-95"
            >
              {t('updateNowBtn')}
            </button>
          )}
          <button
            onClick={close}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-[10px] font-black uppercase tracking-widest transition-all"
          >
            {t('dismissBtn')}
          </button>
        </div>
      </div>
    </div>
  );
};

export default ReloadPrompt;
