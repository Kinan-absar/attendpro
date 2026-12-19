import React, { useState, useEffect } from 'react';
import { useLanguage } from '../utils/LanguageContext';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: 'accepted' | 'dismissed';
    platform: string;
  }>;
  prompt(): Promise<void>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);

  useEffect(() => {
    const checkInstalled = () => {
      const standalone =
        window.matchMedia('(display-mode: standalone)').matches ||
        (navigator as any).standalone === true ||
        document.referrer.includes('android-app://');
      setIsInstalled(standalone);
    };
    checkInstalled();

    const mediaQuery = window.matchMedia('(display-mode: standalone)');
    const onMediaChange = (e: MediaQueryListEvent) => setIsInstalled(e.matches);
    mediaQuery.addEventListener?.('change', onMediaChange);

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const onInstalled = () => {
      setDeferredPrompt(null);
      setIsInstalled(true);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);

    return () => {
      mediaQuery.removeEventListener?.('change', onMediaChange);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const installApp = async (): Promise<boolean> => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    canInstall: !isInstalled && deferredPrompt !== null,
    isInstalled,
    installApp,
  };
}

export const PWAInstallButton: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { canInstall, installApp } = usePWAInstall();
  const { language } = useLanguage();

  if (!canInstall) return null;

  const label = language === 'ar' ? 'تثبيت التطبيق' : 'Install App';

  if (compact) {
    return (
      <button
        type="button"
        onClick={installApp}
        title={label}
        className="px-2.5 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-black text-[10px] uppercase tracking-wider flex items-center gap-1.5 transition-all"
      >
        <i className="fa-solid fa-download"></i>
        <span>{label}</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={installApp}
      className="w-full flex items-center gap-4 px-5 py-3 rounded-2xl text-indigo-600 bg-indigo-50 hover:bg-indigo-100 transition-all font-bold mb-2"
    >
      <i className="fa-solid fa-download text-lg"></i>
      <span className="text-[14px] tracking-tight">{label}</span>
    </button>
  );
};

export const OfflineIndicator: React.FC = () => {
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const { language } = useLanguage();

  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  if (!isOffline) return null;

  return (
    <div className="fixed safe-dropdown-top md:top-4 left-1/2 -translate-x-1/2 z-[150] bg-amber-500 text-white px-4 py-2 rounded-full shadow-lg flex items-center gap-2 text-xs font-bold print:hidden animate-badgeIn animate-statusPulse">
      <span className="status-dot-live w-2 h-2 text-white" aria-hidden="true"></span>
      <i className="fa-solid fa-wifi"></i>
      <span>{language === 'ar' ? 'وضع عدم الاتصال' : 'Offline Mode'}</span>
    </div>
  );
};
