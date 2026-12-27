/**
 * An iPhone keeps the home screen app apart from Safari, so the sign-in does not come along. It does save the address
 * the app opens with, which it reads from the manifest. While someone is signed in on an iPhone, that address carries
 * their company code and email, and for a short time a pass that signs them in once.
 */
export interface IconStart { company: string; email: string; lang: string; pass: string }
const NOTHING: IconStart = { company: '', email: '', lang: '', pass: '' };

export function iconAddress(origin: string, s: IconStart): string {
  const q = new URLSearchParams({ company: s.company, lang: s.lang, ...(s.pass ? { pass: s.pass } : {}) });
  // After the # nothing is sent to the server, so the email stays on the phone
  return `${origin}/?${q}#/login?${new URLSearchParams({ email: s.email })}`;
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

const standalone = () => window.matchMedia?.('(display-mode: standalone)')?.matches === true || (navigator as any).standalone === true;

/** What the icon brought along. Only listened to inside the home screen app, so a link someone sends cannot sign anyone in. */
export const iconStart: IconStart = typeof window !== 'undefined' && standalone() ? readIconAddress(window.location.href) : NOTHING;
if (iconStart.lang) { try { if (!localStorage.getItem('app_lang')) localStorage.setItem('app_lang', iconStart.lang); } catch { /* private mode */ } }
if (iconStart.pass) {
  const clean = new URL(window.location.href);
  clean.searchParams.delete('pass');
  window.history.replaceState(window.history.state, '', clean);
}

let current: IconStart = NOTHING;
let plain: Promise<any> | null = null;
let blob = '';
let turn = 0;

/** Changes what the next icon opens with. `null` goes back to the ordinary icon. */
export async function setIconStart(next: Partial<IconStart> | null): Promise<void> {
  const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
  if (!link) return;
  const mine = ++turn;
  if (!next) {
    current = NOTHING;
    link.href = '/manifest.json';
    return;
  }
  // A pass for another person or company must never stay behind
  const other = (['email', 'company'] as const).some((k) => next[k] !== undefined && next[k] !== current[k]);
  current = { ...current, ...(other ? { pass: '' } : {}), ...next };
  const { origin } = window.location;
  plain ||= fetch('/manifest.json').then((r) => r.json()).catch((err) => { plain = null; throw err; });
  const base = await plain;
  if (mine !== turn) return;
  const full = (path: string) => new URL(path, origin).href;
  const manifest = { ...base, id: full(base.id || '/'), scope: full('/'), start_url: iconAddress(origin, current), icons: base.icons.map((i: any) => ({ ...i, src: full(i.src) })) };
  if (blob) URL.revokeObjectURL(blob);
  blob = URL.createObjectURL(new Blob([JSON.stringify(manifest)], { type: 'application/manifest+json' }));
  link.href = blob;
}
