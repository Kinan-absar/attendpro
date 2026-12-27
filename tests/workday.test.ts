import { test } from 'node:test';
import assert from 'node:assert/strict';
import { payslipFrom, payslipLines } from '../utils/payslip';
import {
  addDays, dayPresence, leaveBalance, nextShift, plannedShifts, resolveAutoClose, resolveAutoCloseOriginal, summariseDay, toYmd, weekStartOf,
} from '../utils/workday.js';
import { calculatePayroll } from '../utils/payrollEngine.js';
import { buildAbsarLegacyPayrollPolicy, getPayrollPeriodForDate } from '../utils/payrollPeriod.js';
import type { AttendanceRecord, ShiftSchedule } from '../types.js';

const at = (ymd: string, h: number, m = 0) => {
  const [y, mo, d] = ymd.split('-').map(Number);
  return new Date(y, mo - 1, d, h, m);
};
const everyDay = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const shift = (o: Partial<ShiftSchedule>): ShiftSchedule =>
  ({ id: 's', name: 'Day', startTime: '08:00', endTime: '17:00', workingDays: everyDay, assignedUserIds: ['u1'], ...o });
const close = (checkIn: Date, now: Date, schedules: ShiftSchedule[] = [shift({})], rota: any[] = []) =>
  resolveAutoClose({ userId: 'u1', checkIn, now, schedules, rota });

test('forgotten clock-out closes at the end of the shift, not at midnight', () => {
  const r = close(at('2026-12-07', 7, 55), at('2026-12-08', 10, 1))!;
  assert.equal(r.checkOut.getTime(), at('2026-12-07', 17).getTime());
  assert.equal(r.durationMinutes, 9 * 60 + 5);
});

test('nobody is closed on the day they clocked in, or before 10:00 the next morning', () => {
  assert.equal(close(at('2026-12-07', 8), at('2026-12-07', 23, 50)), null);
  assert.equal(close(at('2026-12-07', 20), at('2026-12-08', 9, 0)), null);
});

test('overtime past midnight stays open until 10:00 the next morning', () => {
  assert.equal(close(at('2026-12-07', 8), at('2026-12-08', 0, 30)), null);
  assert.equal(close(at('2026-12-07', 6), at('2026-12-08', 9, 59)), null);
  assert.ok(close(at('2026-12-07', 8), at('2026-12-08', 10)));
  assert.ok(close(at('2026-12-07', 8), at('2026-12-10', 7)));
});

test('companies on the original rules still close at midnight', () => {
  const original = (checkIn: Date, now: Date, s: Partial<ShiftSchedule> = {}) =>
    resolveAutoCloseOriginal({ userId: 'u1', checkIn, now, schedules: [shift(s)] });
  const r = original(at('2026-12-07', 8), at('2026-12-08', 10))!;
  assert.equal(toYmd(r.checkOut), '2026-12-07');
  assert.equal(Math.round(r.durationMinutes), 16 * 60);
  assert.ok(original(at('2026-12-07', 8), at('2026-12-08', 0, 30)));
  assert.equal(original(at('2026-12-07', 20), at('2026-12-08', 9)), null);
  assert.equal(original(at('2026-12-07', 8), at('2026-12-07', 23, 50)), null);
  assert.equal(original(at('2026-12-07', 20), at('2026-12-08', 11), { disableAutoClose: true }), null);
  const now = at('2026-12-08', 21);
  assert.equal(original(at('2026-12-07', 20), now, { disableAutoClose: true })!.checkOut, now);
});

test('night shift is closed at its own end the next morning', () => {
  const night = [shift({ startTime: '22:00', endTime: '06:00' })];
  const r = close(at('2026-12-07', 21, 50), at('2026-12-08', 10, 5), night)!;
  assert.equal(r.checkOut.getTime(), at('2026-12-08', 6).getTime());
});

