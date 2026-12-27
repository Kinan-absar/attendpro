import React, { useEffect, useState } from 'react';
import type { User, WorkplaceSettings } from '../../types';
import { teamService } from '../../services/teamService';
import { useDialog } from '../../utils/DialogContext';
import { turnOnPhoneAlerts } from './phoneAlerts';
import { Field, inputCls, Notice, Panel, Spinner, Switch, useL } from './ui';

export const WorkplaceSettingsPanel: React.FC<{ user: User }> = ({ user }) => {
  const { L, isRtl } = useL();
  const { showAlert } = useDialog();
  const [s, setS] = useState<WorkplaceSettings | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { teamService.getSettings().then(setS).catch((e) => { console.error(e); setFailed(true); }); }, [user.companyId]);

  const save = async (patch: Partial<WorkplaceSettings>) => {
    if (!s) return;
    const before = s;
    setS({ ...s, ...patch });
    setBusy(true);
    try { await teamService.saveSettings(patch); } catch (err) {
      console.error(err);
      setS(before);
      await showAlert(L('The setting was not saved. Try again.', 'لم يُحفظ الإعداد. حاول مرة أخرى.'), undefined, 'error');
    } finally { setBusy(false); }
  };
  const lang: 'ar' | 'en' = isRtl ? 'ar' : 'en';
  const me = s?.summaryTo?.[user.id] || { email: false, push: false, lang };
  const summary = async (patch: Partial<typeof me>) => {
    if (patch.push) {
      const ok = await turnOnPhoneAlerts().catch((e) => { console.error(e); return false; });
      if (!ok) return showAlert(L('This device is blocking alerts from TeamFlow. Allow notifications in its settings, then try again.', 'هذا الجهاز يحظر تنبيهات TeamFlow. اسمح بالإشعارات من إعداداته ثم حاول مرة أخرى.'), undefined, 'warning');
    }
    await save({ summaryTo: { ...(s?.summaryTo || {}), [user.id]: { ...me, lang, ...patch } } });
  };

  if (failed) return <div className="mt-8"><Notice tone="error">{L('Workplace settings could not be loaded.', 'تعذر تحميل إعدادات العمل.')}</Notice></div>;
  if (!s) return <Spinner />;
  return (
    <div className="mt-8 grid lg:grid-cols-2 gap-5 text-start">
      <Panel title={L('My morning summary', 'ملخصي الصباحي')} className="!bg-[#ffe9d6]">
        <p className="-mt-3 mb-5 text-base text-slate-700">{L('Who is late, on leave or missing, and what waits for your approval.', 'المتأخرون والغائبون ومن في إجازة، وما ينتظر اعتمادك.')}</p>
        <div className="space-y-4">
          <Switch on={me.email} disabled={busy} onChange={(email) => summary({ email })} label={L('Send it by email', 'إرساله بالبريد الإلكتروني')} note={user.email} />
          <Switch on={me.push} disabled={busy} onChange={(push) => summary({ push })} label={L('Send a phone alert', 'إرسال تنبيه للهاتف')} note={L('To the devices where you allowed alerts.', 'إلى الأجهزة التي سمحت فيها بالتنبيهات.')} />
          <Field label={L('What time?', 'في أي وقت؟')}>
            <select value={s.summaryHour} disabled={busy} onChange={(e) => save({ summaryHour: Number(e.target.value) })} className={`${inputCls} !bg-white`}>
              {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{`${String(h).padStart(2, '0')}:00`}</option>)}
            </select>
          </Field>
          <p className="text-sm text-slate-700">{L(`It arrives within the hour after this time (${s.timezone}). Choose a time after most people start.`, `يصل خلال الساعة التالية لهذا الوقت (${s.timezone}). اختر وقتاً بعد بدء دوام أغلب الفريق.`)}</p>
        </div>
      </Panel>
      <Panel title={L('Workplace rules', 'قواعد العمل')}>
        <div className="space-y-6">
          <Field label={L('Annual leave days for everyone', 'أيام الإجازة السنوية للجميع')}>
            <input type="number" min={0} max={365} defaultValue={s.annualLeaveDays} disabled={busy} className={inputCls}
              onBlur={(e) => { const n = Math.round(Number(e.target.value)); if (e.target.value !== '' && n >= 0 && n <= 365 && n !== s.annualLeaveDays) save({ annualLeaveDays: n }); }} />
            <span className="block mt-1.5 text-sm text-slate-600">{L('Set a different number for one person in their staff profile.', 'يمكنك تحديد عدد مختلف لموظف معيّن من ملفه.')}</span>
          </Field>
          <Switch on={s.requireWorkplace} disabled={busy} onChange={(requireWorkplace) => save({ requireWorkplace })}
            label={L('Clock-in needs a workplace', 'تسجيل الحضور يتطلب موقع عمل')}
            note={L('Stops anyone from clocking in without a place, which would skip the location check.', 'يمنع تسجيل الحضور دون موقع، لأن ذلك يتجاوز فحص الموقع.')} />
        </div>
      </Panel>
    </div>
  );
};
