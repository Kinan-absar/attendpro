import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as ReactRouterDOM from 'react-router-dom';
import type { StaffPapers, User } from '../../types';
import { dataService } from '../../services/dataService';
import { teamService } from '../../services/teamService';
import { inDays, isYmd, PAPER_KINDS, paperDates, paperName, type PaperDate } from '../../utils/staffPapers';
import { toYmd } from '../../utils/workday';
import { ModalShell } from '../requests/RequestDesignPrimitives';
import { Field, inputCls, Notice, PageTitle, Panel, Spinner, useL } from './ui';

const { Link } = ReactRouterDOM as any;

const urgency = (days: number) => (days <= 0 ? 'bg-[#be123c] text-white' : days <= 7 ? 'bg-[#ff8265] text-[#0d213b]' : days <= 30 ? 'bg-[#ffb52e] text-[#0d213b]' : days <= 60 ? 'bg-[#ffe9d6] text-[#0d213b]' : 'bg-slate-100 text-slate-800');

const DateChip: React.FC<{ paper: PaperDate }> = ({ paper }) => {
  const { isRtl, locale } = useL();
  const full = new Date(`${paper.date}T12:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
  return (
    <span className={`inline-flex flex-col rounded-2xl px-4 py-2 text-start ${urgency(paper.days)}`}>
      <span className="font-semibold">{paperName(paper.kind, isRtl)}</span>
      <span className="text-sm">{paper.days <= 60 ? `${inDays(paper.days, isRtl)} · ${full}` : full}</span>
    </span>
  );
};

/** The date boxes, on the Documents page and in the staff profile. */
export const PaperFields: React.FC<{ dates: StaffPapers['dates']; onChange: (dates: StaffPapers['dates']) => void }> = ({ dates, onChange }) => {
  const { isRtl } = useL();
  return (
    <div className="grid sm:grid-cols-2 gap-4">
      {PAPER_KINDS.map(({ kind }) => (
        <Field key={kind} label={paperName(kind, isRtl)}>
          <input type="date" min="2000-01-01" max="2099-12-31" value={dates[kind] || ''} onChange={(e) => onChange({ ...dates, [kind]: e.target.value })} className={inputCls} />
        </Field>
      ))}
    </div>
  );
};

const EditDates: React.FC<{ person: User; papers?: StaffPapers; onClose: () => void; onSaved: () => void }> = ({ person, papers, onClose, onSaved }) => {
  const { L } = useL();
  const [dates, setDates] = useState<StaffPapers['dates']>(papers?.dates || {});
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFailed(false);
    try {
      await teamService.savePapers(person.id, dates);
      onSaved();
    } catch (err) {
      console.error('Document dates:', err);
      setFailed(true);
      setBusy(false);
    }
  };
  return (
    <ModalShell
      open onClose={onClose} onSubmit={save} checkFields maxWidthClass="max-w-xl"
      title={<h2 className="text-xl font-semibold text-brand">{person.name}</h2>}
      footer={<button type="submit" disabled={busy} className="pill teal w-full sm:w-auto">{busy ? L('Saving', 'جارٍ الحفظ') : L('Save dates', 'حفظ التواريخ')}</button>}
    >
      <div className="space-y-5">
        <p className="text-base text-slate-700">{L('Enter the day each one expires. Leave the others empty.', 'أدخل تاريخ انتهاء كل وثيقة، واترك الباقي فارغاً.')}</p>
        <PaperFields dates={dates} onChange={setDates} />
        {failed && <Notice tone="error">{L('The dates were not saved. Check your connection and try again.', 'لم تُحفظ التواريخ. تحقق من الاتصال وحاول مرة أخرى.')}</Notice>}
      </div>
    </ModalShell>
  );
};

/** When everyone's ID, contract and licences run out, the most urgent first. */
const StaffDocuments: React.FC = () => {
  const { L, dir, locale } = useL();
  const [users, setUsers] = useState<User[] | null>(null);
  const [papers, setPapers] = useState<StaffPapers[]>([]);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<User | null>(null);
  const [find, setFind] = useState('');

  const load = useCallback(async () => {
    try {
      const [u, p] = await Promise.all([dataService.getUsers(), teamService.getAllPapers()]);
      setUsers(u.filter((x) => !x.disabled && !x.isKiosk && x.activationStatus !== 'pending'));
      setPapers(p);
      setFailed(false);
    } catch (err) {
      console.error('Documents:', err);
      setFailed(true);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const today = toYmd(new Date());
  const rows = useMemo(() => {
    const byUser = new Map<string, StaffPapers>(papers.map((p) => [p.userId, p]));
    return (users || [])
      .map((user) => ({ user, papers: byUser.get(user.id), dates: paperDates(byUser.get(user.id), today) }))
      .sort((a, b) => (a.dates[0]?.days ?? 1e6) - (b.dates[0]?.days ?? 1e6) || a.user.name.localeCompare(b.user.name, locale));
  }, [users, papers, today, locale]);
  const all = rows.flatMap((r) => r.dates);
  const word = find.trim().toLowerCase();
  const shown = rows.filter((r) => !word || `${r.user.name} ${r.user.employeeId} ${r.user.department}`.toLowerCase().includes(word));
  const tiles = [
    { n: all.filter((d) => d.days <= 0).length, label: L('expired', 'منتهية'), on: 'bg-[#be123c] text-white' },
    { n: all.filter((d) => d.days > 0 && d.days <= 30).length, label: L('in the next 30 days', 'خلال 30 يوماً'), on: 'bg-[#ffb52e]' },
    { n: all.filter((d) => d.days > 30 && d.days <= 60).length, label: L('in 31 to 60 days', 'من 31 إلى 60 يوماً'), on: 'bg-[#ffd0a6]' },
    { n: rows.filter((r) => !r.dates.length).length, label: L('people without dates', 'موظفون دون تواريخ'), on: 'bg-[#ccf3ed]' },
  ];

  return (
    <div dir={dir} className="space-y-6 pb-12 text-start">
      <PageTitle title={L('Documents', 'الوثائق')} note={L('When each ID, contract and licence expires. You and the employee are reminded 60, 30 and 7 days before, and on the day.', 'تواريخ انتهاء الهويات والعقود والرخص. يصلك أنت والموظف تذكير قبل 60 و30 و7 أيام، وفي يوم الانتهاء.')} />
      {failed && <Notice tone="error">{L('The dates could not be loaded. Check your connection and open this page again.', 'تعذر تحميل التواريخ. تحقق من الاتصال وافتح الصفحة مرة أخرى.')}</Notice>}
      {!users ? (!failed && <Spinner />) : (
        <>
          <section aria-label={L('Summary', 'الملخص')} className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {tiles.map((t) => (
              <div key={t.label} className={`rounded-3xl p-5 min-h-[8.5rem] flex flex-col text-[#0d213b] ${t.n ? t.on : 'bg-white'}`}>
                <span className="disp !leading-none text-6xl tabular-nums">{t.n}</span>
                <span className="mt-2 text-lg font-semibold">{t.label}</span>
              </div>
            ))}
          </section>
          <Panel>
            {rows.length > 8 && <input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder={L('Find someone', 'ابحث عن موظف')} aria-label={L('Find someone', 'ابحث عن موظف')} className={`${inputCls} mb-4 sm:max-w-sm`} />}
            <ul className="divide-y divide-slate-200">
              {shown.map(({ user, dates }) => (
                <li key={user.id} className="py-5 first:pt-0 last:pb-0 flex flex-wrap md:flex-nowrap items-center gap-x-6 gap-y-3">
                  <div className="w-full md:w-52 shrink-0 min-w-0">
                    <p className="text-lg font-semibold text-slate-900 truncate">{user.name}</p>
                    <p className="text-sm text-slate-600 truncate">{user.jobTitle || user.department}</p>
                  </div>
                  <div className="flex-1 min-w-0 flex flex-wrap gap-2">
                    {dates.length ? dates.map((d) => <DateChip key={d.kind} paper={d} />) : <span className="text-base text-slate-600">{L('No dates yet', 'لا توجد تواريخ بعد')}</span>}
                  </div>
                  <button type="button" onClick={() => setEditing(user)} className={`pill !min-h-[2.75rem] !text-base shrink-0 ${dates.length ? 'line' : 'navy'}`} aria-label={`${dates.length ? L('Change dates', 'تعديل التواريخ') : L('Add dates', 'إضافة التواريخ')}: ${user.name}`}>
                    {dates.length ? L('Change dates', 'تعديل التواريخ') : L('Add dates', 'إضافة التواريخ')}
                  </button>
                </li>
              ))}
            </ul>
            {!shown.length && <p className="text-base text-slate-600">{L('Nobody found.', 'لم يُعثر على أحد.')}</p>}
          </Panel>
        </>
      )}
      {editing && <EditDates person={editing} papers={papers.find((p) => p.userId === editing.id)} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} />}
    </div>
  );
};

