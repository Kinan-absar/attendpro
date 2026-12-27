import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { Project, RotaShift, ShiftSchedule, User } from '../../types';
import { dataService } from '../../services/dataService';
import { teamService } from '../../services/teamService';
import { useDialog } from '../../utils/DialogContext';
import { addDays, plannedShifts, toYmd, weekDays, weekStartOf } from '../../utils/workday';
import { ModalShell } from '../requests/RequestDesignPrimitives';
import { Field, inputCls, Notice, PageTitle, Panel, shiftColour, Spinner, Times, useL } from './ui';

type Draft = Omit<RotaShift, 'id' | 'companyId' | 'week'> & { id?: string };

const Rota: React.FC<{ user: User }> = ({ user }) => {
  const { L, dir, isRtl, dayLabel, locale } = useL();
  const { showAlert, showConfirm } = useDialog();
  const isAdmin = user.role === 'admin';
  const today = toYmd(new Date());
  const [week, setWeek] = useState(weekStartOf(today));
  const [shifts, setShifts] = useState<RotaShift[] | null>(null);
  const [staff, setStaff] = useState<User[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [schedules, setSchedules] = useState<ShiftSchedule[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [phoneDay, setPhoneDay] = useState(today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const days = useMemo(() => weekDays(week), [week]);

  const load = useCallback(async () => {
    try {
      setShifts(await teamService.getRotaWeek(week));
      setError(false);
    } catch (err) {
      console.error('Rota:', err);
      setShifts([]);
      setError(true);
    }
  }, [week, user.companyId]);
  useEffect(() => { setShifts(null); load(); }, [load]);
  useEffect(() => {
    dataService.getCompanyStaffDirectory()
      .then((all) => setStaff(all.filter((u) => !u.disabled && u.activationStatus !== 'pending' && !u.isKiosk)))
      .catch((e) => console.error(e));
    dataService.getProjects().then(setProjects);
    dataService.getShiftSchedules().then(setSchedules).catch((e) => console.error(e));
  }, [user.companyId]);

  const go = (d: string) => { setWeek(weekStartOf(d)); setPhoneDay(d); };
  const run = async (work: () => Promise<any>, failed: string) => {
    setBusy(true);
    try { await work(); await load(); return true; } catch (err) {
      console.error(err);
      await showAlert(failed, undefined, 'error');
      await load();
      return false;
    } finally { setBusy(false); }
  };

  const list = shifts || [];
  const drafts = list.filter((s) => s.status === 'draft').length;
  const free = list.filter((s) => s.status === 'published' && s.day >= today && s.userId !== user.id && (!s.userId || s.offered));
  const mine = list.filter((s) => s.userId === user.id);
  const nameOf = (s: RotaShift) => staff.find((u) => u.id === s.userId)?.name || s.userName || '';
  const weekLabel = `${new Date(`${days[0]}T12:00`).toLocaleDateString(locale, { day: 'numeric', month: 'short' })} – ${new Date(`${days[6]}T12:00`).toLocaleDateString(locale, { day: 'numeric', month: 'short' })}`;

  const blank = (day: string, person: User | null): Draft => ({
    day, startTime: '09:00', endTime: '17:00', userId: person?.id ?? null, userName: person?.name ?? null,
    projectId: null, projectName: null, note: '', status: 'draft', offered: false, takenFrom: null,
  });
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    if (await run(() => teamService.saveRotaShift(draft), L('The shift could not be saved. Try again.', 'تعذر حفظ الوردية. حاول مرة أخرى.'))) setDraft(null);
  };
  const edit = (s: RotaShift) => { const { companyId, week: _w, ...rest } = s; setDraft({ projectId: null, projectName: null, note: '', takenFrom: null, ...rest }); };

  const take = async (s: RotaShift) => {
    const clash = mine.find((m) => m.day === s.day);
    const ok = await showConfirm(
      `${dayLabel(s.day)}, ${s.startTime} – ${s.endTime}. ${clash ? L(`You already work ${clash.startTime} – ${clash.endTime} that day.`, `لديك دوام في اليوم نفسه من ${clash.startTime} إلى ${clash.endTime}.`) : ''}`,
      L('Take this shift?', 'هل تأخذ هذه الوردية؟')
    );
    if (ok) await run(() => teamService.takeShift(s), L('Someone else took it first, or it is no longer open.', 'سبقك زميل إليها أو لم تعد متاحة.'));
  };

  const Chip: React.FC<{ s: RotaShift; showName?: boolean }> = ({ s, showName }) => (
    <button type="button" onClick={() => edit(s)}
      className={`relative w-full text-start rounded-xl px-3 py-2 ${shiftColour(s.startTime)} ${s.status === 'draft' ? 'outline-dashed outline-2 -outline-offset-2 outline-[#0d213b]/50' : ''}`}>
      {showName && <span className="block font-semibold truncate">{s.userId ? nameOf(s) : L('Open to anyone', 'متاحة للجميع')}</span>}
      <Times from={s.startTime} to={s.endTime} className="text-sm font-semibold" />
      {(s.projectName || s.note) && <span className="block text-xs truncate">{[s.projectName, s.note].filter(Boolean).join(' · ')}</span>}
      {s.offered && <span className="block text-xs font-semibold">{L('Offered to colleagues', 'معروضة للزملاء')}</span>}
      {s.takenFrom && <span className="block text-xs truncate">{L(`Took over from ${s.takenFrom}`, `بدلاً من ${s.takenFrom}`)}</span>}
    </button>
  );
  const fixedShift = (uid: string, day: string) => plannedShifts(uid, day, schedules)[0];

  return (
    <div dir={dir} className="space-y-6 pb-12 text-start">
      <PageTitle title={isAdmin ? L('Weekly shifts', 'ورديات الأسبوع') : L('My shifts', 'وردياتي')} note={isAdmin
        ? L('Plan the week, then publish it. Your team sees nothing until you do.', 'خطط الأسبوع ثم انشره. لا يرى فريقك شيئاً قبل النشر.')
        : L('Your week, and shifts you can pick up.', 'أسبوعك والورديات التي يمكنك أخذها.')}>
        {isAdmin && (
          <>
            <button type="button" className="pill line" disabled={busy} onClick={() => run(async () => {
              const n = await teamService.copyWeek(addDays(week, -7), week);
              if (!n) await showAlert(L('There is nothing new to copy from last week.', 'لا يوجد جديد لنسخه من الأسبوع الماضي.'));
            }, L('Last week could not be copied.', 'تعذر نسخ الأسبوع الماضي.'))}>{L('Copy last week', 'نسخ الأسبوع الماضي')}</button>
            <button type="button" className="pill" disabled={busy || drafts === 0} onClick={() => run(() => teamService.publishWeek(week), L('The shifts could not be published. Try again.', 'تعذر نشر الورديات. حاول مرة أخرى.'))}>
              {drafts > 0 ? L(`Publish ${drafts} ${drafts === 1 ? 'shift' : 'shifts'}`, `نشر الورديات (${drafts})`) : L('All published', 'كل شيء منشور')}
            </button>
          </>
        )}
      </PageTitle>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="chip" aria-label={L('Previous week', 'الأسبوع السابق')} onClick={() => go(addDays(week, -7))}><i className={`fa-solid ${isRtl ? 'fa-arrow-right' : 'fa-arrow-left'}`} aria-hidden="true" /></button>
        <span className="chip tabular-nums min-w-[11rem] justify-center">{weekLabel}</span>
        <button type="button" className="chip" aria-label={L('Next week', 'الأسبوع التالي')} onClick={() => go(addDays(week, 7))}><i className={`fa-solid ${isRtl ? 'fa-arrow-left' : 'fa-arrow-right'}`} aria-hidden="true" /></button>
        {week !== weekStartOf(today) && <button type="button" className="chip dark" onClick={() => go(today)}>{L('This week', 'هذا الأسبوع')}</button>}
      </div>

      {error && <Notice tone="error">{L('The shifts could not be loaded. Check your connection.', 'تعذر تحميل الورديات. تحقق من الاتصال.')}</Notice>}
      {shifts === null ? <Spinner /> : isAdmin ? (
        <>
          {/* Phone: one day at a time */}
          <div className="lg:hidden space-y-4">
            <div className="subs">{days.map((d) => <button key={d} type="button" className="sub" aria-current={d === phoneDay ? 'page' : undefined} onClick={() => setPhoneDay(d)}>{dayLabel(d, 'short')}</button>)}</div>
            <div className="bg-white rounded-3xl p-4 space-y-2.5">
              {list.filter((s) => s.day === phoneDay).map((s) => <Chip key={s.id} s={s} showName />)}
              {list.every((s) => s.day !== phoneDay) && <p className="p-2 text-base text-slate-600">{L('Nothing planned this day. People with fixed hours still work as usual.', 'لا شيء مخطط في هذا اليوم. من لديه دوام ثابت يعمل كالمعتاد.')}</p>}
              <button type="button" className="pill navy w-full" onClick={() => setDraft(blank(phoneDay, null))}>{L('Add a shift', 'إضافة وردية')}</button>
            </div>
          </div>

          {/* Desktop: the whole week */}
          <div className="hidden lg:block bg-white rounded-3xl p-4 overflow-x-auto">
            <table className="w-full table-fixed border-separate border-spacing-1.5 min-w-[60rem]">
              <thead><tr>
                <th className="w-44" />
                {days.map((d) => <th key={d} className={`py-2 text-base font-semibold ${d === today ? 'text-brand-accent-text' : 'text-slate-700'}`}>{dayLabel(d, 'short')}</th>)}
              </tr></thead>
              <tbody>
                {[null, ...staff].map((u) => (
                  <tr key={u?.id || 'open'}>
                    <th className="text-start align-top pt-2 pe-2 font-semibold text-slate-900 truncate">{u ? u.name : L('Open to anyone', 'متاحة للجميع')}</th>
                    {days.map((d) => {
                      const cell = list.filter((s) => s.day === d && (u ? s.userId === u.id : !s.userId));
                      const fixed = u && cell.length === 0 ? fixedShift(u.id, d) : null;
                      return (
                        <td key={d} className="align-top">
                          <div className={`group min-h-[4rem] rounded-xl p-1 space-y-1 ${u ? 'bg-slate-50' : 'bg-[#ccf3ed]/60'}`}>
                            {cell.map((s) => <Chip key={s.id} s={s} />)}
                            <button type="button" onClick={() => setDraft({ ...blank(d, u), ...(fixed ? { startTime: fixed.startTime, endTime: fixed.endTime } : {}) })}
                              aria-label={`${L('Add a shift', 'إضافة وردية')}: ${u?.name || L('Open to anyone', 'متاحة للجميع')}, ${dayLabel(d, 'short')}`}
                              className={`w-full rounded-lg text-sm text-slate-600 hover:bg-white focus-visible:opacity-100 ${cell.length ? 'min-h-[1.75rem] opacity-0 group-hover:opacity-100' : 'min-h-[3.5rem]'}`}>
                              {fixed ? <Times from={fixed.startTime} to={fixed.endTime} /> : <i className="fa-solid fa-plus opacity-40" aria-hidden="true" />}
                            </button>
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="px-2 pt-3 text-sm text-slate-600">{L('Grey times are fixed hours. A shift you add replaces them for that day. A dashed edge means not published yet.', 'الأوقات الرمادية هي الدوام الثابت، وتحل الوردية التي تضيفها محله في ذلك اليوم. الإطار المتقطع يعني أنها لم تُنشر بعد.')}</p>
          </div>
        </>
      ) : (
        <div className="grid lg:grid-cols-2 gap-5">
          <Panel title={L('My week', 'أسبوعي')}>
            <ul className="space-y-2.5">
              {days.map((d) => {
                const own = mine.filter((s) => s.day === d);
                const fixed = own.length === 0 ? fixedShift(user.id, d) : null;
                return (
                  <li key={d} className="grid grid-cols-[5.5rem_1fr] gap-3 items-start">
                    <span className={`pt-2.5 font-semibold ${d === today ? 'text-brand-accent-text' : 'text-slate-700'}`}>{dayLabel(d, 'short')}</span>
                    <div className="space-y-2">
                      {own.map((s) => (
                        <div key={s.id} className={`rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 ${shiftColour(s.startTime)}`}>
                          <span><Times from={s.startTime} to={s.endTime} className="font-semibold" />{(s.projectName || s.note) && <span className="block text-sm">{[s.projectName, s.note].filter(Boolean).join(' · ')}</span>}</span>
                          {d >= today && <button type="button" disabled={busy} className="min-h-[2.5rem] text-sm font-semibold underline underline-offset-4" onClick={() => run(() => teamService.offerShift(s.id, !s.offered), L('That did not work. Try again.', 'لم ينجح ذلك. حاول مرة أخرى.'))}>
                            {s.offered ? L('Keep it after all', 'سأحتفظ بها') : L('Offer to colleagues', 'عرضها على الزملاء')}
                          </button>}
                        </div>
                      ))}
                      {fixed && <div className="rounded-xl px-4 py-2.5 bg-slate-100 text-slate-800 font-semibold"><Times from={fixed.startTime} to={fixed.endTime} /></div>}
                      {own.length === 0 && !fixed && <div className="px-4 py-2.5 text-slate-500">{L('Off', 'راحة')}</div>}
                    </div>
                  </li>
                );
              })}
            </ul>
            {mine.some((s) => s.offered) && <p className="mt-4 text-sm text-slate-600">{L('An offered shift is still yours until a colleague takes it.', 'تبقى الوردية المعروضة لك حتى يأخذها أحد الزملاء.')}</p>}
          </Panel>
          <Panel title={L('Shifts you can take', 'ورديات متاحة لك')}>
            {free.length === 0 ? <p className="text-base text-slate-600">{L('No open shifts this week. Check next week too.', 'لا توجد ورديات متاحة هذا الأسبوع. تحقق من الأسبوع القادم أيضاً.')}</p> : (
              <ul className="space-y-2.5">
                {free.map((s) => (
                  <li key={s.id} className={`rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 ${shiftColour(s.startTime)}`}>
                    <span className="min-w-0"><span className="block font-semibold">{dayLabel(s.day)}</span><Times from={s.startTime} to={s.endTime} className="text-lg font-semibold" />
                      <span className="block text-sm">{[s.userId ? L(`From ${s.userName}`, `من ${s.userName}`) : null, s.projectName, s.note].filter(Boolean).join(' · ')}</span></span>
                    <button type="button" disabled={busy} className="chip" onClick={() => take(s)}>{L('Take it', 'آخذها')}</button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      )}

      {draft && (
        <ModalShell open onClose={() => setDraft(null)} onSubmit={save} checkFields maxWidthClass="max-w-lg"
          title={<h2 className="text-xl font-semibold text-brand">{draft.id ? L('Change shift', 'تعديل الوردية') : L('Add a shift', 'إضافة وردية')}</h2>}
          footer={<div className="flex flex-wrap gap-2.5 justify-between">
            <button type="submit" disabled={busy} className="pill teal">{L('Save', 'حفظ')}</button>
            {draft.id && <button type="button" disabled={busy} className="pill line text-rose-700" onClick={async () => { if (await run(() => teamService.deleteRotaShift(draft.id!), L('The shift could not be deleted.', 'تعذر حذف الوردية.'))) setDraft(null); }}>{L('Delete shift', 'حذف الوردية')}</button>}
          </div>}>
          <div className="space-y-4">
            <Field label={L('Who', 'الموظف')}>
              <select value={draft.userId || ''} className={inputCls} onChange={(e) => {
                const u = staff.find((x) => x.id === e.target.value);
                setDraft({ ...draft, userId: u?.id ?? null, userName: u?.name ?? null, offered: false, takenFrom: null });
              }}>
                <option value="">{L('Open: anyone can take it', 'متاحة: يمكن لأي موظف أخذها')}</option>
                {staff.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            </Field>
            <Field label={L('Day', 'اليوم')}><input type="date" required value={draft.day} onChange={(e) => e.target.value && setDraft({ ...draft, day: e.target.value })} className={inputCls} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={L('Starts', 'يبدأ')}><input type="time" required value={draft.startTime} onChange={(e) => setDraft({ ...draft, startTime: e.target.value })} className={inputCls} /></Field>
              <Field label={L('Ends', 'ينتهي')}><input type="time" required value={draft.endTime} onChange={(e) => setDraft({ ...draft, endTime: e.target.value })} className={inputCls} /></Field>
            </div>
            <Field label={L('Place', 'الموقع')}>
              <select value={draft.projectId || ''} className={inputCls} onChange={(e) => { const p = projects.find((x) => x.id === e.target.value); setDraft({ ...draft, projectId: p?.id ?? null, projectName: p?.name ?? null }); }}>
                <option value="">{L('Any', 'أي موقع')}</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </Field>
            <Field label={L('Note, for example "Till 2" or "Reception"', 'ملاحظة، مثل "الصندوق 2" أو "الاستقبال"')}><input type="text" maxLength={200} value={draft.note || ''} onChange={(e) => setDraft({ ...draft, note: e.target.value })} className={inputCls} /></Field>
            {draft.status === 'published' && <p className="text-sm text-slate-600">{L('This shift is already published, so the change shows straight away.', 'هذه الوردية منشورة، لذلك يظهر التعديل فوراً.')}</p>}
          </div>
        </ModalShell>
      )}
    </div>
  );
};

export default Rota;
