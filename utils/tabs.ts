/** All tabs of a browser share one sign-in, so the newest sign-in tells the older tabs to close. */
const line = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('teamflow-signed-in');

export const tellOtherTabs = (userId: string) => line?.postMessage(userId);

export function onSignInElsewhere(heard: (userId: string) => void): () => void {
  const listen = (e: MessageEvent) => { if (typeof e.data === 'string') heard(e.data); };
  line?.addEventListener('message', listen);
  return () => line?.removeEventListener('message', listen);
}
