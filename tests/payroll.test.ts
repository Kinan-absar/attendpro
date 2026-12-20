import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AttendanceRecord, Holiday, PayrollPolicy, ShiftSchedule, User } from '../types.js';
import {
  buildAbsarLegacyPayrollPolicy,
  buildPayrollAdjustmentDocId,
  classifyLegacyStandardHours,
  getDefaultPayrollPolicy,
  getFallbackPayrollPolicyForCompany,
  getPayrollPeriodByKey,
  getPayrollPeriodForDate,
  monthNameToPeriodKey,
  resolveEffectivePolicyForPeriod,
  zonedLocalToUtcMs,
} from '../utils/payrollPeriod.js';
import {
  calculatePayroll,
  formatPayrollCsv,
  getShiftDailyHours,
  previewPayrollExample,
} from '../utils/payrollEngine.js';

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: overrides.id || 'u1',
    email: overrides.email || 'u1@example.com',
    name: overrides.name || 'Employee One',
    employeeId: overrides.employeeId || 'EMP-001',
    department: overrides.department || 'Operations',
    role: overrides.role || 'employee',
    companyId: overrides.companyId || 'ACME',
    grossSalary: overrides.grossSalary ?? 6000,
    basicSalary: overrides.basicSalary ?? 4000,
    housingAllowance: overrides.housingAllowance ?? 1500,
    otherAllowances: overrides.otherAllowances ?? 500,
    fixedDeductions: overrides.fixedDeductions ?? 0,
    ...overrides,
  };
}

function makeShift(overrides: Partial<ShiftSchedule> = {}): ShiftSchedule {
  return {
    id: overrides.id || 's1',
    name: overrides.name || 'Standard Day',
    startTime: overrides.startTime || '09:00',
    endTime: overrides.endTime || '17:00',
    workingDays: overrides.workingDays || ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    assignedUserIds: overrides.assignedUserIds || ['u1'],
    unpaidBreakMinutes: overrides.unpaidBreakMinutes ?? 0,
    paidBreakMinutes: overrides.paidBreakMinutes ?? 0,
    crossesMidnight: overrides.crossesMidnight ?? false,
    ...overrides,
  };
}

function makeLog(
  id: string,
  userId: string,
  startIsoLocal: string,
  endIsoLocal: string | null,
  tz: string,
  extra: Partial<AttendanceRecord> = {}
): AttendanceRecord {
  const [sDate, sTime] = startIsoLocal.split('T');
  const [sy, sm, sd] = sDate.split('-').map(Number);
  const [sh, smin] = sTime.split(':').map(Number);
  const checkIn = new Date(zonedLocalToUtcMs(sy, sm, sd, sh, smin, 0, tz));

  let checkOut: Date | undefined;
  if (endIsoLocal) {
    const [eDate, eTime] = endIsoLocal.split('T');
    const [ey, em, ed] = eDate.split('-').map(Number);
    const [eh, emin] = eTime.split(':').map(Number);
    checkOut = new Date(zonedLocalToUtcMs(ey, em, ed, eh, emin, 0, tz));
  }

  return {
    id,
    userId,
    userName: extra.userName || 'Employee One',
    checkIn,
    checkOut,
    duration: checkOut ? (checkOut.getTime() - checkIn.getTime()) / 60000 : 0,
    projectId: extra.projectId || 'p1',
    needsReview: extra.needsReview || false,
  };
}

// 1. Calendar month payroll cycle
test('1. Calendar month cycle resolves 1st through last day accurately', () => {
  const policy = getDefaultPayrollPolicy('ACME');
  const p = getPayrollPeriodByKey('2026-04', policy);
  assert.equal(p.startDate, '2026-04-01');
  assert.equal(p.endDate, '2026-04-30');
  assert.equal(p.calendarDays, 30);
  assert.equal(p.cycleType, 'calendar_month');
  assert.equal(policy.isConfigured, false);
});

// 2. Custom 26-25 cycle
test('2. Custom 26-25 cycle resolves previous month 26th to current month 25th', () => {
  const absar = buildAbsarLegacyPayrollPolicy('ABSAR');
  const p = getPayrollPeriodByKey('2026-05', absar);
  assert.equal(p.startDate, '2026-04-26');
  assert.equal(p.endDate, '2026-05-25');
  assert.equal(p.calendarDays, 30);
  assert.equal(getPayrollPeriodForDate('2026-04-26', absar).periodKey, '2026-05');
  assert.equal(getPayrollPeriodForDate('2026-04-25', absar).periodKey, '2026-04');
});

// 3. February, leap years, short-month cutoff rules, and Dec->Jan year transition
test('3. February, leap year, cutoff 31 clamping/rollover, and year transitions', () => {
  const cal = getDefaultPayrollPolicy('ACME');
  assert.equal(getPayrollPeriodByKey('2026-02', cal).endDate, '2026-02-28');
  assert.equal(getPayrollPeriodByKey('2024-02', cal).endDate, '2024-02-29');

  const absar = buildAbsarLegacyPayrollPolicy('ABSAR');
  const jan = getPayrollPeriodByKey('2026-01', absar);
  assert.equal(jan.startDate, '2025-12-26');
  assert.equal(jan.endDate, '2026-01-25');

  const clampPolicy = { ...cal, cycleType: 'custom_cutoff' as const, cutoffStartDay: 31, shortMonthRule: 'clamp_last_day' as const };
  const marClamp = getPayrollPeriodByKey('2026-03', clampPolicy);
  assert.equal(marClamp.startDate, '2026-02-28');
  assert.equal(marClamp.endDate, '2026-03-30');

  const rollPolicy = { ...clampPolicy, shortMonthRule: 'rollover_next_month' as const };
  const marRoll = getPayrollPeriodByKey('2026-03', rollPolicy);
  assert.equal(marRoll.startDate, '2026-03-03');
  assert.equal(marRoll.endDate, '2026-03-30');
});

// 4. Company timezone boundary handling
test('4. Timezone boundary places late UTC check-in in next Asia/Riyadh period', () => {
  const absar = buildAbsarLegacyPayrollPolicy('ABSAR');
  // 2026-11-25 22:00 UTC === 2026-11-26 01:00 Asia/Riyadh (UTC+3) -> belongs to 2026-12 cycle!
  const utcDate = new Date('2026-11-25T22:00:00Z');
  assert.equal(getPayrollPeriodForDate(utcDate, absar).periodKey, '2026-12');
  // In UTC, it is still 2026-11-25 -> belongs to 2026-11 cycle!
  const utcPolicy = { ...absar, timezone: 'UTC' };
  assert.equal(getPayrollPeriodForDate(utcDate, utcPolicy).periodKey, '2026-11');
});

// 5. Shift-derived expected hours (including unpaid break & abbreviated weekdays)
test('5. Shift-derived hours exclude unpaid breaks and recognize abbreviated weekdays', () => {
  const policy: PayrollPolicy = {
    ...getDefaultPayrollPolicy('ACME'),
    isConfigured: true,
    deductionsEnabled: true,
    requiredHoursMode: 'shift_based',
    dailyRateBasis: 'scheduled_working_days',
    hourlyRateBasis: 'scheduled_period_hours',
  };
  const shift = makeShift({
    startTime: '09:00',
    endTime: '18:00',
    unpaidBreakMinutes: 60,
    workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
  });
  assert.equal(getShiftDailyHours(shift, policy), 8);

  const period = getPayrollPeriodByKey('2026-06', policy); // June 2026 has 22 weekdays (Mon-Fri)
  const res = calculatePayroll({
    companyId: 'ACME',
    period,
    policy,
    users: [makeUser()],
    attendanceRecords: [makeLog('a1', 'u1', '2026-06-01T09:00', '2026-06-01T18:00', 'UTC')],
    shifts: [shift],
    holidays: [],
    referenceNow: new Date('2026-07-01T00:00:00Z'),
  });
  const emp = res.employees[0];
  assert.equal(emp.scheduledWorkDays, 22);
  assert.equal(emp.scheduledHours, 176); // 22 * 8h net of unpaid break
  assert.equal(emp.netWorkedHours, 8);
  assert.equal(emp.unpaidBreakHoursDeducted, 1);
  assert.equal(emp.hourlyRateDivisor, 176);
});

// 6. Fixed 240-hour monthly basis
test('6. Fixed 240-hour monthly divisor computes 6000 / 240 = 25.00 hourly rate', () => {
  const absar = buildAbsarLegacyPayrollPolicy('ABSAR');
  const preview = previewPayrollExample(absar, { monthlyGross: 6000, monthlyBasic: 4000 });
  assert.equal(preview.hourlyRateDivisor, 240);
  assert.equal(preview.grossHourlyRate, 25);
  assert.equal(preview.dailyRateDivisor, 30);
  assert.equal(preview.dailyRate, 200);
});

// 7. Employee-level overrides & legacy standardHours classification
test('7. Employee contractualMonthlyHours overrides company policy without reinterpreting legacy standardHours', () => {
  const policy: PayrollPolicy = {
    ...getDefaultPayrollPolicy('ACME'),
    isConfigured: true,
    requiredHoursMode: 'fixed_monthly',
    fixedMonthlyRequiredHours: 200,
    hourlyRateBasis: 'scheduled_period_hours',
  };
  const user = makeUser({ contractualMonthlyHours: 160, standardHours: 8 });
  const period = getPayrollPeriodByKey('2026-06', policy);
  const res = calculatePayroll({
    companyId: 'ACME',
    period,
    policy,
    users: [user],
    attendanceRecords: [],
    shifts: [],
    holidays: [],
    referenceNow: new Date('2026-07-01T00:00:00Z'),
  });
  assert.equal(res.employees[0].scheduleSource, 'employee_override');
  assert.equal(res.employees[0].scheduledHours, 160);
  assert.equal(classifyLegacyStandardHours(8), 'ambiguous');
  assert.equal(classifyLegacyStandardHours(240), 'monthly');
  assert.equal(classifyLegacyStandardHours(8, 'daily'), 'daily');
});

// 8. Actual basic salary vs allowances (NEVER gross / 1.35!)
test('8. Missing actual basicSalary blocks Saudi OT formula and emits warning (never gross / 1.35)', () => {
  const absar = buildAbsarLegacyPayrollPolicy('ABSAR');
  const user = makeUser({ grossSalary: 6000, basicSalary: 0, disableOvertime: false });
  const period = getPayrollPeriodByKey('2026-05', absar);
  const res = calculatePayroll({
    companyId: 'ABSAR',
    period,
    policy: absar,
    users: [user],
    attendanceRecords: [
      makeLog('a1', 'u1', '2026-05-01T00:00', '2026-05-01T10:00', 'Asia/Riyadh'),
    ],
    shifts: [],
    holidays: [],
    referenceNow: new Date('2026-06-01T00:00:00Z'),
  });
  const emp = res.employees[0];
  assert.equal(emp.basicSalary, 0);
  assert.equal(emp.basicSalaryProvided, false);
  assert.equal(emp.hasMissingBasicForFormula, true);
  assert.equal(emp.overtimePay, 0);
  assert.ok(emp.warnings.some(w => w.code === 'MISSING_BASIC_SALARY'));
});

// 9. Full-day absence with NO double deduction
test('9. Full-day absence is deducted once by day and NEVER also triggers hourly shortfall', () => {
  const policy: PayrollPolicy = {
    ...getDefaultPayrollPolicy('ACME'),
    isConfigured: true,
    deductionsEnabled: true,
    absenceDeductionMode: 'day_plus_late_hours',
    dailyRateBasis: 'fixed_30',
    hourlyRateBasis: 'fixed_monthly_hours',
    fixedMonthlyHoursDivisor: 240,
  };
  const shift = makeShift({ startTime: '09:00', endTime: '17:00', workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] });
  const period = getPayrollPeriodByKey('2026-06', policy);
  // Worked 1 day (June 1) for full 8h; missed remaining 21 weekdays
  const res = calculatePayroll({
    companyId: 'ACME',
    period,
    policy,
    users: [makeUser({ grossSalary: 6000, basicSalary: 4000 })],
    attendanceRecords: [makeLog('a1', 'u1', '2026-06-01T09:00', '2026-06-01T17:00', 'UTC')],
    shifts: [shift],
    holidays: [],
    referenceNow: new Date('2026-07-01T00:00:00Z'),
  });
  const emp = res.employees[0];
  assert.equal(emp.unauthorizedAbsentDays, 21);
  assert.equal(emp.shortHoursDeduction, 0); // NO double deduction!
  assert.equal(emp.absenceDeduction, 4200); // 21 * (6000/30)
});

