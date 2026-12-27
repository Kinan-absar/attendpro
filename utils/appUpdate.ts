/** Which build is running, and whether a newer one is online. */
declare const __BUILD_TIME__: string;
export const buildTime = typeof __BUILD_TIME__ === 'string' ? __BUILD_TIME__ : '';

/** The app file named in the page. Its name changes with every build. */
export const appFile = (html: string): string => html.match(/<script[^>]+src="[^"]*\/assets\/(index-[\w-]+\.js)"/)?.[1] || '';

export async function newerVersion(): Promise<string> {
  const mine = appFile(document.documentElement.outerHTML);
  if (!mine || navigator.onLine === false) return '';
  // An address the saved copy does not know, so the answer comes from the website itself
  const res = await fetch(`/?fresh=${Date.now()}`, { cache: 'no-store' });
  const live = res.ok ? appFile(await res.text()) : '';
  return live && live !== mine ? live : '';
}
