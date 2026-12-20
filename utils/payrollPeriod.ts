import type {
  PayrollPeriodBounds,
  PayrollPolicy,
  PayrollPolicyVersion,
} from '../types.js';

export const ALL_WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

export const ENGLISH_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

/**
 * Default payroll policy for ANY new company.
 * Uses Calendar Month (1st -> last day of month), shift-based expected hours,
 * zero hardcoded 240-hour or 26–25 cutoff assumptions, and marks isConfigured=false
 * so attendance reporting works immediately while monetary payroll prompts admin setup.
 */
export function getDefaultPayrollPolicy(
  companyId: string,
  options?: { timezone?: string; currency?: string; effectiveFrom?: string }
): PayrollPolicy {
  const cid = String(companyId || '').trim().toUpperCase();
  return {
    companyId: cid,
    version: 1,
    effectiveFrom: options?.effectiveFrom || '2026-01-01',
    isConfigured: false,
    isLegacyDefault: true,
    presetName: 'standard_calendar',

    cycleType: 'calendar_month',
    cutoffStartDay: 1,
    shortMonthRule: 'clamp_last_day',
    timezone: options?.timezone || 'UTC',
    paymentDay: null,

    defaultWorkingDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
    requiredHoursMode: 'shift_based',
    defaultDailyHours: 8,
    defaultPaidBreakMinutes: 0,
    defaultUnpaidBreakMinutes: 0,
    fixedMonthlyRequiredHours: null,
    excludeFutureDatesInActivePeriod: true,

    currency: options?.currency || 'USD',
    roundingMode: 'two_decimals',
    dailyRateBasis: 'scheduled_working_days',
    hourlyRateBasis: 'scheduled_period_hours',
    fixedMonthlyHoursDivisor: null,
    prorateNewHiresAndLeavers: true,
    includeHolidaysAsPaid: true,

    deductionsEnabled: false,
    absenceDeductionMode: 'day_plus_late_hours',
    graceLateMinutes: 0,
    manualAbsentMode: 'additional',
    treatMissingCheckoutAsAbsence: false,

    overtimeEnabled: false,
    overtimeThresholdMode: 'daily',
    overtimeDailyThresholdHours: 8,
    overtimeWeeklyThresholdHours: 40,
    overtimeFormula: 'gross_multiplier',
    overtimeMultiplier: 1.5,
    overtimeCustomHourlyRate: null,
    overtimeHolidayMultiplier: null,
    overtimeRequiresApproval: true,
    allowOvertimeOffsetAbsence: false,

    requireBasicSalaryForBasicFormulas: true,
  };
}

/**
 * Explicit legacy policy preserving ABSAR's established payroll rules:
 * - 26th -> 25th custom cutoff cycle
 * - Asia/Riyadh timezone, SAR currency
 * - Sunday–Thursday + Saturday working week (Friday weekly rest day)
 * - Fixed 30-day daily denominator, 240-hour monthly hourly denominator
 * - Optional Saudi-style overtime formula (gross hourly + 50% of actual basic hourly)
 *
 * NOTE: Basic salary is NEVER silently fabricated as grossSalary / 1.35.
 * If basicSalary is missing, the unified engine emits a clear warning.
 */
