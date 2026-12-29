import React, { useState } from 'react';
import { dataService } from '../../services/dataService';
import { teamService } from '../../services/teamService';
import { inviteProblem } from '../../utils/invite';
import { ModalShell } from '../requests/RequestDesignPrimitives';
import { Field, inputCls, Notice, useL } from './ui';

/** Adds a shared clock-in tablet, then shows what to type on it. */
export const AddTablet: React.FC<{ onClose: () => void; onChanged: () => void }> = ({ onClose, onChanged }) => {
  const { L } = useL();
  const companyId = (dataService.getCurrentUser()?.companyId || '').toUpperCase();
  const [form, setForm] = useState(() => ({
    name: L('Front desk tablet', 'جهاز الاستقبال'),
    // Only for signing in: nobody needs a new mailbox for a tablet
    email: `tablet-${1000 + (crypto.getRandomValues(new Uint16Array(1))[0] % 9000)}@${companyId.toLowerCase().replace(/[^a-z0-9-]/g, '') || 'company'}.teamflowone.com`,
    password: '',
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const set = (part: Partial<typeof form>) => { setForm((f) => ({ ...f, ...part })); setError(''); };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || done) return;
    const tablet = { name: form.name.trim(), email: form.email.trim().toLowerCase(), password: form.password };
    if (!tablet.name) return setError(L('Enter a name for the tablet.', 'أدخل اسماً للجهاز.'));
    if (tablet.password.length < 8) return setError(L('The password needs at least 8 characters.', 'كلمة المرور 8 أحرف على الأقل.'));
    setBusy(true);
    setError('');
    try {
      await teamService.addTablet(tablet);
      setForm(tablet);
      setDone(true);
      onChanged();
    } catch (err: any) {
      console.error('Tablet not added:', err);
      setError(err?.code === 'FORBIDDEN' ? L('Only an admin of this company can add a tablet.', 'يمكن لمسؤول الشركة فقط إضافة جهاز.') : L(...inviteProblem(err)));
    } finally { setBusy(false); }
  };

  return (
    <ModalShell
      open onClose={onClose} onSubmit={save} checkFields maxWidthClass="max-w-xl" ariaLabel={L('Add a tablet', 'إضافة جهاز لوحي')}
      title={<h2 className="text-xl font-semibold text-brand">{done ? L('Your tablet is ready', 'الجهاز جاهز') : L('Add a tablet', 'إضافة جهاز لوحي')}</h2>}
      footer={done
        ? <button type="button" className="pill teal w-full sm:w-auto" onClick={onClose}>{L('Done', 'تم')}</button>
        : <button type="submit" disabled={busy} className="pill teal w-full sm:w-auto">{busy ? L('Adding', 'جارٍ الإضافة') : L('Add tablet', 'إضافة الجهاز')}</button>}
    >
      {done ? (
        <div className="space-y-5 text-[#0d213b]">
          <p className="text-base">{L('Write these down now. The password is not shown again.', 'اكتب هذه البيانات الآن، فلن تظهر كلمة المرور مرة أخرى.')}</p>
          <dl className="rounded-2xl bg-[#ffe9d6] px-5 py-4 space-y-3">
            {[[L('Company ID', 'رمز الشركة'), companyId], [L('Email', 'البريد الإلكتروني'), form.email], [L('Password', 'كلمة المرور'), form.password]].map(([k, v]) => (
              <div key={k}><dt className="text-sm text-slate-700">{k}</dt><dd dir="ltr" className="text-base sm:text-lg font-semibold break-words select-all rtl:text-end">{v}</dd></div>
            ))}
          </dl>
          <ol className="list-decimal ps-5 space-y-2 text-base">
            <li>{L('Open TeamFlow on the tablet and sign in with these details.', 'افتح TeamFlow على الجهاز وسجّل الدخول بهذه البيانات.')}</li>
            <li>{L('Choose where the tablet is.', 'اختر مكان الجهاز.')}</li>
            <li>{L('Each person saves a PIN in My TeamFlow, then clocks in with their name and PIN.', 'يحفظ كل موظف رمزه من "حسابي"، ثم يسجل حضوره باسمه ورمزه.')}</li>
          </ol>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="rounded-2xl bg-[#ccf3ed] px-5 py-4 text-[#0d213b]">
            <p className="text-lg font-semibold">{L('A tablet doesn’t count as a user', 'الجهاز لا يُحتسب مستخدماً')}</p>
            <p className="text-base mt-0.5">{L('Add as many as you need, on any plan.', 'أضف العدد الذي تحتاجه في أي باقة.')}</p>
          </div>
          <Field label={L('Tablet name', 'اسم الجهاز')}><input required maxLength={150} autoComplete="off" value={form.name} onChange={(e) => set({ name: e.target.value })} className={inputCls} /></Field>
          <Field label={L('Email for signing in', 'بريد تسجيل الدخول')}><input required type="email" maxLength={200} dir="ltr" autoComplete="off" value={form.email} onChange={(e) => set({ email: e.target.value })} className={`${inputCls} text-start`} /></Field>
          <p className="text-sm text-slate-600 !mt-2">{L('We made this one for you. It only signs the tablet in and cannot receive email.', 'أنشأناه لك. يُستخدم لدخول الجهاز فقط ولا يستقبل الرسائل.')}</p>
          <Field label={L('Password, at least 8 characters', 'كلمة المرور، 8 أحرف على الأقل')}><input required minLength={8} maxLength={128} dir="ltr" autoComplete="new-password" autoCapitalize="none" spellCheck={false} value={form.password} onChange={(e) => set({ password: e.target.value })} className={`${inputCls} text-start`} /></Field>
          {error && <Notice tone="error">{error}</Notice>}
        </div>
      )}
    </ModalShell>
  );
};
