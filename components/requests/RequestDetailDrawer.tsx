import React from 'react';
import { RequestJourney } from './RouteMotion';
import {
  EmployeeRequest,
  EmployeeRequestType,
  MaterialRequest,
  MaterialRequestItem,
  RequestAttachment,
  User,
} from '../../types';
import { useLanguage } from '../../utils/LanguageContext';
import {
  canUserActOnRequest,
  canUserCorrectReturnedRequest,
  canViewMaterialProcurementDetails,
  EXPANDED_MATERIAL_UNITS,
  getMaterialQuotationStatus,
  getMinMaterialDeliveryDate,
  MAX_MATERIAL_ATTACHMENTS,
  MAX_MATERIAL_ITEMS,
  MAX_MATERIAL_QUOTATIONS,
  parseLocalDateYmd,
} from '../../utils/workflowEngine';
import { formatFileSizeKb } from '../../utils/fileAttachmentHelper';
import {
  ApprovalTimeline,
  BRAND_INPUT_CLS,
  BRAND_PRIMARY_BTN,
  BRAND_SECONDARY_BTN,
  FieldLabel,
  getRoleDisplayLabel,
  PriorityLabel,
  SlideOverDrawer,
  StatusIndicator,
} from './RequestDesignPrimitives';
import { EmployeeRequestTypeOption } from './EmployeeRequestModal';
import { LetterOfRequest } from '../workplace/Letters';
import { LeaveKindField } from './LeaveKindField';
import { hasWorkplaceFeatures } from '../../utils/companyAccess';
import { leaveKindLabel } from '../../utils/workday';

type UnifiedRequest = EmployeeRequest | MaterialRequest;

type EditableAttachment = Pick<
  RequestAttachment,
  'id' | 'name' | 'mimeType' | 'sizeBytes' | 'dataUrl' | 'uploadedByUid' | 'uploadedByName' | 'uploadedAt'
>;

interface RequestDetailDrawerProps {
  request: UnifiedRequest | null;
  user: User;
  isPurchaseRep: boolean;
  employeeTypes: EmployeeRequestTypeOption[];
  getRequestDisplayDate: (req: UnifiedRequest) => string;
  getRequestTypeLabel: (req: UnifiedRequest) => string;
  unitLabel: (unit: string) => string;
  renderQuotationBadge: (req: MaterialRequest) => React.ReactNode;
  onClose: () => void;
  onPrint: (req: UnifiedRequest) => void;
  onPreviewFile: (title: string, fileName: string, mimeType: string, dataUrl: string) => void;

  // Approver actions
  decisionNote: string;
  onDecisionNoteChange: (val: string) => void;
  acting: boolean;
  onRequestDecision: (type: 'approve' | 'return' | 'reject') => void;

  // Return-for-correction edit & resubmit state
  resubmitting: boolean;
  resubmissionNote: string;
  onResubmissionNoteChange: (val: string) => void;
  onResubmit: (e: React.FormEvent) => void;
  editEmpType: EmployeeRequestType;
  onEditEmpTypeChange: (val: EmployeeRequestType) => void;
  editEmpTitle: string;
  onEditEmpTitleChange: (val: string) => void;
  editEmpDescription: string;
  onEditEmpDescriptionChange: (val: string) => void;
  editEmpRequestDate: string;
  onEditEmpRequestDateChange: (val: string) => void;
  editEmpStartDate: string;
  onEditEmpStartDateChange: (val: string) => void;
  editEmpEndDate: string;
  onEditEmpEndDateChange: (val: string) => void;
  editEmpLeaveKind: string;
  onEditEmpLeaveKindChange: (val: string) => void;
  editMatTitle: string;
  onEditMatTitleChange: (val: string) => void;
  editMatDescription: string;
  onEditMatDescriptionChange: (val: string) => void;
  editMatRequestDate: string;
  onEditMatRequestDateChange: (val: string) => void;
  editMatDeliveryDate: string;
  onEditMatDeliveryDateChange: (val: string) => void;
  editMatDeliveryLocation: string;
  onEditMatDeliveryLocationChange: (val: string) => void;
  editMatItems: MaterialRequestItem[];
  onUpdateEditMatItem: (idx: number, patch: Partial<MaterialRequestItem>) => void;
  onAddEditMatItem: () => void;
  onRemoveEditMatItem: (idx: number) => void;
  editMatAttachments: EditableAttachment[];
  onEditMatAttachmentsSelected: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onRemoveEditMatAttachment: (id: string) => void;

  // Quotations / Single Source / Invoice
  quotationVendorName: string;
  onQuotationVendorNameChange: (val: string) => void;
  quotationNotes: string;
  onQuotationNotesChange: (val: string) => void;
  uploadingQuotation: boolean;
  onUploadQuotationFile: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onDeleteQuotation: (id: string) => void;
  singleSourceReason: string;
  onSingleSourceReasonChange: (val: string) => void;
  togglingSingleSource: boolean;
  onToggleSingleSource: (enable: boolean) => void;
  uploadingInvoice: boolean;
  onUploadInvoiceFile: (e: React.ChangeEvent<HTMLInputElement>) => void;
}

