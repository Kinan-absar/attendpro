import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as ReactRouterDOM from 'react-router-dom';
import { BrandLogo, APP_NAME, APP_NAME_AR } from '../BrandLogo';
import { useLanguage } from '../../utils/LanguageContext';
import { ENTERPRISE_PLAN, SAAS_PLANS } from '../../utils/saasPlans';
import type { BillingInterval } from '../../types';
import { WorksiteCanvas } from '../world/WorksiteCanvas';
import { CrowdCanvas } from '../world/CrowdCanvas';
import type { Shot, Worksite } from '../world/worksite';
import { clock, css, skyAt } from '../world/sky';
import '../world/day.css';

const { Link, useLocation } = ReactRouterDOM as any;

export type PublicPageSection =
  | 'home'
  | 'features'
  | 'pricing'
  | 'how-it-works'
  | 'faq'
  | 'contact'
  | 'terms'
  | 'privacy';

interface PublicWebsiteProps {
  section?: PublicPageSection;
}

const FEATURES = [
  {
    titleEn: 'GPS geofenced attendance',
    titleAr: 'حضور وانصراف بالنطاق الجغرافي',
    descEn: 'Verify check-ins inside each project worksite radius with live status tracking and automatic shift-end handling.',
    descAr: 'تحقق من تسجيل الحضور داخل نطاق كل مشروع مع متابعة فورية وإغلاق تلقائي ذكي للورديات.',
  },
  {
    titleEn: 'Multi-level approvals',
    titleAr: 'موافقات متعددة المستويات',
    descEn: 'Route leave, advances, HR letters, and material requisitions through customizable approval chains.',
    descAr: 'توجيه طلبات الإجازات والسلف والخطابات وطلبات المواد عبر سلاسل موافقات قابلة للتخصيص.',
  },
  {
    titleEn: 'Payroll exports and bulk import',
    titleAr: 'تصدير الرواتب والاستيراد الجماعي',
    descEn: 'Generate monthly attendance and payroll-ready Excel reports and onboard entire teams from a spreadsheet.',
    descAr: 'إصدار تقارير الحضور والرواتب الشهرية واستيراد فرق العمل بالكامل من ملفات Excel.',
  },
  {
    titleEn: 'Isolated company security',
    titleAr: 'عزل وأمان بيانات كل شركة',
    descEn: 'Strict tenant isolation keeps every company separate, with salary, IBAN, and Iqama data locked in private records.',
    descAr: 'عزل كامل لبيانات كل شركة مع حماية الرواتب والآيبان والإقامة في سجلات خاصة ومشفرة الصلاحيات.',
  },
  {
    titleEn: 'Email and push alerts',
    titleAr: 'تنبيهات البريد والمتصفح',
    descEn: 'Instant notifications keep managers and employees aligned across pending approvals, updates, and broadcasts.',
    descAr: 'إشعارات فورية تبقي المدراء والموظفين على اطلاع بكل موافقة وتحديث وتعميم داخلي.',
  },
  {
    titleEn: 'Installable Arabic and English app',
    titleAr: 'تطبيق ويب عربي وإنجليزي',
    descEn: 'Works smoothly on mobile and desktop with full RTL/LTR support and offline-ready installability.',
    descAr: 'يعمل بسلاسة على الجوال والحاسوب بدعم كامل للعربية والإنجليزية وإمكانية التثبيت كتطبيق.',
  },
];

const STEPS = [
  {
    titleEn: 'Choose your plan',
    titleAr: 'اختر باقتك',
    descEn: 'Start free forever for up to 5 active users, or choose Starter, Basic, Standard, Pro, or Business as your team grows.',
    descAr: 'ابدأ مجاناً للأبد حتى 5 مستخدمين، أو اختر الباقة المناسبة مع نمو فريقك.',
  },
  {
    titleEn: 'Instant free or PayPal setup',
    titleAr: 'تفعيل مجاني فوري أو عبر PayPal',
    descEn: 'No card is needed for the Free plan. Paid subscriptions are processed securely through PayPal and verified server-side.',
    descAr: 'لا تحتاج الباقة المجانية إلى بطاقة دفع. الاشتراكات المدفوعة تُعالج بأمان عبر PayPal ويتم التحقق منها على الخادم.',
  },
  {
    titleEn: 'Workspace ready immediately',
    titleAr: 'مساحة عمل جاهزة فوراً',
    descEn: 'Receive your unique Company ID and welcome confirmation by email with zero manual waiting.',
    descAr: 'استلم رمز شركتك ورسالة التأكيد عبر البريد الإلكتروني فوراً دون انتظار.',
  },
  {
    titleEn: 'Invite your team',
    titleAr: 'أضف فريق العمل',
    descEn: 'Add employees manually or via Excel, configure projects and shifts, and start tracking immediately.',
    descAr: 'أضف الموظفين يدوياً أو عبر Excel، وأعدّ المشاريع والورديات وابدأ فوراً.',
  },
];

