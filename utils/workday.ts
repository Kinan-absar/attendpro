/**
 * The working day: shift times, forgotten clock-outs, lateness, leave days and the morning summary.
 * Pure functions only, shared by the app, the daily email job and the tests.
 */
import type { AttendanceRecord, EmployeeRequest, Holiday, RotaShift, ShiftSchedule, User } from '../types.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY_KEYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Used only when a person has no shift at all, so a forgotten clock-out never becomes a 16-hour day. */
export const FALLBACK_SHIFT_HOURS = 8;
export const LATE_GRACE_MINUTES = 10;
export const DEFAULT_ANNUAL_LEAVE_DAYS = 21;

// ── Dates as YYYY-MM-DD ──────────────────────────────────────────────────────
export function toYmd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function fromYmd(ymd: string): Date {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d);
}
export function addDays(ymd: string, n: number): string {
  const d = fromYmd(ymd);
  d.setDate(d.getDate() + n);
  return toYmd(d);
}
/** Weeks start on Sunday, as in the existing shift screens. */
export function weekStartOf(ymd: string): string {
  return addDays(ymd, -fromYmd(ymd).getDay());
}
export function weekDays(week: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(week, i));
}
export function atTime(ymd: string, hhmm: string): Date {
  const d = fromYmd(ymd);
  const [h, m] = hhmm.split(':').map(Number);
  d.setHours(h || 0, m || 0, 0, 0);
  return d;
}

// ── Shifts ───────────────────────────────────────────────────────────────────
export interface PlannedShift {
  day: string;
  start: Date;
  end: Date;
  startTime: string;
  endTime: string;
  name?: string;
  projectId?: string | null;
  projectName?: string | null;
  source: 'rota' | 'schedule';
}

export type RotaLike = Pick<RotaShift, 'day' | 'startTime' | 'endTime' | 'userId'> &
  Partial<Pick<RotaShift, 'projectId' | 'projectName' | 'note' | 'status'>>;

function shiftWindow(day: string, startTime: string, endTime: string): { start: Date; end: Date } {
  const start = atTime(day, startTime);
  let end = atTime(day, endTime);
  if (end <= start) end = atTime(addDays(day, 1), endTime);
  return { start, end };
}

/** Older data uses "Sunday", the shifts screen saves "Sun". Both are accepted. */
function worksOn(shift: Pick<ShiftSchedule, 'workingDays'>, day: string): boolean {
  const key = DAY_KEYS[fromYmd(day).getDay()].toLowerCase();
  return (shift.workingDays || []).some((d) => String(d).slice(0, 3).toLowerCase() === key);
}

/** What a person is due to work on one day. The published rota wins over the fixed weekly shift. */
export function plannedShifts(userId: string, day: string, schedules: ShiftSchedule[], rota: RotaLike[] = []): PlannedShift[] {
  const fromRota = rota.filter((r) => r.userId === userId && r.day === day && r.status !== 'draft');
  if (fromRota.length > 0) {
    return fromRota
      .map((r) => ({
        day, ...shiftWindow(day, r.startTime, r.endTime), startTime: r.startTime, endTime: r.endTime,
        name: r.note || undefined, projectId: r.projectId, projectName: r.projectName, source: 'rota' as const,
      }))
      .sort((a, b) => a.start.getTime() - b.start.getTime());
  }
  return schedules
    .filter((s) => (s.assignedUserIds || []).includes(userId) && s.startTime && s.endTime && worksOn(s, day))
    .map((s) => ({
      day, ...shiftWindow(day, s.startTime, s.endTime), startTime: s.startTime, endTime: s.endTime,
      name: s.name, source: 'schedule' as const,
    }))
    .sort((a, b) => a.start.getTime() - b.start.getTime());
}

/** The shift a clock-in belongs to, including a night shift that began the evening before. */
export function shiftForCheckIn(
  userId: string,
  checkIn: Date,
  schedules: ShiftSchedule[],
  rota: RotaLike[] = []
): PlannedShift | null {
  const day = toYmd(checkIn);
  const t = checkIn.getTime();
  const candidates = [
    ...plannedShifts(userId, addDays(day, -1), schedules, rota),
    ...plannedShifts(userId, day, schedules, rota),
    // Clocking in at 23:50 for a shift that starts at midnight
    ...plannedShifts(userId, addDays(day, 1), schedules, rota).filter((s) => s.start.getTime() - t <= 2 * HOUR),
  ].filter((s) => s.end.getTime() > t);
  if (candidates.length === 0) return null;
  return candidates.reduce((best, s) =>
    Math.abs(s.start.getTime() - t) < Math.abs(best.start.getTime() - t) ? s : best
  );
}

/**
 * When a forgotten clock-out should be recorded, or null while the person may still be working.
 * The shift is closed at its planned end, never at midnight, and stays flagged for review.
 */
