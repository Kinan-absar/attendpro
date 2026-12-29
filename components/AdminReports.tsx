import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import * as ReactRouterDOM from 'react-router-dom';
import { dataService } from '../services/dataService';
import { hasWorkplaceFeatures } from '../utils/companyAccess';
import { teamService } from '../services/teamService';
import type {
  ApprovedLeaveEntry,
  AttendanceRecord,
  Holiday,
  PayrollAdjustmentInput,
  PayrollPeriodBounds,
  PayrollPeriodSnapshot,
  PayrollPolicy,
  PayrollPolicyVersion,
  Project,
  ShiftSchedule,
  User,
} from '../types';
import {
  buildHistoricalPayrollPeriods,
  getFallbackPayrollPolicyForCompany,
  resolveEffectivePolicyForPeriod,
} from '../utils/payrollPeriod';
import {
  calculatePayroll,
  formatPayrollCsv,
  getPayrollExportPermissions,
  getPayrollFinalizationReadiness,
} from '../utils/payrollEngine';
import { formatHoursToHHMM } from '../utils/format';
import History from './History';
import UserEditModal from './UserEditModal';
import { useLanguage } from '../utils/LanguageContext';
import { useDialog } from '../utils/DialogContext';
import { isTablet } from '../utils/invite';

const { Link } = ReactRouterDOM as any;

type ReportViewTab = 'payroll' | 'attendance';

