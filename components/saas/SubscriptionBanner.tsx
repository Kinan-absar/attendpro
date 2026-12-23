import React from 'react';
import * as ReactRouterDOM from 'react-router-dom';
import { useLanguage } from '../../utils/LanguageContext';
import { getSubscriptionBannerState } from '../../utils/saasPlans';
import type { SubscriptionRecord } from '../../types';

const { Link } = ReactRouterDOM as any;

export const SubscriptionBanner: React.FC<{
  subscription: SubscriptionRecord | null;
  isAdmin: boolean;
}> = ({ subscription, isAdmin }) => {
  const { language, isRtl } = useLanguage();
  const isAr = language === 'ar';

  const state = getSubscriptionBannerState(subscription);
  if (state === 'none') return null;

  const isCritical = state === 'suspended' || state === 'expired' || state === 'past_due';
  const paidDate = subscription?.paidThrough?.slice(0, 10) || '';
  const graceDate = subscription?.gracePeriodEnd?.slice(0, 10) || '';

  const text =
    state === 'grace_period'
      ? isAr
        ? `فشل تجديد الاشتراك. فترة السماح نشطة حتى ${graceDate} — يرجى مراجعة PayPal لتجنب توقف العمليات.`
        : `Subscription payment failed. Grace period active until ${graceDate}. Update PayPal billing to avoid interruption.`
      : state === 'cancelled_active'
        ? isAr
          ? `تم إلغاء التجديد التلقائي. يستمر الوصول المدفوع حتى ${paidDate}.`
          : `Auto-renewal is cancelled. Paid access continues until ${paidDate}.`
        : state === 'past_due'
          ? isAr
            ? 'الاشتراك متأخر السداد. العمليات الجديدة مقيدة مؤقتاً مع إبقاء البيانات متاحة للقراءة.'
            : 'Subscription is past due. New operational writes are paused while records stay readable.'
          : state === 'suspended'
            ? isAr
              ? 'الاشتراك موقوف حالياً. البيانات محفوظة للقراءة فقط ويمكن للمالك إعادة التفعيل.'
              : 'Subscription is suspended. Records stay readable until billing is restored.'
            : isAr
              ? 'انتهى الاشتراك. البيانات محفوظة للقراءة فقط ويمكنك إعادة الاشتراك في أي وقت.'
              : 'Subscription expired. Your records remain readable; renew to resume full operations.';

  return (
    <div
      dir={isRtl ? 'rtl' : 'ltr'}
      className={`mb-5 rounded-2xl border px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 print:hidden ${
        isCritical
          ? 'bg-rose-50 border-rose-200 text-rose-900'
          : 'bg-amber-50 border-amber-200 text-amber-900'
      }`}
    >
      <div className="flex items-center gap-2.5 text-xs font-medium">
        <i className={`fa-solid ${isCritical ? 'fa-triangle-exclamation text-rose-600' : 'fa-clock text-amber-600'} shrink-0`}></i>
        <span>{text}</span>
      </div>
      {isAdmin && (
        <Link
          to="/admin/billing"
          className={`px-3.5 py-1.5 rounded-xl text-2xs font-semibold whitespace-nowrap self-start sm:self-auto ${
            isCritical ? 'bg-rose-700 text-white hover:bg-rose-800' : 'bg-amber-700 text-white hover:bg-amber-800'
          }`}
        >
          {isAr ? 'إدارة الفوترة' : 'Open Billing'}
        </Link>
      )}
    </div>
  );
};
