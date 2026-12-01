import React, { useState, useEffect, useCallback, useRef } from 'react';
import * as ReactRouterDOM from 'react-router-dom';
import { dataService } from './services/dataService';
import { AppNotification, AttendanceRecord, User } from './types';
import Dashboard from './components/Dashboard';
import History from './components/History';
import AdminReports from './components/AdminReports';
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
import { userHasApprovalRole } from './utils/workflowEngine';
import {
  getCurrentPushSubscriptionKeys,
  hasActivePushSubscription,
  syncExistingPushSubscription,
} from './utils/pushClient';

const { HashRouter, Routes, Route, Link, useLocation, Navigate } = ReactRouterDOM as any;

const PendingApprovalsBanner = ({ count }: { count: number }) => {
  const location = useLocation();
  const { t, isRtl } = useLanguage();

  if (count <= 0 || location.pathname === '/requests') {
    return null;
  }

  return (
    <div
      dir={isRtl ? 'rtl' : 'ltr'}
      className="mb-6 bg-indigo-50 border border-indigo-200 rounded-2xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 print:hidden"
    >
      <div className="flex items-center gap-3 min-w-0 text-start">
        <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white font-black text-sm flex items-center justify-center shrink-0 tabular-nums shadow-sm">
          {count}
        </div>
        <div className="min-w-0">
          <p className="text-sm font-black text-indigo-950 truncate">{t('pendingApprovalsAlertTitle')}</p>
          <p className="text-xs text-indigo-700 truncate">{t('pendingApprovalsBannerSub')}</p>
        </div>
      </div>
      <Link
        to="/requests?tab=approvals"
        className="h-9 px-4 bg-indigo-600 text-white rounded-xl text-xs font-bold hover:bg-indigo-700 transition-all inline-flex items-center justify-center gap-2 whitespace-nowrap self-start sm:self-auto"
      >
        <span>{t('reviewPendingBtn')}</span>
        <i className={`fa-solid ${isRtl ? 'fa-arrow-left' : 'fa-arrow-right'} text-[11px]`}></i>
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
  collapsed = false,
  onToggleCollapse,
}: {
  user: User;
  notifications: AppNotification[];
  pendingApprovalsCount: number;
  onLogout: () => void;
  onRefreshUser?: () => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}) => {
  const location = useLocation();
  const navRef = useRef<HTMLDivElement>(null);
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

  const links = [
    { path: '/', label: t('navHome'), icon: 'fa-house' },
    { path: '/requests', label: hasApprovalRole || pendingApprovalsCount > 0 ? t('navRequests') : t('navRequestsOnly'), icon: 'fa-inbox' },
    { path: '/history', label: t('navMyLogs'), icon: 'fa-list' },
  ];

  if (user.role === 'admin') {
    links.push({ path: '/admin', label: t('navReports'), icon: 'fa-chart-pie' });
    links.push({ path: '/admin/logs-export', label: t('navLogExport'), icon: 'fa-file-export' });
    links.push({ path: '/admin/active', label: t('navActive'), icon: 'fa-user-clock' });
    links.push({ path: '/admin/broadcasts', label: t('navNotices'), icon: 'fa-bullhorn' });
    links.push({ path: '/admin/users', label: t('navStaff'), icon: 'fa-users-gear' });
    links.push({ path: '/admin/workflows', label: t('navWorkflows'), icon: 'fa-diagram-project' });
    links.push({ path: '/admin/shifts', label: t('navSchedules'), icon: 'fa-calendar-day' });
    links.push({ path: '/admin/location', label: t('navWorksite'), icon: 'fa-location-dot' });
  }

  // Settings is always the very last tab
  links.push({ path: '/settings', label: t('navSettings'), icon: 'fa-gears' });

  return (
    <>
      {/* Mobile Top Bar */}
      <div className="md:hidden fixed top-0 left-0 right-0 bg-white/95 backdrop-blur-md border-b border-slate-200 z-[90] print:hidden shadow-sm safe-top-header">
        <div className="h-14 flex items-center justify-between gap-2 px-3 sm:px-4">
          <div className="flex items-center min-w-0">
            <BrandLogo variant="full" theme="light" size="sm" />
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <NotificationBell
              user={user}
              notifications={notifications}
              pendingApprovalsCount={pendingApprovalsCount}
              align="end"
              compact
            />
            <PWAInstallButton compact />
            <LanguageSelector align="end" />
          </div>
        </div>
      </div>

      <nav className={`fixed bottom-0 left-0 right-0 bg-white/95 backdrop-blur-md border-t border-slate-200 z-[100] md:top-0 md:bottom-auto md:flex-col ${collapsed ? 'md:w-20' : 'md:w-64'} md:h-screen md:border-t-0 md:justify-start md:py-6 md:z-50 print:hidden shadow-[0_-4px_20px_rgba(0,0,0,0.05)] md:shadow-none transition-[width] duration-200 safe-bottom-nav flex ${
        isRtl 
          ? 'md:right-0 md:left-auto md:border-l' 
          : 'md:left-0 md:right-auto md:border-r'
      }`}>
        <div className={`hidden md:flex flex-col ${collapsed ? 'px-3 items-center' : 'px-5'} mb-5 flex-shrink-0`}>
          {collapsed ? (
            <div className="flex flex-col items-center gap-3 mb-4 w-full">
              <BrandLogo variant="compact" theme="light" size="md" />
              {onToggleCollapse && (
                <button
                  type="button"
                  onClick={onToggleCollapse}
                  aria-label={isRtl ? 'توسيع القائمة الجانبية' : 'Expand sidebar'}
                  title={isRtl ? 'توسيع القائمة الجانبية' : 'Expand sidebar'}
                  className="w-8 h-8 rounded-xl border border-slate-200 text-slate-400 hover:text-[#142D4E] hover:bg-slate-50 flex items-center justify-center transition-colors"
                >
                  <i className={`fa-solid ${isRtl ? 'fa-chevron-left' : 'fa-chevron-right'} text-xs`}></i>
                </button>
              )}
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 mb-4">
              <BrandLogo variant="full" theme="light" size="md" />
              {onToggleCollapse && (
                <button
                  type="button"
                  onClick={onToggleCollapse}
                  aria-label={isRtl ? 'طي القائمة الجانبية' : 'Collapse sidebar'}
                  title={isRtl ? 'طي القائمة الجانبية' : 'Collapse sidebar'}
                  className="w-8 h-8 rounded-xl border border-slate-200 text-slate-400 hover:text-[#142D4E] hover:bg-slate-50 flex items-center justify-center transition-colors shrink-0"
                >
                  <i className={`fa-solid ${isRtl ? 'fa-chevron-right' : 'fa-chevron-left'} text-xs`}></i>
                </button>
              )}
            </div>
          )}

          {collapsed ? (
            <div className="flex flex-col items-center gap-3 mb-2">
              <NotificationBell
                user={user}
                notifications={notifications}
                pendingApprovalsCount={pendingApprovalsCount}
                align="start"
                compact
              />
              <img
                src={user.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(user.name || 'User')}`}
                className="w-9 h-9 rounded-full border-2 border-white shadow-sm object-cover shrink-0"
                alt={user.name || 'User'}
                title={user.name || 'User'}
              />
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2 mb-4">
                <LanguageSelector align="start" fullWidth />
                <NotificationBell
                  user={user}
                  notifications={notifications}
                  pendingApprovalsCount={pendingApprovalsCount}
                  align="start"
                  compact
                />
              </div>
              <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200/80 flex items-center gap-3">
                <img src={user.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(user.name || 'User')}`} className="w-9 h-9 rounded-full border-2 border-white shadow-sm object-cover shrink-0" alt="U" />
                <div className="flex-1 min-w-0 text-start">
                  <p className="text-xs font-black text-slate-900 truncate">{user.name || 'User'}</p>
                  <p className="text-[10px] font-black text-indigo-500 uppercase tracking-widest">{user.role === 'admin' ? t('admin') : t('employee')}</p>
                </div>
              </div>
              {user.role === 'admin' && (
                <div className="mt-3 px-1 text-start">
                  <label className="block text-[8px] font-black text-slate-400 uppercase tracking-widest mb-1 ms-1">{t('activeCompany') || "Active Company"}</label>
                  <select
                    value={user.companyId || 'ABSAR'}
                    onChange={handleCompanySwitch}
                    className="w-full px-3 py-2 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl font-bold text-xs text-slate-700 outline-none cursor-pointer transition-all"
                  >
                    <option value={user.companyId}>{user.company || user.companyId}</option>
                    {(user.allowedCompanies || []).filter(c => c !== user.companyId).map(c => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
              )}
            </>
          )}
        </div>

        <div 
          ref={navRef}
          className="flex flex-row md:flex-col overflow-x-auto overflow-y-hidden md:overflow-y-auto md:overflow-x-hidden md:flex-1 no-scrollbar flex-nowrap items-center md:items-stretch px-2 md:px-3 py-1 md:py-0 w-full"
          style={{ WebkitOverflowScrolling: 'touch', justifyContent: 'flex-start' }}
        >
          {links.map((link) => {
            const showPendingBadge = link.path === '/requests' && pendingApprovalsCount > 0;
            return (
              <Link
                key={link.path}
                to={link.path}
                title={collapsed ? link.label : undefined}
                aria-label={link.label}
                className={`relative flex flex-col md:flex-row items-center ${
                  collapsed ? 'justify-center md:px-0' : 'justify-center md:justify-start md:px-5 md:gap-4'
                } space-y-1 md:space-y-0 px-4 py-2.5 md:py-3.5 rounded-2xl transition-all duration-300 flex-shrink-0 md:flex-shrink-1 min-w-[80px] md:min-w-0 md:w-full ${
                  location.pathname === link.path ? 'text-indigo-600 md:bg-indigo-50/80 font-bold scale-105 md:scale-100' : 'text-slate-400 hover:text-indigo-600 hover:bg-slate-50'
                }`}
              >
                <i className={`fa-solid ${link.icon} text-lg md:text-xl`}></i>
                <span className={`text-[10px] md:text-[15px] font-bold md:font-semibold whitespace-nowrap tracking-tight flex-1 text-start ${collapsed ? 'md:hidden' : ''}`}>
                  {link.label}
                </span>
                {showPendingBadge && (
                  <span className={`absolute top-1.5 end-3 ${collapsed ? 'md:top-1.5 md:end-2' : 'md:static'} px-1.5 py-0.5 rounded-full bg-indigo-600 text-white text-[10px] font-black leading-none tabular-nums`}>
                    {pendingApprovalsCount > 99 ? '99+' : pendingApprovalsCount}
                  </span>
                )}
              </Link>
            );
          })}
          
          <button onClick={onLogout} className="flex flex-col md:hidden items-center justify-center space-y-1 px-4 py-2.5 rounded-2xl text-rose-500 flex-shrink-0 min-w-[80px]">
            <i className="fa-solid fa-right-from-bracket text-lg"></i>
            <span className="text-[10px] font-bold whitespace-nowrap tracking-tight">{t('navSignOut')}</span>
          </button>
        </div>

        <div className={`hidden md:block mt-auto ${collapsed ? 'px-3' : 'px-6'} pt-4 border-t border-slate-50 flex-shrink-0`}>
          {!collapsed && <PWAInstallButton />}
          <button
            onClick={onLogout}
            title={collapsed ? t('navSignOut') : undefined}
            aria-label={t('navSignOut')}
            className={`w-full flex items-center ${collapsed ? 'justify-center px-0' : 'gap-4 px-5'} py-3.5 rounded-2xl text-rose-500 hover:bg-rose-50 transition-all font-bold`}
          >
            <i className="fa-solid fa-right-from-bracket text-xl"></i>
            {!collapsed && <span className="text-[15px] tracking-tight">{t('navSignOut')}</span>}
          </button>
        </div>
      </nav>
    </>
  );
};

const App: React.FC = () => {
  const { t, isRtl } = useLanguage();
  const [user, setUser] = useState<User | null>(null);
  const [history, setHistory] = useState<AttendanceRecord[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const seenNotifIdsRef = useRef<Set<string> | null>(null);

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

  useEffect(() => {
    dataService.initAuth((u) => {
      setUser(u);
      setStatusFeedback(null);
      setLoading(false);
    });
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

    const heartbeat = setInterval(async () => {
      let changed = false;
      if (user.role === 'admin') {
        changed = await dataService.processAllAutoClosures();
      } else {
        changed = await dataService.processAutoClosures(user.id);
      }
      
      if (changed) {
        refreshData();
      }
    }, 60000);

    return () => clearInterval(heartbeat);
  }, [user, refreshData]);

  useEffect(() => {
    if (user && !user.disabled && user.activationStatus !== 'pending') {
      refreshData();
    }
  }, [user, refreshData]);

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

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-5 bg-slate-50 px-6">
        <BrandLogo variant="full" theme="light" size="lg" />
        <div
          className="w-8 h-8 border-[3px] border-[#142D4E]/20 border-t-[#14B8A6] rounded-full animate-spin"
          role="status"
          aria-label="Loading"
        />
      </div>
    );
  }

  if (!user) {
    return <Login onLogin={setUser} />;
  }

  if (isAccountBlocked) {
    const isPending = user.activationStatus === 'pending';
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-100 px-4 md:px-8 safe-screen-pad relative" dir={isRtl ? 'rtl' : 'ltr'}>
        <div className="absolute safe-floating-top end-4 z-50">
          <LanguageSelector align="end" />
        </div>

        <div className="max-w-md w-full bg-white rounded-[2.5rem] shadow-2xl shadow-slate-200 overflow-hidden animate-fadeIn">
          <div className="bg-[#142D4E] px-8 py-7 text-center border-b-2 border-[#14B8A6]/40">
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
              <h1 className="text-xl font-black text-slate-900">
                {isPending ? t('pendingActivationTitle') : t('accountSuspendedTitle')}
              </h1>
              <p className="text-xs font-medium text-slate-600 leading-relaxed">
                {isPending ? t('pendingActivationSub') : t('accountSuspendedSub')}
              </p>
            </div>

            <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl text-start space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-black text-slate-900 truncate">{user.name}</span>
                <span
                  className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider shrink-0 ${
                    isPending ? 'bg-amber-100 text-amber-800' : 'bg-rose-100 text-rose-700'
                  }`}
                >
                  {isPending ? t('pendingBadge') : t('suspended')}
                </span>
              </div>
              <p className="text-xs font-medium text-slate-500 truncate" dir="ltr">{user.email}</p>
              <p className="text-[11px] font-bold text-indigo-600 uppercase tracking-wider">
                {user.company || user.companyId} ({user.companyId})
              </p>
            </div>

            {statusFeedback && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs font-bold text-amber-900 text-start flex items-start gap-2">
                <i className="fa-solid fa-circle-info text-amber-600 mt-0.5 shrink-0"></i>
                <span>{statusFeedback}</span>
              </div>
            )}

            <div className="space-y-2.5 pt-1">
              <button
                type="button"
                onClick={handleCheckActivationStatus}
                disabled={checkingStatus}
                className="w-full py-3.5 bg-indigo-600 text-white rounded-2xl font-black text-xs uppercase tracking-wider hover:bg-indigo-700 transition-all shadow-lg shadow-indigo-200 disabled:opacity-50 inline-flex items-center justify-center gap-2"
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
                className="w-full py-3 bg-white border border-slate-200 text-rose-600 rounded-2xl font-bold text-xs uppercase tracking-wider hover:bg-rose-50 transition-all inline-flex items-center justify-center gap-2"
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

  return (
    <HashRouter>
      <OfflineIndicator />
      <ReloadPrompt />
      <div className="min-h-screen flex flex-col md:flex-row bg-slate-50 overflow-x-clip">
        <Navigation
          user={user}
          notifications={notifications}
          pendingApprovalsCount={pendingApprovalsCount}
          onLogout={handleLogout}
          onRefreshUser={refreshUser}
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((prev) => !prev)}
        />
        <main className={`flex-1 safe-main-offset min-w-0 md:min-h-screen transition-[padding] duration-200 ${
          isRtl
            ? (sidebarCollapsed ? 'md:pr-20 md:pl-0' : 'md:pr-64 md:pl-0')
            : (sidebarCollapsed ? 'md:pl-20 md:pr-0' : 'md:pl-64 md:pr-0')
        }`}>
          <div className="w-full max-w-6xl mx-auto px-4 md:px-6 pt-6 md:pt-10 min-w-0">
            <PendingApprovalsBanner count={pendingApprovalsCount} />
            <Routes>
              <Route path="/" element={<Dashboard user={user} history={history} onAction={refreshData} />} />
              <Route path="/requests" element={<RequestsHub user={user} />} />
              <Route path="/history" element={<History history={history} user={user} onRefresh={refreshData} />} />
              <Route path="/settings" element={<Settings user={user} onRefreshUser={refreshUser} />} />
              {user.role === 'admin' && (
                <>
                  <Route path="/admin" element={<AdminReports />} />
                  <Route path="/admin/logs-export" element={<AdminLogExport />} />
                  <Route path="/admin/active" element={<ActiveEmployees />} />
                  <Route path="/admin/location" element={<AdminLocationSettings />} />
                  <Route path="/admin/users" element={<AdminUserManagement currentUser={user} onRefreshUser={refreshUser} />} />
                  <Route path="/admin/workflows" element={<WorkflowManagement currentUser={user} />} />
                  <Route path="/admin/shifts" element={<AdminShiftManagement />} />
                  <Route path="/admin/broadcasts" element={<AdminBroadcastManagement />} />
                </>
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
