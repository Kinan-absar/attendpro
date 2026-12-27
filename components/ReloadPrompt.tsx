import React, { useEffect, useState } from 'react';
// @ts-ignore: virtual module provided by vite-plugin-pwa
import { registerSW } from 'virtual:pwa-register';
import { useLanguage } from '../utils/LanguageContext';
import { newerVersion } from '../utils/appUpdate';

const CHECK_EVERY_MS = 30 * 60_000;
const AWAY_MS = 30_000;
const TRIED = 'tf_updated_to';
let registered = false;

/**
 * Keeps the app up to date, also from a home screen icon that is never closed. A fresh opening already gets the newest
 * version (vite.config.ts). Someone who comes back to an app that stayed open gets it there and then, unless they were
 * in the middle of something: then a small note offers it.
 */
const ReloadPrompt: React.FC = () => {
  const { t, isRtl } = useLanguage();
  const [offlineReady, setOfflineReady] = useState(false);
  const [needRefresh, setNeedRefresh] = useState(false);

  // Saving the app on the device. On a first visit this waits, so it does not slow down signing in.
  useEffect(() => {
    if (registered || !('serviceWorker' in navigator)) return;
    const timer = window.setTimeout(() => {
      registered = true;
      registerSW({
        immediate: true,
        onNeedReload: () => {}, // the check below decides when
        onOfflineReady: () => setOfflineReady(true),
        onRegisterError: (err: unknown) => console.warn('PWA Registration notice:', err),
      });
    }, navigator.serviceWorker.controller ? 0 : 20_000);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    let typed = false;
    let leftAt = 0;
    let checking = false;
    const check = async (cameBack: boolean) => {
      if (checking) return;
      checking = true;
      try {
        const next = await newerVersion();
        if (!next) return;
        void navigator.serviceWorker?.getRegistration?.().then((r) => r?.update()).catch(() => {});
        const busy = typed || document.querySelector('[role="dialog"]') !== null;
        // Each version is loaded by itself once at most
        if (cameBack && !busy && !document.hidden && sessionStorage.getItem(TRIED) !== next) {
          sessionStorage.setItem(TRIED, next);
          window.location.reload();
        } else setNeedRefresh(true);
      } catch (err) {
        console.warn('Update check failed (non-fatal):', err);
      } finally {
        checking = false;
      }
    };
    const onInput = () => { typed = true; };
    const onPage = () => { typed = false; };
    const onVisible = () => {
      if (document.hidden) leftAt = Date.now();
      else if (leftAt && Date.now() - leftAt > AWAY_MS) void check(true);
    };
    document.addEventListener('input', onInput, true);
    window.addEventListener('hashchange', onPage);
    document.addEventListener('visibilitychange', onVisible);
    const first = window.setTimeout(() => void check(false), 30_000);
    const timer = window.setInterval(() => { if (!document.hidden) void check(false); }, CHECK_EVERY_MS);
    return () => {
      document.removeEventListener('input', onInput, true);
      window.removeEventListener('hashchange', onPage);
      document.removeEventListener('visibilitychange', onVisible);
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, []);

  const close = () => {
    setOfflineReady(false);
    setNeedRefresh(false);
  };

  if (!offlineReady && !needRefresh) return null;

  return (
    <div dir={isRtl ? 'rtl' : 'ltr'} className="fixed safe-toast-bottom start-4 end-4 md:start-auto md:end-8 md:bottom-8 z-[2000] animate-fadeIn no-print">
      <div className="bg-slate-900 text-white p-5 rounded-3xl shadow-2xl border border-white/10 flex items-center justify-between gap-4 max-w-md">
        <div className="flex items-center gap-4 min-w-0">
          <div className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${needRefresh ? 'bg-brand animate-pulse' : 'bg-emerald-500'}`}>
            <i className={`fa-solid ${needRefresh ? 'fa-cloud-arrow-down' : 'fa-check'} text-sm`}></i>
          </div>
          <div className="text-start min-w-0">
            <p className="text-xs font-semibold leading-none mb-1">
              {needRefresh ? t('updateAvailableTitle') : t('appReadyTitle')}
            </p>
            <p className="text-2xs font-medium text-slate-400">
              {needRefresh ? t('updateAvailableDesc') : t('appReadyDesc')}
            </p>
          </div>
        </div>
        
        <div className="flex gap-2 shrink-0">
          {needRefresh && (
            <button
              onClick={() => window.location.reload()}
              className="px-4 py-2 bg-brand hover:bg-brand-hover text-white rounded-xl text-2xs font-semibold transition shadow-lg active:scale-95"
            >
              {t('updateNowBtn')}
            </button>
          )}
          <button
            onClick={close}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-2xs font-semibold transition"
          >
            {t('dismissBtn')}
          </button>
        </div>
      </div>
    </div>
  );
};

export default ReloadPrompt;
