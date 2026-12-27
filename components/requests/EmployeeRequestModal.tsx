import React, { useMemo, useState } from 'react';
import {
  ApprovalWorkflow,
  EmployeeRequestType,
  Project,
  User,
} from '../../types';
import { useLanguage } from '../../utils/LanguageContext';
import { parseLocalDateYmd, resolveWorkflowForProject } from '../../utils/workflowEngine';
import { LeaveKindField } from './LeaveKindField';
import { hasWorkplaceFeatures } from '../../utils/companyAccess';
import { LETTER_KINDS } from '../../utils/letters';
import { LetterKindField } from '../workplace/Letters';
import {
  ApprovalPipelinePreview,
  BRAND_INPUT_CLS,
  BRAND_PRIMARY_BTN,
  BRAND_SECONDARY_BTN,
  FieldLabel,
  ModalShell,
} from './RequestDesignPrimitives';

export interface EmployeeRequestTypeOption {
  value: EmployeeRequestType;
  labelKey: string;
  fallback: string;
}

interface EmployeeRequestModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  user: User;
  selectableProjects: Project[];
  projects: Project[];
  workflows: ApprovalWorkflow[];
  activeEmpWorkflows: ApprovalWorkflow[];
  employeeTypes: EmployeeRequestTypeOption[];
  empProjectId: string;
  onProjectChange: (id: string) => void;
  empRequestDate: string;
  onRequestDateChange: (val: string) => void;
  empType: EmployeeRequestType;
  onTypeChange: (val: EmployeeRequestType) => void;
  empTitle: string;
  onTitleChange: (val: string) => void;
  empStartDate: string;
  onStartDateChange: (val: string) => void;
  empEndDate: string;
  onEndDateChange: (val: string) => void;
  empLeaveKind: string;
  onLeaveKindChange: (val: string) => void;
  empDescription: string;
  onDescriptionChange: (val: string) => void;
  submitting: boolean;
}

