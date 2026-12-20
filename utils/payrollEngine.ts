import type {
  ApprovedLeaveEntry,
  AttendanceRecord,
  Holiday,
  PayrollAdjustmentInput,
  PayrollCalculationResult,
  PayrollCalculationTotals,
  PayrollEmployeeResult,
  PayrollPeriodBounds,
  PayrollPolicy,
  PayrollWarning,
  RoundingMode,
  ShiftSchedule,
  User,
} from '../types.js';
import {
  addDaysIso,
  classifyLegacyStandardHours,
  diffDaysInclusiveIso,
  enumerateIsoDates,
  getLocalDatePartsInTz,
  getWeekdayNameFromIso,
  normalizeTimezone,
  parseIsoDate,
  zonedLocalToUtcMs,
} from './payrollPeriod.js';

export interface PayrollEngineInput {
  companyId: string;
  period: PayrollPeriodBounds;
  policy: PayrollPolicy;
  users: User[];
  attendanceRecords: AttendanceRecord[];
  shifts: ShiftSchedule[];
  holidays: Holiday[];
  approvedLeaves?: ApprovedLeaveEntry[];
  adjustmentsByUserId?: Record<string, PayrollAdjustmentInput | undefined>;
  referenceNow?: Date; // Used for excludeFutureDatesInActivePeriod in deterministic tests
}

export interface CsvExportOptions {
  currencyLabel?: string;
}

export interface PayrollExportPermissionsInput {
  isPeriodFinalized: boolean;
  hasCompleteSnapshot: boolean;
  leaveLoadError?: string | null;
  policyConfigured: boolean;
  readiness?: PayrollFinalizationReadiness | null;
  calculation?: PayrollCalculationResult | null;
}

export type PayrollExportBlockReasonCode =
  | 'LEAVE_DATA_UNAVAILABLE'
  | 'POLICY_NOT_CONFIGURED'
  | 'BLOCKING_PAYROLL_ISSUES';

export interface PayrollExportPermissions {
  canExportPayrollCsv: boolean;
  canPrintPayrollReport: boolean;
  canPrintAttendanceReport: boolean;
  canFinalizePeriod: boolean;
  blockReason: string | null;
  blockReasonCode: PayrollExportBlockReasonCode | null;
  blockingIssues: PayrollWarning[];
}

export interface PayrollFinalizationReadiness {
  ready: boolean;
  blockingIssues: PayrollWarning[];
  informationalWarnings: PayrollWarning[];
  summaryMessage: string | null;
}

/**
 * Pure gating helper that prevents exporting or printing monetary payroll
 * reports when the company payroll policy is unconfigured, critical source
 * data (such as approved leaves) failed to load, or unresolved blocking
 * payroll calculation issues remain on an unfinalized period — while keeping
 * attendance-only reporting, informational-warning periods, and previously
 * finalized complete snapshots accessible.
 */
export function getPayrollExportPermissions(
  input: PayrollExportPermissionsInput
): PayrollExportPermissions {
  const {
    isPeriodFinalized,
    hasCompleteSnapshot,
    leaveLoadError,
    policyConfigured,
    readiness,
    calculation,
  } = input;
  const isVerifiedSnapshot = Boolean(isPeriodFinalized && hasCompleteSnapshot);
  const hasLeaveError = Boolean(leaveLoadError && String(leaveLoadError).trim());

  if (isVerifiedSnapshot) {
    return {
      canExportPayrollCsv: true,
      canPrintPayrollReport: true,
      canPrintAttendanceReport: true,
      canFinalizePeriod: false,
      blockReason: null,
      blockReasonCode: null,
      blockingIssues: [],
    };
  }

  if (hasLeaveError) {
    return {
      canExportPayrollCsv: false,
      canPrintPayrollReport: false,
      canPrintAttendanceReport: true,
      canFinalizePeriod: false,
      blockReason: String(leaveLoadError).trim(),
      blockReasonCode: 'LEAVE_DATA_UNAVAILABLE',
      blockingIssues: [],
    };
  }

  if (!policyConfigured) {
    return {
      canExportPayrollCsv: false,
      canPrintPayrollReport: false,
      canPrintAttendanceReport: true,
      canFinalizePeriod: false,
      blockReason: 'Company payroll policy is not configured yet.',
      blockReasonCode: 'POLICY_NOT_CONFIGURED',
      blockingIssues: [],
    };
  }

  const effectiveReadiness =
    readiness !== undefined && readiness !== null
      ? readiness
      : calculation
        ? getPayrollFinalizationReadiness(calculation)
        : null;

  if (effectiveReadiness && !effectiveReadiness.ready) {
    return {
      canExportPayrollCsv: false,
      canPrintPayrollReport: false,
      canPrintAttendanceReport: true,
      canFinalizePeriod: false,
      blockReason:
        effectiveReadiness.summaryMessage ||
        'Resolve all blocking payroll calculation issues before exporting monetary reports.',
      blockReasonCode: 'BLOCKING_PAYROLL_ISSUES',
      blockingIssues: effectiveReadiness.blockingIssues,
    };
  }

  return {
    canExportPayrollCsv: true,
    canPrintPayrollReport: true,
    canPrintAttendanceReport: true,
    canFinalizePeriod: !isPeriodFinalized,
    blockReason: null,
    blockReasonCode: null,
    blockingIssues: [],
  };
}

const ALWAYS_BLOCKING_WARNING_CODES = new Set<PayrollWarning['code']>([
  'POLICY_NOT_CONFIGURED',
  'MISSING_CHECKOUT',
  'MISSING_GROSS_SALARY',
  'MISSING_SCHEDULE',
  'AMBIGUOUS_LEGACY_HOURS',
  'ZERO_DENOMINATOR_GUARD',
  'OVERTIME_PENDING_APPROVAL',
  'OVERTIME_ADJUSTMENT_MISSING_REASON',
]);

/**
 * Evaluates whether a calculated payroll period is safe to finalize as an
 * authoritative locked snapshot. Distinguishes informational/expected warnings
 * (e.g., mid-period proration, outside-employment staff, authorized adjustments,
 * missing basic salary when the active formula does not require basic salary)
 * from blocking financial-data errors.
 */
export function getPayrollFinalizationReadiness(
  result: PayrollCalculationResult
): PayrollFinalizationReadiness {
  const blockingIssues: PayrollWarning[] = [];
  const informationalWarnings: PayrollWarning[] = [];

  for (const w of result.warnings || []) {
    if (ALWAYS_BLOCKING_WARNING_CODES.has(w.code) || w.severity === 'error') {
      blockingIssues.push(w);
    } else {
      informationalWarnings.push(w);
    }
  }

  for (const emp of result.employees || []) {
    const needsBasicForActiveOvertime =
      Boolean(emp.hasMissingBasicForFormula) &&
      ((emp.rawOvertimeHours || 0) > 0.01 || (emp.totalPayableOvertimeHours || 0) > 0.01);

    for (const w of emp.warnings || []) {
      if (ALWAYS_BLOCKING_WARNING_CODES.has(w.code) || w.severity === 'error') {
        blockingIssues.push(w);
      } else if (w.code === 'MISSING_BASIC_SALARY' && needsBasicForActiveOvertime) {
        blockingIssues.push(w);
      } else {
        informationalWarnings.push(w);
      }
    }
  }

  const ready = blockingIssues.length === 0;
  let summaryMessage: string | null = null;
  if (!ready) {
    const counts = new Map<string, number>();
    for (const issue of blockingIssues) {
      counts.set(issue.code, (counts.get(issue.code) || 0) + 1);
    }
    const parts = Array.from(counts.entries()).map(([code, count]) =>
      count > 1 ? `${code} (${count})` : code
    );
    summaryMessage = `Payroll period cannot be finalized until ${blockingIssues.length} blocking issue(s) are resolved: ${parts.join(', ')}.`;
  }

  return {
    ready,
    blockingIssues,
    informationalWarnings,
    summaryMessage,
  };
}

const DEFAULT_ADJUSTMENT: PayrollAdjustmentInput = {
  otherDeductions: 0,
  reimbursements: 0,
  additionalEarnings: 0,
  absentDays: 0,
  approvedOvertimeHours: null,
  overtimeAdjustmentHours: null,
  overtimeAdjustmentReason: '',
  unpaidLeaveDays: 0,
};

// Consecutive sessions separated by up to 4 hours are treated as one logical shift
// (covering mid-shift meal/rest breaks, overnight splits, and period-boundary splits).
const SHIFT_GAP_CLUSTER_MS = 4 * 60 * 60 * 1000;
const BOUNDARY_LOOKAROUND_MS = 24 * 60 * 60 * 1000;

