import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as ReactRouterDOM from 'react-router-dom';
import type { User } from '../../types';
import { teamService } from '../../services/teamService';
import { useInstall } from '../../utils/installApp';
import { css, skyAt } from '../world/sky';
import { AppIcon, InstallGuide } from './InstallGuide';
import { alertsState, turnOnPhoneAlerts } from './phoneAlerts';
import { useL } from './ui';

const { useNavigate } = ReactRouterDOM as any;
const AGAIN = 'tf-show-tour';

/** Lets the help panel start the tour again. */
export const showTourAgain = () => window.dispatchEvent(new Event(AGAIN));

const seenKey = (uid: string) => `tf_tour_done_${uid}`;
const seen = (user: User) => { try { return Boolean(user.tourDone) || localStorage.getItem(seenKey(user.id)) === '1'; } catch { return Boolean(user.tourDone); } };

/** The part of the page a step points at. Phones and computers have different menus, so take the one on screen. */
const find = (at: string) => [...document.querySelectorAll<HTMLElement>(`[data-tour="${at}"]`)].find((el) => el.getClientRects().length > 0);

type Box = { top: number; left: number; width: number; height: number };
interface Step { id: string; at?: string; title: string; text: string; extra?: React.ReactNode }

const AlertsStep: React.FC<{ user: User; onRefreshUser: () => void }> = ({ user, onRefreshUser }) => {
  const { L, isRtl } = useL();
  const [state, setState] = useState(alertsState);
  const [on, setOn] = useState(Boolean(user.remindersOn) && alertsState() === 'on');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const turnOn = async () => {
    setBusy(true);
    setFailed(false);
    try {
      if (await turnOnPhoneAlerts()) {
        await teamService.setReminders(true, isRtl ? 'ar' : 'en');
        setOn(true);
        onRefreshUser();
      }
    } catch (err) {
      console.warn('Phone alerts:', err);
      setFailed(true);
    } finally {
      setState(alertsState());
      setBusy(false);
    }
  };
  if (on) return <p role="status" className="font-semibold text-base">{L('Alerts are on. You can switch reminders off under Me.', 'التنبيهات مفعّلة. يمكنك إيقاف التذكيرات من "حسابي".')}</p>;
  if (state === 'install') return <p className="text-base leading-relaxed">{L('On iPhone this works once TeamFlow is on your home screen. Open it from the icon and we will ask you there.', 'على iPhone يعمل هذا بعد إضافة TeamFlow إلى شاشتك الرئيسية. افتحه من الأيقونة وسنسألك هناك.')}</p>;
  if (state === 'none') return <p className="text-base leading-relaxed">{L('This browser cannot show alerts. Open TeamFlow in Chrome or Safari to use them.', 'لا يعرض هذا المتصفح التنبيهات. افتح TeamFlow في Chrome أو Safari لاستخدامها.')}</p>;
  if (state === 'blocked') return <p className="text-base leading-relaxed">{L('Alerts are blocked on this device. Allow notifications for TeamFlow in its settings, then turn them on under Me.', 'التنبيهات محظورة على هذا الجهاز. اسمح بإشعارات TeamFlow من إعداداته ثم فعّلها من "حسابي".')}</p>;
  return (
    <>
      <button type="button" className="pill teal !min-h-[3rem] !text-base" disabled={busy} onClick={turnOn}>{L('Turn on alerts', 'تفعيل التنبيهات')}</button>
      {failed && <p role="alert" className="mt-3 text-base text-rose-800">{L('Alerts could not be turned on. You can try again later under Me.', 'تعذر تفعيل التنبيهات. يمكنك المحاولة لاحقاً من "حسابي".')}</p>}
    </>
  );
};