export function buildAbsarLegacyPayrollPolicy(
  companyId = 'ABSAR',
  overrides?: Partial<PayrollPolicy>
): PayrollPolicy {
  const cid = String(companyId || 'ABSAR').trim().toUpperCase();
  return {
    companyId: cid,
    version: 1,
    effectiveFrom: '2020-01-01',
    isConfigured: true,
    isLegacyDefault: true,
    presetName: 'saudi_absar_legacy',

    cycleType: 'custom_cutoff',
    cutoffStartDay: 26,
    shortMonthRule: 'clamp_last_day',
    timezone: 'Asia/Riyadh',
    paymentDay: 28,

    defaultWorkingDays: ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'],
    requiredHoursMode: 'fixed_monthly',
    defaultDailyHours: 8,
    defaultPaidBreakMinutes: 0,
    defaultUnpaidBreakMinutes: 0,
    fixedMonthlyRequiredHours: 240,
    excludeFutureDatesInActivePeriod: true,

    currency: 'SAR',
    roundingMode: 'two_decimals',
    dailyRateBasis: 'fixed_30',
    hourlyRateBasis: 'fixed_monthly_hours',
    fixedMonthlyHoursDivisor: 240,
    prorateNewHiresAndLeavers: false,
    includeHolidaysAsPaid: true,

    deductionsEnabled: true,
    absenceDeductionMode: 'day_plus_late_hours',
    graceLateMinutes: 0,
    manualAbsentMode: 'additional',
    treatMissingCheckoutAsAbsence: false,

    overtimeEnabled: true,
    overtimeThresholdMode: 'scheduled_period',
    overtimeDailyThresholdHours: 8,
    overtimeWeeklyThresholdHours: 48,
    overtimeFormula: 'saudi_gross_plus_half_basic',
    overtimeMultiplier: 1.5,
    overtimeCustomHourlyRate: null,
    overtimeHolidayMultiplier: null,
    overtimeRequiresApproval: false,
    allowOvertimeOffsetAbsence: false,

    requireBasicSalaryForBasicFormulas: true,

    ...overrides,
  };
}

/**
 * Returns the synthesized fallback policy when no Firestore payroll_policies doc exists yet.
 * Preserves ABSAR automatically without writing to production Firestore.
 */
export function getFallbackPayrollPolicyForCompany(companyId: string): PayrollPolicy {
  const cid = String(companyId || '').trim().toUpperCase();
  if (cid === 'ABSAR') {
    return buildAbsarLegacyPayrollPolicy(cid);
  }
  return getDefaultPayrollPolicy(cid);
}

/**
 * Safely validates an IANA timezone string and falls back to 'UTC' if unsupported.
 */
export function normalizeTimezone(tz?: string | null): string {
  const candidate = String(tz || 'UTC').trim() || 'UTC';
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: candidate }).format(new Date(0));
    return candidate;
  } catch {
    return 'UTC';
  }
}

export interface LocalDateParts {
  year: number;
  month: number; // 1..12
  day: number;   // 1..31
  hour: number;  // 0..23
  minute: number;// 0..59
  second: number;// 0..59
  dateStr: string; // YYYY-MM-DD
  weekdayName: string; // 'Sunday'..'Saturday'
}

export function getLocalDatePartsInTz(date: Date, timezone: string): LocalDateParts {
  const tz = normalizeTimezone(timezone);
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'long',
    hour12: false,
  });

  const parts = formatter.formatToParts(date);
  const get = (type: string) => parts.find(p => p.type === type)?.value || '';
  const year = Number(get('year'));
  const month = Number(get('month'));
  const day = Number(get('day'));
  let hour = Number(get('hour'));
  if (hour === 24) hour = 0;
  const minute = Number(get('minute'));
  const second = Number(get('second'));
  const weekdayName = get('weekday') || 'Monday';
  const dateStr = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

  return { year, month, day, hour, minute, second, dateStr, weekdayName };
}

/**
 * Converts a local calendar date+time in an IANA timezone to a UTC timestamp (ms).
 * Uses iterative offset resolution so DST transitions are handled cleanly.
 */
export function zonedLocalToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timezone: string
): number {
  const tz = normalizeTimezone(timezone);
  const targetUtcAsLocal = Date.UTC(year, month - 1, day, hour, minute, second);
  let guess = targetUtcAsLocal;

  for (let i = 0; i < 3; i++) {
    const p = getLocalDatePartsInTz(new Date(guess), tz);
    const renderedAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const diff = targetUtcAsLocal - renderedAsUtc;
    guess += diff;
    if (diff === 0) break;
  }

  return guess;
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

export function parseIsoDate(dateStr: string): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateStr || '').trim());
  if (!match) {
    throw new Error(`Invalid ISO date string: "${dateStr}"`);
  }
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
}