// 10. Partial-day / late hours deduction with grace period
test('10. Partial-day short hours respect grace period and deduct only attended-day shortfall', () => {
  const policy: PayrollPolicy = {
    ...getDefaultPayrollPolicy('ACME'),
    isConfigured: true,
    deductionsEnabled: true,
    absenceDeductionMode: 'day_plus_late_hours',
    graceLateMinutes: 15,
    dailyRateBasis: 'fixed_30',
    hourlyRateBasis: 'fixed_monthly_hours',
    fixedMonthlyHoursDivisor: 240,
  };
  const shift = makeShift({ startTime: '09:00', endTime: '17:00' });
  const period = getPayrollPeriodByKey('2026-06', policy);
  const res = calculatePayroll({
    companyId: 'ACME',
    period,
    policy,
    users: [makeUser({ grossSalary: 6000, basicSalary: 4000 })],
    attendanceRecords: [
      makeLog('a1', 'u1', '2026-06-01T09:10', '2026-06-01T17:00', 'UTC'), // 10 min late -> within 15m grace
      makeLog('a2', 'u1', '2026-06-02T11:00', '2026-06-02T17:00', 'UTC'), // 2h short -> deduct 2 * 25 = 50
    ],
    shifts: [shift],
    holidays: [],
    referenceNow: new Date('2026-06-02T23:00:00Z'),
  });
  const emp = res.employees[0];
  assert.equal(emp.shortHours, 2);
  assert.equal(emp.shortHoursDeduction, 50);
  assert.equal(emp.absenceDeduction, 0);
});

// 11. Approved paid leave & public holidays excluded from absence
test('11. Approved paid leave and public holidays never generate absence deductions', () => {
  const policy: PayrollPolicy = {
    ...getDefaultPayrollPolicy('ACME'),
    isConfigured: true,
    deductionsEnabled: true,
    dailyRateBasis: 'fixed_30',
  };
  const shift = makeShift();
  const holidays: Holiday[] = [{ id: 'h1', name: 'Public Holiday', date: '2026-06-01' }];
  const period = getPayrollPeriodByKey('2026-06', policy);
  const res = calculatePayroll({
    companyId: 'ACME',
    period,
    policy,
    users: [makeUser({ grossSalary: 6000, basicSalary: 4000 })],
    attendanceRecords: [],
    shifts: [shift],
    holidays,
    approvedLeaves: [{ userId: 'u1', startDate: '2026-06-02', endDate: '2026-06-05', isPaid: true }],
    referenceNow: new Date('2026-06-05T23:00:00Z'),
  });
  const emp = res.employees[0];
  assert.equal(emp.holidayDays, 1);
  assert.equal(emp.paidLeaveDays, 4);
  assert.equal(emp.unauthorizedAbsentDays, 0);
  assert.equal(emp.absenceDeduction, 0);
});

// 12. Zero attendance with missing schedule or unconfigured policy -> ZERO fictitious 30-day absence
test('12. Zero attendance never creates fictitious 30-day absence when unconfigured or unscheduled', () => {
  const unconfigured = getDefaultPayrollPolicy('NEWCO');
  const period = getPayrollPeriodByKey('2026-06', unconfigured);
  const res1 = calculatePayroll({
    companyId: 'NEWCO',
    period,
    policy: unconfigured,
    users: [makeUser({ companyId: 'NEWCO' })],
    attendanceRecords: [],
    shifts: [],
    holidays: [],
    referenceNow: new Date('2026-07-01T00:00:00Z'),
  });
  assert.equal(res1.employees[0].unauthorizedAbsentDays, 0);
  assert.equal(res1.employees[0].absenceDeduction, 0);

  const configuredNoShift: PayrollPolicy = {
    ...unconfigured,
    isConfigured: true,
    deductionsEnabled: true,
    requiredHoursMode: 'shift_based',
  };
  const res2 = calculatePayroll({
    companyId: 'NEWCO',
    period,
    policy: configuredNoShift,
    users: [makeUser({ companyId: 'NEWCO' })],
    attendanceRecords: [],
    shifts: [],
    holidays: [],
    referenceNow: new Date('2026-07-01T00:00:00Z'),
  });
  assert.equal(res2.employees[0].unauthorizedAbsentDays, 0);
  assert.ok(res2.employees[0].warnings.some(w => w.code === 'MISSING_SCHEDULE'));
});

// 13. Missing check-out flagged for review, NOT charged as unpaid absence
test('13. Incomplete attendance (missing check-out) flags review instead of charging absence', () => {
  const policy: PayrollPolicy = {
    ...getDefaultPayrollPolicy('ACME'),
    isConfigured: true,
    deductionsEnabled: true,
    dailyRateBasis: 'fixed_30',
  };
  const period = getPayrollPeriodByKey('2026-06', policy);
  const res = calculatePayroll({
    companyId: 'ACME',
    period,
    policy,
    users: [makeUser()],
    attendanceRecords: [makeLog('a1', 'u1', '2026-06-01T09:00', null, 'UTC')],
    shifts: [makeShift()],
    holidays: [],
    referenceNow: new Date('2026-06-01T23:00:00Z'),
  });
  const emp = res.employees[0];
  assert.equal(emp.incompleteShiftCount, 1);
  assert.equal(emp.unauthorizedAbsentDays, 0);
  assert.equal(emp.absenceDeduction, 0);
  assert.ok(emp.warnings.some(w => w.code === 'MISSING_CHECKOUT'));
});

// 14. Overtime thresholds, approval gate, and Saudi vs generic multiplier formulas
test('14. Overtime respects approval gate, generic 1.5x, and Saudi gross + 50% basic formula', () => {
  const basePolicy: PayrollPolicy = {
    ...getDefaultPayrollPolicy('ACME'),
    isConfigured: true,
    overtimeEnabled: true,
    overtimeThresholdMode: 'daily',
    overtimeDailyThresholdHours: 8,
    overtimeFormula: 'gross_multiplier',
    overtimeMultiplier: 1.5,
    overtimeRequiresApproval: true,
    hourlyRateBasis: 'fixed_monthly_hours',
    fixedMonthlyHoursDivisor: 240,
  };
  const period = getPayrollPeriodByKey('2026-06', basePolicy);
  const logs = [makeLog('a1', 'u1', '2026-06-01T09:00', '2026-06-01T19:00', 'UTC')]; // 10h -> 2h OT

  // Unapproved OT -> 0 paid + warning
  const resUnapproved = calculatePayroll({
    companyId: 'ACME',
    period,
    policy: basePolicy,
    users: [makeUser({ grossSalary: 6000, basicSalary: 4000 })],
    attendanceRecords: logs,
    shifts: [makeShift()],
    holidays: [],
    referenceNow: new Date('2026-06-01T23:00:00Z'),
  });
  assert.equal(resUnapproved.employees[0].rawOvertimeHours, 2);
  assert.equal(resUnapproved.employees[0].approvedOvertimeHours, 0);
  assert.equal(resUnapproved.employees[0].overtimePay, 0);
  assert.ok(resUnapproved.employees[0].warnings.some(w => w.code === 'OVERTIME_PENDING_APPROVAL'));

  // Approved OT -> 2h * (25 * 1.5) = 75
  const resApproved = calculatePayroll({
    companyId: 'ACME',
    period,
    policy: basePolicy,
    users: [makeUser({ grossSalary: 6000, basicSalary: 4000 })],
    attendanceRecords: logs,
    shifts: [makeShift()],
    holidays: [],
    adjustmentsByUserId: { u1: { otherDeductions: 0, reimbursements: 0, absentDays: 0, approvedOvertimeHours: 2 } },
    referenceNow: new Date('2026-06-01T23:00:00Z'),
  });
  assert.equal(resApproved.employees[0].overtimeHourlyRate, 37.5);
  assert.equal(resApproved.employees[0].overtimePay, 75);

  // Saudi formula: grossHourly (25) + 0.5 * basicHourly (16.6667) = 33.33
  const saudi = previewPayrollExample(buildAbsarLegacyPayrollPolicy('ABSAR'), {
    monthlyGross: 6000,
    monthlyBasic: 4000,
    overtimeHours: 3,
  });
  assert.equal(saudi.overtimeHourlyRate, 33.33);
  assert.equal(saudi.sampleOvertimePay, 100);
});

// 15. Mid-period hire and termination proration
test('15. Mid-period joiningDate and leavingDate prorate salary and limit active days', () => {
  const policy: PayrollPolicy = {
    ...getDefaultPayrollPolicy('ACME'),
    isConfigured: true,
    prorateNewHiresAndLeavers: true,
    deductionsEnabled: false,
  };
  const period = getPayrollPeriodByKey('2026-06', policy); // 30 days
  const user = makeUser({ grossSalary: 6000, joiningDate: '2026-06-16' }); // 15/30 days active
  const res = calculatePayroll({
    companyId: 'ACME',
    period,
    policy,
    users: [user],
    attendanceRecords: [],
    shifts: [makeShift()],
    holidays: [],
    referenceNow: new Date('2026-07-01T00:00:00Z'),
  });
  const emp = res.employees[0];
  assert.equal(emp.isProrated, true);
  assert.equal(emp.employmentActiveDays, 15);
  assert.equal(emp.prorationAdjustment, 3000);
  assert.equal(emp.netPayable, 3000);
});

// 16. Overnight shift crossing midnight AND period boundary
test('16. Overnight shift crossing period boundary splits hours accurately in company timezone', () => {
  const policy: PayrollPolicy = {
    ...getDefaultPayrollPolicy('ACME'),
    isConfigured: true,
    timezone: 'UTC',
  };
  const period = getPayrollPeriodByKey('2026-06', policy); // 2026-06-01 .. 2026-06-30
  // Shift starts 2026-05-31 22:00 UTC and ends 2026-06-01 06:00 UTC -> 6 hours inside June!
  const log = makeLog('n1', 'u1', '2026-05-31T22:00', '2026-06-01T06:00', 'UTC');
  const res = calculatePayroll({
    companyId: 'ACME',
    period,
    policy,
    users: [makeUser()],
    attendanceRecords: [log],
    shifts: [makeShift()],
    holidays: [],
    referenceNow: new Date('2026-07-01T00:00:00Z'),
  });
  assert.equal(res.employees[0].netWorkedHours, 6);
});

// 17. On-screen & CSV export consistency + duplicate employee names safety
test('17. CSV export matches engine totals 100% and aggregates strictly by UID (not name)', () => {
  const policy = buildAbsarLegacyPayrollPolicy('ABSAR');
  const period = getPayrollPeriodByKey('2026-06', policy);
  const u1 = makeUser({
    id: 'uid-1',
    name: 'Duplicate Name',
    grossSalary: 6000,
    basicSalary: 4000,
    housingAllowance: 1500,
    otherAllowances: 500,
    fixedDeductions: 200,
  });
  const u2 = makeUser({
    id: 'uid-2',
    name: 'Duplicate Name',
    grossSalary: 5000,
    basicSalary: 3500,
    housingAllowance: 1000,
    otherAllowances: 500,
  });
  const res = calculatePayroll({
    companyId: 'ABSAR',
    period,
    policy,
    users: [u1, u2],
    attendanceRecords: [makeLog('a1', 'uid-1', '2026-06-01T09:00', '2026-06-01T17:00', 'Asia/Riyadh')],
    shifts: [],
    holidays: [],
    referenceNow: new Date('2026-06-01T23:00:00Z'),
  });
  assert.equal(res.employees[0].netWorkedHours, 8);
  assert.equal(res.employees[1].netWorkedHours, 0);

  const csv = formatPayrollCsv(res);
  assert.ok(csv.includes(res.totals.totalNetPayable.toFixed(2)));
  assert.ok(csv.includes('200.00')); // fixedDeductions included!
});

// 18. Historical effective-dated policy preservation
test('18. Historical periods resolve the policy version effective at period end date', () => {
  const v1 = getDefaultPayrollPolicy('ACME', { effectiveFrom: '2026-01-01', currency: 'USD' });
  const v2 = { ...v1, version: 2, effectiveFrom: '2026-07-01', currency: 'EUR' };
  const versions = [
    { id: 'ACME_v1', companyId: 'ACME', version: 1, effectiveFrom: '2026-01-01', policy: v1, changedByUid: 'admin', changedByName: 'Admin', createdAt: '2026-01-01T00:00:00Z' },
    { id: 'ACME_v2', companyId: 'ACME', version: 2, effectiveFrom: '2026-07-01', policy: v2, changedByUid: 'admin', changedByName: 'Admin', createdAt: '2026-07-01T00:00:00Z' },
  ];
  assert.equal(resolveEffectivePolicyForPeriod(versions, v2, '2026-06-30').currency, 'USD');
  assert.equal(resolveEffectivePolicyForPeriod(versions, v2, '2026-07-31').currency, 'EUR');
});