export function resolveAutoClose(params: {
  userId: string;
  checkIn: Date;
  now: Date;
  schedules: ShiftSchedule[];
  rota?: RotaLike[];
}): { checkOut: Date; durationMinutes: number } | null {
  const { userId, checkIn, now, schedules, rota = [] } = params;
  const age = now.getTime() - checkIn.getTime();
  if (toYmd(checkIn) === toYmd(now)) return null;

  const allowsLongSessions = schedules.some(
    (s) => (s.assignedUserIds || []).includes(userId) && s.disableAutoClose === true
  );
  // Never before 10:00 the next morning, so overtime that runs past midnight is not cut short
  const nextMorning = new Date(checkIn);
  nextMorning.setDate(nextMorning.getDate() + 1);
  nextMorning.setHours(10, 0, 0, 0);
  const waited = now >= nextMorning && (!allowsLongSessions || age > 24 * HOUR);
  if (!waited) return null;

  const shift = shiftForCheckIn(userId, checkIn, schedules, rota);
  const end = shift ? shift.end : new Date(checkIn.getTime() + FALLBACK_SHIFT_HOURS * HOUR);
  // Give people who stay late a fair chance to clock out themselves
  if (now.getTime() < end.getTime() + 2 * HOUR) return null;
  return { checkOut: end, durationMinutes: Math.max(0, (end.getTime() - checkIn.getTime()) / MINUTE) };
}

/** The original rule, kept for companies without the workplace features: close at midnight. */
export function resolveAutoCloseOriginal(params: {
  userId: string;
  checkIn: Date;
  now: Date;
  schedules: ShiftSchedule[];
}): { checkOut: Date; durationMinutes: number } | null {
  const { userId, checkIn, now, schedules } = params;
  const age = now.getTime() - checkIn.getTime();
  if (toYmd(checkIn) === toYmd(now)) return null;
  if (now.getHours() < 10 && age <= 16 * HOUR) return null;
  if (schedules.some((s) => (s.assignedUserIds || []).includes(userId) && s.disableAutoClose === true)) {
    return age > 24 * HOUR ? { checkOut: now, durationMinutes: age / MINUTE } : null;
  }
  const midnight = new Date(checkIn);
  midnight.setHours(23, 59, 59, 999);
  return { checkOut: midnight, durationMinutes: Math.max(0, (midnight.getTime() - checkIn.getTime()) / MINUTE) };
}

export function nextShift(params: {
  userId: string;
  now: Date;
  schedules: ShiftSchedule[];
  rota?: RotaLike[];
  holidays?: Pick<Holiday, 'date'>[];
  leaveDays?: Set<string>;
  horizonDays?: number;
}): PlannedShift | null {
  const { userId, now, schedules, rota = [], holidays = [], leaveDays, horizonDays = 14 } = params;
  const closed = new Set(holidays.map((h) => h.date));
  const today = toYmd(now);
  for (let i = -1; i < horizonDays; i++) {
    const day = addDays(today, i);
    if (leaveDays?.has(day)) continue;
    const found = plannedShifts(userId, day, schedules, rota).find(
      (s) => s.end > now && (s.source === 'rota' || !closed.has(day))
    );
    if (found) return found;
  }
  return null;
}

// ── Leave ────────────────────────────────────────────────────────────────────
// Payroll treats a leave as unpaid when its kind contains "unpaid". Keep that word.
export const LEAVE_KINDS = [
  { value: 'annual', en: 'Annual leave (paid)', ar: 'إجازة سنوية (مدفوعة)' },
  { value: 'sick', en: 'Sick leave (paid)', ar: 'إجازة مرضية (مدفوعة)' },
  { value: 'emergency', en: 'Emergency leave (paid)', ar: 'إجازة طارئة (مدفوعة)' },
  { value: 'unpaid', en: 'Unpaid leave', ar: 'إجازة بدون راتب' },
] as const;
export type LeaveKind = (typeof LEAVE_KINDS)[number]['value'];

export function leaveKindLabel(value: string | undefined | null, arabic: boolean): string {
  if (!value) return '';
  const kind = LEAVE_KINDS.find((k) => k.value === value);
  return kind ? (arabic ? kind.ar : kind.en) : value;
}

type LeaveLike = Pick<EmployeeRequest, 'requestType' | 'status' | 'startDate' | 'endDate' | 'leaveCategory'>;

function overlapDays(start: string, end: string, from: string, to: string): number {
  const a = start > from ? start : from;
  const b = end < to ? end : to;
  if (b < a) return 0;
  return Math.round((fromYmd(b).getTime() - fromYmd(a).getTime()) / (24 * HOUR)) + 1;
}

