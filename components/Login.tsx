import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import { dataService } from '../services/dataService';
import { User } from '../types';
import { useLanguage } from '../utils/LanguageContext';
import { LanguageSelector } from './LanguageSelector';
import { BrandLogo } from './BrandLogo';

interface Props {
  onLogin: (user: User) => void;
}

const Login: React.FC<Props> = ({ onLogin }) => {
  const { t, isRtl } = useLanguage();
  const [searchParams] = useSearchParams();
  
  // Navigation tabs: 'signin' | 'signup'
  const [activeTab, setActiveTab] = useState<'signin' | 'signup'>('signin');
  
  // Form fields
  const [companyId, setCompanyId] = useState(() => (searchParams.get('companyId') || '').toUpperCase());
  const [email, setEmail] = useState(() => searchParams.get('email') || '');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');

  // States
  const [error, setError] = useState('');
  const [infoMessage, setInfoMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [showFixModal, setShowFixModal] = useState(false);
  const [showResetMode, setShowResetMode] = useState(false);
  const [resetLoading, setResetLoading] = useState(false);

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

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-slate-100 px-4 md:px-8 safe-screen-pad relative" dir={isRtl ? 'rtl' : 'ltr'}>
      {/* Floating Language Selection Widget in Top Corner */}
      <div className="absolute safe-floating-top end-4 z-50">
        <LanguageSelector align="end" />
      </div>

      <div className="max-w-md w-full bg-white rounded-[2.5rem] shadow-2xl shadow-slate-200 overflow-hidden transition-all duration-500 animate-fadeIn">
        
        {/* HEADER SECTION */}
        <div className="bg-[#142D4E] px-8 py-8 text-center border-b-2 border-[#14B8A6]/40">
          <h1 className="flex justify-center mb-2">
            <BrandLogo variant="full" theme="dark" size="lg" />
          </h1>
          <p className="text-slate-300 text-[10px] font-bold uppercase tracking-[0.2em]">
            {t('workforceIdentity')}
          </p>
        </div>

        {/* TAB SELECTOR */}
        <div className="flex border-b border-slate-100">
          <button
            type="button"
            onClick={() => {
              setActiveTab('signin');
              setError('');
            }}
            className={`flex-1 py-4 text-xs font-black uppercase tracking-wider text-center border-b-2 transition-all ${
              activeTab === 'signin'
                ? 'border-brand text-brand'
                : 'border-transparent text-slate-400 hover:text-slate-600'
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
            className={`flex-1 py-4 text-xs font-black uppercase tracking-wider text-center border-b-2 transition-all ${
              activeTab === 'signup'
                ? 'border-brand text-brand'
                : 'border-transparent text-slate-400 hover:text-slate-600'
            }`}
          >
            {t('navRegister')}
          </button>
        </div>
        
        <form onSubmit={handleSubmit} className="p-8 pb-6 space-y-5">
          {error && (
            <div className="p-4 bg-rose-50 border border-rose-100 text-rose-600 rounded-2xl text-xs font-bold flex flex-col animate-fadeIn">
              <div className="flex items-start gap-3">
                <i className="fa-solid fa-circle-exclamation mt-0.5 text-base flex-shrink-0"></i>
                <span className="text-start">{error}</span>
              </div>
              {(error.includes('Permission') || error.includes('permission') || error.includes('رفض')) && (
                <button type="button" onClick={() => setShowFixModal(true)} className="mt-2 py-2 px-3 bg-rose-600 text-white rounded-lg text-[9px] uppercase font-black tracking-widest text-center hover:bg-rose-700 transition-all shadow-md flex items-center justify-center gap-2">
                  <i className="fa-solid fa-screwdriver-wrench"></i>
                  <span>{t('fixDatabaseRulesBtn')}</span>
                </button>
              )}
            </div>
          )}

          {infoMessage && (
            <div className="p-4 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-2xl text-xs font-bold flex items-start gap-3 animate-fadeIn">
              <i className="fa-solid fa-circle-check mt-0.5 text-base flex-shrink-0"></i>
              <span className="text-start">{infoMessage}</span>
            </div>
          )}

          <div className="space-y-4">
            {/* COMPANY ID (Required for both sign-in and sign-up) */}
            <div>
              <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 ms-1 text-start">{t('companyIdLabel')}</label>
              <div className="relative group">
                <i className="fa-solid fa-building absolute start-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-brand-accent-text transition-colors"></i>
                <input
                  type="text"
                  required
                  dir="ltr"
                  className="w-full ps-12 pe-5 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl focus:ring-2 focus:ring-brand/25 focus:border-brand outline-none transition-all font-bold text-slate-700 uppercase text-start"
                  placeholder={t('enterCompanyCode')}
                  value={companyId}
                  onChange={e => setCompanyId(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))}
                />
              </div>
              <p className="mt-1.5 text-[9px] font-bold text-brand-accent-text uppercase tracking-wide ms-1 leading-normal text-start">
                {activeTab === 'signin' ? t('loginInfoSub') : t('joinExistingCompanySub')}
              </p>
            </div>

            {/* SIGN UP EXTRAS */}
            {activeTab === 'signup' && (
              <>
                {/* Full Name */}
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 ms-1 text-start">{t('fullNameLabel')}</label>
                  <div className="relative group">
                    <i className="fa-solid fa-user absolute start-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-brand-accent-text transition-colors"></i>
                    <input
                      type="text"
                      required
                      className="w-full ps-12 pe-5 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl focus:ring-2 focus:ring-brand/25 focus:border-brand outline-none transition-all font-bold text-slate-700 text-start"
                      placeholder={t('enterFullName')}
                      value={name}
                      onChange={e => setName(e.target.value)}
                    />
                  </div>
                </div>

                <div className="p-3.5 bg-amber-50 border border-amber-200/80 rounded-2xl flex items-start gap-2.5 text-start">
                  <i className="fa-solid fa-user-clock text-amber-600 text-xs mt-0.5 shrink-0"></i>
                  <p className="text-[11px] font-semibold text-amber-900 leading-relaxed">
                    {t('pendingSignupNoticeNote')}
                  </p>
                </div>
              </>
            )}

            {/* EMAIL */}
            <div>
              <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 ms-1 text-start">{t('emailLabel')}</label>
              <div className="relative group">
                <i className="fa-solid fa-envelope absolute start-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-brand-accent-text transition-colors"></i>
                <input
                  type="email"
                  required
                  dir="ltr"
                  className="w-full ps-12 pe-5 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl focus:ring-2 focus:ring-brand/25 focus:border-brand outline-none transition-all font-bold text-slate-700 text-start"
                  placeholder="name@company.com"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                />
              </div>
            </div>

            {/* PASSWORD / SECURITY KEY */}
            <div>
              <div className="flex items-center justify-between mb-1 ms-1">
                <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest text-start">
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
                    className="text-[10px] font-bold text-brand-accent-text hover:text-brand transition-colors"
                  >
                    {isRtl ? 'نسيت كلمة المرور / تفعيل الحساب؟' : 'Forgot password / Set password?'}
                  </button>
                )}
              </div>
              <div className="relative group">
                <i className="fa-solid fa-lock absolute start-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-brand-accent-text transition-colors"></i>
                <input
                  type="password"
                  required={!showResetMode}
                  dir="ltr"
                  className="w-full ps-12 pe-5 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl focus:ring-2 focus:ring-brand/25 focus:border-brand outline-none transition-all font-bold text-slate-700 text-start"
                  placeholder="••••••••"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                />
              </div>
              {activeTab === 'signin' && showResetMode && (
                <div className="mt-3 p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5 text-start">
                  <p className="text-[11px] font-semibold text-slate-600 leading-relaxed">
                    {isRtl
                      ? 'أدخل بريدك الإلكتروني أعلاه (ورمز الشركة اختيارياً)، ثم اضغط أدناه لإرسال رابط آمن لتعيين أو إعادة تعيين كلمة المرور لحسابك في TeamFlow.'
                      : 'Enter your email address above (and optional Company ID), then click below to receive a secure link to set or reset your TeamFlow password.'}
                  </p>
                  <button
                    type="button"
                    disabled={resetLoading}
                    onClick={handlePasswordActivationRequest}
                    className="w-full py-2.5 rounded-xl bg-[#142D4E] text-white text-[11px] font-black uppercase tracking-wider hover:bg-[#1e3e69] disabled:opacity-50"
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
            className="w-full bg-brand text-white font-black py-4 rounded-2xl hover:bg-brand-hover transition-colors shadow-sm active:scale-[0.98] disabled:opacity-50 mt-4 text-xs uppercase tracking-wider"
          >
            {loading ? (
              <i className="fa-solid fa-circle-notch fa-spin"></i>
            ) : activeTab === 'signin' ? (
              t('signInBtn')
            ) : (
              t('signUpBtn')
            )}
          </button>

          {/* CORPORATE BRANDING FOOTER */}
          <div className="pt-6 text-center border-t border-slate-50 space-y-3">
            <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] font-bold">
              <a href="#/" className="text-slate-500 hover:text-[#142D4E] transition-colors">
                {isRtl ? '← العودة لموقع تيم فلو' : '← Back to TeamFlow website'}
              </a>
              <span className="text-slate-200">|</span>
              <a href="#/get-started" className="text-[#0F766E] hover:underline">
                {isRtl ? 'إنشاء شركة جديدة' : 'Register a new company'}
              </a>
            </div>
            <p className="text-[10px] font-black text-slate-300 uppercase tracking-[0.2em]">
              {t('smartAttendanceCloud')}
            </p>
          </div>
        </form>
      </div>

      {/* PWA INSTRUCTIONS */}
      <div className="mt-8 px-4 text-center max-w-sm animate-fadeIn">
        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest leading-relaxed">
          {t('pwaNotice')}
        </p>
      </div>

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
                <h2 className="text-base sm:text-xl font-black flex items-center gap-2.5 truncate">
                  <i className="fa-solid fa-shield-halved shrink-0"></i>
                  <span className="truncate">{t('permissionFixTitle')}</span>
                </h2>
                <p className="text-[10px] sm:text-xs text-rose-100 uppercase tracking-widest font-bold mt-1 truncate">{t('databaseAccessSub')}</p>
              </div>
              <button type="button" onClick={() => setShowFixModal(false)} className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center shrink-0 transition-colors">
                <i className="fa-solid fa-xmark text-base"></i>
              </button>
            </div>
            <div className="p-4 sm:p-6 overflow-y-auto overscroll-contain flex-1 min-h-0">
              <pre className="bg-slate-50 p-4 sm:p-5 rounded-xl border border-slate-200 text-[10px] font-mono text-slate-600 overflow-x-auto select-all max-h-[320px] leading-relaxed text-left" dir="ltr">
                {dataService.getRecommendedRules()}
              </pre>
            </div>
            <div className="px-4 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-4 bg-slate-50 border-t border-slate-100 flex justify-end shrink-0">
              <button type="button" onClick={() => setShowFixModal(false)} className="w-full sm:w-auto h-11 sm:h-10 px-6 bg-brand text-white rounded-xl font-black text-xs uppercase tracking-widest hover:bg-brand-hover transition-colors shadow-sm">
                {t('publishedRulesBtn')}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};

export default Login;