export const EmployeeRequestModal: React.FC<EmployeeRequestModalProps> = ({
  open,
  onClose,
  onSubmit,
  user,
  selectableProjects,
  projects,
  workflows,
  activeEmpWorkflows,
  employeeTypes,
  empProjectId,
  onProjectChange,
  empRequestDate,
  onRequestDateChange,
  empType,
  onTypeChange,
  empTitle,
  onTitleChange,
  empStartDate,
  onStartDateChange,
  empEndDate,
  onEndDateChange,
  empLeaveKind,
  onLeaveKindChange,
  empDescription,
  onDescriptionChange,
  submitting,
}) => {
  const { t, isRtl } = useLanguage();
  const [showOptional, setShowOptional] = useState(false);

  const resolvedProjectId =
    empProjectId || (selectableProjects.length === 1 ? selectableProjects[0].id : '');

  const resolvedWorkflow = useMemo(
    () => resolveWorkflowForProject('employee', resolvedProjectId, projects, workflows),
    [resolvedProjectId, projects, workflows]
  );

  const leaveDays = useMemo(() => {
    if (empType !== 'leave' || !empStartDate || !empEndDate || empEndDate < empStartDate) {
      return null;
    }
    const start = parseLocalDateYmd(empStartDate);
    const end = parseLocalDateYmd(empEndDate);
    return Math.floor((end.getTime() - start.getTime()) / 86400000) + 1;
  }, [empType, empStartDate, empEndDate]);

  const optionalVisible = showOptional || Boolean(empDescription.trim());

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      onSubmit={onSubmit}
      maxWidthClass="max-w-xl"
      ariaLabel={t('newEmployeeRequestBtn')}
      title={<h2 className="text-base sm:text-lg font-medium text-slate-900 leading-snug">{t('newEmployeeRequestBtn')}</h2>}
      footer={
        <div className="grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className={`h-10 sm:h-9 px-4 rounded-lg text-xs font-semibold ${BRAND_SECONDARY_BTN}`}
          >
            {t('cancel')}
          </button>
          <button
            type="submit"
            disabled={submitting || activeEmpWorkflows.length === 0 || selectableProjects.length === 0}
            className={`h-10 sm:h-9 px-5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 ${BRAND_PRIMARY_BTN}`}
          >
            {submitting && <i className="fa-solid fa-circle-notch fa-spin text-xs" aria-hidden="true" />}
            <span>{submitting ? t('loading') : t('submitRequestBtn')}</span>
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          {selectableProjects.length === 0 ? (
            <div className="sm:col-span-2 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 font-medium">
              {user.role === 'admin' ? t('noCompanyProjectsError') : t('noAssignedProjectsError')}
            </div>
          ) : selectableProjects.length === 1 ? (
            <div className="min-w-0">
              <FieldLabel required>{t('projectRequiredLabel')}</FieldLabel>
              <div className="h-11 sm:h-10 px-3 bg-slate-50 border border-slate-200 rounded-lg text-sm font-medium text-slate-800 flex items-center min-w-0">
                <span className="truncate">{selectableProjects[0].name}</span>
              </div>
            </div>
          ) : (
            <div className="min-w-0">
              <FieldLabel htmlFor="emp-project" required>
                {t('projectRequiredLabel')}
              </FieldLabel>
              <select
                id="emp-project"
                required
                value={empProjectId}
                onChange={(e) => onProjectChange(e.target.value)}
                className={`${BRAND_INPUT_CLS} h-11 sm:h-10 px-3 font-medium cursor-pointer min-w-0`}
              >
                {selectableProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="min-w-0">
            <FieldLabel htmlFor="emp-date" required>
              {t('requestDateLabel')}
            </FieldLabel>
            <input
              id="emp-date"
              type="date"
              required
              value={empRequestDate}
              onChange={(e) => onRequestDateChange(e.target.value)}
              className={`${BRAND_INPUT_CLS} h-11 sm:h-10 px-3 font-medium tabular-nums min-w-0`}
            />
          </div>
        </div>

        <div className="min-w-0">
          <FieldLabel htmlFor="emp-type" required>
            {t('requestTypeLabel')}
          </FieldLabel>
          <select
            id="emp-type"
            value={empType}
            onChange={(e) => onTypeChange(e.target.value as EmployeeRequestType)}
            className={`${BRAND_INPUT_CLS} h-11 sm:h-10 px-3 font-medium cursor-pointer min-w-0`}
          >
            {employeeTypes.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {t(opt.labelKey) || opt.fallback}
              </option>
            ))}
          </select>
        </div>

        {empType === 'letter_request' && hasWorkplaceFeatures(user.companyId) && (
          <LetterKindField
            value={empLeaveKind}
            onChange={(kind, title) => {
              onLeaveKindChange(kind);
              // Keep a title the person wrote themselves
              if (!empTitle.trim() || LETTER_KINDS.some((k) => k.en === empTitle || k.ar === empTitle)) onTitleChange(title);
            }}
          />
        )}

        <div className="min-w-0">
          <FieldLabel htmlFor="emp-title" required>
            {t('requestTitleLabel')}
          </FieldLabel>
          <input
            id="emp-title"
            type="text"
            required
            value={empTitle}
            onChange={(e) => onTitleChange(e.target.value)}
            placeholder={t('empTitlePlaceholder')}
            className={`${BRAND_INPUT_CLS} h-11 sm:h-10 px-3 font-medium`}
          />
        </div>

        {empType === 'leave' && (
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
            <LeaveKindField id="emp-leave-kind" value={empLeaveKind} onChange={onLeaveKindChange} />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="min-w-0">
                <FieldLabel htmlFor="emp-leave-start" required>
                  {t('fromDate')}
                </FieldLabel>
                <input
                  id="emp-leave-start"
                  type="date"
                  required
                  value={empStartDate}
                  onChange={(e) => onStartDateChange(e.target.value)}
                  className={`${BRAND_INPUT_CLS} h-10 sm:h-9 px-3 text-sm tabular-nums min-w-0`}
                />
              </div>
              <div className="min-w-0">
                <FieldLabel htmlFor="emp-leave-end" required>
                  {t('toDate')}
                </FieldLabel>
                <input
                  id="emp-leave-end"
                  type="date"
                  required
                  min={empStartDate || undefined}
                  value={empEndDate}
                  onChange={(e) => onEndDateChange(e.target.value)}
                  className={`${BRAND_INPUT_CLS} h-10 sm:h-9 px-3 text-sm tabular-nums min-w-0`}
                />
              </div>
            </div>
            {leaveDays !== null && (
              <p className="text-xs font-medium text-brand-accent-text tabular-nums">
                {leaveDays} {t('leaveDaysLabel')}
              </p>
            )}
          </div>
        )}

        {/* Collapsible Optional Notes */}
        <div className="pt-0.5">
          <button
            type="button"
            onClick={() => setShowOptional((v) => !v)}
            className="py-1 text-xs font-semibold text-slate-600 hover:text-brand inline-flex items-center gap-1.5 transition-colors"
          >
            <i
              className={`fa-solid fa-chevron-right text-2xs transition-transform ${
                optionalVisible ? 'rotate-90' : isRtl ? 'rotate-180' : ''
              }`}
              aria-hidden="true"
            />
            <span>{t('requestDetailsLabel')}</span>
          </button>

          {optionalVisible && (
            <div className="mt-2">
              <textarea
                id="emp-desc"
                rows={3}
                value={empDescription}
                onChange={(e) => onDescriptionChange(e.target.value)}
                placeholder={t('requestDetailsPlaceholder')}
                className={`${BRAND_INPUT_CLS} px-3 py-2.5 resize-y`}
              />
            </div>
          )}
        </div>

        {/* Unobtrusive Approval Preview */}
        <div className="pt-2 border-t border-slate-100">
          <ApprovalPipelinePreview
            workflow={resolvedWorkflow.workflow}
            source={resolvedWorkflow.source}
            managerName={user.managerName}
          />
        </div>
      </div>
    </ModalShell>
  );
};