// 19. Multi-company isolation & safe adjustment IDs
test('19. Adjustment document IDs are isolated by companyId, periodKey, and userId', () => {
  const idA = buildPayrollAdjustmentDocId('comp-a', '2026-12', 'user1');
  const idB = buildPayrollAdjustmentDocId('comp-b', '2026-12', 'user1');
  assert.notEqual(idA, idB);
  assert.equal(idA, 'COMP-A_2026-12_user1');
  assert.equal(monthNameToPeriodKey(2026, 'December'), '2026-12');
});

// 20. ABSAR preservation & firestore.rules parity with dataService recommended rules
test('20. ABSAR defaults stay 26-25/240h/SAR while new companies default to Calendar Month/USD', () => {
  const absar = getFallbackPayrollPolicyForCompany('ABSAR');
  assert.equal(absar.cycleType, 'custom_cutoff');
  assert.equal(absar.cutoffStartDay, 26);
  assert.equal(absar.fixedMonthlyHoursDivisor, 240);
  assert.equal(absar.currency, 'SAR');
  assert.equal(absar.wpsMudadEnabled, undefined);

  const newCo = getFallbackPayrollPolicyForCompany('TFCO-NEW');
  assert.equal(newCo.cycleType, 'calendar_month');
  assert.equal(newCo.fixedMonthlyHoursDivisor, null);
  assert.equal(newCo.wpsMudadEnabled, undefined);
  assert.equal(newCo.isConfigured, false);

  // Verify firestore.rules contains all new payroll collections & matches dataService.ts
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const dsText = fs.readFileSync(path.resolve(process.cwd(), 'services/dataService.ts'), 'utf8');
  for (const coll of ['payroll_policies', 'payroll_policy_versions', 'payroll_periods', 'payroll_audit_logs']) {
    assert.ok(rulesText.includes(`match /${coll}/`), `firestore.rules missing ${coll}`);
    assert.ok(dsText.includes(`match /${coll}/`), `dataService recommended rules missing ${coll}`);
  }
});

// ── Regression Tests for 7 Payroll Integrity Bugs (written BEFORE fixes) ────

// 21. Employees outside selected employment period must receive 0 payable
test('21. [REGRESSION] Employees joining after period end or leaving before period start receive 0 payable', () => {
  const policy: PayrollPolicy = {
    ...getDefaultPayrollPolicy('ACME'),
    isConfigured: true,
    prorateNewHiresAndLeavers: true,
    deductionsEnabled: true,
  };
  const period = getPayrollPeriodByKey('2026-06', policy); // 2026-06-01 .. 2026-06-30
  const futureHire = makeUser({ id: 'future', joiningDate: '2026-07-05', grossSalary: 6000, fixedDeductions: 200 });
  const formerEmp = makeUser({ id: 'former', leavingDate: '2026-05-20', grossSalary: 5000, fixedDeductions: 150 });
  const res = calculatePayroll({
    companyId: 'ACME',
    period,
    policy,
    users: [futureHire, formerEmp],
    attendanceRecords: [],
    shifts: [makeShift({ assignedUserIds: ['future', 'former'] })],
    holidays: [],
    adjustmentsByUserId: {
      future: { otherDeductions: 100, reimbursements: 0, absentDays: 0 },
      former: { otherDeductions: 50, reimbursements: 0, absentDays: 0 },
    },
    referenceNow: new Date('2026-07-10T00:00:00Z'),
  });
  for (const emp of res.employees) {
    assert.equal(emp.employmentActiveDays, 0);
    assert.equal(emp.grossSalary, 0);
    assert.equal(emp.grossPayable, 0);
    assert.equal(emp.totalDeductions, 0);
    assert.equal(emp.netPayable, 0);
    assert.ok(emp.warnings.some(w => w.code === 'OUTSIDE_EMPLOYMENT_PERIOD'));
  }
  assert.equal(res.totals.totalGrossSalary, 0);
  assert.equal(res.totals.totalNetPayable, 0);
});

// 22. Multiple attendance sessions on the same local day deduct unpaid break at most ONCE
test('22. [REGRESSION] Multiple attendance sessions on same day deduct unpaid break at most once per day', () => {
  const policy: PayrollPolicy = {
    ...getDefaultPayrollPolicy('ACME'),
    isConfigured: true,
    deductionsEnabled: true,
    requiredHoursMode: 'shift_based',
  };
  const shift = makeShift({
    startTime: '09:00',
    endTime: '18:00',
    unpaidBreakMinutes: 60, // 1 hour break max per local day
    workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
  });
  const period = getPayrollPeriodByKey('2026-06', policy);
  const logs = [
    makeLog('s1', 'u1', '2026-06-01T09:00', '2026-06-01T13:00', 'UTC'), // 4h
    makeLog('s2', 'u1', '2026-06-01T13:30', '2026-06-01T18:30', 'UTC'), // 5h (raw total 9h)
  ];
  const res = calculatePayroll({
    companyId: 'ACME',
    period,
    policy,
    users: [makeUser()],
    attendanceRecords: logs,
    shifts: [shift],
    holidays: [],
    referenceNow: new Date('2026-06-01T23:00:00Z'),
  });
  const emp = res.employees[0];
  assert.equal(emp.rawWorkedHours, 9);
  // 13:00-13:30 is already a 30m (0.5h) off-clock gap, so only the remaining 30m (0.5h) is deducted.
  assert.equal(emp.unpaidBreakHoursDeducted, 0.5);
  assert.equal(emp.netWorkedHours, 8.5);
});

// 23. Finalized payroll periods cannot be overwritten or edited without reopening
test('23. [REGRESSION] Finalized payroll periods are locked in firestore.rules, server transactions, and dataService', () => {
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const dsText = fs.readFileSync(path.resolve(process.cwd(), 'services/dataService.ts'), 'utf8');
  const routesText = fs.readFileSync(path.resolve(process.cwd(), 'server/payrollRoutes.ts'), 'utf8');

  // Rules must lock direct client writes on payroll_periods and finalized payroll_adjustments
  assert.ok(
    rulesText.includes('allow create, update, delete: if false;') && rulesText.includes('isPayrollPeriodFinalized('),
    'firestore.rules must block client payroll_periods writes and finalized adjustment edits'
  );
  assert.ok(
    dsText.includes('allow create, update, delete: if false;') && dsText.includes('isPayrollPeriodFinalized('),
    'dataService getRecommendedRules must match finalized guard'
  );

  // Client finalization delegates to server route; server route uses runTransaction atomically
  const finIdx = dsText.indexOf('async finalizePayrollPeriod(');
  const finSlice = dsText.slice(finIdx, finIdx + 1800);
  assert.ok(finSlice.includes('/api/payroll/periods/finalize'), 'finalizePayrollPeriod must call authoritative server route');
  assert.ok(routesText.includes('runTransaction('), 'server payroll routes must use runTransaction');
  assert.ok(routesText.includes("status === 'finalized'"), 'server payroll routes must reject already finalized period');

  const adjIdx = dsText.indexOf('async savePayrollAdjustmentForPeriod(');
  const adjSlice = dsText.slice(adjIdx, adjIdx + 2400);
  assert.ok(adjSlice.includes('runTransaction('), 'savePayrollAdjustmentForPeriod must use runTransaction');
});

// 24. Unconfigured company policy disables ALL automated monetary deductions, proration, and overtime
test('24. [REGRESSION] Unconfigured policy disables proration, fixed/other deductions, and overtime pay', () => {
  const unconfigured: PayrollPolicy = {
    ...getDefaultPayrollPolicy('NEWCO'),
    isConfigured: false,
    overtimeEnabled: true, // Even if a flag were true while unconfigured
    overtimeRequiresApproval: false,
    deductionsEnabled: true,
    prorateNewHiresAndLeavers: true,
  };
  const period = getPayrollPeriodByKey('2026-06', unconfigured);
  const user = makeUser({
    companyId: 'NEWCO',
    grossSalary: 6000,
    basicSalary: 4000,
    joiningDate: '2026-06-16',
    fixedDeductions: 300,
  });
  const res = calculatePayroll({
    companyId: 'NEWCO',
    period,
    policy: unconfigured,
    users: [user],
    attendanceRecords: [makeLog('a1', 'u1', '2026-06-16T08:00', '2026-06-16T20:00', 'UTC')], // 12h
    shifts: [makeShift({ assignedUserIds: ['u1'] })],
    holidays: [],
    approvedLeaves: [{ userId: 'u1', startDate: '2026-06-17', endDate: '2026-06-18', isPaid: false }],
    adjustmentsByUserId: { u1: { otherDeductions: 150, reimbursements: 0, absentDays: 2 } },
    referenceNow: new Date('2026-07-01T00:00:00Z'),
  });
  const emp = res.employees[0];
  assert.equal(emp.prorationAdjustment, 0);
  assert.equal(emp.absenceDeduction, 0);
  assert.equal(emp.shortHoursDeduction, 0);
  assert.equal(emp.unpaidLeaveDeduction, 0);
  assert.equal(emp.fixedDeductions, 0);
  assert.equal(emp.otherDeductions, 0);
  assert.equal(emp.totalDeductions, 0);
  assert.equal(emp.overtimeApplied, false);
  assert.equal(emp.overtimePay, 0);
  assert.equal(emp.netPayable, 6000);
});

// 25. Approved leave loading failures must NOT silently return []
test('25. [REGRESSION] getApprovedLeaveRequestsForCompany propagates errors instead of returning []', () => {
  const dsText = fs.readFileSync(path.resolve(process.cwd(), 'services/dataService.ts'), 'utf8');
  const idx = dsText.indexOf('async getApprovedLeaveRequestsForCompany(');
  assert.ok(idx > 0, 'getApprovedLeaveRequestsForCompany method must exist');
  const methodSlice = dsText.slice(idx, idx + 1500);
  assert.ok(
    !methodSlice.includes('catch {\n      return [];') && !methodSlice.includes('catch (e) {\n      return [];'),
    'getApprovedLeaveRequestsForCompany must not silently swallow errors into []'
  );
  const reportsText = fs.readFileSync(path.resolve(process.cwd(), 'components/AdminReports.tsx'), 'utf8');
  assert.ok(
    reportsText.includes('leaveLoadError'),
    'AdminReports must track leaveLoadError state to warn and block finalizing'
  );
});

// 26. Historical payroll periods resolve cycle boundaries using effective historical policy versions
test('26. [REGRESSION] Historical periods keep original cycle boundaries across policy cycle changes', async () => {
  const periodMod: any = await import('../utils/payrollPeriod.js');
  assert.equal(
    typeof periodMod.buildHistoricalPayrollPeriods,
    'function',
    'payrollPeriod.ts must export buildHistoricalPayrollPeriods'
  );
  const v1: PayrollPolicy = {
    ...getDefaultPayrollPolicy('ACME', { effectiveFrom: '2026-01-01', currency: 'USD', timezone: 'UTC' }),
    isConfigured: true,
    version: 1,
    cycleType: 'calendar_month',
    cutoffStartDay: 1,
  };
  const v2: PayrollPolicy = {
    ...v1,
    version: 2,
    effectiveFrom: '2026-07-01',
    cycleType: 'custom_cutoff',
    cutoffStartDay: 26,
  };
  const versions = [
    { id: 'ACME_v1', companyId: 'ACME', version: 1, effectiveFrom: '2026-01-01', policy: v1, changedByUid: 'a', changedByName: 'A', createdAt: '2026-01-01T00:00:00Z' },
    { id: 'ACME_v2', companyId: 'ACME', version: 2, effectiveFrom: '2026-07-01', policy: v2, changedByUid: 'a', changedByName: 'A', createdAt: '2026-07-01T00:00:00Z' },
  ];
  const periods = periodMod.buildHistoricalPayrollPeriods(versions, v2, 6, '2026-08-20');
  const byKey = Object.fromEntries(periods.map((p: any) => [p.periodKey, p]));
  // Historical June MUST stay calendar month (2026-06-01..2026-06-30), NOT shifted to 2026-05-26..2026-06-25!
  assert.equal(byKey['2026-06'].startDate, '2026-06-01');
  assert.equal(byKey['2026-06'].endDate, '2026-06-30');
  // August uses v2 custom cutoff (2026-07-26..2026-08-25)
  assert.equal(byKey['2026-08'].startDate, '2026-07-26');
  assert.equal(byKey['2026-08'].endDate, '2026-08-25');
  // Transition July starts right after June ended (2026-07-01) so zero days overlap!
  assert.equal(byKey['2026-07'].startDate, '2026-07-01');
  assert.equal(byKey['2026-07'].endDate, '2026-07-25');
});

