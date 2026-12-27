import React, { useCallback, useEffect, useState } from 'react';
import * as ReactRouterDOM from 'react-router-dom';
import type { AttendanceCorrection, AttendanceRecord, Payslip, Project, User } from '../../types';
import { dataService } from '../../services/dataService';
import { teamService } from '../../services/teamService';
import { useDialog } from '../../utils/DialogContext';
import { DEFAULT_ANNUAL_LEAVE_DAYS, leaveBalance, toYmd } from '../../utils/workday';
import { css, skyAt } from '../world/sky';
import { FixTimesModal } from './FixTimesModal';
import { MyLetters } from './Letters';
import { PayslipSheet } from './PayslipSheet';
import { MyPapers } from './StaffDocuments';
import { turnOnPhoneAlerts } from './phoneAlerts';
import { useMyPlan } from './useMyPlan';
import { hhmm, inputCls, Notice, Panel, Spinner, Switch, Times, useL } from './ui';

const { Link } = ReactRouterDOM as any;

const MyTeamFlow: React.FC<{ user: User; history: AttendanceRecord[]; onRefreshUser: () => void }> = ({ user, history, onRefreshUser }) => {
  const { L, dir, dayLabel, locale, isRtl } = useL();
  const { showAlert } = useDialog();
  const plan = useMyPlan(user);
  const [allowance, setAllowance] = useState(user.annualLeaveDays ?? DEFAULT_ANNUAL_LEAVE_DAYS);
  const [slips, setSlips] = useState<Payslip[] | null>(null);
  const [slip, setSlip] = useState<Payslip | null>(null);
  const [fixes, setFixes] = useState<AttendanceCorrection[]>([]);
  const [fixing, setFixing] = useState<AttendanceRecord | 'new' | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  const [hasPin, setHasPin] = useState<boolean | null>(null);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const loadFixes = useCallback(() => teamService.getFixes('mine').then(setFixes).catch((e) => { console.warn(e); setFailed(true); }), []);
  useEffect(() => {
    const quiet = (e: any) => { console.warn('My TeamFlow:', e); setFailed(true); };
    setFailed(false);
    if (user.annualLeaveDays == null) teamService.getSettings().then((s) => setAllowance(s.annualLeaveDays)).catch(quiet);
    else setAllowance(user.annualLeaveDays);
    teamService.getMyPayslips().then(setSlips).catch((e) => { setSlips([]); quiet(e); });
    teamService.hasPin(user.id).then(setHasPin).catch(quiet);
    dataService.getProjects(user.id).then((p) => setProject(p[0] || null));
    loadFixes();
  }, [user.id, user.companyId, user.annualLeaveDays, loadFixes]);

  const next = plan.next;
  const sky = skyAt(next ? next.start.getHours() + next.start.getMinutes() / 60 : 6.5);
  const topInk = sky.darkTop ? '#0d213b' : '#fff';
  const started = next && next.start <= new Date();
  const balance = leaveBalance(plan.leaves, allowance, new Date().getFullYear());
  const recent = history.filter((r) => r.checkIn && Date.now() - r.checkIn.getTime() < 14 * 86400000).slice(0, 7);
  const waitingFor = new Set(fixes.filter((f) => f.status === 'pending').map((f) => f.attendanceId));

  const toggleReminders = async (on: boolean) => {
    setBusy(true);
    try {
      if (on) {
        if (!(await turnOnPhoneAlerts())) {
          await showAlert(L('Your phone is blocking alerts from TeamFlow. Allow notifications in the phone settings, then switch this on again.', 'هاتفك يحظر تنبيهات TeamFlow. اسمح بالإشعارات من إعدادات الهاتف ثم فعّل الخيار مرة أخرى.'), undefined, 'warning');
          return;
        }
      }
      await teamService.setReminders(on, isRtl ? 'ar' : 'en');
      onRefreshUser();
    } catch (err) {
      console.error(err);
      await showAlert(L('Reminders could not be changed. Try again.', 'تعذر تغيير التذكيرات. حاول مرة أخرى.'), undefined, 'error');
    } finally {
      setBusy(false);
    }
  };

  const savePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await teamService.setPin(user.id, pin);
      setPin('');
      setHasPin(true);
      await showAlert(L('Your PIN is saved. Use it on the shared tablet.', 'تم حفظ رمزك. استخدمه على الجهاز المشترك.'), undefined, 'success');
    } catch (err) {
      console.error(err);
      await showAlert(L('The PIN could not be saved. Try again.', 'تعذر حفظ الرمز. حاول مرة أخرى.'), undefined, 'error');
    } finally {
      setBusy(false);
    }
  };

  const monthName = (key: string) => new Date(`${key}-15T12:00:00`).toLocaleDateString(locale, { month: 'long', year: 'numeric' });
  const squares = Math.min(60, Math.max(balance.allowance, balance.taken));

  return (
    <div dir={dir} className="space-y-5 pb-12 text-start">
      <section className="relative overflow-hidden rounded-3xl p-6 md:p-10 min-h-[20rem] flex flex-col justify-between gap-10" style={{ background: sky.gradient, color: topInk }}>
        <h1 className="text-xl md:text-2xl font-semibold">{started ? L('Your shift now', 'دوامك الآن') : L('Your next shift', 'دوامك القادم')}</h1>
        {plan.loading ? <Spinner /> : next ? (
          <div style={{ color: sky.darkLow ? '#0d213b' : '#fff' }}>
            <p dir="ltr" className={`disp !leading-none tabular-nums text-[clamp(5rem,20vw,11rem)] ${isRtl ? 'text-right' : 'text-left'}`} style={{ color: sky.darkTop && !sky.darkLow ? css(sky.top) : undefined }}>{next.startTime}</p>
            <p className="mt-4 text-xl md:text-2xl font-semibold">{dayLabel(next.day)}{next.projectName ? ` · ${next.projectName}` : ''}</p>
            <p className="mt-1 text-base">{L('Until', 'حتى')} <Times from={next.endTime} />{next.name ? ` · ${next.name}` : ''}</p>
          </div>
        ) : (
          <p className="text-2xl md:text-4xl font-semibold max-w-xl leading-snug">{L('Nothing planned in the next two weeks. Shifts you can take are under Shifts.', 'لا يوجد دوام مخطط خلال الأسبوعين القادمين. تجد الورديات المتاحة لك في "الورديات".')}</p>
        )}
      </section>

      {failed && <Notice>{L('Some of this page could not load. Check your connection and open it again.', 'تعذر تحميل جزء من الصفحة. تحقق من الاتصال وافتحها مرة أخرى.')}</Notice>}

      <div className="grid lg:grid-cols-2 gap-5">
        <Panel title={L('Annual leave', 'الإجازة السنوية')} action={<Link to="/requests" className="pill navy !min-h-[2.75rem] !text-base">{L('Ask for leave', 'طلب إجازة')}</Link>}>
          <p className="flex items-baseline gap-3 flex-wrap"><span className="disp text-7xl text-brand tabular-nums">{balance.left}</span><span className="text-lg text-slate-700">{L(`days left of ${balance.allowance} this year`, `يوم متبقٍ من ${balance.allowance} هذا العام`)}</span></p>
          <div className="mt-6 flex flex-wrap gap-1.5" aria-hidden="true">
            {Array.from({ length: squares }, (_, i) => (
              <i key={i} className={`w-5 h-5 rounded-md ${i < balance.taken ? 'bg-slate-200' : i < balance.taken + balance.waiting ? 'bg-[#ffb52e]' : 'bg-[#14b8a6]'}`} />
            ))}
          </div>
          <p className="mt-4 text-base text-slate-600">
            {L(`${balance.taken} taken`, `أُخذ منها ${balance.taken}`)}
            {balance.waiting > 0 && ` · ${L(`${balance.waiting} waiting for approval`, `${balance.waiting} بانتظار الاعتماد`)}`}
          </p>
        </Panel>

        <Panel title={L('Payslips', 'قسائم الراتب')}>
          {slips === null ? <Spinner /> : slips.length === 0 ? (
            <p className="text-base text-slate-600">{L('Your payslip appears here when the month is closed.', 'تظهر قسيمة راتبك هنا عند إقفال الشهر.')}</p>
          ) : (
            <ul className="divide-y divide-slate-200">
              {slips.slice(0, 6).map((s) => (
                <li key={s.id}>
                  <button type="button" onClick={() => setSlip(s)} className="w-full py-4 flex items-baseline justify-between gap-4 text-start hover:text-brand-accent-text">
                    <span className="text-lg font-semibold">{monthName(s.periodKey)}</span>
                    <span className="tabular-nums text-lg" dir="ltr">{s.netPayable.toLocaleString('en-US', { maximumFractionDigits: 2 })} {s.currency}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <MyPapers user={user} />
        <MyLetters user={user} />

        <Panel title={L('My recent times', 'أوقاتي الأخيرة')} action={<button type="button" className="pill line !min-h-[2.75rem] !text-base" onClick={() => setFixing('new')}>{L('Add a missing day', 'إضافة يوم ناقص')}</button>}>
          {recent.length === 0 && <p className="text-base text-slate-600">{L('No clock-ins in the last two weeks.', 'لا يوجد تسجيل حضور خلال آخر أسبوعين.')}</p>}
          <ul className="divide-y divide-slate-200">
            {recent.map((r) => (
              <li key={r.id} className="py-3 flex items-center justify-between gap-3">
                <span className="min-w-0">
                  <span className="block font-semibold text-slate-900">{dayLabel(toYmd(r.checkIn))}</span>
                  <span className="block text-slate-600"><Times from={hhmm(r.checkIn)} to={r.checkOut ? hhmm(r.checkOut) : '…'} />
                    {r.autoClosed && <span className="text-amber-800"> · {L('you forgot to clock out', 'نسيت تسجيل الانصراف')}</span>}
                  </span>
                </span>
                {waitingFor.has(r.id)
                  ? <span className="text-sm text-slate-600 shrink-0">{L('Fix sent', 'أُرسل التصحيح')}</span>
                  : r.checkOut && <button type="button" onClick={() => setFixing(r)} className="shrink-0 min-h-[2.75rem] px-3 font-medium text-brand-accent-text underline underline-offset-4">{L('Fix', 'تصحيح')}</button>}
              </li>
            ))}
          </ul>
          {fixes.length > 0 && (
            <div className="mt-5 pt-5 border-t border-slate-200 space-y-2">
              {fixes.slice(0, 4).map((f) => (
                <p key={f.id} className="text-base text-slate-700">
                  {dayLabel(f.day)}{L(', ', '، ')}<Times from={hhmm(f.checkIn)} to={hhmm(f.checkOut)} />{' '}
                  <strong className={f.status === 'approved' ? 'text-emerald-800' : f.status === 'rejected' ? 'text-rose-800' : 'text-amber-800'}>
                    {f.status === 'approved' ? L('approved', 'تم الاعتماد') : f.status === 'rejected' ? L('declined', 'مرفوض') : L('waiting', 'قيد الانتظار')}
                  </strong>
                  {f.note && <span className="block text-sm text-slate-600">{f.note}</span>}
                </p>
              ))}
            </div>
          )}
        </Panel>

        <Panel title={L('Reminders and PIN', 'التذكيرات والرمز')}>
          <Switch on={Boolean(user.remindersOn)} onChange={toggleReminders} disabled={busy}
            label={L('Remind me to clock in and out', 'ذكّرني بتسجيل الحضور والانصراف')}
            note={L('A phone alert before your shift, and after it if you are still clocked in.', 'تنبيه على هاتفك قبل دوامك، وبعده إذا كان حضورك ما زال مفتوحاً.')} />
          <form onSubmit={savePin} className="mt-6 pt-6 border-t border-slate-200">
            <label htmlFor="my-pin" className="block text-base font-semibold text-slate-900">{hasPin ? L('Change my tablet PIN', 'تغيير رمز الجهاز المشترك') : L('Choose a PIN for the shared tablet', 'اختر رمزاً للجهاز المشترك')}</label>
            <p className="text-sm text-slate-600 mt-0.5">{L('Four digits only you know. Nobody can look it up later.', 'أربعة أرقام لا يعرفها غيرك، ولا يمكن لأحد الاطلاع عليها لاحقاً.')}</p>
            <div className="mt-3 flex gap-2.5">
              <input id="my-pin" type="password" inputMode="numeric" autoComplete="new-password" pattern="\d{4}" maxLength={4} required value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} dir="ltr" className={`${inputCls} !w-36 text-center tracking-[0.5em]`} />
              <button type="submit" disabled={busy || pin.length !== 4} className="pill navy !min-h-[3rem] !text-base">{L('Save PIN', 'حفظ الرمز')}</button>
            </div>
          </form>
        </Panel>
      </div>

      {slip && <PayslipSheet slip={slip} onClose={() => setSlip(null)} />}
      {fixing && <FixTimesModal record={fixing === 'new' ? null : fixing} projectId={project?.id} onClose={() => setFixing(null)} onSent={() => { setFixing(null); loadFixes(); }} />}
    </div>
  );
};

export default MyTeamFlow;
