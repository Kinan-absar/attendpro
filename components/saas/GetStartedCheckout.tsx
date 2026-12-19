import React, { useMemo, useState } from 'react';
import * as ReactRouterDOM from 'react-router-dom';
import { BrandLogo } from '../BrandLogo';
import { LanguageSelector } from '../LanguageSelector';
import { useLanguage } from '../../utils/LanguageContext';
import {
  SAAS_PLANS,
  getPlan,
  getPlanPriceUsd,
  isValidBillingInterval,
  isValidPlanId,
} from '../../utils/saasPlans';
import { sendEmailVerification, signInWithEmailAndPassword } from 'firebase/auth';
import { auth } from '../../firebase';
import { saasApi } from '../../services/saasApi';
import type { BillingInterval, PlanId } from '../../types';

const { Link, useSearchParams } = ReactRouterDOM as any;

export const GetStartedCheckout: React.FC = () => {
  const { language, isRtl } = useLanguage();
  const isAr = language === 'ar';
  const [searchParams] = useSearchParams();

  const initialPlan: PlanId = useMemo(() => {
    const p = searchParams.get('plan');
    return isValidPlanId(p) ? p : 'growth';
  }, [searchParams]);

  const initialInterval: BillingInterval = useMemo(() => {
    const iv = searchParams.get('interval');
    return isValidBillingInterval(iv) ? iv : 'monthly';
  }, [searchParams]);

  const [planId, setPlanId] = useState<PlanId>(initialPlan);
  const [billingInterval, setBillingInterval] = useState<BillingInterval>(initialInterval);
  const [companyName, setCompanyName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [ownerEmail, setOwnerEmail] = useState(auth.currentUser?.email || '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [country, setCountry] = useState('Saudi Arabia');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [acceptedPrivacy, setAcceptedPrivacy] = useState(false);
  const isAlreadySignedIn = Boolean(auth.currentUser);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [existingAccountPrompt, setExistingAccountPrompt] = useState<{ email: string } | null>(null);
  const [sandboxWarning, setSandboxWarning] = useState<string | null>(null);

  const selectedPlan = getPlan(planId);
  const amountUsd = getPlanPriceUsd(planId, billingInterval);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setExistingAccountPrompt(null);
    setSandboxWarning(null);

    if (!acceptedTerms || !acceptedPrivacy) {
      setError(
        isAr
          ? 'يرجى الموافقة على الشروط والأحكام وسياسة الخصوصية للمتابعة.'
          : 'Please accept both the Terms of Service and Privacy Policy to continue.'
      );
      return;
    }

    if (!isAlreadySignedIn) {
      if (password.length < 8) {
        setError(
          isAr
            ? 'يجب أن تتكون كلمة المرور من 8 أحرف على الأقل.'
            : 'Please choose a password with at least 8 characters.'
        );
        return;
      }
      if (password !== confirmPassword) {
        setError(
          isAr
            ? 'كلمتا المرور غير متطابقتين.'
            : 'Password and confirmation password do not match.'
        );
        return;
      }
    }

    setSubmitting(true);
    try {
      const normalizedEmail = ownerEmail.trim().toLowerCase();
      const intent = await saasApi.createCheckoutIntent({
        companyName: companyName.trim(),
        ownerName: ownerName.trim(),
        ownerEmail: normalizedEmail,
        password: !isAlreadySignedIn ? password : undefined,
        country: country.trim(),
        preferredLanguage: isAr ? 'ar' : 'en',
        planId,
        billingInterval,
        acceptedTerms,
        acceptedPrivacy,
      });

      if (intent.requiresLoginToLink) {
        setExistingAccountPrompt({ email: intent.ownerEmail });
        setSubmitting(false);
        return;
      }

      // If a brand-new Firebase Auth account was created with the chosen password,
      // sign in on this device and send a verification email before redirecting to PayPal.
      if (intent.authAccountCreated && !auth.currentUser && password) {
        try {
          const cred = await signInWithEmailAndPassword(auth, normalizedEmail, password);
          await sendEmailVerification(cred.user).catch(() => {});
        } catch {
          // Non-blocking: customer can still sign in right after PayPal payment completes
        }
      }

      const sub = await saasApi.createPayPalSubscription(intent.intentId);
      if (sub.approvalUrl) {
        window.location.assign(sub.approvalUrl);
        return;
      }
      setError(isAr ? 'لم يتم استلام رابط الدفع من PayPal.' : 'PayPal did not return an approval URL.');
    } catch (err: any) {
      if (err?.code === 'PAYPAL_NOT_CONFIGURED') {
        setSandboxWarning(
          isAr
            ? 'تم حفظ طلب التسجيل بنجاح، لكن بيانات PayPal Sandbox غير مفعلة على الخادم بعد. أضف متغيرات PAYPAL_* لتفعيل الدفع الفعلي.'
            : 'Checkout registration is ready, but PayPal Sandbox credentials are not configured on the server yet. Add PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET, PAYPAL_WEBHOOK_ID, and PAYPAL_PLAN_* variables to enable live Sandbox checkout.'
        );
      } else if (err?.code === 'AUTH_LINK_REQUIRED') {
        setExistingAccountPrompt({ email: ownerEmail.trim().toLowerCase() });
      } else {
        setError(err?.message || (isAr ? 'تعذر بدء عملية الدفع.' : 'Unable to start checkout.'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col" dir={isRtl ? 'rtl' : 'ltr'}>
      <header className="bg-white border-b border-slate-200 sticky top-0 z-40">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <Link to="/" className="flex items-center">
            <BrandLogo variant="full" theme="light" size="sm" />
          </Link>
          <div className="flex items-center gap-3">
            <LanguageSelector align="end" />
            <Link
              to="/login"
              className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-[#142D4E] hover:bg-slate-100"
            >
              {isAr ? 'تسجيل الدخول' : 'Sign In'}
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-10 lg:py-14">
        <div className="mb-6">
          <Link
            to="/pricing"
            className="inline-flex items-center gap-2 text-xs font-bold text-slate-600 hover:text-[#142D4E]"
          >
            <i className={`fa-solid ${isRtl ? 'fa-arrow-right' : 'fa-arrow-left'}`}></i>
            <span>{isAr ? 'العودة للأسعار' : 'Back to pricing'}</span>
          </Link>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Registration Form */}
          <form
            onSubmit={handleSubmit}
            className="lg:col-span-7 bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-sm space-y-6"
          >
            <div>
              <p className="text-xs font-black uppercase tracking-[0.18em] text-[#0F766E]">
                {isAr ? 'تسجيل شركة جديدة' : 'Commercial Onboarding'}
              </p>
              <h1 className="text-2xl sm:text-3xl font-black text-[#142D4E] mt-1">
                {isAr ? 'أنشئ مساحة عمل شركتك' : 'Create your company workspace'}
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 mt-1">
                {isAr
                  ? 'لا يتم إنشاء الشركة أو تفعيل الصلاحيات إلا بعد التحقق من دفعة PayPal.'
                  : 'Your company workspace is automatically created immediately after verified PayPal payment.'}
              </p>
            </div>

            {error && (
              <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-start gap-2.5">
                <i className="fa-solid fa-circle-exclamation mt-0.5 shrink-0"></i>
                <span>{error}</span>
              </div>
            )}

            {sandboxWarning && (
              <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold flex items-start gap-2.5 leading-relaxed">
                <i className="fa-solid fa-triangle-exclamation mt-0.5 shrink-0 text-amber-600"></i>
                <span>{sandboxWarning}</span>
              </div>
            )}

            {existingAccountPrompt && (
              <div className="p-4 rounded-2xl bg-indigo-50 border border-indigo-200 text-indigo-950 text-xs font-bold space-y-2">
                <p>
                  {isAr
                    ? `يوجد حساب مسجل مسبقاً بالبريد (${existingAccountPrompt.email}). لحماية حسابك ومنع التكرار، يرجى تسجيل الدخول أولاً لربط الشركة الجديدة بحسابك.`
                    : `An account already exists for ${existingAccountPrompt.email}. To protect your identity and prevent duplicate accounts, please sign in first before linking a new company workspace.`}
                </p>
                <Link
                  to="/login"
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 text-white font-bold hover:bg-indigo-700"
                >
                  <span>{isAr ? 'الانتقال لتسجيل الدخول' : 'Go to Sign In'}</span>
                </Link>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  {isAr ? 'اسم الشركة' : 'Company Name'} *
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={120}
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder={isAr ? 'مثال: شركة التداول الحديثة' : 'e.g. Demo Trading Company'}
                  className="w-full px-4 py-3 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#14B8A6]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  {isAr ? 'الاسم الكامل للمالك' : 'Owner Full Name'} *
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={120}
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  placeholder={isAr ? 'الاسم الكامل' : 'Full name'}
                  className="w-full px-4 py-3 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#14B8A6]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  {isAr ? 'البريد الإلكتروني للعمل' : 'Work Email'} *
                </label>
                <input
                  type="email"
                  required
                  value={ownerEmail}
                  onChange={(e) => setOwnerEmail(e.target.value)}
                  placeholder="owner@company.com"
                  dir="ltr"
                  className="w-full px-4 py-3 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#14B8A6]"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  {isAr ? 'الدولة' : 'Country'} *
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  className="w-full px-4 py-3 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#14B8A6]"
                />
              </div>

              {!isAlreadySignedIn && (
                <>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">
                      {isAr ? 'كلمة المرور لحساب المسؤول' : 'Create Admin Password'} *
                    </label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      maxLength={128}
                      dir="ltr"
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={isAr ? '8 أحرف على الأقل' : 'At least 8 characters'}
                      className="w-full px-4 py-3 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#14B8A6]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">
                      {isAr ? 'تأكيد كلمة المرور' : 'Confirm Password'} *
                    </label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      maxLength={128}
                      dir="ltr"
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder={isAr ? 'أعد إدخال كلمة المرور' : 'Re-enter password'}
                      className="w-full px-4 py-3 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#14B8A6]"
                    />
                  </div>

                  <p className="sm:col-span-2 text-[11px] font-semibold text-slate-500 leading-relaxed">
                    {isAr
                      ? 'تُحفظ كلمة مرورك بشكل مشفّر وآمن في خدمة المصادقة فقط ولا تُخزَّن في قاعدة البيانات أو تُرسل عبر البريد الإلكتروني. إذا كان بريدك مسجلاً مسبقاً، يرجى تسجيل الدخول أولاً.'
                      : 'Your password is stored strictly in Firebase Authentication (never in our database or emails). If your email already has an account, please sign in first to link your new company.'}
                  </p>
                </>
              )}
            </div>

            {/* Plan & Interval selector */}
            <div className="space-y-3 pt-2 border-t border-slate-100">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="text-xs font-black text-slate-700">
                  {isAr ? 'الباقة ودورة الفوترة' : 'Plan & Billing Cycle'}
                </label>
                <div className="inline-flex rounded-xl bg-slate-100 p-1">
                  <button
                    type="button"
                    onClick={() => setBillingInterval('monthly')}
                    className={`px-3 py-1 rounded-lg text-[11px] font-black ${
                      billingInterval === 'monthly' ? 'bg-[#142D4E] text-white' : 'text-slate-600'
                    }`}
                  >
                    {isAr ? 'شهري' : 'Monthly'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setBillingInterval('yearly')}
                    className={`px-3 py-1 rounded-lg text-[11px] font-black ${
                      billingInterval === 'yearly' ? 'bg-[#142D4E] text-white' : 'text-slate-600'
                    }`}
                  >
                    {isAr ? 'سنوي' : 'Yearly'}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {SAAS_PLANS.map((p) => {
                  const active = p.id === planId;
                  const price = billingInterval === 'yearly' ? p.yearlyPriceUsd : p.monthlyPriceUsd;
                  return (
                    <button
                      type="button"
                      key={p.id}
                      onClick={() => setPlanId(p.id)}
                      className={`p-3.5 rounded-2xl border text-start transition-all ${
                        active
                          ? 'border-[#142D4E] bg-[#142D4E]/5 ring-1 ring-[#142D4E]'
                          : 'border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="text-xs font-black text-[#142D4E]">
                        {isAr ? p.nameAr : p.nameEn}
                      </div>
                      <div className="text-base font-black text-slate-900 mt-1 tabular-nums" dir="ltr">
                        ${price}/{billingInterval === 'yearly' ? 'yr' : 'mo'}
                      </div>
                      <div className="text-[11px] text-slate-500 font-bold mt-0.5">
                        {p.maxActiveUsers} {isAr ? 'مستخدم نشط' : 'active users'}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Legal acceptance */}
            <div className="space-y-2.5 pt-2 border-t border-slate-100 text-xs text-slate-600">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={acceptedTerms}
                  onChange={(e) => setAcceptedTerms(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-[#142D4E]"
                />
                <span>
                  {isAr ? 'أوافق على ' : 'I accept the '}
                  <Link to="/terms" target="_blank" className="font-bold text-[#0F766E] underline">
                    {isAr ? 'الشروط والأحكام' : 'Terms of Service'}
                  </Link>
                </span>
              </label>
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={acceptedPrivacy}
                  onChange={(e) => setAcceptedPrivacy(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-[#142D4E]"
                />
                <span>
                  {isAr ? 'أوافق على ' : 'I accept the '}
                  <Link to="/privacy" target="_blank" className="font-bold text-[#0F766E] underline">
                    {isAr ? 'سياسة الخصوصية' : 'Privacy Policy'}
                  </Link>
                </span>
              </label>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-4 rounded-2xl bg-[#142D4E] text-white text-sm font-black hover:bg-[#1e3e69] transition-all shadow-lg shadow-[#142D4E]/20 disabled:opacity-50 inline-flex items-center justify-center gap-2.5"
            >
              {submitting ? (
                <>
                  <i className="fa-solid fa-circle-notch fa-spin"></i>
                  <span>{isAr ? 'جارٍ التجهيز والتحويل إلى PayPal...' : 'Preparing PayPal Checkout...'}</span>
                </>
              ) : (
                <>
                  <i className="fa-brands fa-paypal text-base text-[#5EEAD4]"></i>
                  <span>
                    {isAr
                      ? `متابعة الدفع عبر PayPal ($${amountUsd})`
                      : `Continue to PayPal ($${amountUsd} USD)`}
                  </span>
                </>
              )}
            </button>
          </form>

          {/* Order Summary */}
          <aside className="lg:col-span-5 bg-[#142D4E] text-white rounded-3xl p-6 sm:p-8 shadow-xl space-y-6">
            <div>
              <p className="text-[11px] font-black uppercase tracking-[0.2em] text-[#5EEAD4]">
                {isAr ? 'ملخص الاشتراك' : 'Order Summary'}
              </p>
              <h2 className="text-2xl font-black mt-1">
                {isAr ? selectedPlan.nameAr : selectedPlan.nameEn}
              </h2>
              <p className="text-xs text-slate-300 mt-1">
                {isAr ? selectedPlan.taglineAr : selectedPlan.taglineEn}
              </p>
            </div>

            <div className="bg-white/10 rounded-2xl p-5 space-y-3 border border-white/10 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-300">{isAr ? 'الدورة' : 'Billing cycle'}</span>
                <span className="font-bold">
                  {billingInterval === 'yearly' ? (isAr ? 'سنوي' : 'Yearly') : isAr ? 'شهري' : 'Monthly'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-300">{isAr ? 'الحد الأقصى للمستخدمين' : 'Active user limit'}</span>
                <span className="font-bold tabular-nums">{selectedPlan.maxActiveUsers}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-300">{isAr ? 'فترة تجريبية' : 'Free trial'}</span>
                <span className="font-bold">{isAr ? 'لا يوجد' : 'None'}</span>
              </div>
              <div className="pt-3 border-t border-white/15 flex justify-between items-baseline">
                <span className="font-black">{isAr ? 'الإجمالي المستحق اليوم' : 'Due today'}</span>
                <span className="text-2xl font-black text-[#5EEAD4] tabular-nums" dir="ltr">
                  ${amountUsd} USD
                </span>
              </div>
            </div>

            <div className="space-y-2.5 text-xs text-slate-200">
              <div className="flex items-start gap-2.5">
                <i className="fa-solid fa-shield-halved text-[#14B8A6] mt-0.5"></i>
                <span>
                  {isAr
                    ? 'يتم التحقق من السعر والخطة والدفع مباشرة على الخادم عبر واجهة PayPal الرسمية.'
                    : 'Pricing, seat limits, and payment confirmation are verified strictly on the server via PayPal.'}
                </span>
              </div>
              <div className="flex items-start gap-2.5">
                <i className="fa-solid fa-envelope-circle-check text-[#14B8A6] mt-0.5"></i>
                <span>
                  {isAr
                    ? 'ستصلك رسالة تفعيل تحتوي رمز شركتك ورابط تعيين كلمة المرور الآمن.'
                    : 'After payment you will receive your unique Company ID and a secure password setup link by email.'}
                </span>
              </div>
            </div>
          </aside>
        </div>
      </main>
    </div>
  );
};
