import React, { useEffect, useState } from 'react';
import * as ReactRouterDOM from 'react-router-dom';
import type { User } from '../../types';
import { dataService } from '../../services/dataService';
import { teamService } from '../../services/teamService';
import { addDays, dayPresence, summariseDay, toYmd, type DaySummary } from '../../utils/workday';
import { PapersStrip } from './StaffDocuments';
import { useL } from './ui';

const { Link } = ReactRouterDOM as any;

/** The owner's day in five numbers. The same figures go out in the morning email. */
export const MorningCard: React.FC<{ user: User }> = ({ user }) => {
  const { L } = useL();
  const [s, setS] = useState<DaySummary | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let gone = false;
    const load = async () => {
      try {
        const day = toYmd(new Date());
        const [users, attendance, schedules, rota, holidays, emp, mat, review, fixes] = await Promise.all([
          dataService.getUsers(), dataService.getAttendanceForToday(), dataService.getShiftSchedules(),
          dataService.getRotaForDays([addDays(day, -1), day]), dataService.getHolidays(),
          dataService.getEmployeeRequests(), dataService.getMaterialRequests(),
          teamService.getShiftsToReview(), teamService.getFixes('waiting'),
        ]);
        const leaves = emp.filter((r) => r.requestType === 'leave' && r.status === 'approved').map((r) => ({ userId: r.requesterId, startDate: r.startDate || '', endDate: r.endDate || '' }));
        const waiting = [...emp, ...mat].filter((r) => r.status === 'pending').length;
        if (gone) return;
        setS(summariseDay(dayPresence({ day, now: new Date(), users, attendance, schedules, rota, holidays, leaves }), waiting, review.length + fixes.length));
        setFailed(false);
      } catch (err) {
        console.error('Morning summary:', err);
        if (!gone) setFailed(true);
      }
    };
    load();
    teamService.getSettings().catch((e) => console.warn('Workplace settings:', e)); // the first admin visit stores the defaults
    const timer = setInterval(load, 5 * 60000);
    return () => { gone = true; clearInterval(timer); };
  }, [user.id, user.companyId]);

  if (failed && !s) return <p role="alert" className="px-5 py-4 rounded-2xl bg-amber-50 text-amber-900">{L('Today’s summary could not load. Check your connection.', 'تعذر تحميل ملخص اليوم. تحقق من الاتصال.')}</p>;
  const tiles = [
    { n: s?.late.length, label: L('late', 'متأخرون'), names: s?.late.map((l) => L(`${l.name}, ${l.minutes} min`, `${l.name}، ${l.minutes} د`)), to: '/admin/active', on: 'bg-[#ffb52e]' },
    { n: s?.notIn.length, label: L('not in yet', 'لم يحضروا بعد'), names: s?.notIn, to: '/rota', on: 'bg-[#ff8265]' },
    { n: s?.onLeave.length, label: L('on leave', 'في إجازة'), names: s?.onLeave, to: '/requests', on: 'bg-[#ffd0a6]' },
    { n: s?.approvalsWaiting, label: L('approvals waiting', 'بانتظار الاعتماد'), to: '/requests?tab=approvals', on: 'bg-[#ccf3ed]' },
    { n: s?.shiftsToReview, label: L('times to check', 'أوقات للمراجعة'), to: '/admin/fixes', on: 'bg-[#ccf3ed]' },
  ];
  return (
    <div>
    <section aria-label={L('Today in numbers', 'اليوم بالأرقام')} aria-busy={!s} className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
      {tiles.map((t, i) => (
        <Link key={t.label} to={t.to} className={`rounded-3xl p-5 min-h-[9.5rem] flex flex-col text-[#0d213b] hover:brightness-95 transition ${t.n ? t.on : 'bg-white'} ${i === 4 ? 'col-span-2 md:col-span-1' : ''}`}>
          <span className="disp !leading-none text-6xl tabular-nums">{t.n ?? '–'}</span>
          <span className="mt-2 text-lg font-semibold">{t.label}</span>
          {t.names && t.names.length > 0 && <span className="mt-1 text-sm leading-snug line-clamp-2">{t.names.slice(0, 3).join(L(', ', '، '))}{t.names.length > 3 ? ` +${t.names.length - 3}` : ''}</span>}
        </Link>
      ))}
    </section>
    <PapersStrip />
    </div>
  );
};
