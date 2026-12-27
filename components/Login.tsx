import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import * as ReactRouterDOM from 'react-router-dom';
import { dataService } from '../services/dataService';
import { User } from '../types';
import { AcceptInvite } from './workplace/AcceptInvite';
import { QrSignIn } from './workplace/QrSignIn';
import { Notice } from './workplace/ui';
import { useLanguage } from '../utils/LanguageContext';
import { SlowNote } from './SlowNote';
import { iconStart } from '../utils/homeIcon';
import { LanguageSelector } from './LanguageSelector';
import { BrandLogo } from './BrandLogo';
import { SitePanel } from './world/SitePanel';
import { clock } from './world/sky';

const { Link, useSearchParams } = ReactRouterDOM as any;

interface Props {
  onLogin: (user: User) => void;
}

const Login: React.FC<Props> = ({ onLogin }) => {
  const { t, isRtl } = useLanguage();
  const [searchParams] = useSearchParams();
  
  // Navigation tabs: 'signin' | 'signup'
  const [activeTab, setActiveTab] = useState<'signin' | 'signup'>(searchParams.get('join') ? 'signup' : 'signin');
  const inviteToken = searchParams.get('invite');
  
  // The code is shown on computers; `fromCode` means a phone scanned one without being signed in
  const [withPhone, setWithPhone] = useState(false);
  const fromCode = searchParams.has('scan');

  // Form fields
  const [companyId, setCompanyId] = useState(() => (searchParams.get('companyId') || searchParams.get('join') || iconStart.company).toUpperCase());
  const [email, setEmail] = useState(() => searchParams.get('email') || iconStart.email);
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');

  // States
  const [error, setError] = useState('');
  const [infoMessage, setInfoMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [showFixModal, setShowFixModal] = useState(false);
  const [showResetMode, setShowResetMode] = useState(false);
  const [resetLoading, setResetLoading] = useState(false);

  // Opens the line to the sign-in and database servers while the person is still typing
  useEffect(() => {
    const links = ['https://identitytoolkit.googleapis.com', 'https://firestore.googleapis.com'].map((href) => Object.assign(document.createElement('link'), { rel: 'preconnect', href, crossOrigin: 'anonymous' }));
    document.head.append(...links);
    return () => links.forEach((l) => l.remove());
  }, []);

  const handlePasswordActivationRequest = async () => {
    setError('');
    setInfoMessage('');
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) {
      setError(
        isRtl
          ? 'يرجى إدخال بريدك الإلكتروني أولاً لإرسال رابط تعيين كلمة المرور.'
          : 'Please enter your email address first to receive a password-setup link.'
      );
      return;
    }
    setResetLoading(true);
    try {
      const msg = await dataService.requestPasswordResetOrActivation(
        normalizedEmail,
        companyId.trim().toUpperCase() || undefined
      );
      setInfoMessage(msg);
    } catch (err: any) {
      setError(err?.message || t('unexpectedError'));
    } finally {
      setResetLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    const normalizedEmail = email.trim().toLowerCase();
    const cleanCompanyId = companyId.trim().toUpperCase();

    if (!cleanCompanyId) {
      setError(t('companyIdRequired'));
      setLoading(false);
      return;
    }

    try {
      if (activeTab === 'signin') {
        const user = await dataService.login(cleanCompanyId, normalizedEmail, password);
        if (user) {
          onLogin(user);
        }
      } else {
        // Sign Up Flow (Join Existing Company only)
        if (!name.trim()) {
          throw new Error(t('fullNameRequired'));
        }

        const user = await dataService.signUp(
          cleanCompanyId,
          normalizedEmail,
          password,
          name,
          'Pending',
          'Pending',
          false,
          undefined
        );
        if (user) {
          onLogin(user);
        }
      }
    } catch (err: any) {
      console.error("Authentication action failed:", err);
      if (err.code === 'auth/invalid-credential' || err.code === 'auth/user-not-found' || err.code === 'auth/wrong-password') {
        setError(t('incorrectCredentialsError'));
      } else if (err.code === 'auth/email-already-in-use') {
        setError(t('emailAlreadyInUseError'));
      } else if (err.code === 'auth/weak-password') {
        setError(t('weakPasswordError'));
      } else if (err.code === 'permission-denied' || err.message?.includes('permission')) {
        setError(t('firestorePermissionError'));
      } else {
        setError(err.message || t('unexpectedError'));
      }
    } finally {
      setLoading(false);
    }
  };

  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 10000);
    return () => window.clearInterval(id);
  }, []);
  const hour = now.getHours() + now.getMinutes() / 60;

  return (
    <SitePanel
      className="gatehouse !rounded-none min-h-screen !items-stretch"
      digits={clock(hour)}
      hour={hour}
      people={null}
      wide={{ az: 0.6, el: 0.2, dist: 66, x: 0, y: 4.4, z: 0, ox: -0.17, oy: -0.08 }}
      tall={{ az: 0.6, el: 0.24, dist: 104, x: 0, y: 5, z: 0, ox: 0, oy: 0.27 }}
    >
    <div className="flex-1 flex items-end md:items-center md:justify-end p-3 md:p-6 pt-[17rem] md:pt-6" dir={isRtl ? 'rtl' : 'ltr'}>
      <main className="w-full md:w-[27rem] bg-white text-slate-900 rounded-3xl p-6 sm:p-9 md:min-h-[calc(100vh-3rem)] flex flex-col justify-center">
        <div className="flex items-center justify-between gap-3 mb-8">
          <Link to="/"><BrandLogo variant="full" theme="light" size="md" /></Link>
          <LanguageSelector align="end" />
        </div>
        {inviteToken ? <AcceptInvite token={inviteToken} onLogin={onLogin} /> : <>
        <h1 className="disp text-4xl sm:text-5xl text-brand !leading-[1.05]">
          {activeTab === 'signin' ? (isRtl ? 'أهلاً بعودتك.' : 'Good to see you.') : (isRtl ? 'انضم إلى الفريق.' : 'Join your team.')}
        </h1>
        <p className="mt-3 mb-7 text-base text-slate-600">{t('workforceIdentity')}</p>
        {withPhone ? <QrSignIn onLogin={onLogin} onBack={() => setWithPhone(false)} /> : <>
        {fromCode && <div className="mb-5"><Notice>{isRtl ? 'لم تسجّل الدخول في هذا المتصفح. إذا كان لديك TeamFlow على شاشتك الرئيسية فافتحه، واضغط صورتك ثم "تسجيل الدخول على كمبيوتر". وإلا فسجّل الدخول هنا وامسح الرمز مرة أخرى.' : 'You are not signed in here. If TeamFlow is on your home screen, open it, press your picture, then Sign in on a computer. If not, sign in here and scan the code again.'}</Notice></div>}
        {/* TAB SELECTOR */}
        <div className="flex gap-1 p-1 rounded-full bg-slate-100">
          <button
            type="button"
            onClick={() => {
              setActiveTab('signin');
              setError('');
            }}
            className={`flex-1 h-11 rounded-full text-base font-medium transition-colors ${
              activeTab === 'signin'
                ? 'bg-brand text-white'
                : 'text-slate-600 hover:text-brand'
            }`}
          >
            {t('navLogin')}
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('signup');
              setError('');
            }}
            className={`flex-1 h-11 rounded-full text-base font-medium transition-colors ${
              activeTab === 'signup'
                ? 'bg-brand text-white'
                : 'text-slate-600 hover:text-brand'
            }`}
          >
            {t('navRegister')}
          </button>
        </div>
        
        <form onSubmit={handleSubmit} className="pt-6 space-y-5">
          {error && (
            <div role="alert" className="p-4 bg-rose-50 border border-rose-100 text-rose-600 rounded-2xl text-xs font-medium flex flex-col animate-fadeIn">
              <div className="flex items-start gap-3">
                <i className="fa-solid fa-circle-exclamation mt-0.5 text-base flex-shrink-0"></i>
                <span className="text-start">{error}</span>
              </div>
              {(error.includes('Permission') || error.includes('permission') || error.includes('رفض')) && (
                <button type="button" onClick={() => setShowFixModal(true)} className="mt-2 py-2 px-3 bg-rose-600 text-white rounded-lg text-2xs font-semibold text-center hover:bg-rose-700 transition shadow-md flex items-center justify-center gap-2">
                  <i className="fa-solid fa-screwdriver-wrench"></i>
                  <span>{t('fixDatabaseRulesBtn')}</span>
                </button>
              )}
            </div>
          )}

          {infoMessage && (
            <div role="status" className="p-4 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-2xl text-xs font-medium flex items-start gap-3 animate-fadeIn">
              <i className="fa-solid fa-circle-check mt-0.5 text-base flex-shrink-0"></i>
              <span className="text-start">{infoMessage}</span>
            </div>
          )}

          <div className="space-y-4">
            {/* COMPANY ID (Required for both sign-in and sign-up) */}
            <div>
              <label htmlFor="login-company" className="block text-sm font-medium text-slate-700 mb-1.5 text-start">{t('companyIdLabel')}</label>
              <div className="relative group">
                <input
                  id="login-company"
                  autoComplete="organization"
                  type="text"
                  required
                  dir="ltr"
                  className="w-full h-12 px-3.5 bg-white border border-slate-300 rounded-xl focus:border-brand transition-colors text-base text-slate-900 text-start"
                  placeholder={t('enterCompanyCode')}
                  value={companyId}
                  onChange={e => setCompanyId(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))}
                />
              </div>
              <p className="mt-1.5 text-sm text-slate-500 text-start">
                {activeTab === 'signin' ? t('loginInfoSub') : t('joinExistingCompanySub')}
              </p>
            </div>

            {/* SIGN UP EXTRAS */}
            {activeTab === 'signup' && (
              <>
                {/* Full Name */}
                <div>
                  <label htmlFor="login-name" className="block text-sm font-medium text-slate-700 mb-1.5 text-start">{t('fullNameLabel')}</label>
                  <div className="relative group">
                    <input
                  id="login-name"
                  autoComplete="name"
                      type="text"
                      required
                      className="w-full h-12 px-3.5 bg-white border border-slate-300 rounded-xl focus:border-brand transition-colors text-base text-slate-900 text-start"
                      placeholder={t('enterFullName')}
                      value={name}
                      onChange={e => setName(e.target.value)}
                    />
                  </div>
                </div>

                <div className="p-3.5 bg-amber-50 border border-amber-200/80 rounded-2xl flex items-start gap-2.5 text-start">
                  <i className="fa-solid fa-user-clock text-amber-600 text-xs mt-0.5 shrink-0"></i>
                  <p className="text-2xs font-semibold text-amber-900 leading-relaxed">
                    {t('pendingSignupNoticeNote')}
                  </p>
                </div>
              </>
            )}

            {/* EMAIL */}
            <div>
              <label htmlFor="login-email" className="block text-sm font-medium text-slate-700 mb-1.5 text-start">{t('emailLabel')}</label>
              <div className="relative group">
                <input
                  id="login-email"
                  autoComplete="email"
                  type="email"
                  required
                  dir="ltr"
                  className="w-full h-12 px-3.5 bg-white border border-slate-300 rounded-xl focus:border-brand transition-colors text-base text-slate-900 text-start"
                  placeholder="name@company.com"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                />
              </div>
            </div>

            {/* PASSWORD / SECURITY KEY */}
            <div>
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <label htmlFor="login-password" className="block text-sm font-medium text-slate-700 mb-1.5 text-start">
                  {t('securityKeyPassword')}
                </label>
                {activeTab === 'signin' && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowResetMode((prev) => !prev);
                      setError('');
                      setInfoMessage('');
                    }}
                    className="text-sm font-medium text-brand-accent-text hover:text-brand transition-colors"
                  >
                    {isRtl ? 'نسيت كلمة المرور / تفعيل الحساب؟' : 'Forgot password / Set password?'}
                  </button>
                )}
              </div>
              <div className="relative group">
                <input
                  id="login-password"
                  autoComplete={activeTab === 'signin' ? 'current-password' : 'new-password'}
                  type="password"
                  required={!showResetMode}
                  dir="ltr"
                  className="w-full h-12 px-3.5 bg-white border border-slate-300 rounded-xl focus:border-brand transition-colors text-base text-slate-900 text-start"
                  placeholder="••••••••"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                />
              </div>
              {activeTab === 'signin' && showResetMode && (
                <div className="mt-3 p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5 text-start">
                  <p className="text-2xs font-semibold text-slate-600 leading-relaxed">
                    {isRtl
                      ? 'أدخل بريدك الإلكتروني أعلاه (ورمز الشركة اختيارياً)، ثم اضغط أدناه لإرسال رابط آمن لتعيين أو إعادة تعيين كلمة المرور لحسابك في TeamFlow.'
                      : 'Enter your email address above (and optional Company ID), then click below to receive a secure link to set or reset your TeamFlow password.'}
                  </p>
                  <button
                    type="button"
                    disabled={resetLoading}
                    onClick={handlePasswordActivationRequest}
                    className="w-full py-2.5 rounded-xl bg-brand text-white text-2xs font-semibold hover:bg-brand-hover disabled:opacity-50"
                  >
                    {resetLoading ? (
                      <i className="fa-solid fa-circle-notch fa-spin"></i>
                    ) : isRtl ? (
                      'إرسال رابط تعيين كلمة المرور'
                    ) : (
                      'Send Password Setup Link'
                    )}
                  </button>
                </div>
              )}
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="pill w-full"
            style={loading ? { opacity: 1, cursor: 'progress' } : undefined}
          >
            {loading ? (
              <><i className="fa-solid fa-circle-notch fa-spin" aria-hidden="true"></i>{activeTab === 'signin' ? (isRtl ? 'جارٍ فتح حسابك' : 'Opening your account') : (isRtl ? 'جارٍ إنشاء حسابك' : 'Creating your account')}</>
            ) : activeTab === 'signin' ? (
              t('signInBtn')
            ) : (
              t('signUpBtn')
            )}
          </button>

          {loading && <SlowNote />}

          {activeTab === 'signin' && (
            <button type="button" onClick={() => { setError(''); setInfoMessage(''); setWithPhone(true); }} className="pill line w-full max-md:!hidden !mt-3"><i className="fa-solid fa-qrcode" aria-hidden="true"></i>{isRtl ? 'الدخول بهاتفك' : 'Sign in with your phone'}</button>
          )}

          {/* CORPORATE BRANDING FOOTER */}
          <div className="pt-6 border-t border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm font-medium">
              <Link to="/" className="text-slate-500 hover:text-brand transition-colors">
                {isRtl ? 'العودة لموقع تيم فلو' : 'Back to TeamFlow website'}
              </Link>
              <Link to="/get-started" className="text-brand-accent-text hover:underline">
                {isRtl ? 'إنشاء شركة جديدة' : 'Register a new company'}
              </Link>
            </div>
            
          </div>
        </form>
        <p className="mt-6 text-sm text-slate-500 leading-relaxed">{t('pwaNotice')}</p>
        </>}
        </>}
      </main>

      {showFixModal && typeof document !== 'undefined' && createPortal(
        <div
          className="fixed inset-0 bg-slate-950/75 backdrop-blur-md z-[500] flex items-center justify-center p-3 sm:p-6 animate-backdropIn"
          style={{
            paddingTop: 'max(0.75rem, env(safe-area-inset-top))',
            paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))',
          }}
          dir={isRtl ? 'rtl' : 'ltr'}
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowFixModal(false);
          }}
        >
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-2xl w-full max-h-[calc(100dvh-1.5rem)] sm:max-h-[min(90dvh,calc(100dvh-3rem))] overflow-hidden flex flex-col animate-scaleIn">
            <div className="bg-rose-600 px-4 py-3.5 sm:px-6 sm:py-5 text-white flex justify-between items-center gap-3 shrink-0">
              <div className="text-start min-w-0">
                <h2 className="text-base sm:text-xl font-semibold flex items-center gap-2.5 truncate">
                  <i className="fa-solid fa-shield-halved shrink-0"></i>
                  <span className="truncate">{t('permissionFixTitle')}</span>
                </h2>
                <p className="text-2xs sm:text-xs text-rose-100 font-medium mt-1 truncate">{t('databaseAccessSub')}</p>
              </div>
              <button type="button" onClick={() => setShowFixModal(false)} className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center shrink-0 transition-colors">
                <i className="fa-solid fa-xmark text-base"></i>
              </button>
            </div>
            <div className="p-4 sm:p-6 overflow-y-auto overscroll-contain flex-1 min-h-0">
              <pre className="bg-slate-50 p-4 sm:p-5 rounded-xl border border-slate-200 text-2xs font-mono text-slate-600 overflow-x-auto select-all max-h-[320px] leading-relaxed text-left" dir="ltr">
                {dataService.getRecommendedRules()}
              </pre>
            </div>
            <div className="px-4 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-4 bg-slate-50 border-t border-slate-100 flex justify-end shrink-0">
              <button type="button" onClick={() => setShowFixModal(false)} className="w-full sm:w-auto h-11 sm:h-10 px-6 bg-brand text-white rounded-xl font-semibold text-xs hover:bg-brand-hover transition-colors shadow-sm">
                {t('publishedRulesBtn')}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
    </SitePanel>
  );
};

export default Login;
