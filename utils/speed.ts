/** How long the last sign-in took on this device, step by step. Stays on the device; the admin can read it in the picture menu. */
const KEY = 'tf_sign_in_time';
export function stopwatch() {
  const parts: string[] = [];
  const start = performance.now();
  let last = start;
  return {
    step(name: string) { const now = performance.now(); parts.push(`${name} ${((now - last) / 1000).toFixed(1)}`); last = now; },
    save() { try { localStorage.setItem(KEY, `${((last - start) / 1000).toFixed(1)} s (${parts.join(', ')})`); } catch { /* private mode */ } },
  };
}
export const lastSignIn = () => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } };
