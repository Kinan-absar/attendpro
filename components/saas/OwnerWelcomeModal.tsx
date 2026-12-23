import React from 'react';
import { createPortal } from 'react-dom';
import * as ReactRouterDOM from 'react-router-dom';
import { useLanguage } from '../../utils/LanguageContext';

const { Link } = ReactRouterDOM as any;

export const OwnerWelcomeModal: React.FC<{
  companyName: string;
  companyId: string;
  onDismiss: () => void;
}> = ({ companyName, companyId, onDismiss }) => {
  const { language, isRtl } = useLanguage();
  const isAr = language === 'ar';

  const items = [
    {
      icon: 'fa-location-dot',
      to: '/admin/location',
      label: isAr ? 'إضافة موقع المشروع والنطاق الجغرافي' : 'Configure your first worksite & geofence',
    },
    {
      icon: 'fa-calendar-day',
      to: '/admin/shifts',
      label: isAr ? 'إعداد ورديات العمل' : 'Set up work shift schedules',
    },
    {
      icon: 'fa-diagram-project',
      to: '/admin/workflows',
      label: isAr ? 'تخصيص سلاسل الموافقات' : 'Customize approval workflows',
    },
    {
      icon: 'fa-users-gear',
      to: '/admin/users',
      label: isAr ? 'إضافة أو استيراد الموظفين (Excel)' : 'Add or bulk-import employees',
    },
    {
      icon: 'fa-credit-card',
      to: '/admin/billing',
      label: isAr ? 'مراجعة الباقة وعدد المقاعد' : 'Review your plan & seat usage',
    },
  ];

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[240] bg-slate-950/45 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-6 animate-backdropIn"
      style={{
        paddingTop: 'max(0.75rem, env(safe-area-inset-top))',
        paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))',
      }}
      dir={isRtl ? 'rtl' : 'ltr'}
    >
      <div className="bg-white w-full max-w-lg max-h-[calc(100dvh-1.5rem)] sm:max-h-[min(90dvh,calc(100dvh-3rem))] rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col animate-scaleIn">
        <div className="p-4 sm:p-6 space-y-4 overflow-y-auto overscroll-contain flex-1 min-h-0">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-brand-accent/15 text-brand-accent-text text-2xs font-semibold">
              <i className="fa-solid fa-sparkles"></i>
              <span>{isAr ? 'مرحباً بك في تيم فلو' : 'Welcome to TeamFlow'}</span>
            </div>
            <h2 className="text-lg sm:text-xl font-semibold text-brand">
              {isAr ? `مساحة عمل ${companyName} جاهزة` : `${companyName} is ready to launch`}
            </h2>
            <p className="text-xs text-slate-600">
              {isAr ? 'رمز شركتك لمشاركته مع الموظفين: ' : 'Share this Company ID with your employees: '}
              <strong className="font-mono text-brand" dir="ltr">{companyId}</strong>
            </p>
          </div>

          <div className="space-y-2">
            {items.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                onClick={onDismiss}
                className="flex items-center justify-between gap-3 px-4 py-3 rounded-2xl border border-slate-200 hover:border-brand-accent hover:bg-slate-50 transition text-xs font-medium text-slate-800"
              >
                <span className="flex items-center gap-3 min-w-0">
                  <i className={`fa-solid ${item.icon} text-brand-accent-text w-4 text-center shrink-0`}></i>
                  <span className="truncate">{item.label}</span>
                </span>
                <i className={`fa-solid ${isRtl ? 'fa-chevron-left' : 'fa-chevron-right'} text-2xs text-slate-400 shrink-0`}></i>
              </Link>
            ))}
          </div>
        </div>

        <div className="px-4 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-4 bg-slate-50 border-t border-slate-100 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onDismiss}
            className="w-full sm:w-auto h-11 sm:h-10 px-5 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover"
          >
            {isAr ? 'متابعة إلى لوحة التحكم' : 'Continue to Dashboard'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