// 27. by_hour mode must not double-deduct incomplete check-outs, holidays, rest days, or unpaid leave
test('27. [REGRESSION] by_hour mode excludes incomplete check-outs, holidays, rest days, and overlapping leave from deductions', () => {
  const policy: PayrollPolicy = {
    ...getDefaultPayrollPolicy('ACME'),
    isConfigured: true,
    deductionsEnabled: true,
    absenceDeductionMode: 'by_hour',
    dailyRateBasis: 'fixed_30',
    hourlyRateBasis: 'fixed_monthly_hours',
    fixedMonthlyHoursDivisor: 240,
    manualAbsentMode: 'additional',
  };
  const shift = makeShift({ startTime: '09:00', endTime: '17:00', workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] });
  const period = getPayrollPeriodByKey('2026-06', policy);
  // Week of 2026-06-01 (Mon) .. 2026-06-07 (Sun)
  // Mon 06-01: Worked 6h (2h short on worked day)
  // Tue 06-02: Missing check-out (incomplete -> MUST NOT charge 8h!)
  // Wed 06-03: Approved unpaid leave (charged once as 1 * dailyRate = 200, NOT also 8h!)
  // Thu 06-04: Public holiday (0h -> MUST NOT charge!)
  // Fri 06-05: Unauthorized absent (1 day = 8h!)
  // Sat 06-06: Rest day (worked 4h on rest day -> MUST NOT mask Fri absence!)
  const logs = [
    makeLog('m1', 'u1', '2026-06-01T09:00', '2026-06-01T15:00', 'UTC'),
    makeLog('t1', 'u1', '2026-06-02T09:00', null, 'UTC'),
    makeLog('s1', 'u1', '2026-06-06T09:00', '2026-06-06T13:00', 'UTC'),
  ];
  const res = calculatePayroll({
    companyId: 'ACME',
    period,
    policy,
    users: [makeUser({ grossSalary: 6000, basicSalary: 4000 })],
    attendanceRecords: logs,
    shifts: [shift],
    holidays: [{ id: 'h1', name: 'Holiday', date: '2026-06-04' }],
    approvedLeaves: [{ userId: 'u1', startDate: '2026-06-03', endDate: '2026-06-03', isPaid: false }],
    referenceNow: new Date('2026-06-07T23:00:00Z'),
  });
  const emp = res.employees[0];
  assert.equal(emp.unauthorizedAbsentDays, 1);
  assert.equal(emp.unpaidLeaveDays, 1);
  assert.equal(emp.shortHours, 10); // 2h Mon shortfall + 8h Fri absence ONLY!
  assert.equal(emp.shortHoursDeduction, 250); // 10h * 25
  assert.equal(emp.unpaidLeaveDeduction, 200); // 1 * 200
  assert.equal(emp.absenceDeduction, 0);
});

// 28. Unpaid break accounting: continuous vs split off-clock vs partial vs overnight vs cross-boundary
test('28. [REGRESSION] Unpaid break accounting credits off-clock gaps accurately across continuous, split, partial, overnight, and boundary sessions', () => {
  const policy: PayrollPolicy = {
    ...getDefaultPayrollPolicy('ACME'),
    isConfigured: true,
    deductionsEnabled: true,
    requiredHoursMode: 'shift_based',
  };
  const shift = makeShift({
    startTime: '09:00',
    endTime: '18:00',
    unpaidBreakMinutes: 60,
    workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
  });
  const period = getPayrollPeriodByKey('2026-06', policy);

  // (a) Continuous attendance 09:00-18:00 -> deduct full 60m (1h) -> 8h net
  const continuous = calculatePayroll({
    companyId: 'ACME',
    period,
    policy,
    users: [makeUser()],
    attendanceRecords: [makeLog('c1', 'u1', '2026-06-01T09:00', '2026-06-01T18:00', 'UTC')],
    shifts: [shift],
    holidays: [],
    referenceNow: new Date('2026-06-01T23:00:00Z'),
  }).employees[0];
  assert.equal(continuous.rawWorkedHours, 9);
  assert.equal(continuous.unpaidBreakHoursDeducted, 1);
  assert.equal(continuous.netWorkedHours, 8);

  // (b) Exact prompt example: 09:00-12:00 + 13:00-17:00 (60m off-clock break already excluded) -> 0 deducted -> 7h net
  const splitFull = calculatePayroll({
    companyId: 'ACME',
    period,
    policy,
    users: [makeUser()],
    attendanceRecords: [
      makeLog('s1', 'u1', '2026-06-01T09:00', '2026-06-01T12:00', 'UTC'),
      makeLog('s2', 'u1', '2026-06-01T13:00', '2026-06-01T17:00', 'UTC'),
    ],
    shifts: [shift],
    holidays: [],
    referenceNow: new Date('2026-06-01T23:00:00Z'),
  }).employees[0];
  assert.equal(splitFull.rawWorkedHours, 7);
  assert.equal(splitFull.unpaidBreakHoursDeducted, 0);
  assert.equal(splitFull.netWorkedHours, 7);

  // (c) Partial break: 09:00-12:00 (3h) + 12:20-18:00 (5.67h) -> 20m gap, deduct remaining 40m (0.67h) -> 8h net
  const partial = calculatePayroll({
    companyId: 'ACME',
    period,
    policy,
    users: [makeUser()],
    attendanceRecords: [
      makeLog('p1', 'u1', '2026-06-01T09:00', '2026-06-01T12:00', 'UTC'),
      makeLog('p2', 'u1', '2026-06-01T12:20', '2026-06-01T18:00', 'UTC'),
    ],
    shifts: [shift],
    holidays: [],
    referenceNow: new Date('2026-06-01T23:00:00Z'),
  }).employees[0];
  assert.equal(partial.rawWorkedHours, 8.67);
  assert.equal(partial.unpaidBreakHoursDeducted, 0.67);
  assert.equal(partial.netWorkedHours, 8);

  // (d) Overnight split shift: 22:00-02:00 + 03:00-07:00 (60m off-clock break across midnight) -> 0 deducted -> 8h net
  const nightShift = makeShift({
    startTime: '22:00',
    endTime: '07:00',
    crossesMidnight: true,
    unpaidBreakMinutes: 60,
    workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
  });
  const overnight = calculatePayroll({
    companyId: 'ACME',
    period,
    policy,
    users: [makeUser()],
    attendanceRecords: [
      makeLog('n1', 'u1', '2026-06-01T22:00', '2026-06-02T02:00', 'UTC'),
      makeLog('n2', 'u1', '2026-06-02T03:00', '2026-06-02T07:00', 'UTC'),
    ],
    shifts: [nightShift],
    holidays: [],
    referenceNow: new Date('2026-06-03T00:00:00Z'),
  }).employees[0];
  assert.equal(overnight.rawWorkedHours, 8);
  assert.equal(overnight.unpaidBreakHoursDeducted, 0);
  assert.equal(overnight.netWorkedHours, 8);

  // (e) Split shift across payroll period boundary: May 31 20:00-23:00 + Jun 1 00:00-04:00 (60m gap straddles boundary)
  // June must credit the 60m off-clock break taken between May 31 and Jun 1 -> 0 deducted in June -> 4h net
  const crossBoundary = calculatePayroll({
    companyId: 'ACME',
    period,
    policy,
    users: [makeUser()],
    attendanceRecords: [
      makeLog('b1', 'u1', '2026-05-31T20:00', '2026-05-31T23:00', 'UTC'),
      makeLog('b2', 'u1', '2026-06-01T00:00', '2026-06-01T04:00', 'UTC'),
    ],
    shifts: [nightShift],
    holidays: [],
    referenceNow: new Date('2026-06-02T00:00:00Z'),
  }).employees[0];
  assert.equal(crossBoundary.rawWorkedHours, 4);
  assert.equal(crossBoundary.unpaidBreakHoursDeducted, 0);
  assert.equal(crossBoundary.netWorkedHours, 4);

  // (f) Continuous overnight across period boundary: May 31 21:00 -> Jun 1 06:00 (9h raw, 6h in June, 60m break -> 0.67h clipped)
  const crossContinuous = calculatePayroll({
    companyId: 'ACME',
    period,
    policy,
    users: [makeUser()],
    attendanceRecords: [
      makeLog('bc1', 'u1', '2026-05-31T21:00', '2026-06-01T06:00', 'UTC'),
    ],
    shifts: [nightShift],
    holidays: [],
    referenceNow: new Date('2026-06-02T00:00:00Z'),
  }).employees[0];
  assert.equal(crossContinuous.rawWorkedHours, 6);
  assert.equal(crossContinuous.unpaidBreakHoursDeducted, 0.67);
  assert.equal(crossContinuous.netWorkedHours, 5.33);
});

// 29. Overtime validation: cap approved recorded OT, require reason for extra OT adjustment, distinct CSV columns
test('29. [REGRESSION] Overtime approval caps at recorded OT and requires reason for manual OT adjustment', () => {
  const policy: PayrollPolicy = {
    ...getDefaultPayrollPolicy('ACME'),
    isConfigured: true,
    overtimeEnabled: true,
    overtimeRequiresApproval: true,
    overtimeThresholdMode: 'daily',
    overtimeDailyThresholdHours: 8,
    overtimeFormula: 'gross_multiplier',
    overtimeMultiplier: 1.5,
    hourlyRateBasis: 'fixed_monthly_hours',
    fixedMonthlyHoursDivisor: 240,
  };
  const shift = makeShift({ startTime: '09:00', endTime: '17:00', workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] });
  const period = getPayrollPeriodByKey('2026-06', policy);
  const logs = [makeLog('ot1', 'u1', '2026-06-01T09:00', '2026-06-01T19:00', 'UTC')]; // 10h worked -> 2h raw OT

  // (a) Over-approval (5h requested > 2h recorded) must cap at 2h and warn
  const cappedRes = calculatePayroll({
    companyId: 'ACME',
    period,
    policy,
    users: [makeUser({ grossSalary: 6000, basicSalary: 4000 })],
    attendanceRecords: logs,
    shifts: [shift],
    holidays: [],
    adjustmentsByUserId: {
      u1: { otherDeductions: 0, reimbursements: 0, absentDays: 0, approvedOvertimeHours: 5 },
    },
    referenceNow: new Date('2026-06-01T23:00:00Z'),
  });
  const empCapped = cappedRes.employees[0] as any;
  assert.equal(empCapped.rawOvertimeHours, 2);
  assert.equal(empCapped.approvedOvertimeHours, 2);
  assert.equal(empCapped.overtimeAdjustmentHours, 0);
  assert.equal(empCapped.totalPayableOvertimeHours, 2);
  assert.equal(empCapped.normalHours, 8);
  assert.equal(empCapped.overtimePay, 75); // 2h * (25 * 1.5 = 37.5)
  assert.ok(empCapped.warnings.some((w: any) => w.code === 'OVERTIME_APPROVAL_EXCEEDS_RECORDED'));

  // (b) Explicit authorized extra OT adjustment WITH reason is paid separately; normalHours unchanged
  const withReasonRes = calculatePayroll({
    companyId: 'ACME',
    period,
    policy,
    users: [makeUser({ grossSalary: 6000, basicSalary: 4000 })],
    attendanceRecords: logs,
    shifts: [shift],
    holidays: [],
    adjustmentsByUserId: {
      u1: {
        otherDeductions: 0,
        reimbursements: 0,
        absentDays: 0,
        approvedOvertimeHours: 2,
        overtimeAdjustmentHours: 3,
        overtimeAdjustmentReason: 'Emergency server outage call-in approved by GM',
      } as any,
    },
    referenceNow: new Date('2026-06-01T23:00:00Z'),
  });
  const empAdj = withReasonRes.employees[0] as any;
  assert.equal(empAdj.rawOvertimeHours, 2);
  assert.equal(empAdj.approvedOvertimeHours, 2);
  assert.equal(empAdj.overtimeAdjustmentHours, 3);
  assert.equal(empAdj.totalPayableOvertimeHours, 5);
  assert.equal(empAdj.normalHours, 8); // Unchanged by manual extra OT adjustment!
  assert.equal(empAdj.overtimePay, 187.5); // 5h * 37.5
  assert.ok(empAdj.warnings.some((w: any) => w.code === 'OVERTIME_ADJUSTMENT_APPLIED'));

  const csv = formatPayrollCsv(withReasonRes);
  assert.ok(csv.includes('Recorded OT Hours'));
  assert.ok(csv.includes('Approved Recorded OT Hours'));
  assert.ok(csv.includes('Authorized OT Adjustment Hours'));
  assert.ok(csv.includes('Total Payable OT Hours'));

  // (c) Manual extra OT adjustment WITHOUT reason is blocked (0 paid) and emits warning
  const noReasonRes = calculatePayroll({
    companyId: 'ACME',
    period,
    policy,
    users: [makeUser({ grossSalary: 6000, basicSalary: 4000 })],
    attendanceRecords: logs,
    shifts: [shift],
    holidays: [],
    adjustmentsByUserId: {
      u1: {
        otherDeductions: 0,
        reimbursements: 0,
        absentDays: 0,
        approvedOvertimeHours: 2,
        overtimeAdjustmentHours: 3,
        overtimeAdjustmentReason: '  ',
      } as any,
    },
    referenceNow: new Date('2026-06-01T23:00:00Z'),
  });
  const empBlocked = noReasonRes.employees[0] as any;
  assert.equal(empBlocked.overtimeAdjustmentHours, 0);
  assert.equal(empBlocked.totalPayableOvertimeHours, 2);
  assert.equal(empBlocked.overtimePay, 75);
  assert.ok(empBlocked.warnings.some((w: any) => w.code === 'OVERTIME_ADJUSTMENT_MISSING_REASON'));
});

