import type { PayrollEmployeeResult, PayrollPeriodSnapshot, Payslip } from '../types';

/** One person's payslip, copied from a finalized payroll month. Nothing is recalculated. */
export function payslipFrom(
  e: PayrollEmployeeResult,
  snapshot: Pick<PayrollPeriodSnapshot, 'periodKey' | 'period' | 'policySnapshot'>,
  company: { id: string; name: string }
): Payslip {
  return {
    id: `${company.id}_${snapshot.periodKey}_${e.userId}`,
    companyId: company.id, companyName: company.name,
    userId: e.userId, name: e.name, employeeId: e.employeeId, department: e.department,
    periodKey: snapshot.periodKey, startDate: snapshot.period.startDate, endDate: snapshot.period.endDate,
    currency: snapshot.policySnapshot.currency,
    basicSalary: e.basicSalary, housingAllowance: e.housingAllowance, otherAllowances: e.otherAllowances, grossSalary: e.grossSalary,
    // Payroll stores this as an amount taken off
    prorationAdjustment: e.prorationAdjustment,
    // Already includes holiday overtime
    overtimePay: e.overtimePay,
    additionalEarnings: e.additionalEarnings, reimbursements: e.reimbursements,
    attendanceDeduction: e.attendanceDeductionTotal, fixedDeductions: e.fixedDeductions, otherDeductions: e.otherDeductions,
    netPayable: e.netPayable, daysWorked: e.daysWorked, absentDays: e.totalChargedAbsentDays,
    paidLeaveDays: e.paidLeaveDays, unpaidLeaveDays: e.unpaidLeaveDays,
    workedHours: e.netWorkedHours, overtimeHours: e.totalPayableOvertimeHours,
  };
}

type Line = { en: string; ar: string; amount: number };

/** The lines shown on the payslip. Together they always add up to the net pay. */
export function payslipLines(s: Payslip): { pay: Line[]; off: Line[] } {
  const parts = (s.basicSalary || 0) + (s.housingAllowance || 0) + (s.otherAllowances || 0);
  // Show the split only when it really matches the salary payroll used
  const split = s.basicSalary > 0 && Math.abs(parts - s.grossSalary) < 0.01;
  const pay: Line[] = split
    ? [
        { en: 'Basic salary', ar: 'الراتب الأساسي', amount: s.basicSalary },
        { en: 'Housing', ar: 'بدل السكن', amount: s.housingAllowance },
        { en: 'Other allowances', ar: 'بدلات أخرى', amount: s.otherAllowances },
      ]
    : [{ en: 'Monthly salary', ar: 'الراتب الشهري', amount: s.grossSalary }];
  pay.push(
    { en: 'Overtime', ar: 'العمل الإضافي', amount: s.overtimePay },
    { en: 'Extra pay', ar: 'مبالغ إضافية', amount: s.additionalEarnings },
    { en: 'Money back for expenses', ar: 'تعويض المصروفات', amount: s.reimbursements }
  );
  const off: Line[] = [
    { en: 'Part of the month not worked here', ar: 'جزء من الشهر خارج فترة العمل', amount: s.prorationAdjustment },
    { en: 'Absence, short hours and unpaid leave', ar: 'الغياب ونقص الساعات والإجازة بدون راتب', amount: s.attendanceDeduction },
    { en: 'Fixed deductions', ar: 'استقطاعات ثابتة', amount: s.fixedDeductions },
    { en: 'Other deductions', ar: 'استقطاعات أخرى', amount: s.otherDeductions },
  ];
  return { pay: pay.filter((l, i) => i === 0 || l.amount), off: off.filter((l) => l.amount) };
}
