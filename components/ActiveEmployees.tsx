
import React, { useEffect, useState } from 'react';
import { dataService } from '../services/dataService';
import { hasWorkplaceFeatures } from '../utils/companyAccess';
import { formatMinutesToHHMM } from '../utils/format';
import { AttendanceRecord, User } from '../types';
import { useLanguage } from '../utils/LanguageContext';

interface ActiveShift {
  user: User;
  record: AttendanceRecord;
}

const ActiveEmployees: React.FC = () => {
  const { t, isRtl } = useLanguage();
  const [active, setActive] = useState<ActiveShift[]>([]);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(new Date());
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000); 
    return () => clearInterval(timer);
  }, []);

  // Live list of open shifts only. The staff list is read once, not on every refresh.
  useEffect(() => {
    setLoading(true);
    setError(null);
    const nights = hasWorkplaceFeatures(dataService.getCurrentUser()?.companyId);
    let gone = false;
    let stop = () => {};
    const fail = (err: any) => {
      if (gone) return;
      console.error("Failed to load active employees", err);
      const denied = err?.message?.includes('PERMISSION_DENIED') || err?.code === 'permission-denied';
      setError(t(denied ? 'activeDatabaseRestricted' : 'activeFailedSync'));
      setLoading(false);
    };
    dataService.getUsers()
      .then((users) => {
        if (gone) return;
        const byId = new Map(users.map((u) => [u.id, u]));
        stop = dataService.subscribeToOpenAttendance((records) => {
          const newest = new Map<string, ActiveShift>();
          records
            // Night shifts that began yesterday still count. Anything older is a forgotten clock-out.
            .filter((r) => Date.now() - r.checkIn.getTime() < 24 * 3600000 && (nights || r.checkIn.toDateString() === new Date().toDateString()))
            .sort((a, b) => b.checkIn.getTime() - a.checkIn.getTime())
            .forEach((record) => {
              const user = byId.get(record.userId);
              if (user && !newest.has(user.id)) newest.set(user.id, { user, record });
            });
          setActive(Array.from(newest.values()));
          setError(null);
          setLoading(false);
        }, fail);
      })
      .catch(fail);
    return () => { gone = true; stop(); };
  }, [reload]);

  const getDuration = (start: Date) => {
    const diffMs = Math.max(0, now.getTime() - start.getTime());
    return formatMinutesToHHMM(diffMs / 60000);
  };

  if (loading && active.length === 0) return (
    <div className="p-20 text-center">
      <div className="w-10 h-10 border-4 border-brand border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
      <p className="text-slate-400 font-medium text-xs">{t('activeScanning')}</p>
    </div>
  );

  if (error) return (
    <div className="p-10 max-w-2xl mx-auto bg-rose-50 border border-rose-100 rounded-3xl text-center space-y-4">
      <i className="fa-solid fa-shield-halved text-4xl text-rose-500"></i>
      <h3 className="text-lg font-semibold text-rose-900 ">{t('activeAccessRestricted')}</h3>
      <p className="text-sm text-rose-700 font-medium leading-relaxed">{error}</p>
      <button onClick={() => setReload((n) => n + 1)} className="px-6 py-2 bg-rose-600 text-white rounded-xl font-medium text-xs ">{t('activeRetrySync')}</button>
    </div>
  );

  return (
    <div dir={isRtl ? 'rtl' : 'ltr'} className="space-y-8 animate-fadeIn pb-20 text-start">
      <div className="flex flex-wrap justify-between items-end gap-4">
        <div className="text-start">
          <h1 className="text-3xl font-semibold text-slate-900 tracking-tight">{t('activeOperations')}</h1>
          <p className="text-slate-500">{t('activeSubtext')}</p>
        </div>
        <div className="flex items-center gap-3">
          <button onClick={() => setReload((n) => n + 1)} className="p-3 bg-white border border-slate-200 text-slate-400 hover:text-brand rounded-xl transition shadow-sm" title={t('refresh')}>
            <i className="fa-solid fa-rotate"></i>
          </button>
          <div className="bg-brand text-white px-4 py-2 rounded-2xl font-semibold text-xs shadow-lg flex items-center gap-2 animate-badgeIn">
            {active.length > 0 && (
              <span className="status-dot-live w-2 h-2 text-emerald-300" aria-hidden="true"></span>
            )}
            <span>{active.length}</span>
            <span>{t('activeLive')}</span>
            <span>{active.length === 1 ? t('activeUser') : t('activeUsers')}</span>
          </div>
        </div>
      </div>

      {active.length === 0 ? (
        <div className="bg-white p-20 rounded-3xl border border-dashed border-slate-200 text-center">
          <div className="w-16 h-16 bg-slate-50 rounded-full flex items-center justify-center mx-auto mb-4">
            <i className="fa-solid fa-moon text-slate-200 text-2xl"></i>
          </div>
          <p className="text-slate-400 font-medium text-xs">{t('noActiveStaff')}</p>
        </div>
      ) : (
        <div className="bg-white rounded-3xl border border-slate-100 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-start">
              <thead>
                <tr className="bg-slate-50/50">
                  <th className="px-2.5 md:px-8 py-5 text-2xs font-semibold text-slate-400 text-start">{t('activeColEmployee')}</th>
                  <th className="px-2.5 md:px-6 py-5 text-2xs font-semibold text-slate-400 text-start">{t('activeColClockedInAt')}</th>
                  <th className="px-2.5 md:px-6 py-5 text-2xs font-semibold text-slate-400 text-center">{t('activeColSitePresence')}</th>
                  <th className="px-2.5 md:px-8 py-5 text-2xs font-semibold text-slate-400 text-end">{t('activeColShiftDuration')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {active.map((a) => {
                  const logs = a.record.mobilityLogs || [];
                  const lastLog = logs[logs.length - 1];
                  const lastExit = [...logs].reverse().find(l => l.status === 'outside');
                  const isInside = lastLog ? lastLog.status === 'inside' : true;

                  return (
                    <tr key={a.user.id} className="hover:bg-slate-50/50 transition-colors group">
                      <td className="px-2.5 md:px-8 py-5">
                        <div className="flex items-center gap-4 text-start">
                          <img 
                            src={a.user.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(a.user.name)}&background=random`} 
                            className="w-11 h-11 rounded-2xl border border-slate-100 shadow-sm shrink-0" 
                            alt="" 
                          />
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900 leading-tight truncate">{a.user.name}</p>
                            <p className="text-2xs font-semibold text-slate-400 mt-0.5">{a.user.department}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-2.5 md:px-6 py-5 text-start">
                        <div className="flex flex-col">
                           <span className="font-mono font-medium text-slate-700 tabular-nums" dir="ltr">
                             {a.record.checkIn.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                           </span>
                           {lastExit && !isInside && (
                             <span className="text-2xs font-semibold text-rose-400 ">
                               {t('activeLeftAt')} {lastExit.timestamp.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                             </span>
                           )}
                        </div>
                      </td>
                      <td className="px-2.5 md:px-6 py-5 text-center">
                        <span className={`inline-flex items-center px-3 py-1.5 rounded-xl text-2xs font-semibold gap-2 animate-badgeIn ${
                          isInside ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'
                        }`}>
                          <span
                            className={`status-dot-live w-1.5 h-1.5 ${isInside ? 'text-emerald-500' : 'text-rose-500'}`}
                            aria-hidden="true"
                          ></span>
                          <i className={`fa-solid ${isInside ? 'fa-location-dot' : 'fa-person-walking-arrow-right'}`}></i>
                          {isInside ? t('activeOnSite') : t('activeAway')}
                        </span>
                      </td>
                      <td className="px-2.5 md:px-8 py-5 text-end whitespace-nowrap">
                        <span className="text-sm font-semibold text-brand font-mono tabular-nums" dir="ltr">
                          {getDuration(a.record.checkIn)}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

export default ActiveEmployees;
