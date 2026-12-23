import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLanguage } from '../../utils/LanguageContext';
import { useDialog } from '../../utils/DialogContext';
import { saasApi, type BillingSummaryResponse } from '../../services/saasApi';
import { PAID_SAAS_PLANS, getPlan, isFreeCompanySub, isPaidPlanId } from '../../utils/saasPlans';
import type { BillingInterval, PlanId, SubscriptionStatus, User } from '../../types';

const STATUS_STYLE: Record<SubscriptionStatus, string> = {
  internal: 'bg-brand-soft text-brand border-brand/20',
  active: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  grace_period: 'bg-amber-100 text-amber-800 border-amber-200',
  past_due: 'bg-orange-100 text-orange-800 border-orange-200',
  cancelled: 'bg-slate-100 text-slate-700 border-slate-300',
  suspended: 'bg-rose-100 text-rose-800 border-rose-200',
  expired: 'bg-rose-100 text-rose-800 border-rose-200',
  pending: 'bg-sky-100 text-sky-800 border-sky-200',
};

export const BillingDashboard: React.FC<{ user: User }> = ({ user }) => {
  const { language, isRtl } = useLanguage();
  const isAr = language === 'ar';
  const { showAlert, showConfirm } = useDialog();

  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<BillingSummaryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [showPlanModal, setShowPlanModal] = useState(false);
  const [targetPlanId, setTargetPlanId] = useState<PlanId>('starter');
  const [targetInterval, setTargetInterval] = useState<BillingInterval>('monthly');

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await saasApi.getBillingSummary(user.companyId);
      setData(res);
      if (res.subscription && res.subscription.planId !== 'internal') {
        const current = res.subscription.planId;
        setTargetPlanId(isPaidPlanId(current) ? current : 'starter');
        setTargetInterval(res.subscription.billingInterval === 'yearly' ? 'yearly' : 'monthly');
      }
    } catch (err: any) {
      setError(err?.message || (isAr ? 'تعذر تحميل بيانات الفوترة.' : 'Failed to load billing details.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.companyId]);

  const handleReconcile = async () => {
    setBusy(true);
    try {
      await saasApi.reconcileSubscription(user.companyId);
      await showAlert(
        isAr ? 'تم تحديث حالة الاشتراك من PayPal.' : 'Subscription status synced from PayPal.',
        isAr ? 'تم التحديث' : 'Synced',
        'success'
      );
      await load();
    } catch (err: any) {
      await showAlert(err?.message || 'Reconcile failed', isAr ? 'خطأ' : 'Error', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleChangePlan = async () => {
    setBusy(true);
    try {
      const currentSub = data?.subscription;
      if (isFreeCompanySub(currentSub) || !currentSub?.paypalSubscriptionId) {
        const upgrade = await saasApi.upgradeFromFree({
          companyId: user.companyId,
          planId: targetPlanId,
          billingInterval: targetInterval,
        });
        if (upgrade.approvalUrl) {
          window.location.assign(upgrade.approvalUrl);
          return;
        }
      }
      const res = await saasApi.changePlan({
        companyId: user.companyId,
        planId: targetPlanId,
        billingInterval: targetInterval,
      });
      if (res.requiresApproval && res.approvalUrl) {
        window.location.assign(res.approvalUrl);
        return;
      }
      setShowPlanModal(false);
      await showAlert(res.message, isAr ? 'تم التحديث' : 'Plan Updated', 'success');
      await load();
    } catch (err: any) {
      await showAlert(err?.message || 'Plan update failed', isAr ? 'خطأ' : 'Error', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async () => {
    const confirmed = await showConfirm(
      isAr
        ? 'هل أنت متأكد من إلغاء التجديد التلقائي؟ سيظل الوصول المدفوع متاحاً حتى نهاية الفترة الحالية ولن تُحذف بيانات شركتك.'
        : 'Cancel automatic renewal? Your team keeps paid access through the end of your current billing period and your company data will remain safely preserved.',
      isAr ? 'إلغاء الاشتراك' : 'Cancel Subscription'
    );
    if (!confirmed) return;

    setBusy(true);
    try {
      const res = await saasApi.cancelSubscription({
        companyId: user.companyId,
        reason: 'Cancelled from Billing Dashboard',
      });
      await showAlert(res.message, isAr ? 'تم الإلغاء' : 'Cancelled', 'success');
      await load();
    } catch (err: any) {
      await showAlert(err?.message || 'Cancellation failed', isAr ? 'خطأ' : 'Error', 'error');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-white rounded-3xl border border-slate-200 p-10 text-center">
        <i className="fa-solid fa-circle-notch fa-spin text-2xl text-[#142D4E]"></i>
        <p className="text-xs font-bold text-slate-500 mt-3">{isAr ? 'جارٍ تحميل الفوترة...' : 'Loading billing...'}</p>
      </div>
    );
  }

  if (error) {
    const needsSignIn =
      /session has expired|authentication required|token|sign in again/i.test(error);
    return (
      <div className="bg-rose-50 border border-rose-200 rounded-3xl p-6 text-rose-800 text-sm font-bold flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <span>{error}</span>
        <div className="flex items-center gap-2 shrink-0">
          {needsSignIn && (
            <a
              href="#/login"
              className="px-4 py-2 rounded-xl bg-[#142D4E] text-white text-xs font-bold hover:bg-[#1e3e69]"
            >
              {isAr ? 'تسجيل الدخول' : 'Sign In Again'}
            </a>
          )}
          <button
            type="button"
            onClick={load}
            className="px-4 py-2 rounded-xl bg-rose-700 text-white text-xs font-bold hover:bg-rose-800"
          >
            {isAr ? 'إعادة المحاولة' : 'Retry'}
          </button>
        </div>
      </div>
    );
  }

  const sub = data?.subscription;
  const isInternal = Boolean(sub?.isInternal || user.companyId === 'ABSAR');
  const isFree = !isInternal && isFreeCompanySub(sub);
  const activeCount = data?.activeUserCount ?? 0;
  const maxSeats = isInternal ? 999999 : Number(sub?.maxActiveUsers || 0);
  const availableSeats = isInternal ? null : Math.max(0, maxSeats - activeCount);
  const seatPercent = isInternal || maxSeats <= 0 ? 0 : Math.min(100, Math.round((activeCount / maxSeats) * 100));
  const planName =
    sub && sub.planId !== 'internal'
      ? isAr
        ? getPlan(sub.planId).nameAr
        : getPlan(sub.planId).nameEn
      : isAr
        ? 'باقة داخلية (معفاة من الفوترة)'
        : 'Internal Grandfathered Workspace';

  return (
    <div className="space-y-6 pb-20" dir={isRtl ? 'rtl' : 'ltr'}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-[#142D4E]">
            {isAr ? 'الاشتراك والفوترة' : 'Billing & Subscription'}
          </h1>
          <p className="text-xs font-medium text-slate-500 mt-1">
            {isAr
              ? `إدارة باقة ومقاعد شركة ${user.company || user.companyId}`
              : `Manage plan, seats, and billing for ${user.company || user.companyId}`}
          </p>
        </div>
        {!isInternal && (
          <div className="flex flex-wrap gap-2">
            {!isFree && (
              <button
                type="button"
                disabled={busy}
                onClick={handleReconcile}
                className="px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-bold hover:bg-slate-50 inline-flex items-center gap-2"
              >
                <i className={`fa-solid fa-rotate ${busy ? 'fa-spin' : ''}`}></i>
                <span>{isAr ? 'مزامنة PayPal' : 'Sync with PayPal'}</span>
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => setShowPlanModal(true)}
              className="px-4 py-2.5 rounded-xl bg-[#142D4E] text-white text-xs font-black hover:bg-[#1e3e69] inline-flex items-center gap-2"
            >
              <i className="fa-solid fa-arrow-up-right-dots"></i>
              <span>
                {isFree
                  ? isAr ? 'الترقية إلى باقة مدفوعة' : 'Upgrade Plan'
                  : isAr ? 'تغيير الباقة' : 'Change Plan'}
              </span>
            </button>
          </div>
        )}
      </div>

      {/* Overview Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-500">{isAr ? 'الباقة الحالية' : 'Current Plan'}</span>
            <span
              className={`px-2.5 py-0.5 rounded-md border text-[10px] font-black uppercase ${
                STATUS_STYLE[sub?.status || 'active']
              }`}
            >
              {(sub?.status || 'internal').replace('_', ' ')}
            </span>
          </div>
          <p className="text-xl font-black text-[#142D4E]">{planName}</p>
          {!isInternal && sub && (
            <p className="text-xs font-bold text-slate-600" dir="ltr">
              {isFree ? '$0 USD / Free Forever' : `$${sub.priceUsd} USD / ${sub.billingInterval}`}
            </p>
          )}
        </div>

        <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-3">
          <span className="text-xs font-bold text-slate-500">{isAr ? 'المستخدمون النشطون' : 'Active User Seats'}</span>
          <div className="flex items-baseline gap-2" dir="ltr">
            <span className="text-2xl font-black text-[#142D4E] tabular-nums">{activeCount}</span>
            <span className="text-sm font-bold text-slate-400">
              / {isInternal ? '∞' : maxSeats}
            </span>
          </div>
          {!isInternal ? (
            <>
              <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${
                    seatPercent >= 95 ? 'bg-rose-500' : seatPercent >= 80 ? 'bg-amber-500' : 'bg-[#14B8A6]'
                  }`}
                  style={{ width: `${seatPercent}%` }}
                />
              </div>
              <p className="text-xs font-bold text-slate-600">
                {isAr ? `المقاعد المتاحة: ${availableSeats}` : `${availableSeats} seats available`}
              </p>
            </>
          ) : (
            <p className="text-xs font-bold text-brand">
              {isAr ? 'غير محدود — حساب داخلي محمي' : 'Unlimited — grandfathered internal account'}
            </p>
          )}
        </div>

        <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-3">
          <span className="text-xs font-bold text-slate-500">{isAr ? 'التجديد والفوترة' : 'Renewal Status'}</span>
          <p className="text-base font-black text-[#142D4E]">
            {isInternal
              ? isAr ? 'معفى من التجديد' : 'Exempt from billing'
              : isFree
                ? isAr ? 'مجانية دائمة' : 'Never expires'
                : sub?.nextBillingDate
                  ? sub.nextBillingDate.slice(0, 10)
                  : sub?.paidThrough
                    ? sub.paidThrough.slice(0, 10)
                    : '—'}
          </p>
          <p className="text-xs text-slate-500 font-medium">
            {isInternal
              ? isAr ? 'لا يتطلب اشتراك PayPal.' : 'No PayPal subscription required.'
              : isFree
                ? isAr ? 'لا تتطلب بطاقة دفع أو اشتراك PayPal.' : 'No credit card or PayPal subscription required.'
                : sub?.cancelAtPeriodEnd
                  ? isAr
                    ? `ملغى — متاح حتى ${sub.paidThrough?.slice(0, 10) || ''}`
                    : `Cancels at period end (${sub.paidThrough?.slice(0, 10) || ''})`
                  : isAr
                    ? 'تجديد تلقائي عبر PayPal'
                    : 'Auto-renews via PayPal'}
          </p>
        </div>
      </div>

      {/* PayPal Details + Cancel (paid subscriptions only) */}
      {!isInternal && !isFree && sub && (
        <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1 text-xs">
            <p className="font-black text-slate-900 text-sm">
              {isAr ? 'تفاصيل اشتراك PayPal' : 'PayPal Subscription Details'}
            </p>
            <p className="text-slate-600 font-mono" dir="ltr">
              ID: {sub.paypalSubscriptionId || '—'}
            </p>
            {sub.pendingPlanId && (
              <p className="text-amber-700 font-bold">
                {isAr
                  ? `تغيير باقة بانتظار موافقة PayPal: ${sub.pendingPlanId}`
                  : `Pending PayPal approval for plan change: ${sub.pendingPlanId}`}
              </p>
            )}
          </div>
          {sub.status !== 'cancelled' && sub.status !== 'expired' && (
            <button
              type="button"
              disabled={busy}
              onClick={handleCancel}
              className="px-4 py-2.5 rounded-xl border border-rose-200 text-rose-700 bg-rose-50 hover:bg-rose-100 text-xs font-bold self-start sm:self-auto"
            >
              {isAr ? 'إلغاء الاشتراك' : 'Cancel Subscription'}
            </button>
          )}
        </div>
      )}

      {/* Payment History */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100">
          <h2 className="text-base font-black text-[#142D4E]">
            {isAr ? 'سجل المدفوعات' : 'Payment History'}
          </h2>
        </div>
        {!data?.transactions?.length ? (
          <div className="p-8 text-center text-xs font-bold text-slate-400">
            {isAr ? 'لا توجد معاملات فوترة مسجلة.' : 'No billing transactions recorded yet.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-start">
              <thead className="bg-slate-50 text-[11px] font-black uppercase text-slate-500">
                <tr>
                  <th className="px-6 py-3 text-start">{isAr ? 'التاريخ' : 'Date'}</th>
                  <th className="px-6 py-3 text-start">{isAr ? 'الوصف' : 'Description'}</th>
                  <th className="px-6 py-3 text-start">{isAr ? 'الحالة' : 'Status'}</th>
                  <th className="px-6 py-3 text-end">{isAr ? 'المبلغ' : 'Amount'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.transactions.map((tx) => (
                  <tr key={tx.id}>
                    <td className="px-6 py-3.5 text-xs font-mono text-slate-600" dir="ltr">
                      {tx.occurredAt?.slice(0, 10)}
                    </td>
                    <td className="px-6 py-3.5 text-xs font-bold text-slate-800">{tx.description}</td>
                    <td className="px-6 py-3.5">
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] font-black uppercase">
                        {tx.status}
                      </span>
                    </td>
                    <td className="px-6 py-3.5 text-end text-xs font-black tabular-nums text-[#142D4E]" dir="ltr">
                      ${Number(tx.amountUsd || 0).toFixed(2)} USD
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Change Plan Modal */}
      {showPlanModal && typeof document !== 'undefined' && createPortal(
        <div
          dir={isRtl ? 'rtl' : 'ltr'}
          className="fixed inset-0 z-[220] bg-slate-950/45 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-6 animate-backdropIn"
          style={{
            paddingTop: 'max(0.75rem, env(safe-area-inset-top))',
            paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))',
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) setShowPlanModal(false);
          }}
        >
          <div className="bg-white w-full max-w-xl max-h-[calc(100dvh-1.5rem)] sm:max-h-[min(90dvh,calc(100dvh-3rem))] rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col animate-scaleIn">
            <div className="flex items-center justify-between px-4 py-3.5 sm:px-6 sm:py-4 border-b border-slate-100 shrink-0">
              <h3 className="text-base sm:text-lg font-black text-[#142D4E] truncate">
                {isAr ? 'تغيير باقة الاشتراك' : 'Change Subscription Plan'}
              </h3>
              <button
                type="button"
                onClick={() => setShowPlanModal(false)}
                className="w-9 h-9 rounded-xl hover:bg-slate-100 text-slate-500 flex items-center justify-center shrink-0"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            <div className="p-4 sm:p-6 space-y-4 overflow-y-auto overscroll-contain flex-1 min-h-0">
              <div className="inline-flex p-1 rounded-xl bg-slate-100">
                <button
                  type="button"
                  onClick={() => setTargetInterval('monthly')}
                  className={`px-4 py-1.5 rounded-lg text-xs font-black ${
                    targetInterval === 'monthly' ? 'bg-[#142D4E] text-white' : 'text-slate-600'
                  }`}
                >
                  {isAr ? 'شهري' : 'Monthly'}
                </button>
                <button
                  type="button"
                  onClick={() => setTargetInterval('yearly')}
                  className={`px-4 py-1.5 rounded-lg text-xs font-black ${
                    targetInterval === 'yearly' ? 'bg-[#142D4E] text-white' : 'text-slate-600'
                  }`}
                >
                  {isAr ? 'سنوي' : 'Yearly'}
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3">
                {PAID_SAAS_PLANS.map((p) => {
                  const selected = targetPlanId === p.id;
                  const price = targetInterval === 'yearly' ? p.yearlyPriceUsd : p.monthlyPriceUsd;
                  return (
                    <button
                      type="button"
                      key={p.id}
                      onClick={() => setTargetPlanId(p.id)}
                      className={`p-3.5 sm:p-4 rounded-2xl border text-start transition-all min-w-0 ${
                        selected
                          ? 'border-[#142D4E] bg-[#142D4E]/5 ring-1 ring-[#142D4E]'
                          : 'border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="text-xs font-black text-[#142D4E] truncate">{isAr ? p.nameAr : p.nameEn}</div>
                      <div className="text-base sm:text-lg font-black text-slate-900 mt-1 tabular-nums" dir="ltr">
                        ${price}/{targetInterval === 'yearly' ? 'yr' : 'mo'}
                      </div>
                      <div className="text-[11px] font-bold text-slate-500 mt-0.5">
                        {p.maxActiveUsers} {isAr ? 'مستخدم' : 'users'}
                      </div>
                    </button>
                  );
                })}
              </div>

              <p className="text-xs text-slate-600 bg-slate-50 p-3 rounded-xl border border-slate-200">
                {isAr
                  ? 'عند تخفيض الباقة لن يُحذف أي موظف حالي، لكن لن يمكن إضافة موظفين جدد إذا تجاوز العدد الحد الجديد. قد يطلب PayPal موافقتك لتأكيد التغيير.'
                  : 'Downgrading never deletes existing employees. PayPal may redirect you to approve the revised subscription before new limits take effect.'}
              </p>
            </div>

            <div className="px-4 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-4 bg-slate-50 border-t border-slate-100 grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setShowPlanModal(false)}
                className="h-11 sm:h-10 sm:px-4 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-600"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleChangePlan}
                className="h-11 sm:h-10 sm:px-5 rounded-xl bg-[#142D4E] text-white text-xs font-black hover:bg-[#1e3e69] disabled:opacity-50"
              >
                {busy
                  ? isAr ? 'جارٍ التحديث...' : 'Updating...'
                  : isAr ? 'تأكيد تغيير الباقة' : 'Confirm Plan Change'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};