/** Home, for admins. It appears only when something runs out within 30 days. */
export const PapersStrip: React.FC = () => {
  const { L, isRtl } = useL();
  const [near, setNear] = useState<(PaperDate & { name: string })[]>([]);
  useEffect(() => {
    let gone = false;
    Promise.all([teamService.getAllPapers(), dataService.getUsers()])
      .then(([papers, users]) => {
        if (gone) return;
        const today = toYmd(new Date());
        const working = new Map(users.filter((u) => !u.disabled && !u.isKiosk).map((u) => [u.id, u.name]));
        setNear(papers.filter((p) => working.has(p.userId)).flatMap((p) => paperDates(p, today).filter((d) => d.days <= 30).map((d) => ({ ...d, name: working.get(p.userId)! }))).sort((a, b) => a.days - b.days));
      })
      .catch((err) => console.warn('Documents:', err));
    return () => { gone = true; };
  }, []);
  if (!near.length) return null;
  const first = near[0];
  return (
    <Link to="/admin/documents" className={`mt-3 rounded-3xl px-5 md:px-8 py-5 flex flex-wrap items-center gap-x-5 gap-y-1 hover:brightness-95 transition ${first.days <= 7 ? 'bg-[#ff8265]' : 'bg-[#ffb52e]'} text-[#0d213b]`}>
      <span className="text-xl font-semibold">{near.length === 1 ? L('1 document to renew', 'وثيقة واحدة تحتاج إلى تجديد') : L(`${near.length} documents to renew`, `وثائق تحتاج إلى تجديد: ${near.length}`)}</span>
      <span className="text-base">{first.name}{L(', ', '، ')}{paperName(first.kind, isRtl)}: {inDays(first.days, isRtl)}</span>
    </Link>
  );
};

