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

export interface PushStatusResult {
  supported: boolean;
  permission: NotificationPermission | 'unsupported';
  subscribed: boolean;
  serverPushConfigured: boolean;
}

export async function getOptionalPushStatus(serverVapidPublicKey?: string | null): Promise<PushStatusResult> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return {
      supported: false,
      permission: 'unsupported',
      subscribed: false,
      serverPushConfigured: Boolean(serverVapidPublicKey),
    };
  }

  let subscribed = false;
  if ('serviceWorker' in navigator && 'PushManager' in window && serverVapidPublicKey) {
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      subscribed = Boolean(sub);
    } catch {
      subscribed = false;
    }
  }

  return {
    supported: true,
    permission: Notification.permission,
    subscribed,
    serverPushConfigured: Boolean(serverVapidPublicKey),
  };
}

export async function enableOptionalPush(vapidPublicKey?: string | null): Promise<{
  permission: NotificationPermission;
  subscribedToWebPush: boolean;
}> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    throw new Error('Browser notifications are not supported in this browser.');
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return { permission, subscribedToWebPush: false };
  }

  if (vapidPublicKey && 'serviceWorker' in navigator && 'PushManager' in window) {
    try {
      const reg = await navigator.serviceWorker.ready;
      let subscription = await reg.pushManager.getSubscription();
      if (!subscription) {
        subscription = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidPublicKey) as BufferSource,
        });
      }
      const json = subscription.toJSON();
      const endpoint = json.endpoint || subscription.endpoint;
      const p256dh = json.keys?.p256dh || '';
      const auth = json.keys?.auth || '';
      if (endpoint && p256dh && auth) {
        await dataService.savePushSubscription({ endpoint, p256dh, auth });
        return { permission, subscribedToWebPush: true };
      }
    } catch (err) {
      console.warn('[Optional Push] Web Push subscription skipped, keeping local browser alerts:', err);
    }
  }

  return { permission, subscribedToWebPush: false };
}

export async function disableOptionalPush(): Promise<void> {
  if (typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window) {
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await sub.unsubscribe();
      }
    } catch (err) {
      console.warn('[Optional Push] Failed unsubscribing PushManager:', err);
    }
  }
  await dataService.deleteOwnPushSubscriptions();
}
