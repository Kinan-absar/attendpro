import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as ReactRouterDOM from 'react-router-dom';
import { AppNotification, NotificationCapabilities, User } from '../types';
import { dataService } from '../services/dataService';
import { useLanguage } from '../utils/LanguageContext';
import {
  disableOptionalPush,
  enableOptionalPush,
  getOptionalPushStatus,
  PushStatusResult,
} from '../utils/pushClient';

const { useNavigate } = ReactRouterDOM as any;

interface Props {
  user: User;
  notifications: AppNotification[];
  pendingApprovalsCount: number;
  align?: 'start' | 'end';
  compact?: boolean;
}

const NotificationBell: React.FC<Props> = ({
  user,
  notifications,
  pendingApprovalsCount,
  align = 'end',
  compact = false,
}) => {
  const { t, isRtl, language } = useLanguage();
  const navigate = useNavigate();
  const containerRef = useRef<HTMLDivElement>(null);

  const [open, setOpen] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [capabilities, setCapabilities] = useState<NotificationCapabilities | null>(null);
  const [pushStatus, setPushStatus] = useState<PushStatusResult | null>(null);
  const [togglingPush, setTogglingPush] = useState(false);
  const [pushNote, setPushNote] = useState<string | null>(null);

  const unreadIds = useMemo(
    () => notifications.filter((n) => !n.read).map((n) => n.id),
    [notifications]
  );
  const unreadCount = unreadIds.length;
  const badgeCount = unreadCount > 0 ? unreadCount : pendingApprovalsCount;

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    let active = true;
    (async () => {
      try {
        const caps = await dataService.getNotificationCapabilities();
        if (!active) return;
        setCapabilities(caps);
        const status = await getOptionalPushStatus(caps.vapidPublicKey);
        if (active) setPushStatus(status);
      } catch {
        const status = await getOptionalPushStatus(null);
        if (active) setPushStatus(status);
      }
    })();
    return () => {
      active = false;
    };
  }, [open, user.id]);

  const formatTimestamp = (d: Date) => {
    try {
      const diffMs = Date.now() - d.getTime();
      const diffMins = Math.floor(diffMs / 60000);
      if (diffMins < 1) return t('justNowLabel');
      if (diffMins < 60) return `${diffMins}${language === 'ar' ? 'د' : 'm'}`;
      const diffHrs = Math.floor(diffMins / 60);
      if (diffHrs < 24) return `${diffHrs}${language === 'ar' ? 'س' : 'h'}`;
      return d.toLocaleDateString(language === 'ar' ? 'ar-SA' : 'en-US', {
        month: 'short',
        day: 'numeric',
      });
    } catch {
      return '';
    }
  };

  const getTypeIcon = (type: AppNotification['type']) => {
    switch (type) {
      case 'account_activation_needed':
        return { icon: 'fa-user-clock', cls: 'bg-amber-100 text-amber-700' };
      case 'document_expiring':
        return { icon: 'fa-id-card', cls: 'bg-amber-100 text-amber-700' };
      case 'approval_needed':
        return { icon: 'fa-bell', cls: 'bg-brand-soft text-brand' };
      case 'step_approved':
        return { icon: 'fa-forward-step', cls: 'bg-sky-100 text-sky-600' };
      case 'request_returned':
        return { icon: 'fa-rotate-left', cls: 'bg-amber-100 text-amber-700' };
      case 'request_approved':
        return { icon: 'fa-circle-check', cls: 'bg-emerald-100 text-emerald-600' };
      case 'request_rejected':
        return { icon: 'fa-circle-xmark', cls: 'bg-rose-100 text-rose-600' };
      default:
        return { icon: 'fa-ban', cls: 'bg-slate-100 text-slate-600' };
    }
  };

  const handleOpenNotification = async (notif: AppNotification) => {
    setOpen(false);
    if (!notif.read) {
      dataService.markNotificationRead(notif.id).catch(() => {});
    }
    const target =
      notif.link && (notif.link.startsWith('/requests') || notif.link.startsWith('/admin/users') || notif.type === 'document_expiring')
        ? notif.link
        : `/requests?id=${encodeURIComponent(notif.requestId)}&category=${encodeURIComponent(notif.requestCategory)}`;
    navigate(target);
  };

  const handleMarkAllRead = async () => {
    if (unreadIds.length === 0 || markingAll) return;
    setMarkingAll(true);
    try {
      await dataService.markAllNotificationsRead(unreadIds);
    } finally {
      setMarkingAll(false);
    }
  };

  const handleReviewPending = () => {
    setOpen(false);
    navigate('/requests?tab=approvals');
  };

  const handleToggleOptionalPush = async () => {
    if (togglingPush) return;
    setPushNote(null);
    setTogglingPush(true);
    try {
      const isCurrentlyOn = Boolean(
        pushStatus?.permission === 'granted' && pushStatus.subscribed
      );

      let resolvedVapidKey = capabilities?.vapidPublicKey || null;
      if (isCurrentlyOn) {
        await disableOptionalPush();
        localStorage.removeItem('attendancepro_optional_push');
        setPushNote(t('pushDisabledNote'));
      } else {
        const res = await enableOptionalPush(async () => {
          if (resolvedVapidKey) return resolvedVapidKey;
          const caps = await dataService.getNotificationCapabilities();
          setCapabilities(caps);
          resolvedVapidKey = caps?.vapidPublicKey || null;
          return resolvedVapidKey;
        });
        if (res.permission === 'granted') {
          localStorage.setItem('attendancepro_optional_push', 'enabled');
          setPushNote(
            res.subscribedToWebPush
              ? t('pushEnabledNote')
              : res.pushError || t('pushResyncNeededNote')
          );
        } else {
          setPushNote(pushStatus?.inIframe ? t('pushIframeBlockedHint') : t('pushPermissionDeniedNote'));
        }
      }
      const nextStatus = await getOptionalPushStatus(resolvedVapidKey);
      setPushStatus(nextStatus);
    } catch (err: any) {
      setPushNote(err?.message || t('pushUnsupportedNote'));
    } finally {
      setTogglingPush(false);
    }
  };

  const isPushEnabled = Boolean(
    pushStatus?.permission === 'granted' && pushStatus.subscribed
  );

  return (
    <div ref={containerRef} className="relative shrink-0" dir={isRtl ? 'rtl' : 'ltr'}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={t('notificationsTitle')}
        aria-expanded={open}
        className={`relative inline-flex items-center justify-center rounded-xl border transition ${
          compact
            ? 'w-9 h-9 bg-white border-slate-200 text-slate-700 hover:bg-slate-50 hover:text-brand hover:border-brand/25 shadow-sm'
            : 'w-10 h-10 bg-white border-slate-200 text-slate-700 hover:bg-brand-soft hover:text-brand hover:border-brand/25 shadow-sm'
        }`}
      >
        <i className="fa-solid fa-bell text-sm"></i>
        {badgeCount > 0 && (
          <span
            className={`absolute -top-1.5 -end-1.5 min-w-[18px] h-[18px] px-1 rounded-full text-2xs font-semibold flex items-center justify-center tabular-nums shadow-sm animate-badgeIn ${
              unreadCount > 0 ? 'bg-rose-600 text-white' : 'bg-brand text-white'
            }`}
          >
            {badgeCount > 99 ? '99+' : badgeCount}
          </span>
        )}
      </button>

      {open && (
        <div
          className={`fixed inset-x-3 safe-dropdown-top md:absolute md:inset-x-auto md:top-full md:mt-2 md:w-96 bg-white rounded-2xl border border-slate-200 shadow-2xl z-[180] overflow-hidden flex flex-col max-h-[78vh] animate-fadeIn ${
            align === 'start' ? 'md:start-0' : 'md:end-0'
          }`}
        >
          {/* Header */}
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2 bg-slate-50/70">
            <div className="text-start min-w-0">
              <h3 className="text-sm font-semibold text-slate-900 truncate">{t('notificationsTitle')}</h3>
              <p className="text-2xs font-medium text-slate-500">
                {unreadCount > 0
                  ? `${unreadCount} ${t('unreadCountLabel')}`
                  : t('allCaughtUpLabel')}
              </p>
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={handleMarkAllRead}
                disabled={markingAll}
                className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-2xs font-medium text-brand hover:bg-brand-soft disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {t('markAllReadBtn')}
              </button>
            )}
          </div>

          {/* Pending Approvals Summary */}
          {pendingApprovalsCount > 0 && (
            <div className="px-4 py-2.5 bg-brand-soft border-b border-brand/15 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0 text-start">
                <span className="w-7 h-7 rounded-lg bg-brand text-white text-xs font-semibold flex items-center justify-center shrink-0 tabular-nums animate-badgeIn ">
                  {pendingApprovalsCount}
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-medium text-brand truncate">
                    {t('pendingApprovalsAlertTitle')}
                  </p>
                  <p className="text-2xs text-brand truncate">
                    {t('pendingApprovalsActionHint')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleReviewPending}
                className="px-2.5 py-1.5 rounded-lg bg-brand text-white text-2xs font-medium hover:bg-brand-hover whitespace-nowrap shrink-0"
              >
                {t('reviewBtn')}
              </button>
            </div>
          )}

          {/* Notifications List */}
          <div className="overflow-y-auto flex-1 divide-y divide-slate-100">
            {notifications.length === 0 ? (
              <div className="py-10 px-4 text-center space-y-1.5">
                <div className="w-10 h-10 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
                  <i className="fa-regular fa-bell-slash text-sm"></i>
                </div>
                <p className="text-xs font-medium text-slate-700">{t('noNotificationsTitle')}</p>
                <p className="text-2xs text-slate-400">{t('noNotificationsSub')}</p>
              </div>
            ) : (
              notifications.map((notif) => {
                const iconMeta = getTypeIcon(notif.type);
                return (
                  <button
                    key={notif.id}
                    type="button"
                    onClick={() => handleOpenNotification(notif)}
                    className={`w-full px-4 py-3 text-start flex items-start gap-3 hover:bg-slate-50 transition-colors ${
                      !notif.read ? 'bg-brand-soft/40' : 'bg-white'
                    }`}
                  >
                    <div
                      className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5 text-xs ${iconMeta.cls}`}
                    >
                      <i className={`fa-solid ${iconMeta.icon}`}></i>
                    </div>
                    <div className="flex-1 min-w-0 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-medium text-slate-900 truncate">{notif.title}</p>
                        <span className="text-2xs font-semibold text-slate-400 whitespace-nowrap shrink-0 tabular-nums">
                          {formatTimestamp(notif.createdAt)}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                        {notif.message}
                      </p>
                      <p className="text-2xs font-medium text-brand inline-flex items-center gap-1 pt-0.5">
                        <span>
                          {notif.type === 'account_activation_needed'
                            ? t('openStaffManagementLabel')
                            : notif.type === 'document_expiring'
                            ? (isRtl ? 'عرض التواريخ' : 'See the dates')
                            : t('openRequestLabel')}
                        </span>
                        <i className={`fa-solid ${isRtl ? 'fa-arrow-left' : 'fa-arrow-right'} text-2xs`}></i>
                      </p>
                    </div>
                    {!notif.read && (
                      <span className="status-dot-live w-2 h-2 text-brand mt-2" aria-hidden="true"></span>
                    )}
                  </button>
                );
              })
            )}
          </div>

          {/* Alert Channels Footer */}
          <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 space-y-2 text-start">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <i className="fa-solid fa-envelope text-brand text-xs shrink-0"></i>
                <span className="text-2xs font-medium text-slate-700 truncate">
                  {t('primaryEmailAlertsShort')}
                </span>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-2xs font-medium shrink-0 animate-badgeIn ${
                  capabilities?.emailConfigured
                    ? 'bg-emerald-100 text-emerald-700'
                    : 'bg-slate-200 text-slate-600'
                }`}
              >
                {capabilities?.emailConfigured && (
                  <span className="status-dot-live w-1.5 h-1.5 text-emerald-500" aria-hidden="true"></span>
                )}
                {capabilities?.emailConfigured ? t('active') : t('emailSetupPendingShort')}
              </span>
            </div>

            {pushStatus?.supported && (
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70">
                <div className="flex items-center gap-2 min-w-0">
                  <i className="fa-solid fa-mobile-screen-button text-slate-500 text-xs shrink-0"></i>
                  <span className="text-2xs font-medium text-slate-600 truncate">
                    {t('optionalPushShort')}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleToggleOptionalPush}
                  disabled={togglingPush}
                  className={`px-2.5 py-1 rounded-lg text-2xs font-medium border transition whitespace-nowrap shrink-0 ${
                    isPushEnabled
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {togglingPush
                    ? '...'
                    : isPushEnabled
                      ? t('disableBtn')
                      : t('enableBtn')}
                </button>
              </div>
            )}

            {pushStatus?.iosNeedsInstall && (
              <p className="text-2xs font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                {t('pushIosInstallHint')}
              </p>
            )}

            {pushNote && (
              <p className="text-2xs font-medium text-slate-600">{pushNote}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default NotificationBell;
