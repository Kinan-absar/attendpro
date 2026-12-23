import '../world/day.css';
import React, { useMemo, useState } from 'react';
import * as ReactRouterDOM from 'react-router-dom';
import { BrandLogo } from '../BrandLogo';
import { LanguageSelector } from '../LanguageSelector';
import { useLanguage } from '../../utils/LanguageContext';
import {
  SAAS_PLANS,
  getPlan,
  getPlanPriceUsd,
  isPaidPlanId,
  isValidBillingInterval,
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
    if (p === 'free' || isPaidPlanId(p)) return p;
    return 'free';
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
  const [freeCreated, setFreeCreated] = useState<{
    companyId: string;
    companyName: string;
    ownerEmail: string;
    maxActiveUsers: number;
    activationEmailSent: boolean;
  } | null>(null);

  const isFreePlan = planId === 'free';
  const selectedPlan = getPlan(planId);
  const amountUsd = isFreePlan ? 0 : getPlanPriceUsd(planId, billingInterval);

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

      // Permanent Free Workspace Path — NO PayPal checkout or credit card required!
      if (planId === 'free') {
        const res = await saasApi.registerFreeCompany({
          companyName: companyName.trim(),
          ownerName: ownerName.trim(),
          ownerEmail: normalizedEmail,
          password: !isAlreadySignedIn ? password : undefined,
          country: country.trim(),
          preferredLanguage: isAr ? 'ar' : 'en',
          acceptedTerms,
          acceptedPrivacy,
        });
        if (res.authAccountCreated && !auth.currentUser && password) {
          try {
            const cred = await signInWithEmailAndPassword(auth, normalizedEmail, password);
            await sendEmailVerification(cred.user).catch(() => {});
          } catch {
            // User can sign in with Company ID and password right away
          }
        }
        setFreeCreated({
          companyId: res.companyId,
          companyName: res.companyName,
          ownerEmail: res.ownerEmail,
          maxActiveUsers: res.maxActiveUsers,
          activationEmailSent: res.activationEmailSent,
        });
        return;
      }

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
            ? 'تم حفظ طلب التسجيل بنجاح، لكن بيانات PayPal غير مفعلة على الخادم بعد. أضف متغيرات PAYPAL_* لتفعيل الدفع الفعلي.'
            : 'Checkout registration is ready, but PayPal credentials are not configured on the server yet. Add PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET, PAYPAL_WEBHOOK_ID, and PAYPAL_PLAN_* variables to enable checkout.'
        );
      } else if (err?.code === 'AUTH_LINK_REQUIRED') {
        setExistingAccountPrompt({ email: ownerEmail.trim().toLowerCase() });
      } else {
        setError(err?.message || (isAr ? 'تعذر إكمال التسجيل.' : 'Unable to complete registration.'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="signup min-h-screen flex flex-col" dir={isRtl ? 'rtl' : 'ltr'}>
      <header className=" sticky top-0 z-40">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <Link to="/" className="flex items-center">
            <BrandLogo variant="full" theme="light" size="sm" />
          </Link>
          <div className="flex items-center gap-3">
            <LanguageSelector align="end" />
            <Link
              to="/login"
              className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-medium text-brand hover:bg-slate-100"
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
            className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 hover:text-brand"
          >
            <i className={`fa-solid ${isRtl ? 'fa-arrow-right' : 'fa-arrow-left'}`}></i>
            <span>{isAr ? 'العودة للأسعار' : 'Back to pricing'}</span>
          </Link>
        </div>

        {freeCreated ? (
          <div className="max-w-lg mx-auto bg-white rounded-3xl border border-slate-200 shadow-lg p-8 text-center space-y-6">
            <div className="w-16 h-16 rounded-2xl mx-auto bg-emerald-100 text-emerald-700 flex items-center justify-center text-2xl">
              <i className="fa-solid fa-circle-check"></i>
            </div>
            <div className="space-y-2">
              <h1 className="text-2xl font-semibold text-brand">
                {isAr ? 'مساحة عملك المجانية جاهزة!' : 'Your Free workspace is ready!'}
              </h1>
              <p className="text-sm text-slate-600">
                {isAr
                  ? `تم إنشاء شركة ${freeCreated.companyName} على الباقة المجانية الدائمة.`
                  : `${freeCreated.companyName} is now active on the permanent Free plan.`}
              </p>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-5 text-start space-y-2 text-sm">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500 font-medium">{isAr ? 'رمز الشركة (Company ID)' : 'Company ID'}</span>
                <span className="font-mono font-semibold text-brand" dir="ltr">{freeCreated.companyId}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500 font-medium">{isAr ? 'بريد المالك' : 'Owner Email'}</span>
                <span className="font-medium text-slate-900 truncate" dir="ltr">{freeCreated.ownerEmail}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500 font-medium">{isAr ? 'حد المستخدمين النشطين' : 'Active User Limit'}</span>
                <span className="font-semibold text-brand-accent-text tabular-nums">{freeCreated.maxActiveUsers}</span>
              </div>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              {isAr
                ? 'لا حاجة لبطاقة دفع أو PayPal. سجّل الدخول باستخدام رمز الشركة أعلاه، ويمكنك الترقية في أي وقت من لوحة الفوترة.'
                : 'No card or PayPal required. Sign in using your Company ID above, and upgrade anytime from your Billing dashboard.'}
            </p>
            <Link
              to={`/login?companyId=${encodeURIComponent(freeCreated.companyId)}&email=${encodeURIComponent(freeCreated.ownerEmail)}`}
              className="pill w-full"
            >
              <span>{isAr ? 'تسجيل الدخول إلى مساحة العمل' : 'Sign In to Workspace'}</span>
            </Link>
          </div>
        ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Registration Form */}
          <form
            onSubmit={handleSubmit}
            className="lg:col-span-7 rounded-3xl p-6 sm:p-10 space-y-7"
          >
            <div>
              <h1 className="text-brand">
                {isAr ? 'أنشئ مساحة عمل شركتك' : 'Create your company workspace'}
              </h1>
              <p className="text-base text-slate-700 mt-4">
                {isFreePlan
                  ? isAr
                    ? 'أنشئ مساحة عمل مجانية دائمة حتى 5 مستخدمين نشطين — دون PayPal أو بطاقة دفع.'
                    : 'Create your permanent Free workspace for up to 5 active users — no PayPal or credit card required.'
                  : isAr
                    ? 'لا يتم إنشاء الشركة أو تفعيل الصلاحيات إلا بعد التحقق من دفعة PayPal.'
                    : 'Your company workspace is automatically created immediately after verified PayPal payment.'}
              </p>
            </div>

            {error && (
              <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium flex items-start gap-2.5">
                <i className="fa-solid fa-circle-exclamation mt-0.5 shrink-0"></i>
                <span>{error}</span>
              </div>
            )}

            {sandboxWarning && (
              <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium flex items-start gap-2.5 leading-relaxed">
                <i className="fa-solid fa-triangle-exclamation mt-0.5 shrink-0 text-amber-600"></i>
                <span>{sandboxWarning}</span>
              </div>
            )}

            {existingAccountPrompt && (
              <div className="p-4 rounded-2xl bg-brand-soft border border-brand/20 text-brand text-xs font-medium space-y-2">
                <p>
                  {isAr
                    ? `يوجد حساب مسجل مسبقاً بالبريد (${existingAccountPrompt.email}). لحماية حسابك ومنع التكرار، يرجى تسجيل الدخول أولاً لربط الشركة الجديدة بحسابك.`
                    : `An account already exists for ${existingAccountPrompt.email}. To protect your identity and prevent duplicate accounts, please sign in first before linking a new company workspace.`}
                </p>
                <Link
                  to="/login"
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-brand text-white font-medium hover:bg-brand-hover"
                >
                  <span>{isAr ? 'الانتقال لتسجيل الدخول' : 'Go to Sign In'}</span>
                </Link>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-sm font-medium text-slate-800 mb-1.5">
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
                  className="w-full px-4 h-12 rounded-xl border border-slate-300 text-base"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-800 mb-1.5">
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
                  className="w-full px-4 h-12 rounded-xl border border-slate-300 text-base"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-800 mb-1.5">
                  {isAr ? 'البريد الإلكتروني للعمل' : 'Work Email'} *
                </label>
                <input
                  type="email"
                  required
                  value={ownerEmail}
                  onChange={(e) => setOwnerEmail(e.target.value)}
                  placeholder="owner@company.com"
                  dir="ltr"
                  className="w-full px-4 h-12 rounded-xl border border-slate-300 text-base"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-sm font-medium text-slate-800 mb-1.5">
                  {isAr ? 'الدولة' : 'Country'} *
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  className="w-full px-4 h-12 rounded-xl border border-slate-300 text-base"
                />
              </div>

              {!isAlreadySignedIn && (
                <>
                  <div>
                    <label className="block text-sm font-medium text-slate-800 mb-1.5">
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
                      className="w-full px-4 h-12 rounded-xl border border-slate-300 text-base"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-slate-800 mb-1.5">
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
                      className="w-full px-4 h-12 rounded-xl border border-slate-300 text-base"
                    />
                  </div>

                  <p className="sm:col-span-2 text-2xs font-semibold text-slate-500 leading-relaxed">
                    {isAr
                      ? 'تُحفظ كلمة مرورك بشكل مشفّر وآمن في خدمة المصادقة فقط ولا تُخزَّن في قاعدة البيانات أو تُرسل عبر البريد الإلكتروني. إذا كان بريدك مسجلاً مسبقاً، يرجى تسجيل الدخول أولاً.'
                      : 'Your password is stored strictly in Firebase Authentication (never in our database or emails). If your email already has an account, please sign in first to link your new company.'}
                  </p>
                </>
              )}
            </div>

            {/* Plan & Interval selector */}
            <div className="space-y-3 pt-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="text-xs font-semibold text-slate-700">
                  {isAr ? 'الباقة ودورة الفوترة' : 'Plan & Billing Cycle'}
                </label>
                {!isFreePlan && (
                  <div className="inline-flex rounded-xl bg-slate-100 p-1">
                    <button
                      type="button"
                      onClick={() => setBillingInterval('monthly')}
                      className={`px-3 py-1 rounded-lg text-2xs font-semibold ${
                        billingInterval === 'monthly' ? 'bg-brand text-white' : 'text-slate-600'
                      }`}
                    >
                      {isAr ? 'شهري' : 'Monthly'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setBillingInterval('yearly')}
                      className={`px-3 py-1 rounded-lg text-2xs font-semibold ${
                        billingInterval === 'yearly' ? 'bg-brand text-white' : 'text-slate-600'
                      }`}
                    >
                      {isAr ? 'سنوي' : 'Yearly'}
                    </button>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {SAAS_PLANS.map((p) => {
                  const active = p.id === planId;
                  const price = billingInterval === 'yearly' ? p.yearlyPriceUsd : p.monthlyPriceUsd;
                  return (
                    <button
                      type="button"
                      key={p.id}
                      onClick={() => setPlanId(p.id)}
                      className={`p-3.5 rounded-2xl border text-start transition ${
                        active
                          ? 'border-transparent bg-brand text-white'
                          : 'border-transparent bg-slate-100 hover:bg-brand-soft'
                      }`}
                    >
                      <div className="text-sm font-semibold">
                        {isAr ? p.nameAr : p.nameEn}
                      </div>
                      <div className="text-lg font-semibold mt-1 tabular-nums" dir="ltr">
                        {p.isFree ? (isAr ? '$0 دائم' : '$0 Free') : `$${price}/${billingInterval === 'yearly' ? 'yr' : 'mo'}`}
                      </div>
                      <div className="text-xs mt-0.5 opacity-80">
                        {p.maxActiveUsers} {isAr ? 'مستخدم نشط' : 'active users'}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Legal acceptance */}
            <div className="space-y-3 pt-2 text-base text-slate-700">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={acceptedTerms}
                  onChange={(e) => setAcceptedTerms(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-brand"
                />
                <span>
                  {isAr ? 'أوافق على ' : 'I accept the '}
                  <Link to="/terms" target="_blank" className="font-medium text-brand-accent-text underline">
                    {isAr ? 'الشروط والأحكام' : 'Terms of Service'}
                  </Link>
                </span>
              </label>
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={acceptedPrivacy}
                  onChange={(e) => setAcceptedPrivacy(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-brand"
                />
                <span>
                  {isAr ? 'أوافق على ' : 'I accept the '}
                  <Link to="/privacy" target="_blank" className="font-medium text-brand-accent-text underline">
                    {isAr ? 'سياسة الخصوصية' : 'Privacy Policy'}
                  </Link>
                </span>
              </label>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="pill w-full"
            >
              {submitting ? (
                <>
                  <i className="fa-solid fa-circle-notch fa-spin"></i>
                  <span>
                    {isFreePlan
                      ? isAr ? 'جارٍ إنشاء مساحة عملك المجانية...' : 'Creating Free Workspace...'
                      : isAr ? 'جارٍ التجهيز والتحويل إلى PayPal...' : 'Preparing PayPal Checkout...'}
                  </span>
                </>
              ) : isFreePlan ? (
                <>
                  <span>
                    {isAr ? 'إنشاء مساحة عمل مجانية (دون بطاقة)' : 'Create Free Workspace (No card required)'}
                  </span>
                </>
              ) : (
                <>
                  <i className="fa-brands fa-paypal text-base text-brand-accent-light"></i>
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
          <aside className="on-navy lg:col-span-5 lg:sticky lg:top-8 bg-brand-dark text-white rounded-3xl p-6 sm:p-10 space-y-7">
            <div>
              <h2 className="disp text-4xl">
                {isAr ? selectedPlan.nameAr : selectedPlan.nameEn}
              </h2>
              <p className="text-base text-slate-100 mt-2">
                {isAr ? selectedPlan.taglineAr : selectedPlan.taglineEn}
              </p>
            </div>

            <div className="space-y-3 text-base">
              <div className="flex justify-between">
                <span className="text-slate-100">{isAr ? 'الدورة' : 'Billing cycle'}</span>
                <span className="font-medium">
                  {isFreePlan
                    ? isAr ? 'مجانية دائمة' : 'Free Forever'
                    : billingInterval === 'yearly' ? (isAr ? 'سنوي' : 'Yearly') : isAr ? 'شهري' : 'Monthly'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-100">{isAr ? 'الحد الأقصى للمستخدمين' : 'Active user limit'}</span>
                <span className="font-medium tabular-nums">{selectedPlan.maxActiveUsers}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-100">{isAr ? 'بطاقة دفع مطلوبة' : 'Card required'}</span>
                <span className="font-medium">
                  {isFreePlan ? (isAr ? 'لا' : 'No') : (isAr ? 'عبر PayPal' : 'Via PayPal')}
                </span>
              </div>
              <div className="pt-3 border-t border-white/15 flex justify-between items-baseline">
                <span className="font-semibold">{isAr ? 'الإجمالي المستحق اليوم' : 'Due today'}</span>
                <span className="disp text-4xl text-brand-accent-light tabular-nums" dir="ltr">
                  ${amountUsd} USD
                </span>
              </div>
            </div>

            <div className="space-y-3 text-sm text-slate-200">
              <div className="flex items-start gap-2.5">
                <i className="fa-solid fa-shield-halved text-brand-accent mt-0.5"></i>
                <span>
                  {isFreePlan
                    ? isAr
                      ? 'الباقة المجانية دائمة وتشمل الحضور والطلبات والمشاريع وسلاسل الموافقات حتى 5 مستخدمين نشطين.'
                      : 'Permanent Free access includes attendance, requests, projects, shifts, and workflows for up to 5 active users.'
                    : isAr
                      ? 'يتم التحقق من السعر والخطة والدفع مباشرة على الخادم عبر واجهة PayPal الرسمية.'
                      : 'Pricing, seat limits, and payment confirmation are verified strictly on the server via PayPal.'}
                </span>
              </div>
              <div className="flex items-start gap-2.5">
                <i className="fa-solid fa-envelope-circle-check text-brand-accent mt-0.5"></i>
                <span>
                  {isAr
                    ? 'ستصلك رسالة تأكيد تحتوي رمز شركتك الفريد للبدء فوراً.'
                    : 'You will receive your unique Company ID immediately so your team can sign in.'}
                </span>
              </div>
            </div>
          </aside>
        </div>
        )}
      </main>
    </div>
  );
};
