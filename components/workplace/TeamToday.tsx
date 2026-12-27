import React, { useCallback, useEffect, useState } from 'react';
import type { User } from '../../types';
import { dataService } from '../../services/dataService';
import { teamService } from '../../services/teamService';
import { addDays, dayPresence, toYmd, type Presence, type PresenceState } from '../../utils/workday';
import { hhmm, Notice, PageTitle, Spinner, Times, useL } from './ui';

/** What a supervisor needs: only the people who report to them, right now. */
const TeamToday: React.FC<{ user: User }> = ({ user }) => {
  const { L, dir } = useL();
  const [people, setPeople] = useState<Presence[] | null>(null);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    try {
      const team = await teamService.getMyTeam();
      const ids = team.map((u) => u.id);
      const day = toYmd(new Date());
      const [attendance, schedules, rota, holidays, leaves] = await Promise.all([
        dataService.getAttendanceForToday(ids), dataService.getShiftSchedules(),
        dataService.getRotaForDays([addDays(day, -1), day]), dataService.getHolidays(), teamService.getApprovedLeaves(ids),
      ]);
      setPeople(dayPresence({ day, now: new Date(), users: team, attendance, schedules, rota, holidays, leaves }));
      setError(false);
    } catch (err) {
      console.error('Team:', err);
      setPeople((p) => p || []);
      setError(true);
    }
  }, [user.id, user.companyId]);
  useEffect(() => {
    load();
    const timer = setInterval(load, 120000);
    return () => clearInterval(timer);
  }, [load]);

  const groups: { title: string; states: PresenceState[]; tone: string }[] = [
    { title: L('Not in', 'لم يحضروا'), states: ['late', 'missing'], tone: 'bg-[#ff8265]' },
    { title: L('Working now', 'على رأس العمل'), states: ['in'], tone: 'bg-[#ccf3ed]' },
    { title: L('Coming later', 'قادمون لاحقاً'), states: ['later'], tone: 'bg-white' },
    { title: L('Finished', 'انتهى دوامهم'), states: ['done'], tone: 'bg-white' },
    { title: L('On leave', 'في إجازة'), states: ['leave'], tone: 'bg-white' },
    { title: L('Day off', 'يوم راحة'), states: ['off'], tone: 'bg-white' },
  ];
  const line = (p: Presence) => {
    if (p.state === 'late') return L(`${p.lateMinutes} min late`, `متأخر ${p.lateMinutes} دقيقة`);
    if (p.state === 'missing') return L('Did not clock in', 'لم يسجل الحضور');
    if (!p.record) return '';
    const parts = [`${L('In at', 'حضر')} ${hhmm(p.record.checkIn)}`];
    if (p.record.checkOut) parts.push(`${L('out at', 'انصرف')} ${hhmm(p.record.checkOut)}`);
    if (p.lateMinutes) parts.push(L(`${p.lateMinutes} min late`, `متأخر ${p.lateMinutes} دقيقة`));
    return parts.join(L(', ', '، '));
  };

  return (
    <div dir={dir} className="space-y-6 pb-12 text-start">
      <PageTitle title={L('My team', 'فريقي')} note={L('Only the people who report to you.', 'الأشخاص الذين يتبعون لك فقط.')} />
      {error && <Notice tone="error">{L('Your team could not be loaded. Check your connection.', 'تعذر تحميل فريقك. تحقق من الاتصال.')}</Notice>}
      {people === null ? <Spinner /> : people.length === 0 && !error ? (
        <p className="text-lg text-slate-700">{L('Nobody reports to you yet. An admin can set you as someone’s manager in their staff profile.', 'لا يتبع لك أحد بعد. يمكن للمسؤول تعيينك مديراً لموظف من ملفه.')}</p>
      ) : (
        <div className="grid md:grid-cols-2 gap-5 items-start">
          {groups.map((g) => {
            const list = people.filter((p) => g.states.includes(p.state));
            return list.length === 0 ? null : (
              <section key={g.title} className={`rounded-3xl p-6 md:p-8 text-[#0d213b] ${g.tone}`}>
                <h2 className="flex items-baseline gap-3 text-2xl font-semibold"><span className="disp text-5xl tabular-nums">{list.length}</span>{g.title}</h2>
                <ul className="mt-4 divide-y divide-[#0d213b]/15">
                  {list.map((p) => (
                    <li key={p.user.id} className="py-3 flex items-baseline justify-between gap-4">
                      <span className="min-w-0"><span className="block font-semibold text-lg truncate">{p.user.name}</span>{line(p) && <span className="block text-sm">{line(p)}</span>}</span>
                      {p.shift && <Times from={p.shift.startTime} to={p.shift.endTime} className="shrink-0" />}
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default TeamToday;