export const RequestDetailDrawer: React.FC<RequestDetailDrawerProps> = ({
  request,
  user,
  isPurchaseRep,
  employeeTypes,
  getRequestDisplayDate,
  getRequestTypeLabel,
  unitLabel,
  renderQuotationBadge,
  onClose,
  onPrint,
  onPreviewFile,
  decisionNote,
  onDecisionNoteChange,
  acting,
  onRequestDecision,
  resubmitting,
  resubmissionNote,
  onResubmissionNoteChange,
  onResubmit,
  editEmpType,
  onEditEmpTypeChange,
  editEmpTitle,
  onEditEmpTitleChange,
  editEmpDescription,
  onEditEmpDescriptionChange,
  editEmpRequestDate,
  onEditEmpRequestDateChange,
  editEmpStartDate,
  onEditEmpStartDateChange,
  editEmpEndDate,
  onEditEmpEndDateChange,
  editEmpLeaveKind,
  onEditEmpLeaveKindChange,
  editMatTitle,
  onEditMatTitleChange,
  editMatDescription,
  onEditMatDescriptionChange,
  editMatRequestDate,
  onEditMatRequestDateChange,
  editMatDeliveryDate,
  onEditMatDeliveryDateChange,
  editMatDeliveryLocation,
  onEditMatDeliveryLocationChange,
  editMatItems,
  onUpdateEditMatItem,
  onAddEditMatItem,
  onRemoveEditMatItem,
  editMatAttachments,
  onEditMatAttachmentsSelected,
  onRemoveEditMatAttachment,
  quotationVendorName,
  onQuotationVendorNameChange,
  quotationNotes,
  onQuotationNotesChange,
  uploadingQuotation,
  onUploadQuotationFile,
  onDeleteQuotation,
  singleSourceReason,
  onSingleSourceReasonChange,
  togglingSingleSource,
  onToggleSingleSource,
  uploadingInvoice,
  onUploadInvoiceFile,
}) => {
  const { t, isRtl } = useLanguage();

  if (!request) return null;

  const canAct = canUserActOnRequest(request, user);
  const canCorrect = canUserCorrectReturnedRequest(request, user);
  const isMaterial = request.category === 'material';
  const canViewProcurement = isMaterial && canViewMaterialProcurementDetails(request, user);
  const currentStep =
    request.currentStepIndex >= 0 && request.currentStepIndex < request.steps.length
      ? request.steps[request.currentStepIndex]
      : null;
  const nextStep =
    request.currentStepIndex >= 0 && request.currentStepIndex + 1 < request.steps.length
      ? request.steps[request.currentStepIndex + 1]
      : null;

  return (
    <SlideOverDrawer
      open={Boolean(request)}
      onClose={onClose}
      widthClass="max-w-3xl"
      ariaLabel={request.title}
      title={
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-mono text-xs font-semibold text-slate-500 tabular-nums" dir="ltr">
              #{request.requestCode}
            </span>
            <StatusIndicator status={request.status} />
            {canViewProcurement && renderQuotationBadge(request)}
            <PriorityLabel priority={request.priority} />
          </div>
          <h2 className="text-lg sm:text-xl font-medium text-slate-900 leading-snug">
            {request.title}
          </h2>
        </div>
      }
      subtitle={
        <p className="text-xs text-slate-500 flex items-center gap-1.5 flex-wrap">
          <span className="font-medium text-slate-700">{request.requesterName}</span>
          {request.workflowName && (
            <>
              <span className="text-slate-300">·</span>
              <span>{request.workflowName}</span>
            </>
          )}
        </p>
      }
      headerActions={
        request.status === 'approved' ? (
          <button
            type="button"
            onClick={() => onPrint(request)}
            className={`h-9 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${BRAND_SECONDARY_BTN}`}
          >
            <i className="fa-solid fa-print text-2xs" aria-hidden="true" />
            <span className="hidden sm:inline">{t('printFormBtn')}</span>
          </button>
        ) : undefined
      }
      footer={
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="text-xs text-slate-500 hidden sm:block">
            {currentStep && (request.status === 'pending' || request.status === 'returned') ? (
              <span>
                {t('currentStepLabel')}:{' '}
                <strong className="text-slate-800">{currentStep.title}</strong>
                {nextStep && (
                  <>
                    {' '}
                    · {t('nextStepLabel')}: <span className="text-slate-600">{nextStep.title}</span>
                  </>
                )}
              </span>
            ) : (
              <span className="font-mono tabular-nums" dir="ltr">
                {getRequestDisplayDate(request)}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 ms-auto">
            {request.status === 'approved' && (
              <button
                type="button"
                onClick={() => onPrint(request)}
                className={`h-9 px-4 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${BRAND_PRIMARY_BTN}`}
              >
                <i className="fa-solid fa-print text-2xs" aria-hidden="true" />
                <span>{t('printFormBtn')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className={`h-9 px-4 rounded-lg text-xs font-semibold ${BRAND_SECONDARY_BTN}`}
            >
              {t('closeBtn')}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-6">
        <RequestJourney key={request.id} request={request} />
        {/* METADATA GRID */}
        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-3.5 p-4 rounded-xl bg-slate-50/70 border border-slate-200/80 text-xs">
          <div>
            <dt className="text-2xs font-medium text-slate-400">{t('requesterLabel')}</dt>
            <dd className="font-semibold text-slate-900 mt-0.5">{request.requesterName}</dd>
          </div>
          <div>
            <dt className="text-2xs font-medium text-slate-400">{t('department')}</dt>
            <dd className="font-semibold text-slate-900 mt-0.5">
              {request.requesterDepartment || '—'}
            </dd>
          </div>
          <div>
            <dt className="text-2xs font-medium text-slate-400">{t('requestDateLabel')}</dt>
            <dd className="font-semibold text-slate-900 mt-0.5 font-mono tabular-nums" dir="ltr">
              {getRequestDisplayDate(request)}
            </dd>
          </div>
          <div>
            <dt className="text-2xs font-medium text-slate-400">{t('projectSite')}</dt>
            <dd className="font-semibold text-slate-900 mt-0.5">{request.projectName || '—'}</dd>
          </div>

          {!isMaterial && (
            <div>
              <dt className="text-2xs font-medium text-slate-400">{t('requestTypeLabel')}</dt>
              <dd className="font-semibold text-slate-900 mt-0.5">
                {getRequestTypeLabel(request)}
              </dd>
            </div>
          )}

          {!isMaterial && (request.startDate || request.endDate) && (
            <div className="col-span-2">
              <dt className="text-2xs font-medium text-slate-400">{t('period')}</dt>
              <dd className="font-semibold text-slate-900 mt-0.5 font-mono tabular-nums" dir="ltr">
                {request.startDate || '—'} → {request.endDate || '—'}
              </dd>
              {request.requestType === 'leave' && hasWorkplaceFeatures(request.companyId) && (
                <dd className={`mt-1 font-semibold ${request.leaveCategory ? 'text-slate-900' : 'text-amber-800'}`}>
                  {request.leaveCategory
                    ? leaveKindLabel(request.leaveCategory, isRtl)
                    : isRtl ? 'لم يُحدد النوع، وستُحتسب مدفوعة' : 'No kind chosen, so it counts as paid'}
                </dd>
              )}
            </div>
          )}

          {!isMaterial && typeof request.amount === 'number' && (
            <div>
              <dt className="text-2xs font-medium text-slate-400">{t('amountOptionalLabel')}</dt>
              <dd className="font-medium text-slate-900 mt-0.5 font-mono tabular-nums" dir="ltr">
                {request.amount.toFixed(2)} {request.currency || 'SAR'}
              </dd>
            </div>
          )}

          {isMaterial && (
            <>
              <div>
                <dt className="text-2xs font-medium text-slate-400">{t('deliveryDateLabel')}</dt>
                <dd className="font-semibold text-slate-900 mt-0.5 font-mono tabular-nums" dir="ltr">
                  {request.neededByDate || '—'}
                </dd>
              </div>
              {request.deliveryLocation && (
                <div className="col-span-2 sm:col-span-3">
                  <dt className="text-2xs font-medium text-slate-400">
                    {t('deliveryLocationLabel')}
                  </dt>
                  <dd className="font-semibold text-slate-900 mt-0.5">
                    {request.deliveryLocation}
                  </dd>
                </div>
              )}
            </>
          )}
        </dl>

        {request.category === 'employee' && request.requestType === 'letter_request' && hasWorkplaceFeatures(request.companyId) && (
          <LetterOfRequest key={`letter-${request.id}`} request={request} user={user} />
        )}

        {/* RETURNED FOR CORRECTION BANNER */}
        {request.status === 'returned' && (
          <div className="p-4 rounded-xl bg-amber-50/90 border border-amber-200 space-y-1.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-900">
                <i className="fa-solid fa-rotate-left" aria-hidden="true" />
                <span>{t('correctionBannerTitle')}</span>
              </span>
              {request.returnedByName && (
                <span className="text-xs font-medium text-amber-800">
                  · {request.returnedByName}
                </span>
              )}
              {request.currentStepTitle && (
                <span className="text-2xs font-semibold px-2 py-0.5 rounded-md bg-amber-100 text-amber-900">
                  {request.currentStepTitle}
                </span>
              )}
            </div>
            {request.returnReason && (
              <p className="text-xs text-amber-950 leading-relaxed whitespace-pre-wrap">
                {request.returnReason}
              </p>
            )}
          </div>
        )}

        {/* REJECTION REASON BANNER */}
        {request.status === 'rejected' && request.rejectionReason && (
          <div className="p-4 rounded-xl bg-rose-50/90 border border-rose-200 space-y-1">
            <p className="text-xs font-medium text-rose-900 flex items-center gap-1.5">
              <i className="fa-solid fa-circle-xmark" aria-hidden="true" />
              <span>{t('rejectionReasonLabel')}</span>
            </p>
            <p className="text-xs text-rose-900 leading-relaxed whitespace-pre-wrap">
              {request.rejectionReason}
            </p>
          </div>
        )}

        {/* LAST CORRECTION NOTE */}
        {request.status === 'pending' && request.resubmissionNote && (
          <div className="p-3.5 rounded-xl bg-sky-50 border border-sky-200 space-y-1">
            <p className="text-2xs font-medium text-sky-900 flex items-center gap-1.5">
              <i className="fa-solid fa-reply" aria-hidden="true" />
              <span>{t('lastCorrectionNoteLabel')}</span>
            </p>
            <p className="text-xs text-sky-950 leading-relaxed whitespace-pre-wrap">
              {request.resubmissionNote}
            </p>
          </div>
        )}

        {/* APPROVER ACTION BAR (Prominent when waiting on current user) */}
        {canAct && (
          <div className="p-4 rounded-xl border border-brand/25 bg-slate-50/70 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <h3 className="text-xs font-medium text-brand">
                  {t('approverDecisionLabel')}
                  {request.currentStepTitle ? ` — ${request.currentStepTitle}` : ''}
                </h3>
                {request.currentStepRole && (
                  <p className="text-2xs text-slate-500 mt-0.5">
                    {getRoleDisplayLabel(request.currentStepRole, t)}
                  </p>
                )}
              </div>
              <span className="inline-flex items-center gap-1.5 text-2xs font-semibold text-brand-accent-text">
                <span className="status-dot-live w-1.5 h-1.5 text-brand-accent" aria-hidden="true" />
                {t('actionRequiredBadge')}
              </span>
            </div>

            <textarea
              rows={2}
              value={decisionNote}
              onChange={(e) => onDecisionNoteChange(e.target.value)}
              placeholder={t('decisionNotePlaceholder')}
              className={`${BRAND_INPUT_CLS} px-3 py-2 text-xs resize-none`}
            />

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                disabled={acting}
                onClick={() => onRequestDecision('approve')}
                className="h-9 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
              >
                <i className="fa-solid fa-check text-2xs" aria-hidden="true" />
                <span>{t('approveStepBtn')}</span>
              </button>
              <button
                type="button"
                disabled={acting}
                onClick={() => onRequestDecision('return')}
                className="h-9 px-4 rounded-lg bg-white border border-amber-300 text-amber-800 hover:bg-amber-50 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
              >
                <i className="fa-solid fa-rotate-left text-2xs" aria-hidden="true" />
                <span>{t('returnForCorrectionBtn')}</span>
              </button>
              <button
                type="button"
                disabled={acting}
                onClick={() => onRequestDecision('reject')}
                className="h-9 px-4 rounded-lg bg-white border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
              >
                <i className="fa-solid fa-xmark text-2xs" aria-hidden="true" />
                <span>{t('rejectRequestBtn')}</span>
              </button>
            </div>
          </div>
        )}

        {/* REQUESTER CORRECTION & RESUBMIT FORM */}
        {canCorrect && (
          <form
            onSubmit={onResubmit}
            className="p-4 sm:p-5 rounded-xl bg-white border border-amber-300 space-y-4"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap pb-3 border-b border-amber-100">
              <h3 className="text-sm font-medium text-slate-900 flex items-center gap-2">
                <i className="fa-solid fa-pen-to-square text-amber-600" aria-hidden="true" />
                <span>{t('editAndResubmitTitle')}</span>
              </h3>
              {request.currentStepTitle && (
                <span className="text-2xs font-semibold px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800">
                  {request.currentStepTitle}
                </span>
              )}
            </div>

            {!isMaterial ? (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <FieldLabel>{t('requestTypeLabel')}</FieldLabel>
                    <select
                      value={editEmpType}
                      onChange={(e) => onEditEmpTypeChange(e.target.value as EmployeeRequestType)}
                      className={`${BRAND_INPUT_CLS} h-9 px-3 text-xs font-medium`}
                    >
                      {employeeTypes.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {t(opt.labelKey) || opt.fallback}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <FieldLabel required>{t('requestDateLabel')}</FieldLabel>
                    <input
                      type="date"
                      required
                      value={editEmpRequestDate}
                      onChange={(e) => onEditEmpRequestDateChange(e.target.value)}
                      className={`${BRAND_INPUT_CLS} h-9 px-3 text-xs tabular-nums`}
                    />
                  </div>
                </div>
                <div>
                  <FieldLabel required>{t('requestTitleLabel')}</FieldLabel>
                  <input
                    type="text"
                    required
                    value={editEmpTitle}
                    onChange={(e) => onEditEmpTitleChange(e.target.value)}
                    className={`${BRAND_INPUT_CLS} h-9 px-3 text-sm font-medium`}
                  />
                </div>
                {editEmpType === 'leave' && (
                  <LeaveKindField id="edit-leave-kind" value={editEmpLeaveKind} onChange={onEditEmpLeaveKindChange} />
                )}
                {editEmpType === 'leave' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <FieldLabel required>{t('fromDate')}</FieldLabel>
                      <input
                        type="date"
                        required
                        value={editEmpStartDate}
                        onChange={(e) => onEditEmpStartDateChange(e.target.value)}
                        className={`${BRAND_INPUT_CLS} h-9 px-3 text-xs tabular-nums`}
                      />
                    </div>
                    <div>
                      <FieldLabel required>{t('toDate')}</FieldLabel>
                      <input
                        type="date"
                        required
                        min={editEmpStartDate || undefined}
                        value={editEmpEndDate}
                        onChange={(e) => onEditEmpEndDateChange(e.target.value)}
                        className={`${BRAND_INPUT_CLS} h-9 px-3 text-xs tabular-nums`}
                      />
                    </div>
                  </div>
                )}
                <div>
                  <FieldLabel>{t('requestDetailsLabel')}</FieldLabel>
                  <textarea
                    rows={3}
                    value={editEmpDescription}
                    onChange={(e) => onEditEmpDescriptionChange(e.target.value)}
                    className={`${BRAND_INPUT_CLS} px-3 py-2 text-xs`}
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <FieldLabel required>{t('requestDateLabel')}</FieldLabel>
                    <input
                      type="date"
                      required
                      value={editMatRequestDate}
                      onChange={(e) => onEditMatRequestDateChange(e.target.value)}
                      className={`${BRAND_INPUT_CLS} h-9 px-3 text-xs tabular-nums`}
                    />
                  </div>
                  <div>
                    <FieldLabel required>{t('deliveryDateLabel')}</FieldLabel>
                    <input
                      type="date"
                      required
                      min={getMinMaterialDeliveryDate(parseLocalDateYmd(editMatRequestDate))}
                      value={editMatDeliveryDate}
                      onChange={(e) => onEditMatDeliveryDateChange(e.target.value)}
                      className={`${BRAND_INPUT_CLS} h-9 px-3 text-xs tabular-nums`}
                    />
                  </div>
                  <div>
                    <FieldLabel>{t('deliveryLocationLabel')}</FieldLabel>
                    <input
                      type="text"
                      value={editMatDeliveryLocation}
                      onChange={(e) => onEditMatDeliveryLocationChange(e.target.value)}
                      placeholder={t('deliveryLocationPlaceholder')}
                      className={`${BRAND_INPUT_CLS} h-9 px-3 text-xs`}
                    />
                  </div>
                </div>
                <div>
                  <FieldLabel required>{t('requestTitleLabel')}</FieldLabel>
                  <input
                    type="text"
                    required
                    value={editMatTitle}
                    onChange={(e) => onEditMatTitleChange(e.target.value)}
                    className={`${BRAND_INPUT_CLS} h-9 px-3 text-sm font-medium`}
                  />
                </div>
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800">
                      {t('materialItemsTitle')} ({editMatItems.length})
                    </span>
                    <button
                      type="button"
                      disabled={editMatItems.length >= MAX_MATERIAL_ITEMS}
                      onClick={onAddEditMatItem}
                      className={`h-8 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-40 ${BRAND_SECONDARY_BTN}`}
                    >
                      <i className="fa-solid fa-plus text-2xs" aria-hidden="true" />
                      <span>{t('addLineItemBtn')}</span>
                    </button>
                  </div>
                  <div className="space-y-2">
                    {editMatItems.map((item, idx) => (
                      <div
                        key={item.id || idx}
                        className="p-2.5 rounded-lg border border-slate-200 bg-slate-50/60 grid grid-cols-1 sm:grid-cols-12 gap-2 items-center"
                      >
                        <div className="sm:col-span-6">
                          <input
                            type="text"
                            value={item.name}
                            onChange={(e) => onUpdateEditMatItem(idx, { name: e.target.value })}
                            placeholder={t('itemNamePlaceholder')}
                            className={`${BRAND_INPUT_CLS} h-9 px-2.5 text-xs`}
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <input
                            type="number"
                            min={1}
                            step="any"
                            value={item.quantity === 0 ? '' : item.quantity}
                            onBlur={(e) => {
                              const val = Number(e.target.value);
                              if (!Number.isFinite(val) || val <= 0) {
                                onUpdateEditMatItem(idx, { quantity: 1 });
                              }
                            }}
                            onChange={(e) => {
                              const raw = e.target.value;
                              onUpdateEditMatItem(idx, { quantity: raw === '' ? 0 : Number(raw) });
                            }}
                            className={`${BRAND_INPUT_CLS} h-9 px-2 text-xs font-mono text-center tabular-nums`}
                          />
                        </div>
                        <div className="sm:col-span-3">
                          <select
                            value={item.unit}
                            onChange={(e) => onUpdateEditMatItem(idx, { unit: e.target.value })}
                            className={`${BRAND_INPUT_CLS} h-9 px-2 text-xs`}
                          >
                            {EXPANDED_MATERIAL_UNITS.map((u) => (
                              <option key={u.value} value={u.value}>
                                {t(u.labelKey) || u.fallback}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="sm:col-span-1 flex justify-end">
                          <button
                            type="button"
                            disabled={editMatItems.length <= 1}
                            onClick={() => onRemoveEditMatItem(idx)}
                            className="h-9 w-9 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-25 text-xs inline-flex items-center justify-center"
                            title={t('delete')}
                          >
                            <i className="fa-solid fa-trash-can" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Editable Material Attachments */}
                <div className="space-y-2 p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-xs font-semibold text-slate-700">
                      {t('requesterAttachmentsLabel')}
                    </span>
                    <label
                      className={`h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                        editMatAttachments.length >= MAX_MATERIAL_ATTACHMENTS
                          ? 'bg-slate-200 text-slate-400 pointer-events-none'
                          : BRAND_SECONDARY_BTN
                      }`}
                    >
                      <i className="fa-solid fa-paperclip text-2xs" aria-hidden="true" />
                      <span>{t('uploadAttachmentBtn')}</span>
                      <input
                        type="file"
                        multiple
                        accept="image/*,.pdf,application/pdf"
                        onChange={onEditMatAttachmentsSelected}
                        disabled={editMatAttachments.length >= MAX_MATERIAL_ATTACHMENTS}
                        className="hidden"
                      />
                    </label>
                  </div>
                  {editMatAttachments.length > 0 && (
                    <div className="space-y-1">
                      {editMatAttachments.map((att) => (
                        <div
                          key={att.id}
                          className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-md px-2.5 py-1.5"
                        >
                          <span className="text-xs font-medium text-slate-800 truncate">
                            {att.name}
                          </span>
                          <button
                            type="button"
                            onClick={() => onRemoveEditMatAttachment(att.id)}
                            className="text-slate-400 hover:text-rose-600 text-xs shrink-0"
                            title={t('delete')}
                          >
                            <i className="fa-solid fa-trash-can" aria-hidden="true" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <FieldLabel>{t('requestDetailsLabel')}</FieldLabel>
                  <textarea
                    rows={2}
                    value={editMatDescription}
                    onChange={(e) => onEditMatDescriptionChange(e.target.value)}
                    className={`${BRAND_INPUT_CLS} px-3 py-2 text-xs`}
                  />
                </div>
              </div>
            )}

            <div>
              <FieldLabel>{t('resubmissionNoteLabel')}</FieldLabel>
              <input
                type="text"
                value={resubmissionNote}
                onChange={(e) => onResubmissionNoteChange(e.target.value)}
                placeholder={t('resubmissionNotePlaceholder')}
                className={`${BRAND_INPUT_CLS} h-9 px-3 text-xs`}
              />
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={resubmitting}
                className={`h-10 px-5 rounded-lg text-xs font-semibold inline-flex items-center gap-2 disabled:opacity-50 ${BRAND_PRIMARY_BTN}`}
              >
                <i className="fa-solid fa-paper-plane text-2xs" aria-hidden="true" />
                <span>
                  {resubmitting
                    ? t('loading')
                    : `${t('resubmitToApproverBtn')}${
                        request.currentStepTitle ? ` (${request.currentStepTitle})` : ''
                      }`}
                </span>
              </button>
            </div>
          </form>
        )}

        {/* DESCRIPTION */}
        {!canCorrect && request.description && (
          <section className="space-y-1.5">
            <h3 className="text-xs font-medium text-slate-900 ">
              {t('requestDetailsLabel')}
            </h3>
            <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">
              {request.description}
            </p>
          </section>
        )}

        {/* MATERIAL ITEMS TABLE */}
        {!canCorrect &&
          isMaterial &&
          (() => {
            const hasAnySku = request.items.some((it) => Boolean(it.sku?.trim()));
            const hasAnyCosts =
              request.totalEstimatedCost > 0 ||
              request.items.some((it) => Number(it.estimatedUnitCost || 0) > 0);
            return (
              <section className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-medium text-slate-900 ">
                    {t('materialItemsTitle')}
                  </h3>
                  <span className="text-2xs font-semibold text-slate-500 tabular-nums">
                    {request.items.length} {t('itemsCountLabel')}
                  </span>
                </div>

                {/* Mobile Cards */}
                <div className="sm:hidden divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden bg-white">
                  {request.items.map((it, idx) => {
                    const rowTotal = (Number(it.quantity) || 0) * (Number(it.estimatedUnitCost) || 0);
                    return (
                      <div key={it.id} className="p-3.5 space-y-1">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold text-slate-900 leading-snug">
                              <span className="text-slate-400 font-mono me-1.5 tabular-nums">
                                {idx + 1}.
                              </span>
                              {it.name}
                            </p>
                            {hasAnySku && it.sku && (
                              <p className="text-2xs font-mono text-slate-500 mt-0.5">{it.sku}</p>
                            )}
                          </div>
                          <span className="text-xs font-mono font-semibold text-slate-800 whitespace-nowrap shrink-0 tabular-nums">
                            {it.quantity} {unitLabel(it.unit)}
                          </span>
                        </div>
                        {hasAnyCosts && (
                          <p className="text-2xs font-mono text-slate-500 tabular-nums">
                            {t('unitCostShort')}: {(it.estimatedUnitCost || 0).toFixed(2)} ·{' '}
                            {t('subtotalLabel')}: {rowTotal.toFixed(2)}
                          </p>
                        )}
                      </div>
                    );
                  })}
                  {hasAnyCosts && (
                    <div className="px-3.5 py-2.5 bg-slate-50 flex items-center justify-between text-xs font-medium text-slate-900">
                      <span>{t('estimatedTotalLabel')}</span>
                      <span className="font-mono tabular-nums" dir="ltr">
                        {request.totalEstimatedCost.toFixed(2)} {request.currency || 'SAR'}
                      </span>
                    </div>
                  )}
                </div>

                {/* Desktop Table */}
                <div className="hidden sm:block border border-slate-200 rounded-xl overflow-hidden bg-white">
                  <div className="overflow-x-auto">
                    <table className="w-full text-start border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-2xs font-semibold text-slate-500">
                          <th className="w-10 px-3 py-2.5 text-center">{t('rowNumberShort')}</th>
                          <th className="px-4 py-2.5 text-start">{t('itemLabel')}</th>
                          {hasAnySku && (
                            <th className="px-4 py-2.5 text-start">{t('skuLabel')}</th>
                          )}
                          <th className="px-4 py-2.5 text-end">{t('qtyLabel')}</th>
                          {hasAnyCosts && (
                            <>
                              <th className="px-4 py-2.5 text-end">{t('unitCostShort')}</th>
                              <th className="px-4 py-2.5 text-end">{t('subtotalLabel')}</th>
                            </>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {request.items.map((it, idx) => {
                          const rowTotal =
                            (Number(it.quantity) || 0) * (Number(it.estimatedUnitCost) || 0);
                          return (
                            <tr key={it.id} className="hover:bg-slate-50/60">
                              <td className="px-3 py-2.5 text-center text-2xs font-mono text-slate-400 tabular-nums">
                                {idx + 1}
                              </td>
                              <td className="px-4 py-2.5 text-xs font-semibold text-slate-900">
                                {it.name}
                              </td>
                              {hasAnySku && (
                                <td className="px-4 py-2.5 text-xs font-mono text-slate-500">
                                  {it.sku || '—'}
                                </td>
                              )}
                              <td className="px-4 py-2.5 text-xs font-mono font-semibold text-slate-800 text-end tabular-nums whitespace-nowrap">
                                {it.quantity} {unitLabel(it.unit)}
                              </td>
                              {hasAnyCosts && (
                                <>
                                  <td className="px-4 py-2.5 text-xs font-mono text-slate-600 text-end tabular-nums">
                                    {(it.estimatedUnitCost || 0).toFixed(2)}
                                  </td>
                                  <td className="px-4 py-2.5 text-xs font-mono font-semibold text-slate-900 text-end tabular-nums">
                                    {rowTotal.toFixed(2)}
                                  </td>
                                </>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                      {hasAnyCosts && (
                        <tfoot>
                          <tr className="bg-slate-50 border-t border-slate-200">
                            <td
                              colSpan={hasAnySku ? 5 : 4}
                              className="px-4 py-2.5 text-xs font-medium text-slate-700 text-end"
                            >
                              {t('estimatedTotalLabel')}
                            </td>
                            <td
                              className="px-4 py-2.5 text-xs font-mono font-medium text-slate-900 text-end tabular-nums whitespace-nowrap"
                              dir="ltr"
                            >
                              {request.totalEstimatedCost.toFixed(2)} {request.currency || 'SAR'}
                            </td>
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  </div>
                </div>
              </section>
            );
          })()}

        {/* REQUESTER ATTACHMENTS */}
        {isMaterial && (
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-medium text-slate-900 ">
                {t('requesterAttachmentsTitle')}
              </h3>
              <span className="text-2xs font-semibold text-slate-500 tabular-nums">
                {(request.attachments || []).length}
              </span>
            </div>
            {!request.attachments || request.attachments.length === 0 ? (
              <p className="text-xs text-slate-400">{t('noAttachmentsLabel')}</p>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl bg-white overflow-hidden">
                {request.attachments.map((att) => (
                  <div
                    key={att.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 hover:bg-slate-50/70"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <i
                        className={`fa-solid ${
                          att.mimeType.startsWith('image/')
                            ? 'fa-file-image text-brand'
                            : 'fa-file-pdf text-rose-500'
                        } text-sm shrink-0`}
                        aria-hidden="true"
                      />
                      <span className="text-xs font-medium text-slate-800 truncate">{att.name}</span>
                      <span className="text-2xs text-slate-400 shrink-0 tabular-nums">
                        {formatFileSizeKb(att.sizeBytes)}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          onPreviewFile(
                            t('requesterAttachmentsTitle'),
                            att.name,
                            att.mimeType,
                            att.dataUrl
                          )
                        }
                        className="text-xs font-semibold text-brand hover:underline"
                      >
                        {t('previewBtn')}
                      </button>
                      <a
                        href={att.dataUrl}
                        download={att.name}
                        className="text-xs font-semibold text-slate-600 hover:underline"
                      >
                        {t('downloadBtn')}
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* QUOTATIONS & SINGLE SOURCE (PERMISSION-GATED) */}
        {isMaterial &&
          canViewProcurement &&
          (() => {
            const qStatus = getMaterialQuotationStatus(request);
            const quotations = Array.isArray(request.quotations) ? request.quotations : [];
            const isMutableStage = request.status === 'pending' || request.status === 'approved';
            return (
              <section className="p-4 rounded-xl bg-slate-50/70 border border-slate-200 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-xs font-medium text-slate-900 ">
                      {t('quotationsSectionTitle')}
                    </h3>
                    {renderQuotationBadge(request)}
                  </div>
                  <span className="text-xs font-semibold text-slate-600 tabular-nums">
                    {quotations.length} / {qStatus.required}
                  </span>
                </div>

                {user.role === 'admin' && isMutableStage && (
                  <div className="p-3 rounded-lg bg-white border border-slate-200 space-y-2">
                    {qStatus.isSingleSource ? (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs text-slate-800">
                          <span className="font-semibold">{t('singleSourceApprovedBy')}: </span>
                          <span>{request.singleSourceByName || user.name}</span>
                          {request.singleSourceReason && (
                            <span className="block text-slate-500 mt-0.5">
                              "{request.singleSourceReason}"
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={togglingSingleSource}
                          onClick={() => onToggleSingleSource(false)}
                          className={`h-8 px-3 rounded-lg text-xs font-semibold disabled:opacity-50 ${BRAND_SECONDARY_BTN}`}
                        >
                          {t('removeSingleSourceBtn')}
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                        <input
                          type="text"
                          value={singleSourceReason}
                          onChange={(e) => onSingleSourceReasonChange(e.target.value)}
                          placeholder={t('singleSourceReasonPlaceholder')}
                          className={`${BRAND_INPUT_CLS} flex-1 h-9 px-3 text-xs`}
                        />
                        <button
                          type="button"
                          disabled={togglingSingleSource}
                          onClick={() => onToggleSingleSource(true)}
                          className={`h-9 px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap disabled:opacity-50 ${BRAND_PRIMARY_BTN}`}
                        >
                          <i className="fa-solid fa-star me-1.5 text-2xs text-brand-accent-light" aria-hidden="true" />
                          {t('markSingleSourceBtn')}
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {user.role !== 'admin' && qStatus.isSingleSource && (
                  <div className="p-3 rounded-lg bg-brand-soft border border-brand/20 text-xs text-brand">
                    <span className="font-semibold">{t('singleSourceApprovedBy')}: </span>
                    <span>{request.singleSourceByName || 'Admin'}</span>
                    {request.singleSourceReason && (
                      <span className="block text-slate-600 mt-0.5">
                        "{request.singleSourceReason}"
                      </span>
                    )}
                  </div>
                )}

                {quotations.length === 0 ? (
                  <p className="text-xs text-slate-500">{t('noQuotationsYet')}</p>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg bg-white overflow-hidden">
                    {quotations.map((quo, idx) => (
                      <div
                        key={quo.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-2xs font-mono font-medium text-brand tabular-nums">
                              #{idx + 1}
                            </span>
                            <span className="text-xs font-semibold text-slate-900 truncate">
                              {quo.vendorName || quo.fileName}
                            </span>
                            {quo.vendorName && (
                              <span className="text-2xs text-slate-500 truncate">
                                ({quo.fileName})
                              </span>
                            )}
                            <span className="text-2xs text-slate-400 tabular-nums">
                              {formatFileSizeKb(quo.sizeBytes)}
                            </span>
                          </div>
                          <p className="text-2xs text-slate-500">
                            {quo.uploadedByName} · {new Date(quo.uploadedAt).toLocaleString()}
                            {quo.notes ? ` · "${quo.notes}"` : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              onPreviewFile(
                                `${t('quotationsProgressLabel')} #${idx + 1}`,
                                quo.fileName,
                                quo.mimeType,
                                quo.dataUrl
                              )
                            }
                            className="text-xs font-semibold text-brand hover:underline"
                          >
                            {t('previewBtn')}
                          </button>
                          <a
                            href={quo.dataUrl}
                            download={quo.fileName}
                            className="text-xs font-semibold text-slate-600 hover:underline"
                          >
                            {t('downloadBtn')}
                          </a>
                          {isPurchaseRep && isMutableStage && (
                            <button
                              type="button"
                              disabled={uploadingQuotation}
                              onClick={() => onDeleteQuotation(quo.id)}
                              className="text-slate-400 hover:text-rose-600 text-xs disabled:opacity-40"
                              title={t('delete')}
                            >
                              <i className="fa-solid fa-trash-can" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {isMutableStage && isPurchaseRep && quotations.length < MAX_MATERIAL_QUOTATIONS && (
                  <div className="p-3 rounded-lg bg-white border border-slate-200 space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={quotationVendorName}
                        onChange={(e) => onQuotationVendorNameChange(e.target.value)}
                        placeholder={t('vendorNamePlaceholder')}
                        className={`${BRAND_INPUT_CLS} h-9 px-3 text-xs`}
                      />
                      <input
                        type="text"
                        value={quotationNotes}
                        onChange={(e) => onQuotationNotesChange(e.target.value)}
                        placeholder={t('quotationNotesPlaceholder')}
                        className={`${BRAND_INPUT_CLS} h-9 px-3 text-xs`}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-2xs text-slate-500">{t('attachFilesHint')}</span>
                      <label
                        className={`h-9 px-4 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${BRAND_PRIMARY_BTN} ${
                          uploadingQuotation ? 'opacity-50 pointer-events-none' : ''
                        }`}
                      >
                        <i className="fa-solid fa-file-arrow-up text-2xs" aria-hidden="true" />
                        <span>{uploadingQuotation ? t('loading') : t('uploadQuotationBtn')}</span>
                        <input
                          type="file"
                          accept="image/*,.pdf,application/pdf"
                          onChange={onUploadQuotationFile}
                          disabled={uploadingQuotation}
                          className="hidden"
                        />
                      </label>
                    </div>
                  </div>
                )}

                {isMutableStage && !isPurchaseRep && !qStatus.isComplete && (
                  <p className="text-2xs text-slate-500">
                    {t(request.purchasing ? 'purchasingPersonUploadsQuotations' : 'onlyPurchaseRepCanUploadQuotations')}
                  </p>
                )}
              </section>
            );
          })()}

        {/* PURCHASE INVOICE (PERMISSION-GATED) */}
        {isMaterial && canViewProcurement && (
          <section className="p-4 rounded-xl bg-slate-50/70 border border-slate-200 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-medium text-slate-900 ">
                {t('invoiceSectionTitle')}
              </h3>
              {request.status === 'approved' && (
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded-md text-2xs font-semibold border ${
                    request.invoice
                      ? 'bg-teal-50 text-teal-800 border-teal-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                >
                  {request.invoice ? t('invoiceUploadedBadge') : t('awaitingInvoiceBadge')}
                </span>
              )}
            </div>

            {request.status !== 'approved' ? (
              <p className="text-xs text-slate-500">{t('invoiceApprovedOnlyHint')}</p>
            ) : (
              <>
                {request.invoice ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-lg px-3.5 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-slate-900 truncate">
                        {request.invoice.name}
                      </p>
                      <p className="text-2xs text-slate-500">
                        {request.invoice.uploadedByName} ·{' '}
                        {new Date(request.invoice.uploadedAt).toLocaleString()} ·{' '}
                        {formatFileSizeKb(request.invoice.sizeBytes)}
                      </p>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          onPreviewFile(
                            t('invoiceSectionTitle'),
                            request.invoice!.name,
                            request.invoice!.mimeType,
                            request.invoice!.dataUrl
                          )
                        }
                        className="text-xs font-semibold text-brand hover:underline"
                      >
                        {t('previewBtn')}
                      </button>
                      <a
                        href={request.invoice.dataUrl}
                        download={request.invoice.name}
                        className="text-xs font-semibold text-slate-600 hover:underline"
                      >
                        {t('downloadBtn')}
                      </a>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">{t('noInvoiceUploadedYet')}</p>
                )}

                {(user.role === 'admin' || isPurchaseRep) && (
                  <div className="flex justify-end pt-1">
                    <label
                      className={`h-9 px-4 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${BRAND_PRIMARY_BTN} ${
                        uploadingInvoice ? 'opacity-50 pointer-events-none' : ''
                      }`}
                    >
                      <i className="fa-solid fa-file-invoice-dollar text-2xs" aria-hidden="true" />
                      <span>
                        {uploadingInvoice
                          ? t('loading')
                          : request.invoice
                            ? t('replaceInvoiceBtn')
                            : t('uploadInvoiceBtn')}
                      </span>
                      <input
                        type="file"
                        accept="image/*,.pdf,application/pdf"
                        onChange={onUploadInvoiceFile}
                        disabled={uploadingInvoice}
                        className="hidden"
                      />
                    </label>
                  </div>
                )}
              </>
            )}
          </section>
        )}

        {/* VISUAL APPROVAL WORKFLOW TIMELINE */}
        <section className="space-y-3">
          <h3 className="text-xs font-medium text-slate-900 ">
            {t('approvalTimelineTitle')}
          </h3>
          <ApprovalTimeline steps={request.steps} currentStepIndex={request.currentStepIndex} />
        </section>
      </div>
    </SlideOverDrawer>
  );
};
