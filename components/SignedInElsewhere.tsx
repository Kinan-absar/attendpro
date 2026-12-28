import React from 'react';
import { useLanguage } from '../utils/LanguageContext';
import { BrandLogo } from './BrandLogo';

/** Shown in the older tab after someone else signs in with the same browser. */
export const SignedInElsewhere: React.FC = () => {
  const { isRtl } = useLanguage();
  return (
    <main dir={isRtl ? 'rtl' : 'ltr'} className="min-h-screen flex flex-col items-center justify-center gap-5 bg-slate-50 px-6 text-center">
      <BrandLogo variant="full" theme="light" size="lg" />
      <h1 className="disp text-3xl sm:text-4xl text-brand mt-4">{isRtl ? 'تم تسجيل خروجك من هذه الصفحة' : 'You were signed out here'}</h1>
      <p role="status" className="max-w-md text-base text-slate-600">
        {isRtl ? 'سجّل شخص آخر الدخول إلى TeamFlow في صفحة أخرى من هذا المتصفح. يعمل حساب واحد فقط في المتصفح في الوقت نفسه.' : 'Another person signed in to TeamFlow in a different tab. Only one account can be open in a browser at a time.'}
      </p>
      <button type="button" className="pill" onClick={() => window.location.reload()}>{isRtl ? 'المتابعة بالحساب الجديد' : 'Continue with the new account'}</button>
      <p className="max-w-md text-sm text-slate-500">{isRtl ? 'للعودة إلى حسابك، تابع ثم سجّل الخروج وادخل من جديد.' : 'To use your own account again, continue, sign out, then sign in.'}</p>
    </main>
  );
};
