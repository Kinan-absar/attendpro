import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import * as ReactRouterDOM from 'react-router-dom';
import { dataService } from './services/dataService';
import { saasApi } from './services/saasApi';
import { AppNotification, AttendanceRecord, SubscriptionRecord, User } from './types';
import Dashboard from './components/Dashboard';
import History from './components/History';
import AdminReports from './components/AdminReports';
import AdminPayrollSettings from './components/AdminPayrollSettings';
import Login from './components/Login';
import ActiveEmployees from './components/ActiveEmployees';
import AdminLocationSettings from './components/AdminLocationSettings';
import AdminUserManagement from './components/AdminUserManagement';
import AdminShiftManagement from './components/AdminShiftManagement';
import AdminBroadcastManagement from './components/AdminBroadcastManagement';
import AdminLogExport from './components/AdminLogExport';
import Settings from './components/Settings';
import RequestsHub from './components/RequestsHub';
import WorkflowManagement from './components/WorkflowManagement';
import NotificationBell from './components/NotificationBell';
import { useLanguage } from './utils/LanguageContext';
import { LanguageSelector } from './components/LanguageSelector';
import { useDialog } from './utils/DialogContext';
import ReloadPrompt from './components/ReloadPrompt';
import { PWAInstallButton, OfflineIndicator } from './components/PWAInstallButton';
import { BrandLogo } from './components/BrandLogo';
import { PublicWebsite } from './components/saas/PublicWebsite';
import { GetStartedCheckout } from './components/saas/GetStartedCheckout';
import { CheckoutStatus } from './components/saas/CheckoutStatus';
import { BillingDashboard } from './components/saas/BillingDashboard';
import { PlatformOwnerDashboard } from './components/saas/PlatformOwnerDashboard';
import { SubscriptionBanner } from './components/saas/SubscriptionBanner';
import { OwnerWelcomeModal } from './components/saas/OwnerWelcomeModal';
import MyTeamFlow from './components/workplace/MyTeamFlow';
import Rota from './components/workplace/Rota';
import Checklists from './components/workplace/Checklists';
import StaffDocuments from './components/workplace/StaffDocuments';
import TeamToday from './components/workplace/TeamToday';
import AttendanceFixes from './components/workplace/AttendanceFixes';
import HelpAssistant from './components/help/HelpAssistant';
import ControlPanel from './components/owner/ControlPanel';
import KioskScreen from './components/workplace/KioskScreen';
import WelcomeTour from './components/workplace/WelcomeTour';
import { SlowNote } from './components/SlowNote';
import { PhoneApproval } from './components/workplace/PhoneApproval';
import { readCode } from './utils/deviceCode';
import { InstallMenuItem, InstallSheet } from './components/workplace/InstallGuide';
import { teamService } from './services/teamService';
import { hasWorkplaceFeatures } from './utils/companyAccess';
import { onSignInElsewhere, tellOtherTabs } from './utils/tabs';
import { SignedInElsewhere } from './components/SignedInElsewhere';
import { isDemo } from './utils/demo';
import { iconStart, iconStepsReady, keepCompanyInAddress, leaveIconSteps } from './utils/homeIcon';
import { useInstall } from './utils/installApp';
import { buildTime } from './utils/appUpdate';
import { lastSignIn } from './utils/speed';
import { userHasApprovalRole } from './utils/workflowEngine';
import {
  enableOptionalPush,
  getCurrentPushSubscriptionKeys,
  hasActivePushSubscription,
  isStandalonePwa,
  syncExistingPushSubscription,
} from './utils/pushClient';

const { HashRouter, Routes, Route, Link, useLocation, Navigate } = ReactRouterDOM as any;

const PendingApprovalsBanner = ({ count }: { count: number }) => {
  const location = useLocation();
  const { t, isRtl } = useLanguage();

  if (count <= 0 || location.pathname === '/requests' || location.pathname === '/') {
    return null;
  }

  return (
    <div
      dir={isRtl ? 'rtl' : 'ltr'}
      className="mb-6 bg-brand-soft rounded-2xl px-4 py-2.5 sm:py-3 flex items-center justify-between gap-3 print:hidden"
    >
      <div className="flex items-center gap-3 min-w-0 text-start">
        <div className="w-9 h-9 rounded-xl bg-brand text-white font-semibold text-sm flex items-center justify-center shrink-0 tabular-nums shadow-sm ">
          {count}
        </div>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-brand truncate">{t('pendingApprovalsAlertTitle')}</p>
          <p className="hidden sm:block text-xs text-brand truncate">{t('pendingApprovalsBannerSub')}</p>
        </div>
      </div>
      <Link
        to="/requests?tab=approvals"
        className="h-9 px-4 bg-brand text-white rounded-xl text-xs font-medium hover:bg-brand-hover transition inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
      >
        <span className="hidden sm:inline">{t('reviewPendingBtn')}</span><span className="sm:hidden">{isRtl ? 'مراجعة' : 'Review'}</span>
        <i className={`fa-solid ${isRtl ? 'fa-arrow-left' : 'fa-arrow-right'} text-2xs`}></i>
      </Link>
    </div>
  );
};

