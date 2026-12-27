import { useCallback, useEffect, useState } from 'react';
import type { EmployeeRequest, Holiday, RotaShift, ShiftSchedule, User } from '../../types';
import { dataService } from '../../services/dataService';
import { teamService } from '../../services/teamService';
import { approvedLeaveDays, nextShift, type PlannedShift } from '../../utils/workday';

export interface MyPlan {
  loading: boolean;
  next: PlannedShift | null;
  schedules: ShiftSchedule[];
  rota: RotaShift[];
  holidays: Holiday[];
  leaves: EmployeeRequest[];
  reload: () => void;
}

/** Everything needed to know when this person works next. */
export function useMyPlan(user: User): MyPlan {
  const [state, setState] = useState<Omit<MyPlan, 'reload' | 'next'>>({ loading: true, schedules: [], rota: [], holidays: [], leaves: [] });
  const [now, setNow] = useState(() => new Date());
  const [round, setRound] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    let gone = false;
    const safe = <T,>(p: Promise<T[]>) => p.catch((err) => { console.warn('My plan:', err); return [] as T[]; });
    Promise.all([
      safe(dataService.getShiftSchedules()), safe(teamService.getUpcomingRota(user.id)),
      safe(dataService.getHolidays()), safe(dataService.getEmployeeRequests()),
    ]).then(([schedules, rota, holidays, requests]) => {
      if (!gone) setState({ loading: false, schedules, rota, holidays, leaves: requests.filter((r) => r.requesterId === user.id && r.requestType === 'leave') });
    });
    return () => { gone = true; };
  }, [user.id, user.companyId, round]);
  const next = nextShift({ userId: user.id, now, schedules: state.schedules, rota: state.rota, holidays: state.holidays, leaveDays: approvedLeaveDays(state.leaves) });
  return { ...state, next, reload: useCallback(() => setRound((n) => n + 1), []) };
}
