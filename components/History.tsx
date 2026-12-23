import React, { useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { AttendanceRecord, User, ShiftSchedule } from '../types';
import { dataService } from '../services/dataService';
import { formatMinutesToHHMM, calculateEffectiveMinutes } from '../utils/format';
import { useLanguage } from '../utils/LanguageContext';
import { useDialog } from '../utils/DialogContext';

interface Props {
  history: AttendanceRecord[];
  user: User;
  onRefresh?: () => void;
}

const History: React.FC<Props> = ({ history, user, onRefresh }) => {
  const { t, isRtl } = useLanguage();
  const { showAlert } = useDialog();
  const [editingRecord, setEditingRecord] = useState<AttendanceRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [shifts, setShifts] = useState<ShiftSchedule[]>([]);

  React.useEffect(() => {
    dataService.getShiftSchedules().then(setShifts);
  }, []);

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRecord) return;
    setSaving(true);
    try {
      const form = e.target as any;
      const checkIn = new Date(form.checkIn.value);
      const checkOut = form.checkOut.value ? new Date(form.checkOut.value) : undefined;
      await dataService.updateAttendanceRecord(editingRecord.id, { checkIn, checkOut });
      setEditingRecord(null);
      if (onRefresh) onRefresh();
    } catch (err) { 
      await showAlert(t('updateFailed'), t('error'), 'error'); 
    } finally { 
      setSaving(false); 
    }
  };

  const formatDateForInput = (date: Date) => {
    const tzOffset = date.getTimezoneOffset() * 60000;
    return new Date(date.getTime() - tzOffset).toISOString().slice(0, 16);
  };

  const filteredHistory = useMemo(() => {
    return history.filter(record => {
      const recordDate = new Date(record.checkIn);
      recordDate.setHours(0, 0, 0, 0);
      if (startDate) {
        const start = new Date(startDate + 'T00:00:00');
        start.setHours(0, 0, 0, 0);
        if (recordDate < start) return false;
      }
      if (endDate) {
        const end = new Date(endDate + 'T23:59:59');
        end.setHours(23, 59, 59, 999);
        if (recordDate > end) return false;
      }
      return true;
    });
  }, [history, startDate, endDate]);

  const totalHours = useMemo(() => {
    // Group durations by day to apply the shift logic to the total daily duration
    const dailyMinutes: Record<string, number> = {};
    
    filteredHistory.forEach(record => {
      const rawDuration = Number(record.duration);
      const cinDate = new Date(record.checkIn);
      if (isNaN(cinDate.getTime())) return;
      const calcDuration = record.checkOut ? (new Date(record.checkOut).getTime() - cinDate.getTime()) / 60000 : 0;
      const finalDurationMinutes = (!isNaN(rawDuration) && rawDuration > 0) ? rawDuration : calcDuration;
      
      const dateKey = cinDate.toISOString().split('T')[0];
      dailyMinutes[dateKey] = (dailyMinutes[dateKey] || 0) + finalDurationMinutes;
    });

    return Object.entries(dailyMinutes).reduce((acc, [dateStr, totalMinutes]) => {
      const date = new Date(dateStr);
      const dayName = date.toLocaleDateString('en-US', { weekday: 'long' });
      const userShift = shifts.find(s => 
        s.assignedUserIds.includes(user.id) && 
        s.workingDays.includes(dayName)
      );

      const effectiveMinutes = calculateEffectiveMinutes(totalMinutes, userShift);
      return acc + (effectiveMinutes / 60);
    }, 0);
  }, [filteredHistory, shifts, user.id]);

  const handleExportExcel = () => {
    const formatDateTime = (date: Date) => {
      const pad = (n: number) => n.toString().padStart(2, '0');
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
    };

    const headers = ["Check In", "Check Out", "Duration (Hours)", "Status"];
    const rows = filteredHistory.map(record => {
      const cinDate = new Date(record.checkIn);
      const coutDate = record.checkOut ? new Date(record.checkOut) : null;
      const rawDuration = Number(record.duration);
      const calcDuration = coutDate ? (coutDate.getTime() - cinDate.getTime()) / 60000 : 0;
      const finalDuration = (!isNaN(rawDuration) && rawDuration > 0) ? rawDuration : calcDuration;
      
      let status = "Active";
      if (record.autoClosed) status = "Auto-Closed";
      else if (record.needsReview) status = "Flagged";
      else if (coutDate) status = "Verified";

      return [
        formatDateTime(cinDate),
        coutDate ? formatDateTime(coutDate) : "Ongoing",
        formatMinutesToHHMM(finalDuration),
        status
      ];
    });

    const csvContent = [headers, ...rows].map(e => e.map(val => `"${val}"`).join(",")).join("\n");
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `Attendance_Logs_${user?.name || 'User'}_${new Date().toISOString().split('T')[0]}.csv`;
    link.click();
  };

  const now = new Date();

  return (
    <div dir={isRtl ? 'rtl' : 'ltr'} className="space-y-6 animate-fadeIn pb-12 text-start">
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-6 no-print">
        <div className="text-start">
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">{t('myLogsHeader')}</h1>
          <p className="text-slate-500 font-medium">{t('myLogsSub')} <span className="text-brand font-bold">{user.name}</span></p>
        </div>
        <div className="flex flex-wrap items-end gap-3 bg-white p-3 rounded-2xl border border-slate-200 shadow-sm">
          <div className="flex flex-col">
            <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1.5 ms-1 text-start">{t('fromDate')}</label>
            <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="h-10 px-3 bg-slate-50 border border-slate-100 rounded-xl text-xs font-bold focus:ring-2 focus:ring-brand/25 outline-none" />
          </div>
          <div className="flex flex-col">
            <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1.5 ms-1 text-start">{t('toDate')}</label>
            <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="h-10 px-3 bg-slate-50 border border-slate-100 rounded-xl text-xs font-bold focus:ring-2 focus:ring-brand/25 outline-none" />
          </div>
          <div className="flex gap-2">
            {(startDate || endDate) && <button onClick={() => { setStartDate(''); setEndDate(''); }} className="h-10 px-4 bg-slate-100 text-slate-500 rounded-xl font-black text-[10px] uppercase tracking-widest flex items-center justify-center hover:bg-slate-200 transition-all">{t('clear')}</button>}
            <button onClick={handleExportExcel} className="h-10 px-5 bg-emerald-600 text-white rounded-xl font-black text-[10px] uppercase tracking-widest shadow-lg flex items-center justify-center gap-2 active:scale-95 hover:bg-emerald-700 transition-all">
              <i className="fa-solid fa-file-excel"></i>
              <span>{t('excel')}</span>
            </button>
            <button onClick={() => window.print()} className="h-10 px-5 bg-brand text-white rounded-xl font-black text-[10px] uppercase tracking-widest shadow-lg flex items-center justify-center gap-2 active:scale-95 hover:bg-brand-hover transition-all">
              <i className="fa-solid fa-print"></i>
              <span>{t('print')}</span>
            </button>
          </div>
        </div>
      </div>

      <div className="hidden print:block mb-8 border-b-2 border-slate-900 pb-6">
        <div className="flex justify-between items-start gap-4">
          <div className="text-start">
            <h1 className="text-2xl font-black uppercase tracking-tighter">{t('attendanceTimesheet')}</h1>
            <p className="text-sm font-bold text-slate-600">{t('employee')}: {user.name} ({user.employeeId})</p>
            <p className="text-xs font-medium text-slate-500 mt-1">{t('period')}: {startDate || t('beginningLabel')} — {endDate || t('presentLabel')}</p>
          </div>
          <div className="text-end">
            <p className="text-xs font-black uppercase text-slate-400 tracking-widest">{user.company || 'Absar Alomran'}</p>
            <p className="text-xs font-bold mt-1">{t('generated')}: {new Date().toLocaleDateString()}</p>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-[2rem] shadow-sm border border-slate-100 overflow-hidden card">
        {filteredHistory.length === 0 ? (
          <div className="p-20 text-center">
            <i className="fa-solid fa-calendar-xmark text-4xl text-slate-100 mb-4 block"></i>
            <p className="text-slate-400 font-medium tracking-tight">{t('noRecordsFound')}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start">
              <thead className="bg-slate-50/50">
                <tr>
                  <th className="px-6 py-4 text-[10px] font-black uppercase text-slate-400 tracking-widest text-start">{t('dateCol')}</th>
                  <th className="px-6 py-4 text-[10px] font-black uppercase text-slate-400 tracking-widest text-start">{t('checkInCol')}</th>
                  <th className="px-6 py-4 text-[10px] font-black uppercase text-slate-400 tracking-widest text-start">{t('checkOutCol')}</th>
                  <th className="px-6 py-4 text-[10px] font-black uppercase text-slate-400 tracking-widest text-end">{t('durationCol')}</th>
                  <th className="px-6 py-4 text-center text-[10px] font-black uppercase text-slate-400 tracking-widest">{t('status')}</th>
                  <th className="px-6 py-4 text-end text-[10px] font-black uppercase text-slate-400 tracking-widest no-print">{t('actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredHistory.map((record) => {
                  const rawDuration = Number(record.duration);
                  const cinDate = new Date(record.checkIn);
                  const coutDate = record.checkOut ? new Date(record.checkOut) : null;
                  const calcDuration = coutDate ? (coutDate.getTime() - cinDate.getTime()) / 60000 : 0;
                  const finalDuration = (!isNaN(rawDuration) && rawDuration > 0) ? rawDuration : calcDuration;
                  
                  // Logical check: Is this record truly stale? 
                  // It's stale if it's over 24 hours old and has no checkout.
                  // This allows night shifts to stay active across midnight.
                  const isStale = !coutDate && (now.getTime() - cinDate.getTime() > 86400000);

                  return (
                    <tr key={record.id} className={`hover:bg-slate-50/30 transition-colors ${record.needsReview || isStale ? 'bg-rose-50/20' : ''}`}>
                      <td className="px-6 py-4 font-bold text-slate-900">
                        {cinDate.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}
                      </td>
                      <td className="px-6 py-4 font-mono text-xs font-bold text-slate-500 tabular-nums" dir="ltr">
                        {cinDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </td>
                      <td className="px-6 py-4 font-mono text-xs font-bold text-slate-500 tabular-nums">
                        {coutDate ? (
                          <span dir="ltr">{coutDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                        ) : (isStale ? '--' : t('ongoing'))}
                      </td>
                      <td className="px-6 py-4 text-end">
                        <span className="font-mono font-black text-slate-700 tabular-nums" dir="ltr">
                          {finalDuration > 0 ? formatMinutesToHHMM(finalDuration) : '--'}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-center">
                        <div className="flex flex-wrap justify-center gap-1">
                          {record.autoClosed && <span className="inline-flex items-center px-2 py-0.5 bg-rose-100 text-rose-700 text-[8px] font-black uppercase rounded border border-rose-200 animate-badgeIn">{t('autoClosed')}</span>}
                          {isStale && <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-rose-500 text-white text-[8px] font-black uppercase rounded border border-rose-600 animate-badgeIn animate-statusPulse"><span className="status-dot-live w-1.5 h-1.5 text-white" aria-hidden="true"></span>{t('pendingTermination')}</span>}
                          {record.needsReview && !record.autoClosed && <span className="inline-flex items-center px-2 py-0.5 bg-orange-100 text-orange-700 text-[8px] font-black uppercase rounded border border-orange-200 animate-badgeIn">{t('flagged')}</span>}
                          {!record.needsReview && coutDate && <span className="inline-flex items-center px-2 py-0.5 bg-emerald-100 text-emerald-700 text-[8px] font-black uppercase rounded border border-emerald-200 animate-badgeIn">{t('verified')}</span>}
                          {!coutDate && !isStale && <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-brand-soft text-brand text-[8px] font-black uppercase rounded border border-brand/20 animate-badgeIn animate-statusPulse"><span className="status-dot-live w-1.5 h-1.5 text-brand" aria-hidden="true"></span>{t('active')}</span>}
                        </div>
                      </td>
                      <td className="px-6 py-4 text-end no-print">
                        {dataService.getCurrentUser()?.role === 'admin' && (
                          <button onClick={() => setEditingRecord(record)} className="w-8 h-8 rounded-lg bg-slate-50 text-slate-400 hover:text-brand shadow-sm"><i className="fa-solid fa-pen-to-square text-xs"></i></button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="bg-slate-900 text-white font-black">
                <tr>
                  <td colSpan={3} className="px-6 py-4 uppercase text-[10px] tracking-widest text-start">{t('totalBillableHours')}</td>
                  <td className="px-6 py-4 text-end font-mono text-slate-200 tabular-nums" dir="ltr">{formatMinutesToHHMM(totalHours * 60)}</td>
                  <td className="px-6 py-4"></td>
                  <td className="px-6 py-4 no-print"></td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      <div className="hidden print:flex mt-16 justify-between items-end gap-12">
        <div className="flex-1 border-t border-slate-900 pt-3"><p className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-8">{t('employeeSignature')}</p></div>
        <div className="flex-1 border-t border-slate-900 pt-3"><p className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-8">{t('siteManagerApproval')}</p></div>
        <div className="flex-1 border-t border-slate-900 pt-3"><p className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-8">{t('hrSeal')}</p></div>
      </div>

      {editingRecord && typeof document !== 'undefined' && createPortal(
        <div
          dir={isRtl ? 'rtl' : 'ltr'}
          className="fixed inset-0 bg-slate-950/45 backdrop-blur-[2px] z-[200] flex items-center justify-center p-3 sm:p-6 no-print animate-backdropIn"
          style={{
            paddingTop: 'max(0.75rem, env(safe-area-inset-top))',
            paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))',
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && !saving) setEditingRecord(null);
          }}
        >
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200/80 w-full max-w-md max-h-[calc(100dvh-1.5rem)] sm:max-h-[min(90dvh,calc(100dvh-3rem))] overflow-hidden flex flex-col animate-scaleIn">
            <div className="bg-brand px-4 py-3.5 sm:px-6 sm:py-5 text-white flex justify-between items-center gap-3 shrink-0">
              <div className="text-start min-w-0">
                <h2 className="text-base sm:text-xl font-black truncate">{t('correctShiftData')}</h2>
                <p className="text-[10px] font-black uppercase opacity-75 truncate">{t('adminAuditOverride')}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingRecord(null)}
                disabled={saving}
                aria-label={t('cancel')}
                className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 text-white/90 hover:text-white flex items-center justify-center shrink-0 transition-colors"
              >
                <i className="fa-solid fa-xmark text-base"></i>
              </button>
            </div>
            <form onSubmit={handleUpdate} className="flex flex-col flex-1 min-h-0">
              <div className="p-4 sm:p-6 space-y-4 overflow-y-auto overscroll-contain flex-1 min-h-0">
                <div className="min-w-0">
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 ms-1 text-start">{t('checkInCol')}</label>
                  <input name="checkIn" type="datetime-local" defaultValue={formatDateForInput(new Date(editingRecord.checkIn))} className="w-full min-w-0 h-11 sm:h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl font-bold text-xs outline-none focus:ring-2 focus:ring-brand/25" />
                </div>
                <div className="min-w-0">
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 ms-1 text-start">{t('checkOutCol')}</label>
                  <input name="checkOut" type="datetime-local" defaultValue={editingRecord.checkOut ? formatDateForInput(new Date(editingRecord.checkOut)) : ''} className="w-full min-w-0 h-11 sm:h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl font-bold text-xs outline-none focus:ring-2 focus:ring-brand/25" />
                </div>
              </div>
              <div className="px-4 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-4 bg-slate-50 border-t border-slate-100 grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2.5 shrink-0">
                <button type="button" onClick={() => setEditingRecord(null)} className="h-11 sm:h-10 sm:px-5 bg-white border border-slate-200 text-slate-600 rounded-xl font-black text-xs uppercase">{t('cancel')}</button>
                <button disabled={saving} className="h-11 sm:h-10 sm:px-5 bg-brand text-white rounded-xl font-black text-xs uppercase shadow-lg shadow-brand/10 disabled:opacity-50">{saving ? <i className="fa-solid fa-circle-notch fa-spin"></i> : t('publishCorrection')}</button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};

export default History;
