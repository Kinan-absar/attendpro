import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import * as ReactRouterDOM from 'react-router-dom';
import type { Project, SubscriptionRecord, User } from '../../types';
import { dataService } from '../../services/dataService';
import { teamService } from '../../services/teamService';
import { inviteProblem, joinLink, nextEmployeeId, planPlaces } from '../../utils/invite';
import { qrPath } from '../../utils/qr';
import { ModalShell } from '../requests/RequestDesignPrimitives';
import { Field, inputCls, Notice, useL } from './ui';

const { Link } = ReactRouterDOM as any;

const Qr: React.FC<{ link: string; label: string; className?: string }> = ({ link, label, className = '' }) => {
  const { path, size } = useMemo(() => qrPath(link), [link]);
  return <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges" className={className}><rect width={size} height={size} fill="#fff" /><path d={path} fill="#0d213b" /></svg>;
};

/** A4 page for the wall, always in both languages. */
const JoinPoster: React.FC<{ link: string; company: string; companyId: string; onClose: () => void }> = ({ link, company, companyId, onClose }) => {
  const { L, dir } = useL();
  useEffect(() => {
    // Runs before the window underneath, so Escape closes only the poster
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); onClose(); } };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [onClose]);
  const steps = {
    en: ['Open your phone camera and point it at the square.', 'Enter your name, email and a password.', 'Wait until your manager approves you.'],
    ar: ['افتح كاميرا هاتفك ووجّهها إلى المربع.', 'أدخل اسمك وبريدك وكلمة مرور.', 'انتظر حتى يوافق مديرك على حسابك.'],
  };
  const Steps: React.FC<{ lang: 'en' | 'ar' }> = ({ lang }) => (
    <ol lang={lang} dir={lang === 'ar' ? 'rtl' : 'ltr'} className="space-y-3 text-start text-base sm:text-lg leading-snug">
      {steps[lang].map((s, i) => <li key={s} className="flex gap-3"><span className="font-bold text-[#0f766e] tabular-nums">{i + 1}</span><span>{s}</span></li>)}
    </ol>
  );
  return createPortal(
    <div className="print-sheet fixed inset-0 z-[210] bg-slate-950/50 overflow-y-auto p-3 sm:p-8" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={L('Poster', 'الملصق')} className="mx-auto max-w-2xl bg-white rounded-3xl overflow-hidden text-[#0d213b]">
        <div className="bg-[#0d213b] text-white p-6 sm:p-10">
          <div className="flex flex-wrap justify-between gap-x-6 gap-y-1 text-2xl sm:text-3xl font-bold"><span lang="en">Join the team</span><span lang="ar" dir="rtl">انضم إلى الفريق</span></div>
          <div className="mt-2 text-lg sm:text-xl text-[#ffd0a6]" dir="auto">{company}</div>
        </div>
        <div className="p-6 sm:p-10">
          <Qr link={link} label={L('QR code for joining', 'رمز QR للانضمام')} className="w-full max-w-[22rem] mx-auto" />
          <div className="mt-2 text-center text-lg"><span lang="en">Company ID</span> <span className="mx-2 font-bold text-2xl" dir="ltr">{companyId}</span> <span lang="ar">رمز الشركة</span></div>
          <div dir="ltr" className="mt-8 grid sm:grid-cols-2 print:grid-cols-2 gap-8"><Steps lang="en" /><Steps lang="ar" /></div>
        </div>
        <div dir={dir} className="p-6 pt-0 sm:px-10 sm:pb-10 flex flex-wrap gap-2.5 print:hidden">
          <button type="button" autoFocus className="pill teal" onClick={() => window.print()}>{L('Print or save as PDF', 'طباعة أو حفظ PDF')}</button>
          <button type="button" className="pill line" onClick={onClose}>{L('Close', 'إغلاق')}</button>
        </div>
      </div>
    </div>,
    document.body
  );
};

