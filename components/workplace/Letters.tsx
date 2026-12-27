import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CompanyLetterhead, EmployeeRequest, StaffLetter, User } from '../../types';
import { dataService } from '../../services/dataService';
import { teamService } from '../../services/teamService';
import { draftLetter, hasArabic, letterMissing, letterName, letterText, LETTER_KINDS, type LetterDraft } from '../../utils/letters';
import { smallLogo } from '../../utils/logo';
import { toYmd } from '../../utils/workday';
import { FieldLabel, ModalShell } from '../requests/RequestDesignPrimitives';
import { Field, inputCls, Notice, Panel, Spinner, useL } from './ui';

const money = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The letter itself, English and Arabic on one page. */
const LetterPage: React.FC<{ letter: LetterDraft }> = ({ letter }) => {
  const { head } = letter;
  const today = letter.issuedOn;
  const pay = [
    ...(letter.basicSalary > 0 ? [
      { en: 'Basic salary', ar: 'الراتب الأساسي', n: letter.basicSalary },
      { en: 'Housing', ar: 'بدل السكن', n: letter.housingAllowance },
      { en: 'Other allowances', ar: 'بدلات أخرى', n: letter.otherAllowances },
    ].filter((r) => r.n > 0) : []),
    { en: 'Total each month', ar: 'الإجمالي الشهري', n: letter.grossSalary },
  ];
  const Part: React.FC<{ arabic: boolean }> = ({ arabic }) => {
    const x = letterText(letter, today, arabic);
    return (
      <div lang={arabic ? 'ar' : 'en'} dir={arabic ? 'rtl' : 'ltr'} className="text-start leading-relaxed">
        <div className="flex flex-wrap justify-between gap-x-6"><strong className="text-lg">{x.title}</strong><span>{x.date}</span></div>
        <p className="mt-3 font-semibold">{x.to}</p>
        {x.hello && <p className="mt-1">{x.hello}</p>}
        <p className="mt-2">{x.body}</p>
        {letter.kind === 'salary' && <p className="mt-2">{x.pay}</p>}
      </div>
    );
  };
  const end = [letterText(letter, today, false).end, letterText(letter, today, true).end];
  return (
    <div dir="ltr" className="p-6 sm:p-10 print:p-2 text-[0.9375rem] text-[#0d213b]">
      <header className="flex items-start justify-between gap-6 pb-5 border-b-4 border-[#0d213b]">
        <div className="min-w-0">
          <div className="text-xl font-bold">{head.nameEn || head.nameAr}</div>
          {head.nameAr && head.nameAr !== head.nameEn && <div lang="ar" dir="rtl" className="text-xl font-bold text-left">{head.nameAr}</div>}
          {head.details && <div dir="auto" className="mt-1.5 text-sm text-slate-600 whitespace-pre-line">{head.details}</div>}
        </div>
        {head.logo && <img src={head.logo} alt="" className="max-h-20 max-w-[9rem] object-contain shrink-0" />}
      </header>
      <div className="mt-6"><Part arabic={false} /></div>
      <div className="mt-6 pt-6 border-t border-[#e8e0d7]"><Part arabic /></div>
      {letter.kind === 'salary' && (
        <table className="mt-5 w-full border-collapse text-sm sm:text-base print:text-base [&_tr+tr]:border-t [&_tr]:border-[#e8e0d7]">
          <tbody>
            {pay.map((r, i) => (
              <tr key={r.en} className={i === pay.length - 1 ? 'font-bold' : ''}>
                <td className="py-2 text-left" lang="en">{r.en}</td>
                <td className="py-2 px-3 text-center tabular-nums whitespace-nowrap">{money(r.n)} {letter.currency}</td>
                <td className="py-2 text-right" lang="ar" dir="rtl">{r.ar}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="mt-6 text-sm text-slate-700 space-y-1"><p lang="en">{end[0]}</p><p lang="ar" dir="rtl" className="text-right">{end[1]}</p></div>
      <div className="mt-8 flex items-end justify-between gap-8">
        <div className="min-w-[12rem]">
          <div className="h-14 border-b border-[#0d213b]" />
          <div className="mt-2 font-semibold" dir="auto">{head.signerName}</div>
          <div className="text-sm text-slate-600" dir="auto">{head.signerTitle}</div>
        </div>
        <div className="text-sm text-slate-600 text-right">{letter.requestCode}</div>
      </div>
    </div>
  );
};

/** A letter that was given out: read it, print it or save it as a PDF. */
export const LetterSheet: React.FC<{ letter: StaffLetter; onClose: () => void }> = ({ letter, onClose }) => {
  const { L, dir, isRtl } = useL();
  const print = useRef<HTMLButtonElement>(null);
  useEffect(() => { print.current?.focus({ preventScroll: true }); }, []); // the letter opens at its top
  useEffect(() => {
    // Runs before the window underneath, so Escape closes only the letter
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); onClose(); } };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [onClose]);
  return createPortal(
    <div className="print-sheet fixed inset-0 z-[230] bg-slate-950/50 overflow-y-auto p-3 sm:p-8" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={letterName(letter.kind, isRtl)} className="mx-auto max-w-2xl bg-white rounded-3xl overflow-hidden">
        <LetterPage letter={letter} />
        <div dir={dir} className="p-6 pt-0 sm:px-10 sm:pb-10 flex flex-wrap gap-2.5 print:hidden">
          <button ref={print} type="button" className="pill teal" onClick={() => window.print()}>{L('Print or save as PDF', 'طباعة أو حفظ PDF')}</button>
          <button type="button" className="pill line" onClick={onClose}>{L('Close', 'إغلاق')}</button>
        </div>
      </div>
    </div>,
    document.body
  );
};

/** The admin checks the letter, fills in what is missing, and gives it to the person who asked. */
export const LetterMaker: React.FC<{ request: EmployeeRequest; onClose: () => void; onGiven: (letter: StaffLetter) => void }> = ({ request, onClose, onGiven }) => {
  const { L, isRtl } = useL();
  const [d, setD] = useState<LetterDraft | null>(null);
  const [firstHead, setFirstHead] = useState('');
  const [showHead, setShowHead] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let gone = false;
    Promise.all([teamService.getLetterhead(), dataService.getUsers(), dataService.getCompanyPayrollPolicy().catch(() => null)])
      .then(([head, users, policy]) => {
        if (gone) return;
        setD(draftLetter({ request, person: users.find((u) => u.id === request.requesterId), head, currency: policy?.currency || 'SAR', today: toYmd(new Date()) }));
        setFirstHead(JSON.stringify(head));
        setShowHead(!head.logo && !head.details); // the first letter: ask for the company's details once
      })
      .catch((err) => { console.error('Letter:', err); if (!gone) setError(L('The letter could not be prepared. Check your connection and try again.', 'تعذر تجهيز الخطاب. تحقق من الاتصال وحاول مرة أخرى.')); });
    return () => { gone = true; };
  }, [request.id]);

  // Runs before the window underneath, so Escape closes only this one
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); onClose(); } };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [onClose]);

  const set = (patch: Partial<LetterDraft>) => setD((x) => (x ? { ...x, ...patch } : x));
  const setHead = (patch: Partial<CompanyLetterhead>) => setD((x) => (x ? { ...x, head: { ...x.head, ...patch } } : x));
  const missing = d && letterMissing(d);

  const pickLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try { setHead({ logo: await smallLogo(file) }); setError(''); } catch (err) {
      console.warn('Logo:', err);
      setError(L('This picture could not be used. Try a PNG or JPG file.', 'تعذر استخدام هذه الصورة. جرّب ملف PNG أو JPG.'));
    }
  };

  const give = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!d || missing) return;
    setBusy(true);
    setError('');
    try {
      if (JSON.stringify(d.head) !== firstHead) { await teamService.saveLetterhead(d.head); setFirstHead(JSON.stringify(d.head)); }
      onGiven(await teamService.giveLetter(d, {
        title: isRtl ? 'خطابك جاهز' : 'Your letter is ready',
        message: isRtl ? `${letterName(d.kind, true)}: افتحه لطباعته أو حفظه بصيغة PDF.` : `${letterName(d.kind, false)}: open it to print it or save it as a PDF.`,
      }));
    } catch (err) {
      console.error('Letter:', err);
      setError(L('The letter was not saved. Check your connection and try again.', 'لم يُحفظ الخطاب. تحقق من الاتصال وحاول مرة أخرى.'));
      setBusy(false);
    }
  };

  const text = (label: string, value: string, onChange: (v: string) => void, max = 120, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <Field label={label}><input value={value} maxLength={max} onChange={(e) => onChange(e.target.value)} className={inputCls} {...extra} /></Field>
  );

  return (
    <ModalShell
      open onClose={onClose} onSubmit={give} checkFields maxWidthClass="max-w-5xl"
      title={<h2 className="text-xl font-semibold text-brand">{L(`Letter for ${request.requesterName}`, `خطاب ${request.requesterName}`)}</h2>}
      footer={
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <button type="submit" disabled={busy || !d || Boolean(missing)} className="pill teal w-full sm:w-auto">{busy ? L('Saving', 'جارٍ الحفظ') : L('Give the letter', 'تسليم الخطاب')}</button>
          {missing && <span role="status" className="text-base text-amber-900">{{
            name: L('Enter the name.', 'أدخل الاسم.'), company: L('Enter the company name.', 'أدخل اسم الشركة.'),
            date: L('Enter the day they started.', 'أدخل تاريخ بدء العمل.'), salary: L('Enter the monthly salary.', 'أدخل الراتب الشهري.'),
          }[missing]}</span>}
        </div>
      }
    >
      {error && <div className="mb-4"><Notice tone="error">{error}</Notice></div>}
      {!d ? (!error && <Spinner />) : (
        <div className="grid lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] gap-6 items-start">
          <div className="space-y-4">
            {request.description && <p className="rounded-2xl bg-[#ffe9d6] p-4 text-base whitespace-pre-line" dir="auto">{request.description}</p>}
            <div role="group" aria-label={L('Kind of letter', 'نوع الخطاب')} className="grid grid-cols-2 gap-2">
              {LETTER_KINDS.map((k) => (
                <button key={k.value} type="button" aria-pressed={d.kind === k.value} onClick={() => set({ kind: k.value })} className={`min-h-[3rem] px-3 py-2 rounded-xl font-semibold text-base ${d.kind === k.value ? 'bg-[#0d213b] text-white' : 'bg-slate-100 text-slate-900'}`}>{isRtl ? k.ar : k.en}</button>
              ))}
            </div>
            {text(L('Who is it for? (optional)', 'إلى من يوجَّه؟ (اختياري)'), d.to, (to) => set({ to }), 160, { placeholder: L('Name of the bank or office', 'اسم البنك أو الجهة') })}
            {text(L('Name on the letter', 'الاسم في الخطاب'), d.name, (name) => set({ name }))}
            {text(L('Job', 'الوظيفة'), d.jobTitle, (jobTitle) => set({ jobTitle }))}
            {d.name && text(hasArabic(d.name) ? L('Name in English (optional)', 'الاسم بالإنجليزية (اختياري)') : L('Name in Arabic (optional)', 'الاسم بالعربية (اختياري)'), d.nameOther || '', (nameOther) => set({ nameOther }), 120, { dir: 'auto' })}
            {d.jobTitle && text(hasArabic(d.jobTitle) ? L('Job in English (optional)', 'الوظيفة بالإنجليزية (اختياري)') : L('Job in Arabic (optional)', 'الوظيفة بالعربية (اختياري)'), d.jobTitleOther || '', (jobTitleOther) => set({ jobTitleOther }), 120, { dir: 'auto' })}
            {text(L('Started on', 'تاريخ بدء العمل'), d.joiningDate, (joiningDate) => set({ joiningDate }), 10, { type: 'date', required: true })}
            {text(L('ID number (optional)', 'رقم الهوية (اختياري)'), d.idNumber, (idNumber) => set({ idNumber }), 32, { dir: 'ltr' })}
            {d.kind === 'salary' && !(d.basicSalary > 0) && text(L(`Monthly salary, ${d.currency}`, `الراتب الشهري، ${d.currency}`), d.grossSalary ? String(d.grossSalary) : '', (v) => set({ grossSalary: Math.max(0, Number(v) || 0) }), 12, { type: 'number', min: 0, step: 'any', dir: 'ltr' })}
            <details open={showHead} onToggle={(e) => setShowHead((e.target as HTMLDetailsElement).open)} className="rounded-2xl bg-slate-100 p-4">
              <summary className="cursor-pointer font-semibold text-base">{L('Company details on letters', 'بيانات الشركة في الخطابات')}</summary>
              <div className="mt-4 space-y-4 [&_input]:bg-white [&_textarea]:bg-white">
                <p className="text-sm text-slate-700">{L('Kept for the next letters.', 'تُحفظ للخطابات القادمة.')}</p>
                {text(L('Company name in English', 'اسم الشركة بالإنجليزية'), d.head.nameEn, (nameEn) => setHead({ nameEn }), 160, { dir: 'ltr' })}
                {text(L('Company name in Arabic', 'اسم الشركة بالعربية'), d.head.nameAr, (nameAr) => setHead({ nameAr }), 160, { dir: 'rtl' })}
                <Field label={L('Address, phone, registration number', 'العنوان والهاتف ورقم السجل')}><textarea rows={3} maxLength={400} value={d.head.details} onChange={(e) => setHead({ details: e.target.value })} className={`${inputCls} !h-auto py-3`} /></Field>
                <div>
                  <span className="block text-sm font-medium text-slate-700 mb-1.5">{L('Logo', 'الشعار')}</span>
                  <div className="flex flex-wrap items-center gap-3">
                    {d.head.logo && <img src={d.head.logo} alt="" className="h-14 max-w-[8rem] object-contain bg-white rounded-lg p-1" />}
                    <label className="pill line !min-h-[2.75rem] !text-base cursor-pointer focus-within:ring-2 focus-within:ring-brand">{d.head.logo ? L('Change logo', 'تغيير الشعار') : L('Add logo', 'إضافة الشعار')}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={pickLogo} className="sr-only" /></label>
                    {d.head.logo && <button type="button" onClick={() => setHead({ logo: '' })} className="min-h-[2.75rem] px-2 underline underline-offset-4 text-base">{L('Remove', 'إزالة')}</button>}
                  </div>
                </div>
                {text(L('Signed by', 'اسم الموقّع'), d.head.signerName, (signerName) => setHead({ signerName }))}
                {text(L('Their job', 'وظيفته'), d.head.signerTitle, (signerTitle) => setHead({ signerTitle }))}
              </div>
            </details>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white min-w-0 overflow-hidden" aria-label={L('How the letter looks', 'شكل الخطاب')} role="group"><LetterPage letter={d} /></div>
        </div>
      )}
    </ModalShell>
  );
};