test('clocking in after midnight still matches the night shift that began the evening before', () => {
  const night = [shift({ startTime: '22:00', endTime: '06:00' })];
  const r = close(at('2026-12-08', 0, 20), at('2026-12-09', 10, 5), night)!;
  assert.equal(r.checkOut.getTime(), at('2026-12-08', 6).getTime());
});

test('someone still inside a shift, or within two hours of its end, is left alone', () => {
  const late = [shift({ startTime: '20:00', endTime: '09:30' })];
  assert.equal(close(at('2026-12-07', 20), at('2026-12-08', 10, 30), late), null);
  assert.ok(close(at('2026-12-07', 20), at('2026-12-08', 11, 31), late));
});

test('with no shift at all, 8 hours are recorded', () => {
  const r = close(at('2026-12-07', 9), at('2026-12-08', 10, 1), [])!;
  assert.equal(r.durationMinutes, 480);
});

test('shifts marked "no auto close" wait 24 hours, then use the planned end', () => {
  const s = [shift({ disableAutoClose: true })];
  assert.equal(close(at('2026-12-07', 12), at('2026-12-08', 11), s), null);
  assert.equal(close(at('2026-12-07', 12), at('2026-12-08', 12, 5), s)!.checkOut.getTime(), at('2026-12-07', 17).getTime());
});

test('clocking in after the shift ended never gives a negative time', () => {
  const r = close(at('2026-12-07', 19), at('2026-12-08', 12), [shift({ workingDays: ['Mon'] })])!;
  assert.equal(r.durationMinutes, 480);
});

test('payroll: a forgotten clock-out no longer creates a 16-hour day', () => {
  const checkIn = at('2026-12-07', 8);
  const policy = buildAbsarLegacyPayrollPolicy('ABSAR');
  const hours = (checkOut: Date) =>
    calculatePayroll({
      companyId: 'ABSAR', policy, period: getPayrollPeriodForDate(checkIn, policy),
      users: [{ id: 'u1', name: 'A', employeeId: '1', email: '', department: '', role: 'employee', grossSalary: 5000, basicSalary: 3000 }],
      attendanceRecords: [{ id: 'r', userId: 'u1', userName: 'A', checkIn, checkOut, autoClosed: true, needsReview: true }],
      shifts: [shift({})], holidays: [], referenceNow: at('2026-12-20', 12),
    } as any).employees[0].rawWorkedHours;
  assert.ok(hours(at('2026-12-07', 23, 59)) > 15.9, 'the old behaviour');
  assert.equal(hours(close(checkIn, at('2026-12-08', 10, 1))!.checkOut), 9);
});

test('rota replaces the weekly shift for that day, and drafts are ignored', () => {
  const rota = [
    { userId: 'u1', day: '2026-12-07', startTime: '12:00', endTime: '20:00', status: 'published' as const },
    { userId: 'u1', day: '2026-12-08', startTime: '01:00', endTime: '02:00', status: 'draft' as const },
  ];
  assert.deepEqual(plannedShifts('u1', '2026-12-07', [shift({})], rota).map((s) => s.startTime), ['12:00']);
  assert.deepEqual(plannedShifts('u1', '2026-12-08', [shift({})], rota).map((s) => s.startTime), ['08:00']);
});

test('working days saved as "Mon" or "Monday" both work', () => {
  assert.equal(plannedShifts('u1', '2026-12-07', [shift({ workingDays: ['Monday'] })]).length, 1);
  assert.equal(plannedShifts('u1', '2026-12-07', [shift({ workingDays: ['Mon'] })]).length, 1);
  assert.equal(plannedShifts('u1', '2026-12-08', [shift({ workingDays: ['Mon'] })]).length, 0);
});

test('next shift skips holidays and leave', () => {
  const next = nextShift({
    userId: 'u1', now: at('2026-12-07', 18), schedules: [shift({})],
    holidays: [{ date: '2026-12-08' }], leaveDays: new Set(['2026-12-09']),
  });
  assert.equal(next?.day, '2026-12-10');
});