export function roundMoney(value: number, mode: RoundingMode): number {
  const num = Number.isFinite(value) ? value : 0;
  if (mode === 'none') return num;
  if (mode === 'half_up_whole') {
    return num >= 0 ? Math.floor(num + 0.5) : -Math.floor(Math.abs(num) + 0.5);
  }
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

function roundHours(value: number): number {
  const num = Number.isFinite(value) ? value : 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

function parseTimeToHours(timeStr?: string): number | null {
  if (!timeStr) return null;
  const match = /^(\d{1,2}):(\d{2})/.exec(String(timeStr).trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h + m / 60;
}

/**
 * Calculates net scheduled daily duration (hours) for a ShiftSchedule,
 * properly supporting overnight shifts (endTime <= startTime or crossesMidnight)
 * and excluding unpaid break minutes.
 */
export function getShiftDailyHours(
  shift: ShiftSchedule,
  policy: Pick<PayrollPolicy, 'defaultDailyHours' | 'defaultUnpaidBreakMinutes'>
): number {
  const start = parseTimeToHours(shift.startTime);
  const end = parseTimeToHours(shift.endTime);
  if (start === null || end === null) {
    return Math.max(0, Number(policy.defaultDailyHours) || 0);
  }
  let rawDuration = end - start;
  if (rawDuration <= 0 || shift.crossesMidnight) {
    rawDuration += 24;
  }
  const unpaidMinutes =
    shift.unpaidBreakMinutes !== undefined && shift.unpaidBreakMinutes !== null
      ? Math.max(0, Number(shift.unpaidBreakMinutes) || 0)
      : Math.max(0, Number(policy.defaultUnpaidBreakMinutes) || 0);
  return Math.max(0, rawDuration - unpaidMinutes / 60);
}

/**
 * Splits a timestamp interval [startMs, endMs) across local calendar day boundaries
 * inside the provided IANA timezone. Handles DST and overnight shifts accurately.
 */
export function splitIntervalByLocalDate(
  startMs: number,
  endMs: number,
  timezone: string
): Array<{ dateStr: string; hours: number }> {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return [];
  }
  const tz = normalizeTimezone(timezone);
  const segments: Array<{ dateStr: string; hours: number }> = [];
  let cursor = startMs;
  let guard = 0;

  while (cursor < endMs && guard < 400) {
    const parts = getLocalDatePartsInTz(new Date(cursor), tz);
    const nextDateIso = addDaysIso(parts.dateStr, 1);
    const nextP = parseIsoDate(nextDateIso);
    const nextMidnightMs = zonedLocalToUtcMs(nextP.year, nextP.month, nextP.day, 0, 0, 0, tz);
    const segmentEnd = Math.min(endMs, nextMidnightMs > cursor ? nextMidnightMs : endMs);
    const hours = (segmentEnd - cursor) / 3600000;
    if (hours > 0) {
      segments.push({ dateStr: parts.dateStr, hours });
    }
    if (segmentEnd <= cursor) break;
    cursor = segmentEnd;
    guard++;
  }

  return segments;
}

const WEEKDAY_ALIAS_MAP: Record<string, string> = {
  sun: 'sunday',
  sunday: 'sunday',
  mon: 'monday',
  monday: 'monday',
  tue: 'tuesday',
  tues: 'tuesday',
  tuesday: 'tuesday',
  wed: 'wednesday',
  wednesday: 'wednesday',
  thu: 'thursday',
  thur: 'thursday',
  thurs: 'thursday',
  thursday: 'thursday',
  fri: 'friday',
  friday: 'friday',
  sat: 'saturday',
  saturday: 'saturday',
};

function normalizeWorkingDaysSet(days?: string[]): Set<string> {
  const out = new Set<string>();
  if (!Array.isArray(days)) return out;
  for (const d of days) {
    const clean = String(d || '').trim().toLowerCase();
    const mapped = WEEKDAY_ALIAS_MAP[clean] || clean;
    if (mapped) out.add(mapped);
  }
  return out;
}

function getIsoWeekKey(dateIso: string): string {
  const { year, month, day } = parseIsoDate(dateIso);
  const dt = new Date(Date.UTC(year, month - 1, day));
  const dow = dt.getUTCDay() || 7; // Mon=1..Sun=7
  dt.setUTCDate(dt.getUTCDate() + 4 - dow);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((dt.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${dt.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function toTimestampMs(val: unknown): number | null {
  if (!val) return null;
  if (val instanceof Date) {
    const t = val.getTime();
    return Number.isFinite(t) ? t : null;
  }
  if (typeof val === 'object' && val !== null && 'toDate' in val && typeof (val as any).toDate === 'function') {
    const d = (val as any).toDate();
    return d instanceof Date && Number.isFinite(d.getTime()) ? d.getTime() : null;
  }
  if (typeof val === 'string' || typeof val === 'number') {
    const d = new Date(val);
    return Number.isFinite(d.getTime()) ? d.getTime() : null;
  }
  return null;
}

function normalizeIsoDate(val?: string | null): string | null {
  if (!val) return null;
  const s = String(val).trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function getUserShift(userId: string, shifts: ShiftSchedule[]): ShiftSchedule | null {
  return shifts.find(s => Array.isArray(s.assignedUserIds) && s.assignedUserIds.includes(userId)) || null;
}

function evaluateLeaveDate(
  dateStr: string,
  user: User,
  userApprovedLeaves: ApprovedLeaveEntry[]
): 'paid' | 'unpaid' | null {
  for (const lv of userApprovedLeaves) {
    if (dateStr >= lv.startDate && dateStr <= lv.endDate) {
      return lv.isPaid ? 'paid' : 'unpaid';
    }
  }
  // Backward compatibility: legacy user.isOnLeave date range counts as approved paid leave
  if (user.isOnLeave && user.leaveStartDate && user.leaveEndDate) {
    const ls = normalizeIsoDate(user.leaveStartDate);
    const le = normalizeIsoDate(user.leaveEndDate);
    if (ls && le && dateStr >= ls && dateStr <= le) {
      return 'paid';
    }
  }
  return null;
}

/**
 * Pure, unified, multi-tenant payroll calculation engine.
 * All screen reports, print views, and CSV/Excel exports MUST
 * read from the PayrollCalculationResult produced by this function.
 */
export function calculatePayroll(input: PayrollEngineInput): PayrollCalculationResult {
  const {
    companyId,
    period,
    policy,
    users,
    attendanceRecords,
    shifts,
    holidays,
    approvedLeaves = [],
    adjustmentsByUserId = {},
    referenceNow = new Date(),
  } = input;

  const tz = normalizeTimezone(policy.timezone || period.timezone);
  const startParts = parseIsoDate(period.startDate);
  const endNextIso = addDaysIso(period.endDate, 1);
  const endNextParts = parseIsoDate(endNextIso);

  const periodStartMs = zonedLocalToUtcMs(startParts.year, startParts.month, startParts.day, 0, 0, 0, tz);
  const periodEndMsExclusive = zonedLocalToUtcMs(endNextParts.year, endNextParts.month, endNextParts.day, 0, 0, 0, tz);
  const todayLocalIso = getLocalDatePartsInTz(referenceNow, tz).dateStr;

  const holidayDates = new Set<string>(
    holidays.map(h => normalizeIsoDate(h.date)).filter((d): d is string => Boolean(d))
  );

  // Index attendance strictly by userId (NEVER by user.name)
  const recordsByUserId = new Map<string, AttendanceRecord[]>();
  for (const rec of attendanceRecords) {
    if (!rec?.userId) continue;
    const list = recordsByUserId.get(rec.userId) || [];
    list.push(rec);
    recordsByUserId.set(rec.userId, list);
  }

  // Index approved leave requests strictly by userId
  const leavesByUserId = new Map<string, ApprovedLeaveEntry[]>();
  for (const lv of approvedLeaves) {
    if (!lv?.userId || !lv.startDate || !lv.endDate) continue;
    const list = leavesByUserId.get(lv.userId) || [];
    list.push(lv);
    leavesByUserId.set(lv.userId, list);
  }

  const globalWarnings: PayrollWarning[] = [];
  if (!policy.isConfigured) {
    globalWarnings.push({
      code: 'POLICY_NOT_CONFIGURED',
      severity: 'warning',
      message: 'Company payroll policy has not been finalized yet. Attendance data is active, but monetary deductions and overtime remain disabled until configured.',
    });
  }

  const employeeResults: PayrollEmployeeResult[] = [];

  for (const user of users) {
    if (!user?.id) continue;
    const empWarnings: PayrollWarning[] = [];
    const userRecords = recordsByUserId.get(user.id) || [];
    const userLeaves = leavesByUserId.get(user.id) || [];
    const userShift = getUserShift(user.id, shifts);
    const adj: PayrollAdjustmentInput = {
      ...DEFAULT_ADJUSTMENT,
      ...(adjustmentsByUserId[user.id] || {}),
    };

    // Employment active bounds within the period
    const joiningIso = normalizeIsoDate(user.joiningDate);
    const leavingIso = normalizeIsoDate(user.leavingDate);
    const activeStart = joiningIso && joiningIso > period.startDate ? joiningIso : period.startDate;
    const activeEnd = leavingIso && leavingIso < period.endDate ? leavingIso : period.endDate;
    const hasActiveEmployment = activeStart <= activeEnd;
    const employmentActiveDays = hasActiveEmployment ? diffDaysInclusiveIso(activeStart, activeEnd) : 0;
    const isProrated =
      hasActiveEmployment && (activeStart > period.startDate || activeEnd < period.endDate);

    if (!hasActiveEmployment) {
      empWarnings.push({
        code: 'OUTSIDE_EMPLOYMENT_PERIOD',
        severity: 'info',
        userId: user.id,
        employeeName: user.name,
        message: `Employee is outside active employment for ${period.startDate} to ${period.endDate}. Zero payable calculated.`,
      });
    } else if (isProrated && policy.prorateNewHiresAndLeavers) {
      empWarnings.push({
        code: 'MID_PERIOD_PRORATION',
        severity: 'info',
        userId: user.id,
        employeeName: user.name,
        message: `Employed ${activeStart} to ${activeEnd} (${employmentActiveDays}/${period.calendarDays} days in period).`,
      });
    }

    // Effective attendance evaluation end (do not mark future dates absent during an open period)
    const evalEnd =
      policy.excludeFutureDatesInActivePeriod && todayLocalIso < activeEnd && todayLocalIso >= activeStart
        ? todayLocalIso
        : policy.excludeFutureDatesInActivePeriod && todayLocalIso < activeStart
          ? ''
          : activeEnd;

    // Determine unpaid break rule for this employee's shift
    const shiftUnpaidBreakMinutes =
      userShift && userShift.unpaidBreakMinutes !== undefined
        ? Math.max(0, Number(userShift.unpaidBreakMinutes) || 0)
        : Math.max(0, Number(policy.defaultUnpaidBreakMinutes) || 0);

    // ── Layer 1: Raw Attendance Normalization ───────────────────────────────
    let shiftCount = 0;
    let incompleteShiftCount = 0;
    let flaggedCount = 0;
    let rawWorkedHours = 0;
    let unpaidBreakHoursDeducted = 0;
    let netWorkedHours = 0;
    const projectHours: Record<string, number> = {};
    const dailyWorkedHours = new Map<string, number>();
    const dailyBreakAllowanceUsed = new Map<string, number>();
    const completeWorkedDates = new Set<string>();
    const attendedDates = new Set<string>();
    const incompleteDates = new Set<string>();

    const sortedRecords = hasActiveEmployment
      ? [...userRecords].sort((a, b) => {
          const d = (toTimestampMs(a.checkIn) ?? 0) - (toTimestampMs(b.checkIn) ?? 0);
          if (d !== 0) return d;
          return (toTimestampMs(a.checkOut) ?? 0) - (toTimestampMs(b.checkOut) ?? 0);
        })
      : [];

    // Partition completed timestamped sessions vs duration-only / incomplete records.
    // Include sessions within 24h outside the period boundary when clustering so an
    // off-clock break straddling midnight or a period cutoff is still credited properly.
    interface CompletedSession {
      rec: AttendanceRecord;
      checkInMs: number;
      checkOutMs: number;
      fullShiftHours: number;
    }
    const completedSessions: CompletedSession[] = [];
    const fallbackRecords: AttendanceRecord[] = [];

    for (const rec of sortedRecords) {
      const checkInMs = toTimestampMs(rec.checkIn);
      if (checkInMs === null) continue;
      const checkOutMs = toTimestampMs(rec.checkOut);
      if (checkOutMs !== null && checkOutMs > checkInMs) {
        if (checkOutMs >= periodStartMs - BOUNDARY_LOOKAROUND_MS && checkInMs < periodEndMsExclusive + BOUNDARY_LOOKAROUND_MS) {
          completedSessions.push({
            rec,
            checkInMs,
            checkOutMs,
            fullShiftHours: (checkOutMs - checkInMs) / 3600000,
          });
        }
      } else {
        fallbackRecords.push(rec);
      }
    }

    // Group consecutive completed sessions separated by <= SHIFT_GAP_CLUSTER_MS into
    // logical shift clusters, tracking actual off-clock break time between sessions.
    const clusters: Array<{
      sessions: CompletedSession[];
      clusterRawHours: number;
      offClockBreakMinutes: number;
    }> = [];

    for (const sess of completedSessions) {
      const prevCluster = clusters[clusters.length - 1];
      if (!prevCluster) {
        clusters.push({ sessions: [sess], clusterRawHours: sess.fullShiftHours, offClockBreakMinutes: 0 });
        continue;
      }
      const prevMaxEndMs = prevCluster.sessions.reduce((m, s) => Math.max(m, s.checkOutMs), -Infinity);
      const gapMs = sess.checkInMs - prevMaxEndMs;
      if (gapMs <= SHIFT_GAP_CLUSTER_MS) {
        prevCluster.sessions.push(sess);
        prevCluster.clusterRawHours += sess.fullShiftHours;
        if (gapMs > 0) {
          prevCluster.offClockBreakMinutes += gapMs / 60000;
        }
      } else {
        clusters.push({ sessions: [sess], clusterRawHours: sess.fullShiftHours, offClockBreakMinutes: 0 });
      }
    }

    const maxBreakHrs = shiftUnpaidBreakMinutes / 60;

    for (const cluster of clusters) {
      const hasAnyInPeriod = cluster.sessions.some(
        s => Math.min(s.checkOutMs, periodEndMsExclusive) > Math.max(s.checkInMs, periodStartMs)
      );
      if (!hasAnyInPeriod) continue;

      const offClockBreakHrs = cluster.offClockBreakMinutes / 60;
      const firstDateStr = getLocalDatePartsInTz(new Date(cluster.sessions[0].checkInMs), tz).dateStr;
      const alreadyUsedBreakHrs = dailyBreakAllowanceUsed.get(firstDateStr) || 0;
      const dayRemainingBreakHrs = Math.max(0, maxBreakHrs - alreadyUsedBreakHrs);
      // Credit actual off-clock break taken between sessions in this shift cluster
      const remainingBreakHrs = Math.max(0, Math.min(dayRemainingBreakHrs, maxBreakHrs - offClockBreakHrs));
      const clusterBreakToDeduct =
        remainingBreakHrs > 0 && cluster.clusterRawHours > remainingBreakHrs
          ? remainingBreakHrs
          : 0;

      if (clusterBreakToDeduct > 0 || offClockBreakHrs > 0) {
        dailyBreakAllowanceUsed.set(
          firstDateStr,
          Math.min(maxBreakHrs, alreadyUsedBreakHrs + clusterBreakToDeduct + offClockBreakHrs)
        );
      }

      for (const sess of cluster.sessions) {
        const clippedStart = Math.max(sess.checkInMs, periodStartMs);
        const clippedEnd = Math.min(sess.checkOutMs, periodEndMsExclusive);
        if (clippedEnd <= clippedStart) continue;

        shiftCount++;
        if (sess.rec.needsReview) flaggedCount++;

        const clippedRawHours = (clippedEnd - clippedStart) / 3600000;
        const breakHrsClipped =
          cluster.clusterRawHours > 0
            ? clusterBreakToDeduct * (clippedRawHours / cluster.clusterRawHours)
            : 0;
        const netClippedHours = Math.max(0, clippedRawHours - breakHrsClipped);

        rawWorkedHours += clippedRawHours;
        unpaidBreakHoursDeducted += breakHrsClipped;
        netWorkedHours += netClippedHours;

        const pId = sess.rec.projectId || 'none';
        projectHours[pId] = (projectHours[pId] || 0) + netClippedHours;

        const segs = splitIntervalByLocalDate(clippedStart, clippedEnd, tz);
        const netRatio = clippedRawHours > 0 ? netClippedHours / clippedRawHours : 0;
        for (const seg of segs) {
          const segNet = seg.hours * netRatio;
          dailyWorkedHours.set(seg.dateStr, (dailyWorkedHours.get(seg.dateStr) || 0) + segNet);
          attendedDates.add(seg.dateStr);
          completeWorkedDates.add(seg.dateStr);
        }
      }
    }

    for (const rec of fallbackRecords) {
      const checkInMs = toTimestampMs(rec.checkIn);
      if (checkInMs === null) continue;
      const rawDurMinutes = Number(rec.duration);

      if (Number.isFinite(rawDurMinutes) && rawDurMinutes > 0) {
        // Record has a stored duration even though checkOut timestamp is missing
        if (checkInMs < periodStartMs || checkInMs >= periodEndMsExclusive) continue;
        shiftCount++;
        if (rec.needsReview) flaggedCount++;
        const rawHrs = rawDurMinutes / 60;
        const localDate = getLocalDatePartsInTz(new Date(checkInMs), tz).dateStr;
        const alreadyUsedBreakHrs = dailyBreakAllowanceUsed.get(localDate) || 0;
        const remainingBreakHrs = Math.max(0, maxBreakHrs - alreadyUsedBreakHrs);
        const breakHrs =
          remainingBreakHrs > 0 && rawHrs > remainingBreakHrs
            ? remainingBreakHrs
            : 0;
        if (breakHrs > 0) {
          dailyBreakAllowanceUsed.set(localDate, alreadyUsedBreakHrs + breakHrs);
        }
        const netHrs = Math.max(0, rawHrs - breakHrs);
        rawWorkedHours += rawHrs;
        unpaidBreakHoursDeducted += breakHrs;
        netWorkedHours += netHrs;
        const pId = rec.projectId || 'none';
        projectHours[pId] = (projectHours[pId] || 0) + netHrs;
        dailyWorkedHours.set(localDate, (dailyWorkedHours.get(localDate) || 0) + netHrs);
        attendedDates.add(localDate);
        completeWorkedDates.add(localDate);
      } else {
        // Missing check-out: flag for review, NEVER silently count as unpaid absence
        if (checkInMs < periodStartMs || checkInMs >= periodEndMsExclusive) continue;
        shiftCount++;
        incompleteShiftCount++;
        flaggedCount++;
        const localDate = getLocalDatePartsInTz(new Date(checkInMs), tz).dateStr;
        attendedDates.add(localDate);
        incompleteDates.add(localDate);
      }
    }

    if (incompleteShiftCount > 0) {
      empWarnings.push({
        code: 'MISSING_CHECKOUT',
        severity: 'warning',
        userId: user.id,
        employeeName: user.name,
        message: `${incompleteShiftCount} shift(s) missing check-out timestamp. Flagged for admin review (not auto-charged as absence).`,
      });
    } else if (flaggedCount > 0) {
      empWarnings.push({
        code: 'FLAGGED_ATTENDANCE',
        severity: 'info',
        userId: user.id,
        employeeName: user.name,
        message: `${flaggedCount} attendance record(s) flagged for review.`,
      });
    }

    // Determine primary project ID by most hours worked, else 'none'
    let primaryProjectId = 'none';
    let maxProjectHrs = -1;
    for (const [pId, hrs] of Object.entries(projectHours)) {
      if (hrs > maxProjectHrs) {
        maxProjectHrs = hrs;
        primaryProjectId = pId;
      }
    }

    // ── Layer 2: Schedule & Calendar Compliance ─────────────────────────────
    const legacyHoursClass = classifyLegacyStandardHours(user.standardHours, user.standardHoursUnit);
    if (
      legacyHoursClass === 'ambiguous' &&
      !(Number(user.contractualMonthlyHours) > 0) &&
      !(Number(user.contractualDailyHours) > 0)
    ) {
      empWarnings.push({
        code: 'AMBIGUOUS_LEGACY_HOURS',
        severity: 'warning',
        userId: user.id,
        employeeName: user.name,
        message: `Legacy standardHours=${user.standardHours} has an ambiguous unit. Set explicit contractual daily/monthly hours on the employee profile.`,
      });
    }

    const explicitEmpMonthly = Number(user.contractualMonthlyHours) > 0 ? Number(user.contractualMonthlyHours) : null;
    const explicitEmpDaily = Number(user.contractualDailyHours) > 0 ? Number(user.contractualDailyHours) : null;
    const workingDaysSet = userShift?.workingDays?.length
      ? normalizeWorkingDaysSet(userShift.workingDays)
      : normalizeWorkingDaysSet(policy.defaultWorkingDays);
    const workingDaysPerWeek = workingDaysSet.size > 0 ? workingDaysSet.size : 5;

    let scheduleSource: PayrollEmployeeResult['scheduleSource'] = 'missing';
    let dailyScheduledHours = 0;

    if (explicitEmpDaily !== null) {
      scheduleSource = 'employee_override';
      dailyScheduledHours = explicitEmpDaily;
    } else if (explicitEmpMonthly !== null && userShift) {
      scheduleSource = 'employee_override';
      dailyScheduledHours = getShiftDailyHours(userShift, policy);
    } else if (explicitEmpMonthly !== null) {
      scheduleSource = 'employee_override';
      dailyScheduledHours = Number(policy.defaultDailyHours) || 8;
    } else if (policy.requiredHoursMode === 'shift_based') {
      if (userShift) {
        scheduleSource = 'shift';
        dailyScheduledHours = getShiftDailyHours(userShift, policy);
      } else {
        scheduleSource = 'missing';
        dailyScheduledHours = 0;
        if (hasActiveEmployment) {
          empWarnings.push({
            code: 'MISSING_SCHEDULE',
            severity: 'warning',
            userId: user.id,
            employeeName: user.name,
            message: 'No shift assigned and company uses shift-based expected hours. Zero fictitious absence generated.',
          });
        }
      }
    } else if (policy.requiredHoursMode === 'fixed_monthly') {
      if (policy.fixedMonthlyRequiredHours && policy.fixedMonthlyRequiredHours > 0) {
        scheduleSource = 'fixed_monthly';
        dailyScheduledHours = Number(policy.defaultDailyHours) || 8;
      } else {
        scheduleSource = 'missing';
        if (hasActiveEmployment) {
          empWarnings.push({
            code: 'MISSING_SCHEDULE',
            severity: 'warning',
            userId: user.id,
            employeeName: user.name,
            message: 'Company uses fixed monthly hours mode, but no monthly hours target is configured.',
          });
        }
      }
    } else {
      // employee_override mode
      scheduleSource = userShift ? 'shift' : 'missing';
      dailyScheduledHours = userShift ? getShiftDailyHours(userShift, policy) : 0;
      if (!userShift && hasActiveEmployment) {
        empWarnings.push({
          code: 'MISSING_SCHEDULE',
          severity: 'warning',
          userId: user.id,
          employeeName: user.name,
          message: 'Employee has no explicit contractual hours override or assigned shift.',
        });
      }
    }

    const periodDates = hasActiveEmployment ? enumerateIsoDates(activeStart, activeEnd) : [];
    let scheduledWorkDaysFullPeriod = 0;
    let scheduledWorkDaysUpToEval = 0;
    let holidayDays = 0;
    let restDays = 0;
    let paidLeaveDays = 0;
    let unpaidLeaveDays = 0;
    let unauthorizedAbsentDays = 0;
    let daysWorked = 0;
    let expectedHoursForWorkedDays = 0;
    let shortHoursOnWorkedDays = 0;
    let holidayWorkedHours = 0;
    let restDayWorkedHours = 0;
    let dailyOvertimeAccum = 0;
    const weeklyWorkedHours = new Map<string, number>();

    const graceHours = Math.max(0, Number(policy.graceLateMinutes) || 0) / 60;
    const hasValidScheduleForAbsence = scheduleSource !== 'missing' && policy.isConfigured;

    for (const dateStr of periodDates) {
      const weekday = getWeekdayNameFromIso(dateStr).toLowerCase();
      const isRestDay = !workingDaysSet.has(weekday);
      const isHoliday = holidayDates.has(dateStr);
      const leaveStatus = evaluateLeaveDate(dateStr, user, userLeaves);
      const workedHrs = dailyWorkedHours.get(dateStr) || 0;
      const wasAttended = attendedDates.has(dateStr);
      const isIncompleteOnly = incompleteDates.has(dateStr) && !completeWorkedDates.has(dateStr);
      const isFuture = Boolean(evalEnd) ? dateStr > evalEnd : policy.excludeFutureDatesInActivePeriod && dateStr > todayLocalIso;

      if (wasAttended) {
        daysWorked++;
      }

      if (isHoliday) {
        holidayDays++;
        if (workedHrs > 0) holidayWorkedHours += workedHrs;
        continue;
      }

      if (isRestDay) {
        restDays++;
        if (workedHrs > 0) restDayWorkedHours += workedHrs;
        continue;
      }

      // Scheduled working day
      scheduledWorkDaysFullPeriod++;
      if (!isFuture) scheduledWorkDaysUpToEval++;

      if (leaveStatus === 'paid') {
        paidLeaveDays++;
        continue;
      }

      if (leaveStatus === 'unpaid') {
        unpaidLeaveDays++;
        continue;
      }

      if (workedHrs > 0) {
        expectedHoursForWorkedDays += dailyScheduledHours;
        const diffDay = dailyScheduledHours - workedHrs;
        if (diffDay > graceHours && !isIncompleteOnly) {
          shortHoursOnWorkedDays += diffDay;
        }
        const dailyOtThresh =
          policy.overtimeDailyThresholdHours > 0
            ? policy.overtimeDailyThresholdHours
            : dailyScheduledHours || 8;
        if (workedHrs > dailyOtThresh) {
          dailyOvertimeAccum += workedHrs - dailyOtThresh;
        }
        const wk = getIsoWeekKey(dateStr);
        weeklyWorkedHours.set(wk, (weeklyWorkedHours.get(wk) || 0) + workedHrs);
      } else if (isIncompleteOnly) {
        // Incomplete shift (missing check-out): do NOT mark as unauthorized absence unless policy forces it
        if (policy.treatMissingCheckoutAsAbsence && hasValidScheduleForAbsence && !isFuture) {
          unauthorizedAbsentDays++;
        }
      } else if (!isFuture && hasValidScheduleForAbsence) {
        unauthorizedAbsentDays++;
      }
    }

    // Add manual unpaid leave days from adjustments if supplied
    const manualUnpaidLeave = Math.max(0, Number(adj.unpaidLeaveDays) || 0);
    unpaidLeaveDays += manualUnpaidLeave;

    // Determine period scheduled hours (explicitly separated from hourly-rate divisor!)
    let scheduledHours = 0;
    if (explicitEmpMonthly !== null) {
      scheduledHours =
        isProrated && policy.prorateNewHiresAndLeavers && period.calendarDays > 0
          ? explicitEmpMonthly * (employmentActiveDays / period.calendarDays)
          : explicitEmpMonthly;
    } else if (policy.requiredHoursMode === 'fixed_monthly' && policy.fixedMonthlyRequiredHours) {
      scheduledHours =
        isProrated && policy.prorateNewHiresAndLeavers && period.calendarDays > 0
          ? policy.fixedMonthlyRequiredHours * (employmentActiveDays / period.calendarDays)
          : policy.fixedMonthlyRequiredHours;
    } else if (scheduleSource !== 'missing') {
      const effectiveScheduledDays = Math.max(0, scheduledWorkDaysFullPeriod - (policy.includeHolidaysAsPaid ? 0 : holidayDays));
      scheduledHours = effectiveScheduledDays * dailyScheduledHours;
    }

    // Manual absent days adjustment — never double-deduct silently or overlap with leave!
    const manualAbsentDays = hasActiveEmployment ? Math.max(0, Number(adj.absentDays) || 0) : 0;
    let totalChargedAbsentDays = unauthorizedAbsentDays;
    if (policy.manualAbsentMode === 'override' && manualAbsentDays > 0) {
      totalChargedAbsentDays = manualAbsentDays;
      empWarnings.push({
        code: 'MANUAL_ABSENCE_OVERRIDE',
        severity: 'info',
        userId: user.id,
        employeeName: user.name,
        message: `Manual absent override (${manualAbsentDays} day(s)) replaced auto-detected absence (${unauthorizedAbsentDays} day(s)).`,
      });
    } else if (manualAbsentDays > 0) {
      const maxCap =
        scheduledWorkDaysFullPeriod > 0
          ? Math.max(0, scheduledWorkDaysFullPeriod - paidLeaveDays - unpaidLeaveDays)
          : Math.max(0, period.calendarDays - paidLeaveDays - unpaidLeaveDays);
      totalChargedAbsentDays = Math.min(maxCap, unauthorizedAbsentDays + manualAbsentDays);
    }

    // Weekly OT accumulation
    let weeklyOvertimeAccum = 0;
    const weeklyThresh = Math.max(0, Number(policy.overtimeWeeklyThresholdHours) || 40);
    for (const hrs of weeklyWorkedHours.values()) {
      if (hrs > weeklyThresh) weeklyOvertimeAccum += hrs - weeklyThresh;
    }

    const periodExcessHours = scheduledHours > 0 ? Math.max(0, netWorkedHours - scheduledHours) : 0;

    let rawOvertimeHours = 0;
    if (policy.overtimeThresholdMode === 'daily') {
      rawOvertimeHours = dailyOvertimeAccum;
    } else if (policy.overtimeThresholdMode === 'weekly') {
      rawOvertimeHours = weeklyOvertimeAccum;
    } else {
      rawOvertimeHours = periodExcessHours;
    }

    // Optional OT offsetting against short hours (ONLY if policy explicitly opts in)
    let shortHours = shortHoursOnWorkedDays;
    if (policy.absenceDeductionMode === 'by_hour') {
      // Strictly use unauthorized/charged absent days so holidays, rest days, approved leave,
      // and incomplete check-outs are NEVER double-deducted or masked by rest-day shifts.
      const missedDaysHours = totalChargedAbsentDays * dailyScheduledHours;
      shortHours = shortHoursOnWorkedDays + missedDaysHours;
    }
    if (policy.allowOvertimeOffsetAbsence && rawOvertimeHours > 0 && shortHours > 0) {
      const offset = Math.min(rawOvertimeHours, shortHours);
      rawOvertimeHours -= offset;
      shortHours -= offset;
    }

    // OT eligibility: explicit employee override -> legacy !disableOvertime -> true
    const empOtEligible =
      typeof user.overtimeEligible === 'boolean'
        ? user.overtimeEligible
        : typeof user.disableOvertime === 'boolean'
          ? !user.disableOvertime
          : true;

    const overtimeApplied = Boolean(hasActiveEmployment && policy.isConfigured && policy.overtimeEnabled && empOtEligible);
    let approvedOvertimeHours = 0;
    let overtimeAdjustmentHours = 0;
    if (overtimeApplied) {
      if (policy.overtimeRequiresApproval) {
        if (adj.approvedOvertimeHours !== undefined && adj.approvedOvertimeHours !== null) {
          const requestedApproved = Math.max(0, Number(adj.approvedOvertimeHours) || 0);
          if (requestedApproved > rawOvertimeHours + 0.001) {
            approvedOvertimeHours = rawOvertimeHours;
            empWarnings.push({
              code: 'OVERTIME_APPROVAL_EXCEEDS_RECORDED',
              severity: 'warning',
              userId: user.id,
              employeeName: user.name,
              message: `Approved overtime (${roundHours(requestedApproved)}h) exceeds recorded overtime (${roundHours(rawOvertimeHours)}h) and was capped at ${roundHours(rawOvertimeHours)}h. Use Authorized OT Adjustment with a written reason for extra hours.`,
            });
          } else {
            approvedOvertimeHours = requestedApproved;
          }
        } else {
          approvedOvertimeHours = 0;
          if (rawOvertimeHours > 0.01) {
            empWarnings.push({
              code: 'OVERTIME_PENDING_APPROVAL',
              severity: 'warning',
              userId: user.id,
              employeeName: user.name,
              message: `${roundHours(rawOvertimeHours)}h detected overtime requires manager approval before payment.`,
            });
          }
        }
      } else {
        approvedOvertimeHours = rawOvertimeHours;
      }

      // Separately authorized manual overtime adjustment beyond recorded overtime
      const requestedExtraOt =
        adj.overtimeAdjustmentHours !== undefined && adj.overtimeAdjustmentHours !== null
          ? Math.max(0, Number(adj.overtimeAdjustmentHours) || 0)
          : 0;
      if (requestedExtraOt > 0.001) {
        const adjReason = String(adj.overtimeAdjustmentReason || '').trim();
        if (adjReason.length >= 3) {
          overtimeAdjustmentHours = requestedExtraOt;
          empWarnings.push({
            code: 'OVERTIME_ADJUSTMENT_APPLIED',
            severity: 'info',
            userId: user.id,
            employeeName: user.name,
            message: `Authorized extra overtime adjustment of ${roundHours(overtimeAdjustmentHours)}h applied: ${adjReason}`,
          });
        } else {
          overtimeAdjustmentHours = 0;
          empWarnings.push({
            code: 'OVERTIME_ADJUSTMENT_MISSING_REASON',
            severity: 'warning',
            userId: user.id,
            employeeName: user.name,
            message: `Manual overtime adjustment of ${roundHours(requestedExtraOt)}h was not paid because a written reason (min 3 characters) is required.`,
          });
        }
      }
    }

    const totalPayableOvertimeHours = approvedOvertimeHours + overtimeAdjustmentHours;
    const normalHours = Math.max(0, netWorkedHours - approvedOvertimeHours);

    // ── Layer 3: Compensation & Rates ───────────────────────────────────────
    const rawBasic = hasActiveEmployment && user.basicSalary !== undefined && user.basicSalary !== null ? Number(user.basicSalary) : 0;
    const basicSalaryProvided = hasActiveEmployment && Number.isFinite(rawBasic) && rawBasic > 0;
    const basicSalary = basicSalaryProvided ? rawBasic : 0;
    const housingAllowance = hasActiveEmployment ? Math.max(0, Number(user.housingAllowance) || 0) : 0;
    const otherAllowances = hasActiveEmployment ? Math.max(0, Number(user.otherAllowances) || 0) : 0;
    const explicitGross = hasActiveEmployment ? Math.max(0, Number(user.grossSalary) || 0) : 0;
    const grossSalary = hasActiveEmployment ? (explicitGross > 0 ? explicitGross : (basicSalary + housingAllowance + otherAllowances)) : 0;
    const fixedDeductions = hasActiveEmployment && policy.isConfigured ? Math.max(0, Number(user.fixedDeductions) || 0) : 0;
    const otherDeductions = hasActiveEmployment && policy.isConfigured ? Math.max(0, Number(adj.otherDeductions) || 0) : 0;
    const reimbursements = hasActiveEmployment ? Math.max(0, Number(adj.reimbursements) || 0) : 0;
    const additionalEarnings = hasActiveEmployment ? Math.max(0, Number(adj.additionalEarnings) || 0) : 0;

    if (hasActiveEmployment && grossSalary <= 0 && policy.isConfigured) {
      empWarnings.push({
        code: 'MISSING_GROSS_SALARY',
        severity: 'warning',
        userId: user.id,
        employeeName: user.name,
        message: 'No salary configured for this employee.',
      });
    } else if (hasActiveEmployment && grossSalary > 0 && !basicSalaryProvided) {
      empWarnings.push({
        code: 'MISSING_BASIC_SALARY',
        severity: 'warning',
        userId: user.id,
        employeeName: user.name,
        message: 'Actual basic salary is missing. TeamFlow will never estimate basic salary as gross / 1.35.',
      });
    }

    // Daily rate divisor (explicitly configurable, div-by-zero guarded)
    let dailyRateDivisor = 0;
    if (policy.dailyRateBasis === 'fixed_30') {
      dailyRateDivisor = 30;
    } else if (policy.dailyRateBasis === 'calendar_days') {
      dailyRateDivisor = period.calendarDays;
    } else {
      dailyRateDivisor = scheduledWorkDaysFullPeriod;
    }

    // Hourly rate divisor (explicitly separated from expected hours, div-by-zero guarded)
    let hourlyRateDivisor = 0;
    if (policy.hourlyRateBasis === 'fixed_monthly_hours') {
      hourlyRateDivisor = Number(policy.fixedMonthlyHoursDivisor) || 0;
    } else if (policy.hourlyRateBasis === 'daily_hours_x_daily_denom') {
      const dh = explicitEmpDaily ?? (userShift ? getShiftDailyHours(userShift, policy) : policy.defaultDailyHours);
      hourlyRateDivisor = dailyRateDivisor * (dh > 0 ? dh : 0);
    } else {
      hourlyRateDivisor = scheduledHours;
    }

    if ((dailyRateDivisor <= 0 || hourlyRateDivisor <= 0) && grossSalary > 0 && policy.isConfigured) {
      empWarnings.push({
        code: 'ZERO_DENOMINATOR_GUARD',
        severity: 'warning',
        userId: user.id,
        employeeName: user.name,
        message: 'Rate divisor resolved to 0. Affected daily/hourly rates safely defaulted to 0.',
      });
    }

    const dailyRate = dailyRateDivisor > 0 ? grossSalary / dailyRateDivisor : 0;
    const grossHourlyRate = hourlyRateDivisor > 0 ? grossSalary / hourlyRateDivisor : 0;
    const basicHourlyRate = hourlyRateDivisor > 0 && basicSalaryProvided ? basicSalary / hourlyRateDivisor : 0;

    // Overtime hourly rate formula
    let overtimeHourlyRate = 0;
    let hasMissingBasicForFormula = false;
    const formulaNeedsBasic =
      policy.overtimeFormula === 'saudi_gross_plus_half_basic' ||
      policy.overtimeFormula === 'basic_multiplier';

    if (formulaNeedsBasic && !basicSalaryProvided && grossSalary > 0 && policy.requireBasicSalaryForBasicFormulas) {
      hasMissingBasicForFormula = true;
      overtimeHourlyRate = 0;
    } else if (policy.overtimeFormula === 'saudi_gross_plus_half_basic') {
      overtimeHourlyRate = grossHourlyRate + 0.5 * basicHourlyRate;
    } else if (policy.overtimeFormula === 'basic_multiplier') {
      overtimeHourlyRate = basicHourlyRate * Math.max(0, Number(policy.overtimeMultiplier) || 1.5);
    } else if (policy.overtimeFormula === 'custom_hourly_rate') {
      overtimeHourlyRate = Math.max(0, Number(policy.overtimeCustomHourlyRate) || 0);
    } else {
      overtimeHourlyRate = grossHourlyRate * Math.max(0, Number(policy.overtimeMultiplier) || 1.5);
    }

    const holidayMultiplier =
      policy.overtimeHolidayMultiplier && policy.overtimeHolidayMultiplier > 0
        ? policy.overtimeHolidayMultiplier
        : null;
    const holidayOvertimeHourlyRate = holidayMultiplier ? grossHourlyRate * holidayMultiplier : 0;

    // Mid-period hire / termination proration adjustment (requires configured policy)
    const prorationAdjustmentRaw =
      policy.isConfigured && isProrated && policy.prorateNewHiresAndLeavers && period.calendarDays > 0 && grossSalary > 0
        ? grossSalary - (grossSalary * (employmentActiveDays / period.calendarDays))
        : 0;

    // Deductions eligibility
    const empDedEligible =
      typeof user.disableDeductions === 'boolean' ? !user.disableDeductions : true;
    const deductionsApplied = Boolean(hasActiveEmployment && policy.isConfigured && policy.deductionsEnabled && empDedEligible);

    let absenceDeductionRaw = 0;
    let shortHoursDeductionRaw = 0;
    const unpaidLeaveDeductionRaw =
      hasActiveEmployment && policy.isConfigured && unpaidLeaveDays > 0 ? unpaidLeaveDays * dailyRate : 0;

    if (deductionsApplied) {
      if (policy.absenceDeductionMode === 'by_day') {
        absenceDeductionRaw = totalChargedAbsentDays * dailyRate;
        shortHoursDeductionRaw = 0;
      } else if (policy.absenceDeductionMode === 'by_hour') {
        absenceDeductionRaw = 0;
        shortHoursDeductionRaw = shortHours > 0.01 ? shortHours * grossHourlyRate : 0;
      } else {
        // day_plus_late_hours: NO double deduction — full absent days use dailyRate,
        // shortHours ONLY counts shortfall on worked days!
        absenceDeductionRaw = totalChargedAbsentDays * dailyRate;
        shortHoursDeductionRaw = shortHoursOnWorkedDays > 0.01 ? shortHoursOnWorkedDays * grossHourlyRate : 0;
      }
    }

    const overtimePayRaw =
      overtimeApplied && !hasMissingBasicForFormula && totalPayableOvertimeHours > 0.01
        ? totalPayableOvertimeHours * overtimeHourlyRate
        : 0;

    const holidayOvertimePayRaw =
      overtimeApplied &&
      holidayMultiplier !== null &&
      !policy.overtimeRequiresApproval &&
      (holidayWorkedHours + restDayWorkedHours) > 0.01
        ? (holidayWorkedHours + restDayWorkedHours) * holidayOvertimeHourlyRate
        : 0;

    // Consistent rounding at totals so every column reconciles with net payable
    const r = (v: number) => roundMoney(v, policy.roundingMode);
    const prorationAdjustment = r(prorationAdjustmentRaw);
    const absenceDeduction = r(absenceDeductionRaw);
    const shortHoursDeduction = r(shortHoursDeductionRaw);
    const unpaidLeaveDeduction = r(unpaidLeaveDeductionRaw);
    const attendanceDeductionTotal = r(absenceDeduction + shortHoursDeduction + unpaidLeaveDeduction);
    const fixedDeductionsRounded = r(fixedDeductions);
    const otherDeductionsRounded = r(otherDeductions);
    const totalDeductions = r(prorationAdjustment + attendanceDeductionTotal + fixedDeductionsRounded + otherDeductionsRounded);
    const overtimePay = r(overtimePayRaw + holidayOvertimePayRaw);
    const holidayOvertimePay = r(holidayOvertimePayRaw);
    const additionalEarningsRounded = r(additionalEarnings);
    const reimbursementsRounded = r(reimbursements);
    const grossPayable = r(grossSalary + overtimePay + additionalEarningsRounded + reimbursementsRounded);
    const netPayable = r(grossPayable - totalDeductions);

    employeeResults.push({
      userId: user.id,
      employeeId: user.employeeId || '',
      name: user.name || '',
      department: user.department || '',
      projectId: primaryProjectId,
      projectHours: Object.fromEntries(
        Object.entries(projectHours).map(([k, v]) => [k, roundHours(v)])
      ),

      activeStartDate: hasActiveEmployment ? activeStart : null,
      activeEndDate: hasActiveEmployment ? activeEnd : null,
      isProrated,
      employmentActiveDays,

      shiftCount,
      incompleteShiftCount,
      flaggedCount,
      rawWorkedHours: roundHours(rawWorkedHours),
      unpaidBreakHoursDeducted: roundHours(unpaidBreakHoursDeducted),
      netWorkedHours: roundHours(netWorkedHours),

      scheduleSource,
      workingDaysPerWeek,
      scheduledWorkDays: scheduledWorkDaysFullPeriod,
      daysWorked,
      holidayDays,
      restDays,
      paidLeaveDays,
      unpaidLeaveDays,
      unauthorizedAbsentDays,
      manualAbsentDays,
      totalChargedAbsentDays,
      scheduledHours: roundHours(scheduledHours),
      expectedHoursForWorkedDays: roundHours(expectedHoursForWorkedDays),
      shortHours: roundHours(shortHours),
      normalHours: roundHours(normalHours),
      rawOvertimeHours: roundHours(rawOvertimeHours),
      approvedOvertimeHours: roundHours(approvedOvertimeHours),
      overtimeAdjustmentHours: roundHours(overtimeAdjustmentHours),
      totalPayableOvertimeHours: roundHours(totalPayableOvertimeHours),
      holidayWorkedHours: roundHours(holidayWorkedHours),
      restDayWorkedHours: roundHours(restDayWorkedHours),
      hoursDiff: roundHours(netWorkedHours - scheduledHours),

      basicSalary: r(basicSalary),
      basicSalaryProvided,
      housingAllowance: r(housingAllowance),
      otherAllowances: r(otherAllowances),
      grossSalary: r(grossSalary),
      dailyRateDivisor: roundHours(dailyRateDivisor),
      hourlyRateDivisor: roundHours(hourlyRateDivisor),
      dailyRate: roundMoney(dailyRate, 'two_decimals'),
      grossHourlyRate: roundMoney(grossHourlyRate, 'two_decimals'),
      basicHourlyRate: roundMoney(basicHourlyRate, 'two_decimals'),
      overtimeHourlyRate: roundMoney(overtimeHourlyRate, 'two_decimals'),
      holidayOvertimeHourlyRate: roundMoney(holidayOvertimeHourlyRate, 'two_decimals'),

      prorationAdjustment,
      absenceDeduction,
      shortHoursDeduction,
      unpaidLeaveDeduction,
      attendanceDeductionTotal,
      fixedDeductions: fixedDeductionsRounded,
      otherDeductions: otherDeductionsRounded,
      totalDeductions,
      overtimePay,
      holidayOvertimePay,
      additionalEarnings: additionalEarningsRounded,
      reimbursements: reimbursementsRounded,
      grossPayable,
      netPayable,

      deductionsApplied,
      overtimeApplied,
      hasMissingBasicForFormula,
      warnings: empWarnings,
      adjustments: {
        ...adj,
        otherDeductions: otherDeductionsRounded,
        reimbursements: reimbursementsRounded,
        additionalEarnings: additionalEarningsRounded,
      },
    });
  }

  const rTot = (v: number) => roundMoney(v, policy.roundingMode);
  const totals: PayrollCalculationTotals = {
    employeeCount: employeeResults.length,
    totalWorkedHours: roundHours(employeeResults.reduce((s, e) => s + e.netWorkedHours, 0)),
    totalScheduledHours: roundHours(employeeResults.reduce((s, e) => s + e.scheduledHours, 0)),
    totalShortHours: roundHours(employeeResults.reduce((s, e) => s + e.shortHours, 0)),
    totalApprovedOvertimeHours: roundHours(employeeResults.reduce((s, e) => s + e.approvedOvertimeHours, 0)),
    totalOvertimeAdjustmentHours: roundHours(employeeResults.reduce((s, e) => s + e.overtimeAdjustmentHours, 0)),
    totalPayableOvertimeHours: roundHours(employeeResults.reduce((s, e) => s + e.totalPayableOvertimeHours, 0)),
    totalAbsentDays: roundHours(employeeResults.reduce((s, e) => s + e.totalChargedAbsentDays, 0)),
    totalIncompleteShifts: employeeResults.reduce((s, e) => s + e.incompleteShiftCount, 0),
    totalGrossSalary: rTot(employeeResults.reduce((s, e) => s + e.grossSalary, 0)),
    totalProrationAdjustment: rTot(employeeResults.reduce((s, e) => s + e.prorationAdjustment, 0)),
    totalAbsenceDeduction: rTot(employeeResults.reduce((s, e) => s + e.absenceDeduction, 0)),
    totalShortHoursDeduction: rTot(employeeResults.reduce((s, e) => s + e.shortHoursDeduction, 0)),
    totalUnpaidLeaveDeduction: rTot(employeeResults.reduce((s, e) => s + e.unpaidLeaveDeduction, 0)),
    totalFixedDeductions: rTot(employeeResults.reduce((s, e) => s + e.fixedDeductions, 0)),
    totalOtherDeductions: rTot(employeeResults.reduce((s, e) => s + e.otherDeductions, 0)),
    totalDeductions: rTot(employeeResults.reduce((s, e) => s + e.totalDeductions, 0)),
    totalOvertimePay: rTot(employeeResults.reduce((s, e) => s + e.overtimePay, 0)),
    totalAdditionalEarnings: rTot(employeeResults.reduce((s, e) => s + e.additionalEarnings, 0)),
    totalReimbursements: rTot(employeeResults.reduce((s, e) => s + e.reimbursements, 0)),
    totalNetPayable: rTot(employeeResults.reduce((s, e) => s + e.netPayable, 0)),
  };

  return {
    companyId: String(companyId || '').trim().toUpperCase(),
    period,
    policySnapshot: { ...policy },
    employees: employeeResults,
    totals,
    warnings: globalWarnings,
    generatedAt: referenceNow.toISOString(),
  };
}

function csvCell(value: unknown): string {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Unified CSV export generated strictly from PayrollCalculationResult.
 * Guarantees 100% reconciliation with the on-screen report and print view.
 */
export function formatPayrollCsv(
  result: PayrollCalculationResult,
  options?: CsvExportOptions
): string {
  const cur = options?.currencyLabel || result.policySnapshot.currency || 'USD';
  const headers = [
    'Employee ID',
    'Employee Name',
    'Department',
    'Period Key',
    'Period Start',
    'Period End',
    'Shifts',
    'Incomplete Shifts',
    'Worked Hours',
    'Scheduled Hours',
    'Short Hours',
    'Recorded OT Hours',
    'Approved Recorded OT Hours',
    'Authorized OT Adjustment Hours',
    'Total Payable OT Hours',
    'Days Worked',
    'Paid Leave Days',
    'Unpaid Leave Days',
    'Absent Days (Charged)',
    `Gross Salary (${cur})`,
    `Basic Salary (${cur})`,
    `Housing (${cur})`,
    `Other Allowances (${cur})`,
    'Daily Rate',
    'Hourly Rate',
    `Proration Ded. (${cur})`,
    `Absence Ded. (${cur})`,
    `Short Hours Ded. (${cur})`,
    `Unpaid Leave Ded. (${cur})`,
    `Fixed Ded. (${cur})`,
    `Other Ded. (${cur})`,
    `Total Deductions (${cur})`,
    `Overtime Pay (${cur})`,
    `Additional Earnings (${cur})`,
    `Reimbursements (${cur})`,
    `Net Payable (${cur})`,
  ];

  const rows = result.employees.map(emp => [
    emp.employeeId,
    emp.name,
    emp.department,
    result.period.periodKey,
    result.period.startDate,
    result.period.endDate,
    emp.shiftCount,
    emp.incompleteShiftCount,
    emp.netWorkedHours.toFixed(2),
    emp.scheduledHours.toFixed(2),
    emp.shortHours.toFixed(2),
    emp.rawOvertimeHours.toFixed(2),
    emp.approvedOvertimeHours.toFixed(2),
    (emp.overtimeAdjustmentHours ?? 0).toFixed(2),
    (emp.totalPayableOvertimeHours ?? emp.approvedOvertimeHours).toFixed(2),
    emp.daysWorked,
    emp.paidLeaveDays,
    emp.unpaidLeaveDays,
    emp.totalChargedAbsentDays,
    emp.grossSalary.toFixed(2),
    emp.basicSalary.toFixed(2),
    emp.housingAllowance.toFixed(2),
    emp.otherAllowances.toFixed(2),
    emp.dailyRate.toFixed(2),
    emp.grossHourlyRate.toFixed(2),
    emp.prorationAdjustment.toFixed(2),
    emp.absenceDeduction.toFixed(2),
    emp.shortHoursDeduction.toFixed(2),
    emp.unpaidLeaveDeduction.toFixed(2),
    emp.fixedDeductions.toFixed(2),
    emp.otherDeductions.toFixed(2),
    emp.totalDeductions.toFixed(2),
    emp.overtimePay.toFixed(2),
    emp.additionalEarnings.toFixed(2),
    emp.reimbursements.toFixed(2),
    emp.netPayable.toFixed(2),
  ]);

  const totalRow = [
    'TOTAL',
    `${result.totals.employeeCount} employees`,
    '',
    result.period.periodKey,
    result.period.startDate,
    result.period.endDate,
    '',
    result.totals.totalIncompleteShifts,
    result.totals.totalWorkedHours.toFixed(2),
    result.totals.totalScheduledHours.toFixed(2),
    result.totals.totalShortHours.toFixed(2),
    roundHours(result.employees.reduce((s, e) => s + e.rawOvertimeHours, 0)).toFixed(2),
    result.totals.totalApprovedOvertimeHours.toFixed(2),
    roundHours(result.totals.totalOvertimeAdjustmentHours ?? result.employees.reduce((s, e) => s + (e.overtimeAdjustmentHours ?? 0), 0)).toFixed(2),
    roundHours(result.totals.totalPayableOvertimeHours ?? result.employees.reduce((s, e) => s + (e.totalPayableOvertimeHours ?? e.approvedOvertimeHours), 0)).toFixed(2),
    '',
    '',
    '',
    result.totals.totalAbsentDays,
    result.totals.totalGrossSalary.toFixed(2),
    '',
    '',
    '',
    '',
    '',
    result.totals.totalProrationAdjustment.toFixed(2),
    result.totals.totalAbsenceDeduction.toFixed(2),
    result.totals.totalShortHoursDeduction.toFixed(2),
    result.totals.totalUnpaidLeaveDeduction.toFixed(2),
    result.totals.totalFixedDeductions.toFixed(2),
    result.totals.totalOtherDeductions.toFixed(2),
    result.totals.totalDeductions.toFixed(2),
    result.totals.totalOvertimePay.toFixed(2),
    result.totals.totalAdditionalEarnings.toFixed(2),
    result.totals.totalReimbursements.toFixed(2),
    result.totals.totalNetPayable.toFixed(2),
  ];

  return [headers, ...rows, totalRow].map(row => row.map(csvCell).join(',')).join('\r\n');
}

/**
 * Pure interactive preview calculator used inside Admin Payroll Settings.
 * Never mutates Firestore or production records.
 */
export function previewPayrollExample(
  policy: PayrollPolicy,
  sample: {
    monthlyGross?: number;
    monthlyBasic?: number;
    calendarDays?: number;
    scheduledWorkDays?: number;
    dailyHours?: number;
    absentDays?: number;
    shortHours?: number;
    overtimeHours?: number;
  }
): {
  dailyRateDivisor: number;
  hourlyRateDivisor: number;
  dailyRate: number;
  grossHourlyRate: number;
  basicHourlyRate: number;
  overtimeHourlyRate: number;
  sampleAbsenceDeduction: number;
  sampleShortHoursDeduction: number;
  sampleOvertimePay: number;
  sampleNetPayable: number;
  missingBasicWarning: boolean;
} {
  const gross = Math.max(0, Number(sample.monthlyGross ?? 6000));
  const basic = Number(sample.monthlyBasic ?? 4500);
  const hasBasic = Number.isFinite(basic) && basic > 0;
  const calDays = Math.max(1, Number(sample.calendarDays ?? 30));
  const schedDays = Math.max(1, Number(sample.scheduledWorkDays ?? 22));
  const dailyHrs = Math.max(0, Number(sample.dailyHours ?? policy.defaultDailyHours ?? 8));

  const dailyRateDivisor =
    policy.dailyRateBasis === 'fixed_30'
      ? 30
      : policy.dailyRateBasis === 'calendar_days'
        ? calDays
        : schedDays;

  const hourlyRateDivisor =
    policy.hourlyRateBasis === 'fixed_monthly_hours'
      ? Math.max(0, Number(policy.fixedMonthlyHoursDivisor) || 0)
      : policy.hourlyRateBasis === 'daily_hours_x_daily_denom'
        ? dailyRateDivisor * dailyHrs
        : policy.requiredHoursMode === 'fixed_monthly' && policy.fixedMonthlyRequiredHours
          ? policy.fixedMonthlyRequiredHours
          : schedDays * dailyHrs;

  const dailyRate = dailyRateDivisor > 0 ? gross / dailyRateDivisor : 0;
  const grossHourlyRate = hourlyRateDivisor > 0 ? gross / hourlyRateDivisor : 0;
  const basicHourlyRate = hourlyRateDivisor > 0 && hasBasic ? basic / hourlyRateDivisor : 0;

  const needsBasic =
    policy.overtimeFormula === 'saudi_gross_plus_half_basic' ||
    policy.overtimeFormula === 'basic_multiplier';
  const missingBasicWarning = needsBasic && !hasBasic && policy.requireBasicSalaryForBasicFormulas;

  let overtimeHourlyRate = 0;
  if (!missingBasicWarning) {
    if (policy.overtimeFormula === 'saudi_gross_plus_half_basic') {
      overtimeHourlyRate = grossHourlyRate + 0.5 * basicHourlyRate;
    } else if (policy.overtimeFormula === 'basic_multiplier') {
      overtimeHourlyRate = basicHourlyRate * Math.max(0, Number(policy.overtimeMultiplier) || 1.5);
    } else if (policy.overtimeFormula === 'custom_hourly_rate') {
      overtimeHourlyRate = Math.max(0, Number(policy.overtimeCustomHourlyRate) || 0);
    } else {
      overtimeHourlyRate = grossHourlyRate * Math.max(0, Number(policy.overtimeMultiplier) || 1.5);
    }
  }

  const absent = Math.max(0, Number(sample.absentDays ?? 1));
  const shortHrs = Math.max(0, Number(sample.shortHours ?? 2));
  const otHrs = Math.max(0, Number(sample.overtimeHours ?? 4));

  const sampleAbsenceDeduction =
    policy.deductionsEnabled && policy.absenceDeductionMode !== 'by_hour'
      ? roundMoney(absent * dailyRate, policy.roundingMode)
      : 0;
  const sampleShortHoursDeduction =
    policy.deductionsEnabled && policy.absenceDeductionMode !== 'by_day'
      ? roundMoney(shortHrs * grossHourlyRate, policy.roundingMode)
      : 0;
  const sampleOvertimePay =
    policy.overtimeEnabled && !missingBasicWarning
      ? roundMoney(otHrs * overtimeHourlyRate, policy.roundingMode)
      : 0;
  const sampleNetPayable = roundMoney(
    gross - sampleAbsenceDeduction - sampleShortHoursDeduction + sampleOvertimePay,
    policy.roundingMode
  );

  return {
    dailyRateDivisor,
    hourlyRateDivisor,
    dailyRate: roundMoney(dailyRate, 'two_decimals'),
    grossHourlyRate: roundMoney(grossHourlyRate, 'two_decimals'),
    basicHourlyRate: roundMoney(basicHourlyRate, 'two_decimals'),
    overtimeHourlyRate: roundMoney(overtimeHourlyRate, 'two_decimals'),
    sampleAbsenceDeduction,
    sampleShortHoursDeduction,
    sampleOvertimePay,
    sampleNetPayable,
    missingBasicWarning,
  };
}
