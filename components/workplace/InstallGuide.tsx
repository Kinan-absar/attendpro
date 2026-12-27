import React, { useEffect, useMemo, useState } from 'react';
import { teamService } from '../../services/teamService';
import { iconStepsReady, loadIconPage } from '../../utils/homeIcon';
import { useInstall } from '../../utils/installApp';
import { qrPath } from '../../utils/qr';
import { ModalShell } from '../requests/RequestDesignPrimitives';
import { Spinner, useL } from './ui';
import { dataService } from '../../services/dataService';

const address = () => `${window.location.origin}/#/login`;

export const AppIcon: React.FC<{ className?: string }> = ({ className = 'w-16 h-16' }) => <img src="/pwa-192x192.png" alt="" className={`shrink-0 ${className}`} />;

/** The square with an arrow that iPhones show for Share. */
const ShareMark = () => (
  <svg viewBox="0 0 24 24" className="inline-block w-6 h-6 align-[-0.35em] mx-0.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M8 9H6v12h12V9h-2M12 15V3M8.5 6.2 12 2.8l3.5 3.4" /></svg>
);

const Steps: React.FC<{ list: React.ReactNode[] }> = ({ list }) => (
  <ol className="space-y-3">
    {list.map((s, n) => (
      <li key={n} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-3 text-base leading-relaxed">
        <span className="w-8 h-8 rounded-full bg-[#0d213b] text-white grid place-items-center font-semibold tabular-nums" aria-hidden="true">{n + 1}</span>
        <span className="pt-0.5">{s}</span>
      </li>
    ))}
  </ol>
);

/** Loads the page with a pass in its address. Without a connection the icon still gets the company and email. */
async function prepareIcon(lang: string, before?: () => Promise<unknown>) {
  const soon = <T,>(p: Promise<T>) => Promise.race([p, new Promise<never>((_, no) => { setTimeout(() => no(new Error('slow')), 6000); })]);
  await soon(before?.() ?? Promise.resolve()).catch((err) => console.warn('Icon:', err));
  const pass = await soon(teamService.makeIconPass()).catch((err) => { console.warn('Icon pass:', err); return ''; });
  const user = dataService.getCurrentUser();
  loadIconPage({ company: user?.companyId || '', email: user?.email || '', lang, pass });
}