test('leave balance: only annual leave counts, split across years', () => {
  const leave = (o: any) => ({ requestType: 'leave', status: 'approved', leaveCategory: 'annual', ...o }) as any;
  const b = leaveBalance([
    leave({ startDate: '2025-12-30', endDate: '2026-01-02' }),
    leave({ startDate: '2026-03-01', endDate: '2026-03-05' }),
    leave({ startDate: '2026-04-01', endDate: '2026-04-10', leaveCategory: 'unpaid' }),
    leave({ startDate: '2026-05-01', endDate: '2026-05-02', status: 'pending' }),
    leave({ startDate: '2026-06-01', endDate: '2026-06-02', status: 'rejected' }),
  ], 21, 2026);
  assert.deepEqual(b, { allowance: 21, taken: 7, waiting: 2, left: 14 });
});

test('morning summary: late, missing, on leave, shared tablet and holidays', () => {
  const day = '2026-12-07';
  const users = ['u1', 'u2', 'u3', 'u4', 'u5'].map((id) => ({ id, name: id }));
  const rec = (userId: string, checkIn: Date): AttendanceRecord => ({ id: userId, userId, userName: userId, checkIn });
  const input = {
    day, now: at(day, 9), users: [...users, { id: 'tab', name: 'Tablet', isKiosk: true }],
    schedules: [shift({ assignedUserIds: ['u1', 'u2', 'u3', 'u4', 'tab'] })],
    attendance: [rec('u1', at(day, 8, 5)), rec('u2', at(day, 8, 25))],
    leaves: [{ userId: 'u4', startDate: day, endDate: day }],
  };
  const p = dayPresence(input);
  assert.deepEqual(p.map((x) => x.state), ['in', 'in', 'late', 'leave', 'off']);
  assert.deepEqual(summariseDay(p, 4, 1), {
    expected: 3, arrived: 2, late: [{ name: 'u2', minutes: 25 }], notIn: ['u3'], onLeave: ['u4'], approvalsWaiting: 4, shiftsToReview: 1,
  });
  assert.deepEqual(summariseDay(dayPresence({ ...input, attendance: [], holidays: [{ date: day }] }), 0, 0).notIn, []);
});

test('week helpers', () => {
  assert.equal(weekStartOf('2026-12-09'), '2026-12-06');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(toYmd(at('2026-01-05', 0)), '2026-01-05');
});

test('payslip lines always add up to the net pay from payroll', () => {
  const base = {
    userId: 'u1', name: 'Sam', employeeId: 'E1', department: '', basicSalary: 4000, housingAllowance: 1000, otherAllowances: 500, grossSalary: 5500,
    prorationAdjustment: 1100, overtimePay: 300, holidayOvertimePay: 120, additionalEarnings: 50, reimbursements: 75,
    attendanceDeductionTotal: 200, fixedDeductions: 100, otherDeductions: 25, netPayable: 5500 + 300 + 50 + 75 - 1100 - 200 - 100 - 25,
  };
  const snap = { periodKey: '2026-11', period: { startDate: '2026-11-01', endDate: '2026-11-30' }, policySnapshot: { currency: 'SAR' } };
  // Second case: allowances that do not match the salary payroll used
  for (const extra of [{}, { housingAllowance: 0 }, { basicSalary: 0, housingAllowance: 0, otherAllowances: 0 }]) {
    const slip = payslipFrom({ ...base, ...extra } as any, snap as any, { id: 'DEMO', name: 'Demo' });
    const { pay, off } = payslipLines(slip);
    const sum = (l: { amount: number }[]) => l.reduce((a, b) => a + b.amount, 0);
    assert.equal(sum(pay) - sum(off), slip.netPayable);
    assert.ok([...pay, ...off].every((l) => l.ar && l.en));
  }
});
