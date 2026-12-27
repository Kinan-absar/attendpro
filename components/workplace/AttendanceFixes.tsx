import React, { useCallback, useEffect, useState } from 'react';
import type { AttendanceCorrection, AttendanceRecord, RotaShift, ShiftSchedule, User } from '../../types';
import { dataService } from '../../services/dataService';
import { teamService } from '../../services/teamService';
import { useDialog } from '../../utils/DialogContext';
import { addDays, atTime, shiftForCheckIn, toYmd } from '../../utils/workday';
import { hhmm, inputCls, Notice, PageTitle, Panel, Spinner, Times, useL } from './ui';

const SHOWN = 40;

const AttendanceFixes: React.FC<{ user: User }> = ({ user }) => {
  const { L, dir, dayLabel } = useL();
  const { showAlert } = useDialog();
  const [fixes, setFixes] = useState<AttendanceCorrection[] | null>(null);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [plan, setPlan] = useState<{ schedules: ShiftSchedule[]; rota: RotaShift[] }>({ schedules: [], rota: [] });
  const [ends, setEnds] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    try {
      const [waiting, review, schedules] = await Promise.all([teamService.getFixes('waiting'), teamService.getShiftsToReview(), dataService.getShiftSchedules()]);
      const days = Array.from(new Set(review.slice(0, SHOWN).flatMap((r) => [toYmd(r.checkIn), addDays(toYmd(r.checkIn), -1)])));
      setPlan({ schedules, rota: await dataService.getRotaForDays(days) });
      setRecords(review);
      setFixes(waiting);
      setError(false);
    } catch (err) {
      console.error('Times to check:', err);
      setFixes((f) => f || []);
      setError(true);
    }
  }, [user.companyId]);
  useEffect(() => { load(); }, [load]);

  const act = async (id: string, work: () => Promise<void>) => {
    setBusy(id);
    try { await work(); await load(); } catch (err) {
      console.error(err);
      await showAlert(L('That was not saved. Try again.', 'لم يتم الحفظ. حاول مرة أخرى.'), undefined, 'error');
    } finally { setBusy(''); }
  };
  const saveEnd = (r: AttendanceRecord, time: string) => {
    const day = toYmd(r.checkIn);
    let checkOut = atTime(day, time);
    if (checkOut <= r.checkIn) checkOut = atTime(addDays(day, 1), time);
    return act(r.id, () => dataService.updateAttendanceRecord(r.id, { checkIn: r.checkIn, checkOut }));
  };

  return (
    <div dir={dir} className="space-y-6 pb-12 text-start">
      <PageTitle title={L('Times to check', 'أوقات للمراجعة')} note={L('Settle these before you close the month, so everyone is paid for the hours they worked.', 'راجعها قبل إقفال الشهر ليحصل الجميع على أجر ساعاتهم الفعلية.')} />
      {error && <Notice tone="error">{L('This page could not be loaded. Check your connection.', 'تعذر تحميل الصفحة. تحقق من الاتصال.')}</Notice>}
      {fixes === null ? <Spinner /> : (
        <div className="grid lg:grid-cols-2 gap-5 items-start">
          <Panel title={L('Asked by staff', 'طلبات الموظفين')}>
            {fixes.length === 0 && <p className="text-base text-slate-600">{L('No one is waiting for a fix.', 'لا توجد طلبات تصحيح.')}</p>}
            <ul className="divide-y divide-slate-200">
              {fixes.map((f) => (
                <li key={f.id} className="py-5 first:pt-0 last:pb-0">
                  <p className="text-lg font-semibold text-slate-900">{f.userName}</p>
                  <p>{dayLabel(f.day)}{L(', ', '، ')}<Times from={hhmm(f.checkIn)} to={hhmm(f.checkOut)} className="font-semibold" />{!f.attendanceId && <span className="text-slate-600"> · {L('no clock-in that day', 'لا يوجد حضور مسجل')}</span>}</p>
                  <p className="mt-2 rounded-2xl bg-slate-100 px-4 py-3" dir="auto">{f.reason}</p>
                  <input type="text" maxLength={300} value={notes[f.id] || ''} onChange={(e) => setNotes({ ...notes, [f.id]: e.target.value })} aria-label={L('Reply (optional)', 'رد (اختياري)')} placeholder={L('Reply (optional)', 'رد (اختياري)')} className={`${inputCls} mt-2`} />
                  <div className="mt-3 flex gap-2.5">
                    <button type="button" disabled={Boolean(busy)} className="pill teal !min-h-[2.75rem] !text-base" onClick={() => act(f.id, () => teamService.decideFix(f, true, notes[f.id]))}>{L('Approve', 'اعتماد')}</button>
                    <button type="button" disabled={Boolean(busy)} className="pill line !min-h-[2.75rem] !text-base" onClick={() => act(f.id, () => teamService.decideFix(f, false, notes[f.id]))}>{L('Decline', 'رفض')}</button>
                  </div>
                </li>
              ))}
            </ul>
          </Panel>
          <Panel title={L('Flagged by TeamFlow', 'علّمها TeamFlow')}>
            {records.length === 0 && <p className="text-base text-slate-600">{L('Nothing to check.', 'لا يوجد ما يحتاج مراجعة.')}</p>}
            <ul className="divide-y divide-slate-200">
              {records.slice(0, SHOWN).map((r) => {
                const shift = shiftForCheckIn(r.userId, r.checkIn, plan.schedules, plan.rota);
                const end = ends[r.id] ?? (r.autoClosed && shift ? shift.endTime : hhmm(r.checkOut!));
                return (
                  <li key={r.id} className="py-5 first:pt-0 last:pb-0">
                    <p className="text-lg font-semibold text-slate-900">{r.userName}</p>
                    <p>{dayLabel(toYmd(r.checkIn))}{L(', ', '، ')}<Times from={hhmm(r.checkIn)} to={hhmm(r.checkOut!)} className="font-semibold" /></p>
                    <p className="text-slate-700">{r.autoClosed
                      ? shift ? L(`Forgot to clock out. The shift ends at ${shift.endTime}.`, `نسي تسجيل الانصراف. ينتهي الدوام عند ${shift.endTime}.`) : L('Forgot to clock out, and has no shift set.', 'نسي تسجيل الانصراف وليس لديه دوام محدد.')
                      : L('Clocked out away from the site.', 'سجل الانصراف خارج الموقع.')}</p>
                    <div className="mt-3 flex flex-wrap items-center gap-2.5">
                      <input type="time" value={end} onChange={(e) => setEnds({ ...ends, [r.id]: e.target.value })} aria-label={L('Finished at', 'وقت الانصراف')} className={`${inputCls} !w-36`} />
                      <button type="button" disabled={Boolean(busy) || !end} className="pill teal !min-h-[2.75rem] !text-base" onClick={() => saveEnd(r, end)}>{L('Confirm end time', 'تأكيد وقت الانصراف')}</button>
                    </div>
                  </li>
                );
              })}
            </ul>
            {records.length > SHOWN && <p className="mt-4 text-sm text-slate-600">{L(`${records.length - SHOWN} more appear as you work through these.`, `يظهر ${records.length - SHOWN} غيرها كلما أنهيت هذه.`)}</p>}
          </Panel>
        </div>
      )}
    </div>
  );
};

export default AttendanceFixes;
