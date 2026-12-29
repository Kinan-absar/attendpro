import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { dataService } from '../services/dataService';
import {
  ApprovalRole,
  ApprovalWorkflow,
  Project,
  User,
  WorkflowCategory,
  WorkflowStep,
} from '../types';
import { useLanguage } from '../utils/LanguageContext';
import { useDialog } from '../utils/DialogContext';
import { hasWorkplaceFeatures } from '../utils/companyAccess';
import { isTablet } from '../utils/invite';
import { APPROVAL_ROLES, MAX_WORKFLOW_STEPS } from '../utils/workflowEngine';
import {
  BRAND_INPUT_CLS,
  BRAND_PRIMARY_BTN,
  BRAND_SECONDARY_BTN,
  EmptyStateCard,
  FieldLabel,
  getRoleDisplayLabel,
  ListLoadingSkeleton,
  ModalShell,
} from './requests/RequestDesignPrimitives';

interface Props {
  currentUser: User;
}

const createBlankStep = (order: number): WorkflowStep => ({
  id: `step-${Date.now()}-${order}-${Math.floor(Math.random() * 1000)}`,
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
  const [searchTerm, setSearchTerm] = useState('');
  const [saving, setSaving] = useState(false);

  // Simple Vertical Accordion Editor State
  const [editing, setEditing] = useState<Partial<ApprovalWorkflow> | null>(null);
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);
  const [expandedStepIdx, setExpandedStepIdx] = useState<number | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [projectSearch, setProjectSearch] = useState('');
  const [validationAttempted, setValidationAttempted] = useState(false);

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

  const roleLabel = (role: ApprovalRole) => getRoleDisplayLabel(role, t);

  const categoryLabel = (cat: WorkflowCategory) => {
    if (cat === 'employee') return t('employeeRequests') || 'Employee Requests';
    if (cat === 'material') return t('materialRequests') || 'Material Requests';
    return t('bothCategories') || 'Employee & Material';
  };

  const getProjectsUsingWorkflow = (wf: ApprovalWorkflow): Project[] =>
    projects.filter((p) => {
      const matchesEmp =
        (wf.requestCategory === 'employee' || wf.requestCategory === 'both') &&
        p.employeeWorkflowId === wf.id;
      const matchesMat =
        (wf.requestCategory === 'material' || wf.requestCategory === 'both') &&
        p.materialWorkflowId === wf.id;
      return matchesEmp || matchesMat;
    });

  const filteredWorkflows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return workflows.filter((wf) => {
      if (categoryFilter !== 'all' && wf.requestCategory !== categoryFilter) return false;
      if (!q) return true;
      const linkedNames = getProjectsUsingWorkflow(wf).map((p) => p.name.toLowerCase());
      const stepMatches = (wf.steps || []).some(
        (s) =>
          (s.title || '').toLowerCase().includes(q) ||
          roleLabel(s.requiredRole).toLowerCase().includes(q) ||
          (s.specificUserName || '').toLowerCase().includes(q)
      );
      return (
        wf.name.toLowerCase().includes(q) ||
        (wf.description || '').toLowerCase().includes(q) ||
        categoryLabel(wf.requestCategory).toLowerCase().includes(q) ||
        linkedNames.some((n) => n.includes(q)) ||
        stepMatches
      );
    });
  }, [workflows, categoryFilter, searchTerm, projects, t]);

  const filteredProjects = useMemo(() => {
    const q = projectSearch.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter((p) => p.name.toLowerCase().includes(q));
  }, [projects, projectSearch]);

  const showPurchasing =
    hasWorkplaceFeatures(currentUser.companyId) && Boolean(editing) && editing?.requestCategory !== 'employee';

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
    setExpandedStepIdx(0);
    setShowAdvanced(false);
    setProjectSearch('');
    setValidationAttempted(false);
  };

  const openEditEditor = (wf: ApprovalWorkflow, initialExpandedIdx: number | null = null) => {
    const clonedSteps = wf.steps.map((s) => ({ ...s }));
    const linkedIds = getProjectsUsingWorkflow(wf).map((p) => p.id);
    setEditing({
      ...wf,
      steps: clonedSteps,
    });
    setSelectedProjectIds(linkedIds);
    setExpandedStepIdx(initialExpandedIdx);
    setShowAdvanced(false);
    setProjectSearch('');
    setValidationAttempted(false);
  };

  const openDuplicateEditor = (wf: ApprovalWorkflow) => {
    const clonedSteps = wf.steps.map((s, idx) => ({
      ...s,
      id: `step-${Date.now()}-${idx + 1}-${Math.floor(Math.random() * 1000)}`,
      stepOrder: idx + 1,
    }));
    setEditing({
      name: `${wf.name} (${t('copySuffix')})`,
      description: wf.description || '',
      requestCategory: wf.requestCategory,
      isDefault: false,
      active: true,
      steps: clonedSteps,
    });
    setSelectedProjectIds([]);
    setExpandedStepIdx(null);
    setShowAdvanced(false);
    setProjectSearch('');
    setValidationAttempted(false);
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
    if (expandedStepIdx === idx) setExpandedStepIdx(targetIdx);
    else if (expandedStepIdx === targetIdx) setExpandedStepIdx(idx);
  };

  const addStep = () => {
    if (!editing) return;
    const steps = [...(editing.steps || [])];
    if (steps.length >= MAX_WORKFLOW_STEPS) return;
    steps.push(createBlankStep(steps.length + 1));
    setEditing({
      ...editing,
      steps: steps.map((s, i) => ({ ...s, stepOrder: i + 1 })),
    });
    setExpandedStepIdx(steps.length - 1);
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
    if (expandedStepIdx === idx) {
      setExpandedStepIdx(null);
    } else if (expandedStepIdx !== null && expandedStepIdx > idx) {
      setExpandedStepIdx(expandedStepIdx - 1);
    }
  };

  const handleSaveWorkflow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setValidationAttempted(true);

    const cleanName = (editing.name || '').trim();
    if (cleanName.length < 2) {
      await showAlert(
        t('workflowNameRequired') || 'Please enter a workflow name (at least 2 characters).',
        t('warning'),
        'warning'
      );
      return;
    }
    const steps = editing.steps || [];
    const firstMissingIdx = steps.findIndex((s) => !(s.title || '').trim());
    if (firstMissingIdx >= 0) {
      setExpandedStepIdx(firstMissingIdx);
      await showAlert(
        t('workflowStepTitleRequired') || 'Every approval step must have a title.',
        t('warning'),
        'warning'
      );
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
      setExpandedStepIdx(null);
      setValidationAttempted(false);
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

  const nameMissing = editing ? (editing.name || '').trim().length < 2 : false;

  if (loading) {
    return (
      <div className="w-full min-w-0 pb-20" dir={isRtl ? 'rtl' : 'ltr'}>
        <ListLoadingSkeleton rows={4} />
      </div>
    );
  }

  return (
    <div className="w-full min-w-0 space-y-5 animate-fadeIn pb-20 text-start" dir={isRtl ? 'rtl' : 'ltr'}>
      {/* COMPACT HEADER */}
      <header className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 min-w-0">
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
            <Link to="/requests" className="hover:text-brand transition-colors">
              {t('navRequests')}
            </Link>
            <i
              className={`fa-solid fa-chevron-right text-2xs text-slate-300 ${isRtl ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
            <span className="text-slate-700">{t('workflowsTitle')}</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-medium text-brand tracking-tight">
            {t('workflowsTitle')}
          </h1>
        </div>

        <button
          type="button"
          onClick={openNewEditor}
          className={`h-9 px-4 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${BRAND_PRIMARY_BTN}`}
        >
          <i className="fa-solid fa-plus text-2xs" aria-hidden="true" />
          <span>{t('newWorkflowBtn')}</span>
        </button>
      </header>

      {/* SIMPLE SEARCH & CATEGORY FILTER */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
          <div className="relative flex-1 max-w-md min-w-0">
            <i
              className="fa-solid fa-magnifying-glass absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={t('workflowSearchPlaceholder')}
              className={`${BRAND_INPUT_CLS} h-9 ps-8 pe-3 text-xs`}
            />
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as 'all' | WorkflowCategory)}
            aria-label={t('appliesToCategory')}
            className={`${BRAND_INPUT_CLS} h-9 px-3 text-xs font-medium sm:w-48 cursor-pointer`}
          >
            <option value="all">{t('all')}</option>
            <option value="employee">{t('employeeRequests')}</option>
            <option value="material">{t('materialRequests')}</option>
            <option value="both">{t('bothCategories')}</option>
          </select>
        </div>

        {/* CLEAN WORKFLOW LIST */}
        {filteredWorkflows.length === 0 ? (
          <EmptyStateCard
            icon="fa-diagram-project"
            title={t('noWorkflowsFound')}
            action={
              (searchTerm || categoryFilter !== 'all') ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearchTerm('');
                    setCategoryFilter('all');
                  }}
                  className={`h-9 px-4 rounded-lg text-xs font-semibold ${BRAND_SECONDARY_BTN}`}
                >
                  {t('resetFiltersBtn')}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={openNewEditor}
                  className={`h-9 px-4 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${BRAND_PRIMARY_BTN}`}
                >
                  <i className="fa-solid fa-plus text-2xs" aria-hidden="true" />
                  <span>{t('newWorkflowBtn')}</span>
                </button>
              )
            }
          />
        ) : (
          <ul className="divide-y divide-slate-100">
            {filteredWorkflows.map((wf) => {
              const linked = getProjectsUsingWorkflow(wf);
              const orderedSteps = [...(wf.steps || [])].sort((a, b) => a.stepOrder - b.stepOrder);

              return (
                <li
                  key={wf.id}
                  className={`p-4 sm:px-5 transition-colors hover:bg-slate-50/70 ${
                    wf.active ? '' : 'opacity-70 bg-slate-50/40'
                  }`}
                >
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h2 className="text-sm font-medium text-slate-900">{wf.name}</h2>
                        <span
                          className={`text-2xs font-semibold px-2 py-0.5 rounded-md border whitespace-nowrap ${
                            wf.active
                              ? 'bg-emerald-50 border-emerald-200/80 text-emerald-700'
                              : 'bg-slate-100 border-slate-200 text-slate-500'
                          }`}
                        >
                          {wf.active ? t('workflowStatusActive') : t('inactiveLabel')}
                        </span>
                        {wf.isDefault && (
                          <span className="text-2xs font-semibold px-2 py-0.5 rounded-md bg-brand-soft border border-brand/15 text-brand whitespace-nowrap">
                            {t('defaultLabel')}
                          </span>
                        )}
                      </div>

                      <p className="text-xs text-slate-500 flex items-center gap-1.5 flex-wrap">
                        <span className="font-medium text-slate-700">{categoryLabel(wf.requestCategory)}</span>
                        <span className="text-slate-300">·</span>
                        <span className="tabular-nums">
                          {orderedSteps.length} {t('approvalStepsCount')}
                        </span>
                        {linked.length > 0 && (
                          <>
                            <span className="text-slate-300">·</span>
                            <span className="tabular-nums">
                              {linked.length} {t('workflowProjectsCountLabel')}
                            </span>
                          </>
                        )}
                      </p>

                      {/* Concise inline step summary */}
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600 pt-0.5">
                        {orderedSteps.map((step, idx) => (
                          <React.Fragment key={step.id || idx}>
                            {idx > 0 && (
                              <i
                                className={`fa-solid fa-arrow-right text-2xs text-slate-300 ${isRtl ? 'rotate-180' : ''}`}
                                aria-hidden="true"
                              />
                            )}
                            <button
                              type="button"
                              onClick={() => openEditEditor(wf, idx)}
                              className="hover:text-brand hover:underline transition-colors"
                            >
                              {roleLabel(step.requiredRole)}
                              {step.specificUserName ? ` (${step.specificUserName})` : ''}
                            </button>
                          </React.Fragment>
                        ))}
                      </div>
                    </div>

                    {/* Compact Actions */}
                    <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditEditor(wf, null)}
                        className={`h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap ${BRAND_PRIMARY_BTN}`}
                      >
                        <i className="fa-solid fa-pen text-2xs" aria-hidden="true" />
                        <span>{t('edit')}</span>
                      </button>
                      {!wf.isDefault && (
                        <button
                          type="button"
                          onClick={() => handleSetDefault(wf)}
                          className={`h-8 px-2.5 rounded-lg text-xs font-semibold whitespace-nowrap ${BRAND_SECONDARY_BTN}`}
                        >
                          {t('setAsDefault')}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openDuplicateEditor(wf)}
                        title={t('duplicateBtn')}
                        aria-label={t('duplicateBtn')}
                        className={`h-8 w-8 rounded-lg inline-flex items-center justify-center ${BRAND_SECONDARY_BTN}`}
                      >
                        <i className="fa-regular fa-copy text-2xs" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleActive(wf)}
                        className={`h-8 px-2.5 rounded-lg text-xs font-semibold whitespace-nowrap ${BRAND_SECONDARY_BTN}`}
                      >
                        {wf.active ? t('disableBtn') : t('enableBtn')}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(wf)}
                        title={t('delete')}
                        aria-label={t('delete')}
                        className="h-8 w-8 rounded-lg border border-slate-200 bg-white text-slate-400 hover:text-rose-600 hover:bg-rose-50 hover:border-rose-200 inline-flex items-center justify-center transition-colors shrink-0"
                      >
                        <i className="fa-solid fa-trash-can text-2xs" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* CLEAN VERTICAL ACCORDION WORKFLOW EDITOR (NO CANVAS) */}
      <ModalShell
        open={Boolean(editing)}
        onClose={() => {
          setEditing(null);
          setExpandedStepIdx(null);
        }}
        onSubmit={handleSaveWorkflow}
        maxWidthClass="max-w-2xl"
        ariaLabel={editing?.id ? t('editWorkflowTitle') : t('newWorkflowBtn')}
        title={
          <h2 className="text-base font-medium text-slate-900">
            {editing?.id ? t('editWorkflowTitle') : t('newWorkflowBtn')}
          </h2>
        }
        footer={
          <div className="flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={() => {
                setEditing(null);
                setExpandedStepIdx(null);
              }}
              className={`h-9 px-4 rounded-lg text-xs font-semibold ${BRAND_SECONDARY_BTN}`}
            >
              {t('cancel')}
            </button>
            <button
              type="submit"
              disabled={saving}
              className={`h-9 px-5 rounded-lg text-xs font-semibold inline-flex items-center gap-2 disabled:opacity-50 ${BRAND_PRIMARY_BTN}`}
            >
              {saving && <i className="fa-solid fa-circle-notch fa-spin text-xs" aria-hidden="true" />}
              <span>{saving ? t('loading') : t('save')}</span>
            </button>
          </div>
        }
      >
        {editing && (
          <div className="space-y-5">
            {/* BASIC WORKFLOW FIELDS */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <FieldLabel htmlFor="wf-name" required>
                  {t('workflowNameLabel')}
                </FieldLabel>
                <input
                  id="wf-name"
                  type="text"
                  value={editing.name || ''}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  placeholder={t('workflowNamePlaceholder')}
                  className={`${BRAND_INPUT_CLS} h-10 px-3 font-medium ${
                    validationAttempted && nameMissing ? 'border-rose-400' : ''
                  }`}
                />
              </div>

              <div>
                <FieldLabel htmlFor="wf-category" required>
                  {t('appliesToCategory')}
                </FieldLabel>
                <select
                  id="wf-category"
                  value={editing.requestCategory || 'both'}
                  onChange={(e) =>
                    setEditing({ ...editing, requestCategory: e.target.value as WorkflowCategory })
                  }
                  className={`${BRAND_INPUT_CLS} h-10 px-3 font-medium cursor-pointer`}
                >
                  <option value="employee">{t('employeeRequests')}</option>
                  <option value="material">{t('materialRequests')}</option>
                  <option value="both">{t('bothCategories')}</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <FieldLabel htmlFor="wf-desc">{t('descriptionLabel')}</FieldLabel>
                <input
                  id="wf-desc"
                  type="text"
                  value={editing.description || ''}
                  onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                  placeholder={t('workflowDescPlaceholder')}
                  className={`${BRAND_INPUT_CLS} h-9 px-3 text-xs`}
                />
              </div>
            </div>

            {/* VERTICAL APPROVAL STEPS LIST (ONLY ONE EXPANDED AT A TIME) */}
            <div className="space-y-2.5 pt-2 border-t border-slate-100">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-medium text-slate-800">
                  {t('approvalStepsCount')} ({(editing.steps || []).length}/{MAX_WORKFLOW_STEPS})
                </h3>
              </div>

              <ol className="space-y-2">
                {(editing.steps || []).map((step, idx) => {
                  const isExpanded = expandedStepIdx === idx;
                  const titleMissing = validationAttempted && !(step.title || '').trim();
                  const total = (editing.steps || []).length;

                  return (
                    <li
                      key={step.id || idx}
                      className={`border rounded-xl overflow-hidden transition-colors ${
                        titleMissing
                          ? 'border-rose-300 bg-rose-50/20'
                          : isExpanded
                            ? 'border-brand/40 bg-white shadow-sm'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      {/* COLLAPSED SUMMARY ROW */}
                      <div className="flex items-center gap-2.5 px-3.5 py-2.5">
                        <button
                          type="button"
                          onClick={() => setExpandedStepIdx(isExpanded ? null : idx)}
                          className="flex items-center gap-3 min-w-0 flex-1 text-start"
                        >
                          <span
                            className={`w-6 h-6 rounded-full text-2xs font-medium inline-flex items-center justify-center shrink-0 tabular-nums ${
                              isExpanded ? 'bg-brand text-white' : 'bg-slate-100 text-brand'
                            }`}
                          >
                            {idx + 1}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-medium text-slate-900 truncate">
                              {(step.title || '').trim() || (
                                <span className="text-slate-400 font-normal italic">
                                  {t('stepTitlePlaceholder')}
                                </span>
                              )}
                            </p>
                            <p className="text-2xs text-slate-500 truncate">
                              {roleLabel(step.requiredRole)}
                              {step.specificUserName ? ` · ${step.specificUserName}` : ''}
                              {showPurchasing && step.handlesPurchasing ? ` · ${t('handlesPurchasingShort')}` : ''}
                            </p>
                          </div>
                        </button>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveStep(idx, -1)}
                            title={t('moveUpLabel')}
                            aria-label={t('moveUpLabel')}
                            className="w-7 h-7 rounded-md text-slate-400 hover:text-brand hover:bg-slate-100 disabled:opacity-25 inline-flex items-center justify-center"
                          >
                            <i className="fa-solid fa-arrow-up text-2xs" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === total - 1}
                            onClick={() => moveStep(idx, 1)}
                            title={t('moveDownLabel')}
                            aria-label={t('moveDownLabel')}
                            className="w-7 h-7 rounded-md text-slate-400 hover:text-brand hover:bg-slate-100 disabled:opacity-25 inline-flex items-center justify-center"
                          >
                            <i className="fa-solid fa-arrow-down text-2xs" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            disabled={total <= 1}
                            onClick={() => removeStep(idx)}
                            title={t('delete')}
                            aria-label={t('delete')}
                            className="w-7 h-7 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-25 inline-flex items-center justify-center"
                          >
                            <i className="fa-solid fa-trash-can text-2xs" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setExpandedStepIdx(isExpanded ? null : idx)}
                            aria-expanded={isExpanded}
                            aria-label={isExpanded ? t('closeBtn') : t('edit')}
                            className="w-7 h-7 rounded-md text-slate-400 hover:text-brand hover:bg-slate-100 inline-flex items-center justify-center"
                          >
                            <i
                              className={`fa-solid fa-chevron-down text-2xs transition-transform ${
                                isExpanded ? 'rotate-180' : ''
                              }`}
                              aria-hidden="true"
                            />
                          </button>
                        </div>
                      </div>

                      {/* EXPANDED STEP SETTINGS (INLINE) */}
                      {isExpanded && (
                        <div className="px-4 py-3.5 border-t border-slate-100 bg-slate-50/50 space-y-3 animate-fadeIn">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <FieldLabel htmlFor={`step-title-${idx}`} required>
                                {t('stepTitleLabel')}
                              </FieldLabel>
                              <input
                                id={`step-title-${idx}`}
                                type="text"
                                value={step.title}
                                onChange={(e) => updateStep(idx, { title: e.target.value })}
                                placeholder={t('stepTitlePlaceholder')}
                                className={`${BRAND_INPUT_CLS} h-9 px-3 text-xs font-medium ${
                                  titleMissing ? 'border-rose-400' : ''
                                }`}
                              />
                            </div>

                            <div>
                              <FieldLabel htmlFor={`step-role-${idx}`} required>
                                {t('requiredRoleLabel')}
                              </FieldLabel>
                              <select
                                id={`step-role-${idx}`}
                                value={step.requiredRole}
                                onChange={(e) =>
                                  updateStep(idx, { requiredRole: e.target.value as ApprovalRole })
                                }
                                className={`${BRAND_INPUT_CLS} h-9 px-3 text-xs font-medium cursor-pointer`}
                              >
                                {APPROVAL_ROLES.map((r) => (
                                  <option key={r.value} value={r.value}>
                                    {t(r.labelKey) || r.defaultLabel}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div>
                              <FieldLabel htmlFor={`step-user-${idx}`}>
                                {t('specificApproverOptional')}
                              </FieldLabel>
                              <select
                                id={`step-user-${idx}`}
                                value={step.specificUserId || ''}
                                onChange={(e) => {
                                  const uid = e.target.value;
                                  const person = staff.find((u) => u.id === uid);
                                  updateStep(idx, {
                                    specificUserId: uid || undefined,
                                    specificUserName: person ? person.name : undefined,
                                  });
                                }}
                                className={`${BRAND_INPUT_CLS} h-9 px-3 text-xs font-medium cursor-pointer`}
                              >
                                <option value="">{t('anyUserWithRole')}</option>
                                {staff.filter((u) => !isTablet(u)).map((u) => (
                                  <option key={u.id} value={u.id}>
                                    {u.name} ({u.department})
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div>
                              <FieldLabel htmlFor={`step-sla-${idx}`} hint="1–720 h">
                                {t('slaHoursLabel')}
                              </FieldLabel>
                              <input
                                id={`step-sla-${idx}`}
                                type="number"
                                min={1}
                                max={720}
                                value={step.slaHours ?? 24}
                                onChange={(e) =>
                                  updateStep(idx, {
                                    slaHours: Math.max(1, Math.min(720, Number(e.target.value) || 24)),
                                  })
                                }
                                className={`${BRAND_INPUT_CLS} h-9 px-3 text-xs font-mono tabular-nums`}
                              />
                            </div>
                          </div>

                          <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-700 pt-1">
                            <input
                              type="checkbox"
                              checked={Boolean(step.allowAdminOverride)}
                              onChange={(e) =>
                                updateStep(idx, { allowAdminOverride: e.target.checked })
                              }
                              className="w-4 h-4 rounded border-slate-300 accent-brand"
                            />
                            <span>{t('allowAdminOverrideLabel')}</span>
                          </label>

                          {showPurchasing && (
                            <label className="flex items-start gap-2 cursor-pointer text-xs text-slate-700">
                              <input
                                type="checkbox"
                                checked={Boolean(step.handlesPurchasing)}
                                onChange={(e) => updateStep(idx, { handlesPurchasing: e.target.checked })}
                                className="w-4 h-4 mt-0.5 shrink-0 rounded border-slate-300 accent-brand"
                              />
                              <span>
                                {t('handlesPurchasingLabel')}
                                <span className="block text-2xs text-slate-500 mt-0.5">{t('handlesPurchasingHint')}</span>
                              </span>
                            </label>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>

              <button
                type="button"
                disabled={(editing.steps || []).length >= MAX_WORKFLOW_STEPS}
                onClick={addStep}
                className="w-full h-9 rounded-lg border border-dashed border-slate-300 text-slate-600 hover:text-brand hover:border-brand disabled:opacity-40 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                <i className="fa-solid fa-plus text-2xs" aria-hidden="true" />
                <span>{t('addStepBtn')}</span>
              </button>
            </div>

            {/* ADVANCED SETTINGS (COLLAPSED BY DEFAULT) */}
            <div className="pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                className="text-xs font-semibold text-slate-600 hover:text-brand inline-flex items-center gap-1.5 transition-colors"
              >
                <i
                  className={`fa-solid fa-chevron-right text-2xs transition-transform ${
                    showAdvanced ? 'rotate-90' : ''
                  }`}
                  aria-hidden="true"
                />
                <span>{t('workflowAdvancedSection')}</span>
                {selectedProjectIds.length > 0 && (
                  <span className="text-2xs text-brand-accent-text tabular-nums">
                    ({selectedProjectIds.length} {t('workflowProjectsCountLabel')})
                  </span>
                )}
              </button>

              {showAdvanced && (
                <div className="mt-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-3.5 animate-fadeIn">
                  <div className="flex flex-wrap gap-x-6 gap-y-2">
                    <label className="flex items-center gap-2 cursor-pointer text-xs font-medium text-slate-700">
                      <input
                        type="checkbox"
                        checked={editing.active !== false}
                        onChange={(e) => setEditing({ ...editing, active: e.target.checked })}
                        className="w-4 h-4 rounded border-slate-300 accent-brand"
                      />
                      <span>{t('workflowActiveToggle')}</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer text-xs font-medium text-slate-700">
                      <input
                        type="checkbox"
                        checked={Boolean(editing.isDefault)}
                        onChange={(e) => setEditing({ ...editing, isDefault: e.target.checked })}
                        className="w-4 h-4 rounded border-slate-300 accent-brand"
                      />
                      <span>{t('makeDefaultForCategory')}</span>
                    </label>
                  </div>

                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-slate-800">
                      {t('assignWorkflowToProjectsLabel')}
                    </p>
                    {projects.length === 0 ? (
                      <p className="text-xs text-slate-400">{t('noProjectsAvailable')}</p>
                    ) : (
                      <div className="space-y-2">
                        {projects.length > 5 && (
                          <input
                            type="text"
                            value={projectSearch}
                            onChange={(e) => setProjectSearch(e.target.value)}
                            placeholder={t('searchProjectsPlaceholder')}
                            className={`${BRAND_INPUT_CLS} h-8 px-2.5 text-xs`}
                          />
                        )}
                        <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">
                          {filteredProjects.map((p) => {
                            const checked = selectedProjectIds.includes(p.id);
                            return (
                              <button
                                key={p.id}
                                type="button"
                                onClick={() => toggleProjectSelection(p.id)}
                                className={`h-8 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                                  checked
                                    ? 'bg-brand text-white border-brand'
                                    : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                                }`}
                              >
                                <span>{p.name}</span>
                                {checked && <i className="fa-solid fa-check text-2xs text-brand-accent-light" aria-hidden="true" />}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </ModalShell>
    </div>
  );
};

export default WorkflowManagement;