/** What to press on this very device to get the TeamFlow icon. */
export const InstallGuide: React.FC<{ /** Asks before the page loads again, and finishes this first */ before?: () => Promise<unknown> }> = ({ before }) => {
  const { L, isRtl } = useL();
  const { way, oneTap, install } = useInstall();
  const [copied, setCopied] = useState(false);
  const [ready, setReady] = useState(iconStepsReady);
  const [busy, setBusy] = useState(false);
  const prepare = () => { setBusy(true); void prepareIcon(isRtl ? 'ar' : 'en', before); };
  useEffect(() => {
    if (way !== 'iphone') return;
    if (!before && !iconStepsReady()) prepare();
    // Left open for long: the pass is too old, so the page is loaded with a new one
    const look = () => { if (!document.hidden && !iconStepsReady()) { setReady(false); if (!before) prepare(); } };
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, [way]);
  const qr = useMemo(() => (way === 'computer' ? qrPath(address()) : null), [way]);

  if (way === 'done') return <p className="text-base leading-relaxed">{L('TeamFlow is on your home screen. Open it from the icon from now on.', 'أصبح TeamFlow على شاشتك الرئيسية. افتحه من الأيقونة من الآن فصاعداً.')}</p>;

  if (way === 'computer') return (
    <div className="space-y-5">
      <div className="flex items-center gap-5">
        <svg viewBox={`0 0 ${qr!.size} ${qr!.size}`} role="img" aria-label={L('Code that opens TeamFlow', 'رمز يفتح TeamFlow')} shapeRendering="crispEdges" className="w-32 h-32 shrink-0 rounded-xl"><rect width={qr!.size} height={qr!.size} fill="#fff" /><path d={qr!.path} fill="#0d213b" /></svg>
        <p className="text-base leading-relaxed">{L('Point your phone camera at this code and sign in there. TeamFlow then helps you add the icon.', 'وجّه كاميرا هاتفك إلى هذا الرمز وسجّل الدخول هناك، ثم يساعدك TeamFlow على إضافة الأيقونة.')}</p>
      </div>
      {oneTap && <button type="button" onClick={() => install()} className="pill line !min-h-[3rem] !text-base">{L('Add it to this computer too', 'أضفه إلى هذا الكمبيوتر أيضاً')}</button>}
    </div>
  );

  if (way === 'inApp') return (
    <div className="space-y-4">
      <p className="text-base leading-relaxed">{L('You opened TeamFlow inside another app, which cannot add icons. Open it in Safari or Chrome instead.', 'فتحت TeamFlow داخل تطبيق آخر لا يمكنه إضافة الأيقونات. افتحه في Safari أو Chrome.')}</p>
      <button type="button" className="pill navy !min-h-[3rem] !text-base" onClick={() => navigator.clipboard?.writeText(address()).then(() => setCopied(true)).catch(() => {})}>{copied ? L('Copied', 'تم النسخ') : L('Copy the address', 'نسخ العنوان')}</button>
    </div>
  );

  if (way === 'iphone' && !ready) return before && !busy
    ? <button type="button" className="pill navy !min-h-[3rem] !text-base" onClick={prepare}>{L('Show me the steps', 'أرني الخطوات')}</button>
    : <div role="status" className="min-h-[8rem]"><Spinner /><span className="sr-only">{L('Preparing your icon', 'جارٍ تجهيز الأيقونة')}</span></div>;

  if (way === 'iphone') return (
    <div className="space-y-4">
      <Steps list={[
        <>{L('Press Share', 'اضغط "مشاركة"')} <ShareMark />{L('. If you cannot see it, press the three dots first.', '. إذا لم تجده فاضغط النقاط الثلاث أولاً.')}</>,
        L('Scroll down and press Add to Home Screen.', 'مرّر للأسفل واضغط "إضافة إلى الشاشة الرئيسية".'),
        L('Press Add, then open TeamFlow from the new icon straight away. If it asks, type your password once.', 'اضغط "إضافة"، ثم افتح TeamFlow من الأيقونة الجديدة مباشرة. إذا طلب كلمة المرور فاكتبها مرة واحدة.'),
      ]} />
    </div>
  );

  return oneTap ? (
    <button type="button" onClick={() => install()} className="pill navy">{L('Add to home screen', 'إضافة إلى الشاشة الرئيسية')}</button>
  ) : (
    <Steps list={[
      L('Open the browser menu, usually three dots or three lines.', 'افتح قائمة المتصفح، وهي غالباً ثلاث نقاط أو ثلاثة خطوط.'),
      L('Press Add to Home screen or Install app.', 'اضغط "إضافة إلى الشاشة الرئيسية" أو "تثبيت التطبيق".'),
      L('Confirm. The TeamFlow icon appears with your other apps.', 'أكّد الإضافة، فتظهر أيقونة TeamFlow بين تطبيقاتك.'),
    ]} />
  );
};

export const InstallSheet: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { L, dir } = useL();
  const { way } = useInstall();
  return (
    <ModalShell open onClose={onClose} title={<h2 className="text-xl font-semibold text-[#0d213b]">{way === 'computer' ? L('TeamFlow on your phone', 'TeamFlow على هاتفك') : L('Add TeamFlow to your home screen', 'أضف TeamFlow إلى شاشتك الرئيسية')}</h2>} maxWidthClass="max-w-lg" zIndexClass="z-[245]">
      <div dir={dir} className="text-start text-[#0d213b] space-y-5"><AppIcon /><InstallGuide /></div>
    </ModalShell>
  );
};

/** For the picture menu. Presses straight through to the phone's own question when it can. */
export const InstallMenuItem: React.FC<{ onOpen: () => void }> = ({ onOpen }) => {
  const { L } = useL();
  const { way, oneTap, install } = useInstall();
  if (way === 'done') return null;
  return (
    <button type="button" onClick={() => (oneTap && way === 'android' ? install() : onOpen())} className="w-full min-h-[3rem] px-4 rounded-xl bg-[#ccf3ed] text-[#0d213b] font-medium flex items-center gap-3 text-start">
      <AppIcon className="w-7 h-7" />{way === 'computer' ? L('Get it on your phone', 'أضفه إلى هاتفك') : L('Add to home screen', 'إضافة إلى الشاشة الرئيسية')}
    </button>
  );
};
