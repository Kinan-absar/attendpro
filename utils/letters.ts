import type { CompanyLetterhead, EmployeeRequest, LetterKind, StaffLetter, User } from '../types';
import { isYmd } from './staffPapers';

export const LETTER_KINDS: { value: LetterKind; en: string; ar: string; noteEn: string; noteAr: string }[] = [
  { value: 'salary', en: 'Salary letter', ar: 'خطاب تعريف بالراتب', noteEn: 'Says where you work and what you earn. Banks usually ask for this one.', noteAr: 'يوضح جهة عملك وراتبك. تطلبه البنوك عادةً.' },
  { value: 'employment', en: 'Employment letter', ar: 'خطاب تعريف بالعمل', noteEn: 'Says where you work, without your salary.', noteAr: 'يوضح جهة عملك دون ذكر الراتب.' },
];
export const letterName = (kind: LetterKind, arabic: boolean) => {
  const k = LETTER_KINDS.find((x) => x.value === kind) || LETTER_KINDS[0];
  return arabic ? k.ar : k.en;
};
/** The kind the employee chose. Requests made before there was a choice have none. */
export const letterKindOf = (r: Pick<EmployeeRequest, 'leaveCategory'>): LetterKind | null =>
  LETTER_KINDS.some((k) => k.value === r.leaveCategory) ? (r.leaveCategory as LetterKind) : null;

export const hasArabic = (text: string) => /[\u0600-\u06ff]/.test(text);

export type LetterDraft = Omit<StaffLetter, 'id' | 'companyId'>;

/** Everything on the letter, filled in from the staff record. The admin can correct it before giving it out. */
export function draftLetter(p: {
  request: Pick<EmployeeRequest, 'id' | 'requestCode' | 'requesterId' | 'requesterName' | 'leaveCategory'>;
  person?: User; head: CompanyLetterhead; currency: string; today: string;
}): LetterDraft {
  const { request, person, head } = p;
  const n = (v: unknown) => (typeof v === 'number' && v > 0 ? v : 0);
  const parts = [n(person?.basicSalary), n(person?.housingAllowance), n(person?.otherAllowances)];
  const sum = parts[0] + parts[1] + parts[2];
  const gross = n(person?.grossSalary) || sum;
  // Show the split only when it adds up to the salary payroll uses
  const split = parts[0] > 0 && Math.abs(sum - gross) < 0.01;
  return {
    userId: request.requesterId, requestId: request.id, requestCode: request.requestCode,
    kind: letterKindOf(request) || 'salary', to: '', issuedOn: p.today,
    name: person?.name || request.requesterName, employeeId: person?.employeeId || '',
    idNumber: person?.iqamaNumber || '', jobTitle: person?.jobTitle || '', nameOther: '', jobTitleOther: '',
    joiningDate: isYmd(person?.joiningDate) ? person!.joiningDate! : '',
    leavingDate: isYmd(person?.leavingDate) ? person!.leavingDate! : '',
    currency: p.currency, grossSalary: gross,
    basicSalary: split ? parts[0] : 0, housingAllowance: split ? parts[1] : 0, otherAllowances: split ? parts[2] : 0,
    head,
  };
}

/** What still has to be filled in, or null when the letter can go out. */
export function letterMissing(d: LetterDraft): 'name' | 'company' | 'date' | 'salary' | null {
  if (!d.name.trim()) return 'name';
  if (!d.head.nameEn.trim() && !d.head.nameAr.trim()) return 'company';
  if (!isYmd(d.joiningDate)) return 'date';
  if (d.kind === 'salary' && !(d.grossSalary > 0)) return 'salary';
  return null;
}

const day = (ymd: string, arabic: boolean) =>
  new Date(`${ymd}T12:00:00Z`).toLocaleDateString(arabic ? 'ar-u-ca-gregory-nu-latn' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** The sentences of the letter in one language. */
export function letterText(d: LetterDraft, today: string, arabic: boolean) {
  const left = Boolean(d.leavingDate) && d.leavingDate < today;
  const pick = (own: string, other?: string) => (hasArabic(own) !== arabic && other?.trim()) || own.trim();
  const name = pick(d.name, d.nameOther);
  const job = pick(d.jobTitle, d.jobTitleOther);
  if (arabic) {
    const company = d.head.nameAr.trim() || d.head.nameEn.trim();
    const who = `${name}${d.idNumber ? `، رقم الهوية ${d.idNumber}` : ''}${d.employeeId ? `، الرقم الوظيفي ${d.employeeId}` : ''}`;
    return {
      title: letterName(d.kind, true), date: day(d.issuedOn, true),
      to: d.to.trim() ? `السادة / ${d.to.trim()}` : 'إلى من يهمه الأمر',
      hello: 'تحية طيبة وبعد،',
      body: left
        ? `تفيد ${company} بأن السيد/ة ${who}، كان ضمن موظفيها من ${day(d.joiningDate, true)} حتى ${day(d.leavingDate, true)}${job ? ` بوظيفة ${job}` : ''}.`
        : `تفيد ${company} بأن السيد/ة ${who}، ضمن موظفيها منذ ${day(d.joiningDate, true)}${job ? ` بوظيفة ${job}` : ''}، ولا يزال على رأس العمل حتى تاريخ هذا الخطاب.`,
      pay: left ? 'وكان راتبه/ا الشهري كما هو موضح في الجدول أدناه.' : 'والراتب الشهري موضح في الجدول أدناه.',
      end: 'صدر هذا الخطاب بناءً على طلب الموظف/ة، دون أدنى مسؤولية على الشركة تجاه الغير.',
    };
  }
  const company = d.head.nameEn.trim() || d.head.nameAr.trim();
  const extra = [d.idNumber && `ID number ${d.idNumber}`, d.employeeId && `employee number ${d.employeeId}`].filter(Boolean).join(', ');
  const who = `${name}${extra ? ` (${extra})` : ''}`;
  return {
    title: letterName(d.kind, false), date: day(d.issuedOn, false),
    to: d.to.trim() ? `To: ${d.to.trim()}` : 'To whom it may concern',
    hello: '',
    body: left
      ? `${company} confirms that ${who} worked here from ${day(d.joiningDate, false)} to ${day(d.leavingDate, false)}${job ? ` as ${job}` : ''}.`
      : `${company} confirms that ${who} has worked here since ${day(d.joiningDate, false)}${job ? ` as ${job}` : ''}, and is still employed on the date of this letter.`,
    pay: left ? 'The monthly salary was as shown in the table below.' : 'The monthly salary is shown in the table below.',
    end: 'This letter was issued at the employee’s request and places no obligation on the company towards others.',
  };
}
