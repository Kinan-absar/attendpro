/** The code inside a "sign in with your phone" QR. Used by the computer, the phone and the server. */
export const CODE_SECONDS = 60;

const BROWSERS: Record<string, string> = { c: 'Chrome', s: 'Safari', f: 'Firefox', e: 'Edge', o: 'Opera' };
const SYSTEMS: Record<string, string> = { w: 'Windows', m: 'Mac', l: 'Linux', a: 'Android', i: 'iPhone / iPad', b: 'Chromebook' };

/** 22 characters of fingerprint, 6 of time, 2 for the computer, 2 for the country, 16 of signature. */
export function readCode(code: unknown) {
  const m = String(code || '').match(/^([\w-]{22})([0-9a-z]{6})([a-z])([a-z])([A-Z]{2})([\w-]{16})$/);
  if (!m) return null;
  return {
    id: m[1], until: parseInt(m[2], 36) * 1000, signature: m[6], body: String(code).slice(0, 32),
    browser: BROWSERS[m[3]] || '', system: SYSTEMS[m[4]] || '', country: m[5] === 'XX' ? '' : m[5],
  };
}

export const codeLink = (origin: string, code: string) => `${origin}/#/q/${code}`;

/** Takes a scanned text and returns the code, only when it is a link of this very website. */
export function codeFromLink(text: string, origin: string): string | null {
  if (!text.startsWith(`${origin}/#/q/`)) return null;
  const code = text.slice(origin.length + 5);
  return readCode(code) ? code : null;
}

/** The computer's own secret, and the fingerprint that may be shown. */
export async function newDeviceKey(): Promise<{ key: string; id: string }> {
  const key = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)));
  return { key, id: btoa(String.fromCharCode(...hash)).replace(/\+/g, '-').replace(/\//g, '_').slice(0, 22) };
}
