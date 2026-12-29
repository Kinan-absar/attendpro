import React, { useState, useEffect, useMemo } from 'react';
import { dataService } from '../services/dataService';
import { ShiftSchedule, User } from '../types';
import { useLanguage } from '../utils/LanguageContext';
import { useDialog } from '../utils/DialogContext';
import { isTablet } from '../utils/invite';
import { hasWorkplaceFeatures } from '../utils/companyAccess';

const AdminShiftManagement: React.FC = () => {
  const { t, isRtl } = useLanguage();
  const { showAlert, showConfirm } = useDialog();
  const modern = hasWorkplaceFeatures(dataService.getCurrentUser()?.companyId);
  const [shifts, setShifts] = useState<ShiftSchedule[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingShift, setEditingShift] = useState<Partial<ShiftSchedule> | null>(null);
  const [saving, setSaving] = useState(false);
  const [userSearch, setUserSearch] = useState('');

  const daysOfWeek = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  const dayLabel = (day: string) => {
    switch (day) {
      case 'Sun': return t('daySun');
      case 'Mon': return t('dayMon');
      case 'Tue': return t('dayTue');
      case 'Wed': return t('dayWed');
      case 'Thu': return t('dayThu');
      case 'Fri': return t('dayFri');
      case 'Sat': return t('daySat');
      default: return day;
    }
  };

  const fetchData = async () => {
    setLoading(true);
    try {
      const [s, u] = await Promise.all([
        dataService.getShiftSchedules(),
        dataService.getUsers()
      ]);
      setShifts(s);
      setUsers(u);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const handleSave = async () => {
    if (!editingShift?.name) {
      await showAlert(t('shiftNameRequired'), t('warning'), 'warning');
      return;
    }
    setSaving(true);
    try {
      await dataService.saveShiftSchedule(editingShift);
      await fetchData();
      setEditingShift(null);
    } catch (err) {
      await showAlert(t('updateFailed'), t('error'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    const isConfirmed = await showConfirm(t('deleteScheduleConfirm'), t('warning'), 'warning');
    if (!isConfirmed) return;
    try {
      await dataService.deleteShiftSchedule(id);
      setShifts(shifts.filter(s => s.id !== id));
    } catch (err) {
      await showAlert(t('updateFailed'), t('error'), 'error');
    }
  };

  const toggleDay = (day: string) => {
    const current = editingShift?.workingDays || [];
    const updated = current.includes(day)
      ? current.filter(d => d !== day)
      : [...current, day];
    setEditingShift(prev => ({ ...prev, workingDays: updated }));
  };

  const toggleUser = (userId: string) => {
    const current = editingShift?.assignedUserIds || [];
    const updated = current.includes(userId)
      ? current.filter(id => id !== userId)
      : [...current, userId];
    setEditingShift(prev => ({ ...prev, assignedUserIds: updated }));
  };

  const filteredUsers = useMemo(() => {
    const s = userSearch.toLowerCase();
    return users.filter(u => !isTablet(u)).filter(u => 
      (u?.name || '').toLowerCase().includes(s) || 
      (u?.employeeId || '').toLowerCase().includes(s)
    ).sort((a, b) => String(a?.name || '').localeCompare(String(b?.name || '')));
  }, [users, userSearch]);

  if (loading) return (
    <div className="p-20 text-center">
      <div className="w-10 h-10 border-4 border-brand border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
      <p className="text-slate-400 font-semibold text-xs ">{t('loadingSchedules')}</p>
    </div>
  );

  return (
    <div className="space-y-8 animate-fadeIn pb-20 text-start" dir={isRtl ? 'rtl' : 'ltr'}>
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div className="text-start">
          <h1 className="text-3xl font-semibold text-slate-900 tracking-tight">{modern ? (isRtl ? 'الدوام الثابت' : 'Fixed hours') : t('shiftSchedules')}</h1>
          <p className="text-slate-500 mt-1">{modern ? (isRtl ? 'لمن يعمل بالساعات نفسها كل أسبوع. أما الأسابيع المتغيرة فخططها في "ورديات الأسبوع".' : 'For people who work the same hours every week. For weeks that change, use Weekly shifts.') : t('defineWorkingHours')}</p>
        </div>
        {!editingShift && (
          <button 
            type="button"
            onClick={() => {
              setEditingShift({ name: '', startTime: '08:00', endTime: '17:00', workingDays: ["Mon", "Tue", "Wed", "Thu", "Fri"], assignedUserIds: [], disableAutoClose: false });
              setUserSearch('');
            }}
            className="h-11 px-6 bg-brand text-white rounded-2xl font-semibold text-sm shadow-lg hover:bg-brand-hover transition inline-flex items-center gap-2 whitespace-nowrap shrink-0"
          >
            <i className="fa-solid fa-calendar-plus"></i>
            <span>{t('createShift')}</span>
          </button>
        )}
      </div>

      {editingShift ? (
        <div className="max-w-4xl bg-white rounded-3xl border border-slate-100 p-6 md:p-8 space-y-8 animate-fadeIn">
          <div className="flex justify-between items-center gap-4">
            <h2 className="text-xl font-semibold text-slate-900">{editingShift.id ? t('editShift') : t('newShiftConfig')}</h2>
            <button type="button" onClick={() => setEditingShift(null)} className="text-slate-400 hover:text-slate-600">
              <i className="fa-solid fa-xmark text-xl"></i>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            <div className="space-y-6">
              <div>
                <label className="block text-2xs font-semibold text-slate-400 mb-2 ms-1 text-start">{t('shiftLabel')}</label>
                <input 
                  type="text"
                  value={editingShift.name || ''}
                  onChange={(e) => setEditingShift({ ...editingShift, name: e.target.value })}
                  placeholder={t('shiftNamePlaceholder')}
                  className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl font-medium focus:ring-2 focus:ring-brand/25 outline-none shadow-sm text-start"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-2xs font-semibold text-slate-400 mb-1 ms-1 text-start">{t('startTime')}</label>
                  <input 
                    type="time"
                    value={editingShift.startTime || '08:00'}
                    onChange={(e) => setEditingShift({ ...editingShift, startTime: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-2xs font-semibold text-slate-400 mb-1 ms-1 text-start">{t('endTime')}</label>
                  <input 
                    type="time"
                    value={editingShift.endTime || '17:00'}
                    onChange={(e) => setEditingShift({ ...editingShift, endTime: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg font-mono text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-2xs font-semibold text-slate-400 mb-1 ms-1 text-start">{isRtl ? 'استراحة غير مدفوعة (دقيقة)' : 'Unpaid Break (min)'}</label>
                  <input
                    type="number"
                    min={0}
                    max={240}
                    value={editingShift.unpaidBreakMinutes ?? 0}
                    onChange={(e) => setEditingShift({ ...editingShift, unpaidBreakMinutes: Math.max(0, parseInt(e.target.value, 10) || 0) })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-2xs font-semibold text-slate-400 mb-1 ms-1 text-start">{isRtl ? 'استراحة مدفوعة (دقيقة)' : 'Paid Break (min)'}</label>
                  <input
                    type="number"
                    min={0}
                    max={240}
                    value={editingShift.paidBreakMinutes ?? 0}
                    onChange={(e) => setEditingShift({ ...editingShift, paidBreakMinutes: Math.max(0, parseInt(e.target.value, 10) || 0) })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg font-mono text-sm"
                  />
                </div>
              </div>

              <div className="bg-slate-50 p-5 rounded-2xl border border-slate-200 space-y-4">
                 <div className="flex items-center justify-between gap-3">
                    <div className="text-start">
                      <p className="text-xs font-semibold text-slate-900 ">{isRtl ? 'وردية ليلية تعبر منتصف الليل' : 'Overnight Shift (Crosses Midnight)'}</p>
                      <p className="text-2xs font-semibold text-slate-400">{isRtl ? 'يحسب المدة الصحيحة للورديات الليلية' : 'Computes accurate hours across midnight boundaries'}</p>
                    </div>
                    <button 
                      type="button"
                      onClick={() => setEditingShift({ ...editingShift, crossesMidnight: !editingShift.crossesMidnight })}
                      className={`w-12 h-6 rounded-full relative transition duration-300 shrink-0 ${editingShift.crossesMidnight ? 'bg-brand' : 'bg-slate-300'}`}
                    >
                      <div className={`absolute top-1 w-4 h-4 bg-white rounded-full transition duration-300 shadow-sm ${editingShift.crossesMidnight ? 'start-7' : 'start-1'}`}></div>
                    </button>
                 </div>
                 <div className="h-px bg-slate-200/80"></div>
                 <div className="flex items-center justify-between gap-3">
                    <div className="text-start">
                      <p className="text-xs font-semibold text-slate-900 ">{t('disableMidnightAutoClose')}</p>
                      <p className="text-2xs font-semibold text-slate-400">{t('allowSessionsMidnight')}</p>
                    </div>
                    <button 
                      type="button"
                      onClick={() => setEditingShift({ ...editingShift, disableAutoClose: !editingShift.disableAutoClose })}
                      className={`w-12 h-6 rounded-full relative transition duration-300 shrink-0 ${editingShift.disableAutoClose ? 'bg-rose-500' : 'bg-slate-300'}`}
                    >
                      <div className={`absolute top-1 w-4 h-4 bg-white rounded-full transition duration-300 shadow-sm ${editingShift.disableAutoClose ? 'start-7' : 'start-1'}`}></div>
                    </button>
                 </div>
              </div>

              <div>
                <label className="block text-2xs font-semibold text-slate-400 mb-2 ms-1 text-start">{t('workingDays')}</label>
                <div className="flex flex-wrap gap-2">
                  {daysOfWeek.map(day => {
                    const active = (editingShift.workingDays || []).includes(day);
                    return (
                      <button
                        type="button"
                        key={day}
                        onClick={() => toggleDay(day)}
                        className={`px-3 py-2 rounded-lg text-xs font-medium transition border ${
                          active ? 'bg-brand border-brand text-white shadow-md' : 'bg-white border-slate-200 text-slate-500'
                        }`}
                      >
                        {dayLabel(day)}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex flex-col">
              <label className="block text-2xs font-semibold text-slate-400 mb-4 ms-1 text-start">{t('assignedPersonnel')}</label>
              
              <div className="mb-3 relative group">
                <i className="fa-solid fa-magnifying-glass absolute start-3 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-brand-accent-text transition-colors"></i>
                <input 
                  type="text" 
                  placeholder={t('findStaffPlaceholder')} 
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  className="w-full ps-9 pe-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:ring-2 focus:ring-brand/25 outline-none text-start"
                />
              </div>

              <div className="flex-1 overflow-y-auto max-h-[300px] border border-slate-100 rounded-2xl bg-slate-50 p-2 space-y-1 shadow-inner no-scrollbar">
                {filteredUsers.length === 0 ? (
                  <div className="py-10 text-center opacity-40">
                    <p className="text-2xs font-semibold ">{t('noMatchingStaff')}</p>
                  </div>
                ) : filteredUsers.map(user => {
                  const isAssigned = (editingShift.assignedUserIds || []).includes(user.id);
                  return (
                    <button
                      type="button"
                      key={user.id}
                      onClick={() => toggleUser(user.id)}
                      className={`w-full flex items-center justify-between p-3 rounded-xl transition ${
                        isAssigned ? 'bg-brand text-white shadow-lg' : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-100'
                      }`}
                    >
                      <div className="flex items-center gap-3 text-start min-w-0">
                        <img src={user.avatar || `https://ui-avatars.com/api/?name=${user.name}`} className="w-6 h-6 rounded-full border border-white/20 shrink-0" alt="" />
                        <div className="text-start min-w-0">
                          <p className="text-xs font-medium leading-none truncate">{user.name}</p>
                          <p className={`text-2xs font-medium mt-1 ${isAssigned ? 'text-slate-200' : 'text-slate-400'}`}>{user.employeeId}</p>
                        </div>
                      </div>
                      {isAssigned && <i className="fa-solid fa-check text-2xs shrink-0"></i>}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="pt-6 border-t border-slate-100 flex gap-4">
             <button type="button" onClick={() => setEditingShift(null)} className="flex-1 py-4 bg-slate-100 text-slate-600 rounded-2xl font-semibold text-xs hover:bg-slate-200 transition">{t('cancel')}</button>
             <button 
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="flex-[2] py-4 bg-brand text-white rounded-2xl font-semibold text-sm hover:bg-brand-hover transition disabled:opacity-50"
            >
              {saving ? <i className="fa-solid fa-circle-notch fa-spin"></i> : t('applyScheduleConfig')}
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {shifts.map(shift => (
            <div key={shift.id} className="bg-white rounded-3xl border border-slate-100 p-6 shadow-sm hover:shadow-md transition flex flex-col group text-start">
              <div className="flex justify-between items-start mb-4">
                <div className={`text-xl flex items-center ${shift.disableAutoClose ? 'text-rose-700' : 'text-brand'}`}>
                  <i className={`fa-solid ${shift.disableAutoClose ? 'fa-moon' : 'fa-business-time'} text-xl`}></i>
                </div>
                <div className="flex gap-1 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition">
                  <button type="button" onClick={() => { setEditingShift(shift); setUserSearch(''); }} className="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-brand">
                    <i className="fa-solid fa-pen-to-square text-xs"></i>
                  </button>
                  <button type="button" onClick={() => handleDelete(shift.id)} className="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-rose-600">
                    <i className="fa-solid fa-trash-can text-xs"></i>
                  </button>
                </div>
              </div>

              <h3 className="text-xl font-semibold text-slate-900 mb-1 text-start">{shift.name}</h3>
              <div className="flex items-center gap-2 text-xs font-medium text-brand-accent-text mb-2 tabular-nums">
                <i className="fa-solid fa-clock"></i>
                <span dir="ltr">{shift.startTime} — {shift.endTime}</span>
              </div>
              
              {shift.disableAutoClose && (
                <div className="mb-4 inline-flex items-center gap-1.5 px-2 py-1 bg-rose-50 text-rose-600 text-2xs font-medium rounded border border-rose-100 w-fit animate-badgeIn">
                   <i className="fa-solid fa-moon"></i>
                   <span>{t('midnightClosureDisabled')}</span>
                </div>
              )}

              <div className="flex flex-wrap gap-1.5 mb-6">
                {shift.workingDays.map(d => (
                  <span key={d} className="text-2xs font-medium text-slate-500 bg-slate-50 px-2 py-0.5 rounded border border-slate-100">
                    {dayLabel(d)}
                  </span>
                ))}
              </div>

              <div className="mt-auto pt-4 border-t border-slate-50 flex items-center justify-between">
                <div className="flex -space-x-2 rtl:space-x-reverse">
                  {(shift.assignedUserIds || []).slice(0, 4).map(uid => {
                    const u = users.find(user => user.id === uid);
                    return u ? (
                      <img key={uid} src={u.avatar || `https://ui-avatars.com/api/?name=${u.name}`} className="w-6 h-6 rounded-full border-2 border-white shadow-sm object-cover" title={u.name} alt="" />
                    ) : null;
                  })}
                </div>
                <span className="text-2xs font-medium text-slate-400 tabular-nums">
                  {(shift.assignedUserIds || []).length} {t('personnel')}
                </span>
              </div>
            </div>
          ))}
          {shifts.length === 0 && (
             <div className="col-span-full py-20 bg-white rounded-3xl border border-dashed border-slate-200 text-center">
                <i className="fa-solid fa-calendar-xmark text-4xl text-slate-200 mb-4 block"></i>
                <p className="text-slate-400 font-medium text-xs">{t('noActiveShiftSchedules')}</p>
             </div>
          )}
        </div>
      )}
    </div>
  );
};

export default AdminShiftManagement;
