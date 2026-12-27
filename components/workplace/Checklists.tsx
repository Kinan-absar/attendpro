import React, { useCallback, useEffect, useState } from 'react';
import type { Checklist, ChecklistRun, Project, User } from '../../types';
import { dataService } from '../../services/dataService';
import { teamService } from '../../services/teamService';
import { useDialog } from '../../utils/DialogContext';
import { toYmd } from '../../utils/workday';
import { ModalShell } from '../requests/RequestDesignPrimitives';
import { Field, hhmm, inputCls, Notice, PageTitle, Panel, Spinner, useL } from './ui';

type Draft = Omit<Checklist, 'id' | 'companyId' | 'items'> & { id?: string; text: string };

const Checklists: React.FC<{ user: User }> = ({ user }) => {
  const { L, dir } = useL();
  const { showAlert, showConfirm } = useDialog();
  const isAdmin = user.role === 'admin';
  const [lists, setLists] = useState<Checklist[] | null>(null);
  const [runs, setRuns] = useState<Record<string, ChecklistRun>>({});
  const [projects, setProjects] = useState<Project[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    try {
      const [all, today, places] = await Promise.all([
        teamService.getChecklists(), teamService.getChecklistRuns(toYmd(new Date())), dataService.getProjects(isAdmin ? undefined : user.id),
      ]);
      setProjects(places);
      setLists(isAdmin ? all : all.filter((l) => !l.projectId || places.some((p) => p.id === l.projectId)));
      setRuns(Object.fromEntries(today.map((r) => [r.checklistId, r])));
      setError(false);
    } catch (err) {
      console.error('Checklists:', err);
      setLists((l) => l || []);
      setError(true);
    }
  }, [user.id, user.companyId, isAdmin]);
  useEffect(() => {
    load();
    const timer = setInterval(load, 120000); // colleagues tick the same list
    return () => clearInterval(timer);
  }, [load]);

  const tick = async (list: Checklist, i: number, on: boolean) => {
    setBusy(`${list.id}-${i}`);
    try {
      const run = await teamService.tick(list, runs[list.id], i, on);
      setRuns((r) => ({ ...r, [list.id]: run }));
    } catch (err) {
      console.error(err);
      await load(); // a colleague may have started the list a moment ago
      await showAlert(L('That tick was not saved. The list is refreshed, so please try again.', 'لم تُحفظ العلامة. تم تحديث القائمة، يرجى المحاولة مرة أخرى.'), undefined, 'warning');
    } finally { setBusy(''); }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    const { text, ...rest } = draft;
    const items = text.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 40);
    if (!items.length) return;
    setBusy('save');
    try { await teamService.saveChecklist({ ...rest, items }); setDraft(null); await load(); } catch (err) {
      console.error(err);
      await showAlert(L('The checklist could not be saved.', 'تعذر حفظ القائمة.'), undefined, 'error');
    } finally { setBusy(''); }
  };
  const remove = async () => {
    if (!draft?.id || !(await showConfirm(L('Staff will no longer see this checklist.', 'لن يرى الموظفون هذه القائمة بعد الآن.'), L('Delete checklist?', 'حذف القائمة؟'), 'warning'))) return;
    try { await teamService.deleteChecklist(draft.id); setDraft(null); await load(); } catch (err) {
      console.error(err);
      await showAlert(L('The checklist could not be deleted.', 'تعذر حذف القائمة.'), undefined, 'error');
    }
  };

  const kinds = { opening: L('Opening', 'الافتتاح'), closing: L('Closing', 'الإغلاق'), other: L('During the day', 'خلال اليوم') };
  const starter = (kind: Checklist['kind']): Draft => ({
    kind, projectId: null, projectName: null,
    title: kind === 'closing' ? L('Closing', 'الإغلاق') : L('Opening', 'الافتتاح'),
    text: kind === 'closing'
      ? L('Count the till\nClean the counters\nTurn off equipment\nSet the alarm and lock up', 'جرد الصندوق\nتنظيف الأسطح\nإيقاف الأجهزة\nتشغيل الإنذار وإقفال الباب')
      : L('Lights and air conditioning on\nCheck the fridge temperature\nCount the till\nOpen the doors', 'تشغيل الإضاءة والتكييف\nفحص حرارة الثلاجة\nجرد الصندوق\nفتح الأبواب'),
  });

  return (
    <div dir={dir} className="space-y-6 pb-12 text-start">
      <PageTitle title={L('Checklists', 'قوائم المهام')} note={L('A fresh copy starts every day. Each tick shows who did it and when.', 'تبدأ نسخة جديدة كل يوم، وتظهر مع كل علامة هوية منفذها ووقتها.')}>
        {isAdmin && <button type="button" className="pill" onClick={() => setDraft(starter('opening'))}>{L('New checklist', 'قائمة جديدة')}</button>}
      </PageTitle>
      {error && <Notice tone="error">{L('Checklists could not be loaded. Check your connection.', 'تعذر تحميل القوائم. تحقق من الاتصال.')}</Notice>}
      {lists === null ? <Spinner /> : lists.length === 0 && !error ? (
        <Panel>
          <p className="text-lg text-slate-700 max-w-xl">{isAdmin ? L('Start with the two most teams need, then change the lines to suit you.', 'ابدأ بالقائمتين الأكثر استخداماً ثم عدّل البنود لتناسبك.') : L('Your admin has not added a checklist yet.', 'لم يضف المسؤول قائمة بعد.')}</p>
          {isAdmin && <div className="row"><button type="button" className="pill teal" onClick={() => setDraft(starter('opening'))}>{L('Opening checklist', 'قائمة الافتتاح')}</button><button type="button" className="pill navy" onClick={() => setDraft(starter('closing'))}>{L('Closing checklist', 'قائمة الإغلاق')}</button></div>}
        </Panel>
      ) : (
        <div className="grid lg:grid-cols-2 gap-5 items-start">
          {lists.map((list) => {
            const done = runs[list.id]?.done || {};
            const count = list.items.filter((_, i) => done[i]).length;
            const all = count === list.items.length;
            return (
              <section key={list.id} className={`rounded-3xl p-6 md:p-8 transition-colors ${all ? 'bg-[#ccf3ed]' : 'bg-white'}`}>
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <h2 className="text-2xl font-semibold text-brand">{list.title}</h2>
                    <p className="text-slate-600">{[kinds[list.kind], list.projectName].filter(Boolean).join(' · ')}</p>
                  </div>
                  <span className="disp text-3xl text-brand tabular-nums shrink-0" dir="ltr">{count}/{list.items.length}</span>
                </div>
                <ul className="mt-5 space-y-2">
                  {list.items.map((item, i) => {
                    const mark = done[i];
                    // The database lets people take back only their own tick
                    const locked = Boolean(mark && mark.uid !== user.id);
                    return (
                      <li key={i}>
                        <button type="button" role="checkbox" aria-checked={Boolean(mark)} disabled={busy === `${list.id}-${i}` || locked} onClick={() => tick(list, i, !mark)}
                          className={`w-full min-h-[3.5rem] rounded-2xl px-4 py-2.5 flex items-center gap-4 text-start ${mark ? 'bg-[#ccf3ed]' : 'bg-slate-100 hover:bg-[#ffe9d6]'}`}>
                          <span className={`w-8 h-8 rounded-full shrink-0 flex items-center justify-center ${mark ? 'bg-[#0f8a7c] text-white' : 'bg-white'}`} aria-hidden="true">{mark && <i className="fa-solid fa-check" />}</span>
                          <span className="min-w-0"><span className="block text-lg text-slate-900">{item}</span>
                            {mark && <span className="block text-sm text-slate-700">{mark.name}{L(', ', '، ')}<span dir="ltr" className="tabular-nums">{hhmm(new Date(mark.at))}</span></span>}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {isAdmin && <button type="button" className="mt-4 min-h-[2.75rem] font-medium text-brand-accent-text underline underline-offset-4" onClick={() => setDraft({ id: list.id, title: list.title, kind: list.kind, projectId: list.projectId ?? null, projectName: list.projectName ?? null, text: list.items.join('\n') })}>{L('Edit checklist', 'تعديل القائمة')}</button>}
              </section>
            );
          })}
        </div>
      )}

      {draft && (
        <ModalShell open onClose={() => setDraft(null)} onSubmit={save} checkFields maxWidthClass="max-w-lg"
          title={<h2 className="text-xl font-semibold text-brand">{draft.id ? L('Edit checklist', 'تعديل القائمة') : L('New checklist', 'قائمة جديدة')}</h2>}
          footer={<div className="flex flex-wrap gap-2.5 justify-between"><button type="submit" disabled={busy === 'save'} className="pill teal">{L('Save', 'حفظ')}</button>
            {draft.id && <button type="button" className="pill line text-rose-700" onClick={remove}>{L('Delete checklist', 'حذف القائمة')}</button>}</div>}>
          <div className="space-y-4">
            <Field label={L('Name', 'الاسم')}><input type="text" required maxLength={120} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} className={inputCls} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={L('When', 'الوقت')}><select value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as Checklist['kind'] })} className={inputCls}>{(['opening', 'other', 'closing'] as const).map((k) => <option key={k} value={k}>{kinds[k]}</option>)}</select></Field>
              <Field label={L('Place', 'الموقع')}><select value={draft.projectId || ''} onChange={(e) => { const p = projects.find((x) => x.id === e.target.value); setDraft({ ...draft, projectId: p?.id ?? null, projectName: p?.name ?? null }); }} className={inputCls}><option value="">{L('Everywhere', 'كل المواقع')}</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
            </div>
            <Field label={L('What to do, one per line', 'المهام، مهمة في كل سطر')}><textarea required rows={8} value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} className={`${inputCls} !h-auto py-3 leading-relaxed`} /></Field>
            {draft.id && <p className="text-sm text-slate-600">{L('Best changed before the day starts, because today’s ticks follow the line order.', 'يفضل التعديل قبل بدء اليوم، لأن علامات اليوم تتبع ترتيب الأسطر.')}</p>}
          </div>
        </ModalShell>
      )}
    </div>
  );
};

export default Checklists;