/** My TeamFlow: my own dates, once the company has entered them. */
export const MyPapers: React.FC<{ user: User }> = ({ user }) => {
  const { L } = useL();
  const [papers, setPapers] = useState<StaffPapers | null>(null);
  useEffect(() => { teamService.getPapers(user.id).then(setPapers).catch((err) => console.warn('My documents:', err)); }, [user.id, user.companyId]);
  const dates = paperDates(papers, toYmd(new Date()));
  if (!dates.length) return null;
  return (
    <Panel title={L('My documents', 'وثائقي')}>
      <div className="flex flex-wrap gap-2">{dates.map((d) => <DateChip key={d.kind} paper={d} />)}</div>
      <p className="mt-4 text-base text-slate-600">{L('If a date is wrong, tell your admin.', 'إذا كان أحد التواريخ غير صحيح فأخبر المسؤول.')}</p>
    </Panel>
  );
};

/** The same dates inside the staff profile. They are saved on their own, with one button. */
export const PapersInProfile: React.FC<{ userId: string }> = ({ userId }) => {
  const { L } = useL();
  const [dates, setDates] = useState<StaffPapers['dates'] | null>(null);
  const [state, setState] = useState<'same' | 'changed' | 'busy' | 'saved' | 'failed'>('same');
  // Until the dates have arrived there is nothing to save, so a failed load can never wipe them
  useEffect(() => { teamService.getPapers(userId).then((p) => setDates(p?.dates || {})).catch((err) => { console.warn('Documents:', err); setState('failed'); }); }, [userId]);
  const save = async () => {
    if (!dates) return;
    setState('busy');
    try { await teamService.savePapers(userId, dates); setState('saved'); } catch (err) { console.error('Document dates:', err); setState('failed'); }
  };
  const empty = !dates || !Object.values(dates).some(isYmd);
  return (
    <details className="rounded-2xl bg-[#fff4ea] p-5 text-start">
      <summary className="cursor-pointer text-base font-semibold text-slate-900">{L('When their documents expire', 'تواريخ انتهاء الوثائق')}{dates && !empty && ` (${Object.values(dates).filter(isYmd).length})`}</summary>
      <div className="mt-4 space-y-4">
        {dates && <PaperFields dates={dates} onChange={(d) => { setDates(d); setState('changed'); }} />}
        {state === 'failed' && <Notice tone="error">{dates ? L('The dates were not saved. Try again.', 'لم تُحفظ التواريخ. حاول مرة أخرى.') : L('The dates could not be loaded.', 'تعذر تحميل التواريخ.')}</Notice>}
        {dates && <button type="button" onClick={save} disabled={state === 'same' || state === 'busy' || state === 'saved'} className="pill navy !min-h-[2.75rem] !text-base">{state === 'saved' ? L('Dates saved', 'تم حفظ التواريخ') : L('Save dates', 'حفظ التواريخ')}</button>}
      </div>
    </details>
  );
};

export default StaffDocuments;
