import type { PaperKind, StaffPapers } from '../types';

/** The papers a company keeps an eye on. The same list is in firestore.rules, in isValidPapers(). */
export const PAPER_KINDS: { kind: PaperKind; en: string; ar: string }[] = [
  { kind: 'id', en: 'ID or iqama', ar: 'الهوية أو الإقامة' },
  { kind: 'passport', en: 'Passport', ar: 'جواز السفر' },
  { kind: 'permit', en: 'Work permit', ar: 'رخصة العمل' },
  { kind: 'contract', en: 'Work contract', ar: 'عقد العمل' },
  { kind: 'health', en: 'Health card', ar: 'البطاقة الصحية' },
  { kind: 'licence', en: 'Driving licence', ar: 'رخصة القيادة' },
  { kind: 'other', en: 'Other document', ar: 'وثيقة أخرى' },
];

export const paperName = (kind: PaperKind, arabic: boolean) => {
  const p = PAPER_KINDS.find((x) => x.kind === kind);
  return p ? (arabic ? p.ar : p.en) : kind;
};

export const isYmd = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

/** Whole days from one calendar day to another. Negative when the date has passed. */
export const daysUntil = (date: string, today: string) =>
  Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);

/** Warnings go out 60, 30 and 7 days before, and on the day itself. */
export const WARN_DAYS = [60, 30, 7, 0];
/** After this long it is old news, for example when a company types in dates from years ago. */
const FORGET_AFTER = 30;

/** Which warning this many days belongs to, or null when none is due. A missed day never skips a warning. */
export function warningFor(days: number): number | null {
  if (days < -FORGET_AFTER) return null;
  if (days <= 0) return 0;
  const reached = WARN_DAYS.filter((w) => w > 0 && days <= w);
  return reached.length ? Math.min(...reached) : null;
}

export interface PaperDate { kind: PaperKind; date: string; days: number }

/** One person's dates, the soonest first. */
export function paperDates(papers: Pick<StaffPapers, 'dates'> | null | undefined, today: string): PaperDate[] {
  return PAPER_KINDS.flatMap(({ kind }) => {
    const date = papers?.dates?.[kind];
    return isYmd(date) ? [{ kind, date, days: daysUntil(date, today) }] : [];
  }).sort((a, b) => a.days - b.days);
}

/** "in 12 days", with the Arabic forms for one, two, a few and many. */
export function inDays(days: number, arabic: boolean): string {
  const n = Math.abs(days);
  if (!arabic) {
    if (n === 0) return 'expires today';
    const span = n === 1 ? '1 day' : `${n} days`;
    return days > 0 ? `expires in ${span}` : `expired ${span} ago`;
  }
  if (n === 0) return 'تنتهي اليوم';
  const few = n % 100 >= 3 && n % 100 <= 10;
  if (days > 0) return `تنتهي خلال ${n === 1 ? 'يوم واحد' : n === 2 ? 'يومين' : few ? `${n} أيام` : `${n} يوماً`}`;
  return `انتهت منذ ${n === 1 ? 'يوم واحد' : n === 2 ? 'يومين' : few ? `${n} أيام` : `${n} يوماً`}`;
}
