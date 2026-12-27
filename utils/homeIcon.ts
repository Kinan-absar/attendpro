/**
 * An iPhone keeps the home screen app apart from Safari, so the sign-in does not come along. It does save the address
 * of the page the icon was made from. It reads that once, while the page loads, so the page is loaded again with an
 * address that carries the company code, the email and a pass that signs this person in once.
 */
export interface IconStart { company: string; email: string; lang: string; pass: string }
const NOTHING: IconStart = { company: '', email: '', lang: '', pass: '' };
/** The ordinary manifest without a start address. Safari then uses the address of the page. index.html uses it too. */
const ICON_MANIFEST = '/icon-app.json';
const STEPS = 'tf_icon_steps';
export const ICON_FRESH_MS = 25 * 60_000; // the server allows 30 minutes

export function iconAddress(origin: string, s: IconStart): string {
  const q = new URLSearchParams({ company: s.company, lang: s.lang, ...(s.pass ? { pass: s.pass } : {}) });
  // After the # nothing is sent to the server, so the email stays on the phone
  return `${origin}/?${q}#/${s.email ? `?${new URLSearchParams({ email: s.email })}` : ''}`;
}

export function readIconAddress(href: string): IconStart {
  const url = new URL(href);
  const q = url.searchParams;
  const pass = q.get('pass') || '';
  return {
    company: (q.get('company') || '').toUpperCase().replace(/[^A-Z0-9_-]/g, ''),
    email: new URLSearchParams(url.hash.split('?')[1] || '').get('email') || '',
    lang: q.get('lang') === 'ar' ? 'ar' : q.get('lang') === 'en' ? 'en' : '',
    pass: /^[0-9a-f]{64}$/.test(pass) ? pass : '',
  };
}

const inBrowser = typeof window !== 'undefined';
const standalone = () => window.matchMedia?.('(display-mode: standalone)')?.matches === true || (navigator as any).standalone === true;

/** What the icon brought along. Only listened to inside the home screen app, so a link someone sends cannot sign anyone in. */
export const iconStart: IconStart = inBrowser && standalone() ? readIconAddress(window.location.href) : NOTHING;
if (iconStart.lang) { try { if (!localStorage.getItem('app_lang')) localStorage.setItem('app_lang', iconStart.lang); } catch { /* private mode */ } }
if (iconStart.pass) {
  const clean = new URL(window.location.href);
  clean.searchParams.delete('pass');
  window.history.replaceState(window.history.state, '', clean);
}

const madeAt = () => { try { return Number(sessionStorage.getItem(STEPS)) || 0; } catch { return 0; } };
/** True on the page that was loaded for making the icon. */
export const iconStepsReady = () => inBrowser && madeAt() > 0 && Date.now() - madeAt() < ICON_FRESH_MS && new URLSearchParams(window.location.search).has('company');

/** Loads the page again with everything the icon needs. */
export function loadIconPage(s: IconStart): void {
  try { sessionStorage.setItem(STEPS, String(Date.now())); } catch { /* private mode: the steps are opened again by hand */ }
  const next = new URL(iconAddress(window.location.origin, s));
  next.searchParams.set('t', String(Date.now())); // always a different address, or the browser would not load the page
  window.location.replace(next);
}

/** Without the steps: the company code alone is kept in the address, for people who use Share by themselves. */
export function keepCompanyInAddress(company: string | null, lang = 'en'): void {
  const url = new URL(window.location.href);
  if (company && iconStepsReady()) return;
  const link = document.querySelector(`link[rel="manifest"][href="${ICON_MANIFEST}"]`);
  url.searchParams.delete('pass');
  if (company) {
    url.searchParams.set('company', company);
    url.searchParams.set('lang', lang);
    if (!link) document.head.prepend(Object.assign(document.createElement('link'), { rel: 'manifest', href: ICON_MANIFEST }));
  } else {
    url.searchParams.delete('company');
    url.searchParams.delete('lang');
    link?.remove();
  }
  window.history.replaceState(window.history.state, '', url);
}

/** The steps are closed: the pass must not stay in the address. */
export function leaveIconSteps(): void {
  try { sessionStorage.removeItem(STEPS); } catch { /* private mode */ }
  const url = new URL(window.location.href);
  if (!url.searchParams.has('pass')) return;
  url.searchParams.delete('pass');
  if (url.hash.startsWith('#/?')) url.hash = '#/';
  window.history.replaceState(window.history.state, '', url);
}
