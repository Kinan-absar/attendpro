import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ApprovalRole, Project, User } from '../types';
import { dataService } from '../services/dataService';
import { hasWorkplaceFeatures } from '../utils/companyAccess';
import { useLanguage } from '../utils/LanguageContext';
import { useDialog } from '../utils/DialogContext';
import { APPROVAL_ROLES } from '../utils/workflowEngine';
import { PapersInProfile } from './workplace/StaffDocuments';

interface Props {
  user: Partial<User>;
  projects?: Project[];
  allUsers?: User[];
  onClose: () => void;
  onSave: () => void;
}

const ASSIGNABLE_WORKFLOW_ROLES = APPROVAL_ROLES.filter(
  (r) => r.value !== 'admin' && r.value !== 'employee_manager'
);

// A tablet earns nothing, so payroll must treat it as never employed
const TABLET_LEFT = '2000-01-01';

const UserEditModal: React.FC<Props> = ({ user: initialUser, projects = [], allUsers = [], onClose, onSave }) => {
  const { t, isRtl } = useLanguage();
  const { showAlert } = useDialog();
  const [editingUser, setEditingUser] = useState<Partial<User>>({
    ...initialUser,
    workflowRoles: Array.isArray(initialUser.workflowRoles) ? initialUser.workflowRoles : [],
  });
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>(() =>
    initialUser.id
      ? projects.filter((p) => (p.assignedUserIds || []).includes(initialUser.id!)).map((p) => p.id)
      : []
  );
  const modern = hasWorkplaceFeatures(editingUser.companyId || dataService.getCurrentUser()?.companyId);
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose, saving]);

  const toggleProjectAssignment = (projectId: string) => {
    setSelectedProjectIds((prev) =>
      prev.includes(projectId) ? prev.filter((id) => id !== projectId) : [...prev, projectId]
    );
  };

  const toggleWorkflowRole = (role: ApprovalRole) => {
    const current = Array.isArray(editingUser.workflowRoles) ? editingUser.workflowRoles : [];
    const next = current.includes(role)
      ? current.filter((r) => r !== role)
      : [...current, role];
    setEditingUser({ ...editingUser, workflowRoles: next });
  };

  const handleSave = async () => {
    if (!editingUser?.name || !editingUser?.email || !editingUser?.employeeId) {
      await showAlert(t('mandatoryFieldsError'), t('warning'), 'warning');
      return;
    }

    if (!editingUser.id) {
      if (!password) {
        await showAlert(t('securityKeyError'), t('warning'), 'warning');
        return;
      }
      if (password.length < 6) {
        await showAlert(t('securityKeyLengthError'), t('warning'), 'warning');
        return;
      }
    }

    setSaving(true);
    try {
      const sanitizedUser = {
        ...editingUser,
        workflowRoles: Array.isArray(editingUser.workflowRoles) ? editingUser.workflowRoles : [],
        grossSalary: Number(editingUser.grossSalary || 0),
        standardHours: Number(editingUser.standardHours || 0)
      } as User;

      let targetUserId = editingUser.id;
      if (editingUser.id) {
        if (initialUser.isKiosk && !sanitizedUser.isKiosk && !sanitizedUser.disabled) {
          // A tablet uses no place in the plan, a person does: switch it off first, so the server checks for a free place
          await dataService.saveUser({ ...sanitizedUser, disabled: true, activationStatus: 'suspended' });
          await dataService.activateUser(editingUser.id);
        } else {
          await dataService.saveUser(sanitizedUser);
        }
      } else {
        targetUserId = await dataService.adminCreateUser(sanitizedUser, password);
      }
      if (targetUserId && projects.length > 0) {
        await dataService.syncUserProjects(targetUserId, selectedProjectIds);
      }
      onSave();
      onClose();
    } catch (err: any) {
      console.error("Staff update error:", err);
      const full = err?.code === 'SEAT_LIMIT_REACHED' || /maximum number of active users/i.test(err?.message || '');
      if (full && initialUser.isKiosk && !editingUser.isKiosk) {
        await showAlert(isRtl
          ? 'لم يعد هذا الحساب جهازاً، لكن باقتك مكتملة، لذلك تم تعليقه. اختر باقة أكبر أو علّق حساب من غادر، ثم فعّله.'
          : 'This account is no longer a tablet, but your plan is full, so it is suspended. Choose a bigger plan or suspend someone who has left, then switch it back on.', t('warning'), 'warning');
        onSave();
        onClose();
        return;
      }
      await showAlert(err.message || t('updateFailed'), t('error'), 'error');
    } finally {
      setSaving(false);
    }
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 bg-slate-950/45 backdrop-blur-[2px] z-[200] flex items-center justify-center p-3 sm:p-6 no-print animate-backdropIn"
      style={{
        paddingTop: 'max(0.75rem, env(safe-area-inset-top))',
        paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))',
      }}
      dir={isRtl ? 'rtl' : 'ltr'}
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="bg-white rounded-2xl shadow-2xl border border-slate-200/80 w-full max-w-2xl max-h-[calc(100dvh-1.5rem)] sm:max-h-[min(90dvh,calc(100dvh-3rem))] overflow-hidden animate-scaleIn flex flex-col"
      >
        {/* HEADER */}
        <div className="bg-brand px-4 py-3.5 sm:px-6 sm:py-5 text-white shrink-0">
          <div className="flex justify-between items-center gap-3">
            <div className="text-start min-w-0">
              <h2 className="text-base sm:text-xl font-semibold truncate">{editingUser.id ? t('editProfileTitle') : t('addNewStaff')}</h2>
              <p className="text-2xs font-medium text-slate-100 mt-0.5 truncate">{t('personnelInfoPolicies')}</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              aria-label={t('cancel')}
              className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 text-white/90 hover:text-white transition-colors flex items-center justify-center shrink-0 disabled:opacity-50"
            >
              <i className="fa-solid fa-xmark text-base"></i>
            </button>
          </div>
        </div>
        
        {/* BODY */}
        <div className="p-4 sm:p-6 space-y-5 sm:space-y-6 overflow-y-auto overscroll-contain flex-1 min-h-0 text-slate-700 text-start">
          {editingUser.activationStatus === 'pending' && editingUser.disabled && (
            <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3 text-start">
                <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0 mt-0.5">
                  <i className="fa-solid fa-user-clock text-sm"></i>
                </div>
                <div>
                  <p className="text-xs font-semibold text-amber-950">{t('pendingBadge')}</p>
                  <p className="text-2xs font-medium text-amber-800 mt-0.5">{t('pendingActivationModalNote')}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingUser({ ...editingUser, disabled: false, activationStatus: 'active' })}
                className="px-4 py-2 bg-emerald-600 text-white rounded-xl font-medium text-xs hover:bg-emerald-700 transition whitespace-nowrap shrink-0 shadow-sm"
              >
                <i className="fa-solid fa-circle-check me-1.5"></i>
                {t('activateAccountBtn')}
              </button>
            </div>
          )}

          {/* SECTION 1: IDENTITY & ACCESS */}
          <div className="space-y-3">
            <h3 className="text-2xs font-semibold text-brand border-b border-brand/10 pb-2 text-start">{t('identityAccess')}</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4">
              <div className="md:col-span-2 min-w-0">
                <label className="block text-2xs font-semibold text-slate-500 mb-1 ms-1 text-start">{t('fullLegalName')}</label>
                <input type="text" value={editingUser.name || ''} onChange={(e) => setEditingUser({ ...editingUser, name: e.target.value })} className="w-full h-11 sm:h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl font-medium focus:ring-2 focus:ring-brand/25 outline-none transition text-xs text-start" />
              </div>
              <div className="min-w-0">
                <label className="block text-2xs font-semibold text-slate-500 mb-1 ms-1 text-start">{t('corporateEmail')}</label>
                <input type="email" dir="ltr" value={editingUser.email || ''} onChange={(e) => setEditingUser({ ...editingUser, email: e.target.value })} className="w-full h-11 sm:h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl font-medium focus:ring-2 focus:ring-brand/25 outline-none transition text-xs text-start" />
              </div>
              {!editingUser.id && (
                <div className="min-w-0">
                  <label className="block text-2xs font-semibold text-rose-500 mb-1 ms-1 text-start">{t('securityKeyPassword')}</label>
                  <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder={t('minChars')} className="w-full h-11 sm:h-10 px-3.5 bg-rose-50/50 border border-rose-100 rounded-xl font-medium focus:ring-2 focus:ring-rose-500 outline-none transition text-xs text-start" />
                </div>
              )}
            </div>
          </div>

          {/* SECTION 2: EMPLOYMENT & WORKFLOW APPROVAL ROLES */}
          <div className="space-y-3">
            <h3 className="text-2xs font-semibold text-brand border-b border-brand/10 pb-2 text-start">{t('employmentDetails')}</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4">
              <div className="min-w-0">
                <label className="block text-2xs font-semibold text-slate-500 mb-1 ms-1 text-start">{t('staffId')}</label>
                <input type="text" value={editingUser.employeeId || ''} onChange={(e) => setEditingUser({ ...editingUser, employeeId: e.target.value })} className="w-full h-11 sm:h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl font-medium text-xs focus:ring-2 focus:ring-brand/25 outline-none text-start" />
              </div>
              <div className="min-w-0">
                <label className="block text-2xs font-semibold text-slate-500 mb-1 ms-1 text-start">{t('department')}</label>
                <input type="text" value={editingUser.department || ''} onChange={(e) => setEditingUser({ ...editingUser, department: e.target.value })} className="w-full h-11 sm:h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl font-medium text-xs focus:ring-2 focus:ring-brand/25 outline-none text-start" />
              </div>
              <div className="min-w-0">
                <label className="block text-2xs font-semibold text-slate-500 mb-1 ms-1 text-start">{t('jobTitleLabel')}</label>
                <input type="text" value={editingUser.jobTitle || ''} onChange={(e) => setEditingUser({ ...editingUser, jobTitle: e.target.value })} placeholder={t('jobTitlePlaceholder')} className="w-full h-11 sm:h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl font-medium text-xs focus:ring-2 focus:ring-brand/25 outline-none text-start" />
              </div>
              <div className="min-w-0">
                <label className="block text-2xs font-semibold text-slate-500 mb-1 ms-1 text-start">{t('mobileNumberLabel')}</label>
                <input type="text" dir="ltr" value={editingUser.mobileNumber || ''} onChange={(e) => setEditingUser({ ...editingUser, mobileNumber: e.target.value })} placeholder="+966501234567" className="w-full h-11 sm:h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl font-medium text-xs focus:ring-2 focus:ring-brand/25 outline-none text-start" />
              </div>
              <div className="min-w-0">
                <label className="block text-2xs font-semibold text-slate-500 mb-1 ms-1 text-start">{t('joiningDateLabel')}</label>
                <input type="date" value={editingUser.joiningDate || ''} onChange={(e) => setEditingUser({ ...editingUser, joiningDate: e.target.value })} className="w-full h-11 sm:h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl font-medium text-xs focus:ring-2 focus:ring-brand/25 outline-none text-start" />
              </div>
              <div className="min-w-0">
                <label className="block text-2xs font-semibold text-slate-500 mb-1 ms-1 text-start">{t('employeeManagerLabel')}</label>
                <select
                  value={editingUser.managerId || ''}
                  onChange={(e) => {
                    const mgrId = e.target.value;
                    const mgr = allUsers.find((u) => u.id === mgrId);
                    setEditingUser({
                      ...editingUser,
                      managerId: mgrId,
                      managerName: mgr ? mgr.name : '',
                    });
                  }}
                  className="w-full h-11 sm:h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl font-medium text-xs outline-none cursor-pointer focus:ring-2 focus:ring-brand/25 text-start"
                >
                  <option value="">{t('noManagerAssignedOption')}</option>
                  {allUsers
                    .filter((u) => u.id !== editingUser.id && !u.disabled && !u.isKiosk && u.activationStatus !== 'pending')
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({u.employeeId})
                      </option>
                    ))}
                </select>
              </div>
              <div className="min-w-0">
                <label className="block text-2xs font-semibold text-slate-500 mb-1 ms-1 text-start">{t('companyEntity')}</label>
                <input 
                  type="text" 
                  value={editingUser.company || dataService.getCurrentUser()?.company || ''} 
                  disabled 
                  className="w-full h-11 sm:h-10 px-3.5 bg-slate-100 border border-slate-200 rounded-xl font-medium text-xs text-slate-500 outline-none cursor-not-allowed text-start" 
                />
              </div>
              <div className="min-w-0">
                <label className="block text-2xs font-semibold text-slate-500 mb-1 ms-1 text-start">{t('systemRole')}</label>
                <select value={editingUser.role || 'employee'} disabled={Boolean(editingUser.isKiosk)} onChange={(e) => setEditingUser({ ...editingUser, role: e.target.value as any })} className="w-full h-11 sm:h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl font-medium text-xs outline-none cursor-pointer focus:ring-2 focus:ring-brand/25 text-start">
                  <option value="employee">{t('employee')}</option>
                  <option value="admin">{t('admin')}</option>
                </select>
              </div>
            </div>

            <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-2.5">
              <div className="text-start">
                <p className="text-xs font-semibold text-slate-900">{t('workflowApprovalRoles')}</p>
                <p className="text-2xs text-slate-500">{t('workflowApprovalRolesSub')}</p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                {ASSIGNABLE_WORKFLOW_ROLES.map((roleOpt) => {
                  const selected = (editingUser.workflowRoles || []).includes(roleOpt.value);
                  return (
                    <button
                      key={roleOpt.value}
                      type="button"
                      onClick={() => toggleWorkflowRole(roleOpt.value)}
                      className={`px-3 py-2.5 rounded-xl border text-start text-xs font-medium flex items-center justify-between gap-2 transition ${
                        selected
                          ? 'bg-brand text-white border-brand shadow-sm'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-brand/35'
                      }`}
                    >
                      <span>{t(roleOpt.labelKey) || roleOpt.defaultLabel}</span>
                      <i className={`fa-solid ${selected ? 'fa-circle-check' : 'fa-circle text-slate-200'}`}></i>
                    </button>
                  );
                })}
              </div>
              {editingUser.role === 'admin' && (
                <p className="text-2xs text-brand font-semibold">{t('adminImplicitApprovalRole')}</p>
              )}
            </div>

            {projects.length > 0 && (
              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-2.5">
                <div className="text-start">
                  <p className="text-xs font-semibold text-slate-900">{t('assignedProjectsLabel')}</p>
                  <p className="text-2xs text-slate-500">{t('assignedProjectsSub')}</p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 max-h-40 overflow-y-auto">
                  {projects.map((p) => {
                    const selected = selectedProjectIds.includes(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => toggleProjectAssignment(p.id)}
                        className={`px-3 py-2.5 rounded-xl border text-start text-xs font-medium flex items-center justify-between gap-2 transition ${
                          selected
                            ? 'bg-brand text-white border-brand shadow-sm'
                            : 'bg-white text-slate-700 border-slate-200 hover:border-brand/35'
                        }`}
                      >
                        <span className="truncate">{p.name}</span>
                        <i className={`fa-solid ${selected ? 'fa-circle-check' : 'fa-circle text-slate-200'} shrink-0`}></i>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {modern && editingUser.id && !editingUser.isKiosk && <PapersInProfile userId={editingUser.id} />}

          {/* SECTION 3: PAYROLL & POLICY */}
          <div className="space-y-3">
            <h3 className="text-2xs font-semibold text-brand border-b border-brand/10 pb-2 text-start">{t('payrollAttendancePolicy')}</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4">
              <div className="min-w-0">
                <label className="block text-2xs font-semibold text-slate-500 mb-1 ms-1 text-start">{t('grossSalarySR')}</label>
                <input type="number" min="0" step="0.01" value={editingUser.grossSalary || ''} onChange={(e) => setEditingUser({ ...editingUser, grossSalary: parseFloat(e.target.value) || 0 })} className="w-full h-11 sm:h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl font-medium text-xs focus:ring-2 focus:ring-brand/25 outline-none text-start" />
              </div>
              <div className="min-w-0">
                <label className="block text-2xs font-semibold text-slate-500 mb-1 ms-1 text-start">Fixed Monthly Deductions</label>
                <input type="number" min="0" step="0.01" value={editingUser.fixedDeductions ?? ''} onChange={(e) => setEditingUser({ ...editingUser, fixedDeductions: parseFloat(e.target.value) || 0 })} placeholder="0.00" className="w-full h-11 sm:h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl font-medium text-xs focus:ring-2 focus:ring-brand/25 outline-none text-start" />
              </div>
              <div className="min-w-0">
                <label className="block text-2xs font-semibold text-slate-500 mb-1 ms-1 text-start">Contractual Monthly Hours Override</label>
                <input type="number" min="0" max="744" step="0.5" value={editingUser.contractualMonthlyHours ?? ''} onChange={(e) => setEditingUser({ ...editingUser, contractualMonthlyHours: e.target.value === '' ? undefined : parseFloat(e.target.value) || 0 })} placeholder={t('globalDefaultPlaceholder')} className="w-full h-11 sm:h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl font-medium text-xs focus:ring-2 focus:ring-brand/25 outline-none text-start" />
              </div>
              <div className="min-w-0">
                <label className="block text-2xs font-semibold text-slate-500 mb-1 ms-1 text-start">Contractual Daily Hours Override</label>
                <input type="number" min="0" max="24" step="0.5" value={editingUser.contractualDailyHours ?? ''} onChange={(e) => setEditingUser({ ...editingUser, contractualDailyHours: e.target.value === '' ? undefined : parseFloat(e.target.value) || 0 })} placeholder="8" className="w-full h-11 sm:h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl font-medium text-xs focus:ring-2 focus:ring-brand/25 outline-none text-start" />
              </div>
              <div className="min-w-0">
                <label className="block text-2xs font-semibold text-slate-500 mb-1 ms-1 text-start">{t('targetMonthlyHours')} (Legacy)</label>
                <input type="number" value={editingUser.standardHours || ''} onChange={(e) => setEditingUser({ ...editingUser, standardHours: parseFloat(e.target.value) || 0 })} placeholder={t('globalDefaultPlaceholder')} className="w-full h-11 sm:h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl font-medium text-xs focus:ring-2 focus:ring-brand/25 outline-none text-start" />
              </div>
              <div className="min-w-0">
                <label className="block text-2xs font-semibold text-slate-500 mb-1 ms-1 text-start">Leaving / Last Working Date</label>
                <input type="date" value={editingUser.leavingDate || ''} onChange={(e) => setEditingUser({ ...editingUser, leavingDate: e.target.value || undefined })} className="w-full h-11 sm:h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl font-medium text-xs focus:ring-2 focus:ring-brand/25 outline-none text-start" />
              </div>
              {modern && <div className="min-w-0">
                <label htmlFor="annual-leave-days" className="block text-2xs font-semibold text-slate-500 mb-1 ms-1 text-start">{isRtl ? 'أيام الإجازة السنوية' : 'Annual leave days'}</label>
                <input id="annual-leave-days" type="number" min="0" max="365" value={editingUser.annualLeaveDays ?? ''} onChange={(e) => setEditingUser({ ...editingUser, annualLeaveDays: e.target.value === '' ? null : Math.min(365, Math.max(0, Math.round(Number(e.target.value) || 0))) })} placeholder={isRtl ? 'حسب إعداد الشركة' : 'Company setting'} className="w-full h-11 sm:h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl font-medium text-xs focus:ring-2 focus:ring-brand/25 outline-none text-start" />
              </div>}
            </div>

            {Number(editingUser.grossSalary || 0) > 0 && !(Number(editingUser.basicSalary || 0) > 0) && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-2xs font-semibold text-amber-900 flex items-start gap-2">
                <i className="fa-solid fa-triangle-exclamation text-amber-600 mt-0.5 shrink-0"></i>
                <span>Actual Basic Salary is not set. TeamFlow never estimates Basic Salary as Gross / 1.35 — enter the actual Basic Salary below to enable basic-based overtime formulas.</span>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
              <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-between gap-3">
                <div className="text-start">
                  <p className="text-xs font-semibold text-slate-900">{t('disableOvertime')}</p>
                  <p className="text-2xs font-semibold text-slate-400">{t('noPayExtraHours')}</p>
                </div>
                <button 
                  type="button"
                  onClick={() => setEditingUser({ ...editingUser, disableOvertime: !editingUser.disableOvertime })}
                  className={`w-12 h-6 rounded-full relative transition duration-300 shrink-0 ${editingUser.disableOvertime ? 'bg-rose-500' : 'bg-slate-300'}`}
                >
                  <div className={`absolute top-1 w-4 h-4 bg-white rounded-full transition duration-300 shadow-sm ${editingUser.disableOvertime ? 'start-7' : 'start-1'}`}></div>
                </button>
              </div>
              <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-between gap-3">
                <div className="text-start">
                  <p className="text-xs font-semibold text-slate-900">{t('disableDeductions')}</p>
                  <p className="text-2xs font-semibold text-slate-400">{t('noPenaltyShortHours')}</p>
                </div>
                <button 
                  type="button"
                  onClick={() => setEditingUser({ ...editingUser, disableDeductions: !editingUser.disableDeductions })}
                  className={`w-12 h-6 rounded-full relative transition duration-300 shrink-0 ${editingUser.disableDeductions ? 'bg-rose-500' : 'bg-slate-300'}`}
                >
                  <div className={`absolute top-1 w-4 h-4 bg-white rounded-full transition duration-300 shadow-sm ${editingUser.disableDeductions ? 'start-7' : 'start-1'}`}></div>
                </button>
              </div>
            </div>

            <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-2">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-start">
                  <p className="text-xs font-semibold text-slate-900">{t('overtimeEligibility')}</p>
                  <p className="text-2xs font-semibold text-slate-400">{t('overtimeEligibilitySub')}</p>
                </div>
                <select
                  aria-label={t('overtimeEligibility')}
                  value={
                    editingUser.overtimeEligible === true
                      ? 'eligible'
                      : editingUser.overtimeEligible === false
                        ? 'ineligible'
                        : 'default'
                  }
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === 'eligible') {
                      setEditingUser({ ...editingUser, overtimeEligible: true });
                    } else if (val === 'ineligible') {
                      setEditingUser({ ...editingUser, overtimeEligible: false });
                    } else {
                      // Preserve undefined if already unset so existing employees stay untouched;
                      // write null only when explicitly clearing a previously saved boolean override.
                      setEditingUser({
                        ...editingUser,
                        overtimeEligible: typeof editingUser.overtimeEligible === 'boolean' ? null : undefined,
                      });
                    }
                  }}
                  className="px-3 py-2 bg-white border border-slate-200 rounded-xl font-medium text-xs text-slate-700 focus:ring-2 focus:ring-brand/25 outline-none shrink-0"
                >
                  <option value="default">{t('overtimeEligibilityDefault')}</option>
                  <option value="eligible">{t('overtimeEligibilityYes')}</option>
                  <option value="ineligible">{t('overtimeEligibilityNo')}</option>
                </select>
              </div>
              {typeof editingUser.overtimeEligible === 'boolean' && (
                <p className="text-2xs font-semibold text-amber-700 text-start">
                  {t('overtimeEligibilityOverridesLegacy')}
                </p>
              )}
            </div>

            {modern && initialUser.isKiosk && editingUser.role !== 'admin' && (
              <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-between gap-3">
                <div className="text-start">
                  <p className="text-xs font-semibold text-slate-900">{isRtl ? 'جهاز مشترك لتسجيل الحضور' : 'Shared tablet for clocking in'}</p>
                  <p className="text-2xs font-semibold text-slate-500">{isRtl ? 'هذا الحساب لجهاز وليس لموظف. يفتح شاشة الأسماء والرموز، ولا يدخل في الرواتب ولا يُحتسب مستخدماً.' : 'This account is a device, not a person. It opens the name and PIN screen, stays out of payroll and doesn’t count as a user.'}</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={Boolean(editingUser.isKiosk)}
                  aria-label={isRtl ? 'جهاز مشترك لتسجيل الحضور' : 'Shared tablet for clocking in'}
                  onClick={() => {
                    const isKiosk = !editingUser.isKiosk;
                    setEditingUser({ ...editingUser, isKiosk, leavingDate: isKiosk ? TABLET_LEFT : editingUser.leavingDate === TABLET_LEFT ? '' : editingUser.leavingDate });
                  }}
                  className={`w-12 h-6 rounded-full relative transition duration-300 shrink-0 ${editingUser.isKiosk ? 'bg-emerald-600' : 'bg-slate-300'}`}
                >
                  <div className={`absolute top-1 w-4 h-4 bg-white rounded-full transition duration-300 shadow-sm ${editingUser.isKiosk ? 'start-7' : 'start-1'}`}></div>
                </button>
              </div>
            )}

            {/* SUSPEND ACCESS TOGGLE */}
            <div className="p-4 bg-rose-50/50 rounded-xl border border-rose-100 flex items-center justify-between gap-3">
              <div className="text-start">
                <p className="text-xs font-semibold text-rose-950">{t('suspendAccess')}</p>
                <p className="text-2xs font-semibold text-rose-600">{t('preventUserClocking')}</p>
              </div>
              <button 
                type="button"
                onClick={() => {
                  const nextDisabled = !editingUser.disabled;
                  setEditingUser({
                    ...editingUser,
                    disabled: nextDisabled,
                    activationStatus: nextDisabled ? 'suspended' : 'active',
                  });
                }}
                className={`w-12 h-6 rounded-full relative transition duration-300 shrink-0 ${editingUser.disabled ? 'bg-rose-600' : 'bg-slate-300'}`}
              >
                <div className={`absolute top-1 w-4 h-4 bg-white rounded-full transition duration-300 shadow-sm ${editingUser.disabled ? 'start-7' : 'start-1'}`}></div>
              </button>
            </div>

            {/* LEAVE STATUS */}
            <div className="p-4 bg-brand-soft/50 rounded-2xl border border-brand/15 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${editingUser.isOnLeave ? 'bg-brand text-white' : 'bg-slate-200 text-slate-400'}`}>
                    <i className="fa-solid fa-plane-departure text-xs"></i>
                  </div>
                  <div className="text-start">
                    <p className="text-xs font-semibold text-slate-900">{t('onLeaveStatus')}</p>
                    <p className="text-2xs font-semibold text-slate-500">{t('markAwaySub')}</p>
                  </div>
                </div>
                <button 
                  type="button"
                  onClick={() => setEditingUser({ ...editingUser, isOnLeave: !editingUser.isOnLeave })}
                  className={`w-12 h-6 rounded-full relative transition duration-300 shrink-0 ${editingUser.isOnLeave ? 'bg-brand' : 'bg-slate-300'}`}
                >
                  <div className={`absolute top-1 w-4 h-4 bg-white rounded-full transition duration-300 shadow-md ${editingUser.isOnLeave ? 'start-7' : 'start-1'}`}></div>
                </button>
              </div>

              {editingUser.isOnLeave && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 animate-fadeIn">
                  <div className="min-w-0">
                    <label className="block text-2xs font-semibold text-brand mb-1.5 ms-1 text-start">{t('leaveStartDate')}</label>
                    <input 
                      type="date" 
                      value={editingUser.leaveStartDate || ''} 
                      onChange={(e) => setEditingUser({ ...editingUser, leaveStartDate: e.target.value })} 
                      className="w-full h-11 sm:h-10 px-3 bg-white border border-brand/15 rounded-xl font-medium text-xs focus:ring-2 focus:ring-brand/25 outline-none transition text-start" 
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="block text-2xs font-semibold text-brand mb-1.5 ms-1 text-start">{t('leaveEndDate')}</label>
                    <input 
                      type="date" 
                      value={editingUser.leaveEndDate || ''} 
                      onChange={(e) => setEditingUser({ ...editingUser, leaveEndDate: e.target.value })} 
                      className="w-full h-11 sm:h-10 px-3 bg-white border border-brand/15 rounded-xl font-medium text-xs focus:ring-2 focus:ring-brand/25 outline-none transition text-start" 
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* SECTION 4: BANKING & PAYROLL DETAILS */}
          <div className="space-y-3">
            <h3 className="text-2xs font-semibold text-emerald-600 border-b border-emerald-50 pb-2 flex items-center gap-2 text-start">
              <i className="fa-solid fa-building-columns text-xs"></i>
              <span>{t('payrollBankingInfo')}</span>
            </h3>
            <p className="text-2xs font-semibold text-slate-400 -mt-2 text-start">{t('payrollBankingSub')}</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4">
              <div className="min-w-0">
                <label className="block text-2xs font-semibold text-slate-500 mb-1 ms-1 text-start">
                  {t('iqamaNationalId')} <span className="text-rose-400">({t('tenDigits')})</span>
                </label>
                <input
                  type="text"
                  maxLength={10}
                  dir="ltr"
                  value={editingUser.iqamaNumber || ''}
                  onChange={(e) => setEditingUser({ ...editingUser, iqamaNumber: e.target.value.replace(/\D/g, '') })}
                  placeholder="1023456789"
                  className="w-full h-11 sm:h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl font-mono font-medium text-xs focus:ring-2 focus:ring-emerald-500 outline-none transition text-start"
                />
              </div>
              <div className="min-w-0">
                <label className="block text-2xs font-semibold text-slate-500 mb-1 ms-1 text-start">{t('bankShortCode')}</label>
                <input
                  type="text"
                  maxLength={20}
                  dir="ltr"
                  value={editingUser.bankCode || ''}
                  onChange={(e) => setEditingUser({ ...editingUser, bankCode: e.target.value })}
                  placeholder="e.g. RJHI, SNB, HSBC"
                  className="w-full h-11 sm:h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl font-medium text-xs focus:ring-2 focus:ring-emerald-500 outline-none transition text-start"
                />
              </div>
              <div className="md:col-span-2 min-w-0">
                <label className="block text-2xs font-semibold text-slate-500 mb-1 ms-1 text-start">
                  {t('ibanLabel')}
                </label>
                <input
                  type="text"
                  maxLength={24}
                  dir="ltr"
                  value={editingUser.ibanNumber || ''}
                  onChange={(e) => setEditingUser({ ...editingUser, ibanNumber: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })}
                  placeholder="SA1234567890123456789012"
                  className="w-full h-11 sm:h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl font-mono font-medium text-xs focus:ring-2 focus:ring-emerald-500 outline-none transition text-start"
                />
                {editingUser.ibanNumber && (editingUser.ibanNumber.length !== 24 || !editingUser.ibanNumber.startsWith('SA')) && (
                  <p className="text-2xs font-medium text-rose-500 ms-1 mt-1 text-start">⚠ {t('ibanWarning')}</p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 sm:gap-4 pt-1">
              <div className="min-w-0">
                <label className="block text-2xs font-semibold text-slate-500 mb-1 ms-1 text-start">{t('basicSalarySR')}</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={editingUser.basicSalary ?? ''}
                  onChange={(e) => setEditingUser({ ...editingUser, basicSalary: parseFloat(e.target.value) || 0 })}
                  placeholder="0.00"
                  className="w-full h-11 sm:h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl font-mono font-medium text-xs focus:ring-2 focus:ring-emerald-500 outline-none transition text-start"
                />
              </div>
              <div className="min-w-0">
                <label className="block text-2xs font-semibold text-slate-500 mb-1 ms-1 text-start">{t('housingAllowanceSR')}</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={editingUser.housingAllowance ?? ''}
                  onChange={(e) => setEditingUser({ ...editingUser, housingAllowance: parseFloat(e.target.value) || 0 })}
                  placeholder="0.00"
                  className="w-full h-11 sm:h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl font-mono font-medium text-xs focus:ring-2 focus:ring-emerald-500 outline-none transition text-start"
                />
              </div>
              <div className="min-w-0">
                <label className="block text-2xs font-semibold text-slate-500 mb-1 ms-1 text-start">{t('otherAllowancesSR')}</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={editingUser.otherAllowances ?? ''}
                  onChange={(e) => setEditingUser({ ...editingUser, otherAllowances: parseFloat(e.target.value) || 0 })}
                  placeholder="0.00"
                  className="w-full h-11 sm:h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl font-mono font-medium text-xs focus:ring-2 focus:ring-emerald-500 outline-none transition text-start"
                />
              </div>
            </div>
          </div>
        </div>

        {/* FOOTER */}
        <div className="px-4 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-4 bg-slate-50 border-t border-slate-100 grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="h-11 sm:h-10 sm:px-6 bg-white border border-slate-200 text-slate-600 rounded-xl font-semibold text-xs hover:bg-slate-100 transition disabled:opacity-50"
          >
            {t('cancel')}
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="h-11 sm:h-10 sm:px-6 bg-brand text-white rounded-xl font-semibold text-xs shadow-lg hover:bg-brand-hover transition disabled:opacity-50 inline-flex items-center justify-center gap-2"
          >
            {saving ? <i className="fa-solid fa-circle-notch fa-spin"></i> : (editingUser.id ? t('applyChangesBtn') : t('createStaffProfileBtn'))}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default UserEditModal;
