import React, { useState } from 'react';
import * as ReactRouterDOM from 'react-router-dom';
import { BrandLogo } from '../BrandLogo';
import { LanguageSelector } from '../LanguageSelector';
import { useLanguage } from '../../utils/LanguageContext';
import { ENTERPRISE_PLAN, SAAS_PLANS, getYearlySavingsPercent } from '../../utils/saasPlans';
import type { BillingInterval } from '../../types';

const { Link } = ReactRouterDOM as any;

export type PublicPageSection =
  | 'home'
  | 'features'
  | 'pricing'
  | 'how-it-works'
  | 'faq'
  | 'contact'
  | 'terms'
  | 'privacy';

interface PublicWebsiteProps {
  section?: PublicPageSection;
}

const FEATURES = [
  {
    icon: 'fa-location-crosshairs',
    titleEn: 'GPS Geofenced Attendance',
    titleAr: 'حضور وانصراف بالنطاق الجغرافي',
    descEn: 'Verify check-ins inside each project worksite radius with live status tracking and automatic shift-end handling.',
    descAr: 'تحقق من تسجيل الحضور داخل نطاق كل مشروع مع متابعة فورية وإغلاق تلقائي ذكي للورديات.',
  },
  {
    icon: 'fa-diagram-project',
    titleEn: 'Multi-Level Approvals',
    titleAr: 'موافقات متعددة المستويات',
    descEn: 'Route leave, advances, HR letters, and material requisitions through customizable approval chains.',
    descAr: 'توجيه طلبات الإجازات والسلف والخطابات وطلبات المواد عبر سلاسل موافقات قابلة للتخصيص.',
  },
  {
    icon: 'fa-file-excel',
    titleEn: 'Payroll Exports & Bulk Import',
    titleAr: 'تصدير الرواتب والاستيراد الجماعي',
    descEn: 'Generate monthly attendance and payroll-ready Excel reports and onboard entire teams from a spreadsheet.',
    descAr: 'إصدار تقارير الحضور والرواتب الشهرية واستيراد فرق العمل بالكامل من ملفات Excel.',
  },
  {
    icon: 'fa-shield-halved',
    titleEn: 'Isolated Company Security',
    titleAr: 'عزل وأمان بيانات كل شركة',
    descEn: 'Strict tenant isolation keeps every company separate, with salary, IBAN, and Iqama data locked in private records.',
    descAr: 'عزل كامل لبيانات كل شركة مع حماية الرواتب والآيبان والإقامة في سجلات خاصة ومشفرة الصلاحيات.',
  },
  {
    icon: 'fa-bell',
    titleEn: 'Email & Push Alerts',
    titleAr: 'تنبيهات البريد والمتصفح',
    descEn: 'Instant notifications keep managers and employees aligned across pending approvals, updates, and broadcasts.',
    descAr: 'إشعارات فورية تبقي المدراء والموظفين على اطلاع بكل موافقة وتحديث وتعميم داخلي.',
  },
  {
    icon: 'fa-mobile-screen-button',
    titleEn: 'Installable Arabic & English PWA',
    titleAr: 'تطبيق ويب عربي وإنجليزي',
    descEn: 'Works smoothly on mobile and desktop with full RTL/LTR support and offline-ready installability.',
    descAr: 'يعمل بسلاسة على الجوال والحاسوب بدعم كامل للعربية والإنجليزية وإمكانية التثبيت كتطبيق.',
  },
];

const STEPS = [
  {
    num: '01',
    titleEn: 'Choose Your Plan',
    titleAr: 'اختر باقتك',
    descEn: 'Start free forever for up to 5 active users, or choose Starter, Basic, Standard, Pro, or Business as your team grows.',
    descAr: 'ابدأ مجاناً للأبد حتى 5 مستخدمين، أو اختر الباقة المناسبة مع نمو فريقك.',
  },
  {
    num: '02',
    titleEn: 'Instant Free or PayPal Setup',
    titleAr: 'تفعيل مجاني فوري أو عبر PayPal',
    descEn: 'No card is needed for the Free plan. Paid subscriptions are processed securely through PayPal and verified server-side.',
    descAr: 'لا تحتاج الباقة المجانية إلى بطاقة دفع. الاشتراكات المدفوعة تُعالج بأمان عبر PayPal ويتم التحقق منها على الخادم.',
  },
  {
    num: '03',
    titleEn: 'Workspace Ready Immediately',
    titleAr: 'مساحة عمل جاهزة فوراً',
    descEn: 'Receive your unique Company ID and welcome confirmation by email with zero manual waiting.',
    descAr: 'استلم رمز شركتك ورسالة التأكيد عبر البريد الإلكتروني فوراً دون انتظار.',
  },
  {
    num: '04',
    titleEn: 'Invite Your Team',
    titleAr: 'أضف فريق العمل',
    descEn: 'Add employees manually or via Excel, configure projects and shifts, and start tracking immediately.',
    descAr: 'أضف الموظفين يدوياً أو عبر Excel، وأعدّ المشاريع والورديات وابدأ فوراً.',
  },
];