export const InvitePeople: React.FC<{ users: User[]; projects: Project[]; onClose: () => void; onChanged: () => void }> = ({ users, projects, onClose, onChanged }) => {
  const { L, isRtl } = useL();
  const me = dataService.getCurrentUser();
  const companyId = (me?.companyId || '').toUpperCase();
  const [way, setWay] = useState<'email' | 'link'>('email');
  const [sub, setSub] = useState<SubscriptionRecord | null>(null);
  const [added, setAdded] = useState<User[]>([]);
  const everyone = useMemo(() => [...users, ...added.filter((a) => !users.some((u) => u.email === a.email))], [users, added]);
  const blank = () => ({ name: '', email: '', jobTitle: '', employeeId: '', projectId: '', role: 'employee' as User['role'] });
  const [form, setForm] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<{ name: string; email: string; sent: boolean } | null>(null);
  const [copied, setCopied] = useState(false);
  const [poster, setPoster] = useState(false);

  useEffect(() => { void dataService.getCompanySubscription(companyId).then(setSub); }, [companyId]);

  const places = planPlaces(everyone, sub);
  const full = places !== null && places.left === 0;
  const waiting = users.filter((u) => u.activationStatus === 'pending').length;
  const suggestedId = nextEmployeeId(everyone);
  const link = joinLink(window.location.origin, companyId);
  const set = (part: Partial<ReturnType<typeof blank>>) => { setForm((f) => ({ ...f, ...part })); setError(''); };

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (way !== 'email' || busy || full) return;
    const person = { name: form.name.trim(), email: form.email.trim().toLowerCase(), jobTitle: form.jobTitle.trim(), employeeId: form.employeeId.trim() || suggestedId, role: form.role, department: 'Operations', workflowRoles: [] };
    if (!person.name) return setError(L('Enter their name.', 'أدخل الاسم.'));
    if (users.some((u) => (u.employeeId || '').toLowerCase() === person.employeeId.toLowerCase())) return setError(L('Someone already has this employee ID.', 'هذا الرقم الوظيفي مستخدم لموظف آخر.'));
    setBusy(true);
    setError('');
    setDone(null);
    try {
      const { sent, uid } = await teamService.inviteByEmail(person, isRtl ? 'ar' : 'en');
      if (form.projectId) await dataService.syncUserProjects(uid, [form.projectId]).catch((err) => console.error('Workplace not set:', err));
      setAdded((a) => [...a, { ...person, id: uid, activationStatus: 'active' } as User]);
      setDone({ name: person.name, email: person.email, sent });
      setForm({ ...blank(), projectId: form.projectId });
      onChanged();
    } catch (err) {
      console.error('Invite failed:', err);
      setError(L(...inviteProblem(err)));
    } finally { setBusy(false); }
  };

  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2500); } catch {
      (document.getElementById('join-link') as HTMLInputElement | null)?.select();
    }
  };

  return (
    <>
      <ModalShell
        open onClose={onClose} onSubmit={send} checkFields maxWidthClass="max-w-xl" ariaLabel={L('Invite people', 'دعوة موظفين')}
        title={<h2 className="text-xl font-semibold text-brand">{L('Invite people', 'دعوة موظفين')}</h2>}
        footer={full ? undefined : way === 'email'
          ? <button type="submit" disabled={busy} className="pill teal w-full sm:w-auto">{busy ? L('Sending', 'جارٍ الإرسال') : L('Send invite', 'إرسال الدعوة')}</button>
          : <div className="flex flex-wrap gap-2.5">
            <button type="button" className="pill teal" onClick={copy}>{copied ? L('Copied', 'تم النسخ') : L('Copy invite link', 'نسخ رابط الدعوة')}</button>
            <button type="button" className="pill line text-brand" onClick={() => setPoster(true)}>{L('Print poster', 'طباعة ملصق')}</button>
          </div>}
      >
        <div className="space-y-5">
          {places && <div className={`rounded-2xl px-5 py-4 text-[#0d213b] ${full ? 'bg-[#ff8265]' : 'bg-[#ffe9d6]'}`}>
            <p className="text-lg font-semibold">{full ? L('Your plan is full', 'اكتملت مقاعد باقتك') : places.left === 1 ? L('1 place left', 'بقي مقعد واحد') : L(`${places.left} places left`, `المقاعد المتبقية: ${places.left}`)}</p>
            <p className="text-base mt-0.5">{L(`${places.used} of ${places.max} are in use.`, `المستخدم ${places.used} من ${places.max}.`)}</p>
          </div>}

          {done && <div role="status" className={`rounded-2xl px-5 py-4 text-base text-[#0d213b] ${done.sent ? 'bg-[#ccf3ed]' : 'bg-amber-50'}`}>
            {done.sent
              ? L(`Invite sent to ${done.name} at ${done.email}. If it does not arrive, ask them to check their spam folder.`, `أُرسلت الدعوة إلى ${done.name} على ${done.email}. إذا لم تصل فاطلب منه تفقد البريد غير المرغوب.`)
              : L(`${done.name} was added, but the email could not be sent. Press Send again next to their name in the staff list.`, `تمت إضافة ${done.name} لكن تعذر إرسال البريد. اضغط "إعادة الإرسال" بجانب الاسم في قائمة الموظفين.`)}
          </div>}

          {full ? <div className="space-y-4">
            <p className="text-base text-slate-700">{L('To invite someone else, choose a bigger plan or suspend a person who has left.', 'لدعوة شخص آخر، اختر باقة أكبر أو علّق حساب من غادر.')}</p>
            <Link to="/admin/billing" onClick={onClose} className="pill">{L('See plans', 'عرض الباقات')}</Link>
          </div> : <>
            <div role="group" aria-label={L('How to invite', 'طريقة الدعوة')} className="flex gap-1 p-1 rounded-full bg-slate-100">
              {([['email', L('By email', 'بالبريد')], ['link', L('By link or QR', 'برابط أو QR')]] as const).map(([id, label]) => (
                <button key={id} type="button" aria-pressed={way === id} onClick={() => { setWay(id); setError(''); }} className={`flex-1 h-11 rounded-full text-base font-medium transition-colors ${way === id ? 'bg-brand text-white' : 'text-slate-600 hover:text-brand'}`}>{label}</button>
              ))}
            </div>

            {way === 'email' ? <div className="space-y-4">
              <p className="text-base text-slate-600">{L('They get an email, choose their own password and can start straight away.', 'تصله رسالة، ويختار كلمة مروره بنفسه ويبدأ فوراً.')}</p>
              <Field label={L('Full name', 'الاسم الكامل')}><input required maxLength={150} autoComplete="off" value={form.name} onChange={(e) => set({ name: e.target.value })} className={inputCls} /></Field>
              <Field label={L('Email', 'البريد الإلكتروني')}><input required type="email" dir="ltr" autoComplete="off" value={form.email} onChange={(e) => set({ email: e.target.value })} className={`${inputCls} text-start`} /></Field>
              <div className="grid sm:grid-cols-2 gap-4">
                <Field label={L('Job title (optional)', 'المسمى الوظيفي (اختياري)')}><input maxLength={100} value={form.jobTitle} onChange={(e) => set({ jobTitle: e.target.value })} className={inputCls} /></Field>
                <Field label={L('Employee ID', 'الرقم الوظيفي')}><input dir="ltr" maxLength={64} value={form.employeeId} placeholder={suggestedId} onChange={(e) => set({ employeeId: e.target.value })} className={`${inputCls} text-start`} /></Field>
                {projects.length > 0 && <Field label={L('Workplace', 'موقع العمل')}><select value={form.projectId} onChange={(e) => set({ projectId: e.target.value })} className={inputCls}>
                  <option value="">{L('Choose later', 'اختر لاحقاً')}</option>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select></Field>}
                <Field label={L('Access', 'الصلاحية')}><select value={form.role} onChange={(e) => set({ role: e.target.value as User['role'] })} className={inputCls}>
                  <option value="employee">{L('Employee', 'موظف')}</option>
                  <option value="admin">{L('Admin, sees everything', 'مسؤول، يرى كل شيء')}</option>
                </select></Field>
              </div>
              {error && <Notice tone="error">{error}</Notice>}
            </div> : <div className="space-y-4">
              <p className="text-base text-slate-600">{L('Send this link to your team, or print the poster. Nobody gets in until you press Activate next to their name.', 'أرسل هذا الرابط إلى فريقك أو اطبع الملصق. لن يدخل أحد حتى تضغط "تفعيل" بجانب اسمه.')}</p>
              <input id="join-link" readOnly dir="ltr" aria-label={L('Invite link', 'رابط الدعوة')} value={link} onFocus={(e) => e.target.select()} className={`${inputCls} text-start`} />
              <Qr link={link} label={L('QR code for joining', 'رمز QR للانضمام')} className="w-44 rounded-2xl border border-slate-200" />
              {waiting > 0 && <p className="text-base text-slate-700">{waiting === 1 ? L('1 person is waiting for you to activate them.', 'موظف واحد بانتظار التفعيل.') : L(`${waiting} people are waiting for you to activate them.`, `بانتظار التفعيل: ${waiting}.`)}</p>}
            </div>}
          </>}
        </div>
      </ModalShell>
      {poster && <JoinPoster link={link} company={me?.company || companyId} companyId={companyId} onClose={() => setPoster(false)} />}
    </>
  );
};