// 30. Prevent exporting/printing unverified payroll when approved leaves fail to load
test('30. [REGRESSION] Unverified payroll export and salary print are gated when leave data fails to load', async () => {
  const engineMod: any = await import('../utils/payrollEngine.js');
  assert.equal(
    typeof engineMod.getPayrollExportPermissions,
    'function',
    'payrollEngine.ts must export getPayrollExportPermissions'
  );

  // Unfinalized + leaveLoadError -> block monetary CSV & payroll print, keep attendance print allowed
  const unverified = engineMod.getPayrollExportPermissions({
    isPeriodFinalized: false,
    hasCompleteSnapshot: false,
    leaveLoadError: 'Permission denied',
    policyConfigured: true,
  });
  assert.equal(unverified.canExportPayrollCsv, false);
  assert.equal(unverified.canPrintPayrollReport, false);
  assert.equal(unverified.canPrintAttendanceReport, true);
  assert.equal(unverified.canFinalizePeriod, false);

  // Verified finalized snapshot stays exportable & printable even if live leave sync fails
  const finalized = engineMod.getPayrollExportPermissions({
    isPeriodFinalized: true,
    hasCompleteSnapshot: true,
    leaveLoadError: 'Network error',
    policyConfigured: true,
  });
  assert.equal(finalized.canExportPayrollCsv, true);
  assert.equal(finalized.canPrintPayrollReport, true);
  assert.equal(finalized.canPrintAttendanceReport, true);
  assert.equal(finalized.canFinalizePeriod, false);

  const reportsText = fs.readFileSync(path.resolve(process.cwd(), 'components/AdminReports.tsx'), 'utf8');
  assert.ok(reportsText.includes('getPayrollExportPermissions'), 'AdminReports must enforce getPayrollExportPermissions');
});

// 31. Server-side payroll finalization & reopening endpoints enforce auth, isolation, and authoritative recomputation
test('31. [REGRESSION] Server-side payroll finalize/reopen routes recompute totals and enforce auth & company isolation', async () => {
  const http = await import('node:http');
  const { createApp } = await import('../server.js');

  function cloneVal<T>(v: T): T {
    if (v === null || v === undefined || typeof v !== 'object') return v;
    if (v instanceof Date) return new Date(v.getTime()) as any;
    if (Array.isArray(v)) return v.map(cloneVal) as any;
    const out: Record<string, any> = {};
    for (const [k, val] of Object.entries(v as Record<string, any>)) out[k] = cloneVal(val);
    return out as T;
  }

  class MockFirestore {
    private cols = new Map<string, Map<string, Record<string, any>>>();
    private q: Promise<any> = Promise.resolve();
    private col(n: string) {
      if (!this.cols.has(n)) this.cols.set(n, new Map());
      return this.cols.get(n)!;
    }
    seed(n: string, id: string, data: Record<string, any>) { this.col(n).set(id, cloneVal(data)); }
    get(n: string, id: string) { const d = this.col(n).get(id); return d ? cloneVal(d) : undefined; }
    list(n: string): Array<Record<string, any>> { return [...this.col(n).entries()].map(([id, d]) => ({ id, ...cloneVal(d) })); }
    collection(name: string) {
      const self = this;
      const ref = (id: string) => ({
        id,
        path: `${name}/${id}`,
        async get() {
          const d = self.col(name).get(id);
          return { id, exists: d !== undefined, data: () => (d ? cloneVal(d) : undefined), ref: ref(id) };
        },
        async set(data: Record<string, any>, opts?: { merge?: boolean }) {
          const c = self.col(name);
          c.set(id, opts?.merge && c.has(id) ? { ...c.get(id)!, ...cloneVal(data) } : cloneVal(data));
        },
        async update(patch: Record<string, any>) {
          const c = self.col(name);
          if (!c.has(id)) throw new Error(`Missing ${name}/${id}`);
          c.set(id, { ...c.get(id)!, ...cloneVal(patch) });
        },
      });
      const makeQuery = (filters: Array<{ field: string; op: string; value: any }>) => ({
        where(field: string, op: string, value: any) { return makeQuery([...filters, { field, op, value }]); },
        async get() {
          const docs: any[] = [];
          for (const [id, data] of self.col(name).entries()) {
            const ok = filters.every(f => f.op === '==' ? data[f.field] === f.value : false);
            if (ok) docs.push({ id, exists: true, data: () => cloneVal(data), ref: ref(id) });
          }
          return { docs, empty: docs.length === 0, size: docs.length };
        },
      });
      return {
        doc: (id?: string) => ref(id || `auto_${Math.random().toString(36).slice(2, 10)}`),
        where: (field: string, op: string, value: any) => makeQuery([{ field, op, value }]),
        async get() { return makeQuery([]).get(); },
      };
    }
    async runTransaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
      const run = this.q.then(async () => {
        const tx = {
          get: (target: any) => target.get(),
          set: (target: any, data: any, opts?: any) => target.set(data, opts),
          update: (target: any, patch: any) => target.update(patch),
        };
        return fn(tx);
      });
      this.q = run.catch(() => {});
      return run;
    }
  }

  const db = new MockFirestore();
  const policyA: PayrollPolicy = {
    ...getDefaultPayrollPolicy('COMPA'),
    isConfigured: true,
    version: 2,
    effectiveFrom: '2026-01-01',
    cycleType: 'calendar_month',
    cutoffStartDay: 1,
    timezone: 'UTC',
    currency: 'USD',
  };
  db.seed('companies', 'COMPA', { id: 'COMPA', name: 'Comp A', ownerId: 'adminA' });
  db.seed('companies', 'COMPB', { id: 'COMPB', name: 'Comp B', ownerId: 'adminB' });
  db.seed('users', 'adminA', { email: 'a@compa.test', name: 'Admin A', role: 'admin', companyId: 'COMPA', disabled: false, activationStatus: 'active', leavingDate: '2025-12-31' });
  db.seed('users', 'empA', { email: 'e@compa.test', name: 'Emp A', role: 'employee', companyId: 'COMPA', disabled: false, activationStatus: 'active' });
  db.seed('employee_private', 'empA', { companyId: 'COMPA', grossSalary: 6000, basicSalary: 4000, housingAllowance: 2000, otherAllowances: 0 });
  db.seed('shifts', 's_compa', { companyId: 'COMPA', name: 'Day Shift', startTime: '09:00', endTime: '17:00', workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], assignedUserIds: ['empA'] });
  db.seed('users', 'adminB', { email: 'b@compb.test', name: 'Admin B', role: 'admin', companyId: 'COMPB', disabled: false, activationStatus: 'active' });
  db.seed('payroll_policies', 'COMPA', policyA);

  const tokens: Record<string, any> = {
    'tok-adminA': { uid: 'adminA', email: 'a@compa.test', email_verified: true },
    'tok-empA': { uid: 'empA', email: 'e@compa.test', email_verified: true },
    'tok-adminB': { uid: 'adminB', email: 'b@compb.test', email_verified: true },
  };
  const app = await createApp({
    includeFrontend: false,
    firestoreDb: db as any,
    tokenVerifier: async (t: string) => {
      if (!tokens[t]) throw new Error('bad token');
      return tokens[t];
    },
  });
  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as any;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Unauthenticated -> 401
    const r401 = await fetch(`${baseUrl}/api/payroll/periods/finalize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ companyId: 'COMPA', periodKey: '2026-06' }),
    });
    assert.equal(r401.status, 401);

    // 2. Ordinary employee -> 403
    const rEmp = await fetch(`${baseUrl}/api/payroll/periods/finalize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-empA' },
      body: JSON.stringify({ companyId: 'COMPA', periodKey: '2026-06' }),
    });
    assert.equal(rEmp.status, 403);

    // 3. Cross-company admin -> 403
    const rCross = await fetch(`${baseUrl}/api/payroll/periods/finalize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-adminB' },
      body: JSON.stringify({ companyId: 'COMPA', periodKey: '2026-06' }),
    });
    assert.equal(rCross.status, 403);

    // 4. Valid admin finalize ignores forged client totals and computes server-side
    const rOk = await fetch(`${baseUrl}/api/payroll/periods/finalize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-adminA' },
      body: JSON.stringify({
        companyId: 'COMPA',
        periodKey: '2026-06',
        totals: { totalNetPayable: 999999 }, // Forged!
      }),
    });
    assert.equal(rOk.status, 200);
    const finalized: any = await rOk.json();
    assert.equal(finalized.snapshot.status, 'finalized');
    assert.equal(finalized.snapshot.totals.totalGrossSalary, 6000);
    assert.notEqual(finalized.snapshot.totals.totalNetPayable, 999999);
    const stored = db.get('payroll_periods', 'COMPA_2026-06');
    assert.ok(stored && stored.status === 'finalized');
    assert.equal(db.list('payroll_audit_logs').filter(l => l.action === 'period_finalized').length, 1);

    // 5. Double-finalize -> 409
    const rDup = await fetch(`${baseUrl}/api/payroll/periods/finalize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-adminA' },
      body: JSON.stringify({ companyId: 'COMPA', periodKey: '2026-06' }),
    });
    assert.equal(rDup.status, 409);

    // 6. Reopen without reason -> 400
    const rNoReason = await fetch(`${baseUrl}/api/payroll/periods/reopen`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-adminA' },
      body: JSON.stringify({ companyId: 'COMPA', periodKey: '2026-06', reason: '   ' }),
    });
    assert.equal(rNoReason.status, 400);

    // 7. Cross-company reopen -> 403
    const rCrossReopen = await fetch(`${baseUrl}/api/payroll/periods/reopen`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-adminB' },
      body: JSON.stringify({ companyId: 'COMPA', periodKey: '2026-06', reason: 'Unauthorized reopen attempt' }),
    });
    assert.equal(rCrossReopen.status, 403);

    // 8. Valid reopen transitions atomically + writes audit log
    const rReopen = await fetch(`${baseUrl}/api/payroll/periods/reopen`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-adminA' },
      body: JSON.stringify({ companyId: 'COMPA', periodKey: '2026-06', reason: 'Correction approved' }),
    });
    assert.equal(rReopen.status, 200);
    assert.equal(db.get('payroll_periods', 'COMPA_2026-06')?.status, 'reopened');
    assert.equal(db.list('payroll_audit_logs').filter(l => l.action === 'period_reopened').length, 1);

    // 9. Unconfigured policy finalize -> 400
    const rUnconf = await fetch(`${baseUrl}/api/payroll/periods/finalize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-adminB' },
      body: JSON.stringify({ companyId: 'COMPB', periodKey: '2026-06' }),
    });
    assert.equal(rUnconf.status, 400);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