const FAQS = [
  {
    qEn: 'How are active users counted?',
    aEn: 'Active users include both company admins and active employees. Disabled or suspended accounts do not count toward your plan seat limit.',
    qAr: 'كيف يتم احتساب المستخدمين النشطين؟',
    aAr: 'يشمل العدد المدراء والموظفين النشطين فقط. لا تُحتسب الحسابات المعطّلة أو الموقوفة ضمن حد الباقة.',
  },
  {
    qEn: 'Is the Free plan really permanent?',
    aEn: 'Yes. The Free plan supports up to 5 active users (admins + employees) permanently with $0 cost, no PayPal checkout, and no credit card required.',
    qAr: 'هل الباقة المجانية مجانية بشكل دائم؟',
    aAr: 'نعم، الباقة المجانية دائمة وليست فترة تجريبية، وتدعم حتى 5 مستخدمين نشطين (مدراء + موظفون) بتكلفة 0$ ودون بطاقة دفع.',
  },
  {
    qEn: 'Can I upgrade or downgrade later?',
    aEn: 'Yes. Company owners can change plans anytime from the Billing dashboard. Downgrading never deletes existing employees; you simply stay within your new limit when adding staff.',
    qAr: 'هل يمكنني الترقية أو تخفيض الباقة لاحقاً؟',
    aAr: 'نعم، يمكن لمالك الشركة تغيير الباقة في أي وقت من لوحة الفوترة، ولا يتم حذف بيانات أي موظف عند التخفيض.',
  },
  {
    qEn: 'What happens if I cancel my subscription?',
    aEn: 'Auto-renewal stops immediately, and your team retains paid access until the end of your current billing period. Your company records remain safely preserved.',
    qAr: 'ماذا يحدث عند إلغاء الاشتراك؟',
    aAr: 'يتوقف التجديد التلقائي ويستمر وصولك المدفوع حتى نهاية الفترة الحالية مع حفظ جميع بيانات الشركة بأمان.',
  },
  {
    qEn: 'How do my employees log in?',
    aEn: 'After your company is provisioned, share your unique Company ID with employees. They log in or register using the Login portal to join your company workspace.',
    qAr: 'كيف يسجل موظفو شركتي الدخول؟',
    aAr: 'بعد تفعيل شركتك، شارك رمز الشركة الفريد مع الموظفين لتسجيل الدخول أو طلب الانضمام عبر صفحة الدخول.',
  },
];