const AdminReports: React.FC = () => {
  const { t, isRtl } = useLanguage();
  const { showAlert, showConfirm } = useDialog();

  const currentCompanyId = (dataService.getCurrentUser()?.companyId || '').trim().toUpperCase();

  const [rawLogs, setRawLogs] = useState<AttendanceRecord[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [shifts, setShifts] = useState<ShiftSchedule[]>([]);
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [approvedLeaves, setApprovedLeaves] = useState<ApprovedLeaveEntry[]>([]);
  const [leaveLoadError, setLeaveLoadError] = useState<string | null>(null);
  const [policy, setPolicy] = useState<PayrollPolicy>(() =>
    getFallbackPayrollPolicyForCompany(currentCompanyId)
  );
  const [policyVersions, setPolicyVersions] = useState<PayrollPolicyVersion[]>([]);

  const [selectedPeriodKey, setSelectedPeriodKey] = useState<string>('');
  const [periodSnapshot, setPeriodSnapshot] = useState<PayrollPeriodSnapshot | null>(null);
  const [adjustments, setAdjustments] = useState<Record<string, PayrollAdjustmentInput>>({});

  const [loading, setLoading] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingUser, setEditingUser] = useState<Partial<User> | null>(null);
  const [selectedEmployee, setSelectedEmployee] = useState<{ user: User; records: AttendanceRecord[] } | null>(null);

  const [viewTab, setViewTab] = useState<ReportViewTab>('payroll');
  const [selectedEmployeeFilter, setSelectedEmployeeFilter] = useState<string>('all');
  const [selectedProjectFilter, setSelectedProjectFilter] = useState<string>('all');
  const [showWarningsDetail, setShowWarningsDetail] = useState(false);

  // Holiday management modal
  const [showHolidayModal, setShowHolidayModal] = useState(false);
  const [newHoliday, setNewHoliday] = useState({ name: '', date: '' });
  const [holidayToDelete, setHolidayToDelete] = useState<Holiday | null>(null);
  const [isDeletingHoliday, setIsDeletingHoliday] = useState(false);
  const [isSavingHoliday, setIsSavingHoliday] = useState(false);

  const [showExportMenu, setShowExportMenu] = useState(false);
  const [isFinalizing, setIsFinalizing] = useState(false);
  const [showReopenModal, setShowReopenModal] = useState(false);
  const [reopenReason, setReopenReason] = useState('');
  const [otModalUserId, setOtModalUserId] = useState<string | null>(null);
  const [otAdjHoursInput, setOtAdjHoursInput] = useState<string>('');
  const [otAdjReasonInput, setOtAdjReasonInput] = useState<string>('');
  const exportMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(event.target as Node)) {
        setShowExportMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const periodOptions: PayrollPeriodBounds[] = useMemo(
    () => buildHistoricalPayrollPeriods(policyVersions, policy, 18),
    [policyVersions, policy.cycleType, policy.cutoffStartDay, policy.shortMonthRule, policy.timezone, policy.paymentDay]
  );

  const activePeriod: PayrollPeriodBounds = useMemo(() => {
    return periodOptions.find(p => p.periodKey === selectedPeriodKey) || periodOptions[0];
  }, [periodOptions, selectedPeriodKey]);

  const effectivePolicyForPeriod: PayrollPolicy = useMemo(() => {
    if (periodSnapshot?.status === 'finalized' && periodSnapshot.policySnapshot) {
      return periodSnapshot.policySnapshot;
    }
    return resolveEffectivePolicyForPeriod(policyVersions, policy, activePeriod.endDate);
  }, [periodSnapshot, policyVersions, policy, activePeriod.endDate]);

  const loadBaseData = useCallback(async () => {
    setIsSyncing(true);
    setError(null);
    try {
      let nextLeaveError: string | null = null;
      const [
        logsData,
        userData,
        projectData,
        shiftData,
        holidayData,
        leaveData,
        polData,
        verData,
      ] = await Promise.all([
        dataService.getAllAttendance(),
        dataService.getUsers(),
        dataService.getProjects(),
        dataService.getShiftSchedules(),
        dataService.getHolidays(),
        dataService.getApprovedLeaveRequestsForCompany().catch((leaveErr: any) => {
          console.error('Failed to load approved leave requests for payroll:', leaveErr);
          nextLeaveError = leaveErr?.message || 'Approved leave records could not be loaded.';
          return null;
        }),
        dataService.getCompanyPayrollPolicy(),
        dataService.getPayrollPolicyVersions().catch(() => []),
      ]);

      setRawLogs(logsData);
      setUsers(userData);
      setProjects(projectData);
      setShifts(shiftData);
      setHolidays(holidayData);
      setApprovedLeaves(leaveData ?? []);
      setLeaveLoadError(nextLeaveError);
      setPolicy(polData);
      setPolicyVersions(verData);

      const periods = buildHistoricalPayrollPeriods(verData, polData, 18);
      setSelectedPeriodKey(prev => (prev && periods.some(p => p.periodKey === prev) ? prev : periods[0].periodKey));

      // Switch new unconfigured companies to Attendance view initially so they can inspect hours immediately
      if (!polData.isConfigured) {
        setViewTab('attendance');
      }
    } catch (err: any) {
      console.error('Failed to load payroll report data:', err);
      setError(err?.message || 'Failed to load payroll report data.');
    } finally {
      setLoading(false);
      setIsSyncing(false);
    }
  }, []);

  useEffect(() => {
    loadBaseData();
  }, [loadBaseData]);

  // Load period-specific adjustments & finalized snapshot whenever activePeriod changes
  useEffect(() => {
    if (!activePeriod?.periodKey || loading) return;
    let cancelled = false;
    (async () => {
      try {
        const [adjs, snap] = await Promise.all([
          dataService.getPayrollAdjustmentsForPeriod(activePeriod),
          dataService.getPayrollPeriodSnapshot(activePeriod.periodKey).catch(() => null),
        ]);
        if (!cancelled) {
          setAdjustments(adjs);
          setPeriodSnapshot(snap);
        }
      } catch (err) {
        console.error('Failed to load period adjustments/snapshot:', err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activePeriod?.periodKey, activePeriod?.year, activePeriod?.monthName, loading]);

  const usersById = useMemo(() => {
    const map: Record<string, User> = {};
    users.forEach(u => {
      if (u?.id) map[u.id] = u;
    });
    return map;
  }, [users]);

  const isPeriodFinalized = periodSnapshot?.status === 'finalized';
  const hasCompleteSnapshot = Boolean(
    isPeriodFinalized &&
      periodSnapshot &&
      Array.isArray(periodSnapshot.employees) &&
      periodSnapshot.totals &&
      periodSnapshot.policySnapshot &&
      !periodSnapshot.sourceDataIncomplete
  );

  // Single unified calculation source (screen, print, and CSV ALL consume this exact object)
  const fullCalculation = useMemo(() => {
    if (isPeriodFinalized && periodSnapshot) {
      return {
        companyId: periodSnapshot.companyId,
        period: periodSnapshot.period,
        policySnapshot: periodSnapshot.policySnapshot,
        employees: periodSnapshot.employees,
        totals: periodSnapshot.totals,
        warnings: periodSnapshot.warnings || [],
        generatedAt: periodSnapshot.finalizedAt || periodSnapshot.updatedAt,
      };
    }
    return calculatePayroll({
      companyId: policy.companyId || currentCompanyId,
      period: activePeriod,
      policy: effectivePolicyForPeriod,
      users,
      attendanceRecords: rawLogs,
      shifts,
      holidays,
      approvedLeaves,
      adjustmentsByUserId: adjustments,
    });
  }, [
    isPeriodFinalized,
    periodSnapshot,
    policy.companyId,
    currentCompanyId,
    activePeriod,
    effectivePolicyForPeriod,
    users,
    rawLogs,
    shifts,
    holidays,
    approvedLeaves,
    adjustments,
  ]);

  const finalizationReadiness = useMemo(
    () => getPayrollFinalizationReadiness(fullCalculation),
    [fullCalculation]
  );

  const exportPermissions = useMemo(
    () =>
      getPayrollExportPermissions({
        isPeriodFinalized,
        hasCompleteSnapshot,
        leaveLoadError,
        policyConfigured: effectivePolicyForPeriod.isConfigured,
        readiness: finalizationReadiness,
      }),
    [
      isPeriodFinalized,
      hasCompleteSnapshot,
      leaveLoadError,
      effectivePolicyForPeriod.isConfigured,
      finalizationReadiness,
    ]
  );

  // Apply UI filters strictly to display/exports without mutating calculations
  const visibleEmployees = useMemo(() => {
    return fullCalculation.employees
      .filter(emp => {
        if (selectedEmployeeFilter !== 'all' && emp.userId !== selectedEmployeeFilter) return false;
        if (selectedProjectFilter !== 'all' && emp.projectId !== selectedProjectFilter) return false;
        return true;
      })
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  }, [fullCalculation.employees, selectedEmployeeFilter, selectedProjectFilter]);

  const filteredCalculation = useMemo(() => {
    if (visibleEmployees.length === fullCalculation.employees.length) {
      return fullCalculation;
    }
    const r = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
    return {
      ...fullCalculation,
      employees: visibleEmployees,
      totals: {
        employeeCount: visibleEmployees.length,
        totalWorkedHours: r(visibleEmployees.reduce((s, e) => s + e.netWorkedHours, 0)),
        totalScheduledHours: r(visibleEmployees.reduce((s, e) => s + e.scheduledHours, 0)),
        totalShortHours: r(visibleEmployees.reduce((s, e) => s + e.shortHours, 0)),
        totalApprovedOvertimeHours: r(visibleEmployees.reduce((s, e) => s + e.approvedOvertimeHours, 0)),
        totalOvertimeAdjustmentHours: r(visibleEmployees.reduce((s, e) => s + (e.overtimeAdjustmentHours ?? 0), 0)),
        totalPayableOvertimeHours: r(visibleEmployees.reduce((s, e) => s + (e.totalPayableOvertimeHours ?? e.approvedOvertimeHours), 0)),
        totalAbsentDays: r(visibleEmployees.reduce((s, e) => s + e.totalChargedAbsentDays, 0)),
        totalIncompleteShifts: visibleEmployees.reduce((s, e) => s + e.incompleteShiftCount, 0),
        totalGrossSalary: r(visibleEmployees.reduce((s, e) => s + e.grossSalary, 0)),
        totalProrationAdjustment: r(visibleEmployees.reduce((s, e) => s + e.prorationAdjustment, 0)),
        totalAbsenceDeduction: r(visibleEmployees.reduce((s, e) => s + e.absenceDeduction, 0)),
        totalShortHoursDeduction: r(visibleEmployees.reduce((s, e) => s + e.shortHoursDeduction, 0)),
        totalUnpaidLeaveDeduction: r(visibleEmployees.reduce((s, e) => s + e.unpaidLeaveDeduction, 0)),
        totalFixedDeductions: r(visibleEmployees.reduce((s, e) => s + e.fixedDeductions, 0)),
        totalOtherDeductions: r(visibleEmployees.reduce((s, e) => s + e.otherDeductions, 0)),
        totalDeductions: r(visibleEmployees.reduce((s, e) => s + e.totalDeductions, 0)),
        totalOvertimePay: r(visibleEmployees.reduce((s, e) => s + e.overtimePay, 0)),
        totalAdditionalEarnings: r(visibleEmployees.reduce((s, e) => s + e.additionalEarnings, 0)),
        totalReimbursements: r(visibleEmployees.reduce((s, e) => s + e.reimbursements, 0)),
        totalNetPayable: r(visibleEmployees.reduce((s, e) => s + e.netPayable, 0)),
      },
    };
  }, [fullCalculation, visibleEmployees]);

  const allWarnings = useMemo(() => {
    const out = [...fullCalculation.warnings];
    visibleEmployees.forEach(emp => out.push(...emp.warnings));
    return out;
  }, [fullCalculation.warnings, visibleEmployees]);

  const projectGroups = useMemo(() => {
    return Array.from(new Set(visibleEmployees.map(e => e.projectId || 'none'))).sort((a, b) => {
      if (a === 'none') return 1;
      if (b === 'none') return -1;
      const pA = projects.find(p => p.id === a)?.name || a;
      const pB = projects.find(p => p.id === b)?.name || b;
      return String(pA).localeCompare(String(pB));
    });
  }, [visibleEmployees, projects]);

  const currency = effectivePolicyForPeriod.currency || 'USD';

  const handleAdjustmentChange = async (
    userId: string,
    field: 'otherDeductions' | 'reimbursements' | 'absentDays' | 'approvedOvertimeHours',
    value: number | null
  ) => {
    if (isPeriodFinalized) return;
    const prev = adjustments[userId] || {
      otherDeductions: 0,
      reimbursements: 0,
      additionalEarnings: 0,
      absentDays: 0,
      approvedOvertimeHours: null,
      overtimeAdjustmentHours: null,
      overtimeAdjustmentReason: '',
      unpaidLeaveDays: 0,
    };
    const next: PayrollAdjustmentInput = { ...prev, [field]: value };
    setAdjustments(cur => ({ ...cur, [userId]: next }));
    try {
      await dataService.savePayrollAdjustmentForPeriod(activePeriod, userId, next);
    } catch (err: any) {
      setAdjustments(cur => ({ ...cur, [userId]: prev }));
      await showAlert(err?.message || 'Failed to save adjustment.', t('error'), 'error');
    }
  };

  const openOtAdjustmentModal = (userId: string) => {
    if (isPeriodFinalized) return;
    const cur = adjustments[userId];
    setOtModalUserId(userId);
    setOtAdjHoursInput(cur?.overtimeAdjustmentHours ? String(cur.overtimeAdjustmentHours) : '');
    setOtAdjReasonInput(cur?.overtimeAdjustmentReason || '');
  };

  const handleSaveOtAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otModalUserId || isPeriodFinalized) return;
    const parsedHours = otAdjHoursInput.trim() === '' ? 0 : Math.max(0, parseFloat(otAdjHoursInput) || 0);
    const trimmedReason = otAdjReasonInput.trim();
    if (parsedHours > 0 && trimmedReason.length < 3) {
      await showAlert(
        isRtl
          ? 'يجب إدخال سبب مكتوب واضح (3 أحرف على الأقل) لاعتماد ساعات عمل إضافي إضافية خارج المسجل.'
          : 'A written authorization reason (at least 3 characters) is required when paying extra overtime hours beyond recorded attendance.',
        isRtl ? 'السبب مطلوب' : 'Reason Required',
        'warning'
      );
      return;
    }
    const prev = adjustments[otModalUserId] || {
      otherDeductions: 0,
      reimbursements: 0,
      additionalEarnings: 0,
      absentDays: 0,
      approvedOvertimeHours: null,
      overtimeAdjustmentHours: null,
      overtimeAdjustmentReason: '',
      unpaidLeaveDays: 0,
    };
    const next: PayrollAdjustmentInput = {
      ...prev,
      overtimeAdjustmentHours: parsedHours > 0 ? parsedHours : null,
      overtimeAdjustmentReason: parsedHours > 0 ? trimmedReason : '',
    };
    setAdjustments(cur => ({ ...cur, [otModalUserId]: next }));
    try {
      await dataService.savePayrollAdjustmentForPeriod(activePeriod, otModalUserId, next);
      setOtModalUserId(null);
    } catch (err: any) {
      setAdjustments(cur => ({ ...cur, [otModalUserId]: prev }));
      await showAlert(err?.message || 'Failed to save overtime adjustment.', t('error'), 'error');
    }
  };

  const formatBlockingIssueSummary = () =>
    exportPermissions.blockingIssues
      .slice(0, 4)
      .map(w => `• ${w.employeeName ? `${w.employeeName}: ` : ''}${w.code} — ${w.message}`)
      .join('\n');

  const handlePrintReport = async () => {
    setShowExportMenu(false);
    if (viewTab === 'payroll' && !exportPermissions.canPrintPayrollReport) {
      const code = exportPermissions.blockReasonCode;
      if (code === 'POLICY_NOT_CONFIGURED') {
        await showAlert(
          isRtl
            ? 'تم إيقاف طباعة كشف الرواتب المالي لأن سياسة الرواتب لم يتم إعدادها وحفظها بعد. يمكنك طباعة ملخص الحضور فقط أو إكمال إعداد السياسة أولاً.'
            : 'Printing the monetary payroll report is blocked because the company payroll policy is not configured yet. Switch to Attendance to print attendance only, or configure the payroll policy first.',
          isRtl ? 'سياسة الرواتب مطلوبة' : 'Payroll Policy Required',
          'warning'
        );
      } else if (code === 'BLOCKING_PAYROLL_ISSUES') {
        const sample = formatBlockingIssueSummary();
        await showAlert(
          isRtl
            ? `تم إيقاف طباعة كشف الرواتب المالي لوجود ${exportPermissions.blockingIssues.length} مشكلة بيانات/حسابية تمنع الاعتماد. يمكنك طباعة ملخص الحضور فقط:\n${sample}`
            : `Printing the monetary payroll report is blocked due to ${exportPermissions.blockingIssues.length} unresolved issue(s). Switch to Attendance to print attendance only:\n\n${sample}`,
          isRtl ? 'مشكلات تمنع طباعة الرواتب' : 'Unresolved Payroll Issues',
          'warning'
        );
      } else {
        await showAlert(
          isRtl
            ? 'تم إيقاف طباعة كشف الرواتب مؤقتاً لأن بيانات الإجازات المعتمدة غير متوفرة. يمكنك طباعة ملخص الحضور فقط أو إعادة المحاولة.'
            : 'Printing the payroll salary report is blocked while approved leave data is unavailable. Switch to Attendance to print attendance only, or retry syncing.',
          isRtl ? 'تعذر الطباعة' : 'Unverified Payroll Report',
          'warning'
        );
      }
      return;
    }
    window.print();
  };

  const handleExportCsv = async () => {
    setShowExportMenu(false);
    if (!exportPermissions.canExportPayrollCsv) {
      const code = exportPermissions.blockReasonCode;
      if (code === 'POLICY_NOT_CONFIGURED') {
        await showAlert(
          isRtl
            ? 'تم إيقاف تصدير ملف CSV المالي لأن سياسة الرواتب غير مهيأة لهذه الشركة بعد. يرجى إعداد السياسة أولاً أو استخدام تقرير الحضور.'
            : 'Monetary payroll CSV export is blocked because this company payroll policy is not configured yet. Please configure the policy first or use the Attendance report.',
          isRtl ? 'سياسة الرواتب مطلوبة' : 'Payroll Policy Required',
          'warning'
        );
      } else if (code === 'BLOCKING_PAYROLL_ISSUES') {
        const sample = formatBlockingIssueSummary();
        await showAlert(
          isRtl
            ? `تم إيقاف تصدير ملف CSV المالي لوجود ${exportPermissions.blockingIssues.length} مشكلة بيانات/حسابية غير محلولة:\n${sample}`
            : `Monetary payroll CSV export is blocked until ${exportPermissions.blockingIssues.length} unresolved issue(s) are fixed:\n\n${sample}`,
          isRtl ? 'مشكلات تمنع التصدير المالي' : 'Unresolved Payroll Issues',
          'warning'
        );
      } else {
        await showAlert(
          isRtl
            ? 'تم إيقاف تصدير ملف CSV المالي لأن بيانات الإجازات المعتمدة لم تُحمّل بنجاح. يرجى إعادة المزامنة أولاً.'
            : 'Monetary payroll CSV export is blocked while approved leave data is unavailable. Please retry syncing before exporting payroll amounts.',
          isRtl ? 'تعذر التصدير' : 'Unverified Payroll Data',
          'warning'
        );
      }
      return;
    }
    const csv = formatPayrollCsv(filteredCalculation, { currencyLabel: currency });
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Payroll_${fullCalculation.companyId}_${activePeriod.periodKey}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleFinalizePeriod = async () => {
    if (leaveLoadError) {
      await showAlert(
        isRtl
          ? 'تعذر تحميل الإجازات المعتمدة. يرجى إعادة المحاولة قبل اعتماد فترة الرواتب لتجنب احتساب خصومات غياب خاطئة.'
          : 'Approved leave records failed to load. Please retry syncing before finalizing this period so leave days are not charged as absence.',
        isRtl ? 'تعذر الاعتماد' : 'Approved Leave Data Unavailable',
        'warning'
      );
      return;
    }
    if (!effectivePolicyForPeriod.isConfigured) {
      await showAlert(
        isRtl
          ? 'يرجى إعداد وحفظ سياسة الرواتب قبل اعتماد الفترة.'
          : 'Please configure and save the company payroll policy before finalizing a period.',
        isRtl ? 'تنبيه' : 'Policy Required',
        'warning'
      );
      return;
    }
    const readiness = finalizationReadiness;
    if (!readiness.ready) {
      const sample = readiness.blockingIssues
        .slice(0, 4)
        .map(w => `• ${w.employeeName ? `${w.employeeName}: ` : ''}${w.code} — ${w.message}`)
        .join('\n');
      await showAlert(
        isRtl
          ? `لا يمكن اعتماد هذه الفترة قبل معالجة ${readiness.blockingIssues.length} مشكلة مالية/بيانات:\n${sample}`
          : `${readiness.summaryMessage}\n\n${sample}`,
        isRtl ? 'بيانات غير مكتملة للاعتماد' : 'Blocking Issues Must Be Resolved',
        'warning'
      );
      return;
    }
    const ok = await showConfirm(
      isRtl
        ? `سيتم تجميد واعتماد فترة الرواتب ${activePeriod.periodKey} (${activePeriod.startDate} → ${activePeriod.endDate}) وحفظ نسخة غير قابلة للتغيير يتم حسابها على الخادم. هل تريد المتابعة؟`
        : `Finalize payroll period ${activePeriod.periodKey} (${activePeriod.startDate} → ${activePeriod.endDate})? The server will recompute and lock an immutable snapshot until reopened.`,
      isRtl ? 'اعتماد فترة الرواتب' : 'Finalize Payroll Period'
    );
    if (!ok) return;

    setIsFinalizing(true);
    try {
      const snap = await dataService.finalizePayrollPeriod({
        companyId: fullCalculation.companyId,
        periodKey: activePeriod.periodKey,
      });
      setPeriodSnapshot(snap);
      await showAlert(
        isRtl ? 'تم اعتماد فترة الرواتب وحفظ اللقطة النهائية.' : 'Payroll period finalized and snapshot locked.',
        isRtl ? 'تم الاعتماد' : 'Finalized',
        'success'
      );
    } catch (err: any) {
      await showAlert(err?.message || 'Failed to finalize period.', t('error'), 'error');
    } finally {
      setIsFinalizing(false);
    }
  };

  // Payslips staff can open for this month
  const payslipsOn = hasWorkplaceFeatures(currentCompanyId);
  const [payslipCount, setPayslipCount] = useState(0);
  const [sendingPayslips, setSendingPayslips] = useState(false);
  useEffect(() => {
    let gone = false;
    setPayslipCount(0);
    if (isPeriodFinalized && payslipsOn) teamService.countPayslips(activePeriod.periodKey).then((n) => { if (!gone) setPayslipCount(n); }).catch((e) => console.warn('Payslips:', e));
    return () => { gone = true; };
  }, [isPeriodFinalized, payslipsOn, activePeriod.periodKey]);

  const handleSendPayslips = async () => {
    if (!periodSnapshot) return;
    const ok = await showConfirm(
      isRtl ? 'سيرى كل موظف قسيمة راتبه فقط، بالعربية والإنجليزية.' : 'Each person sees only their own payslip, in Arabic and English.',
      isRtl ? `إرسال قسائم ${activePeriod.periodKey}؟` : `Send payslips for ${activePeriod.periodKey}?`
    );
    if (!ok) return;
    setSendingPayslips(true);
    try {
      const n = await teamService.publishPayslips(periodSnapshot);
      setPayslipCount(n);
      await showAlert(isRtl ? `القسائم متاحة الآن (${n}).` : `${n} payslips are ready for staff to open.`, isRtl ? 'تم الإرسال' : 'Payslips sent', 'success');
    } catch (err) {
      console.error(err);
      await showAlert(isRtl ? 'تعذر إرسال القسائم. حاول مرة أخرى.' : 'The payslips could not be sent. Try again.', t('error'), 'error');
    } finally {
      setSendingPayslips(false);
    }
  };

  const handleReopenPeriod = () => {
    setReopenReason('');
    setShowReopenModal(true);
  };

  const confirmReopenPeriod = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = reopenReason.trim();
    if (trimmed.length < 3) {
      await showAlert(
        isRtl ? 'يرجى إدخال سبب إعادة الفتح (3 أحرف على الأقل).' : 'Please enter a reason for reopening (at least 3 characters).',
        isRtl ? 'السبب مطلوب' : 'Reason Required',
        'warning'
      );
      return;
    }
    setIsFinalizing(true);
    try {
      await dataService.reopenPayrollPeriod(activePeriod.periodKey, trimmed);
      setPeriodSnapshot(prev => (prev ? { ...prev, status: 'reopened', reopenReason: trimmed } : null));
      setShowReopenModal(false);
      setReopenReason('');
      // The figures are open again, so staff should not keep the old payslips
      if (payslipsOn) await teamService.withdrawPayslips(activePeriod.periodKey).catch(async (err) => {
        console.error(err);
        await showAlert(isRtl ? 'أُعيد فتح الشهر، لكن تعذر سحب القسائم القديمة. أعد إرسالها بعد الاعتماد.' : 'The month is open again, but the old payslips could not be taken back. Send them again after you finalize.', t('warning'), 'warning');
      });
    } catch (err: any) {
      await showAlert(err?.message || 'Failed to reopen period.', t('error'), 'error');
    } finally {
      setIsFinalizing(false);
    }
  };

  const handleViewEmployee = async (userId: string) => {
    const user = usersById[userId];
    if (!user) return;
    const logs = await dataService.getAttendanceHistory(user.id);
    setSelectedEmployee({ user, records: logs });
  };

  const handleAddHoliday = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newHoliday.name || !newHoliday.date) return;
    setIsSavingHoliday(true);
    try {
      await dataService.saveHoliday(newHoliday);
      setNewHoliday({ name: '', date: '' });
      await loadBaseData();
    } catch (err: any) {
      await showAlert(err?.message || 'Failed to save holiday.', t('error'), 'error');
    } finally {
      setIsSavingHoliday(false);
    }
  };

  const handleDeleteHoliday = async () => {
    if (!holidayToDelete?.id) return;
    setIsDeletingHoliday(true);
    try {
      await dataService.deleteHoliday(holidayToDelete.id);
      setHolidayToDelete(null);
      await loadBaseData();
    } catch (err: any) {
      await showAlert(err?.message || 'Failed to delete holiday.', t('error'), 'error');
    } finally {
      setIsDeletingHoliday(false);
    }
  };

  const formatAmt = (val: number) =>
    Number(val || 0).toLocaleString(undefined, {
      minimumFractionDigits: effectivePolicyForPeriod.roundingMode === 'half_up_whole' ? 0 : 2,
      maximumFractionDigits: effectivePolicyForPeriod.roundingMode === 'half_up_whole' ? 0 : 2,
    });

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <div className="w-10 h-10 border-4 border-brand border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  if (error) {
    return (
      <div dir={isRtl ? 'rtl' : 'ltr'} className="bg-white rounded-3xl p-10 text-center space-y-4 border border-rose-100 shadow-sm">
        <i className="fa-solid fa-triangle-exclamation text-3xl text-rose-500"></i>
        <p className="font-medium text-slate-800">{error}</p>
        <button onClick={loadBaseData} className="px-6 py-2.5 bg-brand text-white rounded-xl text-xs font-semibold">
          {t('activeRetrySync')}
        </button>
      </div>
    );
  }

  if (selectedEmployee) {
    return (
      <div dir={isRtl ? 'rtl' : 'ltr'} className="space-y-6 text-start">
        <button
          onClick={() => setSelectedEmployee(null)}
          className="flex items-center gap-2 text-brand font-medium hover:text-brand-dark transition-colors no-print"
        >
          <i className={`fa-solid ${isRtl ? 'fa-arrow-right' : 'fa-arrow-left'}`}></i>
          <span>{t('backToReports')}</span>
        </button>
        <History
          history={selectedEmployee.records}
          user={selectedEmployee.user}
          onRefresh={async () => {
            const logs = await dataService.getAttendanceHistory(selectedEmployee.user.id);
            setSelectedEmployee({ ...selectedEmployee, records: logs });
          }}
        />
      </div>
    );
  }

  return (
    <div dir={isRtl ? 'rtl' : 'ltr'} className="space-y-6 pb-16 animate-fadeIn text-start">
      {/* HEADER */}
      <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-4">
        <div>
          <h1 className="text-3xl font-semibold text-slate-900 tracking-tight">
            {isRtl ? 'تقارير الحضور والرواتب' : 'Attendance & Payroll Reports'}
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            {isRtl
              ? 'محرك حساب موحد متوافق مع سياسة الشركة — تتطابق الشاشة والطباعة وتصدير CSV بنسبة 100%.'
              : 'Single policy-driven calculation engine shared identically across screen, print, and reconciled CSV exports.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 no-print">
          <Link
            to="/admin/payroll-settings"
            className="h-10 px-4 bg-brand-soft text-brand border border-brand/20 rounded-xl font-semibold text-xs hover:bg-brand hover:text-white transition inline-flex items-center gap-2"
          >
            <i className="fa-solid fa-scale-balanced"></i>
            <span>{isRtl ? 'سياسة الرواتب' : 'Payroll Policy'}</span>
          </Link>

          <button
            type="button"
            onClick={() => setShowHolidayModal(true)}
            className="h-10 px-4 bg-rose-50 text-rose-600 border border-rose-100 rounded-xl font-semibold text-xs hover:bg-rose-600 hover:text-white transition inline-flex items-center gap-2"
          >
            <i className="fa-solid fa-calendar-star"></i>
            <span>{t('manageHolidaysBtn')}</span>
          </button>

          <button
            type="button"
            onClick={loadBaseData}
            disabled={isSyncing}
            className="h-10 px-4 bg-white text-slate-700 border border-slate-200 rounded-xl font-medium text-xs hover:bg-slate-50 inline-flex items-center gap-2"
          >
            <i className={`fa-solid ${isSyncing ? 'fa-circle-notch fa-spin' : 'fa-rotate'}`}></i>
            <span>{isSyncing ? t('syncing') : t('refresh')}</span>
          </button>

          <div className="relative" ref={exportMenuRef}>
            <button
              type="button"
              onClick={() => setShowExportMenu(prev => !prev)}
              className="h-10 px-4 bg-slate-900 text-white rounded-xl font-semibold text-xs hover:bg-slate-800 inline-flex items-center gap-2 shadow-sm"
            >
              <i className="fa-solid fa-file-export"></i>
              <span>{t('exportBtn')}</span>
              <i className={`fa-solid fa-chevron-down text-2xs transition-transform ${showExportMenu ? 'rotate-180' : ''}`}></i>
            </button>
            {showExportMenu && (
              <div className="absolute end-0 mt-2 w-64 bg-white border border-slate-200 rounded-2xl shadow-2xl z-[150] overflow-hidden">
                <button
                  type="button"
                  onClick={handlePrintReport}
                  disabled={viewTab === 'payroll' && !exportPermissions.canPrintPayrollReport}
                  className="w-full text-start px-4 py-3.5 hover:bg-slate-50 flex items-center gap-3 text-xs font-medium text-slate-700 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <i className="fa-solid fa-print text-rose-500"></i>
                  <span>
                    {viewTab === 'attendance'
                      ? (isRtl ? 'طباعة ملخص الحضور' : 'Print Attendance Summary')
                      : !exportPermissions.canPrintPayrollReport
                        ? (isRtl ? 'طباعة الرواتب (موقوف مؤقتاً)' : 'Print Payroll (Blocked)')
                        : (isRtl ? 'طباعة / PDF' : 'Print / PDF Report')}
                  </span>
                </button>
                <div className="h-px bg-slate-100"></div>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  disabled={!exportPermissions.canExportPayrollCsv}
                  className="w-full text-start px-4 py-3.5 hover:bg-slate-50 flex items-center gap-3 text-xs font-medium text-slate-700 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <i className="fa-solid fa-file-csv text-emerald-600"></i>
                  <span>
                    {!exportPermissions.canExportPayrollCsv
                      ? (isRtl ? 'تصدير CSV (موقوف مؤقتاً)' : 'Export CSV (Blocked)')
                      : (isRtl ? 'تصدير CSV (مطابق للشاشة)' : 'Export CSV (Reconciled)')}
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* PERIOD & METHODOLOGY BAR */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4 shadow-sm">
        <div className="flex flex-wrap items-end gap-3 justify-between">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-2xs font-semibold text-slate-400 mb-1">
                {isRtl ? 'فترة الرواتب' : 'Payroll Period'}
              </label>
              <select
                value={activePeriod?.periodKey || ''}
                onChange={e => setSelectedPeriodKey(e.target.value)}
                className="h-10 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 outline-none focus:ring-2 focus:ring-brand/25"
              >
                {periodOptions.map(p => (
                  <option key={p.periodKey} value={p.periodKey}>
                    {p.monthName} {p.year} ({p.startDate} → {p.endDate})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-2xs font-semibold text-slate-400 mb-1">
                {isRtl ? 'الموظف' : 'Employee'}
              </label>
              <select
                value={selectedEmployeeFilter}
                onChange={e => setSelectedEmployeeFilter(e.target.value)}
                className="h-10 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 outline-none"
              >
                <option value="all">{isRtl ? 'جميع الموظفين' : 'All Employees'}</option>
                {users.filter(u => !isTablet(u)).map(u => (
                  <option key={u.id} value={u.id}>{u.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-2xs font-semibold text-slate-400 mb-1">
                {isRtl ? 'المشروع' : 'Project'}
              </label>
              <select
                value={selectedProjectFilter}
                onChange={e => setSelectedProjectFilter(e.target.value)}
                className="h-10 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 outline-none"
              >
                <option value="all">{isRtl ? 'جميع المشاريع' : 'All Projects'}</option>
                {projects.map(p => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
                <option value="none">{isRtl ? 'بدون مشروع' : 'No Project'}</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 no-print">
            {/* View Switch: Attendance vs Payroll */}
            <div className="bg-slate-100 p-1 rounded-xl inline-flex">
              <button
                type="button"
                onClick={() => setViewTab('attendance')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                  viewTab === 'attendance' ? 'bg-white text-brand shadow-sm' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                {isRtl ? 'ملخص الحضور' : 'Attendance'}
              </button>
              <button
                type="button"
                onClick={() => setViewTab('payroll')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                  viewTab === 'payroll' ? 'bg-white text-brand shadow-sm' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                {isRtl ? 'تفاصيل الرواتب' : 'Payroll'}
              </button>
            </div>

            {isPeriodFinalized && payslipsOn && (
              <button
                type="button"
                onClick={handleSendPayslips}
                disabled={sendingPayslips || isFinalizing}
                className="h-9 px-3.5 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <i className="fa-solid fa-file-invoice"></i>
                <span>{payslipCount > 0 ? (isRtl ? `أُرسلت ${payslipCount} قسيمة، إرسال مجدداً` : `${payslipCount} payslips sent, send again`) : (isRtl ? 'إرسال قسائم الراتب' : 'Send payslips')}</span>
              </button>
            )}
            {isPeriodFinalized ? (
              <button
                type="button"
                onClick={handleReopenPeriod}
                disabled={isFinalizing}
                className="h-9 px-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold hover:bg-amber-100 inline-flex items-center gap-1.5"
              >
                <i className="fa-solid fa-lock-open"></i>
                <span>{isRtl ? 'إعادة فتح' : 'Reopen'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleFinalizePeriod}
                disabled={isFinalizing || Boolean(leaveLoadError)}
                className="h-9 px-3.5 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover inline-flex items-center gap-1.5 shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <i className="fa-solid fa-lock"></i>
                <span>{isRtl ? 'اعتماد الفترة' : 'Finalize Period'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Policy Methodology Summary Strip */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-3 border-t border-slate-100 text-2xs font-semibold text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <i className="fa-solid fa-calendar-check text-brand"></i>
            <span className="font-mono" dir="ltr">{activePeriod.startDate} → {activePeriod.endDate}</span>
          </span>
          <span>• {effectivePolicyForPeriod.cycleType === 'calendar_month' ? (isRtl ? 'شهر ميلادي' : 'Calendar Month') : (isRtl ? `قطع مخصص (${effectivePolicyForPeriod.cutoffStartDay})` : `Cutoff day ${effectivePolicyForPeriod.cutoffStartDay}`)}</span>
          <span>• {effectivePolicyForPeriod.timezone}</span>
          <span>• {currency}</span>
          <span>• {isRtl ? 'الإصدار' : 'Policy'} v{effectivePolicyForPeriod.version}</span>
          {effectivePolicyForPeriod.hourlyRateBasis === 'fixed_monthly_hours' && effectivePolicyForPeriod.fixedMonthlyHoursDivisor && (
            <span>• {isRtl ? `قاسم الساعة: ${effectivePolicyForPeriod.fixedMonthlyHoursDivisor}` : `Hourly ÷${effectivePolicyForPeriod.fixedMonthlyHoursDivisor}`}</span>
          )}
          {effectivePolicyForPeriod.dailyRateBasis === 'fixed_30' && (
            <span>• {isRtl ? 'قاسم اليوم: 30' : 'Daily ÷30'}</span>
          )}
          {isPeriodFinalized && (
            <span className="text-emerald-700 font-semibold">
              <i className="fa-solid fa-shield-check me-1"></i>
              {isRtl ? 'فترة معتمدة ومقفلة' : 'FINALIZED SNAPSHOT'}
            </span>
          )}
        </div>
      </div>

      {/* APPROVED LEAVE LOAD FAILURE BANNER */}
      {leaveLoadError && (
        <div className={`rounded-2xl border border-rose-200 bg-rose-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${hasCompleteSnapshot ? 'no-print' : ''}`}>
          <div className="flex items-start gap-3 text-xs text-rose-900">
            <i className="fa-solid fa-circle-exclamation text-rose-600 mt-0.5"></i>
            <div>
              <p className="font-semibold">
                {hasCompleteSnapshot
                  ? (isRtl ? 'تعذر تحديث الإجازات المعتمدة — تعرض الشاشة اللقطة المعتمدة المحفوظة' : 'Live approved leave sync failed — viewing verified finalized snapshot')
                  : (isRtl ? 'تعذر تحميل الإجازات المعتمدة — تم إيقاف الاعتماد والتصدير والطباعة المالية مؤقتاً' : 'Approved leave records failed to load — finalization, CSV export, and salary printing are paused')}
              </p>
              <p className="mt-0.5">
                {hasCompleteSnapshot
                  ? (isRtl
                      ? 'البيانات المعروضة والمصدّرة تعود لفترة معتمدة ومكتملة مسبقاً.'
                      : 'Exports and printouts for this finalized snapshot remain available because it was verified when locked.')
                  : (isRtl
                      ? 'لا يمكن الوثوق بخصومات الغياب أو تصدير كشف الرواتب حتى تنجح مزامنة طلبات الإجازة المعتمدة. يمكنك الاستمرار في استخدام عرض وطباعة الحضور فقط.'
                      : `Monetary payroll exports and printing are blocked until approved leave data loads successfully (${leaveLoadError}). Attendance-only reporting remains available.`)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={loadBaseData}
            disabled={isSyncing}
            className="no-print px-4 py-2 bg-rose-600 text-white rounded-xl text-xs font-semibold hover:bg-rose-700 whitespace-nowrap self-start sm:self-auto"
          >
            {isRtl ? 'إعادة المحاولة' : 'Retry Sync'}
          </button>
        </div>
      )}

      {/* UNCONFIGURED POLICY PROMPT */}
      {!effectivePolicyForPeriod.isConfigured && (
        <div className="no-print rounded-2xl border border-amber-200 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3 text-xs text-amber-900">
            <i className="fa-solid fa-triangle-exclamation text-amber-600 mt-0.5"></i>
            <div>
              <p className="font-semibold">
                {isRtl ? 'أكمل إعداد سياسة الرواتب لتفعيل الحسابات المالية' : 'Complete payroll policy setup to enable monetary calculations'}
              </p>
              <p className="mt-0.5">
                {isRtl
                  ? 'بيانات الحضور والساعات جاهزة للعرض فوراً، بينما تبقى الخصومات والعمل الإضافي معطلة حتى تعتمد السياسة.'
                  : 'Attendance hours work immediately. Monetary deductions and overtime remain safely disabled until your admin saves a payroll policy.'}
              </p>
            </div>
          </div>
          <Link
            to="/admin/payroll-settings"
            className="px-4 py-2 bg-amber-600 text-white rounded-xl text-xs font-semibold hover:bg-amber-700 whitespace-nowrap self-start sm:self-auto"
          >
            {isRtl ? 'إعداد السياسة الآن' : 'Configure Policy'}
          </Link>
        </div>
      )}

      {/* WARNINGS BANNER */}
      {allWarnings.length > 0 && (
        <div className="no-print rounded-2xl border border-slate-200 bg-white overflow-hidden">
          <button
            type="button"
            onClick={() => setShowWarningsDetail(prev => !prev)}
            className="w-full px-4 py-3 flex items-center justify-between text-xs hover:bg-slate-50 transition-colors"
          >
            <span className="font-semibold text-slate-800 inline-flex items-center gap-2">
              <i className="fa-solid fa-circle-exclamation text-amber-500"></i>
              <span>
                {isRtl
                  ? `تم رصد ${allWarnings.length} ملاحظة أو تحذير للمراجعة`
                  : `${allWarnings.length} payroll data warning(s) / review item(s)`}
              </span>
            </span>
            <i className={`fa-solid fa-chevron-down text-slate-400 transition-transform ${showWarningsDetail ? 'rotate-180' : ''}`}></i>
          </button>
          {showWarningsDetail && (
            <div className="px-4 pb-4 pt-1 max-h-52 overflow-y-auto space-y-1.5 border-t border-slate-100">
              {allWarnings.slice(0, 40).map((w, idx) => (
                <div key={`${w.code}-${w.userId || 'global'}-${idx}`} className="text-xs flex items-start gap-2 text-slate-700">
                  <span className={`font-semibold text-2xs mt-0.5 ${w.severity === 'error' ? 'text-rose-600' : w.severity === 'warning' ? 'text-amber-600' : 'text-brand'}`}>
                    {w.code}
                  </span>
                  <span>{w.employeeName ? `${w.employeeName}: ` : ''}{w.message}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* REPORT TABLE CARD */}
      <div className="bg-white rounded-3xl shadow-sm border border-slate-200 overflow-hidden card">
        <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {activePeriod.monthName} {activePeriod.year} — {viewTab === 'attendance' ? (isRtl ? 'ملخص الحضور' : 'Attendance Summary') : (isRtl ? 'كشف الرواتب' : 'Payroll Breakdown')}
            </h2>
            <p className="text-2xs font-medium text-slate-500">
              {filteredCalculation.totals.employeeCount} {isRtl ? 'موظف' : 'employee(s)'} • {activePeriod.startDate} → {activePeriod.endDate}
            </p>
          </div>
          <div className="flex flex-wrap gap-4 text-xs font-mono" dir="ltr">
            <div>
              <span className="text-slate-400 me-1">Worked:</span>
              <span className="font-semibold text-slate-900">{formatHoursToHHMM(filteredCalculation.totals.totalWorkedHours)}</span>
            </div>
            {viewTab === 'payroll' && (
              <div>
                <span className="text-slate-400 me-1">Net:</span>
                <span className="font-semibold text-brand">{currency} {formatAmt(filteredCalculation.totals.totalNetPayable)}</span>
              </div>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          {viewTab === 'attendance' ? (
            <table className="w-full text-2xs min-w-[780px]">
              <thead>
                <tr className="bg-slate-50/60 text-slate-500 text-2xs font-semibold">
                  <th className="px-4 py-3 text-start">{isRtl ? 'الموظف' : 'Employee'}</th>
                  <th className="px-2 py-3 text-center">{isRtl ? 'الورديات' : 'Shifts'}</th>
                  <th className="px-2 py-3 text-center">{isRtl ? 'غير مكتملة' : 'Incomplete'}</th>
                  <th className="px-2 py-3 text-end">{isRtl ? 'الساعات الفعلية' : 'Worked'}</th>
                  <th className="px-2 py-3 text-end">{isRtl ? 'الساعات المطلوبة' : 'Scheduled'}</th>
                  <th className="px-2 py-3 text-end">{isRtl ? 'الفرق' : 'Diff'}</th>
                  <th className="px-2 py-3 text-center">{isRtl ? 'أيام الحضور' : 'Worked Days'}</th>
                  <th className="px-2 py-3 text-center">{isRtl ? 'إجازة مدفوعة' : 'Paid Leave'}</th>
                  <th className="px-2 py-3 text-center">{isRtl ? 'الغياب' : 'Absent'}</th>
                  <th className="px-4 py-3 text-end no-print"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleEmployees.map(emp => (
                  <tr key={emp.userId} className="hover:bg-slate-50/60 transition-colors">
                    <td className="px-4 py-2.5 text-start">
                      <button
                        type="button"
                        onClick={() => usersById[emp.userId] && setEditingUser(usersById[emp.userId])}
                        className="font-medium text-brand hover:underline text-start"
                      >
                        {emp.name}
                      </button>
                      <div className="text-2xs text-slate-400">{emp.employeeId || emp.department || emp.scheduleSource}</div>
                    </td>
                    <td className="px-2 py-2.5 text-center font-medium tabular-nums">{emp.shiftCount}</td>
                    <td className="px-2 py-2.5 text-center tabular-nums">
                      {emp.incompleteShiftCount > 0 ? (
                        <span className="font-semibold text-amber-600">{emp.incompleteShiftCount}</span>
                      ) : (
                        <span className="text-slate-300">-</span>
                      )}
                    </td>
                    <td className="px-2 py-2.5 text-end font-mono font-medium tabular-nums" dir="ltr">{formatHoursToHHMM(emp.netWorkedHours)}</td>
                    <td className="px-2 py-2.5 text-end font-mono text-slate-500 tabular-nums" dir="ltr">
                      {emp.scheduleSource === 'missing' ? '—' : formatHoursToHHMM(emp.scheduledHours)}
                    </td>
                    <td className={`px-2 py-2.5 text-end font-mono font-medium tabular-nums ${emp.hoursDiff < -0.01 ? 'text-rose-500' : emp.hoursDiff > 0.01 ? 'text-emerald-600' : 'text-slate-400'}`} dir="ltr">
                      {emp.scheduleSource === 'missing' ? '—' : `${emp.hoursDiff > 0 ? '+' : emp.hoursDiff < 0 ? '-' : ''}${formatHoursToHHMM(Math.abs(emp.hoursDiff))}`}
                    </td>
                    <td className="px-2 py-2.5 text-center font-medium tabular-nums">{emp.daysWorked}</td>
                    <td className="px-2 py-2.5 text-center font-medium text-brand tabular-nums">{emp.paidLeaveDays || '-'}</td>
                    <td className="px-2 py-2.5 text-center font-medium text-rose-600 tabular-nums">{emp.totalChargedAbsentDays || '-'}</td>
                    <td className="px-4 py-2.5 text-end no-print">
                      <button
                        type="button"
                        onClick={() => handleViewEmployee(emp.userId)}
                        className="w-7 h-7 rounded-lg bg-slate-100 text-slate-500 hover:text-brand"
                        title={t('logs') || 'Logs'}
                      >
                        <i className="fa-solid fa-magnifying-glass-chart text-2xs"></i>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <>
              {!exportPermissions.canPrintPayrollReport && (
                <div className="hidden print:block p-6 text-center border-2 border-rose-400 bg-rose-50 text-rose-900">
                  <p className="text-sm font-semibold">
                    {exportPermissions.blockReasonCode === 'POLICY_NOT_CONFIGURED'
                      ? (isRtl
                          ? 'سياسة الرواتب غير مهيأة — لا يمكن طباعة كشف رواتب مالي'
                          : 'PAYROLL POLICY NOT CONFIGURED — MONETARY PAYROLL REPORT UNAVAILABLE FOR PRINT')
                      : exportPermissions.blockReasonCode === 'BLOCKING_PAYROLL_ISSUES'
                        ? (isRtl
                            ? 'مشكلات بيانات/حسابية غير محلولة — لا يمكن طباعة كشف الرواتب المالي'
                            : 'UNRESOLVED BLOCKING ISSUES — MONETARY PAYROLL REPORT UNAVAILABLE FOR PRINT')
                        : (isRtl
                            ? 'مسودة غير معتمدة — لا يمكن طباعة كشف الرواتب'
                            : 'UNVERIFIED DRAFT — PAYROLL SALARY REPORT UNAVAILABLE FOR PRINT')}
                  </p>
                  <p className="text-xs mt-1">
                    {exportPermissions.blockReasonCode === 'POLICY_NOT_CONFIGURED'
                      ? (isRtl
                          ? 'أكمل إعداد سياسة الرواتب أولاً، أو انتقل إلى تبويب الحضور لطباعة تقرير الحضور فقط.'
                          : 'Configure the company payroll policy first, or switch to the Attendance tab to print attendance only.')
                      : exportPermissions.blockReasonCode === 'BLOCKING_PAYROLL_ISSUES'
                        ? (isRtl
                            ? `يرجى معالجة ${exportPermissions.blockingIssues.length} مشكلة مالية/بيانات قبل طباعة كشف الرواتب، أو انتقل إلى تبويب الحضور.`
                            : `Resolve ${exportPermissions.blockingIssues.length} blocking issue(s) before printing monetary payroll amounts, or switch to the Attendance tab.`)
                        : (isRtl
                            ? 'بيانات الإجازات المعتمدة غير متوفرة حالياً. يرجى إعادة المزامنة قبل الطباعة.'
                            : 'Approved leave data could not be loaded. Retry syncing before printing monetary payroll amounts.')}
                  </p>
                </div>
              )}
              <table className={`w-full text-2xs min-w-[1050px] print:min-w-full ${!exportPermissions.canPrintPayrollReport ? 'print:hidden' : ''}`}>
              <thead>
                <tr className="bg-slate-50/70 text-slate-500 text-2xs font-semibold">
                  <th className="px-3 py-3 text-start">{isRtl ? 'الموظف' : 'Employee'}</th>
                  <th className="px-2 py-3 text-end no-print">{isRtl ? 'ساعات' : 'Worked'}</th>
                  <th className="px-2 py-3 text-end">{isRtl ? 'الإجمالي' : 'Gross'}</th>
                  <th className="px-2 py-3 text-end">{isRtl ? 'خصم غياب' : 'Abs. Ded.'}</th>
                  <th className="px-2 py-3 text-end">{isRtl ? 'خصم ساعات' : 'Short Ded.'}</th>
                  <th className="px-2 py-3 text-end">{isRtl ? 'ثابت/أخرى' : 'Fixed/Other'}</th>
                  <th className="px-2 py-3 text-end text-emerald-700">{isRtl ? 'الإضافي' : 'OT Pay'}</th>
                  <th className="px-2 py-3 text-center">{isRtl ? 'أيام غياب' : 'Abs. Days'}</th>
                  {effectivePolicyForPeriod.overtimeRequiresApproval && (
                    <th className="px-2 py-3 text-center no-print">{isRtl ? 'إضافي معتمد' : 'Appr. OT(h)'}</th>
                  )}
                  <th className="px-2 py-3 text-center">{isRtl ? 'خصم يدوي' : 'Other Ded.'}</th>
                  <th className="px-2 py-3 text-center">{isRtl ? 'تعويضات' : 'Reimb.'}</th>
                  <th className="px-3 py-3 text-end text-slate-900">{isRtl ? 'الصافي' : 'Net Payable'}</th>
                  <th className="px-3 py-3 text-end no-print"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleEmployees.map(emp => (
                  <tr key={emp.userId} className="hover:bg-slate-50/50 transition-colors print:hidden">
                    <td className="px-3 py-2 text-start">
                      <button
                        type="button"
                        onClick={() => usersById[emp.userId] && setEditingUser(usersById[emp.userId])}
                        className="font-medium text-brand hover:underline text-start"
                      >
                        {emp.name}
                      </button>
                      <div className="flex items-center gap-1.5 text-2xs text-slate-400">
                        <span>{emp.employeeId || emp.department}</span>
                        {emp.incompleteShiftCount > 0 && (
                          <span className="text-amber-600 font-semibold">{emp.incompleteShiftCount} open</span>
                        )}
                        {emp.warnings.some(w => w.code === 'MISSING_BASIC_SALARY') && (
                          <span className="text-rose-500 font-semibold">No Basic</span>
                        )}
                      </div>
                    </td>
                    <td className="px-2 py-2 text-end font-mono font-medium tabular-nums no-print" dir="ltr">
                      {formatHoursToHHMM(emp.netWorkedHours)}
                    </td>
                    <td className="px-2 py-2 text-end font-mono font-medium text-slate-700 tabular-nums" dir="ltr">
                      {formatAmt(emp.grossSalary)}
                    </td>
                    <td className="px-2 py-2 text-end font-mono text-rose-500 tabular-nums" dir="ltr">
                      {emp.absenceDeduction > 0 ? `-${formatAmt(emp.absenceDeduction)}` : '-'}
                    </td>
                    <td className="px-2 py-2 text-end font-mono text-rose-500 tabular-nums" dir="ltr">
                      {emp.shortHoursDeduction > 0 ? `-${formatAmt(emp.shortHoursDeduction)}` : '-'}
                    </td>
                    <td className="px-2 py-2 text-end font-mono text-rose-600 tabular-nums" dir="ltr">
                      {(emp.fixedDeductions + emp.otherDeductions + emp.prorationAdjustment + emp.unpaidLeaveDeduction) > 0
                        ? `-${formatAmt(emp.fixedDeductions + emp.otherDeductions + emp.prorationAdjustment + emp.unpaidLeaveDeduction)}`
                        : '-'}
                    </td>
                    <td className="px-2 py-2 text-end font-mono font-medium text-emerald-600 tabular-nums" dir="ltr">
                      {emp.overtimePay > 0 ? `+${formatAmt(emp.overtimePay)}` : '-'}
                    </td>
                    <td className="px-2 py-2 text-center">
                      <div className="flex flex-col items-center gap-0.5">
                        <span className="text-2xs font-semibold text-rose-500 tabular-nums">{emp.totalChargedAbsentDays}</span>
                        <input
                          type="number"
                          step="0.5"
                          min={0}
                          disabled={isPeriodFinalized}
                          value={adjustments[emp.userId]?.absentDays || ''}
                          onChange={e => handleAdjustmentChange(emp.userId, 'absentDays', parseFloat(e.target.value) || 0)}
                          className="w-12 px-1 py-0.5 bg-rose-50 border border-rose-100 rounded text-center font-mono text-2xs font-medium text-rose-700 outline-none disabled:opacity-50"
                          placeholder="0"
                        />
                      </div>
                    </td>
                    {effectivePolicyForPeriod.overtimeRequiresApproval && (
                      <td className="px-2 py-2 text-center no-print">
                        <div className="flex flex-col items-center gap-0.5">
                          <span className="text-2xs font-medium text-slate-400 tabular-nums" title="Recorded OT / Approved Recorded OT">
                            {isRtl ? `مسجل ${emp.rawOvertimeHours}س` : `Rec ${emp.rawOvertimeHours}h`}
                          </span>
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              step="0.5"
                              min={0}
                              max={emp.rawOvertimeHours}
                              disabled={isPeriodFinalized}
                              value={adjustments[emp.userId]?.approvedOvertimeHours ?? ''}
                              onChange={e =>
                                handleAdjustmentChange(
                                  emp.userId,
                                  'approvedOvertimeHours',
                                  e.target.value === '' ? null : parseFloat(e.target.value) || 0
                                )
                              }
                              className="w-12 px-1 py-0.5 bg-emerald-50 border border-emerald-100 rounded text-center font-mono text-2xs font-medium text-emerald-700 outline-none disabled:opacity-50"
                              placeholder={emp.rawOvertimeHours > 0 ? String(emp.rawOvertimeHours) : '0'}
                              title={`Approved recorded OT (capped at ${emp.rawOvertimeHours}h)`}
                            />
                            <button
                              type="button"
                              disabled={isPeriodFinalized}
                              onClick={() => openOtAdjustmentModal(emp.userId)}
                              className={`px-1 py-0.5 rounded text-2xs font-semibold border disabled:opacity-40 ${
                                (emp.overtimeAdjustmentHours ?? 0) > 0
                                  ? 'bg-brand-soft text-brand border-brand/30'
                                  : 'bg-slate-50 text-slate-400 border-slate-200 hover:text-brand'
                              }`}
                              title={isRtl ? 'تعديل إضافي معتمد بسبب مكتوب' : 'Authorized extra OT adjustment (requires reason)'}
                            >
                              {(emp.overtimeAdjustmentHours ?? 0) > 0 ? `+${emp.overtimeAdjustmentHours}h` : '+Adj'}
                            </button>
                          </div>
                        </div>
                      </td>
                    )}
                    <td className="px-2 py-2 text-center">
                      <input
                        type="number"
                        min={0}
                        disabled={isPeriodFinalized}
                        value={adjustments[emp.userId]?.otherDeductions || ''}
                        onChange={e => handleAdjustmentChange(emp.userId, 'otherDeductions', parseFloat(e.target.value) || 0)}
                        className="w-16 px-1.5 py-0.5 bg-rose-50 border border-rose-100 rounded text-end font-mono text-2xs font-medium text-rose-700 outline-none disabled:opacity-50"
                        placeholder="0"
                      />
                    </td>
                    <td className="px-2 py-2 text-center">
                      <input
                        type="number"
                        min={0}
                        disabled={isPeriodFinalized}
                        value={adjustments[emp.userId]?.reimbursements || ''}
                        onChange={e => handleAdjustmentChange(emp.userId, 'reimbursements', parseFloat(e.target.value) || 0)}
                        className="w-16 px-1.5 py-0.5 bg-emerald-50 border border-emerald-100 rounded text-end font-mono text-2xs font-medium text-emerald-700 outline-none disabled:opacity-50"
                        placeholder="0"
                      />
                    </td>
                    <td className="px-3 py-2 text-end font-mono font-semibold text-slate-900 tabular-nums" dir="ltr">
                      {formatAmt(emp.netPayable)}
                    </td>
                    <td className="px-3 py-2 text-end no-print">
                      <button
                        type="button"
                        onClick={() => handleViewEmployee(emp.userId)}
                        className="w-6 h-6 rounded bg-slate-100 text-slate-400 hover:text-brand"
                        title={t('logs') || 'Logs'}
                      >
                        <i className="fa-solid fa-magnifying-glass-chart text-2xs"></i>
                      </button>
                    </td>
                  </tr>
                ))}

                {/* Print view grouped by project (consuming the exact same engine result!) */}
                {projectGroups.map(pId => {
                  const groupEmps = visibleEmployees.filter(e => (e.projectId || 'none') === pId);
                  if (groupEmps.length === 0) return null;
                  const projectName = pId === 'none' ? (t('noProjectAssigned') || 'No Project Assigned') : (projects.find(p => p.id === pId)?.name || pId);
                  const groupNet = groupEmps.reduce((s, e) => s + e.netPayable, 0);
                  return (
                    <React.Fragment key={`print-grp-${pId}`}>
                      <tr className="hidden print:table-row bg-slate-100 font-semibold">
                        <td colSpan={10} className="px-3 py-1.5 text-start text-2xs ">{projectName}</td>
                      </tr>
                      {groupEmps.map(emp => (
                        <tr key={`print-${emp.userId}`} className="hidden print:table-row">
                          <td className="px-3 py-1.5 text-start font-medium">{emp.name}</td>
                          <td className="px-2 py-1.5 text-end font-mono">{formatAmt(emp.grossSalary)}</td>
                          <td className="px-2 py-1.5 text-end font-mono">{emp.absenceDeduction > 0 ? `-${formatAmt(emp.absenceDeduction)}` : '-'}</td>
                          <td className="px-2 py-1.5 text-end font-mono">{emp.shortHoursDeduction > 0 ? `-${formatAmt(emp.shortHoursDeduction)}` : '-'}</td>
                          <td className="px-2 py-1.5 text-end font-mono">{(emp.fixedDeductions + emp.otherDeductions + emp.prorationAdjustment + emp.unpaidLeaveDeduction) > 0 ? `-${formatAmt(emp.fixedDeductions + emp.otherDeductions + emp.prorationAdjustment + emp.unpaidLeaveDeduction)}` : '-'}</td>
                          <td className="px-2 py-1.5 text-end font-mono">{emp.overtimePay > 0 ? `+${formatAmt(emp.overtimePay)}` : '-'}</td>
                          <td className="px-2 py-1.5 text-center font-mono">{emp.totalChargedAbsentDays || '-'}</td>
                          <td className="px-2 py-1.5 text-center font-mono">{emp.otherDeductions > 0 ? `-${formatAmt(emp.otherDeductions)}` : '-'}</td>
                          <td className="px-2 py-1.5 text-center font-mono">{emp.reimbursements > 0 ? `+${formatAmt(emp.reimbursements)}` : '-'}</td>
                          <td className="px-3 py-1.5 text-end font-mono font-semibold">{formatAmt(emp.netPayable)}</td>
                        </tr>
                      ))}
                      <tr className="hidden print:table-row bg-slate-50 font-medium border-t border-slate-300">
                        <td colSpan={9} className="px-3 py-1.5 text-end text-2xs ">{t('projectSubtotal') || 'Project Subtotal'}</td>
                        <td className="px-3 py-1.5 text-end font-mono">{currency} {formatAmt(groupNet)}</td>
                      </tr>
                    </React.Fragment>
                  );
                })}

                {/* Totals Row */}
                <tr className="bg-slate-900 text-white font-semibold tfoot-print">
                  <td className="px-3 py-3 text-start text-2xs ">{t('grandTotals') || 'Grand Totals'}</td>
                  <td className="px-2 py-3 text-end font-mono no-print" dir="ltr">{formatHoursToHHMM(filteredCalculation.totals.totalWorkedHours)}</td>
                  <td className="px-2 py-3 text-end font-mono" dir="ltr">{formatAmt(filteredCalculation.totals.totalGrossSalary)}</td>
                  <td className="px-2 py-3 text-end font-mono text-rose-300" dir="ltr">-{formatAmt(filteredCalculation.totals.totalAbsenceDeduction)}</td>
                  <td className="px-2 py-3 text-end font-mono text-rose-300" dir="ltr">-{formatAmt(filteredCalculation.totals.totalShortHoursDeduction)}</td>
                  <td className="px-2 py-3 text-end font-mono text-rose-300" dir="ltr">
                    -{formatAmt(filteredCalculation.totals.totalFixedDeductions + filteredCalculation.totals.totalOtherDeductions + filteredCalculation.totals.totalProrationAdjustment + filteredCalculation.totals.totalUnpaidLeaveDeduction)}
                  </td>
                  <td className="px-2 py-3 text-end font-mono text-emerald-300" dir="ltr">+{formatAmt(filteredCalculation.totals.totalOvertimePay)}</td>
                  <td className="px-2 py-3 text-center font-mono">{filteredCalculation.totals.totalAbsentDays}</td>
                  {effectivePolicyForPeriod.overtimeRequiresApproval && <td className="px-2 py-3 no-print"></td>}
                  <td className="px-2 py-3 text-center font-mono text-rose-300" dir="ltr">-{formatAmt(filteredCalculation.totals.totalOtherDeductions)}</td>
                  <td className="px-2 py-3 text-center font-mono text-emerald-300" dir="ltr">+{formatAmt(filteredCalculation.totals.totalReimbursements)}</td>
                  <td className="px-3 py-3 text-end font-mono text-xs" dir="ltr">{currency} {formatAmt(filteredCalculation.totals.totalNetPayable)}</td>
                  <td className="px-3 py-3 no-print"></td>
                </tr>
              </tbody>
            </table>
            </>
          )}
        </div>
      </div>

      {/* HOLIDAY MODAL */}
      {showHolidayModal && typeof document !== 'undefined' && createPortal(
        <div
          dir={isRtl ? 'rtl' : 'ltr'}
          className="fixed inset-0 bg-slate-950/45 backdrop-blur-[2px] z-[200] flex items-center justify-center p-3 sm:p-6 no-print animate-backdropIn"
          style={{
            paddingTop: 'max(0.75rem, env(safe-area-inset-top))',
            paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))',
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && !isSavingHoliday && !isDeletingHoliday) setShowHolidayModal(false);
          }}
        >
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200/80 max-w-lg w-full max-h-[calc(100dvh-1.5rem)] sm:max-h-[min(90dvh,calc(100dvh-3rem))] overflow-hidden flex flex-col relative animate-scaleIn">
            {holidayToDelete && (
              <div className="absolute inset-0 bg-white/95 z-[210] flex flex-col items-center justify-center p-6 text-center space-y-4">
                <h3 className="text-base sm:text-lg font-semibold text-slate-900">{t('deleteOfficialHoliday')}</h3>
                <p className="text-xs text-slate-500">{holidayToDelete.name} ({holidayToDelete.date})</p>
                <div className="grid grid-cols-2 gap-2.5 w-full max-w-xs">
                  <button
                    type="button"
                    onClick={() => setHolidayToDelete(null)}
                    className="h-11 sm:h-10 px-4 rounded-xl border border-slate-200 text-xs font-medium text-slate-600"
                  >
                    {t('cancel')}
                  </button>
                  <button
                    type="button"
                    onClick={handleDeleteHoliday}
                    disabled={isDeletingHoliday}
                    className="h-11 sm:h-10 px-4 rounded-xl bg-rose-600 text-white text-xs font-medium disabled:opacity-50"
                  >
                    {isDeletingHoliday ? '...' : t('delete')}
                  </button>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between px-4 py-3.5 sm:px-6 sm:py-4 border-b border-slate-100 shrink-0">
              <h3 className="text-base sm:text-lg font-semibold text-slate-900 truncate">{t('manageHolidaysBtn')}</h3>
              <button type="button" onClick={() => setShowHolidayModal(false)} className="w-9 h-9 rounded-xl hover:bg-slate-100 flex items-center justify-center shrink-0">
                <i className="fa-solid fa-xmark text-slate-500"></i>
              </button>
            </div>

            <div className="p-4 sm:p-6 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-4 overflow-y-auto overscroll-contain flex-1 min-h-0">
              <form onSubmit={handleAddHoliday} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  type="text"
                  placeholder={isRtl ? 'اسم العطلة' : 'Holiday name'}
                  value={newHoliday.name}
                  onChange={e => setNewHoliday(h => ({ ...h, name: e.target.value }))}
                  className="min-w-0 w-full h-11 sm:h-10 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:ring-2 focus:ring-brand/25"
                  required
                />
                <input
                  type="date"
                  value={newHoliday.date}
                  onChange={e => setNewHoliday(h => ({ ...h, date: e.target.value }))}
                  className="min-w-0 w-full h-11 sm:h-10 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:ring-2 focus:ring-brand/25"
                  required
                />
                <button
                  type="submit"
                  disabled={isSavingHoliday}
                  className="h-11 sm:h-10 px-4 bg-brand text-white rounded-xl text-xs font-semibold hover:bg-brand-hover disabled:opacity-50"
                >
                  {isSavingHoliday ? '...' : (isRtl ? 'إضافة' : 'Add')}
                </button>
              </form>

              <div className="max-h-60 overflow-y-auto overscroll-contain divide-y divide-slate-100">
                {holidays.length === 0 ? (
                  <p className="text-xs text-slate-400 text-center py-6">{isRtl ? 'لا توجد عطل رسمية مضافة.' : 'No official holidays added.'}</p>
                ) : (
                  holidays.sort((a, b) => a.date.localeCompare(b.date)).map(h => (
                    <div key={h.id} className="py-2.5 flex items-center justify-between text-xs">
                      <div className="min-w-0">
                        <p className="font-medium text-slate-800 truncate">{h.name}</p>
                        <p className="font-mono text-2xs text-slate-400">{h.date}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setHolidayToDelete(h)}
                        className="text-rose-500 hover:text-rose-700 px-2.5 py-1.5 shrink-0"
                      >
                        <i className="fa-solid fa-trash text-xs"></i>
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      <style>{`
        @media print {
          .tfoot-print td { color: #000 !important; background-color: #f8fafc !important; border-top: 2px solid #000 !important; }
          tr { break-inside: avoid; }
          .card { border: none !important; box-shadow: none !important; border-radius: 0 !important; }
          table { width: 100% !important; min-width: auto !important; border-collapse: collapse !important; }
        }
      `}</style>

      {showReopenModal && typeof document !== 'undefined' && createPortal(
        <div
          dir={isRtl ? 'rtl' : 'ltr'}
          className="fixed inset-0 bg-slate-950/45 backdrop-blur-[2px] z-[210] flex items-center justify-center p-3 sm:p-6 no-print animate-backdropIn"
          style={{
            paddingTop: 'max(0.75rem, env(safe-area-inset-top))',
            paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))',
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && !isFinalizing) setShowReopenModal(false);
          }}
        >
          <form onSubmit={confirmReopenPeriod} className="bg-white rounded-2xl shadow-2xl border border-slate-200/80 max-w-md w-full max-h-[calc(100dvh-1.5rem)] sm:max-h-[min(90dvh,calc(100dvh-3rem))] overflow-hidden flex flex-col animate-scaleIn">
            <div className="p-4 sm:p-6 space-y-4 overflow-y-auto overscroll-contain flex-1 min-h-0">
              <h3 className="text-base sm:text-lg font-semibold text-slate-900">
                {isRtl ? `إعادة فتح الفترة ${activePeriod.periodKey}` : `Reopen Period ${activePeriod.periodKey}`}
              </h3>
              <p className="text-xs text-slate-500">
                {isRtl
                  ? 'أدخل سبب إعادة فتح فترة الرواتب المعتمدة. سيتم تسجيل العملية واسم المستخدم في سجل التدقيق.'
                  : 'Enter a written reason for reopening this finalized payroll period. This action is audited on the server.'}
              </p>
              <textarea
                required
                minLength={3}
                rows={3}
                value={reopenReason}
                onChange={e => setReopenReason(e.target.value)}
                placeholder={isRtl ? 'مثال: تصحيح إجازة معتمدة متأخرة' : 'e.g. Late approved leave correction'}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:ring-2 focus:ring-brand/25"
              />
            </div>
            <div className="px-4 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-4 bg-slate-50 border-t border-slate-100 grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setShowReopenModal(false)}
                className="h-11 sm:h-10 sm:px-4 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-600"
              >
                {t('cancel')}
              </button>
              <button
                type="submit"
                disabled={isFinalizing}
                className="h-11 sm:h-10 sm:px-4 rounded-xl bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 disabled:opacity-50"
              >
                {isFinalizing ? '...' : (isRtl ? 'تأكيد إعادة الفتح' : 'Confirm Reopen')}
              </button>
            </div>
          </form>
        </div>,
        document.body
      )}

      {otModalUserId && typeof document !== 'undefined' && createPortal(
        <div
          dir={isRtl ? 'rtl' : 'ltr'}
          className="fixed inset-0 bg-slate-950/45 backdrop-blur-[2px] z-[210] flex items-center justify-center p-3 sm:p-6 no-print animate-backdropIn"
          style={{
            paddingTop: 'max(0.75rem, env(safe-area-inset-top))',
            paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))',
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setOtModalUserId(null);
          }}
        >
          <form onSubmit={handleSaveOtAdjustment} className="bg-white rounded-2xl shadow-2xl border border-slate-200/80 max-w-md w-full max-h-[calc(100dvh-1.5rem)] sm:max-h-[min(90dvh,calc(100dvh-3rem))] overflow-hidden flex flex-col animate-scaleIn">
            <div className="p-4 sm:p-6 space-y-4 overflow-y-auto overscroll-contain flex-1 min-h-0">
              <h3 className="text-base sm:text-lg font-semibold text-slate-900">
                {isRtl ? 'تعديل ساعات عمل إضافي معتمد' : 'Authorized Extra OT Adjustment'}
              </h3>
              <p className="text-xs text-slate-500">
                {isRtl
                  ? 'تُستخدم هذه الخانة فقط لاعتماد ساعات إضافية تتجاوز الساعات المسجلة بالحضور مع ذكر السبب.'
                  : 'Use this only for separately authorized overtime hours beyond recorded attendance. A written reason is required.'}
              </p>
              <div>
                <label className="block text-2xs font-semibold text-slate-500 mb-1">
                  {isRtl ? 'ساعات التعديل الإضافي' : 'Extra Overtime Hours'}
                </label>
                <input
                  type="number"
                  step="0.5"
                  min={0}
                  value={otAdjHoursInput}
                  onChange={e => setOtAdjHoursInput(e.target.value)}
                  className="w-full h-11 sm:h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-medium outline-none focus:ring-2 focus:ring-brand/25"
                  placeholder="0"
                />
              </div>
              <div>
                <label className="block text-2xs font-semibold text-slate-500 mb-1">
                  {isRtl ? 'سبب الاعتماد (مطلوب)' : 'Authorization Reason (required)'}
                </label>
                <textarea
                  rows={3}
                  value={otAdjReasonInput}
                  onChange={e => setOtAdjReasonInput(e.target.value)}
                  placeholder={isRtl ? 'مثال: استدعاء طارئ معتمد من المدير' : 'e.g. Emergency call-in approved by manager'}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:ring-2 focus:ring-brand/25"
                />
              </div>
            </div>
            <div className="px-4 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-4 bg-slate-50 border-t border-slate-100 grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setOtModalUserId(null)}
                className="h-11 sm:h-10 sm:px-4 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-600"
              >
                {t('cancel')}
              </button>
              <button
                type="submit"
                className="h-11 sm:h-10 sm:px-4 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover"
              >
                {isRtl ? 'حفظ التعديل' : 'Save Adjustment'}
              </button>
            </div>
          </form>
        </div>,
        document.body
      )}

      {editingUser && (
        <UserEditModal
          user={editingUser}
          onClose={() => setEditingUser(null)}
          onSave={loadBaseData}
        />
      )}
    </div>
  );
};

export default AdminReports;