/** Calendar days, the same way the request form counts them. Old requests with no kind count as annual. */
export function leaveBalance(requests: LeaveLike[], allowance: number, year: number) {
  const from = `${year}-01-01`;
  const to = `${year}-12-31`;
  let taken = 0;
  let waiting = 0;
  for (const r of requests) {
    if (r.requestType !== 'leave' || !r.startDate || !r.endDate) continue;
    if (r.leaveCategory && r.leaveCategory !== 'annual') continue;
    const days = overlapDays(r.startDate, r.endDate, from, to);
    if (r.status === 'approved') taken += days;
    else if (r.status === 'pending' || r.status === 'returned') waiting += days;
  }
  return { allowance, taken, waiting, left: allowance - taken };
}

export function approvedLeaveDays(requests: LeaveLike[]): Set<string> {
  const days = new Set<string>();
  for (const r of requests) {
    if (r.requestType !== 'leave' || r.status !== 'approved' || !r.startDate || !r.endDate) continue;
    for (let d = r.startDate, i = 0; d <= r.endDate && i < 400; d = addDays(d, 1), i++) days.add(d);
  }
  return days;
}

// ── A day at a glance ────────────────────────────────────────────────────────
export type PresenceState = 'in' | 'done' | 'late' | 'missing' | 'leave' | 'later' | 'off';
export interface Presence {
  user: Pick<User, 'id' | 'name' | 'department' | 'avatar'>;
  state: PresenceState;
  shift: PlannedShift | null;
  record: AttendanceRecord | null;
  lateMinutes: number;
}

type PersonLike = Pick<User, 'id' | 'name'> &
  Partial<Pick<User, 'department' | 'avatar' | 'disabled' | 'activationStatus' | 'isKiosk' | 'isOnLeave' | 'leaveStartDate' | 'leaveEndDate'>>;

/** Who is in, late, missing or on leave. `state` is about now; `lateMinutes` stays set after a late start. */
export function dayPresence(params: {
  day: string;
  now: Date;
  users: PersonLike[];
  attendance: AttendanceRecord[];
  schedules: ShiftSchedule[];
  rota?: RotaLike[];
  holidays?: Pick<Holiday, 'date'>[];
  leaves?: { userId: string; startDate: string; endDate: string }[];
  graceMinutes?: number;
}): Presence[] {
  const { day, now, users, attendance, schedules, rota = [], holidays = [], leaves = [], graceMinutes = LATE_GRACE_MINUTES } = params;
  const isHoliday = holidays.some((h) => h.date === day);
  return users
    .filter((u) => !u.disabled && u.activationStatus !== 'pending' && u.activationStatus !== 'suspended' && !u.isKiosk)
    .map((u) => {
      const records = attendance
        .filter((r) => r.userId === u.id && r.checkIn && toYmd(r.checkIn) === day)
        .sort((a, b) => a.checkIn.getTime() - b.checkIn.getTime());
      const open = records.find((r) => !r.checkOut) || null;
      const planned = plannedShifts(u.id, day, schedules, rota).filter((s) => s.source === 'rota' || !isHoliday);
      const shift = planned[0] || null;
      const first = records[0] || null;
      const onLeave =
        leaves.some((l) => l.userId === u.id && l.startDate <= day && l.endDate >= day) ||
        Boolean(u.isOnLeave && (!u.leaveStartDate || u.leaveStartDate <= day) && (!u.leaveEndDate || u.leaveEndDate >= day));
      const lateBy = shift ? ((first ? first.checkIn : now).getTime() - shift.start.getTime()) / MINUTE : 0;
      const late = lateBy > graceMinutes;
      let state: PresenceState;
      if (open) state = 'in';
      else if (first) state = 'done';
      else if (onLeave) state = 'leave';
      else if (!shift) state = 'off';
      else if (now >= shift.end) state = 'missing';
      else state = late ? 'late' : 'later';
      return {
        user: { id: u.id, name: u.name, department: u.department || '', avatar: u.avatar },
        state,
        shift,
        record: open || first,
        lateMinutes: late && state !== 'leave' ? Math.round(lateBy) : 0,
      };
    });
}

export interface DaySummary {
  expected: number;
  arrived: number;
  late: { name: string; minutes: number }[];
  notIn: string[];
  onLeave: string[];
  approvalsWaiting: number;
  shiftsToReview: number;
}

export function summariseDay(presence: Presence[], approvalsWaiting: number, shiftsToReview: number): DaySummary {
  const arrived = presence.filter((p) => p.record);
  return {
    expected: presence.filter((p) => p.shift && p.state !== 'leave').length,
    arrived: arrived.length,
    late: arrived.filter((p) => p.lateMinutes > 0).map((p) => ({ name: p.user.name, minutes: p.lateMinutes })),
    notIn: presence.filter((p) => p.state === 'late' || p.state === 'missing').map((p) => p.user.name),
    onLeave: presence.filter((p) => p.state === 'leave').map((p) => p.user.name),
    approvalsWaiting,
    shiftsToReview,
  };
}