/** A look around for each employee, the first time they open their account. */
export const WelcomeTour: React.FC<{ user: User; onRefreshUser: () => void }> = ({ user, onRefreshUser }) => {
  const { L, dir, isRtl } = useL();
  const navigate = useNavigate();
  const { way } = useInstall();
  const [open, setOpen] = useState(() => !seen(user));
  const [n, setN] = useState(0);
  // Decided when the tour opens, so a step never vanishes while someone is on it
  const [askIcon, setAskIcon] = useState(way !== 'done');
  const [box, setBox] = useState<Box | null>(null);
  const card = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const again = () => { setN(0); setAskIcon(way !== 'done'); setOpen(true); };
    window.addEventListener(AGAIN, again);
    return () => window.removeEventListener(AGAIN, again);
  }, [way]);

  // Making the icon loads the page again, so the tour is saved as done first
  const endForIcon = useCallback(async () => {
    try { localStorage.setItem(seenKey(user.id), '1'); } catch { /* private mode */ }
    if (!user.tourDone) await teamService.finishTour();
  }, [user.id, user.tourDone]);

  const first = (user.name || '').trim().split(/\s+/)[0];
  const steps = useMemo<Step[]>(() => [
    { id: 'hello', title: first ? L(`Welcome, ${first}`, `أهلاً ${first}`) : L('Welcome', 'أهلاً بك'), text: L('This is where you clock in, see your shifts and ask for leave. Let us show you around. It takes a minute.', 'هنا تسجل حضورك وترى وردياتك وتطلب إجازاتك. دعنا نعرّفك على المكان، ولن يستغرق ذلك أكثر من دقيقة.') },
    { id: 'clock', at: 'clock', title: L('Clock in here', 'سجّل حضورك من هنا'), text: L('Press when you arrive, and again when you leave. Allow location when your phone asks, so TeamFlow knows you are at work.', 'اضغط عند وصولك، ومرة أخرى عند مغادرتك. اسمح بالموقع عندما يسألك الهاتف ليعرف TeamFlow أنك في مكان العمل.') },
    { id: 'shifts', at: 'space-rota', title: L('Your shifts', 'وردياتك'), text: L('See your week, offer a shift to a colleague, or take an extra one.', 'شاهد أسبوعك، أو اعرض وردية على زميل، أو خذ وردية إضافية.') },
    { id: 'requests', at: 'space-requests', title: L('Ask for something', 'اطلب ما تحتاجه'), text: L('Send a request for leave, a letter or anything you need for work. The answer appears in the same place.', 'أرسل طلب إجازة أو خطاب أو أي شيء تحتاجه للعمل، ويظهر الرد في المكان نفسه.') },
    { id: 'me', at: 'space-me', title: L('Your pay and leave', 'راتبك وإجازاتك'), text: L('Payslips, leave days left and your past times are here. Forgot to clock out? Press Fix next to that day.', 'هنا قسائم راتبك وأيام إجازتك المتبقية وأوقاتك السابقة. نسيت تسجيل الانصراف؟ اضغط "تصحيح" بجانب ذلك اليوم.') },
    { id: 'help', at: 'help', title: L('Stuck? Press here', 'احتجت مساعدة؟ اضغط هنا'), text: L('Type what you want to do and get the steps. You can also see this tour again from here.', 'اكتب ما تريد فعله لتظهر لك الخطوات. ويمكنك مشاهدة هذه الجولة مرة أخرى من هنا.') },
    ...(askIcon ? [{ id: 'icon', title: way === 'computer' ? L('Take it with you', 'خذه معك') : L('Add the icon to your phone', 'أضف الأيقونة إلى هاتفك'), text: L('TeamFlow then opens like any other app. There is no store and nothing to download.', 'بعدها يفتح TeamFlow مثل أي تطبيق آخر، دون متجر ودون تنزيل.'), extra: <InstallGuide before={endForIcon} /> }] : []),
    { id: 'alerts', title: L('Never miss a shift', 'لا تفوّت أي وردية'), text: L('Get a reminder before your shift, one if you forget to clock out, and news about your requests.', 'يصلك تذكير قبل دوامك، وآخر إذا نسيت تسجيل الانصراف، وجديد طلباتك.'), extra: <AlertsStep user={user} onRefreshUser={onRefreshUser} /> },
  ], [first, isRtl, askIcon, way, user, onRefreshUser]);
  const at = Math.min(n, steps.length - 1);
  const step = steps[at];
  const last = at === steps.length - 1;

  const finish = useCallback(() => {
    setOpen(false);
    try { localStorage.setItem(seenKey(user.id), '1'); } catch { /* private mode */ }
    // Saved on the account too, so it does not come back on another phone
    if (!user.tourDone) teamService.finishTour().then(onRefreshUser).catch((err) => console.warn('Tour:', err));
  }, [user.id, user.tourDone, onRefreshUser]);

  useEffect(() => { if (open) navigate('/'); }, [open]);

  // Follow the button the step points at, also when the page is still loading or the phone turns
  useLayoutEffect(() => {
    if (!open) return;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let scrolled = false;
    const look = () => {
      const el = step.at ? find(step.at) : undefined;
      if (!el) { setBox(null); return; }
      if (!scrolled) { scrolled = true; el.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' }); }
      const r = el.getBoundingClientRect();
      setBox((b) => (b && b.top === r.top && b.left === r.left && b.width === r.width && b.height === r.height ? b : { top: r.top, left: r.left, width: r.width, height: r.height }));
    };
    look();
    const timer = setInterval(look, 120);
    window.addEventListener('resize', look);
    return () => { clearInterval(timer); window.removeEventListener('resize', look); };
  }, [open, step.id, step.at]);

  useEffect(() => { if (open) card.current?.focus({ preventScroll: true }); }, [open, at]);
  useEffect(() => {
    if (!open) return;
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const key = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') { finish(); return; }
      if (ev.key !== 'Tab' || !card.current) return;
      const stops = card.current.querySelectorAll<HTMLElement>('button:not([disabled])');
      const a = stops[0], z = stops[stops.length - 1], now = document.activeElement;
      if (ev.shiftKey && (now === a || now === card.current)) { ev.preventDefault(); z?.focus(); }
      else if (!ev.shiftKey && now === z) { ev.preventDefault(); a?.focus(); }
    };
    document.addEventListener('keydown', key);
    return () => { document.body.style.overflow = before; document.removeEventListener('keydown', key); };
  }, [open, finish]);

  if (!open) return null;

  // The tour runs from sunrise to sunset: the sun in the card shows how far along you are
  const along = at / (steps.length - 1);
  const sky = skyAt(6.2 + along * 12);
  const vw = window.innerWidth, vh = window.innerHeight, wide = vw >= 640;
  // A phone on its side has no room beside the button, so the card takes the middle instead
  const room = box ? Math.max(box.top, vh - box.top - box.height) - 38 : vh;
  const spot = room >= 200 ? box : null;
  const below = spot ? vh - spot.top - spot.height > spot.top : false;
  const place: React.CSSProperties = !spot
    ? { insetInline: 0, marginInline: 'auto', top: '50%', transform: 'translateY(-50%)', maxHeight: 'calc(100dvh - 2rem)' }
    : {
        left: wide ? Math.min(Math.max(16, spot.left + spot.width / 2 - 208), vw - 432) : 16,
        ...(below ? { top: spot.top + spot.height + 22, maxHeight: vh - spot.top - spot.height - 38 } : { bottom: vh - spot.top + 22, maxHeight: spot.top - 38 }),
      };

  return createPortal(
    <div className="fixed inset-0 z-[235] print:hidden" dir={dir}>
      {spot
        ? <div aria-hidden="true" className="absolute rounded-[1.6rem] ring-4 ring-[#ffb52e] transition-all duration-300 motion-reduce:transition-none" style={{ top: spot.top - 8, left: spot.left - 8, width: spot.width + 16, height: spot.height + 16, boxShadow: '0 0 0 4px #ffb52e, 0 0 0 200vmax rgb(13 33 59 / .78)' }} />
        : <div aria-hidden="true" className="absolute inset-0 bg-[#0d213b]/80" />}
      <div ref={card} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-text"
        className="absolute w-[calc(100%-2rem)] sm:w-[26rem] rounded-3xl bg-white text-[#0d213b] text-start overflow-hidden flex flex-col outline-none shadow-2xl" style={{ ...place, outline: 'none' }}>
        <div aria-hidden="true" className={`relative shrink-0 overflow-hidden ${room < 270 || vh < 480 ? 'hidden' : step.id === 'hello' ? 'h-32' : 'h-14'}`} style={{ background: sky.gradient }}>
          <span className="absolute w-9 h-9 rounded-full transition-all duration-500 motion-reduce:transition-none" style={{ insetInlineStart: `calc(${8 + along * 84}% - 1.125rem)`, top: `${58 - Math.sin(along * Math.PI) * 40}%`, background: css(sky.sun), boxShadow: `0 0 2.5rem .75rem ${css(sky.sun)}` }} />
          {step.id === 'hello' && <AppIcon className="absolute w-16 h-16 bottom-5 inset-x-0 mx-auto" />}
        </div>
        <div className="px-6 pt-6 pb-1 overflow-y-auto overscroll-contain min-h-0">
          <h2 id="tour-title" className="disp text-2xl sm:text-3xl">{step.title}</h2>
          <p id="tour-text" className="mt-2 text-base leading-relaxed">{step.text}</p>
          {step.extra && <div className="mt-5">{step.extra}</div>}
        </div>
        <div className="shrink-0 px-6 pt-4 pb-5 flex items-center justify-between gap-3">
            {at === 0 || last
              ? <span>{at === 0 && <button type="button" onClick={finish} className="min-h-[2.75rem] font-semibold underline underline-offset-4">{L('Skip', 'تخطي')}</button>}{last && <button type="button" onClick={() => setN(at - 1)} className="min-h-[2.75rem] font-semibold underline underline-offset-4">{L('Back', 'السابق')}</button>}</span>
              : <span className="flex gap-5">
                  <button type="button" onClick={() => setN(at - 1)} className="min-h-[2.75rem] font-semibold underline underline-offset-4">{L('Back', 'السابق')}</button>
                  <button type="button" onClick={finish} className="min-h-[2.75rem] text-slate-600">{L('Skip', 'تخطي')}</button>
                </span>}
            <button type="button" onClick={() => (last ? finish() : setN(at + 1))} className="pill !min-h-[3rem] !px-6">{at === 0 ? L('Show me', 'ابدأ الجولة') : last ? L('Start using TeamFlow', 'ابدأ الاستخدام') : L('Next', 'التالي')}</button>
          </div>
      </div>
    </div>,
    document.body
  );
};

export default WelcomeTour;