// 32. firestore.rules and dataService.getRecommendedRules() enforce period lock on payroll_adjustments & lock payroll_periods client writes
test('32. [REGRESSION] firestore.rules and getRecommendedRules stay synchronized with period locks and server-only finalization', () => {
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const dsText = fs.readFileSync(path.resolve(process.cwd(), 'services/dataService.ts'), 'utf8');

  for (const [label, text] of [['firestore.rules', rulesText], ['dataService.ts', dsText]] as const) {
    assert.ok(text.includes('function isPayrollPeriodFinalized('), `${label} must define isPayrollPeriodFinalized helper`);
    assert.ok(text.includes('function effectiveAdjPeriodKey('), `${label} must handle legacy adjustments lacking periodKey`);
    assert.ok(
      text.includes('match /payroll_periods/{id}') && /match \/payroll_periods\/\{id\}[\s\S]{0,600}allow create, update, delete: if false;/.test(text),
      `${label} must block all direct client writes on payroll_periods`
    );
    assert.ok(
      !text.includes("['policy_changed', 'adjustment_saved', 'period_finalized', 'period_reopened']"),
      `${label} must not allow clients to forge period_finalized/period_reopened audit logs`
    );
  }
});

// 33. Vercel serverless API routes exist and forward exact payroll paths to Express
test('33. [REGRESSION] Vercel serverless payroll handlers exist and forward exact paths to Express router', async () => {
  const finalizePath = path.resolve(process.cwd(), 'api/payroll/periods/finalize.ts');
  const reopenPath = path.resolve(process.cwd(), 'api/payroll/periods/reopen.ts');
  assert.ok(fs.existsSync(finalizePath), 'api/payroll/periods/finalize.ts must exist for Vercel routing');
  assert.ok(fs.existsSync(reopenPath), 'api/payroll/periods/reopen.ts must exist for Vercel routing');

  const vercelJson = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'vercel.json'), 'utf8'));
  assert.ok(
    Array.isArray(vercelJson.rewrites) &&
      vercelJson.rewrites.some((r: any) => typeof r.source === 'string' && r.source.includes('api/')),
    'vercel.json SPA rewrite must exclude /api/ paths'
  );

  const finalizeMod: any = await import('../api/payroll/periods/finalize.js');
  const reopenMod: any = await import('../api/payroll/periods/reopen.js');
  assert.equal(typeof finalizeMod.default, 'function');
  assert.equal(typeof reopenMod.default, 'function');

  // Invoke each Vercel handler through a real Node HTTP server so Express sees genuine IncomingMessage/ServerResponse objects
  const http = await import('node:http');

  async function invokeVercelHandler(handler: any, method: string, url: string) {
    let observedOriginalUrl: string | undefined;
    let observedInitialUrl: string | undefined;
    const srv = http.createServer(async (req, res) => {
      observedInitialUrl = req.url;
      await handler(req, res);
      observedOriginalUrl = (req as any).originalUrl;
    });
    await new Promise<void>(resolve => srv.listen(0, '127.0.0.1', resolve));
    try {
      const port = (srv.address() as any).port;
      const resp = await fetch(`http://127.0.0.1:${port}${url}`, {
        method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ companyId: 'COMPA', periodKey: '2026-06' }),
      });
      const body = await resp.text();
      return {
        initialUrl: observedInitialUrl,
        originalUrl: observedOriginalUrl,
        statusCode: resp.status,
        body,
      };
    } finally {
      await new Promise<void>(resolve => srv.close(() => resolve()));
    }
  }

  const finResp = await invokeVercelHandler(finalizeMod.default, 'POST', '/api/payroll/periods/finalize?source=vercel');
  assert.equal(finResp.initialUrl, '/api/payroll/periods/finalize?source=vercel');
  assert.equal(finResp.originalUrl, '/api/payroll/periods/finalize?source=vercel');
  assert.equal(finResp.statusCode, 401, `Expected 401 from Express payroll finalize route, got ${finResp.statusCode}: ${finResp.body}`);
  assert.ok(finResp.body.includes('Missing auth token'), `Expected Express auth response body, got: ${finResp.body}`);

  const reoResp = await invokeVercelHandler(reopenMod.default, 'POST', '/api/payroll/periods/reopen?source=vercel');
  assert.equal(reoResp.initialUrl, '/api/payroll/periods/reopen?source=vercel');
  assert.equal(reoResp.originalUrl, '/api/payroll/periods/reopen?source=vercel');
  assert.equal(reoResp.statusCode, 401, `Expected 401 from Express payroll reopen route, got ${reoResp.statusCode}: ${reoResp.body}`);
  assert.ok(reoResp.body.includes('Missing auth token'), `Expected Express auth response body, got: ${reoResp.body}`);
});

