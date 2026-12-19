import React, { useState, useEffect, useMemo } from 'react';
import * as ReactRouterDOM from 'react-router-dom';
import { dataService } from '../services/dataService';
import { Project, ShiftSchedule, User } from '../types';
import { useLanguage } from '../utils/LanguageContext';
import { useDialog } from '../utils/DialogContext';
import { APPROVAL_ROLES } from '../utils/workflowEngine';
import UserEditModal from './UserEditModal';
import BulkEmployeeImportModal from './BulkEmployeeImportModal';

const { useLocation } = ReactRouterDOM as any;

type StatusFilter = 'all' | 'pending' | 'active' | 'suspended';

interface Props {
  currentUser?: User;
  onRefreshUser?: () => void;
}

const getUserAccountState = (u: User): 'pending' | 'active' | 'suspended' => {
  if (u.activationStatus === 'pending') return 'pending';
  if (u.disabled) return 'suspended';
  return 'active';
};

const AdminUserManagement: React.FC<Props> = ({ currentUser, onRefreshUser }) => {
  const { t, isRtl } = useLanguage();
  const { showAlert, showConfirm } = useDialog();
  const location = useLocation();

  const [users, setUsers] = useState<User[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [shifts, setShifts] = useState<ShiftSchedule[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingUser, setEditingUser] = useState<Partial<User> | null>(null);
  const [showBulkImport, setShowBulkImport] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [activatingId, setActivatingId] = useState<string | null>(null);

  const highlightUid = useMemo(() => {
    try {
      return new URLSearchParams(location.search).get('activate') || '';
    } catch {
      return '';
    }
  }, [location.search]);

  const fetchUsers = async () => {
    setLoading(true);
    try {
      const [data, projList, shiftList] = await Promise.all([
        dataService.getUsers(),
        dataService.getProjects(),
        dataService.getShiftSchedules(),
      ]);
      setUsers(data);
      setProjects(projList);
      setShifts(shiftList);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchUsers();
  }, []);

  useEffect(() => {
    if (!highlightUid || users.length === 0) return;
    const target = users.find((u) => u.id === highlightUid);
    if (target && getUserAccountState(target) === 'pending') {
      setStatusFilter('pending');
    }
  }, [highlightUid, users]);

  const handleActivate = async (targetUser: User) => {
    if (activatingId) return;
    setActivatingId(targetUser.id);
    try {
      await dataService.activateUser(targetUser.id);
      setUsers((prev) =>
        prev.map((u) =>
          u.id === targetUser.id ? { ...u, disabled: false, activationStatus: 'active' } : u
        )
      );
      await showAlert(t('accountActivatedSuccess'), t('success'), 'success');
    } catch (err: any) {
      await showAlert(err?.message || t('updateFailed'), t('error'), 'error');
    } finally {
      setActivatingId(null);
    }
  };

  const handleDelete = async (id: string) => {
    const isConfirmed = await showConfirm(t('confirmDeleteUser'), t('warning'), 'warning');
    if (!isConfirmed) return;
    try {
      await dataService.deleteUser(id);
      setUsers(users.filter(u => u.id !== id));
    } catch (err) {
      await showAlert(t('updateFailed'), t('error'), 'error');
    }
  };

  const getApprovalRoleLabel = (roleValue: string) => {
    const found = APPROVAL_ROLES.find((r) => r.value === roleValue);
    return found ? (t(found.labelKey) || found.defaultLabel) : roleValue;
  };

  const counts = useMemo(() => {
    let pending = 0;
    let active = 0;
    let suspended = 0;
    for (const u of users) {
      const state = getUserAccountState(u);
      if (state === 'pending') pending++;
      else if (state === 'suspended') suspended++;
      else active++;
    }
    return { all: users.length, pending, active, suspended };
  }, [users]);

  const filteredUsers = useMemo(() => {
    const term = searchTerm.toLowerCase();
    return users
      .filter((u) => {
        if (statusFilter !== 'all' && getUserAccountState(u) !== statusFilter) {
          return false;
        }
        if (!term) return true;
        return (
          (u?.name || '').toLowerCase().includes(term) ||
          (u?.email || '').toLowerCase().includes(term) ||
          (u?.employeeId || '').toLowerCase().includes(term) ||
          (u?.department || '').toLowerCase().includes(term)
        );
      })
      .sort((a, b) => {
        const stateA = getUserAccountState(a);
        const stateB = getUserAccountState(b);
        if (stateA === 'pending' && stateB !== 'pending') return -1;
        if (stateB === 'pending' && stateA !== 'pending') return 1;
        return String(a?.name || '').localeCompare(String(b?.name || ''));
      });
  }, [users, searchTerm, statusFilter]);

  if (loading) return (
    <div className="p-20 text-center">
      <div className="w-10 h-10 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
      <p className="text-slate-400 font-black text-xs uppercase tracking-widest">{t('scanningPersonnel')}</p>
    </div>
  );

  return (
    <div className="space-y-8 animate-fadeIn pb-20 text-start" dir={isRtl ? 'rtl' : 'ltr'}>
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 min-w-0">
        <div className="text-start min-w-0 flex-1">
          <h1 className="text-3xl font-black text-slate-900 tracking-tight">{t('navStaff')}</h1>
          <p className="text-slate-500 mt-1">{t('staffSub')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => setShowBulkImport(true)}
            className="h-11 px-5 bg-white border border-slate-200 text-slate-800 rounded-2xl font-bold text-sm shadow-sm hover:bg-slate-50 hover:border-indigo-200 transition-all inline-flex items-center gap-2 whitespace-nowrap"
          >
            <i className="fa-solid fa-file-excel text-emerald-600"></i>
            <span>{t('importEmployeesBtn')}</span>
          </button>
          <button 
            type="button"
            onClick={() => {
              setEditingUser({ name: '', email: '', employeeId: '', role: 'employee', workflowRoles: [], department: 'Operations', disabled: false, activationStatus: 'active' });
              setSearchTerm('');
            }}
            className="h-11 px-6 bg-indigo-600 text-white rounded-2xl font-black text-sm shadow-lg hover:bg-indigo-700 transition-all inline-flex items-center gap-2 whitespace-nowrap"
          >
            <i className="fa-solid fa-user-plus"></i>
            <span>{t('addStaffBtn')}</span>
          </button>
        </div>
      </div>

      {counts.pending > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fadeIn">
          <div className="flex items-center gap-3 min-w-0 text-start">
            <div className="w-9 h-9 rounded-xl bg-amber-500 text-white font-black text-sm flex items-center justify-center shrink-0 tabular-nums shadow-sm animate-statusPulse">
              {counts.pending}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-black text-amber-950">{t('pendingSignupsBanner')}</p>
              <p className="text-xs text-amber-800">{t('pendingActivationModalNote')}</p>
            </div>
          </div>
          {statusFilter !== 'pending' && (
            <button
              type="button"
              onClick={() => setStatusFilter('pending')}
              className="h-9 px-4 bg-amber-600 text-white rounded-xl text-xs font-bold hover:bg-amber-700 transition-all inline-flex items-center justify-center gap-2 whitespace-nowrap self-start sm:self-auto"
            >
              <span>{t('pendingActivationFilter')}</span>
              <span className="tabular-nums">({counts.pending})</span>
            </button>
          )}
        </div>
      )}

      <div className="space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="relative group flex-1 max-w-md">
            <i className="fa-solid fa-magnifying-glass absolute start-4 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-indigo-600 transition-all"></i>
            <input 
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={t('searchStaffPlaceholder')}
              className="w-full ps-11 pe-4 py-3 bg-white border border-slate-200 rounded-2xl font-semibold text-sm outline-none transition-all focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600 text-start"
            />
          </div>

          <div className="p-1 bg-slate-100 rounded-xl inline-flex flex-wrap gap-1 self-start md:self-auto">
            {(
              [
                { id: 'all', label: t('allStatusesFilter'), count: counts.all },
                { id: 'pending', label: t('pendingActivationFilter'), count: counts.pending },
                { id: 'active', label: t('active'), count: counts.active },
                { id: 'suspended', label: t('suspended'), count: counts.suspended },
              ] as const
            ).map((tab) => {
              const selected = statusFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all inline-flex items-center gap-1.5 ${
                    selected
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[10px] font-black tabular-nums animate-badgeIn ${
                      tab.id === 'pending' && tab.count > 0
                        ? 'bg-amber-100 text-amber-800 animate-statusPulse'
                        : selected
                        ? 'bg-slate-100 text-slate-700'
                        : 'bg-slate-200/70 text-slate-500'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="bg-white rounded-3xl border border-slate-200 overflow-hidden shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="bg-slate-50/70 border-b border-slate-200">
                  <th className="px-6 py-4 text-[10px] font-black uppercase text-slate-400 tracking-widest text-start">{t('employee')}</th>
                  <th className="px-6 py-4 text-[10px] font-black uppercase text-slate-400 tracking-widest text-start">{t('systemRole')}</th>
                  <th className="px-6 py-4 text-[10px] font-black uppercase text-slate-400 tracking-widest text-start">{t('assignedProjectsLabel')}</th>
                  <th className="px-6 py-4 text-[10px] font-black uppercase text-slate-400 tracking-widest text-start">{t('workflowApprovalRoles')}</th>
                  <th className="px-6 py-4 text-[10px] font-black uppercase text-slate-400 tracking-widest text-start">{t('emailAddress')}</th>
                  <th className="px-6 py-4 text-[10px] font-black uppercase text-slate-400 tracking-widest text-center">{t('status')}</th>
                  <th className="px-6 py-4 text-[10px] font-black uppercase text-slate-400 tracking-widest text-end">{t('actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredUsers.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-6 py-12 text-center text-sm text-slate-400 font-semibold">
                      {t('noMatchingStaff')}
                    </td>
                  </tr>
                ) : (
                  filteredUsers.map((u) => {
                    const wfRoles = Array.isArray(u.workflowRoles) ? u.workflowRoles : [];
                    const userProjects = projects.filter((p) => (p.assignedUserIds || []).includes(u.id));
                    const accountState = getUserAccountState(u);
                    const isHighlighted = Boolean(highlightUid && u.id === highlightUid);
                    return (
                      <tr
                        key={u.id}
                        className={`transition-colors group ${
                          isHighlighted
                            ? 'bg-amber-50/70 ring-1 ring-inset ring-amber-300'
                            : accountState === 'pending'
                            ? 'bg-amber-50/30 hover:bg-amber-50/60'
                            : 'hover:bg-slate-50/60'
                        }`}
                      >
                        <td className="px-6 py-4 text-start">
                          <div className="flex items-center gap-3">
                            <img 
                              src={u.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(u.name)}&background=random`} 
                              className="w-10 h-10 rounded-xl border border-slate-200 flex-shrink-0 object-cover" 
                              alt="" 
                            />
                            <div className="text-start min-w-0">
                              <p className="font-bold text-slate-900 leading-tight truncate">{u.name}</p>
                              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">{u.department} · {u.employeeId}</p>
                              {u.managerName && (
                                <p className="text-[11px] text-indigo-600 font-medium mt-0.5 truncate">
                                  {t('reportingManagerLabel')}: {u.managerName}
                                </p>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-6 py-4 text-start">
                          <span className={`inline-flex items-center px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wider whitespace-nowrap ${
                            u.role === 'admin' ? 'bg-indigo-50 text-indigo-700' : 'bg-slate-100 text-slate-600'
                          }`}>
                            {u.role === 'admin' ? t('adminSupervisor') : t('standardUser')}
                          </span>
                        </td>
                        <td className="px-6 py-4 text-start">
                          {userProjects.length > 0 ? (
                            <p className="text-xs font-semibold text-indigo-700 max-w-xs">
                              {userProjects.map((p) => p.name).join(' · ')}
                            </p>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-6 py-4 text-start">
                          {wfRoles.length > 0 ? (
                            <p className="text-xs font-medium text-slate-700 max-w-xs">
                              {wfRoles.map((r) => getApprovalRoleLabel(r)).join(' · ')}
                            </p>
                          ) : (
                            <span className="text-xs text-slate-400">
                              {u.role === 'admin' ? t('roleCompanyAdmin') : '—'}
                            </span>
                          )}
                        </td>
                        <td className="px-6 py-4 text-start">
                          <span className="font-medium text-slate-600 text-sm" dir="ltr">{u.email}</span>
                        </td>
                        <td className="px-6 py-4 text-center">
                          {accountState === 'pending' ? (
                            <span className="inline-flex items-center px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wider gap-1.5 whitespace-nowrap bg-amber-100 text-amber-800 animate-badgeIn animate-statusPulse">
                              <span className="status-dot-live w-1.5 h-1.5 text-amber-600" aria-hidden="true"></span>
                              <i className="fa-solid fa-clock"></i>
                              {t('pendingBadge')}
                            </span>
                          ) : accountState === 'active' ? (
                            <span className="inline-flex items-center px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wider gap-1.5 whitespace-nowrap bg-emerald-50 text-emerald-700 animate-badgeIn">
                              <span className="status-dot-live w-1.5 h-1.5 text-emerald-500" aria-hidden="true"></span>
                              <i className="fa-solid fa-circle-check"></i>
                              {t('active')}
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wider gap-1.5 whitespace-nowrap bg-rose-50 text-rose-700 animate-badgeIn">
                              <i className="fa-solid fa-circle-xmark"></i>
                              {t('suspended')}
                            </span>
                          )}
                        </td>
                        <td className="px-6 py-4 text-end">
                          <div className="flex gap-1.5 justify-end items-center">
                            {accountState === 'pending' && (
                              <button
                                type="button"
                                onClick={() => handleActivate(u)}
                                disabled={activatingId === u.id}
                                className="h-8 px-3 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 transition-all inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50 shadow-sm"
                              >
                                {activatingId === u.id ? (
                                  <i className="fa-solid fa-circle-notch fa-spin text-xs"></i>
                                ) : (
                                  <i className="fa-solid fa-check text-xs"></i>
                                )}
                                <span>{t('activateAccountBtn')}</span>
                              </button>
                            )}
                            <button type="button" onClick={() => setEditingUser(u)} className="w-8 h-8 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-indigo-600 hover:border-indigo-200 transition-all inline-flex items-center justify-center" title={t('edit')}>
                              <i className="fa-solid fa-pen-to-square text-xs"></i>
                            </button>
                            <button type="button" onClick={() => handleDelete(u.id)} className="w-8 h-8 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-rose-600 hover:border-rose-200 transition-all inline-flex items-center justify-center" title={t('delete')}>
                              <i className="fa-solid fa-trash-can text-xs"></i>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {editingUser && (
        <UserEditModal 
          user={editingUser} 
          projects={projects}
          allUsers={users}
          onClose={() => setEditingUser(null)} 
          onSave={() => {
            fetchUsers();
            if (editingUser.id === currentUser?.id && onRefreshUser) {
              onRefreshUser();
            }
          }} 
        />
      )}

      {showBulkImport && (
        <BulkEmployeeImportModal
          existingUsers={users}
          projects={projects}
          shifts={shifts}
          onClose={() => setShowBulkImport(false)}
          onSuccess={() => {
            fetchUsers();
          }}
        />
      )}
    </div>
  );
};

export default AdminUserManagement;
