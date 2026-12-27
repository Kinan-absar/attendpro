import { dataService } from '../../services/dataService';
import { enableOptionalPush } from '../../utils/pushClient';

/** Asks this phone or computer for alerts. False when the person or device refuses. */
export async function turnOnPhoneAlerts(): Promise<boolean> {
  const res = await enableOptionalPush(async () => (await dataService.getNotificationCapabilities())?.vapidPublicKey || null);
  if (res.permission !== 'granted') return false;
  localStorage.setItem('attendancepro_optional_push', 'enabled');
  return true;
}
