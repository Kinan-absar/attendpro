import React from 'react';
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

  return (
    <div
      className="fixed inset-0 z-[240] bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4"
      dir={isRtl ? 'rtl' : 'ltr'}
    >
      <div className="bg-white w-full max-w-lg rounded-3xl border border-slate-200 shadow-2xl p-6 sm:p-8 space-y-5">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#14B8A6]/15 text-[#0F766E] text-[11px] font-black">
            <i className="fa-solid fa-sparkles"></i>
            <span>{isAr ? 'مرحباً بك في تيم فلو' : 'Welcome to TeamFlow'}</span>
          </div>
          <h2 className="text-xl font-black text-[#142D4E]">
            {isAr ? `مساحة عمل ${companyName} جاهزة` : `${companyName} is ready to launch`}
          </h2>
          <p className="text-xs text-slate-600">
            {isAr ? 'رمز شركتك لمشاركته مع الموظفين: ' : 'Share this Company ID with your employees: '}
            <strong className="font-mono text-[#142D4E]" dir="ltr">{companyId}</strong>
          </p>
        </div>

        <div className="space-y-2">
          {items.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              onClick={onDismiss}
              className="flex items-center justify-between gap-3 px-4 py-3 rounded-2xl border border-slate-200 hover:border-[#14B8A6] hover:bg-slate-50 transition-all text-xs font-bold text-slate-800"
            >
              <span className="flex items-center gap-3">
                <i className={`fa-solid ${item.icon} text-[#0F766E] w-4 text-center`}></i>
                <span>{item.label}</span>
              </span>
              <i className={`fa-solid ${isRtl ? 'fa-chevron-left' : 'fa-chevron-right'} text-[10px] text-slate-400`}></i>
            </Link>
          ))}
        </div>

        <div className="flex justify-end pt-1">
          <button
            type="button"
            onClick={onDismiss}
            className="px-5 py-2.5 rounded-xl bg-[#142D4E] text-white text-xs font-black hover:bg-[#1e3e69]"
          >
            {isAr ? 'متابعة إلى لوحة التحكم' : 'Continue to Dashboard'}
          </button>
        </div>
      </div>
    </div>
  );
};
