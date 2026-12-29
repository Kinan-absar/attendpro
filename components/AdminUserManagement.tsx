import React, { useState, useEffect, useMemo } from 'react';
import * as ReactRouterDOM from 'react-router-dom';
import { dataService } from '../services/dataService';
import { Project, ShiftSchedule, User } from '../types';
import { useLanguage } from '../utils/LanguageContext';
import { useDialog } from '../utils/DialogContext';
import { APPROVAL_ROLES } from '../utils/workflowEngine';
import UserEditModal from './UserEditModal';
import { AddTablet } from './workplace/AddTablet';
import { InvitePeople } from './workplace/InvitePeople';
import { teamService } from '../services/teamService';
import { hasWorkplaceFeatures } from '../utils/companyAccess';
import { inviteProblem, isInvited, isTablet } from '../utils/invite';
import BulkEmployeeImportModal from './BulkEmployeeImportModal';

const { useLocation } = ReactRouterDOM as any;

type StatusFilter = 'all' | 'invited' | 'pending' | 'active' | 'suspended';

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
  const modern = hasWorkplaceFeatures(currentUser?.companyId || dataService.getCurrentUser()?.companyId);
  const L = (en: string, ar: string) => (isRtl ? ar : en);
  const [showInvite, setShowInvite] = useState(false);
  const [showTablet, setShowTablet] = useState(false);
  const [list, setList] = useState<'people' | 'tablets'>('people');
  const [sendingId, setSendingId] = useState<string | null>(null);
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

  const fetchUsers = async (quiet = false) => {
    if (!quiet) setLoading(true);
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
      const planFull = err?.code === 'SEAT_LIMIT_REACHED' || /maximum number of active users/i.test(err?.message || '');
      await showAlert(
        modern && planFull
          ? L('Your plan is full, so this person was not activated. Choose a bigger plan under Company, or suspend someone who has left.', 'اكتملت مقاعد باقتك، لذلك لم يُفعّل هذا الموظف. اختر باقة أكبر من "الشركة" أو علّق حساب من غادر.')
          : err?.message || t('updateFailed'),
        t('error'), 'error'
      );
    } finally {
      setActivatingId(null);
    }
  };

  const handleSendAgain = async (target: User) => {
    if (sendingId) return;
    setSendingId(target.id);
    try {
      const { sent } = await teamService.sendInvite(target.id, isRtl ? 'ar' : 'en');
      setUsers((prev) => prev.map((u) => (u.id === target.id ? { ...u, invitedAt: new Date().toISOString(), inviteSent: sent } : u)));
      if (sent) await showAlert(L(`Invite sent again to ${target.email}. Ask them to check their spam folder too.`, `أُعيد إرسال الدعوة إلى ${target.email}. اطلب منه تفقد البريد غير المرغوب أيضاً.`), t('success'), 'success');
      else await showAlert(L('The email could not be sent. Try again later, or check the address.', 'تعذر إرسال البريد. حاول لاحقاً أو تحقق من العنوان.'), t('error'), 'error');
    } catch (err: any) {
      if (err?.code === 'ALREADY_JOINED') setUsers((prev) => prev.map((u) => (u.id === target.id ? { ...u, joinedAt: new Date().toISOString() } : u)));
      await showAlert(L(...inviteProblem(err)), t('warning'), 'warning');
    } finally {
      setSendingId(null);
    }
  };

  const handleDelete = async (id: string, tablet = false) => {
    const isConfirmed = await showConfirm(
      tablet ? L('Remove this tablet? It can no longer be used for clocking in.', 'هل تريد إزالة هذا الجهاز؟ لن يعود صالحاً لتسجيل الحضور.') : t('confirmDeleteUser'),
      t('warning'), 'warning'
    );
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

  // Tablets are devices: they have their own list and stay out of every staff count
  const people = useMemo(() => (modern ? users.filter((u) => !isTablet(u)) : users), [users, modern]);
  const tablets = useMemo(
    () => (modern ? users.filter(isTablet).sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''))) : []),
    [users, modern]
  );
  const showTablets = list === 'tablets' && tablets.length > 0;

  const counts = useMemo(() => {
    let pending = 0;
    let active = 0;
    let suspended = 0;
    let invited = 0;
    for (const u of people) {
      if (isInvited(u)) invited++;
      const state = getUserAccountState(u);
      if (state === 'pending') pending++;
      else if (state === 'suspended') suspended++;
      else active++;
    }
    return { all: people.length, pending, active, suspended, invited };
  }, [people]);

  const filteredUsers = useMemo(() => {
    const term = searchTerm.toLowerCase();
    return people
      .filter((u) => {
        if (statusFilter === 'invited') {
          if (!isInvited(u)) return false;
        } else if (statusFilter !== 'all' && getUserAccountState(u) !== statusFilter) {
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
  }, [people, searchTerm, statusFilter]);

  if (loading) return (
    <div className="p-20 text-center">
      <div className="w-10 h-10 border-4 border-brand border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
      <p className="text-slate-400 font-semibold text-xs ">{t('scanningPersonnel')}</p>
    </div>
  );

  return (
    <div className="space-y-8 animate-fadeIn pb-20 text-start" dir={isRtl ? 'rtl' : 'ltr'}>
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 min-w-0">
        <div className="text-start min-w-0 flex-1">
          <h1 className="text-3xl font-semibold text-slate-900 tracking-tight">{t('navStaff')}</h1>
          <p className="text-slate-500 mt-1">{t('staffSub')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          {modern && (
            <button type="button" onClick={() => setShowInvite(true)} className="h-11 px-6 bg-[#ff6b4a] text-[#0d213b] rounded-2xl font-semibold text-sm hover:bg-[#ff8265] transition inline-flex items-center gap-2 whitespace-nowrap">
              <i className="fa-solid fa-paper-plane" aria-hidden="true"></i>
              <span>{L('Invite people', 'دعوة موظفين')}</span>
            </button>
          )}
          {modern && (
            <button type="button" onClick={() => setShowTablet(true)} className="h-11 px-5 bg-white border border-slate-200 text-slate-800 rounded-2xl font-medium text-sm shadow-sm hover:bg-slate-50 hover:border-brand/25 transition inline-flex items-center gap-2 whitespace-nowrap">
              <i className="fa-solid fa-tablet-screen-button text-[#0f766e]" aria-hidden="true"></i>
              <span>{L('Add a tablet', 'إضافة جهاز لوحي')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowBulkImport(true)}
            className="h-11 px-5 bg-white border border-slate-200 text-slate-800 rounded-2xl font-medium text-sm shadow-sm hover:bg-slate-50 hover:border-brand/25 transition inline-flex items-center gap-2 whitespace-nowrap"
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
            className="h-11 px-6 bg-brand text-white rounded-2xl font-semibold text-sm shadow-lg hover:bg-brand-hover transition inline-flex items-center gap-2 whitespace-nowrap"
          >
            <i className="fa-solid fa-user-plus"></i>
            <span>{t('addStaffBtn')}</span>
          </button>
        </div>
      </div>

      {counts.pending > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fadeIn">
          <div className="flex items-center gap-3 min-w-0 text-start">
            <div className="w-9 h-9 rounded-xl bg-amber-500 text-white font-semibold text-sm flex items-center justify-center shrink-0 tabular-nums shadow-sm ">
              {counts.pending}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-amber-950">{t('pendingSignupsBanner')}</p>
              <p className="text-xs text-amber-800">{t('pendingActivationModalNote')}</p>
            </div>
          </div>
          {statusFilter !== 'pending' && (
            <button
              type="button"
              onClick={() => setStatusFilter('pending')}
              className="h-9 px-4 bg-amber-600 text-white rounded-xl text-xs font-medium hover:bg-amber-700 transition inline-flex items-center justify-center gap-2 whitespace-nowrap self-start sm:self-auto"
            >
              <span>{t('pendingActivationFilter')}</span>
              <span className="tabular-nums">({counts.pending})</span>
            </button>
          )}
        </div>
      )}

      {tablets.length > 0 && (
        <div role="group" aria-label={L('Choose a list', 'اختر القائمة')} className="flex gap-2">
          {([['people', L('Employees', 'الموظفون'), people.length], ['tablets', L('Tablets', 'الأجهزة اللوحية'), tablets.length]] as const).map(([id, label, n]) => {
            const on = (id === 'tablets') === showTablets;
            return (
              <button key={id} type="button" aria-pressed={on} onClick={() => setList(id)} className={`h-11 px-5 rounded-full text-sm font-semibold transition inline-flex items-center gap-2 ${on ? 'bg-[#0d213b] text-white' : 'bg-white border border-slate-200 text-slate-700 hover:border-brand/25'}`}>
                <span>{label}</span><span className="tabular-nums">{n}</span>
              </button>
            );
          })}
        </div>
      )}

      {showTablets ? (
        <section aria-label={L('Tablets', 'الأجهزة اللوحية')} className="space-y-4">
          <p className="text-base text-slate-600">{L('Shared tablets for clocking in. They don’t count as users in your plan.', 'أجهزة مشتركة لتسجيل الحضور، ولا تُحتسب مستخدمين في باقتك.')}</p>
          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {tablets.map((u) => {
              const on = getUserAccountState(u) === 'active';
              return (
                <li key={u.id} className="bg-white rounded-3xl border border-slate-200 p-5 flex flex-col gap-4 min-w-0">
                  <div className="flex items-start gap-3 min-w-0">
                    <span className="w-11 h-11 rounded-2xl bg-[#ccf3ed] text-[#0f766e] inline-flex items-center justify-center shrink-0"><i className="fa-solid fa-tablet-screen-button text-lg" aria-hidden="true"></i></span>
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-slate-900 break-words">{u.name}</p>
                      <p className="text-sm text-slate-600 tabular-nums">{u.employeeId}</p>
                    </div>
                    <span className={`px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap ${on ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>{on ? t('active') : t('suspended')}</span>
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm text-slate-600">{L('Signs in with', 'بريد تسجيل الدخول')}</p>
                    <p dir="ltr" className="text-sm font-medium text-slate-900 break-words rtl:text-end">{u.email}</p>
                  </div>
                  <div className="flex gap-2 mt-auto">
                    <button type="button" onClick={() => setEditingUser(u)} className="h-11 px-5 rounded-full border border-slate-200 text-sm font-medium text-slate-800 hover:border-brand/25 transition">{t('edit')}</button>
                    <button type="button" onClick={() => handleDelete(u.id, true)} className="h-11 px-5 rounded-full text-sm font-medium text-rose-700 hover:bg-rose-50 transition">{L('Remove', 'إزالة')}</button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ) : (
      <div className="space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="relative group flex-1 max-w-md">
            <i className="fa-solid fa-magnifying-glass absolute start-4 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-brand transition"></i>
            <input 
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={t('searchStaffPlaceholder')}
              className="w-full ps-11 pe-4 py-3 bg-white border border-slate-200 rounded-2xl font-semibold text-sm outline-none transition focus:ring-2 focus:ring-brand/25 focus:border-brand text-start"
            />
          </div>

          <div className="p-1 bg-slate-100 rounded-xl inline-flex flex-wrap gap-1 self-start md:self-auto">
            {(
              [
                { id: 'all', label: t('allStatusesFilter'), count: counts.all },
                { id: 'pending', label: t('pendingActivationFilter'), count: counts.pending },
                ...(modern && counts.invited > 0 ? [{ id: 'invited' as const, label: L('Invited', 'مدعوون'), count: counts.invited }] : []),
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
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition inline-flex items-center gap-1.5 ${
                    selected
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-2xs font-semibold tabular-nums animate-badgeIn ${
                      tab.id === 'pending' && tab.count > 0
                        ? 'bg-amber-100 text-amber-800 '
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
                  <th className="px-4 py-4 text-2xs font-semibold text-slate-400 text-start">{t('employee')}</th>
                  <th className="px-4 py-4 text-2xs font-semibold text-slate-400 text-start">{t('systemRole')}</th>
                  <th className="px-4 py-4 text-2xs font-semibold text-slate-400 text-start">{t('assignedProjectsLabel')}</th>
                  <th className="px-4 py-4 text-2xs font-semibold text-slate-400 text-start">{t('workflowApprovalRoles')}</th>
                  <th className="px-4 py-4 text-2xs font-semibold text-slate-400 text-start">{t('emailAddress')}</th>
                  <th className="px-4 py-4 text-2xs font-semibold text-slate-400 text-center">{t('status')}</th>
                  <th className="px-4 py-4 text-2xs font-semibold text-slate-400 text-end">{t('actions')}</th>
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
                        <td className="px-4 py-4 text-start">
                          <div className="flex items-center gap-3">
                            <img 
                              src={u.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(u.name)}&background=random`} 
                              className="w-10 h-10 rounded-xl border border-slate-200 flex-shrink-0 object-cover" 
                              alt="" 
                            />
                            <div className="text-start min-w-0">
                              <p className="font-medium text-slate-900 leading-tight truncate">{u.name}</p>
                              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">{u.department} · {u.employeeId}</p>
                              {u.managerName && (
                                <p className="text-2xs text-brand font-medium mt-0.5 truncate">
                                  {t('reportingManagerLabel')}: {u.managerName}
                                </p>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-4 text-start">
                          <span className={`inline-flex items-center px-2.5 py-1 rounded-lg text-2xs font-medium whitespace-nowrap ${
                            u.role === 'admin' ? 'bg-brand-soft text-brand' : 'bg-slate-100 text-slate-600'
                          }`}>
                            {u.role === 'admin' ? t('adminSupervisor') : t('standardUser')}
                          </span>
                        </td>
                        <td className="px-4 py-4 text-start">
                          {userProjects.length > 0 ? (
                            <p className="text-xs font-semibold text-brand max-w-xs">
                              {userProjects.map((p) => p.name).join(' · ')}
                            </p>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-4 py-4 text-start">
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
                        <td className="px-4 py-4 text-start">
                          <span className="font-medium text-slate-600 text-sm" dir="ltr">{u.email}</span>
                        </td>
                        <td className="px-4 py-4 text-center">
                          {accountState === 'pending' ? (
                            <span className="inline-flex items-center px-2.5 py-1 rounded-lg text-2xs font-medium gap-1.5 whitespace-nowrap bg-amber-100 text-amber-800 animate-badgeIn ">
                              <span className="status-dot-live w-1.5 h-1.5 text-amber-600" aria-hidden="true"></span>
                              <i className="fa-solid fa-clock"></i>
                              {t('pendingBadge')}
                            </span>
                          ) : isInvited(u) ? (
                            <span className={`inline-flex items-center px-2.5 py-1 rounded-lg text-2xs font-medium gap-1.5 whitespace-nowrap ${u.inviteSent === false ? 'bg-rose-50 text-rose-700' : 'bg-[#ffe9d6] text-[#0d213b]'}`}>
                              <i className="fa-solid fa-envelope" aria-hidden="true"></i>
                              {u.inviteSent === false ? L('Email not sent', 'لم يُرسل البريد') : L('Invited', 'تمت دعوته')}
                            </span>
                          ) : accountState === 'active' ? (
                            <span className="inline-flex items-center px-2.5 py-1 rounded-lg text-2xs font-medium gap-1.5 whitespace-nowrap bg-emerald-50 text-emerald-700 animate-badgeIn">
                              <span className="status-dot-live w-1.5 h-1.5 text-emerald-500" aria-hidden="true"></span>
                              <i className="fa-solid fa-circle-check"></i>
                              {t('active')}
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2.5 py-1 rounded-lg text-2xs font-medium gap-1.5 whitespace-nowrap bg-rose-50 text-rose-700 animate-badgeIn">
                              <i className="fa-solid fa-circle-xmark"></i>
                              {t('suspended')}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-4 text-end">
                          <div className="flex gap-1.5 justify-end items-center">
                            {isInvited(u) && (
                              <button type="button" onClick={() => handleSendAgain(u)} disabled={sendingId === u.id} className="h-8 px-3 rounded-lg bg-brand text-white text-xs font-medium hover:bg-brand-hover transition whitespace-nowrap disabled:opacity-50">
                                {sendingId === u.id ? L('Sending', 'جارٍ الإرسال') : L('Send again', 'إعادة الإرسال')}
                              </button>
                            )}
                            {accountState === 'pending' && (
                              <button
                                type="button"
                                onClick={() => handleActivate(u)}
                                disabled={activatingId === u.id}
                                className="h-8 px-3 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 transition inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50 shadow-sm"
                              >
                                {activatingId === u.id ? (
                                  <i className="fa-solid fa-circle-notch fa-spin text-xs"></i>
                                ) : (
                                  <i className="fa-solid fa-check text-xs"></i>
                                )}
                                <span>{t('activateAccountBtn')}</span>
                              </button>
                            )}
                            <button type="button" onClick={() => setEditingUser(u)} className="w-8 h-8 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-brand hover:border-brand/25 transition inline-flex items-center justify-center" title={t('edit')}>
                              <i className="fa-solid fa-pen-to-square text-xs"></i>
                            </button>
                            <button type="button" onClick={() => handleDelete(u.id)} className="w-8 h-8 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-rose-600 hover:border-rose-200 transition inline-flex items-center justify-center" title={t('delete')}>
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
      )}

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

      {showTablet && <AddTablet onClose={() => setShowTablet(false)} onChanged={() => { setList('tablets'); fetchUsers(true); }} />}
      {showInvite && <InvitePeople users={users} projects={projects} onClose={() => setShowInvite(false)} onChanged={() => fetchUsers(true)} />}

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
