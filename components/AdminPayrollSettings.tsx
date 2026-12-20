import React, { useEffect, useMemo, useState } from 'react';
import * as ReactRouterDOM from 'react-router-dom';
import { dataService } from '../services/dataService';
import type {
  PayrollAuditLog,
  PayrollPolicy,
  PayrollPolicyVersion,
  User,
} from '../types';
import {
  ALL_WEEKDAYS,
  buildAbsarLegacyPayrollPolicy,
  getDefaultPayrollPolicy,
  getPayrollPeriodForDate,
} from '../utils/payrollPeriod';
import { previewPayrollExample } from '../utils/payrollEngine';
import { useLanguage } from '../utils/LanguageContext';
import { useDialog } from '../utils/DialogContext';

const { Link } = ReactRouterDOM as any;

const COMMON_TIMEZONES = [
  'UTC',
  'Asia/Riyadh',
  'Asia/Dubai',
  'Asia/Kuwait',
  'Asia/Qatar',
  'Asia/Bahrain',
  'Asia/Amman',
  'Africa/Cairo',
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Asia/Karachi',
  'Asia/Kolkata',
  'Asia/Manila',
  'Asia/Singapore',
];

const COMMON_CURRENCIES = ['USD', 'SAR', 'AED', 'KWD', 'QAR', 'BHD', 'JOD', 'EGP', 'EUR', 'GBP', 'INR', 'PHP', 'PKR'];

type SectionKey = 'cycle' | 'hours' | 'rates' | 'absence' | 'overtime' | 'advanced';

interface AdminPayrollSettingsProps {
  currentUser: User;
}

