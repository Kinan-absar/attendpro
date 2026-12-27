import { dataService } from '../../services/dataService';
import { enableOptionalPush, isIosSafariNotStandalone } from '../../utils/pushClient';

/** Asks this phone or computer for alerts. False when the person or device refuses. */
export async function turnOnPhoneAlerts(): Promise<boolean> {
  const res = await enableOptionalPush(async () => (await dataService.getNotificationCapabilities())?.vapidPublicKey || null);
  if (res.permission !== 'granted') return false;
  localStorage.setItem('attendancepro_optional_push', 'enabled');
  return true;
}

/** 'ask' when this device has not been asked yet, 'install' when an iPhone needs the home screen icon first. */
export function alertsState(): 'on' | 'ask' | 'blocked' | 'install' | 'none' {
  if (isIosSafariNotStandalone()) return 'install';
  if (typeof window === 'undefined' || !('Notification' in window)) return 'none';
  return Notification.permission === 'granted' ? 'on' : Notification.permission === 'denied' ? 'blocked' : 'ask';
}
