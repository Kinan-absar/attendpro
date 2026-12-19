import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { dataService } from '../services/dataService';
import { ApprovalRole, ApprovalWorkflow, Project, User, WorkflowCategory, WorkflowStep } from '../types';
import { useLanguage } from '../utils/LanguageContext';
import { useDialog } from '../utils/DialogContext';
import { APPROVAL_ROLES, MAX_WORKFLOW_STEPS } from '../utils/workflowEngine';

interface Props {
  currentUser: User;
}

const createBlankStep = (order: number): WorkflowStep => ({
  id: `step-${Date.now()}-${order}`,
  stepOrder: order,
  title: '',
  requiredRole: 'supervisor',
  allowAdminOverride: false,
  slaHours: 24,
});

const WorkflowManagement: React.FC<Props> = ({ currentUser }) => {
  const { t, isRtl } = useLanguage();
  const { showAlert, showConfirm } = useDialog();

  const [workflows, setWorkflows] = useState<ApprovalWorkflow[]>([]);
  const [staff, setStaff] = useState<User[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [categoryFilter, setCategoryFilter] = useState<'all' | WorkflowCategory>('all');
  const [saving, setSaving] = useState(false);

  // Modal editor state
  const [editing, setEditing] = useState<Partial<ApprovalWorkflow> | null>(null);
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);

  const loadData = async () => {
    setLoading(true);
    try {
      const [wfList, staffList, projectList] = await Promise.all([
        dataService.getApprovalWorkflows(),
        dataService.getCompanyStaffDirectory(),
        dataService.getProjects(),
      ]);
      setWorkflows(wfList);
      setStaff(staffList);
      setProjects(projectList);
    } catch (err: any) {
      await showAlert(err?.message || 'Failed to load workflows.', t('error'), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [currentUser.companyId]);

  const roleLabel = (role: ApprovalRole) => {
    const found = APPROVAL_ROLES.find((r) => r.value === role);
    return found ? (t(found.labelKey) || found.defaultLabel) : role;
  };

  const categoryLabel = (cat: WorkflowCategory) => {
    if (cat === 'employee') return t('employeeRequests') || 'Employee Requests';
    if (cat === 'material') return t('materialRequests') || 'Material Requests';
    return t('bothCategories') || 'Employee & Material';
  };

  const filteredWorkflows = useMemo(() => {
    if (categoryFilter === 'all') return workflows;
    return workflows.filter((w) => w.requestCategory === categoryFilter);
  }, [workflows, categoryFilter]);

  const getProjectsUsingWorkflow = (wf: ApprovalWorkflow): Project[] => {
    return projects.filter((p) => {
      const matchesEmp = (wf.requestCategory === 'employee' || wf.requestCategory === 'both') && p.employeeWorkflowId === wf.id;
      const matchesMat = (wf.requestCategory === 'material' || wf.requestCategory === 'both') && p.materialWorkflowId === wf.id;
      return matchesEmp || matchesMat;
    });
  };

  const openNewEditor = () => {
    setEditing({
      name: '',
      description: '',
      requestCategory: 'employee',
      isDefault: false,
      active: true,
      steps: [createBlankStep(1)],
    });
    setSelectedProjectIds([]);
  };

  const openEditEditor = (wf: ApprovalWorkflow) => {
    setEditing({
      ...wf,
      steps: wf.steps.map((s) => ({ ...s })),
    });
    setSelectedProjectIds(getProjectsUsingWorkflow(wf).map((p) => p.id));
  };

  const toggleProjectSelection = (projectId: string) => {
    setSelectedProjectIds((prev) =>
      prev.includes(projectId) ? prev.filter((id) => id !== projectId) : [...prev, projectId]
    );
  };

  const updateStep = (idx: number, patch: Partial<WorkflowStep>) => {
    if (!editing) return;
    const steps = [...(editing.steps || [])];
    steps[idx] = { ...steps[idx], ...patch };
    setEditing({ ...editing, steps });
  };

  const moveStep = (idx: number, dir: -1 | 1) => {
    if (!editing) return;
    const steps = [...(editing.steps || [])];
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= steps.length) return;
    const temp = steps[idx];
    steps[idx] = steps[targetIdx];
    steps[targetIdx] = temp;
    setEditing({
      ...editing,
      steps: steps.map((s, i) => ({ ...s, stepOrder: i + 1 })),
    });
  };

  const addStep = () => {
    if (!editing) return;
    const steps = [...(editing.steps || [])];
    if (steps.length >= MAX_WORKFLOW_STEPS) return;
    steps.push(createBlankStep(steps.length + 1));
    setEditing({ ...editing, steps });
  };

  const removeStep = (idx: number) => {
    if (!editing) return;
    const steps = [...(editing.steps || [])];
    if (steps.length <= 1) return;
    steps.splice(idx, 1);
    setEditing({
      ...editing,
      steps: steps.map((s, i) => ({ ...s, stepOrder: i + 1 })),
    });
  };

  const handleSaveWorkflow = async () => {
    if (!editing) return;
    const cleanName = (editing.name || '').trim();
    if (cleanName.length < 2) {
      await showAlert(t('workflowNameRequired') || 'Please enter a workflow name (at least 2 characters).', t('warning'), 'warning');
      return;
    }
    const steps = editing.steps || [];
    if (steps.some((s) => !(s.title || '').trim())) {
      await showAlert(t('workflowStepTitleRequired') || 'Every approval step must have a title.', t('warning'), 'warning');
      return;
    }

    setSaving(true);
    try {
      const savedId = await dataService.saveApprovalWorkflow(editing);
      await dataService.assignWorkflowToProjects(
        savedId,
        editing.requestCategory || 'both',
        selectedProjectIds
      );
      setEditing(null);
      await loadData();
    } catch (err: any) {
      await showAlert(err?.message || t('updateFailed'), t('error'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (wf: ApprovalWorkflow) => {
    try {
      await dataService.saveApprovalWorkflow({
        ...wf,
        active: !wf.active,
      });
      await loadData();
    } catch (err: any) {
      await showAlert(err?.message || t('updateFailed'), t('error'), 'error');
    }
  };

  const handleSetDefault = async (wf: ApprovalWorkflow) => {
    try {
      await dataService.saveApprovalWorkflow({
        ...wf,
        isDefault: true,
        active: true,
      });
      await loadData();
    } catch (err: any) {
      await showAlert(err?.message || t('updateFailed'), t('error'), 'error');
    }
  };

  const handleDelete = async (wf: ApprovalWorkflow) => {
    const confirmed = await showConfirm(
      `${t('confirmDeleteWorkflow') || 'Delete approval workflow'} "${wf.name}"?`,
      t('warning'),
      'warning'
    );
    if (!confirmed) return;
    try {
      await dataService.deleteApprovalWorkflow(wf.id);
      await loadData();
    } catch (err: any) {
      await showAlert(err?.message || 'Delete failed', t('error'), 'error');
    }
  };

  if (loading) {
    return (
      <div className="p-20 text-center">
        <div className="w-10 h-10 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
        <p className="text-slate-400 font-black text-xs uppercase tracking-widest">{t('loading')}</p>
      </div>
    );
  }

  return (
    <div className="w-full min-w-0 space-y-6 animate-fadeIn pb-20 text-start" dir={isRtl ? 'rtl' : 'ltr'}>
      {/* HEADER */}
      <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-4 min-w-0">
        <div className="text-start min-w-0 flex-1">
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">{t('workflowsTitle')}</h1>
          <p className="text-slate-500 text-sm mt-1">{t('workflowsSub')}</p>
        </div>
        <div className="flex items-center gap-2.5 flex-wrap w-full xl:w-auto min-w-0">
          <Link
            to="/requests"
            className="h-10 px-4 bg-white border border-slate-200 text-slate-700 rounded-xl font-bold text-sm hover:bg-slate-50 transition-all inline-flex items-center gap-2 whitespace-nowrap"
          >
            <i className="fa-solid fa-inbox"></i>
            <span>{t('navRequests')}</span>
          </Link>
          <button
            type="button"
            onClick={openNewEditor}
            className="h-10 px-5 bg-indigo-600 text-white rounded-xl font-bold text-sm hover:bg-indigo-700 transition-all inline-flex items-center gap-2 whitespace-nowrap shadow-sm"
          >
            <i className="fa-solid fa-plus"></i>
            <span>{t('newWorkflowBtn')}</span>
          </button>
        </div>
      </div>

      {/* CATEGORY TABS */}
      <div className="flex flex-wrap items-center gap-2">
        {(['all', 'employee', 'material', 'both'] as const).map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setCategoryFilter(cat)}
            className={`px-4 py-2 rounded-xl text-xs font-bold border transition-all whitespace-nowrap ${
              categoryFilter === cat
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {cat === 'all' ? t('all') : categoryLabel(cat)}
          </button>
        ))}
      </div>

      {/* WORKFLOW CARDS GRID */}
      {filteredWorkflows.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
            <i className="fa-solid fa-diagram-project text-lg"></i>
          </div>
          <p className="text-slate-800 font-bold">{t('noWorkflowsFound')}</p>
          <button
            type="button"
            onClick={openNewEditor}
            className="px-4 py-2 bg-indigo-600 text-white rounded-xl text-xs font-bold hover:bg-indigo-700 transition-all whitespace-nowrap"
          >
            {t('newWorkflowBtn')}
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {filteredWorkflows.map((wf) => (
            <div
              key={wf.id}
              className={`bg-white border rounded-2xl p-6 transition-all ${
                wf.active ? 'border-slate-200' : 'border-slate-200 bg-slate-50/70 opacity-80'
              }`}
            >
              <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                <div className="space-y-1 text-start">
                  <div className="flex items-center gap-2 flex-wrap">
                    {wf.active && (
                      <span className="status-dot-live w-2 h-2 text-emerald-500" aria-hidden="true"></span>
                    )}
                    <h2 className="text-lg font-black text-slate-900">{wf.name}</h2>
                    {wf.isDefault && (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 text-[11px] font-bold animate-badgeIn">
                        {t('defaultLabel')}
                      </span>
                    )}
                    {!wf.active && (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-200 text-slate-600 text-[11px] font-bold animate-badgeIn">
                        {t('inactiveLabel')}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 font-medium">
                    {categoryLabel(wf.requestCategory)} · {wf.steps.length} {t('approvalStepsCount')}
                    {wf.description ? ` · ${wf.description}` : ''}
                  </p>
                  {(() => {
                    const linked = getProjectsUsingWorkflow(wf);
                    return (
                      <p className="text-xs text-slate-500 font-medium flex items-center gap-1.5 flex-wrap pt-0.5">
                        <i className="fa-solid fa-building-shield text-indigo-500 text-[11px]"></i>
                        <span className="font-bold text-slate-600">{t('linkedProjectsLabel')}:</span>
                        {linked.length > 0 ? (
                          <span className="text-indigo-700 font-bold">
                            {linked.map((p) => p.name).join(' · ')}
                          </span>
                        ) : (
                          <span className="text-slate-400">{t('noProjectsLinked')}</span>
                        )}
                      </p>
                    );
                  })()}
                </div>

                <div className="flex items-center gap-2 flex-wrap min-w-0">
                  {!wf.isDefault && (
                    <button
                      type="button"
                      onClick={() => handleSetDefault(wf)}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:text-indigo-600 hover:border-indigo-200 text-xs font-bold transition-all whitespace-nowrap shrink-0"
                    >
                      {t('setAsDefault')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleToggleActive(wf)}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 text-xs font-bold transition-all whitespace-nowrap shrink-0"
                  >
                    {wf.active ? t('disableBtn') : t('enableBtn')}
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditEditor(wf)}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:text-indigo-600 hover:border-indigo-200 text-xs font-bold transition-all whitespace-nowrap shrink-0"
                  >
                    <i className="fa-solid fa-pen-to-square me-1"></i>
                    {t('edit')}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(wf)}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-rose-600 hover:bg-rose-50 hover:border-rose-200 text-xs font-bold transition-all whitespace-nowrap shrink-0"
                  >
                    <i className="fa-solid fa-trash-can"></i>
                  </button>
                </div>
              </div>

              {/* STEP PIPELINE VIEW */}
              <div className="mt-5 pt-4 border-t border-slate-100">
                <div className="flex items-center gap-2 flex-wrap">
                  {wf.steps.map((step, idx) => (
                    <React.Fragment key={step.id || idx}>
                      <div className="px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50/70 text-start">
                        <p className="text-[11px] font-bold text-slate-400 tabular-nums">
                          {t('stepLabel')} {idx + 1} · {roleLabel(step.requiredRole)}
                        </p>
                        <p className="text-xs font-bold text-slate-900 mt-0.5">{step.title}</p>
                        {step.specificUserName && (
                          <p className="text-[11px] text-indigo-600 font-medium mt-0.5">{step.specificUserName}</p>
                        )}
                      </div>
                      {idx < wf.steps.length - 1 && (
                        <i className={`fa-solid ${isRtl ? 'fa-arrow-left' : 'fa-arrow-right'} text-slate-300 text-xs shrink-0`}></i>
                      )}
                    </React.Fragment>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* WORKFLOW EDITOR MODAL */}
      {editing && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-[200] flex items-center justify-center p-4 no-print">
          <div
            className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[88vh] overflow-hidden flex flex-col"
            dir={isRtl ? 'rtl' : 'ltr'}
          >
            <div className="px-6 py-5 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div className="text-start">
                <h2 className="text-xl font-black text-slate-900">
                  {editing.id ? t('editWorkflowTitle') : t('newWorkflowBtn')}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">{t('workflowEditorSub')}</p>
              </div>
              <button type="button" onClick={() => setEditing(null)} className="text-slate-400 hover:text-slate-700">
                <i className="fa-solid fa-xmark text-xl"></i>
              </button>
            </div>

            <div className="p-6 space-y-6 overflow-y-auto flex-1">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1.5 text-start">{t('workflowNameLabel')}</label>
                  <input
                    type="text"
                    value={editing.name || ''}
                    onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                    placeholder={t('workflowNamePlaceholder')}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold focus:ring-2 focus:ring-indigo-500 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1.5 text-start">{t('appliesToCategory')}</label>
                  <select
                    value={editing.requestCategory || 'both'}
                    onChange={(e) => setEditing({ ...editing, requestCategory: e.target.value as WorkflowCategory })}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold focus:ring-2 focus:ring-indigo-500 outline-none"
                  >
                    <option value="employee">{t('employeeRequests')}</option>
                    <option value="material">{t('materialRequests')}</option>
                    <option value="both">{t('bothCategories')}</option>
                  </select>
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-bold text-slate-600 mb-1.5 text-start">{t('descriptionLabel')}</label>
                  <input
                    type="text"
                    value={editing.description || ''}
                    onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                    placeholder={t('workflowDescPlaceholder')}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium focus:ring-2 focus:ring-indigo-500 outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-6 py-1">
                <label className="inline-flex items-center gap-2 cursor-pointer text-sm font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={Boolean(editing.isDefault)}
                    onChange={(e) => setEditing({ ...editing, isDefault: e.target.checked })}
                    className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span>{t('makeDefaultForCategory')}</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer text-sm font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={editing.active !== false}
                    onChange={(e) => setEditing({ ...editing, active: e.target.checked })}
                    className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span>{t('workflowActiveToggle')}</span>
                </label>
              </div>

              {/* ASSIGN TO PROJECTS */}
              <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-2.5">
                <div className="text-start">
                  <p className="text-xs font-black text-slate-900">{t('assignWorkflowToProjectsLabel')}</p>
                  <p className="text-[11px] text-slate-500">{t('assignWorkflowToProjectsSub')}</p>
                </div>
                {projects.length === 0 ? (
                  <p className="text-xs text-slate-400 font-semibold py-1">{t('noProjectsAvailable')}</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 max-h-40 overflow-y-auto">
                    {projects.map((p) => {
                      const checked = selectedProjectIds.includes(p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => toggleProjectSelection(p.id)}
                          className={`px-3 py-2 rounded-xl border text-start text-xs font-bold flex items-center justify-between gap-2 transition-all ${
                            checked
                              ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                              : 'bg-white text-slate-700 border-slate-200 hover:border-indigo-300'
                          }`}
                        >
                          <span className="truncate">{p.name}</span>
                          <i className={`fa-solid ${checked ? 'fa-circle-check' : 'fa-circle text-slate-200'} shrink-0`}></i>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* ORDERED STEPS */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-2">
                  <h3 className="text-sm font-black text-slate-900">
                    {t('orderedApprovalSteps')} ({(editing.steps || []).length}/{MAX_WORKFLOW_STEPS})
                  </h3>
                  <button
                    type="button"
                    onClick={addStep}
                    disabled={(editing.steps || []).length >= MAX_WORKFLOW_STEPS}
                    className="px-3 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 hover:bg-indigo-100 text-xs font-bold transition-all disabled:opacity-40 whitespace-nowrap shrink-0"
                  >
                    <i className="fa-solid fa-plus me-1"></i>
                    {t('addStepBtn')}
                  </button>
                </div>

                <div className="space-y-3">
                  {(editing.steps || []).map((step, idx) => (
                    <div key={step.id || idx} className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-black text-indigo-600 tabular-nums">
                          {t('stepLabel')} #{idx + 1}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => moveStep(idx, -1)}
                            disabled={idx === 0}
                            className="w-7 h-7 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-30 text-xs inline-flex items-center justify-center"
                            title={t('moveUpLabel')}
                          >
                            <i className="fa-solid fa-arrow-up"></i>
                          </button>
                          <button
                            type="button"
                            onClick={() => moveStep(idx, 1)}
                            disabled={idx === (editing.steps || []).length - 1}
                            className="w-7 h-7 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-30 text-xs inline-flex items-center justify-center"
                            title={t('moveDownLabel')}
                          >
                            <i className="fa-solid fa-arrow-down"></i>
                          </button>
                          <button
                            type="button"
                            onClick={() => removeStep(idx)}
                            disabled={(editing.steps || []).length <= 1}
                            className="w-7 h-7 rounded-lg border border-slate-200 bg-white text-rose-600 hover:bg-rose-50 disabled:opacity-30 text-xs"
                            title={t('delete')}
                          >
                            <i className="fa-solid fa-trash-can"></i>
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-500 mb-1 text-start">{t('stepTitleLabel')}</label>
                          <input
                            type="text"
                            value={step.title}
                            onChange={(e) => updateStep(idx, { title: e.target.value })}
                            placeholder={t('stepTitlePlaceholder')}
                            className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-500 mb-1 text-start">{t('requiredRoleLabel')}</label>
                          <select
                            value={step.requiredRole}
                            onChange={(e) => updateStep(idx, { requiredRole: e.target.value as ApprovalRole })}
                            className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:ring-2 focus:ring-indigo-500"
                          >
                            {APPROVAL_ROLES.map((r) => (
                              <option key={r.value} value={r.value}>
                                {t(r.labelKey) || r.defaultLabel}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-500 mb-1 text-start">{t('specificApproverOptional')}</label>
                          <select
                            value={step.specificUserId || ''}
                            onChange={(e) => {
                              const uid = e.target.value;
                              const person = staff.find((u) => u.id === uid);
                              updateStep(idx, {
                                specificUserId: uid || undefined,
                                specificUserName: person ? person.name : undefined,
                              });
                            }}
                            className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:ring-2 focus:ring-indigo-500"
                          >
                            <option value="">{t('anyUserWithRole')}</option>
                            {staff.map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.name} ({u.department})
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-semibold text-slate-600">
                          <input
                            type="checkbox"
                            checked={step.allowAdminOverride}
                            onChange={(e) => updateStep(idx, { allowAdminOverride: e.target.checked })}
                            className="w-4 h-4 rounded border-slate-300 text-indigo-600"
                          />
                          <span>{t('allowAdminOverrideLabel')}</span>
                        </label>
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] font-bold text-slate-500">{t('slaHoursLabel')}</span>
                          <input
                            type="number"
                            min={1}
                            max={720}
                            value={step.slaHours ?? 24}
                            onChange={(e) => updateStep(idx, { slaHours: Number(e.target.value) || 24 })}
                            className="w-20 px-2.5 py-1 bg-white border border-slate-200 rounded-lg text-xs font-mono font-bold text-center outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-5 py-2.5 bg-white border border-slate-200 text-slate-700 rounded-xl font-bold text-xs hover:bg-slate-100 transition-all"
              >
                {t('cancel')}
              </button>
              <button
                type="button"
                onClick={handleSaveWorkflow}
                disabled={saving}
                className="px-6 py-2.5 bg-indigo-600 text-white rounded-xl font-bold text-xs hover:bg-indigo-700 transition-all disabled:opacity-50"
              >
                {saving ? t('loading') : t('save')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default WorkflowManagement;
