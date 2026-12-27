import { useEffect, useState } from 'react';

/** How this device can put TeamFlow on its home screen. */
export type InstallWay = 'done' | 'iphone' | 'android' | 'inApp' | 'computer';

interface InstallPrompt extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }

const ADDED = 'tf_on_home_screen';

/** Kept free of the browser so it can be tested. */
export function installWayFor(o: { ua: string; touchPoints: number; standalone: boolean; added: boolean }): InstallWay {
  if (o.standalone) return 'done';
  // Browsers inside other apps cannot add anything to the home screen
  const inApp = /FBAN|FBAV|Instagram|Snapchat|Twitter|LinkedInApp|TikTok|musical_ly|BytedanceWebview|\bLine\/|; wv\)/i.test(o.ua);
  const iphone = /iPhone|iPad|iPod/.test(o.ua) || (/Macintosh/.test(o.ua) && o.touchPoints > 1);
  const android = /Android/.test(o.ua);
  if (!iphone && !android) return 'computer';
  if (inApp) return 'inApp';
  if (iphone) return 'iphone';
  return o.added ? 'done' : 'android';
}

let waiting: InstallPrompt | null = null;
const watchers = new Set<() => void>();
const tell = () => watchers.forEach((w) => w());
const remember = (on: boolean) => { try { on ? localStorage.setItem(ADDED, '1') : localStorage.removeItem(ADDED); } catch { /* private mode */ } };

// The browser offers this once, soon after the page opens, so it is caught here and kept until someone presses our button
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); waiting = e as InstallPrompt; remember(false); tell(); });
  window.addEventListener('appinstalled', () => { waiting = null; remember(true); tell(); });
}

const standalone = () => window.matchMedia?.('(display-mode: standalone)')?.matches === true || (navigator as any).standalone === true;

export function useInstall() {
  const [, redraw] = useState(0);
  useEffect(() => {
    const w = () => redraw((n) => n + 1);
    watchers.add(w);
    return () => { watchers.delete(w); };
  }, []);
  let added = false;
  try { added = localStorage.getItem(ADDED) === '1'; } catch { /* private mode */ }
  return {
    way: installWayFor({ ua: navigator.userAgent, touchPoints: navigator.maxTouchPoints || 0, standalone: standalone(), added }),
    /** True when one press is enough */
    oneTap: waiting !== null,
    install: async (): Promise<boolean> => {
      const p = waiting;
      if (!p) return false;
      await p.prompt();
      const { outcome } = await p.userChoice;
      waiting = null; // the browser allows each offer to be used once
      if (outcome === 'accepted') remember(true);
      tell();
      return outcome === 'accepted';
    },
  };
}