// 34. ABSAR fallback consistency in server/payrollRoutes.ts when payroll_policies/{companyId} is absent
test('34. [REGRESSION] Server finalization preserves ABSAR legacy fallback policy when doc is missing and keeps new companies unconfigured', async () => {
  const http = await import('node:http');
  const { createApp } = await import('../server.js');

  function cloneVal<T>(v: T): T {
    if (v === null || v === undefined || typeof v !== 'object') return v;
    if (v instanceof Date) return new Date(v.getTime()) as any;
    if (Array.isArray(v)) return v.map(cloneVal) as any;
    const out: Record<string, any> = {};
    for (const [k, val] of Object.entries(v as Record<string, any>)) out[k] = cloneVal(val);
    return out as T;
  }

  class MockFirestore {
    private cols = new Map<string, Map<string, Record<string, any>>>();
    private q: Promise<any> = Promise.resolve();
    private col(n: string) {
      if (!this.cols.has(n)) this.cols.set(n, new Map());
      return this.cols.get(n)!;
    }
    seed(n: string, id: string, data: Record<string, any>) { this.col(n).set(id, cloneVal(data)); }
    get(n: string, id: string) { const d = this.col(n).get(id); return d ? cloneVal(d) : undefined; }
    collection(name: string) {
      const self = this;
      const ref = (id: string) => ({
        id,
        path: `${name}/${id}`,
        async get() {
          const d = self.col(name).get(id);
          return { id, exists: d !== undefined, data: () => (d ? cloneVal(d) : undefined), ref: ref(id) };
        },
        async set(data: Record<string, any>, opts?: { merge?: boolean }) {
          const c = self.col(name);
          c.set(id, opts?.merge && c.has(id) ? { ...c.get(id)!, ...cloneVal(data) } : cloneVal(data));
        },
        async update(patch: Record<string, any>) {
          const c = self.col(name);
          if (!c.has(id)) throw new Error(`Missing ${name}/${id}`);
          c.set(id, { ...c.get(id)!, ...cloneVal(patch) });
        },
      });
      const makeQuery = (filters: Array<{ field: string; op: string; value: any }>) => ({
        where(field: string, op: string, value: any) { return makeQuery([...filters, { field, op, value }]); },
        async get() {
          const docs: any[] = [];
          for (const [id, data] of self.col(name).entries()) {
            const ok = filters.every(f => f.op === '==' ? data[f.field] === f.value : false);
            if (ok) docs.push({ id, exists: true, data: () => cloneVal(data), ref: ref(id) });
          }
          return { docs, empty: docs.length === 0, size: docs.length };
        },
      });
      return {
        doc: (id?: string) => ref(id || `auto_${Math.random().toString(36).slice(2, 10)}`),
        where: (field: string, op: string, value: any) => makeQuery([{ field, op, value }]),
        async get() { return makeQuery([]).get(); },
      };
    }
    async runTransaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
      const run = this.q.then(async () => {
        const tx = {
          get: (target: any) => target.get(),
          set: (target: any, data: any, opts?: any) => target.set(data, opts),
          update: (target: any, patch: any) => target.update(patch),
        };
        return fn(tx);
      });
      this.q = run.catch(() => {});
      return run;
    }
  }

  const db = new MockFirestore();
  // ABSAR has NO payroll_policies/ABSAR document — must synthesize legacy 26-25 / Asia/Riyadh / SAR / 240 / 30 policy!
  db.seed('companies', 'ABSAR', { id: 'ABSAR', name: 'ABSAR', ownerId: 'absarAdmin' });
  db.seed('users', 'absarAdmin', { email: 'admin@absar.test', name: 'ABSAR Admin', role: 'admin', companyId: 'ABSAR', disabled: false, activationStatus: 'active' });
  db.seed('employee_private', 'absarAdmin', { companyId: 'ABSAR', grossSalary: 6000, basicSalary: 4000, housingAllowance: 2000, otherAllowances: 0 });
  db.seed('shifts', 's_absar', { companyId: 'ABSAR', name: 'ABSAR Shift', startTime: '08:00', endTime: '16:00', workingDays: ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu'], assignedUserIds: ['absarAdmin'] });

  // NEWCO also has NO payroll_policies/NEWCO document — must remain unconfigured calendar-month and return 400!
  db.seed('companies', 'NEWCO', { id: 'NEWCO', name: 'New Co', ownerId: 'newAdmin' });
  db.seed('users', 'newAdmin', { email: 'admin@newco.test', name: 'New Admin', role: 'admin', companyId: 'NEWCO', disabled: false, activationStatus: 'active' });
  db.seed('employee_private', 'newAdmin', { companyId: 'NEWCO', grossSalary: 5000, basicSalary: 5000 });

  const tokens: Record<string, any> = {
    'tok-absar': { uid: 'absarAdmin', email: 'admin@absar.test', email_verified: true },
    'tok-new': { uid: 'newAdmin', email: 'admin@newco.test', email_verified: true },
  };
  const app = await createApp({
    includeFrontend: false,
    firestoreDb: db as any,
    tokenVerifier: async (t: string) => {
      if (!tokens[t]) throw new Error('bad token');
      return tokens[t];
    },
  });
  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as any;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const absarRes = await fetch(`${baseUrl}/api/payroll/periods/finalize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-absar' },
      body: JSON.stringify({ companyId: 'ABSAR', periodKey: '2026-06' }),
    });
    assert.equal(absarRes.status, 200, 'ABSAR without saved policy doc must finalize using legacy fallback');
    const absarBody: any = await absarRes.json();
    assert.equal(absarBody.snapshot.policySnapshot.cycleType, 'custom_cutoff');
    assert.equal(absarBody.snapshot.policySnapshot.cutoffStartDay, 26);
    assert.equal(absarBody.snapshot.period.startDate, '2026-05-26');
    assert.equal(absarBody.snapshot.period.endDate, '2026-06-25');
    assert.equal(absarBody.snapshot.policySnapshot.timezone, 'Asia/Riyadh');
    assert.equal(absarBody.snapshot.policySnapshot.currency, 'SAR');
    assert.equal(absarBody.snapshot.policySnapshot.fixedMonthlyHoursDivisor, 240);
    assert.equal(absarBody.snapshot.policySnapshot.dailyRateBasis, 'fixed_30');
    assert.equal(absarBody.snapshot.employees[0].dailyRate, 200);
    assert.equal(absarBody.snapshot.employees[0].grossHourlyRate, 25);

    const newCoRes = await fetch(`${baseUrl}/api/payroll/periods/finalize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-new' },
      body: JSON.stringify({ companyId: 'NEWCO', periodKey: '2026-06' }),
    });
    assert.equal(newCoRes.status, 400, 'New commercial company without saved policy doc must remain unconfigured');
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

// 35. getPayrollExportPermissions blocks monetary exports/prints when policy is unconfigured
test('35. [REGRESSION] getPayrollExportPermissions blocks unconfigured policy monetary exports while keeping attendance and finalized snapshots available', async () => {
  const engineMod: any = await import('../utils/payrollEngine.js');

  const unconfigured = engineMod.getPayrollExportPermissions({
    isPeriodFinalized: false,
    hasCompleteSnapshot: false,
    leaveLoadError: null,
    policyConfigured: false,
  });
  assert.equal(unconfigured.canExportPayrollCsv, false);
  assert.equal(unconfigured.canPrintPayrollReport, false);
  assert.equal(unconfigured.canPrintAttendanceReport, true);
  assert.equal(unconfigured.canFinalizePeriod, false);
  assert.equal(unconfigured.blockReasonCode, 'POLICY_NOT_CONFIGURED');

  const leaveErr = engineMod.getPayrollExportPermissions({
    isPeriodFinalized: false,
    hasCompleteSnapshot: false,
    leaveLoadError: 'Network error',
    policyConfigured: true,
  });
  assert.equal(leaveErr.canExportPayrollCsv, false);
  assert.equal(leaveErr.canPrintPayrollReport, false);
  assert.equal(leaveErr.canPrintAttendanceReport, true);
  assert.equal(leaveErr.canFinalizePeriod, false);
  assert.equal(leaveErr.blockReasonCode, 'LEAVE_DATA_UNAVAILABLE');

  const finalized = engineMod.getPayrollExportPermissions({
    isPeriodFinalized: true,
    hasCompleteSnapshot: true,
    leaveLoadError: 'Network error',
    policyConfigured: false,
  });
  assert.equal(finalized.canExportPayrollCsv, true);
  assert.equal(finalized.canPrintPayrollReport, true);
  assert.equal(finalized.canPrintAttendanceReport, true);
  assert.equal(finalized.canFinalizePeriod, false);
  assert.equal(finalized.blockReasonCode, null);

  const ready = engineMod.getPayrollExportPermissions({
    isPeriodFinalized: false,
    hasCompleteSnapshot: false,
    leaveLoadError: null,
    policyConfigured: true,
  });
  assert.equal(ready.canExportPayrollCsv, true);
  assert.equal(ready.canPrintPayrollReport, true);
  assert.equal(ready.canPrintAttendanceReport, true);
  assert.equal(ready.canFinalizePeriod, true);
  assert.equal(ready.blockReasonCode, null);
});

// 36. Finalization readiness distinguishes blocking financial-data issues from informational warnings
test('36. [REGRESSION] Finalization readiness blocks unresolved financial errors and allows informational warnings', async () => {
  const engineMod: any = await import('../utils/payrollEngine.js');
  assert.equal(
    typeof engineMod.getPayrollFinalizationReadiness,
    'function',
    'payrollEngine.ts must export getPayrollFinalizationReadiness'
  );

  const basePolicy: PayrollPolicy = {
    ...getDefaultPayrollPolicy('ACME'),
    isConfigured: true,
    requiredHoursMode: 'shift_based',
    overtimeEnabled: true,
    overtimeRequiresApproval: false,
    overtimeFormula: 'gross_multiplier',
    overtimeMultiplier: 1.5,
    hourlyRateBasis: 'fixed_monthly_hours',
    fixedMonthlyHoursDivisor: 240,
  };
  const shift = makeShift({ startTime: '09:00', endTime: '17:00', workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] });
  const period = getPayrollPeriodByKey('2026-06', basePolicy);

  // Informational-only case (outside employment + mid-period proration + gross_multiplier missing basic) -> READY!
  const infoRes = calculatePayroll({
    companyId: 'ACME',
    period,
    policy: basePolicy,
    users: [
      makeUser({ id: 'u_out', joiningDate: '2026-09-01', grossSalary: 5000, basicSalary: 0 }),
      makeUser({ id: 'u_pro', joiningDate: '2026-06-15', grossSalary: 5000, basicSalary: 0 }),
    ],
    attendanceRecords: [],
    shifts: [makeShift({ assignedUserIds: ['u_out', 'u_pro'] })],
    holidays: [],
    referenceNow: new Date('2026-06-30T23:00:00Z'),
  });
  const infoReadiness = engineMod.getPayrollFinalizationReadiness(infoRes);
  assert.equal(infoReadiness.ready, true);
  assert.equal(infoReadiness.blockingIssues.length, 0);

  // Blocking case: missing check-out -> NOT READY
  const missingOutRes = calculatePayroll({
    companyId: 'ACME',
    period,
    policy: basePolicy,
    users: [makeUser({ id: 'u1', grossSalary: 6000, basicSalary: 4000 })],
    attendanceRecords: [makeLog('open1', 'u1', '2026-06-01T09:00', null, 'UTC')],
    shifts: [shift],
    holidays: [],
    referenceNow: new Date('2026-06-02T00:00:00Z'),
  });
  const missingOutReadiness = engineMod.getPayrollFinalizationReadiness(missingOutRes);
  assert.equal(missingOutReadiness.ready, false);
  assert.ok(missingOutReadiness.blockingIssues.some((w: any) => w.code === 'MISSING_CHECKOUT'));

  // Blocking case: missing schedule + missing gross salary -> NOT READY
  const badEmpRes = calculatePayroll({
    companyId: 'ACME',
    period,
    policy: basePolicy,
    users: [makeUser({ id: 'u2', grossSalary: 0, basicSalary: 0, housingAllowance: 0, otherAllowances: 0 })],
    attendanceRecords: [],
    shifts: [],
    holidays: [],
    referenceNow: new Date('2026-06-02T00:00:00Z'),
  });
  const badEmpReadiness = engineMod.getPayrollFinalizationReadiness(badEmpRes);
  assert.equal(badEmpReadiness.ready, false);
  assert.ok(badEmpReadiness.blockingIssues.some((w: any) => w.code === 'MISSING_SCHEDULE'));
  assert.ok(badEmpReadiness.blockingIssues.some((w: any) => w.code === 'MISSING_GROSS_SALARY'));

  // Blocking case: basic-required OT formula with missing basic salary AND overtime hours -> NOT READY
  const saudiOtPolicy: PayrollPolicy = {
    ...basePolicy,
    overtimeFormula: 'saudi_gross_plus_half_basic',
    overtimeThresholdMode: 'daily',
    overtimeDailyThresholdHours: 8,
    requireBasicSalaryForBasicFormulas: true,
  };
  const missingBasicOtRes = calculatePayroll({
    companyId: 'ACME',
    period,
    policy: saudiOtPolicy,
    users: [makeUser({ id: 'u3', grossSalary: 6000, basicSalary: 0 })],
    attendanceRecords: [makeLog('ot3', 'u3', '2026-06-01T09:00', '2026-06-01T19:00', 'UTC')],
    shifts: [makeShift({ assignedUserIds: ['u3'] })],
    holidays: [],
    referenceNow: new Date('2026-06-02T00:00:00Z'),
  });
  const missingBasicOtReadiness = engineMod.getPayrollFinalizationReadiness(missingBasicOtRes);
  assert.equal(missingBasicOtReadiness.ready, false);
  assert.ok(missingBasicOtReadiness.blockingIssues.some((w: any) => w.code === 'MISSING_BASIC_SALARY'));

  // Blocking case: server-side finalize route returns HTTP 400 with blockingIssues when data is incomplete
  const http = await import('node:http');
  const { createApp } = await import('../server.js');
  const cols = new Map<string, Map<string, Record<string, any>>>();
  const col = (n: string) => { if (!cols.has(n)) cols.set(n, new Map()); return cols.get(n)!; };
  col('companies').set('ACME', { id: 'ACME', name: 'ACME', ownerId: 'adm' });
  col('users').set('adm', { email: 'a@acme.test', name: 'Admin', role: 'admin', companyId: 'ACME', disabled: false, activationStatus: 'active' });
  col('payroll_policies').set('ACME', basePolicy);
  // adm has NO shift and NO salary -> MUST be blocked with 400!
  const mockDb: any = {
    collection(name: string) {
      const ref = (id: string) => ({
        id,
        async get() { const d = col(name).get(id); return { id, exists: d !== undefined, data: () => d, ref: ref(id) }; },
        async set(data: any) { col(name).set(id, data); },
        async update(patch: any) { col(name).set(id, { ...col(name).get(id), ...patch }); },
      });
      const mkq = (fsArr: any[]) => ({
        where(f: string, op: string, v: any) { return mkq([...fsArr, { f, op, v }]); },
        async get() {
          const docs: any[] = [];
          for (const [id, d] of col(name).entries()) {
            if (fsArr.every(x => x.op === '==' ? d[x.f] === x.v : false)) docs.push({ id, exists: true, data: () => d, ref: ref(id) });
          }
          return { docs, empty: docs.length === 0, size: docs.length };
        },
      });
      return { doc: (id?: string) => ref(id || 'auto1'), where: (f: string, op: string, v: any) => mkq([{ f, op, v }]) };
    },
    async runTransaction(fn: any) {
      return fn({ get: (t: any) => t.get(), set: (t: any, d: any) => t.set(d), update: (t: any, p: any) => t.update(p) });
    },
  };
  const app = await createApp({
    includeFrontend: false,
    firestoreDb: mockDb,
    tokenVerifier: async () => ({ uid: 'adm', email: 'a@acme.test', email_verified: true } as any),
  });
  const srv = http.createServer(app);
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', r));
  try {
    const resp = await fetch(`http://127.0.0.1:${(srv.address() as any).port}/api/payroll/periods/finalize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ok' },
      body: JSON.stringify({ companyId: 'ACME', periodKey: '2026-06' }),
    });
    assert.equal(resp.status, 400);
    const body: any = await resp.json();
    assert.ok(Array.isArray(body.blockingIssues) && body.blockingIssues.length > 0);
  } finally {
    await new Promise<void>(r => srv.close(() => r()));
  }
});

// 37. Monetary export permissions align with finalization readiness for unfinalized periods
test('37. [REGRESSION] Export permissions stay aligned with finalization readiness across blocking and informational warnings', async () => {
  const { getPayrollExportPermissions, getPayrollFinalizationReadiness } = await import('../utils/payrollEngine.js');

  const basePolicy: PayrollPolicy = {
    ...getDefaultPayrollPolicy('ALIGN'),
    isConfigured: true,
    requiredHoursMode: 'shift_based',
    overtimeEnabled: true,
    overtimeRequiresApproval: false,
    overtimeFormula: 'gross_multiplier',
    overtimeMultiplier: 1.5,
    hourlyRateBasis: 'fixed_monthly_hours',
    fixedMonthlyHoursDivisor: 240,
  };
  const shift = makeShift({ startTime: '09:00', endTime: '17:00', workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] });
  const period = getPayrollPeriodByKey('2026-06', basePolicy);

  // Informational-only warnings -> export, print, and finalize remain ALLOWED
  const infoCalc = calculatePayroll({
    companyId: 'ALIGN',
    period,
    policy: basePolicy,
    users: [
      makeUser({ id: 'u_out', joiningDate: '2026-09-01', grossSalary: 5000, basicSalary: 0, housingAllowance: 0, otherAllowances: 0 }),
      makeUser({ id: 'u_pro', joiningDate: '2026-06-15', grossSalary: 5000, basicSalary: 0, housingAllowance: 0, otherAllowances: 0 }),
    ],
    attendanceRecords: [],
    shifts: [makeShift({ assignedUserIds: ['u_out', 'u_pro'] })],
    holidays: [],
    referenceNow: new Date('2026-06-30T23:00:00Z'),
  });
  const infoPerms = getPayrollExportPermissions({
    isPeriodFinalized: false,
    hasCompleteSnapshot: false,
    leaveLoadError: null,
    policyConfigured: true,
    calculation: infoCalc,
  });
  assert.equal(infoPerms.canExportPayrollCsv, true);
  assert.equal(infoPerms.canPrintPayrollReport, true);
  assert.equal(infoPerms.canPrintAttendanceReport, true);
  assert.equal(infoPerms.canFinalizePeriod, true);
  assert.equal(infoPerms.blockReasonCode, null);
  assert.equal(infoPerms.blockingIssues.length, 0);

  // Check each blocking condition directly through calculatePayroll -> getPayrollExportPermissions
  const blockingCases: Array<{ label: string; expectedCode: string; calc: ReturnType<typeof calculatePayroll> }> = [
    {
      label: 'MISSING_CHECKOUT',
      expectedCode: 'MISSING_CHECKOUT',
      calc: calculatePayroll({
        companyId: 'ALIGN',
        period,
        policy: basePolicy,
        users: [makeUser({ id: 'u1', grossSalary: 6000, basicSalary: 4000 })],
        attendanceRecords: [makeLog('open1', 'u1', '2026-06-01T09:00', null, 'UTC')],
        shifts: [shift],
        holidays: [],
        referenceNow: new Date('2026-06-02T00:00:00Z'),
      }),
    },
    {
      label: 'MISSING_SCHEDULE',
      expectedCode: 'MISSING_SCHEDULE',
      calc: calculatePayroll({
        companyId: 'ALIGN',
        period,
        policy: basePolicy,
        users: [makeUser({ id: 'u1', grossSalary: 6000, basicSalary: 4000 })],
        attendanceRecords: [],
        shifts: [],
        holidays: [],
        referenceNow: new Date('2026-06-02T00:00:00Z'),
      }),
    },
    {
      label: 'MISSING_GROSS_SALARY',
      expectedCode: 'MISSING_GROSS_SALARY',
      calc: calculatePayroll({
        companyId: 'ALIGN',
        period,
        policy: basePolicy,
        users: [makeUser({ id: 'u1', grossSalary: 0, basicSalary: 0, housingAllowance: 0, otherAllowances: 0 })],
        attendanceRecords: [],
        shifts: [shift],
        holidays: [],
        referenceNow: new Date('2026-06-02T00:00:00Z'),
      }),
    },
    {
      label: 'AMBIGUOUS_LEGACY_HOURS',
      expectedCode: 'AMBIGUOUS_LEGACY_HOURS',
      calc: calculatePayroll({
        companyId: 'ALIGN',
        period,
        policy: basePolicy,
        users: [makeUser({ id: 'u1', grossSalary: 6000, basicSalary: 4000, standardHours: 12 })],
        attendanceRecords: [],
        shifts: [shift],
        holidays: [],
        referenceNow: new Date('2026-06-02T00:00:00Z'),
      }),
    },
    {
      label: 'ZERO_DENOMINATOR_GUARD',
      expectedCode: 'ZERO_DENOMINATOR_GUARD',
      calc: calculatePayroll({
        companyId: 'ALIGN',
        period,
        policy: { ...basePolicy, fixedMonthlyHoursDivisor: 0 },
        users: [makeUser({ id: 'u1', grossSalary: 6000, basicSalary: 4000 })],
        attendanceRecords: [],
        shifts: [shift],
        holidays: [],
        referenceNow: new Date('2026-06-02T00:00:00Z'),
      }),
    },
    {
      label: 'OVERTIME_PENDING_APPROVAL',
      expectedCode: 'OVERTIME_PENDING_APPROVAL',
      calc: calculatePayroll({
        companyId: 'ALIGN',
        period,
        policy: { ...basePolicy, overtimeRequiresApproval: true, overtimeThresholdMode: 'daily', overtimeDailyThresholdHours: 8 },
        users: [makeUser({ id: 'u1', grossSalary: 6000, basicSalary: 4000 })],
        attendanceRecords: [makeLog('ot1', 'u1', '2026-06-01T09:00', '2026-06-01T19:00', 'UTC')],
        shifts: [shift],
        holidays: [],
        referenceNow: new Date('2026-06-02T00:00:00Z'),
      }),
    },
    {
      label: 'OVERTIME_ADJUSTMENT_MISSING_REASON',
      expectedCode: 'OVERTIME_ADJUSTMENT_MISSING_REASON',
      calc: calculatePayroll({
        companyId: 'ALIGN',
        period,
        policy: { ...basePolicy, overtimeRequiresApproval: true, overtimeThresholdMode: 'daily', overtimeDailyThresholdHours: 8 },
        users: [makeUser({ id: 'u1', grossSalary: 6000, basicSalary: 4000 })],
        attendanceRecords: [makeLog('ot2', 'u1', '2026-06-01T09:00', '2026-06-01T19:00', 'UTC')],
        shifts: [shift],
        holidays: [],
        adjustmentsByUserId: {
          u1: {
            otherDeductions: 0,
            reimbursements: 0,
            absentDays: 0,
            approvedOvertimeHours: 2,
            overtimeAdjustmentHours: 1,
            overtimeAdjustmentReason: '',
          },
        },
        referenceNow: new Date('2026-06-02T00:00:00Z'),
      }),
    },
  ];

  for (const c of blockingCases) {
    const readiness = getPayrollFinalizationReadiness(c.calc);
    assert.equal(readiness.ready, false, `${c.label} must not be ready for finalization`);
    const perms = getPayrollExportPermissions({
      isPeriodFinalized: false,
      hasCompleteSnapshot: false,
      leaveLoadError: null,
      policyConfigured: true,
      readiness,
    });
    assert.equal(perms.canExportPayrollCsv, false, `${c.label} must block monetary CSV export`);
    assert.equal(perms.canPrintPayrollReport, false, `${c.label} must block monetary payroll print`);
    assert.equal(perms.canPrintAttendanceReport, true, `${c.label} must keep attendance-only print available`);
    assert.equal(perms.canFinalizePeriod, false, `${c.label} must block finalization`);
    assert.equal(perms.blockReasonCode, 'BLOCKING_PAYROLL_ISSUES', `${c.label} must set BLOCKING_PAYROLL_ISSUES`);
    assert.ok(perms.blockingIssues.some(w => w.code === c.expectedCode), `${c.label} must report ${c.expectedCode}`);

    // Finalized complete snapshots MUST remain exportable & printable even with historical warnings
    const finalizedPerms = getPayrollExportPermissions({
      isPeriodFinalized: true,
      hasCompleteSnapshot: true,
      leaveLoadError: null,
      policyConfigured: true,
      readiness,
    });
    assert.equal(finalizedPerms.canExportPayrollCsv, true, `${c.label} finalized snapshot must remain exportable`);
    assert.equal(finalizedPerms.canPrintPayrollReport, true, `${c.label} finalized snapshot must remain printable`);
    assert.equal(finalizedPerms.blockReasonCode, null);
  }

  // Verify AdminReports wires readiness into getPayrollExportPermissions
  const reportsText = fs.readFileSync(path.resolve(process.cwd(), 'components/AdminReports.tsx'), 'utf8');
  assert.ok(
    reportsText.includes('readiness: finalizationReadiness'),
    'AdminReports.tsx must pass finalizationReadiness into getPayrollExportPermissions'
  );
});

// 38. overtimeEligible is private, admin-only, backward-compatible with disableOvertime, and configurable in UI
test('38. [REGRESSION] overtimeEligible is stored in employee_private, kept off public users docs, and preserves disableOvertime fallback', async () => {
  const {
    SENSITIVE_USER_FIELDS,
    splitUserFields,
    mergePrivateIntoUser,
    buildTransactionalUserSavePlan,
  } = await import('../utils/employeePrivateSync.js');

  assert.ok(
    SENSITIVE_USER_FIELDS.includes('overtimeEligible'),
    'SENSITIVE_USER_FIELDS must include overtimeEligible'
  );

  // splitUserFields routes overtimeEligible exclusively into privateData
  const split = splitUserFields({
    id: 'u1',
    name: 'Test Emp',
    overtimeEligible: true,
    disableOvertime: true,
  });
  assert.equal('overtimeEligible' in split.publicData, false);
  assert.equal(split.privateData.overtimeEligible, true);

  // Existing employee without overtimeEligible stays untouched on unrelated edits
  const untouchedPlan = buildTransactionalUserSavePlan({
    userId: 'u_legacy',
    targetCompanyId: 'COMPA',
    incomingUser: { id: 'u_legacy', name: 'Legacy Emp', department: 'Ops' },
    existingUserData: { companyId: 'COMPA', name: 'Legacy Emp' },
    existingPrivateData: { userId: 'u_legacy', companyId: 'COMPA', grossSalary: 5000, disableOvertime: true },
  });
  assert.equal('overtimeEligible' in untouchedPlan.nextPrivateFields, false);
  assert.equal(untouchedPlan.nextPrivateFields.disableOvertime, true);

  // Partial update preserves existing overtimeEligible value
  const preservePlan = buildTransactionalUserSavePlan({
    userId: 'u_set',
    targetCompanyId: 'COMPA',
    incomingUser: { id: 'u_set', name: 'Renamed Emp' },
    existingUserData: { companyId: 'COMPA', name: 'Set Emp' },
    existingPrivateData: { userId: 'u_set', companyId: 'COMPA', grossSalary: 5000, overtimeEligible: false },
  });
  assert.equal(preservePlan.nextPrivateFields.overtimeEligible, false);

  // Explicit null clears override back to default (legacy fallback)
  const clearPlan = buildTransactionalUserSavePlan({
    userId: 'u_set',
    targetCompanyId: 'COMPA',
    incomingUser: { id: 'u_set', overtimeEligible: null },
    existingUserData: { companyId: 'COMPA', name: 'Set Emp' },
    existingPrivateData: { userId: 'u_set', companyId: 'COMPA', overtimeEligible: true },
  });
  assert.equal(clearPlan.nextPrivateFields.overtimeEligible, null);

  // Legacy public overtimeEligible is carried into employee_private and scheduled for deletion from users/{id}
  const migratePlan = buildTransactionalUserSavePlan({
    userId: 'u_mig',
    targetCompanyId: 'COMPA',
    incomingUser: { id: 'u_mig', name: 'Mig Emp' },
    existingUserData: { companyId: 'COMPA', name: 'Mig Emp', overtimeEligible: true },
    existingPrivateData: { userId: 'u_mig', companyId: 'COMPA' },
  });
  assert.equal(migratePlan.nextPrivateFields.overtimeEligible, true);
  assert.ok(migratePlan.legacyFieldsToDelete.includes('overtimeEligible'));

  // mergePrivateIntoUser restores overtimeEligible onto merged User object
  const merged = mergePrivateIntoUser('u1', { name: 'Emp', companyId: 'COMPA' }, { overtimeEligible: false });
  assert.equal(merged.overtimeEligible, false);

  // Calculation precedence: explicit overtimeEligible overrides disableOvertime; null/undefined falls back to !disableOvertime
  const otPolicy: PayrollPolicy = {
    ...getDefaultPayrollPolicy('OTCO'),
    isConfigured: true,
    overtimeEnabled: true,
    overtimeRequiresApproval: false,
    overtimeThresholdMode: 'daily',
    overtimeDailyThresholdHours: 8,
    overtimeFormula: 'gross_multiplier',
    overtimeMultiplier: 1.5,
    hourlyRateBasis: 'fixed_monthly_hours',
    fixedMonthlyHoursDivisor: 240,
  };
  const period = getPayrollPeriodByKey('2026-06', otPolicy);
  const otCalc = calculatePayroll({
    companyId: 'OTCO',
    period,
    policy: otPolicy,
    users: [
      makeUser({ id: 'u_true_overrides_dis', grossSalary: 6000, basicSalary: 4000, disableOvertime: true, overtimeEligible: true }),
      makeUser({ id: 'u_false_overrides_en', grossSalary: 6000, basicSalary: 4000, disableOvertime: false, overtimeEligible: false }),
      makeUser({ id: 'u_null_dis', grossSalary: 6000, basicSalary: 4000, disableOvertime: true, overtimeEligible: null }),
      makeUser({ id: 'u_undef_en', grossSalary: 6000, basicSalary: 4000, disableOvertime: false }),
    ],
    attendanceRecords: [
      makeLog('l1', 'u_true_overrides_dis', '2026-06-01T09:00', '2026-06-01T19:00', 'UTC'),
      makeLog('l2', 'u_false_overrides_en', '2026-06-01T09:00', '2026-06-01T19:00', 'UTC'),
      makeLog('l3', 'u_null_dis', '2026-06-01T09:00', '2026-06-01T19:00', 'UTC'),
      makeLog('l4', 'u_undef_en', '2026-06-01T09:00', '2026-06-01T19:00', 'UTC'),
    ],
    shifts: [makeShift({ assignedUserIds: ['u_true_overrides_dis', 'u_false_overrides_en', 'u_null_dis', 'u_undef_en'] })],
    holidays: [],
    referenceNow: new Date('2026-06-02T00:00:00Z'),
  });
  const byId = Object.fromEntries(otCalc.employees.map(e => [e.userId, e]));
  assert.ok(byId.u_true_overrides_dis.overtimePay > 0, 'overtimeEligible: true must override disableOvertime: true');
  assert.equal(byId.u_false_overrides_en.overtimePay, 0, 'overtimeEligible: false must override disableOvertime: false');
  assert.equal(byId.u_null_dis.overtimePay, 0, 'overtimeEligible: null must fall back to disableOvertime: true');
  assert.ok(byId.u_undef_en.overtimePay > 0, 'overtimeEligible: undefined must fall back to disableOvertime: false');

  // Verify firestore.rules & getRecommendedRules parity and admin-only protection
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const dsText = fs.readFileSync(path.resolve(process.cwd(), 'services/dataService.ts'), 'utf8');
  const modalText = fs.readFileSync(path.resolve(process.cwd(), 'components/UserEditModal.tsx'), 'utf8');

  for (const [label, text] of [['firestore.rules', rulesText], ['dataService.ts', dsText]] as const) {
    assert.ok(text.includes("'overtimeEligible'"), `${label} must include overtimeEligible in rules`);
    assert.ok(
      text.includes("(!('overtimeEligible' in data) || data.overtimeEligible == null || data.overtimeEligible is bool)"),
      `${label} must validate overtimeEligible as bool or null in employee_private`
    );
  }
  assert.ok(
    !rulesText.match(/function selfEditablePrivateFields\(\)\s*\{[^}]*overtimeEligible/),
    'employees must not be allowed to edit their own overtimeEligible'
  );
  assert.ok(
    modalText.includes('editingUser.overtimeEligible'),
    'UserEditModal.tsx must expose overtimeEligible configuration'
  );
});
