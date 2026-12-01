import { dataService } from '../services/dataService';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function applicationServerKeysMatch(
  existingKey: ArrayBuffer | null | undefined,
  vapidPublicKey: string
): boolean {
  if (!existingKey) return true;
  try {
    const expected = urlBase64ToUint8Array(vapidPublicKey);
    const actual = new Uint8Array(existingKey);
    if (expected.length !== actual.length) return false;
    for (let i = 0; i < expected.length; i++) {
      if (expected[i] !== actual[i]) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function extractSubscriptionKeys(
  subscription: PushSubscription | null
): { endpoint: string; p256dh: string; auth: string } | null {
  if (!subscription) return null;
  const json = subscription.toJSON();
  const endpoint = json.endpoint || subscription.endpoint || '';
  const p256dh = json.keys?.p256dh || '';
  const auth = json.keys?.auth || '';
  if (!endpoint || !p256dh || !auth) return null;
  return { endpoint, p256dh, auth };
}

async function getReadyServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }

  try {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing && (existing.active || existing.waiting || existing.installing)) {
      const readyOrTimeout = await Promise.race<ServiceWorkerRegistration | null>([
        navigator.serviceWorker.ready,
        new Promise<ServiceWorkerRegistration | null>((resolve) =>
          setTimeout(() => resolve(existing), 4000)
        ),
      ]);
      return readyOrTimeout || existing;
    }

    return await Promise.race<ServiceWorkerRegistration | null>([
      navigator.serviceWorker.ready,
      new Promise<ServiceWorkerRegistration | null>((resolve) =>
        setTimeout(() => resolve(null), 5000)
      ),
    ]);
  } catch {
    return null;
  }
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)')?.matches === true ||
    (navigator as any).standalone === true
  );
}

export function isIosSafariNotStandalone(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIos =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!isIos) return false;
  return !isStandalonePwa();
}

export function isEmbeddedIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export interface PushStatusResult {
  supported: boolean;
  pushApiSupported: boolean;
  iosNeedsInstall: boolean;
  inIframe: boolean;
  permission: NotificationPermission | 'unsupported';
  subscribed: boolean;
  serverPushConfigured: boolean;
}

export async function getOptionalPushStatus(
  serverVapidPublicKey?: string | null
): Promise<PushStatusResult> {
  const iosNeedsInstall = isIosSafariNotStandalone();
  const inIframe = isEmbeddedIframe();
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return {
      supported: false,
      pushApiSupported: false,
      iosNeedsInstall,
      inIframe,
      permission: 'unsupported',
      subscribed: false,
      serverPushConfigured: Boolean(serverVapidPublicKey),
    };
  }

  const pushApiSupported =
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window;

  let subscribed = false;
  if (pushApiSupported) {
    try {
      const reg = await getReadyServiceWorkerRegistration();
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      const keys = extractSubscriptionKeys(sub);
      if (keys) {
        subscribed = serverVapidPublicKey
          ? applicationServerKeysMatch(sub?.options?.applicationServerKey, serverVapidPublicKey)
          : true;
      }
    } catch {
      subscribed = false;
    }
  }

  return {
    supported: true,
    pushApiSupported,
    iosNeedsInstall,
    inIframe,
    permission: Notification.permission,
    subscribed,
    serverPushConfigured: Boolean(serverVapidPublicKey),
  };
}

export async function hasActivePushSubscription(): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    typeof navigator === 'undefined' ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window)
  ) {
    return false;
  }
  try {
    const reg = await getReadyServiceWorkerRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    return Boolean(extractSubscriptionKeys(sub));
  } catch {
    return false;
  }
}

export async function getCurrentPushSubscriptionKeys(): Promise<{
  endpoint: string;
  p256dh: string;
  auth: string;
} | null> {
  if (
    typeof window === 'undefined' ||
    typeof navigator === 'undefined' ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window)
  ) {
    return null;
  }
  try {
    const reg = await getReadyServiceWorkerRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    return extractSubscriptionKeys(sub);
  } catch {
    return null;
  }
}

async function ensureAndPersistSubscription(
  vapidPublicKey: string
): Promise<{ endpoint: string; p256dh: string; auth: string }> {
  if (!vapidPublicKey) {
    throw new Error('Server push configuration is unavailable right now.');
  }
  if (isIosSafariNotStandalone()) {
    throw new Error('On iPhone/iPad, tap Share -> Add to Home Screen and open the installed app to enable background push notifications.');
  }
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    throw new Error('Background push notifications require Service Worker and Push API support.');
  }

  const reg = await getReadyServiceWorkerRegistration();
  if (!reg) {
    throw new Error('Service Worker is not ready yet. Reload the app once and try again.');
  }

  let subscription = await reg.pushManager.getSubscription();
  if (
    subscription &&
    !applicationServerKeysMatch(subscription.options?.applicationServerKey, vapidPublicKey)
  ) {
    await subscription.unsubscribe().catch(() => {});
    subscription = null;
  }

  if (!subscription) {
    subscription = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidPublicKey) as BufferSource,
    });
  }

  const keys = extractSubscriptionKeys(subscription);
  if (!keys) {
    throw new Error('Browser created an incomplete push subscription.');
  }

  await dataService.savePushSubscription(keys);
  return keys;
}

export async function enableOptionalPush(
  vapidPublicKeyOrLoader?: string | null | (() => Promise<string | null>)
): Promise<{
  permission: NotificationPermission;
  subscribedToWebPush: boolean;
  subscription?: { endpoint: string; p256dh: string; auth: string };
  pushError?: string;
}> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    if (isIosSafariNotStandalone()) {
      throw new Error('On iPhone/iPad, add TeamFlow to your Home Screen first to enable background push notifications.');
    }
    throw new Error('Browser notifications are not supported in this browser.');
  }

  // Call requestPermission immediately on user click/tap so iOS WebKit preserves user-gesture activation
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return { permission, subscribedToWebPush: false };
  }

  let vapidPublicKey: string | null = null;
  try {
    vapidPublicKey =
      typeof vapidPublicKeyOrLoader === 'function'
        ? await vapidPublicKeyOrLoader()
        : (vapidPublicKeyOrLoader ?? null);
  } catch (err: any) {
    return {
      permission,
      subscribedToWebPush: false,
      pushError: err?.message || 'Could not reach server push configuration.',
    };
  }

  if (!vapidPublicKey) {
    return {
      permission,
      subscribedToWebPush: false,
      pushError: 'Server push key is unavailable right now.',
    };
  }

  try {
    const keys = await ensureAndPersistSubscription(vapidPublicKey);
    return { permission, subscribedToWebPush: true, subscription: keys };
  } catch (err: any) {
    return {
      permission,
      subscribedToWebPush: false,
      pushError: err?.message || 'Failed registering background push subscription.',
    };
  }
}

export async function syncExistingPushSubscription(
  vapidPublicKey?: string | null
): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    !('Notification' in window) ||
    Notification.permission !== 'granted' ||
    !vapidPublicKey ||
    isIosSafariNotStandalone() ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window)
  ) {
    return false;
  }

  try {
    await ensureAndPersistSubscription(vapidPublicKey);
    return true;
  } catch (err) {
    console.warn('[Push Sync] Could not refresh push subscription:', err);
    return false;
  }
}

export async function disableOptionalPush(): Promise<void> {
  if (typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window) {
    try {
      const reg = await getReadyServiceWorkerRegistration();
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (sub) {
        await sub.unsubscribe();
      }
    } catch (err) {
      console.warn('[Optional Push] Failed unsubscribing PushManager:', err);
    }
  }
  await dataService.deleteOwnPushSubscriptions();
}