const FAQS = [
  {
    qEn: 'How are active users counted?',
    aEn: 'Active users include both company admins and active employees. Disabled or suspended accounts do not count toward your plan seat limit.',
    qAr: 'كيف يتم احتساب المستخدمين النشطين؟',
    aAr: 'يشمل العدد المدراء والموظفين النشطين فقط. لا تُحتسب الحسابات المعطّلة أو الموقوفة ضمن حد الباقة.',
  },
  {
    qEn: 'Is the Free plan really permanent?',
    aEn: 'Yes. The Free plan supports up to 5 active users (admins + employees) permanently with $0 cost, no PayPal checkout, and no credit card required.',
    qAr: 'هل الباقة المجانية مجانية بشكل دائم؟',
    aAr: 'نعم، الباقة المجانية دائمة وليست فترة تجريبية، وتدعم حتى 5 مستخدمين نشطين (مدراء + موظفون) بتكلفة 0$ ودون بطاقة دفع.',
  },
  {
    qEn: 'Can I upgrade or downgrade later?',
    aEn: 'Yes. Company owners can change plans anytime from the Billing dashboard. Downgrading never deletes existing employees; you simply stay within your new limit when adding staff.',
    qAr: 'هل يمكنني الترقية أو تخفيض الباقة لاحقاً؟',
    aAr: 'نعم، يمكن لمالك الشركة تغيير الباقة في أي وقت من لوحة الفوترة، ولا يتم حذف بيانات أي موظف عند التخفيض.',
  },
  {
    qEn: 'What happens if I cancel my subscription?',
    aEn: 'Auto-renewal stops immediately, and your team retains paid access until the end of your current billing period. Your company records remain safely preserved.',
    qAr: 'ماذا يحدث عند إلغاء الاشتراك؟',
    aAr: 'يتوقف التجديد التلقائي ويستمر وصولك المدفوع حتى نهاية الفترة الحالية مع حفظ جميع بيانات الشركة بأمان.',
  },
  {
    qEn: 'How do my employees log in?',
    aEn: 'After your company is provisioned, share your unique Company ID with employees. They log in or register using the Login portal to join your company workspace.',
    qAr: 'كيف يسجل موظفو شركتي الدخول؟',
    aAr: 'بعد تفعيل شركتك، شارك رمز الشركة الفريد مع الموظفين لتسجيل الدخول أو طلب الانضمام عبر صفحة الدخول.',
  },
];


// ── The day. One entry per chapter: the hour, what stands, and where the camera is. ──
interface Moment { hour: number; floors: number; zone: number; routeOn: number; focus: number; wide: Shot; tall: Shot }
const shot = (az: number, el: number, dist: number, y: number, ox: number, oy: number, x = 0, z = 0): Shot => ({ az, el, dist, x, y, z, ox, oy });
// centres of the five workplaces, same order as in the 3D world
const SPOTS: [number, number][] = [[-7.4, -6.3], [0.9, -7.4], [8.9, -5.9], [-6.7, 7.1], [6.9, 7.1]];
const near = (i: number, az: number, el: number, wide: number, tall: number) => ({
  wide: shot(az, el, wide, 1.6, 0.2, -0.04, SPOTS[i][0], SPOTS[i][1]),
  tall: shot(az, el, tall, 1.6, 0, 0.15, SPOTS[i][0], SPOTS[i][1]),
});
const DAY: Moment[] = [
  { hour: 5.67, floors: 4, zone: 0.5, routeOn: 0, focus: -1, wide: shot(0.32, 0.27, 60, 4.4, 0.17, -0.1), tall: shot(0.32, 0.32, 96, 3.6, 0, 0.1) },
  { hour: 7.25, floors: 5, zone: 1, routeOn: 0, focus: 0, ...near(0, 0.2, 0.42, 33, 52) },
  { hour: 10.25, floors: 8, zone: 0.4, routeOn: 1, focus: -1, wide: shot(-0.16, 0.42, 54, 3.4, 0.19, -0.06), tall: shot(-0.16, 0.46, 92, 3, 0, 0.17) },
  { hour: 14, floors: 10, zone: 0.4, routeOn: 0, focus: 4, ...near(4, -0.35, 0.44, 34, 54) },
  { hour: 17.5, floors: 13, zone: 0.4, routeOn: 0, focus: 2, ...near(2, -0.3, 0.34, 36, 58) },
  { hour: 20.6, floors: 14, zone: 0.8, routeOn: 0, focus: 3, ...near(3, 0.4, 0.3, 32, 52) },
  { hour: 23.6, floors: 15, zone: 0.6, routeOn: 0, focus: -1, wide: shot(0.75, 0.24, 62, 4.6, 0.17, -0.1), tall: shot(0.75, 0.28, 98, 4, 0, 0.12) },
];
const mixShot = (a: Shot, b: Shot, t: number) => Object.fromEntries((Object.keys(a) as (keyof Shot)[]).map((k) => [k, a[k] + (b[k] - a[k]) * t])) as unknown as Shot;

