import React, { useEffect, useState } from 'react';
import * as ReactRouterDOM from 'react-router-dom';
import { BrandLogo } from '../BrandLogo';
import { LanguageSelector } from '../LanguageSelector';
import { useLanguage } from '../../utils/LanguageContext';
import { saasApi } from '../../services/saasApi';

const { Link, useSearchParams } = ReactRouterDOM as any;

export const CheckoutStatus: React.FC<{ mode: 'success' | 'pending' | 'cancel' | 'failed' }> = ({
  mode,
}) => {
  const { language, isRtl } = useLanguage();
  const isAr = language === 'ar';
  const [searchParams] = useSearchParams();

  const intentId = searchParams.get('intentId') || undefined;
  const subscriptionId =
    searchParams.get('subscription_id') || searchParams.get('ba_token') || undefined;

  const [verifying, setVerifying] = useState(mode === 'success' || mode === 'pending');
  const [result, setResult] = useState<{
    status: 'provisioned' | 'pending_payment' | 'retry_pending' | 'failed';
    companyId?: string;
    companyName?: string;
    ownerEmail?: string;
    maxActiveUsers?: number;
    activationEmailSent?: boolean;
    message: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runVerification = async () => {
    if (!intentId && !subscriptionId) {
      setVerifying(false);
      setError(
        isAr
          ? 'لم يتم العثور على مرجع الدفع للتحقق منه.'
          : 'No checkout reference was provided to verify.'
      );
      return;
    }
    setVerifying(true);
    setError(null);
    try {
      const res = await saasApi.verifyCheckout({ intentId, subscriptionId });
      setResult(res);
    } catch (err: any) {
      setError(err?.message || (isAr ? 'تعذر التحقق من حالة الدفع.' : 'Unable to verify checkout status.'));
    } finally {
      setVerifying(false);
    }
  };

  useEffect(() => {
    if (mode === 'success' || mode === 'pending') {
      void runVerification();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, intentId, subscriptionId]);

  const isProvisioned = result?.status === 'provisioned';
  const isCancel = mode === 'cancel';
  const isFailed = mode === 'failed' || result?.status === 'failed';

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col" dir={isRtl ? 'rtl' : 'ltr'}>
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <Link to="/">
            <BrandLogo variant="full" theme="light" size="sm" />
          </Link>
          <LanguageSelector align="end" />
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <div className="max-w-lg w-full bg-white rounded-3xl border border-slate-200 shadow-lg p-8 text-center space-y-6">
          {verifying ? (
            <>
              <div className="w-16 h-16 rounded-2xl mx-auto bg-[#142D4E]/10 text-[#142D4E] flex items-center justify-center text-2xl">
                <i className="fa-solid fa-circle-notch fa-spin"></i>
              </div>
              <div className="space-y-2">
                <h1 className="text-2xl font-black text-[#142D4E]">
                  {isAr ? 'جارٍ التحقق من دفعة PayPal...' : 'Verifying PayPal payment...'}
                </h1>
                <p className="text-sm text-slate-600">
                  {isAr
                    ? 'نتحقق الآن مباشرة من PayPal قبل تفعيل مساحة عمل شركتك.'
                    : 'We are confirming your subscription directly with PayPal before provisioning your workspace.'}
                </p>
              </div>
            </>
          ) : isProvisioned && result ? (
            <>
              <div className="w-16 h-16 rounded-2xl mx-auto bg-emerald-100 text-emerald-700 flex items-center justify-center text-2xl">
                <i className="fa-solid fa-circle-check"></i>
              </div>
              <div className="space-y-2">
                <h1 className="text-2xl font-black text-[#142D4E]">
                  {isAr ? 'تم تفعيل مساحة عمل شركتك!' : 'Your workspace is ready!'}
                </h1>
                <p className="text-sm text-slate-600">
                  {isAr
                    ? `تم تجهيز شركة ${result.companyName} بنجاح.`
                    : `${result.companyName} has been provisioned and verified.`}
                </p>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-5 text-start space-y-2 text-sm">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 font-bold">{isAr ? 'رمز الشركة (Company ID)' : 'Company ID'}</span>
                  <span className="font-mono font-black text-[#142D4E]" dir="ltr">{result.companyId}</span>
                </div>
                {result.ownerEmail && (
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500 font-bold">{isAr ? 'بريد المالك' : 'Owner Email'}</span>
                    <span className="font-bold text-slate-900 truncate" dir="ltr">{result.ownerEmail}</span>
                  </div>
                )}
                {result.maxActiveUsers && (
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500 font-bold">{isAr ? 'حد المستخدمين النشطين' : 'Active User Limit'}</span>
                    <span className="font-black text-emerald-700 tabular-nums">{result.maxActiveUsers}</span>
                  </div>
                )}
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                {result.activationEmailSent
                  ? isAr
                    ? 'تم إرسال تفاصيل حسابك ورمز الشركة إلى بريدك الإلكتروني. إذا اخترت كلمة مرور أثناء التسجيل، يمكنك تسجيل الدخول مباشرة.'
                    : 'Your workspace details and Company ID have been sent to your email. If you created a password during registration, you can sign in right away.'
                  : isAr
                    ? 'سجّل الدخول باستخدام رمز الشركة أعلاه وكلمة المرور التي اخترتها، أو اضغط "نسيت كلمة المرور / تفعيل الحساب" في صفحة الدخول لتعيين كلمة مرور جديدة.'
                    : 'Sign in using the Company ID above and the password you created during registration, or click "Forgot password / Set password?" on the Login page if you need to set one.'}
              </p>
              <Link
                to={`/login?companyId=${encodeURIComponent(result.companyId || '')}&email=${encodeURIComponent(result.ownerEmail || '')}`}
                className="w-full py-3.5 rounded-2xl bg-[#142D4E] text-white text-sm font-black inline-flex items-center justify-center gap-2 hover:bg-[#1e3e69]"
              >
                <span>{isAr ? 'تسجيل الدخول إلى مساحة العمل' : 'Sign In to Workspace'}</span>
              </Link>
            </>
          ) : isCancel ? (
            <>
              <div className="w-16 h-16 rounded-2xl mx-auto bg-amber-100 text-amber-700 flex items-center justify-center text-2xl">
                <i className="fa-solid fa-ban"></i>
              </div>
              <h1 className="text-2xl font-black text-[#142D4E]">
                {isAr ? 'تم إلغاء عملية الدفع' : 'Checkout cancelled'}
              </h1>
              <p className="text-sm text-slate-600">
                {isAr
                  ? 'لم يتم خصم أي مبلغ ولم يتم إنشاء الشركة. يمكنك العودة واختيار الباقة في أي وقت.'
                  : 'No payment was charged and no company workspace was created. You can try again anytime.'}
              </p>
              <Link
                to="/get-started"
                className="w-full py-3.5 rounded-2xl bg-[#142D4E] text-white text-sm font-black inline-flex items-center justify-center"
              >
                {isAr ? 'المحاولة مرة أخرى' : 'Return to Checkout'}
              </Link>
            </>
          ) : (
            <>
              <div
                className={`w-16 h-16 rounded-2xl mx-auto flex items-center justify-center text-2xl ${
                  isFailed || error ? 'bg-rose-100 text-rose-700' : 'bg-indigo-100 text-indigo-700'
                }`}
              >
                <i className={`fa-solid ${isFailed || error ? 'fa-circle-exclamation' : 'fa-clock'}`}></i>
              </div>
              <h1 className="text-2xl font-black text-[#142D4E]">
                {isFailed || error
                  ? isAr ? 'تعذر إكمال التفعيل' : 'Activation not completed yet'
                  : isAr ? 'بانتظار تأكيد PayPal' : 'Awaiting PayPal confirmation'}
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed">
                {error || result?.message}
              </p>
              <div className="flex flex-col sm:flex-row gap-3">
                {(intentId || subscriptionId) && (
                  <button
                    type="button"
                    onClick={runVerification}
                    className="flex-1 py-3 rounded-xl bg-[#142D4E] text-white text-xs font-black hover:bg-[#1e3e69]"
                  >
                    {isAr ? 'إعادة التحقق' : 'Re-verify Payment'}
                  </button>
                )}
                <Link
                  to="/get-started"
                  className="flex-1 py-3 rounded-xl border border-slate-200 text-slate-700 text-xs font-bold hover:bg-slate-50 inline-flex items-center justify-center"
                >
                  {isAr ? 'العودة للتسجيل' : 'Back to Checkout'}
                </Link>
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  );
};
