import React from 'react';
import * as ReactRouterDOM from 'react-router-dom';
import type { AttendanceRecord, User } from '../../types';
import { shiftForCheckIn } from '../../utils/workday';
import { useMyPlan } from './useMyPlan';
import { Times, useL } from './ui';

const { Link } = ReactRouterDOM as any;

/** One line under the clock: what is next, or a reminder when it is time to clock in or out. */
export const ShiftNudge: React.FC<{ user: User; active: AttendanceRecord | null }> = ({ user, active }) => {
  const { L, dayLabel } = useL();
  const plan = useMyPlan(user);
  if (plan.loading) return null;
  const now = Date.now();
  const mine = active ? shiftForCheckIn(user.id, active.checkIn, plan.schedules, plan.rota) : null;
  if (mine && now - mine.end.getTime() > 10 * 60000) {
    return <p role="status" className="rounded-3xl bg-[#ff8265] text-[#0d213b] px-6 py-5 text-lg font-semibold">{L('Your shift ended at', 'انتهى دوامك عند')} <Times from={mine.endTime} />{L('. Remember to clock out.', '. لا تنسَ تسجيل الانصراف.')}</p>;
  }
  const next = plan.next;
  if (active || !next) return null;
  const minutes = Math.round((next.start.getTime() - now) / 60000);
  const soon = minutes <= 60;
  return (
    <Link to="/me" className={`rounded-3xl px-6 py-5 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 text-[#0d213b] ${soon ? 'bg-[#ffb52e]' : 'bg-[#ffd0a6]'}`}>
      <span className="text-lg font-semibold">
        {soon ? (minutes > 0 ? L(`Your shift starts in ${minutes} min`, `يبدأ دوامك بعد ${minutes} دقيقة`) : L('Your shift has started. Clock in when you arrive.', 'بدأ دوامك. سجّل حضورك عند وصولك.')) : L('Your next shift', 'دوامك القادم')}
      </span>
      <span className="text-lg">{dayLabel(next.day)} <Times from={next.startTime} to={next.endTime} className="font-semibold" />{next.projectName ? ` · ${next.projectName}` : ''}</span>
    </Link>
  );
};