export function formatIsoDate(year: number, month1Based: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month1Based).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function addDaysIso(dateStr: string, deltaDays: number): string {
  const { year, month, day } = parseIsoDate(dateStr);
  const dt = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return formatIsoDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function diffDaysInclusiveIso(startIso: string, endIso: string): number {
  if (endIso < startIso) return 0;
  const s = parseIsoDate(startIso);
  const e = parseIsoDate(endIso);
  const ms = Date.UTC(e.year, e.month - 1, e.day) - Date.UTC(s.year, s.month - 1, s.day);
  return Math.floor(ms / 86400000) + 1;
}

export function getWeekdayNameFromIso(dateStr: string): string {
  const { year, month, day } = parseIsoDate(dateStr);
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return ALL_WEEKDAYS[dow];
}

export function shiftYearMonth(year: number, month1Based: number, deltaMonths: number): { year: number; month: number } {
  const total = year * 12 + (month1Based - 1) + deltaMonths;
  const nextYear = Math.floor(total / 12);
  const nextMonth = ((total % 12) + 12) % 12 + 1;
  return { year: nextYear, month: nextMonth };
}

/**
 * Resolves the cutoff start date for a target (year, month) given startDay and shortMonthRule.
 * - clamp_last_day: e.g. startDay=31 in Feb 2026 -> 2026-02-28 (2024 -> 2024-02-29)
 * - rollover_next_month: e.g. startDay=31 in Feb 2026 -> 2026-03-03
 */
export function resolveCutoffDate(
  year: number,
  month1Based: number,
  startDay: number,
  shortMonthRule: PayrollPolicy['shortMonthRule']
): string {
  const safeDay = Math.max(1, Math.min(31, Math.floor(startDay || 1)));
  const maxDay = daysInMonth(year, month1Based);
  if (safeDay <= maxDay) {
    return formatIsoDate(year, month1Based, safeDay);
  }
  if (shortMonthRule === 'rollover_next_month') {
    const dt = new Date(Date.UTC(year, month1Based - 1, safeDay));
    return formatIsoDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  }
  return formatIsoDate(year, month1Based, maxDay);
}

/**
 * Computes exact inclusive period date boundaries for a canonical period key (YYYY-MM).
 *
 * Examples:
 * - calendar_month, '2026-02' -> 2026-02-01 .. 2026-02-28
 * - calendar_month, '2024-02' -> 2024-02-01 .. 2024-02-29 (leap year)
 * - custom_cutoff (startDay=26), '2026-12' -> 2026-11-26 .. 2026-12-25
 * - custom_cutoff (startDay=26), '2026-01' -> 2025-12-26 .. 2026-01-25 (year transition)
 */
export function getPayrollPeriodByKey(
  periodKey: string,
  policy: Pick<PayrollPolicy, 'cycleType' | 'cutoffStartDay' | 'shortMonthRule' | 'timezone' | 'paymentDay'>
): PayrollPeriodBounds {
  const match = /^(\d{4})-(\d{2})$/.exec(String(periodKey || '').trim());
  if (!match) {
    throw new Error(`Invalid payroll periodKey "${periodKey}". Expected YYYY-MM.`);
  }
  const year = Number(match[1]);
  const month1 = Number(match[2]);
  if (month1 < 1 || month1 > 12) {
    throw new Error(`Invalid month in periodKey "${periodKey}".`);
  }

  const tz = normalizeTimezone(policy.timezone);
  const cutoffStartDay =
    policy.cycleType === 'custom_cutoff'
      ? Math.max(1, Math.min(31, Math.floor(policy.cutoffStartDay || 1)))
      : 1;

  let startDate: string;
  let endDate: string;

  if (policy.cycleType === 'calendar_month' || cutoffStartDay === 1) {
    startDate = formatIsoDate(year, month1, 1);
    endDate = formatIsoDate(year, month1, daysInMonth(year, month1));
  } else {
    const prev = shiftYearMonth(year, month1, -1);
    startDate = resolveCutoffDate(prev.year, prev.month, cutoffStartDay, policy.shortMonthRule);
    const nextPeriodStart = resolveCutoffDate(year, month1, cutoffStartDay, policy.shortMonthRule);
    endDate = addDaysIso(nextPeriodStart, -1);
  }

  let paymentDate: string | null = null;
  if (policy.paymentDay && policy.paymentDay >= 1 && policy.paymentDay <= 31) {
    const clampedPayDay = Math.min(policy.paymentDay, daysInMonth(year, month1));
    paymentDate = formatIsoDate(year, month1, clampedPayDay);
  }

  return {
    periodKey: `${String(year).padStart(4, '0')}-${String(month1).padStart(2, '0')}`,
    year,
    monthIndex: month1 - 1,
    monthName: ENGLISH_MONTHS[month1 - 1],
    startDate,
    endDate,
    calendarDays: diffDaysInclusiveIso(startDate, endDate),
    cycleType: cutoffStartDay === 1 ? 'calendar_month' : policy.cycleType,
    cutoffStartDay,
    timezone: tz,
    paymentDate,
  };
}

/**
 * Resolves the payroll period containing a given Date (converted into policy timezone) or ISO date string.
 */
export function getPayrollPeriodForDate(
  dateOrIso: Date | string,
  policy: Pick<PayrollPolicy, 'cycleType' | 'cutoffStartDay' | 'shortMonthRule' | 'timezone' | 'paymentDay'>
): PayrollPeriodBounds {
  const tz = normalizeTimezone(policy.timezone);
  const localIso =
    typeof dateOrIso === 'string'
      ? dateOrIso.slice(0, 10)
      : getLocalDatePartsInTz(dateOrIso, tz).dateStr;

  const { year, month } = parseIsoDate(localIso);
  const baseKey = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
  const current = getPayrollPeriodByKey(baseKey, policy);

  if (localIso >= current.startDate && localIso <= current.endDate) {
    return current;
  }
  if (localIso > current.endDate) {
    const next = shiftYearMonth(year, month, 1);
    return getPayrollPeriodByKey(`${String(next.year).padStart(4, '0')}-${String(next.month).padStart(2, '0')}`, policy);
  }
  const prev = shiftYearMonth(year, month, -1);
  return getPayrollPeriodByKey(`${String(prev.year).padStart(4, '0')}-${String(prev.month).padStart(2, '0')}`, policy);
}

/**
 * Lists recent payroll periods ending with the period containing referenceDate (newest first).
 */
export function listRecentPayrollPeriods(
  policy: Pick<PayrollPolicy, 'cycleType' | 'cutoffStartDay' | 'shortMonthRule' | 'timezone' | 'paymentDay'>,
  count = 12,
  referenceDate: Date | string = new Date()
): PayrollPeriodBounds[] {
  const current = getPayrollPeriodForDate(referenceDate, policy);
  const out: PayrollPeriodBounds[] = [];
  for (let i = 0; i < Math.max(1, count); i++) {
    const shifted = shiftYearMonth(current.year, current.monthIndex + 1, -i);
    const key = `${String(shifted.year).padStart(4, '0')}-${String(shifted.month).padStart(2, '0')}`;
    out.push(getPayrollPeriodByKey(key, policy));
  }
  return out;
}

/**
 * Generates an enumerated list of inclusive ISO dates from startIso to endIso.
 */
export function enumerateIsoDates(startIso: string, endIso: string): string[] {
  if (endIso < startIso) return [];
  const dates: string[] = [];
  let cursor = startIso;
  let guard = 0;
  while (cursor <= endIso && guard < 400) {
    dates.push(cursor);
    cursor = addDaysIso(cursor, 1);
    guard++;
  }
  return dates;
}

/**
 * Builds a collision-safe, multi-tenant, cycle-aware Firestore document ID for payroll adjustments.
 */
export function buildPayrollAdjustmentDocId(
  companyId: string,
  periodKey: string,
  userId: string
): string {
  const cid = String(companyId || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const pk = String(periodKey || '').trim().replace(/[^0-9-]/g, '');
  const uid = String(userId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cid || !pk || !uid) {
    throw new Error('companyId, periodKey, and userId are required for payroll adjustment ID.');
  }
  return `${cid}_${pk}_${uid}`;
}

/**
 * Builds the canonical periodKey (YYYY-MM) from a legacy (year, English month name) pair.
 */
export function monthNameToPeriodKey(year: number, monthName: string): string | null {
  const idx = ENGLISH_MONTHS.findIndex(m => m.toLowerCase() === String(monthName || '').trim().toLowerCase());
  if (idx === -1 || !Number.isFinite(year) || year < 1970 || year > 2200) return null;
  return `${String(Math.floor(year)).padStart(4, '0')}-${String(idx + 1).padStart(2, '0')}`;
}

/**
 * Resolves the effective policy version for a given payroll period end date.
 * Never mutates historical policies; chooses the latest version where effectiveFrom <= periodEndDate.
 */
export function resolveEffectivePolicyForPeriod(
  versions: PayrollPolicyVersion[],
  fallbackPolicy: PayrollPolicy,
  periodEndDate: string
): PayrollPolicy {
  if (!Array.isArray(versions) || versions.length === 0) {
    return fallbackPolicy;
  }
  const eligible = versions
    .filter(v => v?.policy && v.effectiveFrom <= periodEndDate)
    .sort((a, b) => {
      if (a.effectiveFrom !== b.effectiveFrom) return b.effectiveFrom.localeCompare(a.effectiveFrom);
      return (b.version || 0) - (a.version || 0);
    });
  if (eligible.length > 0) {
    return eligible[0].policy;
  }
  return fallbackPolicy;
}

/**
 * Builds recent payroll periods (newest first) using each historical period's effective
 * policy version so past periods preserve their original cycle boundaries after a cycle change.
 */
export function buildHistoricalPayrollPeriods(
  versions: PayrollPolicyVersion[],
  fallbackPolicy: PayrollPolicy,
  count = 12,
  referenceDate: Date | string = new Date()
): PayrollPeriodBounds[] {
  if (!Array.isArray(versions) || versions.length === 0) {
    return listRecentPayrollPeriods(fallbackPolicy, count, referenceDate);
  }
  const safeCount = Math.max(1, count);
  const current = getPayrollPeriodForDate(referenceDate, fallbackPolicy);
  const chronological: PayrollPeriodBounds[] = [];

  for (let i = safeCount - 1; i >= 0; i--) {
    const shifted = shiftYearMonth(current.year, current.monthIndex + 1, -i);
    const key = `${String(shifted.year).padStart(4, '0')}-${String(shifted.month).padStart(2, '0')}`;
    const probeEndDate = formatIsoDate(shifted.year, shifted.month, daysInMonth(shifted.year, shifted.month));
    const effectivePolicy = resolveEffectivePolicyForPeriod(versions, fallbackPolicy, probeEndDate);
    let bounds = getPayrollPeriodByKey(key, effectivePolicy);

    if (chronological.length > 0) {
      const prev = chronological[chronological.length - 1];
      const expectedStart = addDaysIso(prev.endDate, 1);
      const cycleChanged = prev.cycleType !== bounds.cycleType || prev.cutoffStartDay !== bounds.cutoffStartDay;
      if (cycleChanged && bounds.startDate !== expectedStart && expectedStart <= bounds.endDate) {
        bounds = {
          ...bounds,
          startDate: expectedStart,
          calendarDays: diffDaysInclusiveIso(expectedStart, bounds.endDate),
        };
      }
    }

    chronological.push(bounds);
  }

  return chronological.reverse();
}

/**
 * Classifies a legacy `user.standardHours` value WITHOUT silently reinterpreting or mutating it.
 */
export function classifyLegacyStandardHours(
  value?: number | null,
  unit?: 'daily' | 'monthly' | 'unknown'
): 'daily' | 'monthly' | 'ambiguous' | 'unset' {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 'unset';
  if (unit === 'daily') return 'daily';
  if (unit === 'monthly') return 'monthly';
  if (num <= 24) return 'ambiguous';
  if (num >= 100) return 'monthly';
  return 'ambiguous';
}

export function normalizePeriodKeyFromBounds(period: PayrollPeriodBounds): string {
  return period.periodKey;
}