const Navigation = ({
  user,
  notifications,
  pendingApprovalsCount,
  onLogout,
  onRefreshUser,
  isPlatformOwner = false,
  hasTeam = false,
  onScan,
}: {
  user: User;
  notifications: AppNotification[];
  pendingApprovalsCount: number;
  onLogout: () => void;
  onRefreshUser?: () => void;
  isPlatformOwner?: boolean;
  hasTeam?: boolean;
  onScan: () => void;
}) => {
  const location = useLocation();
  const { t, isRtl } = useLanguage();
  const { showAlert } = useDialog();

  const handleCompanySwitch = async (e: React.ChangeEvent<HTMLSelectElement>) => {
    const cid = e.target.value;
    if (!cid || cid === user.companyId) return;
    try {
      await dataService.switchActiveCompany(cid);
      if (onRefreshUser) onRefreshUser();
    } catch (err: any) {
      await showAlert(err.message || 'Failed to switch company', t('error'), 'error');
    }
  };

  const hasApprovalRole = userHasApprovalRole(user);

  type NavLink = { path: string; label: string };
  type Space = { id: string; label: string; icon: string; links: NavLink[] };
  const isAdmin = user.role === 'admin';
  const requestsLabel = hasApprovalRole || pendingApprovalsCount > 0 ? t('navRequests') : t('navRequestsOnly');

  const modern = hasWorkplaceFeatures(user.companyId);
  const only = (...links: NavLink[]) => (modern ? links : []);
  const rotaLabel = isRtl ? 'ورديات الأسبوع' : 'Weekly shifts';
  const checklistsLabel = isRtl ? 'قوائم المهام' : 'Checklists';
  const meLabel = isRtl ? 'حسابي' : 'My TeamFlow';

  // Every screen lives in one of a few places, so nobody scans fourteen links.
  const spaces: Space[] = isAdmin
    ? [
        { id: 'today', label: isRtl ? 'اليوم' : 'Today', icon: 'fa-sun', links: [{ path: '/', label: t('navHome') }, { path: '/admin/active', label: t('navActive') }, ...only({ path: '/checklists', label: checklistsLabel }, { path: '/me', label: meLabel }), { path: '/history', label: t('navMyLogs') }] },
        { id: 'requests', label: requestsLabel, icon: 'fa-inbox', links: [{ path: '/requests', label: requestsLabel }, { path: '/admin/workflows', label: t('navWorkflows') }] },
        { id: 'people', label: isRtl ? 'الفريق' : 'People', icon: 'fa-users', links: [{ path: '/admin/users', label: t('navStaff') }, ...only({ path: '/rota', label: rotaLabel }, { path: '/admin/documents', label: isRtl ? 'الوثائق' : 'Documents' }), { path: '/admin/shifts', label: modern ? (isRtl ? 'الدوام الثابت' : 'Fixed hours') : t('navSchedules') }, ...only({ path: '/admin/fixes', label: isRtl ? 'أوقات للمراجعة' : 'Times to check' }), { path: '/admin/location', label: t('navWorksite') }, { path: '/admin/broadcasts', label: t('navNotices') }] },
        { id: 'pay', label: isRtl ? 'الرواتب' : 'Pay', icon: 'fa-wallet', links: [{ path: '/admin', label: t('navReports') }, { path: '/admin/payroll-settings', label: isRtl ? 'سياسة الرواتب' : 'Payroll Policy' }, { path: '/admin/logs-export', label: t('navLogExport') }] },
        { id: 'company', label: isRtl ? 'الشركة' : 'Company', icon: 'fa-building', links: [{ path: '/settings', label: t('navSettings') }, ...(isDemo ? [] : [{ path: '/admin/billing', label: isRtl ? 'الفوترة والاشتراك' : 'Billing' }])] },
      ]
    : !modern
    ? [
        { id: 'today', label: t('navHome'), icon: 'fa-sun', links: [{ path: '/', label: t('navHome') }] },
        { id: 'requests', label: requestsLabel, icon: 'fa-inbox', links: [{ path: '/requests', label: requestsLabel }] },
        { id: 'logs', label: t('navMyLogs'), icon: 'fa-clock-rotate-left', links: [{ path: '/history', label: t('navMyLogs') }] },
        { id: 'company', label: t('navSettings'), icon: 'fa-gear', links: [{ path: '/settings', label: t('navSettings') }] },
      ]
    : [
        { id: 'today', label: t('navHome'), icon: 'fa-sun', links: [{ path: '/', label: t('navHome') }, ...(hasTeam ? [{ path: '/team', label: isRtl ? 'فريقي' : 'My team' }] : []), { path: '/checklists', label: checklistsLabel }] },
        { id: 'requests', label: requestsLabel, icon: 'fa-inbox', links: [{ path: '/requests', label: requestsLabel }] },
        { id: 'rota', label: isRtl ? 'الورديات' : 'Shifts', icon: 'fa-calendar-week', links: [{ path: '/rota', label: rotaLabel }] },
        { id: 'me', label: isRtl ? 'حسابي' : 'Me', icon: 'fa-user', links: [{ path: '/me', label: meLabel }, { path: '/history', label: t('navMyLogs') }, { path: '/settings', label: t('navSettings') }] },
      ];
  if (isPlatformOwner) {
    spaces[spaces.length - 1].links.push({ path: '/control', label: isRtl ? 'لوحة التحكم' : 'Control panel' }, { path: '/platform-admin', label: isRtl ? 'أدوات الفوترة' : 'Billing tools' });
  }

  const current = spaces.find((s) => s.links.some((l) => l.path === location.pathname)) || spaces[0];
  const badge = (id: string) => (id === 'requests' && pendingApprovalsCount > 0 ? <span className="count-dot">{pendingApprovalsCount > 99 ? '99+' : pendingApprovalsCount}</span> : null);

  const subsRef = useRef<HTMLElement>(null);
  useEffect(() => { subsRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'center' }); }, [location.pathname]);

  const [installOpen, setInstallOpen] = useState(iconStepsReady); // the page was loaded again for the steps
  const [accountOpen, setAccountOpen] = useState(false);
  const accountRef = useRef<HTMLDivElement>(null);
  useEffect(() => { setAccountOpen(false); }, [location.pathname]);
  useEffect(() => {
    if (!accountOpen) return;
    const away = (e: MouseEvent) => { if (!accountRef.current?.contains(e.target as Node)) setAccountOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setAccountOpen(false); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [accountOpen]);

  const avatar = user.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(user.name || 'User')}`;

  return (
    <>
      <header className="bar on-navy print:hidden">
        <div className="max-w-[86rem] mx-auto h-16 px-4 md:px-8 flex items-center justify-between gap-4">
          <Link to="/" aria-label={t('navHome')} className="shrink-0"><BrandLogo variant="full" theme="dark" size="sm" /></Link>
          <nav aria-label={isRtl ? 'الأقسام' : 'Sections'} className="hidden min-[900px]:flex items-center gap-1">
            {spaces.map((s) => (
              <Link key={s.id} to={s.links[0].path} data-tour={`space-${s.id}`} className="space" aria-current={s.id === current.id ? 'true' : undefined}>
                <span>{s.label}</span>{badge(s.id)}
              </Link>
            ))}
          </nav>
          <div className="flex items-center gap-2 shrink-0">
            {modern && <HelpAssistant who={isAdmin ? 'admin' : 'staff'} />}
            <NotificationBell user={user} notifications={notifications} pendingApprovalsCount={pendingApprovalsCount} align="end" compact />
            <span className="hidden sm:block"><LanguageSelector align="end" light /></span>
            <div className="relative" ref={accountRef}>
              <button type="button" onClick={() => setAccountOpen((o) => !o)} aria-expanded={accountOpen} aria-label={isRtl ? 'الحساب' : 'Account'} className="block rounded-full">
                <img src={avatar} alt="" className="w-10 h-10 rounded-full object-cover border-2 border-white" />
              </button>
              {accountOpen && (
                <div className="absolute end-0 top-full mt-3 w-72 bg-white text-slate-900 rounded-2xl shadow-2xl p-5 space-y-4 text-start z-[180]">
                  <div>
                    <p className="text-lg font-semibold truncate">{user.name || 'User'}</p>
                    <p className="text-sm text-slate-500">{isAdmin ? t('admin') : t('employee')}</p>
                  </div>
                  {isAdmin && (
                    <label className="block text-sm text-slate-600">
                      {t('activeCompany') || 'Active Company'}
                      <select value={user.companyId || 'ABSAR'} onChange={handleCompanySwitch} className="mt-1.5 w-full h-11 px-3 bg-slate-100 rounded-xl font-medium text-slate-900 cursor-pointer">
                        <option value={user.companyId}>{user.company || user.companyId}</option>
                        {(user.allowedCompanies || []).filter((c) => c !== user.companyId).map((c) => <option key={c} value={c}>{c}</option>)}
                      </select>
                    </label>
                  )}
                  <div className="sm:hidden flex"><LanguageSelector align="start" fullWidth /></div>
                  {modern && !isDemo && window.matchMedia?.('(pointer: coarse)').matches && (
                    <button type="button" onClick={() => { setAccountOpen(false); onScan(); }} className="w-full min-h-[3rem] px-4 rounded-xl bg-slate-100 font-medium flex items-center gap-3 text-start"><i className="fa-solid fa-qrcode text-xl w-7 text-center" aria-hidden="true"></i>{isRtl ? 'تسجيل الدخول على كمبيوتر' : 'Sign in on a computer'}</button>
                  )}
                  {isDemo ? null : modern ? <InstallMenuItem onOpen={() => { setAccountOpen(false); setInstallOpen(true); }} /> : <PWAInstallButton />}
                  <button type="button" onClick={onLogout} className="w-full h-11 rounded-xl bg-slate-100 hover:bg-rose-50 text-rose-700 font-medium">{isDemo ? (isRtl ? 'الخروج من التجربة' : 'Leave the demo') : t('navSignOut')}</button>
                  {buildTime && !isDemo && (
                    <p className="text-sm text-slate-500">
                      {isRtl ? 'الإصدار' : 'Version'} <span dir="ltr">{new Date(buildTime).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                      {isAdmin && modern && lastSignIn() && <span className="block">{isRtl ? 'آخر تسجيل دخول' : 'Last sign-in'}: <span dir="ltr">{lastSignIn()}</span></span>}
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {installOpen && <InstallSheet onClose={() => { leaveIconSteps(); setInstallOpen(false); }} />}

      {current.links.length > 1 && (
        <nav ref={subsRef} aria-label={current.label} className="subs max-w-[86rem] mx-auto px-4 md:px-8 pt-4 print:hidden">
          {current.links.map((l) => <Link key={l.path} to={l.path} className="sub" aria-current={l.path === location.pathname ? 'page' : undefined}>{l.label}</Link>)}
        </nav>
      )}

      <nav aria-label={isRtl ? 'الأقسام' : 'Sections'} className="tabbar on-navy print:hidden">
        {spaces.map((s) => (
          <Link key={s.id} to={s.links[0].path} data-tour={`space-${s.id}`} aria-current={s.id === current.id ? 'true' : undefined}>
            <i className={`fa-solid ${s.icon} text-lg`} aria-hidden="true"></i><span className="truncate max-w-full px-1">{s.label}</span>{badge(s.id)}
          </Link>
        ))}
      </nav>
    </>
  );
};

const signInCode = (url: string) => { const code = url.split('#/q/')[1] || ''; return readCode(code) ? code : null; };

const App: React.FC = () => {
  const { t, isRtl } = useLanguage();
  const [user, setUser] = useState<User | null>(null);
  // An invite opens even when someone else is signed in on this device
  const [openInvite, setOpenInvite] = useState(() => window.location.hash.startsWith('#/login?invite='));
  // 'scan' opens the camera; anything else is the code of a computer that wants to sign in.
  // Read at once: the router replaces an address it does not know before the account has loaded.
  const [approval, setApproval] = useState<string | null>(() => signInCode(window.location.href));
  useEffect(() => {
    const look = (e: HashChangeEvent) => { const code = signInCode(e.newURL); if (code) setApproval(code); };
    window.addEventListener('hashchange', look);
    return () => window.removeEventListener('hashchange', look);
  }, []);
  const [history, setHistory] = useState<AttendanceRecord[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);
  const [showPwaFirstOpenModal, setShowPwaFirstOpenModal] = useState(false);
  const [pwaPromptBusy, setPwaPromptBusy] = useState(false);
  const seenNotifIdsRef = useRef<Set<string> | null>(null);
  const pwaFirstOpenAttemptedRef = useRef(false);
  const [subscription, setSubscription] = useState<SubscriptionRecord | null>(null);
  const [isPlatformOwner, setIsPlatformOwner] = useState(false);
  const [showOwnerWelcome, setShowOwnerWelcome] = useState(false);

  // Supervisors get a view of the people who report to them
  const [hasTeam, setHasTeam] = useState(false);
  useEffect(() => {
    setHasTeam(false);
    if (!user || user.role === 'admin' || !hasWorkplaceFeatures(user.companyId) || user.isKiosk || user.disabled || user.activationStatus === 'pending') return;
    let gone = false;
    teamService.hasTeam().then((yes) => { if (!gone) setHasTeam(yes); }).catch((e) => console.warn('Team check:', e));
    return () => { gone = true; };
  }, [user?.id, user?.companyId, user?.role]);

  const isAccountBlocked = Boolean(user && (user.disabled || user.activationStatus === 'pending'));

  const refreshData = useCallback(async () => {
    if (!user || user.disabled || user.activationStatus === 'pending') return;
    try {
      const h = await dataService.getAttendanceHistory(user.id);
      setHistory(h);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [user]);

  const refreshUser = useCallback(async () => {
    if (!user) return null;
    try {
      const updatedUser = await dataService.getCurrentUserDoc(user.id);
      if (updatedUser) {
        setUser(updatedUser);
      }
      return updatedUser;
    } catch (err) {
      console.error("Failed to refresh user:", err);
      return null;
    }
  }, [user]);

  // Someone else signed in with this browser in another tab: this one closes instead of turning into their account
  const [replaced, setReplaced] = useState(false);
  const shown = useRef<string | null>(null);
  const closed = useRef(false);
  const closeTab = useCallback(() => { closed.current = true; setReplaced(true); setUser(null); }, []);
  useEffect(() => {
    shown.current = user?.id || null;
    if (user && !isDemo) tellOtherTabs(user.id);
  }, [user?.id]);
  useEffect(() => onSignInElsewhere((id) => { if (!isDemo && shown.current && shown.current !== id) closeTab(); }), [closeTab]);

  useEffect(() => {
    return dataService.initAuth((u) => {
      if (closed.current) return;
      if (u && shown.current && shown.current !== u.id) { closeTab(); return; }
      setUser(u);
      setStatusFeedback(null);
      setLoading(false);
    });
  }, []);

  // First time from a new iPhone icon: it brings a pass, so nobody signs in twice
  const [iconPass, setIconPass] = useState(iconStart.pass);
  const iconTried = useRef(false);
  useEffect(() => {
    if (loading || !iconPass || iconTried.current) return;
    iconTried.current = true;
    if (user) { setIconPass(''); return; }
    // A pass that was used or is too old leads to the sign-in page, with the company and email filled in
    const tooLong = window.setTimeout(() => setIconPass(''), 15000);
    teamService.openIconPass(iconPass)
      .then(setUser)
      .catch((err) => console.warn('Icon pass:', err))
      .finally(() => { window.clearTimeout(tooLong); setIconPass(''); });
  }, [loading, iconPass, user]);

  // iPhone: someone who uses Share without our steps still gets the company code in the icon
  const { way } = useInstall();
  const iconFor = !isDemo && way === 'iphone' && user && hasWorkplaceFeatures(user.companyId) && !user.isKiosk && !isAccountBlocked ? user : null;
  const iconSet = useRef(false);
  useEffect(() => {
    if (!iconFor && !iconSet.current) return;
    iconSet.current = Boolean(iconFor);
    keepCompanyInAddress(iconFor?.companyId || null, isRtl ? 'ar' : 'en');
  }, [iconFor?.companyId, isRtl]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const handleSwMessage = (event: MessageEvent) => {
      if (event?.data?.type === 'TEAMFLOW_NAVIGATE' && typeof event.data.hash === 'string') {
        const nextHash = event.data.hash.startsWith('#') ? event.data.hash : `#${event.data.hash}`;
        window.location.hash = nextHash;
      }
    };
    navigator.serviceWorker.addEventListener('message', handleSwMessage);
    return () => navigator.serviceWorker.removeEventListener('message', handleSwMessage);
  }, []);

  // Real-time In-App Notifications & Pending Approvals Count
  useEffect(() => {
    if (!user || user.disabled || user.activationStatus === 'pending') {
      setNotifications([]);
      setPendingApprovalsCount(0);
      seenNotifIdsRef.current = null;
      return;
    }

    seenNotifIdsRef.current = null;
    if (
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted' &&
      localStorage.getItem('attendancepro_optional_push') === 'enabled'
    ) {
      dataService
        .getNotificationCapabilities()
        .then((caps) => syncExistingPushSubscription(caps.vapidPublicKey))
        .catch(() => {});
    }

    const PWA_FIRST_OPEN_KEY = 'teamflow_pwa_first_open_prompted_v1';
    if (
      typeof window !== 'undefined' &&
      isStandalonePwa() &&
      // Elsewhere the tour and the card on Home ask, after saying what the alerts are for
      !hasWorkplaceFeatures(user.companyId) &&
      !pwaFirstOpenAttemptedRef.current &&
      localStorage.getItem(PWA_FIRST_OPEN_KEY) !== 'done'
    ) {
      pwaFirstOpenAttemptedRef.current = true;

      if ('geolocation' in navigator) {
        try {
          navigator.geolocation.getCurrentPosition(
            () => {},
            () => {},
            { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
          );
        } catch {
          // Ignore synchronous geolocation errors
        }
      }

      if ('Notification' in window) {
        if (Notification.permission === 'granted') {
          localStorage.setItem('attendancepro_optional_push', 'enabled');
          localStorage.setItem(PWA_FIRST_OPEN_KEY, 'done');
          dataService
            .getNotificationCapabilities()
            .then((caps) => syncExistingPushSubscription(caps.vapidPublicKey))
            .catch(() => {});
        } else if (Notification.permission === 'denied') {
          localStorage.setItem(PWA_FIRST_OPEN_KEY, 'done');
        } else {
          // Attempt automatic prompt (works on Android Chrome; iOS WebKit requires a tap gesture, so fall back to modal)
          (async () => {
            try {
              const perm = await Notification.requestPermission();
              if (perm === 'granted') {
                localStorage.setItem('attendancepro_optional_push', 'enabled');
                localStorage.setItem(PWA_FIRST_OPEN_KEY, 'done');
                const caps = await dataService.getNotificationCapabilities();
                await syncExistingPushSubscription(caps.vapidPublicKey);
              } else if (perm === 'denied') {
                localStorage.setItem(PWA_FIRST_OPEN_KEY, 'done');
              } else {
                setShowPwaFirstOpenModal(true);
              }
            } catch {
              if (Notification.permission === 'default') {
                setShowPwaFirstOpenModal(true);
              } else {
                localStorage.setItem(PWA_FIRST_OPEN_KEY, 'done');
              }
            }
          })();
        }
      } else {
        localStorage.setItem(PWA_FIRST_OPEN_KEY, 'done');
      }
    }

    const unsubNotifs = dataService.subscribeToNotifications(user.id, (items) => {
      setNotifications(items);

      if (seenNotifIdsRef.current === null) {
        seenNotifIdsRef.current = new Set(items.map((n) => n.id));
        return;
      }

      const newlyArrived = items.filter((n) => !n.read && !seenNotifIdsRef.current!.has(n.id));
      for (const n of items) {
        seenNotifIdsRef.current.add(n.id);
      }

      // Optional browser notification fallback only when real Web Push isn't subscribed
      if (
        newlyArrived.length > 0 &&
        typeof window !== 'undefined' &&
        'Notification' in window &&
        Notification.permission === 'granted' &&
        localStorage.getItem('attendancepro_optional_push') === 'enabled'
      ) {
        const latest = newlyArrived[0];
        hasActivePushSubscription().then(async (isPushSubActive) => {
          if (isPushSubActive) return;
          try {
            if ('serviceWorker' in navigator) {
              const reg = await navigator.serviceWorker.getRegistration();
              if (reg) {
                await reg.showNotification(latest.title, {
                  body: latest.message,
                  icon: '/pwa-192x192.png',
                  badge: '/pwa-192x192.png',
                  tag: `req-${latest.requestId}`,
                  data: { url: `/#${latest.link}` },
                });
                return;
              }
            }
            const browserNotif = new Notification(latest.title, {
              body: latest.message,
              tag: `req-${latest.requestId}`,
            });
            browserNotif.onclick = () => {
              window.focus();
              window.location.hash = `#${latest.link}`;
              browserNotif.close();
            };
          } catch {
            // Optional push fallback: ignore browsers requiring ServiceWorker registration for Notification()
          }
        });
      }
    });

    const unsubPending = dataService.subscribeToPendingApprovalsCount(user, (count) => {
      setPendingApprovalsCount(count);
    });

    return () => {
      unsubNotifs();
      unsubPending();
    };
  }, [user?.id, user?.companyId, user?.role, user?.disabled, user?.activationStatus, JSON.stringify(user?.workflowRoles || [])]);

  // Background Heartbeat: Check for auto-closures every minute
  useEffect(() => {
    if (!user || user.disabled || user.activationStatus === 'pending') return;

    const closeForgotten = async () => {
      let changed = false;
      if (user.role === 'admin') {
        changed = await dataService.processAllAutoClosures();
      } else {
        changed = await dataService.processAutoClosures(user.id);
      }
      
      if (changed) {
        refreshData();
      }
    };
    if (hasWorkplaceFeatures(user.companyId)) void closeForgotten();
    const heartbeat = setInterval(closeForgotten, 60000);

    return () => clearInterval(heartbeat);
  }, [user, refreshData]);

  useEffect(() => {
    if (user && !user.disabled && user.activationStatus !== 'pending') {
      refreshData();
    }
  }, [user, refreshData]);

  // Load company subscription status (for banner) & server-verified platform owner status
  useEffect(() => {
    if (!user || user.disabled || user.activationStatus === 'pending') {
      setSubscription(null);
      setIsPlatformOwner(false);
      setShowOwnerWelcome(false);
      return;
    }
    let cancelled = false;
    if (user.companyId) {
      dataService.getCompanySubscription(user.companyId).then((sub) => {
        if (cancelled) return;
        setSubscription(sub);
        if (
          user.role === 'admin' &&
          sub &&
          !sub.isInternal &&
          !isDemo &&
          user.companyId !== 'ABSAR' &&
          localStorage.getItem(`tf_welcome_done_${user.companyId}`) !== '1'
        ) {
          setShowOwnerWelcome(true);
        }
      });
    }
    saasApi
      .checkPlatformOwnerStatus()
      .then((res) => {
        if (!cancelled) setIsPlatformOwner(Boolean(res?.authorized));
      })
      .catch(() => {
        if (!cancelled) setIsPlatformOwner(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id, user?.companyId, user?.role, user?.disabled, user?.activationStatus]);

  const handleLogout = async () => {
    const keys = await Promise.race([
      getCurrentPushSubscriptionKeys().catch(() => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 800)),
    ]);
    await dataService.logout(keys?.endpoint);
    setUser(null);
    setStatusFeedback(null);
    setNotifications([]);
    setPendingApprovalsCount(0);
  };

  const handleCheckActivationStatus = async () => {
    if (checkingStatus) return;
    setCheckingStatus(true);
    setStatusFeedback(null);
    try {
      const updated = await refreshUser();
      if (!updated || updated.disabled || updated.activationStatus === 'pending') {
        setStatusFeedback(
          updated?.activationStatus === 'pending'
            ? t('accountStillPendingMsg')
            : t('accountSuspendedSub')
        );
      }
    } finally {
      setCheckingStatus(false);
    }
  };

  if (replaced) return <SignedInElsewhere />;

  if (loading || (iconPass && !user)) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-5 bg-slate-50 px-6">
        <BrandLogo variant="full" theme="light" size="lg" />
        <div
          className="w-8 h-8 border-[3px] border-brand/20 border-t-brand-accent rounded-full animate-spin"
          role="status"
          aria-label="Loading"
        />
        <SlowNote />
      </div>
    );
  }

  if (!user || openInvite) {
    return (
      <HashRouter>
        <OfflineIndicator />
        <ReloadPrompt />
        <Routes>
          {/* Opened from the home screen icon, people want to sign in, not read the website */}
          <Route path="/" element={isStandalonePwa() ? <Navigate to="/login" replace /> : <PublicWebsite section="home" />} />
          <Route path="/features" element={<PublicWebsite section="features" />} />
          <Route path="/pricing" element={<PublicWebsite section="pricing" />} />
          <Route path="/how-it-works" element={<PublicWebsite section="how-it-works" />} />
          <Route path="/faq" element={<PublicWebsite section="faq" />} />
          <Route path="/contact" element={<PublicWebsite section="contact" />} />
          <Route path="/terms" element={<PublicWebsite section="terms" />} />
          <Route path="/privacy" element={<PublicWebsite section="privacy" />} />
          <Route path="/get-started" element={<GetStartedCheckout />} />
          <Route path="/checkout/success" element={<CheckoutStatus mode="success" />} />
          <Route path="/checkout/pending" element={<CheckoutStatus mode="pending" />} />
          <Route path="/checkout/cancel" element={<CheckoutStatus mode="cancel" />} />
          <Route path="/checkout/failed" element={<CheckoutStatus mode="failed" />} />
          <Route path="/q/:code" element={<Navigate to="/login?scan=1" replace />} />
          <Route path="/login" element={<Login onLogin={(u) => { if (openInvite) window.location.hash = '#/'; setOpenInvite(false); setUser(u); }} />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        <HelpAssistant who="web" />
      </HashRouter>
    );
  }

  if (isAccountBlocked) {
    const isPending = user.activationStatus === 'pending';
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-100 px-4 md:px-8 safe-screen-pad relative" dir={isRtl ? 'rtl' : 'ltr'}>
        <div className="absolute safe-floating-top end-4 z-50">
          <LanguageSelector align="end" />
        </div>

        <div className="max-w-md w-full bg-white rounded-3xl shadow-2xl overflow-hidden animate-fadeIn">
          <div className="bg-brand px-8 py-7 text-center border-b-2 border-brand-accent/40">
            <div className="flex justify-center">
              <BrandLogo variant="full" theme="dark" size="lg" />
            </div>
          </div>

          <div className="p-8 space-y-6 text-center">
            <div
              className={`w-16 h-16 rounded-2xl mx-auto flex items-center justify-center text-2xl ${
                isPending
                  ? 'bg-amber-100 text-amber-600'
                  : 'bg-rose-100 text-rose-600'
              }`}
            >
              <i className={`fa-solid ${isPending ? 'fa-hourglass-half' : 'fa-ban'}`}></i>
            </div>

            <div className="space-y-2">
              <h1 className="text-xl font-semibold text-slate-900">
                {isPending ? t('pendingActivationTitle') : t('accountSuspendedTitle')}
              </h1>
              <p className="text-xs font-medium text-slate-600 leading-relaxed">
                {isPending ? t('pendingActivationSub') : t('accountSuspendedSub')}
              </p>
            </div>

            <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl text-start space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-900 truncate">{user.name}</span>
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-2xs font-medium shrink-0 animate-badgeIn ${
                    isPending ? 'bg-amber-100 text-amber-800 ' : 'bg-rose-100 text-rose-700'
                  }`}
                >
                  {isPending && <span className="status-dot-live w-1.5 h-1.5 text-amber-600" aria-hidden="true"></span>}
                  {isPending ? t('pendingBadge') : t('suspended')}
                </span>
              </div>
              <p className="text-xs font-medium text-slate-500 truncate" dir="ltr">{user.email}</p>
              <p className="text-2xs font-medium text-brand ">
                {user.company || user.companyId} ({user.companyId})
              </p>
            </div>

            {statusFeedback && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs font-medium text-amber-900 text-start flex items-start gap-2">
                <i className="fa-solid fa-circle-info text-amber-600 mt-0.5 shrink-0"></i>
                <span>{statusFeedback}</span>
              </div>
            )}

            <div className="space-y-2.5 pt-1">
              <button
                type="button"
                onClick={handleCheckActivationStatus}
                disabled={checkingStatus}
                className="w-full py-3.5 bg-brand text-white rounded-2xl font-semibold text-xs hover:bg-brand-hover transition shadow-lg disabled:opacity-50 inline-flex items-center justify-center gap-2"
              >
                {checkingStatus ? (
                  <>
                    <i className="fa-solid fa-circle-notch fa-spin"></i>
                    <span>{t('checkingStatusBtn')}</span>
                  </>
                ) : (
                  <>
                    <i className="fa-solid fa-rotate"></i>
                    <span>{t('checkStatusBtn')}</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleLogout}
                className="w-full py-3 bg-white border border-slate-200 text-rose-600 rounded-2xl font-medium text-xs hover:bg-rose-50 transition inline-flex items-center justify-center gap-2"
              >
                <i className="fa-solid fa-right-from-bracket"></i>
                <span>{t('navSignOut')}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const handleAllowPwaPermissions = async () => {
    setPwaPromptBusy(true);
    try {
      if (typeof window !== 'undefined' && 'Notification' in window) {
        const res = await enableOptionalPush(async () => {
          const caps = await dataService.getNotificationCapabilities();
          return caps?.vapidPublicKey || null;
        });
        if (res.permission === 'granted') {
          localStorage.setItem('attendancepro_optional_push', 'enabled');
        }
      }
      if (typeof navigator !== 'undefined' && 'geolocation' in navigator) {
        navigator.geolocation.getCurrentPosition(
          () => {},
          () => {},
          { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
        );
      }
    } catch {
      // Non-fatal: user may decline OS prompt
    } finally {
      localStorage.setItem('teamflow_pwa_first_open_prompted_v1', 'done');
      setShowPwaFirstOpenModal(false);
      setPwaPromptBusy(false);
    }
  };

  const handleDismissPwaPermissions = () => {
    localStorage.setItem('teamflow_pwa_first_open_prompted_v1', 'done');
    setShowPwaFirstOpenModal(false);
  };

  const modern = hasWorkplaceFeatures(user.companyId);
  if (modern && user.isKiosk && user.role !== 'admin') return <KioskScreen user={user} onLogout={handleLogout} />;

  return (
    <HashRouter>
      <OfflineIndicator />
      {!isDemo && <ReloadPrompt />}
      {showPwaFirstOpenModal && typeof document !== 'undefined' && createPortal(
        <div
          className="fixed inset-0 z-[260] bg-slate-950/45 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-6 print:hidden animate-backdropIn"
          style={{
            paddingTop: 'max(0.75rem, env(safe-area-inset-top))',
            paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))',
          }}
          dir={isRtl ? 'rtl' : 'ltr'}
        >
          <div className="bg-white w-full max-w-md max-h-[calc(100dvh-1.5rem)] sm:max-h-[min(90dvh,calc(100dvh-3rem))] rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col animate-scaleIn">
            <div className="p-4 sm:p-6 space-y-4 overflow-y-auto overscroll-contain flex-1 min-h-0">
              <div className="flex items-start gap-3 text-start">
                <div className="w-11 h-11 rounded-2xl bg-brand text-white flex items-center justify-center shrink-0 shadow-sm">
                  <i className="fa-solid fa-bell text-lg"></i>
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="text-base font-semibold text-slate-900">{t('pwaFirstOpenTitle')}</h3>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">{t('pwaFirstOpenSub')}</p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80 flex items-center gap-2.5 text-start min-w-0">
                  <i className="fa-solid fa-location-dot text-brand text-sm shrink-0"></i>
                  <span className="text-xs font-medium text-slate-800 truncate">{t('pwaFirstOpenLocation')}</span>
                </div>
                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80 flex items-center gap-2.5 text-start min-w-0">
                  <i className="fa-solid fa-mobile-screen-button text-brand text-sm shrink-0"></i>
                  <span className="text-xs font-medium text-slate-800 truncate">{t('pwaFirstOpenPush')}</span>
                </div>
              </div>
            </div>

            <div className="px-4 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-4 bg-slate-50 border-t border-slate-100 grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2.5 shrink-0">
              <button
                type="button"
                onClick={handleDismissPwaPermissions}
                disabled={pwaPromptBusy}
                className="h-11 sm:h-10 sm:px-4 rounded-xl border border-slate-200 bg-white text-slate-600 text-xs font-medium hover:bg-slate-50 disabled:opacity-50"
              >
                {t('pwaFirstOpenLaterBtn')}
              </button>
              <button
                type="button"
                onClick={handleAllowPwaPermissions}
                disabled={pwaPromptBusy}
                className="h-11 sm:h-10 sm:px-5 rounded-xl bg-brand text-white text-xs font-medium hover:bg-brand-hover disabled:opacity-50 inline-flex items-center justify-center gap-2 shadow-sm"
              >
                {pwaPromptBusy ? (
                  <i className="fa-solid fa-circle-notch fa-spin"></i>
                ) : (
                  <i className="fa-solid fa-check"></i>
                )}
                <span>{t('pwaFirstOpenAllowBtn')}</span>
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
      {showOwnerWelcome && user.companyId && (
        <OwnerWelcomeModal
          companyName={user.company || user.companyId}
          companyId={user.companyId}
          onDismiss={() => {
            localStorage.setItem(`tf_welcome_done_${user.companyId}`, '1');
            setShowOwnerWelcome(false);
          }}
        />
      )}
      {approval && <PhoneApproval key={approval} code={approval === 'scan' ? null : approval} onClose={() => setApproval(null)} />}
      {modern && user.role !== 'admin' && <WelcomeTour key={user.id} user={user} onRefreshUser={refreshUser} />}
      <div className="min-h-screen bg-slate-50 overflow-x-clip">
        <Navigation
          user={user}
          notifications={notifications}
          pendingApprovalsCount={pendingApprovalsCount}
          onLogout={handleLogout}
          onRefreshUser={refreshUser}
          isPlatformOwner={isPlatformOwner}
          hasTeam={hasTeam}
          onScan={() => setApproval('scan')}
        />
        <main className="safe-main-offset min-w-0">
          <div className="w-full max-w-[86rem] mx-auto px-4 md:px-8 pt-4 md:pt-6 min-w-0">
            <SubscriptionBanner subscription={subscription} isAdmin={user.role === 'admin'} />
            <PendingApprovalsBanner count={pendingApprovalsCount} />
            <Routes>
              <Route path="/" element={<Dashboard user={user} history={history} onAction={refreshData} onRefreshUser={refreshUser} />} />
              <Route path="/requests" element={<RequestsHub user={user} />} />
              <Route path="/history" element={<History history={history} user={user} onRefresh={refreshData} />} />
              {modern && <Route path="/me" element={<MyTeamFlow user={user} history={history} onRefreshUser={refreshUser} />} />}
              {modern && <Route path="/rota" element={<Rota user={user} />} />}
              {modern && <Route path="/checklists" element={<Checklists user={user} />} />}
              {modern && user.role !== 'admin' && <Route path="/team" element={<TeamToday user={user} />} />}
              <Route path="/settings" element={<Settings user={user} onRefreshUser={refreshUser} />} />
              {user.role === 'admin' && (
                <>
                  <Route path="/admin" element={<AdminReports />} />
                  <Route path="/admin/payroll-settings" element={<AdminPayrollSettings currentUser={user} />} />
                  <Route path="/admin/logs-export" element={<AdminLogExport />} />
                  <Route path="/admin/active" element={<ActiveEmployees />} />
                  <Route path="/admin/location" element={<AdminLocationSettings />} />
                  <Route path="/admin/users" element={<AdminUserManagement currentUser={user} onRefreshUser={refreshUser} />} />
                  <Route path="/admin/workflows" element={<WorkflowManagement currentUser={user} />} />
                  <Route path="/admin/shifts" element={<AdminShiftManagement />} />
                  {modern && <Route path="/admin/documents" element={<StaffDocuments />} />}
                  {modern && <Route path="/admin/fixes" element={<AttendanceFixes user={user} />} />}
                  <Route path="/admin/broadcasts" element={<AdminBroadcastManagement />} />
                  {!isDemo && <Route path="/admin/billing" element={<BillingDashboard user={user} />} />}
                </>
              )}
              {/* Always listed, so a link from an email works at once. The server decides who gets the figures. */}
              <Route path="/control" element={<ControlPanel />} />
              {isPlatformOwner && (
                <Route path="/platform-admin" element={<PlatformOwnerDashboard />} />
              )}
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </div>
        </main>
      </div>
    </HashRouter>
  );
};

export default App;