export const PublicWebsite: React.FC<PublicWebsiteProps> = ({ section = 'home' }) => {
  const { language, setLanguage, isRtl } = useLanguage();
  const isAr = language === 'ar';
  const L = (en: string, ar: string) => (isAr ? ar : en);
  const location = useLocation();
  const [menu, setMenu] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [interval, setInterval] = useState<BillingInterval>('monthly');
  const [team, setTeam] = useState(24);
  const [clockedAt, setClockedAt] = useState<string | null>(null);
  const [signed, setSigned] = useState(0);
  const [kind, setKind] = useState(0);
  const [place, setPlace] = useState(0);
  const placeRef = useRef(0);
  placeRef.current = place;

  const root = useRef<HTMLDivElement>(null);
  const film = useRef<HTMLDivElement>(null);
  const sky = useRef<HTMLDivElement>(null);
  const stars = useRef<HTMLDivElement>(null);
  const digits = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLElement>(null);
  const site = useRef<Worksite | null>(null);
  const hourRef = useRef(5.67);
  const signedRef = useRef(0);
  signedRef.current = signed;

  const paint = useCallback(() => {
    const el = film.current, r = root.current;
    if (!el || !r) return;
    const box = el.getBoundingClientRect();
    const p = Math.min(1, Math.max(0, -box.top / Math.max(1, box.height - window.innerHeight)));
    // hold each chapter for a while, then travel to the next
    const at = p * (DAY.length - 1), i = Math.min(DAY.length - 2, Math.floor(at));
    const raw = at - i, t0 = Math.min(1, Math.max(0, (raw - 0.18) / 0.64)), t = t0 * t0 * (3 - 2 * t0);
    const at1 = placeRef.current, azs = [0.2, 0.05, -0.25, 0.3, -0.25];
    const stop = (m: Moment, idx: number): Moment => (idx === 1 ? { ...m, focus: at1, ...near(at1, azs[at1], 0.42, 33, 52) } : m);
    const a = stop(DAY[i], i), b = stop(DAY[i + 1], i + 1), n = (k: 'floors' | 'zone' | 'routeOn') => a[k] + (b[k] - a[k]) * t;
    const hour = a.hour + (b.hour - a.hour) * (t * 0.88 + raw * 0.12);
    hourRef.current = hour;
    const s = skyAt(hour), key = window.innerWidth <= 760 ? 'tall' : 'wide';
    if (sky.current) sky.current.style.background = s.gradient;
    if (stars.current) stars.current.style.opacity = String(Math.max(0, s.night - 0.5) * 1.6);
    if (digits.current) digits.current.textContent = clock(hour);
    if (rail.current) rail.current.style.transform = `scaleX(${p})`;
    r.style.setProperty('--ink', s.darkLow ? '#0d213b' : '#ffffff');
    r.style.setProperty('--low', css(s.low));
    const past = box.bottom < -260;
    r.style.setProperty('--ink-top', past || (box.bottom > 70 && s.darkTop) ? '#0d213b' : '#ffffff');
    r.dataset.top = past ? 'light' : 'dark';
    site.current?.set({ hour, floors: n('floors'), zone: n('zone'), routeOn: n('routeOn'), focus: (t < 0.5 ? a : b).focus, route: signedRef.current, shot: (() => { const m = mixShot(a[key], b[key], t); return isRtl ? { ...m, ox: -m.ox } : m; })() });
  }, [isRtl]);

  const paintRef = useRef(paint);
  paintRef.current = paint;

  const isFilm = !['contact', 'terms', 'privacy'].includes(section);
  useEffect(() => {
    if (!isFilm) { window.scrollTo(0, 0); return; }
    let raf = 0;
    const on = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; paint(); }); };
    paint();
    window.addEventListener('scroll', on, { passive: true });
    window.addEventListener('resize', on);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('scroll', on); window.removeEventListener('resize', on); };
  }, [paint, isFilm]);

  useEffect(() => {
    setMenu(false);
    if (!isFilm) return;
    if (section === 'home') { if (location.key !== 'default') window.scrollTo({ top: 0 }); return; }
    const id = window.setTimeout(() => document.getElementById(section)?.scrollIntoView(), 60);
    return () => window.clearTimeout(id);
  }, [section, location.key, isFilm]);

  useEffect(() => { site.current?.set({ route: signed }); }, [signed]);
  useEffect(() => { paint(); }, [place, paint]);

  const clockIn = () => {
    setClockedAt((v) => (v ? null : clock(hourRef.current)));
    if (!clockedAt) site.current?.pulse();
  };

  const places = isAr ? ['موقع بناء', 'مكتب', 'مستودع', 'متجر', 'عيادة'] : ['Building site', 'Office', 'Warehouse', 'Shop', 'Clinic'];
  const kinds = [
    { tab: L('Leave', 'إجازة'), title: L('Annual leave, 5 days', 'إجازة سنوية، 5 أيام'), note: L('Employee request, sample', 'طلب موظف، مثال'), signers: [L('Employee’s manager', 'مدير الموظف'), L('HR manager', 'مدير الموارد البشرية'), L('Company admin', 'مسؤول الشركة')] },
    { tab: L('Materials', 'مواد'), title: L('Gloves, tape and labels', 'قفازات وأشرطة وملصقات'), note: L('Material request with 3 items, sample', 'طلب مواد من 3 أصناف، مثال'), signers: [L('Project manager', 'مدير المشروع'), L('Procurement officer', 'مسؤول المشتريات'), L('Finance manager', 'المدير المالي')] },
  ];
  const signers = kinds[kind].signers;
  const navItems = [
    { to: '/features', label: L('The day', 'يوم العمل') },
    { to: '/how-it-works', label: L('Getting started', 'كيف تبدأ') },
    { to: '/pricing', label: L('Pricing', 'الأسعار') },
    { to: '/faq', label: L('Questions', 'الأسئلة') },
    { to: '/contact', label: L('Contact', 'تواصل معنا') },
  ];
  const otherLang = (
    <button type="button" className="chip" lang={isAr ? 'en' : 'ar'} onClick={() => setLanguage(isAr ? 'en' : 'ar')}>
      {isAr ? 'English' : 'العربية'}
    </button>
  );

  const header = (
    <>
      <header className="day-nav">
        <Link to="/" aria-label={L('TeamFlow home', 'الصفحة الرئيسية')}><BrandLogo variant="full" theme="monochrome" size="md" /></Link>
        <nav aria-label={L('Main', 'الرئيسية')}>{navItems.map((n) => <Link key={n.to} to={n.to}>{n.label}</Link>)}</nav>
        <div className="end">
          <span className="hide-s">{otherLang}</span>
          <Link to="/login" className="chip hide-s">{L('Log in', 'تسجيل الدخول')}</Link>
          <Link to="/get-started" className="chip dark">{L('Start free', 'ابدأ مجاناً')}</Link>
          <button type="button" className="chip only-s" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>{menu ? L('Close', 'إغلاق') : L('Menu', 'القائمة')}</button>
        </div>
      </header>
      {menu && (
        <div className="day-menu">
          {navItems.map((n) => <Link key={n.to} to={n.to} className="disp" onClick={() => setMenu(false)}>{n.label}</Link>)}
          <div className="row">
            <Link to="/login" className="chip" onClick={() => setMenu(false)}>{L('Log in', 'تسجيل الدخول')}</Link>
            {otherLang}
          </div>
        </div>
      )}
    </>
  );

  const footer = (
    <footer className="day-foot">
      <div className="wrap pt-16 flex flex-wrap justify-between items-end gap-8">
        <p className="text-lg max-w-sm">{L('© TeamFlow. Employee and operations management platform.', '© TeamFlow. منصة إدارة الموظفين والعمليات متعددة الشركات.')}</p>
        <div className="flex flex-wrap gap-x-6 gap-y-3 font-medium">
          <Link to="/features">{L('The day', 'يوم العمل')}</Link>
          <Link to="/pricing">{L('Pricing', 'الأسعار')}</Link>
          <Link to="/faq">{L('Questions', 'الأسئلة')}</Link>
          <Link to="/contact">{L('Contact', 'تواصل معنا')}</Link>
          <Link to="/terms">{L('Terms', 'الشروط')}</Link>
          <Link to="/privacy">{L('Privacy', 'الخصوصية')}</Link>
          <Link to="/login">{L('Log in', 'تسجيل الدخول')}</Link>
        </div>
      </div>
      <div className="wrap pt-10"><div className="disp name" aria-hidden="true">{isAr ? APP_NAME_AR : APP_NAME}</div></div>
    </footer>
  );

  const renderLegalPage = (type: 'terms' | 'privacy') => {
    const isTerms = type === 'terms';
    return (
      <section className="max-w-3xl mx-auto px-5 sm:px-8 pt-36 pb-28">
        <div className="space-y-6">
          <h1 className="disp text-4xl sm:text-6xl text-brand">
            {isTerms
              ? isAr ? 'شروط استخدام منصة تيم فلو' : 'TeamFlow Terms of Service'
              : isAr ? 'سياسة الخصوصية وحماية البيانات' : 'TeamFlow Privacy Policy'}
          </h1>
          <p className="text-base text-slate-700 leading-relaxed">
            {isAr
              ? 'هذا النص يمثل نموذجاً أساسياً مبدئياً ويجب مراجعته واعتماده قانونياً قبل الإطلاق التجاري النهائي.'
              : 'This placeholder policy should be reviewed and finalized by legal counsel prior to full commercial launch.'}
          </p>
          <div className="space-y-8 text-base text-slate-700 leading-relaxed">
            <div>
              <h2 className="text-xl font-semibold text-slate-900 mb-2">
                {isTerms
                  ? isAr ? '1. الاشتراكات والفوترة' : '1. Subscriptions & Billing'
                  : isAr ? '1. عزل بيانات الشركات' : '1. Company Data Isolation'}
              </h2>
              <p>
                {isTerms
                  ? isAr
                    ? 'تُدار الاشتراكات بشكل دوري عبر PayPal وفق الباقة والفترة المختارة. يُحتسب الحد الأقصى للمستخدمين النشطين شاملاً المدراء والموظفين النشطين.'
                    : 'Subscriptions renew automatically through PayPal according to your selected plan and interval. Active user limits include both admins and active employees.'
                  : isAr
                    ? 'تُخزّن بيانات كل شركة بشكل معزول تماماً باستخدام معرّف الشركة، وتُفصل بيانات الرواتب والهوية والبنوك في مجموعة محمية.'
                    : 'Each tenant organization is isolated by its company identifier, with salary, identity, and banking records separated into protected private documents.'}
              </p>
            </div>
            <div>
              <h2 className="text-xl font-semibold text-slate-900 mb-2">
                {isTerms
                  ? isAr ? '2. الإلغاء وحفظ البيانات' : '2. Cancellation & Data Retention'
                  : isAr ? '2. معالجة المدفوعات' : '2. Payment Processing'}
              </h2>
              <p>
                {isTerms
                  ? isAr
                    ? 'عند إلغاء الاشتراك يتوقف التجديد التلقائي ويستمر الوصول حتى نهاية الفترة المدفوعة، وتبقى بيانات الشركة محفوظة.'
                    : 'Cancelling stops future renewals while preserving paid access through the end of the current billing period. Company records are never deleted automatically.'
                  : isAr
                    ? 'لا تقوم منصة تيم فلو بتخزين بيانات بطاقات الدفع أو كلمات مرور PayPal، وتُعالج جميع المدفوعات مباشرة عبر PayPal.'
                    : 'TeamFlow never stores payment card numbers or PayPal passwords. All billing transactions are processed directly by PayPal.'}
              </p>
            </div>
          </div>
          <div className="pt-4  flex flex-wrap gap-3">
            <Link
              to="/get-started"
              className="pill navy "
            >
              {isAr ? 'ابدأ الآن' : 'Get started'}
            </Link>
            <Link
              to="/"
              className="pill line "
            >
              {isAr ? 'العودة للرئيسية' : 'Back to home'}
            </Link>
          </div>
        </div>
      </section>
    );
  };


  const renderContactSection = () => (
    <section className="wrap pt-36 pb-28">
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_22rem] gap-12 lg:gap-20 items-start">
        <div className="space-y-4">
          <h1 className="disp text-4xl sm:text-6xl text-brand">
            {isAr ? 'هل تحتاج مساعدة في اختيار الباقة؟' : 'Need help choosing a plan?'}
          </h1>
          <p className="text-base text-slate-700 leading-relaxed">
            {isAr
              ? 'فريقنا جاهز لدعمكم في إعداد شركتكم أو الإجابة عن استفسارات الفوترة والاشتراكات.'
              : 'Our team is ready to assist with workspace onboarding, PayPal billing, or multi-site deployment questions.'}
          </p>
          <div className="space-y-2.5 text-base text-slate-700 pt-2">
            <div className="flex items-center gap-3">
              <a href="mailto:teamflowapp.notify@gmail.com" className="inline-flex items-center min-h-[2.75rem] font-medium underline underline-offset-4 break-all" dir="ltr">teamflowapp.notify@gmail.com</a>
            </div>
            <div className="flex items-center gap-3">
              <span className="font-medium" dir="ltr">https://teamflow-absar.vercel.app</span>
            </div>
          </div>
        </div>
        <div className="bg-white rounded-3xl p-7 space-y-4">
          <h3 className="text-xl font-semibold text-brand">
            {isAr ? 'مستعد للانطلاق فوراً؟' : 'Ready to launch right now?'}
          </h3>
          <p className="text-base text-slate-700 leading-relaxed">
            {isAr
              ? 'يمكنك إنشاء مساحة عمل شركتك وتفعيلها تلقائياً خلال دقائق عبر الاشتراك الآمن.'
              : 'Create your company workspace automatically in minutes through our secure PayPal checkout.'}
          </p>
          <Link
            to="/get-started"
            className="pill navy w-full "
          >
            <span>{isAr ? 'ابدأ تسجيل شركتك' : 'Get started now'}</span>
          </Link>
          <Link
            to="/login"
            className="pill line w-full "
          >
            <span>{isAr ? 'دخول الموظفين والعملاء الحاليين' : 'Existing user sign in'}</span>
          </Link>
        </div>
      </div>
    </section>
  );


  if (!isFilm) {
    return (
      <div className="day plain" ref={root} dir={isRtl ? 'rtl' : 'ltr'}>
        {header}
        <main>{section === 'contact' ? renderContactSection() : renderLegalPage(section as 'terms' | 'privacy')}</main>
        {footer}
      </div>
    );
  }

  // Pricing: the smallest plan that seats the whole team
  const TOP = 301;
  const planIndex = SAAS_PLANS.findIndex((p) => team <= p.maxActiveUsers);
  const plan = planIndex >= 0 ? SAAS_PLANS[planIndex] : null;
  const priceOf = (p: (typeof SAAS_PLANS)[number]) => (interval === 'yearly' ? p.yearlyPriceUsd : p.monthlyPriceUsd);
  // a gentle curve so small teams get most of the slider
  const toTeam = (v: number) => Math.max(1, Math.round((v / 1000) ** 2 * TOP));
  const toSlide = (n: number) => Math.round(Math.sqrt(n / TOP) * 1000);
  const [zoneF, , payF, safeF, alertF, appF] = FEATURES;

  return (
    <div className="day" ref={root} dir={isRtl ? 'rtl' : 'ltr'}>
      {header}
      <main>
        <div className="film" ref={film} id="features-top">
          <div className="stage">
            <div className="sky" ref={sky} style={{ background: skyAt(5.67).gradient }} />
            <div className="stars" ref={stars} />
            <div className="digits" ref={digits} aria-hidden="true">05:40</div>
            <WorksiteCanvas onReady={(w) => { site.current = w; paintRef.current(); }} />
            <div className="rail" aria-hidden="true"><i ref={rail} style={{ transform: 'scaleX(0)' }} /></div>
          </div>

          <div className="chapters">
            <section className="ch"><div className="ch-in"><div className="copy">
              <h1 className="disp">{L('Every place your team works, first light to lights out.', 'كل مكان يعمل فيه فريقك، من أول ضوء إلى آخر وردية.')}</h1>
              <p>{L('Attendance, requests, approvals and payroll for shops, clinics, warehouses, offices and building sites. Scroll through one working day.', 'الحضور والطلبات والموافقات والرواتب للمتاجر والعيادات والمستودعات والمكاتب ومواقع البناء. مرّر لتعيش يوم عمل كامل.')}</p>
              <div className="row">
                <Link to="/get-started" className="pill">{L('Start free', 'ابدأ مجاناً')}</Link>
                <Link to="/login" className="pill line">{L('Employee login', 'دخول الموظفين')}</Link>
              </div>
            </div></div></section>

            <section className="ch" id="features"><div className="ch-in"><div className="copy">
              <h2 className="disp">{L('Step inside the ring. Clock in.', 'ادخل النطاق. وسجّل حضورك.')}</h2>
              <p>{isAr ? zoneF.descAr : zoneF.descEn}</p>
              <div className="places" role="group" aria-label={L('Choose a workplace', 'اختر مكان العمل')}>
                {places.map((name, i) => <button key={name} type="button" aria-pressed={place === i} onClick={() => { setPlace(i); setClockedAt(null); }}>{name}</button>)}
              </div>
              <div className="tool">
                <div className="flex items-center justify-between gap-4">
                  <div aria-live="polite">
                    <div className="big">{clockedAt ? L(`In at ${clockedAt}`, `حضور ${clockedAt}`) : places[place]}</div>
                    <small>{L('You are inside the site zone', 'أنت داخل نطاق موقع العمل')}</small>
                  </div>
                  <button type="button" className={`pill ${clockedAt ? 'navy' : 'teal'}`} onClick={clockIn}>{clockedAt ? L('Clock out', 'انصراف') : L('Clock in', 'حضور')}</button>
                </div>
              </div>
            </div></div></section>

            <section className="ch"><div className="ch-in"><div className="copy">
              <h2 className="disp">{L('A request finds its own way up.', 'الطلب يعرف طريقه.')}</h2>
              <p>{L('Leave, advances, letters and materials travel the route you set. Sign it and watch it move.', 'الإجازات والسلف والخطابات والمواد تسير في المسار الذي تحدده. وقّع الطلب وشاهده يتحرك.')}</p>
              <div className="places" role="group" aria-label={L('Kind of request', 'نوع الطلب')}>
                {kinds.map((k, i) => <button key={k.tab} type="button" aria-pressed={kind === i} onClick={() => { setKind(i); setSigned(0); }}>{k.tab}</button>)}
              </div>
              <div className="tool" key={kind}>
                <div className="big">{kinds[kind].title}</div>
                <small>{kinds[kind].note}</small>
                <ol className="signs">{signers.map((name, i) => <li key={name} data-on={signed > i ? '1' : '0'}><b>{name}</b>{signed > i ? L('Approved', 'تمت الموافقة') : signed === i ? L('Waiting', 'بالانتظار') : L('Next', 'التالي')}</li>)}</ol>
                <button type="button" className={`pill w-full ${signed === 3 ? 'navy' : 'teal'}`} onClick={() => setSigned((s) => (s === 3 ? 0 : s + 1))}>
                  {signed === 3 ? L('Approved. Send another', 'اعتُمد. أرسل طلباً آخر') : L(`Approve as ${signers[signed].toLowerCase().replace('hr', 'HR')}`, `وافق بصفة ${signers[signed]}`)}
                </button>
              </div>
            </div></div></section>

            <section className="ch"><div className="ch-in"><div className="copy">
              <h2 className="disp">{L('Every team, every shift, every place.', 'كل فريق، كل وردية، كل مكان.')}</h2>
              <p>{L('Set the hours once and assign people to projects. Night shifts cross midnight without breaking, and holidays are on the calendar.', 'حدد الساعات مرة واحدة ووزّع الفريق على المشاريع. الورديات الليلية تتجاوز منتصف الليل دون مشاكل، والعطل في التقويم.')}</p>
              <div className="tool"><div className="shifts">
                {[[L('Day', 'نهارية'), [[8, 17, '#ff6b4a']]], [L('Evening', 'مسائية'), [[14, 22, '#ffb52e']]], [L('Night', 'ليلية'), [[20, 24, '#17335a'], [0, 5, '#17335a']]]].map(([name, spans]: any) => (
                  <div className="shift" key={name}><span>{name}</span><span className="track">{spans.map(([a, b, c]: any) => <i key={a} style={{ left: `${(a / 24) * 100}%`, width: `${((b - a) / 24) * 100}%`, background: c }} />)}<b style={{ left: `${(14 / 24) * 100}%` }} /></span></div>
                ))}
              </div></div>
            </div></div></section>

            <section className="ch"><div className="ch-in"><div className="copy">
              <h2 className="disp">{L('Shift over. The hours are ready for payroll.', 'انتهت الوردية. والساعات جاهزة للرواتب.')}</h2>
              <p>{isAr ? payF.descAr : payF.descEn}</p>
              <div className="tool">
                <table className="sheet">
                  <thead><tr><th>{L('Sample sheet', 'كشف تجريبي')}</th><th>{L('Days', 'أيام')}</th><th>{L('Hours', 'ساعات')}</th></tr></thead>
                  <tbody>{[['Omar', 'عمر', 22, 176], ['Lina', 'لينا', 21, 168], ['Yousef', 'يوسف', 22, 184]].map(([en, ar, d, h]) => <tr key={String(en)}><td>{isAr ? ar : en}</td><td>{d}</td><td>{h}</td></tr>)}</tbody>
                </table>
              </div>
            </div></div></section>

            <section className="ch"><div className="ch-in"><div className="copy">
              <h2 className="disp">{L('It speaks to everyone on the team.', 'يتحدث مع كل أفراد الفريق.')}</h2>
              <p>{isAr ? appF.descAr : appF.descEn} {isAr ? alertF.descAr : alertF.descEn}</p>
              <div className="row">
                <button type="button" className="pill" lang={isAr ? 'en' : 'ar'} onClick={() => setLanguage(isAr ? 'en' : 'ar')}>{isAr ? 'Read this page in English' : 'اقرأ الصفحة بالعربية'}</button>
              </div>
            </div></div></section>

            <section className="ch"><div className="ch-in"><div className="copy">
              <h2 className="disp">{L('Lights out. Doors locked.', 'أُطفئت الأنوار. وأُغلقت الأبواب.')}</h2>
              <p>{isAr ? safeF.descAr : safeF.descEn}</p>
            </div></div></section>
          </div>
        </div>

        <div className="morning">
          <section className="wrap" style={{ paddingTop: '30rem' }}>
            <h2 id="how-it-works" className="disp max-w-4xl" style={{ scrollMarginTop: '8rem' }}>{L('Open for work tomorrow morning.', 'جاهز للعمل صباح الغد.')}</h2>
            <ol className="steps">{STEPS.map((s) => <li key={s.titleEn}><h3 className="disp">{isAr ? s.titleAr : s.titleEn}</h3><p>{isAr ? s.descAr : s.descEn}</p></li>)}</ol>
          </section>

          <section id="pricing" className="wrap" style={{ paddingTop: '9rem' }}>
            <div className="flex flex-wrap items-end justify-between gap-6">
              <h2 className="disp max-w-3xl">{L('How many people do you bring?', 'كم شخصاً في فريقك؟')}</h2>
              <div className="seg" role="group" aria-label={L('Billing period', 'فترة الفوترة')}>
                {(['monthly', 'yearly'] as BillingInterval[]).map((v) => <button key={v} type="button" aria-pressed={interval === v} onClick={() => setInterval(v)}>{v === 'monthly' ? L('Monthly', 'شهري') : L('Yearly, save 17%', 'سنوي، وفّر 17%')}</button>)}
              </div>
            </div>
            <div className="plan">
              <div>
                <div className="crowd-box">
                  <CrowdCanvas count={Math.min(300, team)} plan={planIndex < 0 ? SAAS_PLANS.length : planIndex} caps={SAAS_PLANS.map((p) => p.maxActiveUsers)} names={SAAS_PLANS.map((p) => `${isAr ? p.nameAr : p.nameEn}, ${p.maxActiveUsers}`)} />
                  <div className="disp count" aria-live="polite">{team >= TOP ? '300+' : team}</div>
                </div>
                <input className="slide" type="range" min={0} max={1000} value={toSlide(team)} onChange={(e) => setTeam(toTeam(Number(e.target.value)))} style={{ '--p': `${toSlide(team) / 10}%` } as React.CSSProperties} aria-label={L('People on your team', 'عدد أفراد الفريق')} aria-valuetext={String(team)} />
                <div className="plans">
                  {SAAS_PLANS.map((p, i) => (
                    <button key={p.id} type="button" aria-pressed={i === planIndex} onClick={() => setTeam(p.maxActiveUsers)}>
                      <b>{isAr ? p.nameAr : p.nameEn}</b><span dir="ltr">${priceOf(p).toLocaleString('en-US')}</span>
                    </button>
                  ))}
                  <button type="button" aria-pressed={!plan} onClick={() => setTeam(TOP)}><b>{isAr ? ENTERPRISE_PLAN.nameAr : ENTERPRISE_PLAN.nameEn}</b><span>300+</span></button>
                </div>
              </div>
              <div>
                <div>
                  <h3 className="disp text-5xl">
                    {plan ? (isAr ? plan.nameAr : plan.nameEn) : isAr ? ENTERPRISE_PLAN.nameAr : ENTERPRISE_PLAN.nameEn}
                  </h3>
                  <p className="disp text-3xl mt-2">
                    {plan && <span><span dir="ltr">${priceOf(plan).toLocaleString('en-US')}</span> <span className="text-xl">{plan.isFree ? L('forever', 'للأبد') : interval === 'yearly' ? L('a year', 'سنوياً') : L('a month', 'شهرياً')}</span></span>}
                  </p>
                  <p className="mt-2 text-lg">{plan ? (isAr ? plan.taglineAr : plan.taglineEn) : isAr ? ENTERPRISE_PLAN.taglineAr : ENTERPRISE_PLAN.taglineEn}</p>
                  <ul className="inc">{(plan ? (isAr ? plan.featuresAr : plan.featuresEn) : isAr ? ENTERPRISE_PLAN.featuresAr : ENTERPRISE_PLAN.featuresEn).map((x) => <li key={x}>{x}</li>)}</ul>
                  <div className="row">
                    {plan ? (
                      <Link className="pill navy" to={plan.isFree ? '/get-started?plan=free' : `/get-started?plan=${plan.id}&interval=${interval}`}>{plan.isFree ? L('Start free', 'ابدأ مجاناً') : L(`Start with ${plan.nameEn}`, `اختر باقة ${plan.nameAr}`)}</Link>
                    ) : (
                      <Link className="pill navy" to="/contact">{isAr ? ENTERPRISE_PLAN.priceLabelAr : ENTERPRISE_PLAN.priceLabelEn}</Link>
                    )}
                    <span>{plan?.isFree ? L('No card required', 'لا يتطلب بطاقة') : plan ? L('Paid through PayPal', 'الدفع عبر PayPal') : ''}</span>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <section id="faq" className="wrap" style={{ paddingTop: '9rem', paddingBottom: '9rem' }}>
            <h2 className="disp max-w-3xl">{L('Asked before the first shift', 'أسئلة قبل أول وردية')}</h2>
            <div className="faq mt-12">
              {FAQS.map((f, i) => (
                <div key={i}>
                  <h3><button type="button" className="disp" aria-expanded={openFaq === i} aria-controls={`faq-${i}`} onClick={() => setOpenFaq(openFaq === i ? null : i)}><span>{isAr ? f.qAr : f.qEn}</span><span aria-hidden="true">{openFaq === i ? '−' : '+'}</span></button></h3>
                  <p id={`faq-${i}`} hidden={openFaq !== i} className="pb-7 text-lg leading-relaxed max-w-2xl">{isAr ? f.aAr : f.aEn}</p>
                </div>
              ))}
            </div>
          </section>
        </div>
      </main>
      {footer}
    </div>
  );
};

export default PublicWebsite;
