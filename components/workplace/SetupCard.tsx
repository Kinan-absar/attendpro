import React, { useState } from 'react';
import type { User } from '../../types';
import { useInstall } from '../../utils/installApp';
import { useDialog } from '../../utils/DialogContext';
import { teamService } from '../../services/teamService';
import { AppIcon, InstallSheet } from './InstallGuide';
import { alertsState, turnOnPhoneAlerts } from './phoneAlerts';
import { useL } from './ui';

const QUIET_DAYS = 14;
const rested = (key: string) => { try { return Date.now() - Number(localStorage.getItem(key) || 0) > QUIET_DAYS * 86400000; } catch { return true; } };
const rest = (key: string) => { try { localStorage.setItem(key, String(Date.now())); } catch { /* private mode */ } };

/** One card on Home: first the home screen icon, then phone alerts. Gone when both are settled. */
export const SetupCard: React.FC<{ user: User; onRefreshUser?: () => void }> = ({ user, onRefreshUser }) => {
  const { L, isRtl } = useL();
  const { showAlert } = useDialog();
  const { way, oneTap, install } = useInstall();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [, redraw] = useState(0);
  const later = (key: string) => { rest(key); redraw((n) => n + 1); };

  const askIcon = way !== 'done' && rested('tf_icon_later');
  const askAlerts = !askIcon && way !== 'inApp' && way !== 'computer' && alertsState() === 'ask' && rested('tf_alerts_later');
  if (!askIcon && !askAlerts) return open ? <InstallSheet onClose={() => setOpen(false)} /> : null;

  const alerts = async () => {
    setBusy(true);
    try {
      if (await turnOnPhoneAlerts()) { if (user.role !== 'admin') await teamService.setReminders(true, isRtl ? 'ar' : 'en'); onRefreshUser?.(); }
      else later('tf_alerts_later');
    } catch (err) {
      console.warn('Phone alerts:', err);
      await showAlert(L('Alerts could not be turned on. Try again.', 'تعذر تفعيل التنبيهات. حاول مرة أخرى.'), undefined, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-3xl bg-[#ccf3ed] text-[#0d213b] p-5 md:px-8 md:py-6 flex flex-wrap items-center gap-x-6 gap-y-4">
      <div className="flex items-center gap-4 flex-1 min-w-[16rem]">
        {askIcon ? <AppIcon /> : <span className="w-16 h-16 shrink-0 rounded-2xl bg-[#0d213b] text-white grid place-items-center text-2xl"><i className="fa-solid fa-bell" aria-hidden="true" /></span>}
        <div className="min-w-0">
          <h2 className="text-xl font-semibold">{askIcon ? (way === 'computer' ? L('Get TeamFlow on your phone', 'أضف TeamFlow إلى هاتفك') : L('Keep TeamFlow on your home screen', 'أبقِ TeamFlow على شاشتك الرئيسية')) : L('Turn on phone alerts', 'فعّل تنبيهات الهاتف')}</h2>
          <p className="mt-0.5 text-base">{askIcon ? L('Open it from its own icon, like any other app.', 'افتحه من أيقونته مثل أي تطبيق آخر.')
            : user.role === 'admin' ? L('Hear at once when a request needs you.', 'اعرف فوراً عندما ينتظرك طلب.')
            : L('A reminder before your shift, and news about your requests.', 'تذكير قبل دوامك، وجديد طلباتك.')}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {askIcon
          ? <button type="button" className="pill navy !min-h-[3rem] !text-base" onClick={() => (oneTap && way === 'android' ? install() : setOpen(true))}>{way === 'computer' ? L('Show me how', 'أرني كيف') : L('Add to home screen', 'إضافة إلى الشاشة الرئيسية')}</button>
          : <button type="button" className="pill navy !min-h-[3rem] !text-base" disabled={busy} onClick={alerts}>{L('Turn on alerts', 'تفعيل التنبيهات')}</button>}
        <button type="button" className="min-h-[3rem] px-4 font-semibold underline underline-offset-4" onClick={() => later(askIcon ? 'tf_icon_later' : 'tf_alerts_later')}>{L('Not now', 'ليس الآن')}</button>
      </div>
      {open && <InstallSheet onClose={() => setOpen(false)} />}
    </section>
  );
};
