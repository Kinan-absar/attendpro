import React, { useEffect, useState } from 'react';
import { useLanguage } from '../utils/LanguageContext';

/** Appears only when something takes longer than a few seconds, so nobody thinks the app has stopped. */
export const SlowNote: React.FC<{ className?: string }> = ({ className = '' }) => {
  const { isRtl } = useLanguage();
  const [late, setLate] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setLate(true), 4000);
    return () => window.clearTimeout(id);
  }, []);
  return (
    <p role="status" dir={isRtl ? 'rtl' : 'ltr'} className={`text-base text-slate-600 text-center empty:hidden ${className}`}>
      {late ? navigator.onLine === false ? (isRtl ? 'لا يوجد اتصال بالإنترنت. سيفتح TeamFlow تلقائياً عند عودة الاتصال.' : 'No internet connection. TeamFlow opens by itself when you are back online.') : (isRtl ? 'ما زلنا نعمل على فتحه. قد يستغرق ذلك وقتاً أطول مع الإنترنت البطيء.' : 'Still opening. This can take longer on a slow connection.') : null}
    </p>
  );
};