const AdminPayrollSettings: React.FC<AdminPayrollSettingsProps> = ({ currentUser }) => {
  const { isRtl } = useLanguage();
  const { showAlert, showConfirm } = useDialog();

  const companyId = (currentUser.companyId || '').trim().toUpperCase();
  const [policy, setPolicy] = useState<PayrollPolicy>(() => getDefaultPayrollPolicy(companyId));
  const [savedPolicy, setSavedPolicy] = useState<PayrollPolicy | null>(null);
  const [versions, setVersions] = useState<PayrollPolicyVersion[]>([]);
  const [auditLogs, setAuditLogs] = useState<PayrollAuditLog[]>([]);
  const [changeNote, setChangeNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [activeSection, setActiveSection] = useState<SectionKey>('cycle');

  // Local-only interactive preview inputs (NEVER mutate Firestore)
  const [previewGross, setPreviewGross] = useState(6000);
  const [previewBasic, setPreviewBasic] = useState(4500);
  const [previewAbsentDays, setPreviewAbsentDays] = useState(1);
  const [previewShortHours, setPreviewShortHours] = useState(2);
  const [previewOtHours, setPreviewOtHours] = useState(4);

  const loadData = async () => {
    setLoading(true);
    try {
      const [pol, verList, logs] = await Promise.all([
        dataService.getCompanyPayrollPolicy(companyId),
        dataService.getPayrollPolicyVersions(companyId).catch(() => []),
        dataService.getPayrollAuditLogs(companyId).catch(() => []),
      ]);
      setPolicy(pol);
      setSavedPolicy(pol);
      setVersions(verList);
      setAuditLogs(logs);
    } catch (err: any) {
      await showAlert(err?.message || 'Failed to load payroll policy.', isRtl ? 'خطأ' : 'Error', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [companyId]);

  const currentPeriodPreview = useMemo(() => {
    try {
      return getPayrollPeriodForDate(new Date(), policy);
    } catch {
      return null;
    }
  }, [policy.cycleType, policy.cutoffStartDay, policy.shortMonthRule, policy.timezone, policy.paymentDay]);

  const previewCalc = useMemo(
    () =>
      previewPayrollExample(policy, {
        monthlyGross: previewGross,
        monthlyBasic: previewBasic,
        calendarDays: currentPeriodPreview?.calendarDays || 30,
        scheduledWorkDays: Math.max(1, Math.round((policy.defaultWorkingDays.length || 5) * 4.33)),
        dailyHours: policy.defaultDailyHours || 8,
        absentDays: previewAbsentDays,
        shortHours: previewShortHours,
        overtimeHours: previewOtHours,
      }),
    [policy, previewGross, previewBasic, previewAbsentDays, previewShortHours, previewOtHours, currentPeriodPreview]
  );

  const hasChanges = useMemo(() => {
    if (!savedPolicy) return true;
    return JSON.stringify(policy) !== JSON.stringify(savedPolicy);
  }, [policy, savedPolicy]);

  const toggleWorkingDay = (day: string) => {
    setPolicy(prev => {
      const exists = prev.defaultWorkingDays.includes(day);
      const next = exists
        ? prev.defaultWorkingDays.filter(d => d !== day)
        : [...prev.defaultWorkingDays, day];
      return {
        ...prev,
        defaultWorkingDays: next.length > 0 ? next : [day],
        presetName: 'custom',
      };
    });
  };

  const applyPreset = (preset: 'calendar' | 'saudi_26_25') => {
    if (preset === 'calendar') {
      const p = getDefaultPayrollPolicy(companyId, {
        timezone: policy.timezone || 'UTC',
        currency: policy.currency || 'USD',
        effectiveFrom: policy.effectiveFrom,
      });
      setPolicy({
        ...p,
        isConfigured: true,
        isLegacyDefault: false,
        version: policy.version,
        deductionsEnabled: true,
        overtimeEnabled: true,
      });
    } else {
      const p = buildAbsarLegacyPayrollPolicy(companyId, {
        version: policy.version,
        effectiveFrom: policy.effectiveFrom,
        isLegacyDefault: false,
      });
      setPolicy(p);
    }
  };

  const handleSave = async () => {
    if (policy.hourlyRateBasis === 'fixed_monthly_hours' && (!policy.fixedMonthlyHoursDivisor || policy.fixedMonthlyHoursDivisor <= 0)) {
      await showAlert(
        isRtl
          ? 'يرجى إدخال قاسم ساعات شهري أكبر من صفر عند اختيار قاسم شهري ثابت.'
          : 'Please enter a positive fixed monthly hours divisor.',
        isRtl ? 'تنبيه' : 'Validation',
        'warning'
      );
      setActiveSection('rates');
      return;
    }

    if (policy.requiredHoursMode === 'fixed_monthly' && (!policy.fixedMonthlyRequiredHours || policy.fixedMonthlyRequiredHours <= 0)) {
      await showAlert(
        isRtl
          ? 'يرجى إدخال عدد الساعات الشهرية المطلوبة أكبر من صفر.'
          : 'Please enter a positive fixed monthly required hours value.',
        isRtl ? 'تنبيه' : 'Validation',
        'warning'
      );
      setActiveSection('hours');
      return;
    }

    const confirmed = await showConfirm(
      isRtl
        ? `سيتم حفظ سياسة الرواتب كإصدار جديد يسري من تاريخ ${policy.effectiveFrom}. لن تتغير الفترات المعتمدة مسبقاً تلقائياً.`
        : `Save payroll policy as a new version effective ${policy.effectiveFrom}? Previously finalized payroll periods will NOT be recalculated.`,
      isRtl ? 'تأكيد حفظ السياسة' : 'Save Payroll Policy'
    );
    if (!confirmed) return;

    setSaving(true);
    try {
      const saved = await dataService.saveCompanyPayrollPolicy(
        { ...policy, presetName: policy.presetName || 'custom' },
        changeNote.trim()
      );
      setPolicy(saved);
      setSavedPolicy(saved);
      setChangeNote('');
      await loadData();
      await showAlert(
        isRtl
          ? `تم حفظ سياسة الرواتب (الإصدار v${saved.version}) بنجاح.`
          : `Payroll policy saved (v${saved.version}).`,
        isRtl ? 'تم الحفظ' : 'Saved',
        'success'
      );
    } catch (err: any) {
      await showAlert(
        err?.message || (isRtl ? 'فشل حفظ سياسة الرواتب.' : 'Failed to save payroll policy.'),
        isRtl ? 'خطأ' : 'Error',
        'error'
      );
    } finally {
      setSaving(false);
    }
  };

  const weekdayLabel = (day: string) => {
    const mapAr: Record<string, string> = {
      Sunday: 'الأحد',
      Monday: 'الإثنين',
      Tuesday: 'الثلاثاء',
      Wednesday: 'الأربعاء',
      Thursday: 'الخميس',
      Friday: 'الجمعة',
      Saturday: 'السبت',
    };
    return isRtl ? mapAr[day] || day : day.slice(0, 3);
  };

  const sections: Array<{ key: SectionKey; icon: string; labelEn: string; labelAr: string }> = [
    { key: 'cycle', icon: 'fa-calendar-days', labelEn: 'Payroll Cycle', labelAr: 'دورة الرواتب' },
    { key: 'hours', icon: 'fa-business-time', labelEn: 'Working Days & Hours', labelAr: 'أيام وساعات العمل' },
    { key: 'rates', icon: 'fa-scale-balanced', labelEn: 'Salary & Rate Rules', labelAr: 'قواعد الراتب والمعدلات' },
    { key: 'absence', icon: 'fa-user-minus', labelEn: 'Absence & Deductions', labelAr: 'الغياب والخصومات' },
    { key: 'overtime', icon: 'fa-clock-rotate-left', labelEn: 'Overtime', labelAr: 'العمل الإضافي' },
    { key: 'advanced', icon: 'fa-sliders', labelEn: 'Advanced & Audit', labelAr: 'إعدادات متقدمة وسجل' },
  ];

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <div className="w-9 h-9 border-4 border-brand border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  return (
    <div dir={isRtl ? 'rtl' : 'ltr'} className="space-y-6 pb-20 text-start animate-fadeIn">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-bold text-slate-400 mb-1">
            <Link to="/admin" className="hover:text-brand transition-colors">
              {isRtl ? 'تقارير الرواتب والحضور' : 'Reports & Payroll'}
            </Link>
            <i className={`fa-solid ${isRtl ? 'fa-chevron-left' : 'fa-chevron-right'} text-[9px]`}></i>
            <span className="text-brand">{isRtl ? 'سياسة الرواتب' : 'Payroll Policy'}</span>
          </div>
          <h1 className="text-3xl font-black text-slate-900 tracking-tight">
            {isRtl ? 'إعدادات سياسة الرواتب' : 'Payroll Policy Settings'}
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            {isRtl
              ? `إعداد قواعد احتساب الرواتب الخاصة بشركة ${companyId} بشكل مستقل وآمن.`
              : `Configure independent, versioned payroll calculation rules for ${companyId}.`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            to="/admin"
            className="h-10 px-4 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-bold hover:bg-slate-50 inline-flex items-center gap-2 transition-all"
          >
            <i className={`fa-solid ${isRtl ? 'fa-arrow-right' : 'fa-arrow-left'}`}></i>
            <span>{isRtl ? 'العودة للتقارير' : 'Back to Reports'}</span>
          </Link>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="h-10 px-5 rounded-xl bg-brand text-white text-xs font-black hover:bg-brand-hover disabled:opacity-50 inline-flex items-center gap-2 shadow-sm transition-all"
          >
            <i className={`fa-solid ${saving ? 'fa-circle-notch fa-spin' : 'fa-floppy-disk'}`}></i>
            <span>{saving ? (isRtl ? 'جاري الحفظ...' : 'Saving...') : (isRtl ? 'حفظ كإصدار جديد' : 'Save New Version')}</span>
          </button>
        </div>
      </div>

      {/* Unconfigured or Legacy status banner */}
      {!policy.isConfigured && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 flex items-start gap-3">
          <i className="fa-solid fa-circle-info text-amber-600 mt-0.5"></i>
          <div className="text-xs text-amber-900 leading-relaxed">
            <p className="font-black">
              {isRtl ? 'سياسة الرواتب غير مكتملة الإعداد' : 'Payroll policy setup required'}
            </p>
            <p className="mt-0.5">
              {isRtl
                ? 'تقارير الحضور تعمل فوراً بدورة الشهر الميلادي. راجع القواعد أدناه واضغط حفظ لتفعيل الخصومات والعمل الإضافي.'
                : 'Attendance reporting is already active using the Calendar Month default. Review the rules below and save to enable monetary deductions and overtime.'}
            </p>
          </div>
        </div>
      )}

      {/* Quick Presets */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="text-xs">
          <p className="font-black text-slate-800">{isRtl ? 'قوالب سريعة للبدء' : 'Quick Starting Presets'}</p>
          <p className="text-slate-500 mt-0.5">
            {isRtl
              ? `الإصدار الحالي: v${policy.version} • تاريخ السريان: ${policy.effectiveFrom}${policy.isLegacyDefault ? ' (افتراضي تلقائي)' : ''}`
              : `Current version: v${policy.version} • Effective: ${policy.effectiveFrom}${policy.isLegacyDefault ? ' (default fallback)' : ''}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => applyPreset('calendar')}
            className="px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-brand-soft hover:border-brand/30 text-xs font-bold text-slate-700 transition-all"
          >
            {isRtl ? 'شهر ميلادي قياسي (1–31)' : 'Standard Calendar Month (1–31)'}
          </button>
          <button
            type="button"
            onClick={() => applyPreset('saudi_26_25')}
            className="px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-brand-soft hover:border-brand/30 text-xs font-bold text-slate-700 transition-all"
          >
            {isRtl ? 'دورة 26–25 (240 ساعة / 30 يوم)' : '26–25 Cycle (240h / Fixed 30d)'}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Section Tabs + Active Editor */}
        <div className="xl:col-span-8 space-y-4">
          <div className="flex gap-1.5 overflow-x-auto no-scrollbar bg-white border border-slate-200 rounded-2xl p-1.5">
            {sections.map(sec => (
              <button
                key={sec.key}
                type="button"
                onClick={() => setActiveSection(sec.key)}
                className={`px-3.5 py-2.5 rounded-xl text-xs font-bold whitespace-nowrap inline-flex items-center gap-2 transition-all ${
                  activeSection === sec.key
                    ? 'bg-brand text-white shadow-sm'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                <i className={`fa-solid ${sec.icon} text-[11px]`}></i>
                <span>{isRtl ? sec.labelAr : sec.labelEn}</span>
              </button>
            ))}
          </div>

          <div className="bg-white border border-slate-200 rounded-3xl p-6 space-y-6 shadow-sm">
            {/* 1. PAYROLL CYCLE */}
            {activeSection === 'cycle' && (
              <div className="space-y-5">
                <div>
                  <h2 className="text-lg font-black text-slate-900">{isRtl ? 'دورة الرواتب والمنطقة الزمنية' : 'Payroll Cycle & Timezone'}</h2>
                  <p className="text-xs text-slate-500 mt-1">
                    {isRtl
                      ? 'تحديد بداية ونهاية كل فترة رواتب بدون فرض دورة 26–25 على جميع الشركات.'
                      : 'Define how each pay period starts and ends without imposing a fixed 26–25 cutoff globally.'}
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setPolicy(p => ({ ...p, cycleType: 'calendar_month', cutoffStartDay: 1, presetName: 'custom' }))}
                    className={`p-4 rounded-2xl border-2 text-start transition-all ${
                      policy.cycleType === 'calendar_month' ? 'border-brand bg-brand-soft/40' : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <p className="font-black text-sm text-slate-900">{isRtl ? 'الشهر الميلادي' : 'Calendar Month'}</p>
                    <p className="text-xs text-slate-500 mt-1">{isRtl ? 'من اليوم 1 حتى آخر يوم في الشهر (افتراضي للشركات الجديدة)' : '1st to last day of month (default for new companies)'}</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPolicy(p => ({ ...p, cycleType: 'custom_cutoff', cutoffStartDay: p.cutoffStartDay > 1 ? p.cutoffStartDay : 26, presetName: 'custom' }))}
                    className={`p-4 rounded-2xl border-2 text-start transition-all ${
                      policy.cycleType === 'custom_cutoff' ? 'border-brand bg-brand-soft/40' : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <p className="font-black text-sm text-slate-900">{isRtl ? 'تاريخ قطع مخصص' : 'Custom Cutoff Day'}</p>
                    <p className="text-xs text-slate-500 mt-1">{isRtl ? 'مثال: من 26 الشهر السابق حتى 25 الشهر الحالي' : 'Example: 26th of previous month to 25th of current month'}</p>
                  </button>
                </div>

                {policy.cycleType === 'custom_cutoff' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[11px] font-black text-slate-500 uppercase tracking-wider mb-1.5">
                        {isRtl ? 'يوم بداية الدورة (1–31)' : 'Cutoff Start Day (1–31)'}
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={31}
                        value={policy.cutoffStartDay}
                        onChange={e => setPolicy(p => ({ ...p, cutoffStartDay: Math.max(1, Math.min(31, Number(e.target.value) || 1)), presetName: 'custom' }))}
                        className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-brand/25"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-black text-slate-500 uppercase tracking-wider mb-1.5">
                        {isRtl ? 'قاعدة الأشهر القصيرة (29/30/31)' : 'Short-Month Handling (29/30/31)'}
                      </label>
                      <select
                        value={policy.shortMonthRule}
                        onChange={e => setPolicy(p => ({ ...p, shortMonthRule: e.target.value as any, presetName: 'custom' }))}
                        className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-brand/25"
                      >
                        <option value="clamp_last_day">{isRtl ? 'تثبيت على آخر يوم في الشهر' : 'Clamp to last day of month'}</option>
                        <option value="rollover_next_month">{isRtl ? 'الترحيل إلى الشهر التالي' : 'Roll over to next month'}</option>
                      </select>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-[11px] font-black text-slate-500 uppercase tracking-wider mb-1.5">
                      {isRtl ? 'المنطقة الزمنية للشركة' : 'Company Timezone'}
                    </label>
                    <select
                      value={policy.timezone}
                      onChange={e => setPolicy(p => ({ ...p, timezone: e.target.value, presetName: 'custom' }))}
                      className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-brand/25"
                    >
                      {COMMON_TIMEZONES.map(tz => (
                        <option key={tz} value={tz}>{tz}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-black text-slate-500 uppercase tracking-wider mb-1.5">
                      {isRtl ? 'تاريخ الصرف (اختياري)' : 'Payment Day (Optional)'}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={31}
                      value={policy.paymentDay ?? ''}
                      placeholder="28"
                      onChange={e => setPolicy(p => ({ ...p, paymentDay: e.target.value ? Math.max(1, Math.min(31, Number(e.target.value))) : null }))}
                      className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-brand/25"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-black text-slate-500 uppercase tracking-wider mb-1.5">
                      {isRtl ? 'تاريخ سريان السياسة' : 'Effective From'}
                    </label>
                    <input
                      type="date"
                      value={policy.effectiveFrom}
                      onChange={e => setPolicy(p => ({ ...p, effectiveFrom: e.target.value }))}
                      className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-brand/25"
                    />
                  </div>
                </div>

                {currentPeriodPreview && (
                  <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-slate-600">{isRtl ? 'معاينة الدورة الحالية:' : 'Current Period Preview:'}</span>
                    <span className="font-mono font-black text-brand" dir="ltr">
                      {currentPeriodPreview.periodKey} ({currentPeriodPreview.startDate} → {currentPeriodPreview.endDate} • {currentPeriodPreview.calendarDays}d)
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* 2. WORKING DAYS & HOURS */}
            {activeSection === 'hours' && (
              <div className="space-y-5">
                <div>
                  <h2 className="text-lg font-black text-slate-900">{isRtl ? 'أيام العمل والساعات المطلوبة' : 'Working Days & Expected Hours'}</h2>
                  <p className="text-xs text-slate-500 mt-1">
                    {isRtl
                      ? 'يتم فصل الساعات المتوقعة عن قاسم سعر الساعة وقاسم سعر اليوم بوضوح.'
                      : 'Expected working hours are tracked separately from hourly and daily pay-rate divisors.'}
                  </p>
                </div>

                <div>
                  <label className="block text-[11px] font-black text-slate-500 uppercase tracking-wider mb-2">
                    {isRtl ? 'أيام العمل الافتراضية في الأسبوع' : 'Default Working Days of Week'}
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {ALL_WEEKDAYS.map(day => {
                      const active = policy.defaultWorkingDays.includes(day);
                      return (
                        <button
                          key={day}
                          type="button"
                          onClick={() => toggleWorkingDay(day)}
                          className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition-all ${
                            active
                              ? 'bg-brand text-white border-brand shadow-sm'
                              : 'bg-white text-slate-500 border-slate-200 hover:border-slate-300'
                          }`}
                        >
                          {weekdayLabel(day)}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[11px] font-black text-slate-500 uppercase tracking-wider mb-1.5">
                      {isRtl ? 'مصدر الساعات المطلوبة' : 'Expected Hours Source'}
                    </label>
                    <select
                      value={policy.requiredHoursMode}
                      onChange={e => setPolicy(p => ({ ...p, requiredHoursMode: e.target.value as any, presetName: 'custom' }))}
                      className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-brand/25"
                    >
                      <option value="shift_based">{isRtl ? 'مشتق من جدول الورديات' : 'Shift-derived schedule'}</option>
                      <option value="fixed_monthly">{isRtl ? 'ساعات شهرية ثابتة' : 'Fixed monthly target'}</option>
                      <option value="employee_override">{isRtl ? 'تخصيص لكل موظف فقط' : 'Explicit per-employee override'}</option>
                    </select>
                  </div>

                  {policy.requiredHoursMode === 'fixed_monthly' && (
                    <div>
                      <label className="block text-[11px] font-black text-slate-500 uppercase tracking-wider mb-1.5">
                        {isRtl ? 'الهدف الشهري الثابت (ساعة)' : 'Fixed Monthly Target (Hours)'}
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={744}
                        value={policy.fixedMonthlyRequiredHours ?? ''}
                        onChange={e => setPolicy(p => ({ ...p, fixedMonthlyRequiredHours: e.target.value ? Number(e.target.value) : null, presetName: 'custom' }))}
                        className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-brand/25"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-[11px] font-black text-slate-500 uppercase tracking-wider mb-1.5">
                      {isRtl ? 'ساعات العمل اليومية الافتراضية' : 'Default Daily Scheduled Hours'}
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min={1}
                      max={24}
                      value={policy.defaultDailyHours}
                      onChange={e => setPolicy(p => ({ ...p, defaultDailyHours: Math.max(1, Math.min(24, Number(e.target.value) || 8)), presetName: 'custom' }))}
                      className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-brand/25"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-black text-slate-500 uppercase tracking-wider mb-1.5">
                      {isRtl ? 'استراحة غير مدفوعة (دقيقة/يوم)' : 'Default Unpaid Break (min/day)'}
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={240}
                      value={policy.defaultUnpaidBreakMinutes}
                      onChange={e => setPolicy(p => ({ ...p, defaultUnpaidBreakMinutes: Math.max(0, Number(e.target.value) || 0) }))}
                      className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-brand/25"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-black text-slate-500 uppercase tracking-wider mb-1.5">
                      {isRtl ? 'استراحة مدفوعة (دقيقة/يوم)' : 'Default Paid Break (min/day)'}
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={240}
                      value={policy.defaultPaidBreakMinutes}
                      onChange={e => setPolicy(p => ({ ...p, defaultPaidBreakMinutes: Math.max(0, Number(e.target.value) || 0) }))}
                      className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-brand/25"
                    />
                  </div>
                </div>

                <label className="flex items-start gap-3 p-3.5 rounded-2xl bg-slate-50 border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={policy.excludeFutureDatesInActivePeriod}
                    onChange={e => setPolicy(p => ({ ...p, excludeFutureDatesInActivePeriod: e.target.checked }))}
                    className="mt-1 accent-brand"
                  />
                  <div className="text-xs">
                    <p className="font-bold text-slate-800">{isRtl ? 'استبعاد الأيام المستقبلية من الغياب خلال الفترة الجارية' : 'Exclude future dates from absence in active periods'}</p>
                    <p className="text-slate-500">{isRtl ? 'يمنع احتساب الأيام القادمة التي لم تأتِ بعد كغياب.' : 'Prevents upcoming days that have not occurred yet from being marked absent.'}</p>
                  </div>
                </label>
              </div>
            )}

            {/* 3. SALARY & RATE RULES */}
            {activeSection === 'rates' && (
              <div className="space-y-5">
                <div>
                  <h2 className="text-lg font-black text-slate-900">{isRtl ? 'قواعد الراتب ومعدلات اليوم والساعة' : 'Salary Structure & Rate Divisors'}</h2>
                  <p className="text-xs text-slate-500 mt-1">
                    {isRtl
                      ? 'يستخدم النظام الراتب الأساسي والبدلات الفعلية فقط. لن يتم تقدير الأساسي بقسمة الإجمالي على 1.35 أبداً.'
                      : 'Uses actual basic salary and allowances only. Basic salary is NEVER estimated as gross / 1.35.'}
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[11px] font-black text-slate-500 uppercase tracking-wider mb-1.5">
                      {isRtl ? 'العملة' : 'Payroll Currency'}
                    </label>
                    <select
                      value={policy.currency}
                      onChange={e => setPolicy(p => ({ ...p, currency: e.target.value }))}
                      className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-brand/25"
                    >
                      {COMMON_CURRENCIES.map(c => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-black text-slate-500 uppercase tracking-wider mb-1.5">
                      {isRtl ? 'تقريب المبالغ النهائية' : 'Monetary Rounding'}
                    </label>
                    <select
                      value={policy.roundingMode}
                      onChange={e => setPolicy(p => ({ ...p, roundingMode: e.target.value as any }))}
                      className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-brand/25"
                    >
                      <option value="two_decimals">{isRtl ? 'منزلتان عشريتان (0.00)' : 'Two decimals (0.00)'}</option>
                      <option value="half_up_whole">{isRtl ? 'أقرب عدد صحيح' : 'Nearest whole unit'}</option>
                      <option value="none">{isRtl ? 'بدون تقريب' : 'No rounding'}</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-black text-slate-500 uppercase tracking-wider mb-1.5">
                      {isRtl ? 'أساس حساب أجر اليوم' : 'Daily Rate Divisor'}
                    </label>
                    <select
                      value={policy.dailyRateBasis}
                      onChange={e => setPolicy(p => ({ ...p, dailyRateBasis: e.target.value as any, presetName: 'custom' }))}
                      className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-brand/25"
                    >
                      <option value="fixed_30">{isRtl ? 'ثابت: 30 يوماً' : 'Fixed 30 days'}</option>
                      <option value="calendar_days">{isRtl ? 'أيام الشهر الفعلية (28–31)' : 'Actual calendar days (28–31)'}</option>
                      <option value="scheduled_working_days">{isRtl ? 'أيام العمل المجدولة في الفترة' : 'Scheduled working days in period'}</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-black text-slate-500 uppercase tracking-wider mb-1.5">
                      {isRtl ? 'أساس حساب أجر الساعة' : 'Hourly Rate Divisor'}
                    </label>
                    <select
                      value={policy.hourlyRateBasis}
                      onChange={e => setPolicy(p => ({ ...p, hourlyRateBasis: e.target.value as any, presetName: 'custom' }))}
                      className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-brand/25"
                    >
                      <option value="scheduled_period_hours">{isRtl ? 'ساعات الفترة المجدولة' : 'Scheduled period hours'}</option>
                      <option value="fixed_monthly_hours">{isRtl ? 'قاسم ساعات شهري ثابت (مثل 240)' : 'Fixed monthly hours (e.g. 240)'}</option>
                      <option value="daily_hours_x_daily_denom">{isRtl ? 'الساعات اليومية × قاسم الأيام' : 'Daily hours × daily divisor'}</option>
                    </select>
                  </div>

                  {policy.hourlyRateBasis === 'fixed_monthly_hours' && (
                    <div>
                      <label className="block text-[11px] font-black text-slate-500 uppercase tracking-wider mb-1.5">
                        {isRtl ? 'قاسم الساعات الشهري الثابت' : 'Fixed Monthly Hours Divisor'}
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={744}
                        value={policy.fixedMonthlyHoursDivisor ?? ''}
                        placeholder="240"
                        onChange={e => setPolicy(p => ({ ...p, fixedMonthlyHoursDivisor: e.target.value ? Number(e.target.value) : null, presetName: 'custom' }))}
                        className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-brand/25"
                      />
                    </div>
                  )}
                </div>

                <div className="space-y-2.5">
                  <label className="flex items-start gap-3 p-3.5 rounded-2xl bg-slate-50 border border-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={policy.prorateNewHiresAndLeavers}
                      onChange={e => setPolicy(p => ({ ...p, prorateNewHiresAndLeavers: e.target.checked }))}
                      className="mt-1 accent-brand"
                    />
                    <div className="text-xs">
                      <p className="font-bold text-slate-800">{isRtl ? 'احتساب نسبي للمعينين الجدد ومنتهي الخدمة خلال الفترة' : 'Prorate mid-period hires and leavers'}</p>
                      <p className="text-slate-500">{isRtl ? 'يعتمد على تاريخ المباشرة وتاريخ نهاية الخدمة في ملف الموظف.' : 'Uses joiningDate and leavingDate inside the employee profile.'}</p>
                    </div>
                  </label>

                  <label className="flex items-start gap-3 p-3.5 rounded-2xl bg-slate-50 border border-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={policy.requireBasicSalaryForBasicFormulas}
                      onChange={e => setPolicy(p => ({ ...p, requireBasicSalaryForBasicFormulas: e.target.checked }))}
                      className="mt-1 accent-brand"
                    />
                    <div className="text-xs">
                      <p className="font-bold text-slate-800">{isRtl ? 'إلزام توفر الراتب الأساسي الفعلي للمعادلات المعتمدة عليه' : 'Require actual basic salary for basic-dependent formulas'}</p>
                      <p className="text-slate-500">{isRtl ? 'يمنع تقدير الأساسي من الإجمالي ويظهر تحذيراً للمراجعة.' : 'Blocks basic-salary-based OT when missing and emits a clear review warning.'}</p>
                    </div>
                  </label>
                </div>
              </div>
            )}

            {/* 4. ABSENCE & DEDUCTIONS */}
            {activeSection === 'absence' && (
              <div className="space-y-5">
                <div>
                  <h2 className="text-lg font-black text-slate-900">{isRtl ? 'الغياب والخصومات' : 'Absence & Deductions'}</h2>
                  <p className="text-xs text-slate-500 mt-1">
                    {isRtl
                      ? 'لا يتم احتساب خصم مزدوج بين الغياب الكامل وساعات النقص أبداً، ولا تُحتسب البصمة الناقصة كغياب.'
                      : 'Full-day absences and hourly shortages never double-deduct on the same day, and missing check-outs are flagged instead of charged as absence.'}
                  </p>
                </div>

                <label className="flex items-center justify-between p-4 rounded-2xl bg-slate-50 border border-slate-200 cursor-pointer">
                  <div className="text-xs">
                    <p className="font-black text-slate-900">{isRtl ? 'تفعيل خصومات الحضور التلقائية' : 'Enable automated attendance deductions'}</p>
                    <p className="text-slate-500">{isRtl ? 'يتحكم في خصم الغياب غير المبرر وساعات التأخير/النقص.' : 'Applies unauthorized absence and short-hour deductions per policy.'}</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={policy.deductionsEnabled}
                    onChange={e => setPolicy(p => ({ ...p, deductionsEnabled: e.target.checked }))}
                    className="w-5 h-5 accent-brand"
                  />
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[11px] font-black text-slate-500 uppercase tracking-wider mb-1.5">
                      {isRtl ? 'طريقة احتساب الخصم' : 'Deduction Method'}
                    </label>
                    <select
                      value={policy.absenceDeductionMode}
                      onChange={e => setPolicy(p => ({ ...p, absenceDeductionMode: e.target.value as any }))}
                      className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-brand/25"
                    >
                      <option value="day_plus_late_hours">{isRtl ? 'بالأيام للغياب الكامل + بالساعة للنقص في أيام الحضور' : 'By day (absences) + by hour (attended-day shortfall)'}</option>
                      <option value="by_day">{isRtl ? 'بالأيام فقط' : 'By day only'}</option>
                      <option value="by_hour">{isRtl ? 'بالساعات فقط' : 'By hour only'}</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-black text-slate-500 uppercase tracking-wider mb-1.5">
                      {isRtl ? 'فترة السماح اليومية (دقيقة)' : 'Daily Grace Period (minutes)'}
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={180}
                      value={policy.graceLateMinutes}
                      onChange={e => setPolicy(p => ({ ...p, graceLateMinutes: Math.max(0, Number(e.target.value) || 0) }))}
                      className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-brand/25"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-black text-slate-500 uppercase tracking-wider mb-1.5">
                      {isRtl ? 'سلوك إدخال أيام الغياب اليدوية' : 'Manual Absent-Day Adjustment Mode'}
                    </label>
                    <select
                      value={policy.manualAbsentMode}
                      onChange={e => setPolicy(p => ({ ...p, manualAbsentMode: e.target.value as any }))}
                      className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-brand/25"
                    >
                      <option value="additional">{isRtl ? 'إضافة إلى الغياب التلقائي (بحد أقصى أيام العمل)' : 'Add to auto absence (capped at scheduled days)'}</option>
                      <option value="override">{isRtl ? 'استبدال الغياب التلقائي بالكامل' : 'Replace auto-detected absence completely'}</option>
                    </select>
                  </div>
                </div>

                <label className="flex items-start gap-3 p-3.5 rounded-2xl bg-slate-50 border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={policy.treatMissingCheckoutAsAbsence}
                    onChange={e => setPolicy(p => ({ ...p, treatMissingCheckoutAsAbsence: e.target.checked }))}
                    className="mt-1 accent-brand"
                  />
                  <div className="text-xs">
                    <p className="font-bold text-slate-800">{isRtl ? 'اعتبار البصمة بدون انصراف كغياب (غير موصى به)' : 'Treat missing check-out as unpaid absence (not recommended)'}</p>
                    <p className="text-slate-500">{isRtl ? 'الافتراضي هو تعليمها للمراجعة فقط دون خصم.' : 'Default is to flag incomplete shifts for admin review without deducting.'}</p>
                  </div>
                </label>
              </div>
            )}

            {/* 5. OVERTIME */}
            {activeSection === 'overtime' && (
              <div className="space-y-5">
                <div>
                  <h2 className="text-lg font-black text-slate-900">{isRtl ? 'قواعد العمل الإضافي' : 'Overtime Rules'}</h2>
                  <p className="text-xs text-slate-500 mt-1">
                    {isRtl
                      ? 'يدعم الصيغة السعودية (ساعة الإجمالي + 50% من ساعة الأساسي الفعلي) أو المضاعف العام.'
                      : 'Supports Saudi formula (actual hourly wage + 50% of actual basic hourly wage) or generic multipliers.'}
                  </p>
                </div>

                <label className="flex items-center justify-between p-4 rounded-2xl bg-slate-50 border border-slate-200 cursor-pointer">
                  <div className="text-xs">
                    <p className="font-black text-slate-900">{isRtl ? 'تفعيل العمل الإضافي' : 'Enable overtime calculation'}</p>
                    <p className="text-slate-500">{isRtl ? 'تُطبق الأهلية الفردية لكل موظف فوق هذه القاعدة.' : 'Individual employee eligibility overrides still apply.'}</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={policy.overtimeEnabled}
                    onChange={e => setPolicy(p => ({ ...p, overtimeEnabled: e.target.checked }))}
                    className="w-5 h-5 accent-brand"
                  />
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[11px] font-black text-slate-500 uppercase tracking-wider mb-1.5">
                      {isRtl ? 'صيغة حساب أجر الساعة الإضافية' : 'Overtime Formula'}
                    </label>
                    <select
                      value={policy.overtimeFormula}
                      onChange={e => setPolicy(p => ({ ...p, overtimeFormula: e.target.value as any }))}
                      className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-brand/25"
                    >
                      <option value="gross_multiplier">{isRtl ? 'مضاعف الأجر الإجمالي (مثل 1.5x)' : 'Gross hourly × multiplier (e.g. 1.5x)'}</option>
                      <option value="basic_multiplier">{isRtl ? 'مضاعف الأجر الأساسي الفعلي' : 'Actual basic hourly × multiplier'}</option>
                      <option value="saudi_gross_plus_half_basic">{isRtl ? 'السعودية: الإجمالي/س + 50% من الأساسي/س' : 'Saudi: Gross/hr + 50% of actual Basic/hr'}</option>
                      <option value="custom_hourly_rate">{isRtl ? 'معدل ساعة ثابت مخصص' : 'Custom fixed hourly rate'}</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-black text-slate-500 uppercase tracking-wider mb-1.5">
                      {isRtl ? 'حد احتساب العمل الإضافي' : 'Overtime Threshold Mode'}
                    </label>
                    <select
                      value={policy.overtimeThresholdMode}
                      onChange={e => setPolicy(p => ({ ...p, overtimeThresholdMode: e.target.value as any }))}
                      className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-brand/25"
                    >
                      <option value="daily">{isRtl ? 'يومي' : 'Daily'}</option>
                      <option value="weekly">{isRtl ? 'أسبوعي' : 'Weekly'}</option>
                      <option value="scheduled_period">{isRtl ? 'إجمالي ساعات الفترة المجدولة' : 'Total scheduled period hours'}</option>
                    </select>
                  </div>

                  {(policy.overtimeFormula === 'gross_multiplier' || policy.overtimeFormula === 'basic_multiplier') && (
                    <div>
                      <label className="block text-[11px] font-black text-slate-500 uppercase tracking-wider mb-1.5">
                        {isRtl ? 'المضاعف' : 'Multiplier'}
                      </label>
                      <input
                        type="number"
                        step="0.05"
                        min={1}
                        max={4}
                        value={policy.overtimeMultiplier}
                        onChange={e => setPolicy(p => ({ ...p, overtimeMultiplier: Math.max(0, Number(e.target.value) || 1.5) }))}
                        className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-brand/25"
                      />
                    </div>
                  )}

                  {policy.overtimeFormula === 'custom_hourly_rate' && (
                    <div>
                      <label className="block text-[11px] font-black text-slate-500 uppercase tracking-wider mb-1.5">
                        {isRtl ? `سعر الساعة الثابت (${policy.currency})` : `Custom Hourly Rate (${policy.currency})`}
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        min={0}
                        value={policy.overtimeCustomHourlyRate ?? ''}
                        onChange={e => setPolicy(p => ({ ...p, overtimeCustomHourlyRate: e.target.value ? Number(e.target.value) : null }))}
                        className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-brand/25"
                      />
                    </div>
                  )}

                  {policy.overtimeThresholdMode === 'daily' && (
                    <div>
                      <label className="block text-[11px] font-black text-slate-500 uppercase tracking-wider mb-1.5">
                        {isRtl ? 'الحد اليومي (ساعات)' : 'Daily Threshold (hours)'}
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        min={1}
                        max={24}
                        value={policy.overtimeDailyThresholdHours}
                        onChange={e => setPolicy(p => ({ ...p, overtimeDailyThresholdHours: Math.max(1, Number(e.target.value) || 8) }))}
                        className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-brand/25"
                      />
                    </div>
                  )}

                  {policy.overtimeThresholdMode === 'weekly' && (
                    <div>
                      <label className="block text-[11px] font-black text-slate-500 uppercase tracking-wider mb-1.5">
                        {isRtl ? 'الحد الأسبوعي (ساعات)' : 'Weekly Threshold (hours)'}
                      </label>
                      <input
                        type="number"
                        step="1"
                        min={1}
                        max={168}
                        value={policy.overtimeWeeklyThresholdHours}
                        onChange={e => setPolicy(p => ({ ...p, overtimeWeeklyThresholdHours: Math.max(1, Number(e.target.value) || 40) }))}
                        className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-brand/25"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-[11px] font-black text-slate-500 uppercase tracking-wider mb-1.5">
                      {isRtl ? 'مضاعف العطل وأيام الراحة (اختياري)' : 'Holiday / Rest-Day Multiplier (Optional)'}
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min={1}
                      max={4}
                      value={policy.overtimeHolidayMultiplier ?? ''}
                      placeholder="2.0"
                      onChange={e => setPolicy(p => ({ ...p, overtimeHolidayMultiplier: e.target.value ? Number(e.target.value) : null }))}
                      className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-brand/25"
                    />
                  </div>
                </div>

                <div className="space-y-2.5">
                  <label className="flex items-start gap-3 p-3.5 rounded-2xl bg-slate-50 border border-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={policy.overtimeRequiresApproval}
                      onChange={e => setPolicy(p => ({ ...p, overtimeRequiresApproval: e.target.checked }))}
                      className="mt-1 accent-brand"
                    />
                    <div className="text-xs">
                      <p className="font-bold text-slate-800">{isRtl ? 'يتطلب اعتماد المدير قبل صرف العمل الإضافي' : 'Require manager approval before paying overtime'}</p>
                      <p className="text-slate-500">{isRtl ? 'لن تُصرف الساعات الإضافية إلا بعد إدخال الساعات المعتمدة في التقرير.' : 'Detected overtime remains unpaid until approved hours are entered on the period report.'}</p>
                    </div>
                  </label>

                  <label className="flex items-start gap-3 p-3.5 rounded-2xl bg-slate-50 border border-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={policy.allowOvertimeOffsetAbsence}
                      onChange={e => setPolicy(p => ({ ...p, allowOvertimeOffsetAbsence: e.target.checked }))}
                      className="mt-1 accent-brand"
                    />
                    <div className="text-xs">
                      <p className="font-bold text-slate-800">{isRtl ? 'السماح بمقاصة العمل الإضافي مع ساعات النقص' : 'Allow overtime to offset short hours'}</p>
                      <p className="text-slate-500">{isRtl ? 'معطل افتراضياً لمنع المقاصة التلقائية غير المصرح بها.' : 'Disabled by default so overtime and absences remain audited separately.'}</p>
                    </div>
                  </label>
                </div>
              </div>
            )}

            {/* 6. ADVANCED & AUDIT */}
            {activeSection === 'advanced' && (
              <div className="space-y-5">
                <div>
                  <h2 className="text-lg font-black text-slate-900">{isRtl ? 'إصدارات السياسة وسجل التدقيق' : 'Policy History & Audit Trail'}</h2>
                  <p className="text-xs text-slate-500 mt-1">
                    {isRtl
                      ? 'تُحفظ كل تعديلات سياسة الرواتب بإصدار مؤرخ دون التأثير على الفترات التاريخية المعتمدة.'
                      : 'Every policy update creates a versioned record with an effective date without altering finalized historical periods.'}
                  </p>
                </div>

                <div>
                  <label className="block text-[11px] font-black text-slate-500 uppercase tracking-wider mb-1.5">
                    {isRtl ? 'ملاحظة التغيير (تُحفظ في سجل الإصدارات)' : 'Change Note (saved with version history)'}
                  </label>
                  <input
                    type="text"
                    value={changeNote}
                    onChange={e => setChangeNote(e.target.value)}
                    placeholder={isRtl ? 'مثال: الانتقال إلى دورة الشهر الميلادي لعام 2027' : 'e.g. Updated OT multiplier to 1.5x for 2027'}
                    className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold outline-none focus:ring-2 focus:ring-brand/25"
                  />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                  <div className="border border-slate-200 rounded-2xl p-4 space-y-2 max-h-64 overflow-y-auto">
                    <p className="text-xs font-black text-slate-800 uppercase tracking-wider">
                      {isRtl ? 'تاريخ الإصدارات' : 'Policy Version History'}
                    </p>
                    {versions.length === 0 ? (
                      <p className="text-xs text-slate-400">{isRtl ? 'لا توجد إصدارات محفوظة بعد.' : 'No saved policy versions yet.'}</p>
                    ) : (
                      versions.map(v => (
                        <div key={v.id} className="p-2.5 rounded-xl bg-slate-50 text-xs">
                          <div className="flex justify-between font-bold text-slate-800">
                            <span>v{v.version}</span>
                            <span className="font-mono text-slate-500" dir="ltr">{v.effectiveFrom}</span>
                          </div>
                          <p className="text-slate-500 text-[11px] mt-0.5">{v.changedByName}{v.changeNote ? ` — ${v.changeNote}` : ''}</p>
                        </div>
                      ))
                    )}
                  </div>

                  <div className="border border-slate-200 rounded-2xl p-4 space-y-2 max-h-64 overflow-y-auto">
                    <p className="text-xs font-black text-slate-800 uppercase tracking-wider">
                      {isRtl ? 'سجل التدقيق' : 'Recent Payroll Audit Logs'}
                    </p>
                    {auditLogs.length === 0 ? (
                      <p className="text-xs text-slate-400">{isRtl ? 'لا توجد أحداث مسجلة بعد.' : 'No audit events recorded yet.'}</p>
                    ) : (
                      auditLogs.slice(0, 15).map(log => (
                        <div key={log.id} className="p-2.5 rounded-xl bg-slate-50 text-xs">
                          <p className="font-bold text-slate-800">{log.summary}</p>
                          <p className="text-slate-500 text-[11px] mt-0.5">{log.actorName} • {new Date(log.createdAt).toLocaleString()}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Live Calculation Preview Card (Non-Mutating) */}
        <div className="xl:col-span-4 space-y-4">
          <div className="bg-brand text-white rounded-3xl p-6 shadow-xl space-y-5 sticky top-6">
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-brand-accent-light">
                {isRtl ? 'معاينة فورية (دون حفظ)' : 'Live Formula Preview'}
              </p>
              <h3 className="text-lg font-black mt-1">
                {isRtl ? 'مثال توضيحي لموظف واحد' : 'Example Employee Calculation'}
              </h3>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div>
                <label className="block text-[10px] font-bold text-white/70 mb-1">{isRtl ? 'الإجمالي الشهري' : 'Monthly Gross'}</label>
                <input
                  type="number"
                  value={previewGross}
                  onChange={e => setPreviewGross(Number(e.target.value) || 0)}
                  className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/15 text-white font-mono font-bold outline-none"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-white/70 mb-1">{isRtl ? 'الأساسي الفعلي' : 'Actual Basic'}</label>
                <input
                  type="number"
                  value={previewBasic}
                  onChange={e => setPreviewBasic(Number(e.target.value) || 0)}
                  className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/15 text-white font-mono font-bold outline-none"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-white/70 mb-1">{isRtl ? 'أيام غياب' : 'Absent Days'}</label>
                <input
                  type="number"
                  min={0}
                  value={previewAbsentDays}
                  onChange={e => setPreviewAbsentDays(Number(e.target.value) || 0)}
                  className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/15 text-white font-mono font-bold outline-none"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-white/70 mb-1">{isRtl ? 'ساعات نقص' : 'Short Hours'}</label>
                <input
                  type="number"
                  min={0}
                  value={previewShortHours}
                  onChange={e => setPreviewShortHours(Number(e.target.value) || 0)}
                  className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/15 text-white font-mono font-bold outline-none"
                />
              </div>
              <div className="col-span-2">
                <label className="block text-[10px] font-bold text-white/70 mb-1">{isRtl ? 'ساعات عمل إضافي معتمدة' : 'Approved OT Hours'}</label>
                <input
                  type="number"
                  min={0}
                  value={previewOtHours}
                  onChange={e => setPreviewOtHours(Number(e.target.value) || 0)}
                  className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/15 text-white font-mono font-bold outline-none"
                />
              </div>
            </div>

            {previewCalc.missingBasicWarning && (
              <div className="p-3 rounded-xl bg-amber-500/20 border border-amber-300/30 text-[11px] font-bold text-amber-100">
                {isRtl
                  ? 'تحذير: الراتب الأساسي الفعلي مفقود؛ تم إيقاف معادلة العمل الإضافي المعتمدة على الأساسي.'
                  : 'Warning: Actual basic salary is missing; basic-based OT formula is blocked.'}
              </div>
            )}

            <div className="space-y-2 text-xs border-t border-white/15 pt-4 font-mono" dir="ltr">
              <div className="flex justify-between text-white/80">
                <span>Daily rate (÷{previewCalc.dailyRateDivisor})</span>
                <span>{policy.currency} {previewCalc.dailyRate.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-white/80">
                <span>Hourly rate (÷{previewCalc.hourlyRateDivisor})</span>
                <span>{policy.currency} {previewCalc.grossHourlyRate.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-white/80">
                <span>OT hourly rate</span>
                <span>{policy.currency} {previewCalc.overtimeHourlyRate.toFixed(2)}</span>
              </div>
              <div className="h-px bg-white/15 my-2"></div>
              <div className="flex justify-between text-rose-200">
                <span>Absence ded.</span>
                <span>-{previewCalc.sampleAbsenceDeduction.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-rose-200">
                <span>Short-hour ded.</span>
                <span>-{previewCalc.sampleShortHoursDeduction.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-emerald-200">
                <span>Overtime pay</span>
                <span>+{previewCalc.sampleOvertimePay.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-base font-black text-white pt-2 border-t border-white/20">
                <span>Net Payable</span>
                <span>{policy.currency} {previewCalc.sampleNetPayable.toFixed(2)}</span>
              </div>
            </div>

            {hasChanges && (
              <p className="text-[11px] font-bold text-amber-200 flex items-center gap-1.5">
                <i className="fa-solid fa-circle-dot"></i>
                <span>{isRtl ? 'لديك تعديلات غير محفوظة' : 'Unsaved policy changes'}</span>
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default AdminPayrollSettings;