/** Inside a letter request: make it, open it, or see that it is on its way. */
export const LetterOfRequest: React.FC<{ request: EmployeeRequest; user: User }> = ({ request, user }) => {
  const { L } = useL();
  const [letter, setLetter] = useState<StaffLetter | null | undefined>(undefined);
  const [open, setOpen] = useState<'make' | 'read' | null>(null);
  const isAdmin = user.role === 'admin';
  const mayRead = isAdmin || request.requesterId === user.id;
  useEffect(() => {
    if (request.status !== 'approved' || !mayRead) return;
    let gone = false;
    teamService.getLetterFor(request).then((x) => { if (!gone) setLetter(x); }).catch((err) => console.warn('Letter:', err));
    return () => { gone = true; };
  }, [request.id, request.status, mayRead]);

  if (!mayRead || !['pending', 'approved'].includes(request.status)) return null;
  if (request.status === 'pending') return isAdmin ? <p className="rounded-2xl bg-[#ccf3ed] text-[#0d213b] px-5 py-4 text-base">{L('Once this is approved, TeamFlow writes the letter and you check it.', 'بعد اعتماد الطلب يكتب TeamFlow الخطاب وتراجعه أنت.')}</p> : null;
  if (letter === undefined) return null;
  return (
    <div className="rounded-2xl bg-[#ccf3ed] text-[#0d213b] px-5 py-4 flex flex-wrap items-center justify-between gap-3">
      <span className="text-base font-semibold">{letter ? L('The letter is ready', 'الخطاب جاهز') : isAdmin ? L('Approved. The letter has not been given yet.', 'تم الاعتماد، ولم يُسلَّم الخطاب بعد.') : L('Approved. Your admin is preparing the letter.', 'تم الاعتماد، والمسؤول يجهز الخطاب.')}</span>
      {letter ? <button type="button" className="pill navy !min-h-[2.75rem] !text-base" onClick={() => setOpen('read')}>{L('Open the letter', 'فتح الخطاب')}</button>
        : isAdmin && <button type="button" className="pill navy !min-h-[2.75rem] !text-base" onClick={() => setOpen('make')}>{L('Make the letter', 'إنشاء الخطاب')}</button>}
      {open === 'make' && createPortal(<LetterMaker request={request} onClose={() => setOpen(null)} onGiven={(x) => { setLetter(x); setOpen('read'); }} />, document.body)}
      {open === 'read' && letter && <LetterSheet letter={letter} onClose={() => setOpen(null)} />}
    </div>
  );
};