export const PublicWebsite: React.FC<PublicWebsiteProps> = ({ section = 'home' }) => {
  const { language, isRtl } = useLanguage();
  const isAr = language === 'ar';
  const [interval, setInterval] = useState<BillingInterval>('monthly');
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navItems = [
    { to: '/features', label: isAr ? 'المميزات' : 'Features' },
    { to: '/pricing', label: isAr ? 'الأسعار' : 'Pricing' },
    { to: '/how-it-works', label: isAr ? 'كيف يعمل' : 'How It Works' },
    { to: '/faq', label: isAr ? 'الأسئلة الشائعة' : 'FAQ' },
    { to: '/contact', label: isAr ? 'تواصل معنا' : 'Contact' },
  ];

  const renderLegalPage = (type: 'terms' | 'privacy') => {
    const isTerms = type === 'terms';
    return (
      <section className="max-w-4xl mx-auto px-4 sm:px-6 py-16 space-y-6">
        <div className="bg-white rounded-3xl border border-slate-200 p-8 sm:p-10 shadow-sm space-y-5">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#14B8A6]/10 text-[#0F766E] text-xs font-bold">
            <i className={`fa-solid ${isTerms ? 'fa-file-contract' : 'fa-user-shield'}`}></i>
            <span>{isTerms ? (isAr ? 'الشروط والأحكام' : 'Terms of Service') : (isAr ? 'سياسة الخصوصية' : 'Privacy Policy')}</span>
          </div>
          <h1 className="text-3xl font-black text-[#142D4E]">
            {isTerms
              ? isAr ? 'شروط استخدام منصة تيم فلو' : 'TeamFlow Terms of Service'
              : isAr ? 'سياسة الخصوصية وحماية البيانات' : 'TeamFlow Privacy Policy'}
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            {isAr
              ? 'هذا النص يمثل نموذجاً أساسياً مبدئياً ويجب مراجعته واعتماده قانونياً قبل الإطلاق التجاري النهائي.'
              : 'This placeholder policy should be reviewed and finalized by legal counsel prior to full commercial launch.'}
          </p>
          <div className="space-y-4 text-sm text-slate-700 leading-relaxed">
            <div>
              <h2 className="font-black text-slate-900 mb-1">
                {isTerms
                  ? isAr ? '1. الاشتراكات والفوترة' : '1. Subscriptions & Billing'
                  : isAr ? '1. عزل بيانات الشركات' : '1. Company Data Isolation'}
              </h2>
              <p>
                {isTerms
                  ? isAr
                    ? 'تُدار الاشتراكات بشكل دوري عبر PayPal وفق الباقة والفترة المختارة. يُحتسب الحد الأقصى للمستخدمين النشطين شاملاً المدراء والموظفين النشطين.'
                    : 'Subscriptions renew automatically through PayPal according to your selected plan and interval. Active user limits include both admins and active employees.'
                  : isAr
                    ? 'تُخزّن بيانات كل شركة بشكل معزول تماماً باستخدام معرّف الشركة، وتُفصل بيانات الرواتب والهوية والبنوك في مجموعة محمية.'
                    : 'Each tenant organization is isolated by its company identifier, with salary, identity, and banking records separated into protected private documents.'}
              </p>
            </div>
            <div>
              <h2 className="font-black text-slate-900 mb-1">
                {isTerms
                  ? isAr ? '2. الإلغاء وحفظ البيانات' : '2. Cancellation & Data Retention'
                  : isAr ? '2. معالجة المدفوعات' : '2. Payment Processing'}
              </h2>
              <p>
                {isTerms
                  ? isAr
                    ? 'عند إلغاء الاشتراك يتوقف التجديد التلقائي ويستمر الوصول حتى نهاية الفترة المدفوعة، وتبقى بيانات الشركة محفوظة.'
                    : 'Cancelling stops future renewals while preserving paid access through the end of the current billing period. Company records are never deleted automatically.'
                  : isAr
                    ? 'لا تقوم منصة تيم فلو بتخزين بيانات بطاقات الدفع أو كلمات مرور PayPal، وتُعالج جميع المدفوعات مباشرة عبر PayPal.'
                    : 'TeamFlow never stores payment card numbers or PayPal passwords. All billing transactions are processed directly by PayPal.'}
              </p>
            </div>
          </div>
          <div className="pt-4 border-t border-slate-100 flex flex-wrap gap-3">
            <Link
              to="/get-started"
              className="px-5 py-2.5 rounded-xl bg-[#142D4E] text-white text-xs font-bold hover:bg-[#1e3e69] transition-colors"
            >
              {isAr ? 'ابدأ الآن' : 'Get Started'}
            </Link>
            <Link
              to="/"
              className="px-5 py-2.5 rounded-xl border border-slate-200 text-slate-700 text-xs font-bold hover:bg-slate-50 transition-colors"
            >
              {isAr ? 'العودة للرئيسية' : 'Back to Home'}
            </Link>
          </div>
        </div>
      </section>
    );
  };

  const renderPricingSection = (standalone = false) => (
    <section id="pricing" className={`max-w-7xl mx-auto px-4 sm:px-6 ${standalone ? 'py-16' : 'py-20'}`}>
      <div className="text-center max-w-2xl mx-auto space-y-4">
        <p className="text-xs font-black uppercase tracking-[0.2em] text-[#0F766E]">
          {isAr ? 'خطط واضحة وشفافة' : 'Transparent SaaS Pricing'}
        </p>
        <h2 className="text-3xl sm:text-4xl font-black text-[#142D4E] tracking-tight">
          {isAr ? 'ابدأ مجاناً وتوسّع حسب حجم فريقك' : 'Start free, scale with your team'}
        </h2>
        <p className="text-sm sm:text-base text-slate-600">
          {isAr
            ? 'باقة مجانية دائمة حتى 5 مستخدمين دون بطاقة دفع، وباقات مدفوعة مرنة عبر PayPal.'
            : 'Permanent Free plan for up to 5 active users with no credit card required, plus flexible paid plans via PayPal.'}
        </p>

        {/* Billing Interval Toggle */}
        <div className="pt-2 inline-flex items-center p-1.5 rounded-2xl bg-slate-200/70 border border-slate-200">
          <button
            type="button"
            onClick={() => setInterval('monthly')}
            className={`px-5 py-2 rounded-xl text-xs font-black transition-all ${
              interval === 'monthly'
                ? 'bg-[#142D4E] text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {isAr ? 'شهري' : 'Monthly'}
          </button>
          <button
            type="button"
            onClick={() => setInterval('yearly')}
            className={`px-5 py-2 rounded-xl text-xs font-black transition-all inline-flex items-center gap-2 ${
              interval === 'yearly'
                ? 'bg-[#142D4E] text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <span>{isAr ? 'سنوي' : 'Yearly'}</span>
            <span className="px-2 py-0.5 rounded-md bg-[#14B8A6] text-white text-[10px] font-black">
              {isAr ? 'وفّر 17%' : 'SAVE 17%'}
            </span>
          </button>
        </div>
      </div>

      {/* Plan Cards Grid: Free + 5 Paid Plans */}
      <div className="mt-12 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 items-stretch">
        {SAAS_PLANS.map((plan) => {
          const isFree = Boolean(plan.isFree);
          const price = interval === 'yearly' ? plan.yearlyPriceUsd : plan.monthlyPriceUsd;
          const savings = getYearlySavingsPercent(plan.id);
          const features = isAr ? plan.featuresAr : plan.featuresEn;
          return (
            <div
              key={plan.id}
              className={`rounded-3xl p-7 flex flex-col justify-between transition-all ${
                plan.recommended
                  ? 'bg-[#142D4E] text-white shadow-2xl shadow-[#142D4E]/20 ring-2 ring-[#14B8A6]'
                  : isFree
                    ? 'bg-white text-slate-900 border-2 border-[#14B8A6]/50 shadow-sm hover:shadow-lg'
                    : 'bg-white text-slate-900 border border-slate-200 shadow-sm hover:shadow-lg'
              }`}
            >
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className={`text-xl font-black ${plan.recommended ? 'text-white' : 'text-[#142D4E]'}`}>
                    {isAr ? plan.nameAr : plan.nameEn}
                  </h3>
                  {plan.recommended && (
                    <span className="px-3 py-1 rounded-md bg-[#14B8A6] text-white text-[10px] font-black uppercase tracking-wider">
                      {isAr ? 'الأكثر طلباً' : 'Popular'}
                    </span>
                  )}
                  {isFree && (
                    <span className="px-3 py-1 rounded-md bg-[#14B8A6]/15 text-[#0F766E] text-[10px] font-black uppercase tracking-wider">
                      {isAr ? 'دائمة' : 'Forever'}
                    </span>
                  )}
                </div>

                <p className={`text-sm leading-relaxed ${plan.recommended ? 'text-slate-200' : 'text-slate-600'}`}>
                  {isAr ? plan.taglineAr : plan.taglineEn}
                </p>

                <div className="pt-2 pb-4 border-b border-current/10">
                  <div className="flex items-baseline gap-1.5" dir="ltr">
                    <span className="text-4xl font-black tabular-nums">${price}</span>
                    <span className={`text-sm font-bold ${plan.recommended ? 'text-slate-300' : 'text-slate-500'}`}>
                      {isFree
                        ? isAr ? 'مجاناً للأبد' : 'forever'
                        : `/${interval === 'yearly' ? (isAr ? 'سنة' : 'year') : isAr ? 'شهر' : 'month'}`}
                    </span>
                  </div>
                  <p className={`mt-1.5 text-xs font-bold ${plan.recommended ? 'text-[#5EEAD4]' : 'text-[#0F766E]'}`}>
                    {isAr
                      ? `حتى ${plan.maxActiveUsers} مستخدماً نشطاً`
                      : `Up to ${plan.maxActiveUsers} active users`}
                    {!isFree && interval === 'yearly' && savings > 0
                      ? ` · ${isAr ? `توفير ${savings}%` : `Save ${savings}%`}`
                      : isFree
                        ? ` · ${isAr ? 'لا يتطلب بطاقة' : 'No card required'}`
                        : ''}
                  </p>
                </div>

                <ul className="space-y-2.5">
                  {features.map((feat, idx) => (
                    <li key={idx} className="flex items-start gap-2.5 text-sm">
                      <i
                        className={`fa-solid fa-circle-check mt-0.5 shrink-0 ${
                          plan.recommended ? 'text-[#14B8A6]' : 'text-[#0F766E]'
                        }`}
                      ></i>
                      <span className={plan.recommended ? 'text-slate-100' : 'text-slate-700'}>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="pt-7">
                <Link
                  to={isFree ? '/get-started?plan=free' : `/get-started?plan=${plan.id}&interval=${interval}`}
                  className={`w-full py-3.5 rounded-2xl text-sm font-black inline-flex items-center justify-center gap-2 transition-all ${
                    plan.recommended
                      ? 'bg-[#14B8A6] text-[#0D213B] hover:bg-[#2dd4bf] shadow-lg shadow-[#14B8A6]/30'
                      : 'bg-[#142D4E] text-white hover:bg-[#1e3e69]'
                  }`}
                >
                  <span>
                    {isFree
                      ? isAr ? 'ابدأ مجاناً' : 'Start Free'
                      : isAr ? `اختر باقة ${plan.nameAr}` : `Start with ${plan.nameEn}`}
                  </span>
                  <i className={`fa-solid ${isRtl ? 'fa-arrow-left' : 'fa-arrow-right'} text-xs`}></i>
                </Link>
              </div>
            </div>
          );
        })}
      </div>

      {/* Enterprise Card */}
      <div className="mt-8 bg-[#142D4E] text-white rounded-3xl p-7 sm:p-9 border border-white/10 shadow-xl flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="space-y-3 max-w-2xl">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-md bg-white/10 text-[#5EEAD4] text-[10px] font-black uppercase tracking-widest">
            <i className="fa-solid fa-building"></i>
            <span>{isAr ? ENTERPRISE_PLAN.nameAr : ENTERPRISE_PLAN.nameEn}</span>
          </div>
          <h3 className="text-2xl font-black">
            {isAr ? 'أكثر من 300 مستخدم نشط؟ لدينا حل مخصص لمؤسستك' : 'Need more than 300 active users?'}
          </h3>
          <p className="text-sm text-slate-200 leading-relaxed">
            {isAr ? ENTERPRISE_PLAN.taglineAr : ENTERPRISE_PLAN.taglineEn}
          </p>
          <div className="flex flex-wrap gap-x-6 gap-y-2 pt-1 text-xs font-bold text-slate-200">
            {(isAr ? ENTERPRISE_PLAN.featuresAr : ENTERPRISE_PLAN.featuresEn).map((f, i) => (
              <span key={i} className="inline-flex items-center gap-2">
                <i className="fa-solid fa-check text-[#14B8A6]"></i>
                <span>{f}</span>
              </span>
            ))}
          </div>
        </div>
        <div className="shrink-0">
          <Link
            to="/contact"
            className="px-7 py-3.5 rounded-2xl bg-[#14B8A6] text-[#0D213B] text-sm font-black hover:bg-[#2dd4bf] transition-colors inline-flex items-center gap-2"
          >
            <span>{isAr ? ENTERPRISE_PLAN.priceLabelAr : ENTERPRISE_PLAN.priceLabelEn}</span>
            <i className={`fa-solid ${isRtl ? 'fa-arrow-left' : 'fa-arrow-right'} text-xs`}></i>
          </Link>
        </div>
      </div>

      {/* Compact Plan Comparison Table */}
      <div className="mt-12 bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100">
          <h3 className="text-base font-black text-[#142D4E]">
            {isAr ? 'مقارنة سريعة بين الباقات' : 'Quick plan comparison'}
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm text-start">
            <thead className="bg-slate-50 text-[11px] font-black uppercase text-slate-500">
              <tr>
                <th className="px-6 py-3 text-start">{isAr ? 'الباقة' : 'Plan'}</th>
                <th className="px-6 py-3 text-start">{isAr ? 'المستخدمون النشطون' : 'Active Users'}</th>
                <th className="px-6 py-3 text-start">{isAr ? 'شهري' : 'Monthly'}</th>
                <th className="px-6 py-3 text-start">{isAr ? 'سنوي' : 'Yearly'}</th>
                <th className="px-6 py-3 text-start">{isAr ? 'الدفع' : 'Checkout'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {SAAS_PLANS.map((plan) => (
                <tr key={plan.id} className={plan.recommended ? 'bg-brand-soft/40' : ''}>
                  <td className="px-6 py-3.5 font-black text-[#142D4E]">
                    {isAr ? plan.nameAr : plan.nameEn}
                  </td>
                  <td className="px-6 py-3.5 font-bold tabular-nums text-slate-700">
                    {plan.maxActiveUsers}
                  </td>
                  <td className="px-6 py-3.5 font-bold tabular-nums text-slate-900" dir="ltr">
                    ${plan.monthlyPriceUsd}
                  </td>
                  <td className="px-6 py-3.5 font-bold tabular-nums text-slate-900" dir="ltr">
                    ${plan.yearlyPriceUsd}
                  </td>
                  <td className="px-6 py-3.5 text-slate-600 font-bold">
                    {plan.isFree
                      ? isAr ? 'مجانية (دون بطاقة)' : 'No card required'
                      : 'PayPal'}
                  </td>
                </tr>
              ))}
              <tr>
                <td className="px-6 py-3.5 font-black text-[#142D4E]">
                  {isAr ? ENTERPRISE_PLAN.nameAr : ENTERPRISE_PLAN.nameEn}
                </td>
                <td className="px-6 py-3.5 font-bold text-slate-700">
                  {isAr ? ENTERPRISE_PLAN.usersLabelAr : ENTERPRISE_PLAN.usersLabelEn}
                </td>
                <td className="px-6 py-3.5 font-bold text-slate-700" colSpan={2}>
                  {isAr ? ENTERPRISE_PLAN.priceLabelAr : ENTERPRISE_PLAN.priceLabelEn}
                </td>
                <td className="px-6 py-3.5">
                  <Link to="/contact" className="text-[#0F766E] font-bold hover:underline">
                    {isAr ? 'تواصل معنا' : 'Contact Sales'}
                  </Link>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );

  const renderFeaturesSection = (standalone = false) => (
    <section id="features" className={`max-w-7xl mx-auto px-4 sm:px-6 ${standalone ? 'py-16' : 'py-20'}`}>
      <div className="text-center max-w-2xl mx-auto space-y-3">
        <p className="text-xs font-black uppercase tracking-[0.2em] text-[#0F766E]">
          {isAr ? 'قدرات المنصة' : 'Built for Real Operations'}
        </p>
        <h2 className="text-3xl sm:text-4xl font-black text-[#142D4E] tracking-tight">
          {isAr ? 'كل ما يحتاجه فريقك في منصة واحدة' : 'Everything your operations team needs'}
        </h2>
      </div>

      <div className="mt-12 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {FEATURES.map((f, idx) => (
          <div
            key={idx}
            className="bg-white rounded-3xl border border-slate-200 p-7 shadow-sm hover:shadow-md hover:border-[#14B8A6]/50 transition-all space-y-4"
          >
            <div className="w-12 h-12 rounded-2xl bg-[#142D4E] text-[#14B8A6] flex items-center justify-center text-xl shadow-sm">
              <i className={`fa-solid ${f.icon}`}></i>
            </div>
            <h3 className="text-lg font-black text-[#142D4E]">{isAr ? f.titleAr : f.titleEn}</h3>
            <p className="text-sm text-slate-600 leading-relaxed">{isAr ? f.descAr : f.descEn}</p>
          </div>
        ))}
      </div>
    </section>
  );

  const renderHowItWorks = (standalone = false) => (
    <section className={`bg-[#142D4E] text-white ${standalone ? 'py-20' : 'py-20'}`}>
      <div className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="text-center max-w-2xl mx-auto space-y-3">
          <p className="text-xs font-black uppercase tracking-[0.2em] text-[#5EEAD4]">
            {isAr ? 'إعداد مؤتمت بالكامل' : 'Automated Onboarding'}
          </p>
          <h2 className="text-3xl sm:text-4xl font-black tracking-tight">
            {isAr ? 'من الاشتراك إلى التشغيل خلال دقائق' : 'Launch your company workspace in minutes'}
          </h2>
        </div>

        <div className="mt-12 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
          {STEPS.map((s) => (
            <div key={s.num} className="bg-white/5 border border-white/10 rounded-3xl p-6 space-y-3">
              <span className="text-3xl font-black text-[#14B8A6] tabular-nums">{s.num}</span>
              <h3 className="text-lg font-black text-white">{isAr ? s.titleAr : s.titleEn}</h3>
              <p className="text-sm text-slate-300 leading-relaxed">{isAr ? s.descAr : s.descEn}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );

  const renderFaqSection = (standalone = false) => (
    <section className={`max-w-4xl mx-auto px-4 sm:px-6 ${standalone ? 'py-16' : 'py-20'}`}>
      <div className="text-center space-y-3 mb-10">
        <p className="text-xs font-black uppercase tracking-[0.2em] text-[#0F766E]">
          {isAr ? 'الأسئلة الشائعة' : 'FAQ'}
        </p>
        <h2 className="text-3xl font-black text-[#142D4E]">
          {isAr ? 'إجابات سريعة قبل البدء' : 'Common questions answered'}
        </h2>
      </div>
      <div className="space-y-3">
        {FAQS.map((item, idx) => {
          const open = openFaq === idx;
          return (
            <div key={idx} className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
              <button
                type="button"
                onClick={() => setOpenFaq(open ? null : idx)}
                className="w-full px-6 py-4 flex items-center justify-between gap-4 text-start font-bold text-slate-900 hover:bg-slate-50 transition-colors"
              >
                <span className="text-sm sm:text-base">{isAr ? item.qAr : item.qEn}</span>
                <i className={`fa-solid ${open ? 'fa-minus' : 'fa-plus'} text-[#0F766E] text-xs shrink-0`}></i>
              </button>
              {open && (
                <div className="px-6 pb-5 text-sm text-slate-600 leading-relaxed border-t border-slate-100 pt-3">
                  {isAr ? item.aAr : item.aEn}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );

  const renderContactSection = () => (
    <section className="max-w-4xl mx-auto px-4 sm:px-6 py-16">
      <div className="bg-white rounded-3xl border border-slate-200 p-8 sm:p-10 shadow-sm grid grid-cols-1 md:grid-cols-2 gap-8 items-center">
        <div className="space-y-4">
          <p className="text-xs font-black uppercase tracking-[0.2em] text-[#0F766E]">
            {isAr ? 'الدعم والمبيعات' : 'Contact TeamFlow'}
          </p>
          <h1 className="text-3xl font-black text-[#142D4E]">
            {isAr ? 'هل تحتاج مساعدة في اختيار الباقة؟' : 'Need help choosing a plan?'}
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            {isAr
              ? 'فريقنا جاهز لدعمكم في إعداد شركتكم أو الإجابة عن استفسارات الفوترة والاشتراكات.'
              : 'Our team is ready to assist with workspace onboarding, PayPal billing, or multi-site deployment questions.'}
          </p>
          <div className="space-y-2.5 text-sm text-slate-700 pt-2">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-[#14B8A6]/10 text-[#0F766E] flex items-center justify-center">
                <i className="fa-solid fa-envelope"></i>
              </div>
              <span className="font-bold" dir="ltr">support@teamflow-absar.vercel.app</span>
            </div>
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-[#142D4E]/10 text-[#142D4E] flex items-center justify-center">
                <i className="fa-solid fa-globe"></i>
              </div>
              <span className="font-bold" dir="ltr">https://teamflow-absar.vercel.app</span>
            </div>
          </div>
        </div>
        <div className="bg-slate-50 rounded-2xl border border-slate-200 p-6 space-y-4">
          <h3 className="text-base font-black text-[#142D4E]">
            {isAr ? 'مستعد للانطلاق فوراً؟' : 'Ready to launch right now?'}
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed">
            {isAr
              ? 'يمكنك إنشاء مساحة عمل شركتك وتفعيلها تلقائياً خلال دقائق عبر الاشتراك الآمن.'
              : 'Create your company workspace automatically in minutes through our secure PayPal checkout.'}
          </p>
          <Link
            to="/get-started"
            className="w-full py-3 rounded-xl bg-[#142D4E] text-white text-xs font-black inline-flex items-center justify-center gap-2 hover:bg-[#1e3e69] transition-colors"
          >
            <span>{isAr ? 'ابدأ تسجيل شركتك' : 'Get Started Now'}</span>
            <i className={`fa-solid ${isRtl ? 'fa-arrow-left' : 'fa-arrow-right'} text-[11px]`}></i>
          </Link>
          <Link
            to="/login"
            className="w-full py-3 rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-bold inline-flex items-center justify-center gap-2 hover:bg-slate-100 transition-colors"
          >
            <span>{isAr ? 'دخول الموظفين والعملاء الحاليين' : 'Existing User Sign In'}</span>
          </Link>
        </div>
      </div>
    </section>
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col" dir={isRtl ? 'rtl' : 'ltr'}>
      {/* Sticky Public Header */}
      <header className="sticky top-0 z-50 bg-white/95 backdrop-blur-md border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <Link to="/" className="shrink-0 flex items-center">
            <BrandLogo variant="full" theme="light" size="sm" />
          </Link>

          <nav className="hidden lg:flex items-center gap-6">
            {navItems.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className="text-sm font-bold text-slate-600 hover:text-[#142D4E] transition-colors"
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <LanguageSelector align="end" />
            <Link
              to="/login"
              className="hidden sm:inline-flex px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-[#142D4E] hover:bg-slate-100 transition-colors"
            >
              {isAr ? 'تسجيل الدخول' : 'Login'}
            </Link>
            <Link
              to="/get-started"
              className="px-4 py-2 rounded-xl bg-[#142D4E] text-white text-xs font-black hover:bg-[#1e3e69] transition-colors shadow-sm"
            >
              {isAr ? 'ابدأ الآن' : 'Get Started'}
            </Link>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="lg:hidden w-9 h-9 rounded-xl border border-slate-200 flex items-center justify-center text-slate-700"
              aria-label="Toggle menu"
            >
              <i className={`fa-solid ${mobileMenuOpen ? 'fa-xmark' : 'fa-bars'}`}></i>
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="lg:hidden bg-white border-t border-slate-200 px-4 py-4 space-y-2">
            {navItems.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                onClick={() => setMobileMenuOpen(false)}
                className="block px-3 py-2 rounded-xl text-sm font-bold text-slate-700 hover:bg-slate-100"
              >
                {item.label}
              </Link>
            ))}
            <Link
              to="/login"
              onClick={() => setMobileMenuOpen(false)}
              className="block px-3 py-2 rounded-xl text-sm font-bold text-[#142D4E] bg-slate-100"
            >
              {isAr ? 'تسجيل الدخول' : 'Login'}
            </Link>
          </div>
        )}
      </header>

      <main className="flex-1">
        {section === 'home' && (
          <>
            {/* Hero Section */}
            <section className="relative overflow-hidden bg-[#142D4E] text-white">
              <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(20,184,166,0.25),transparent_50%)] pointer-events-none" />
              <div className="max-w-7xl mx-auto px-4 sm:px-6 py-20 lg:py-28 relative grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
                <div className="lg:col-span-7 space-y-6 text-start">
                  <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/10 border border-white/15 text-[#5EEAD4] text-xs font-bold">
                    <span className="w-2 h-2 rounded-full bg-[#14B8A6] animate-statusPulse"></span>
                    <span>{isAr ? 'منصة متكاملة لإدارة الموظفين والعمليات' : 'Employee & Business Management Platform'}</span>
                  </div>
                  <h1 className="text-4xl sm:text-5xl lg:text-6xl font-black tracking-tight leading-[1.1]">
                    {isAr ? 'أدِر فريقك، وبسّط أعمالك.' : 'Manage Your Team. Simplify Your Business.'}
                  </h1>
                  <p className="text-base sm:text-lg text-slate-200 max-w-2xl leading-relaxed">
                    {isAr
                      ? 'يجمع TeamFlow إدارة الحضور والانصراف وطلبات الموظفين والموافقات وتنسيق المشاريع في منصة واحدة سهلة الاستخدام.'
                      : 'TeamFlow brings attendance, employee requests, approvals, and project coordination together in one simple platform.'}
                  </p>
                  <div className="flex flex-wrap items-center gap-3 pt-2">
                    <Link
                      to="/get-started"
                      className="px-7 py-3.5 rounded-2xl bg-[#14B8A6] text-[#0D213B] text-sm font-black hover:bg-[#2dd4bf] transition-all shadow-lg shadow-[#14B8A6]/30 inline-flex items-center gap-2"
                    >
                      <span>{isAr ? 'ابدأ واختر باقتك' : 'Get Started'}</span>
                      <i className={`fa-solid ${isRtl ? 'fa-arrow-left' : 'fa-arrow-right'} text-xs`}></i>
                    </Link>
                    <Link
                      to="/pricing"
                      className="px-6 py-3.5 rounded-2xl bg-white/10 border border-white/20 text-white text-sm font-bold hover:bg-white/20 transition-all"
                    >
                      {isAr ? 'عرض الأسعار' : 'View Pricing'}
                    </Link>
                    <Link
                      to="/login"
                      className="px-5 py-3.5 rounded-2xl text-slate-200 hover:text-white text-sm font-bold inline-flex items-center gap-2"
                    >
                      <i className="fa-solid fa-right-to-bracket text-xs"></i>
                      <span>{isAr ? 'دخول الموظفين' : 'Employee Login'}</span>
                    </Link>
                  </div>
                </div>

                {/* Live Product Preview Card */}
                <div className="lg:col-span-5">
                  <div className="bg-white/10 backdrop-blur-md border border-white/15 rounded-3xl p-6 space-y-5 shadow-2xl">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-[11px] font-bold uppercase tracking-widest text-[#5EEAD4]">
                          {isAr ? 'مساحة عمل جاهزة للتشغيل' : 'Isolated Tenant Workspace'}
                        </p>
                        <h3 className="text-lg font-black text-white mt-0.5">
                          {isAr ? 'إعداد فوري عبر PayPal' : 'Automated via PayPal'}
                        </h3>
                      </div>
                      <div className="w-11 h-11 rounded-2xl bg-[#14B8A6]/20 text-[#5EEAD4] flex items-center justify-center text-lg">
                        <i className="fa-solid fa-building-shield"></i>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="bg-[#0D213B]/60 rounded-2xl p-4 border border-white/10">
                        <p className="text-[11px] text-slate-300 font-bold">{isAr ? 'ابدأ من' : 'Start at'}</p>
                        <p className="text-2xl font-black text-white mt-1 tabular-nums" dir="ltr">$0 Free</p>
                      </div>
                      <div className="bg-[#0D213B]/60 rounded-2xl p-4 border border-white/10">
                        <p className="text-[11px] text-slate-300 font-bold">{isAr ? 'توسّع حتى' : 'Scale up to'}</p>
                        <p className="text-2xl font-black text-[#5EEAD4] mt-1 tabular-nums">300+ {isAr ? 'مستخدم' : 'users'}</p>
                      </div>
                    </div>
                    <ul className="space-y-2.5 text-xs font-bold text-slate-200">
                      <li className="flex items-center gap-2.5">
                        <i className="fa-solid fa-check text-[#14B8A6]"></i>
                        <span>{isAr ? 'رمز شركة فريد وتفعيل آمن عبر البريد' : 'Unique Company ID & secure email activation'}</span>
                      </li>
                      <li className="flex items-center gap-2.5">
                        <i className="fa-solid fa-check text-[#14B8A6]"></i>
                        <span>{isAr ? 'عزل كامل لبيانات كل شركة وموظفيها' : 'Strict company data & private HR isolation'}</span>
                      </li>
                      <li className="flex items-center gap-2.5">
                        <i className="fa-solid fa-check text-[#14B8A6]"></i>
                        <span>{isAr ? 'دعم العربية والإنجليزية وتطبيق PWA' : 'Arabic/English RTL/LTR & installable PWA'}</span>
                      </li>
                    </ul>
                  </div>
                </div>
              </div>
            </section>

            {renderFeaturesSection(false)}
            {renderHowItWorks(false)}
            {renderPricingSection(false)}
            {renderFaqSection(false)}
          </>
        )}

        {section === 'features' && renderFeaturesSection(true)}
        {section === 'pricing' && renderPricingSection(true)}
        {section === 'how-it-works' && renderHowItWorks(true)}
        {section === 'faq' && renderFaqSection(true)}
        {section === 'contact' && renderContactSection()}
        {section === 'terms' && renderLegalPage('terms')}
        {section === 'privacy' && renderLegalPage('privacy')}
      </main>

      {/* Footer */}
      <footer className="bg-[#0D213B] text-slate-300 border-t border-white/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="space-y-2">
            <BrandLogo variant="full" theme="dark" size="sm" />
            <p className="text-xs text-slate-400">
              {isAr ? '© TeamFlow — منصة إدارة الموظفين والعمليات متعددة الشركات.' : '© TeamFlow — Employee & operations management platform.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-bold">
            <Link to="/features" className="hover:text-[#5EEAD4]">{isAr ? 'المميزات' : 'Features'}</Link>
            <Link to="/pricing" className="hover:text-[#5EEAD4]">{isAr ? 'الأسعار' : 'Pricing'}</Link>
            <Link to="/faq" className="hover:text-[#5EEAD4]">{isAr ? 'الأسئلة الشائعة' : 'FAQ'}</Link>
            <Link to="/contact" className="hover:text-[#5EEAD4]">{isAr ? 'تواصل معنا' : 'Contact'}</Link>
            <Link to="/terms" className="hover:text-[#5EEAD4]">{isAr ? 'الشروط' : 'Terms'}</Link>
            <Link to="/privacy" className="hover:text-[#5EEAD4]">{isAr ? 'الخصوصية' : 'Privacy'}</Link>
            <Link to="/login" className="text-[#5EEAD4] hover:underline">{isAr ? 'تسجيل الدخول' : 'Login'}</Link>
          </div>
        </div>
      </footer>
    </div>
  );
};