/** My TeamFlow: the letters I was given. */
export const MyLetters: React.FC<{ user: User }> = ({ user }) => {
  const { L, isRtl, locale } = useL();
  const [letters, setLetters] = useState<StaffLetter[]>([]);
  const [open, setOpen] = useState<StaffLetter | null>(null);
  useEffect(() => { teamService.getMyLetters().then(setLetters).catch((err) => console.warn('My letters:', err)); }, [user.id, user.companyId]);
  if (!letters.length) return null;
  return (
    <Panel title={L('My letters', 'خطاباتي')}>
      <ul className="divide-y divide-slate-200">
        {letters.slice(0, 6).map((x) => (
          <li key={x.id}>
            <button type="button" onClick={() => setOpen(x)} className="w-full py-4 flex flex-wrap items-baseline justify-between gap-x-4 text-start hover:text-brand-accent-text">
              <span className="text-lg font-semibold">{letterName(x.kind, isRtl)}</span>
              <span className="text-base text-slate-600">{new Date(`${x.issuedOn}T12:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' })}</span>
            </button>
          </li>
        ))}
      </ul>
      {open && <LetterSheet letter={open} onClose={() => setOpen(null)} />}
    </Panel>
  );
};

/** In the request form: which letter do you need? */
export const LetterKindField: React.FC<{ value: string; onChange: (value: string, title: string) => void }> = ({ value, onChange }) => {
  const { L, isRtl } = useL();
  return (
    <fieldset className="min-w-0">
      <FieldLabel required>{L('Which letter?', 'أي خطاب؟')}</FieldLabel>
      <div className="grid sm:grid-cols-2 gap-2">
        {LETTER_KINDS.map((k) => (
          <button key={k.value} type="button" aria-pressed={value === k.value} onClick={() => onChange(k.value, isRtl ? k.ar : k.en)} className={`p-3.5 rounded-xl text-start ${value === k.value ? 'bg-[#0d213b] text-white' : 'bg-slate-100 text-slate-900 hover:bg-slate-200'}`}>
            <span className="block text-base font-semibold">{isRtl ? k.ar : k.en}</span>
            <span className={`block mt-0.5 text-sm ${value === k.value ? 'text-slate-200' : 'text-slate-600'}`}>{isRtl ? k.noteAr : k.noteEn}</span>
          </button>
        ))}
      </div>
    </fieldset>
  );
};
