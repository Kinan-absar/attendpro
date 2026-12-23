import React, { useMemo, useState } from 'react';
import {
  ApprovalWorkflow,
  MaterialRequestItem,
  Project,
  RequestAttachment,
  User,
} from '../../types';
import { useLanguage } from '../../utils/LanguageContext';
import {
  EXPANDED_MATERIAL_UNITS,
  MAX_MATERIAL_ATTACHMENTS,
  MAX_MATERIAL_ITEMS,
  resolveWorkflowForProject,
} from '../../utils/workflowEngine';
import { formatFileSizeKb } from '../../utils/fileAttachmentHelper';
import {
  ApprovalPipelinePreview,
  BRAND_INPUT_CLS,
  BRAND_PRIMARY_BTN,
  BRAND_SECONDARY_BTN,
  FieldLabel,
  ModalShell,
} from './RequestDesignPrimitives';

type DraftAttachment = Pick<RequestAttachment, 'id' | 'name' | 'mimeType' | 'sizeBytes' | 'dataUrl'>;

interface MaterialRequestModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  user: User;
  selectableProjects: Project[];
  projects: Project[];
  workflows: ApprovalWorkflow[];
  activeMatWorkflows: ApprovalWorkflow[];
  matProjectId: string;
  onProjectChange: (id: string) => void;
  matRequestDate: string;
  onRequestDateChange: (val: string) => void;
  matDeliveryDate: string;
  minDeliveryDate: string;
  onDeliveryDateChange: (val: string) => void;
  matTitle: string;
  onTitleChange: (val: string) => void;
  matItems: MaterialRequestItem[];
  onUpdateItem: (idx: number, patch: Partial<MaterialRequestItem>) => void;
  onAppendRow: (focusCol?: number) => void;
  onRemoveRow: (rowIdx: number, colIdx: number) => void;
  onGridCellKeyDown: (
    e: React.KeyboardEvent<HTMLInputElement | HTMLSelectElement>,
    rowIdx: number,
    colIdx: number
  ) => void;
  gridCellRefs: React.MutableRefObject<Record<string, HTMLInputElement | HTMLSelectElement | null>>;
  matAttachments: DraftAttachment[];
  onAttachmentsSelected: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onRemoveAttachment: (id: string) => void;
  onPreviewAttachment: (att: DraftAttachment) => void;
  matDescription: string;
  onDescriptionChange: (val: string) => void;
  submitting: boolean;
}

export const MaterialRequestModal: React.FC<MaterialRequestModalProps> = ({
  open,
  onClose,
  onSubmit,
  user,
  selectableProjects,
  projects,
  workflows,
  activeMatWorkflows,
  matProjectId,
  onProjectChange,
  matRequestDate,
  onRequestDateChange,
  matDeliveryDate,
  minDeliveryDate,
  onDeliveryDateChange,
  matTitle,
  onTitleChange,
  matItems,
  onUpdateItem,
  onAppendRow,
  onRemoveRow,
  onGridCellKeyDown,
  gridCellRefs,
  matAttachments,
  onAttachmentsSelected,
  onRemoveAttachment,
  onPreviewAttachment,
  matDescription,
  onDescriptionChange,
  submitting,
}) => {
  const { t, isRtl } = useLanguage();
  const [showOptional, setShowOptional] = useState(false);

  const resolvedProjectId =
    matProjectId || (selectableProjects.length === 1 ? selectableProjects[0].id : '');

  const resolvedWorkflow = useMemo(
    () => resolveWorkflowForProject('material', resolvedProjectId, projects, workflows),
    [resolvedProjectId, projects, workflows]
  );

  const namedItemCount = useMemo(
    () => matItems.filter((it) => it.name.trim().length > 0).length,
    [matItems]
  );

  const totalQty = useMemo(
    () =>
      matItems.reduce((sum, it) => {
        if (!it.name.trim()) return sum;
        const q = Number(it.quantity);
        return sum + (Number.isFinite(q) && q > 0 ? q : 0);
      }, 0),
    [matItems]
  );

  const optionalVisible = showOptional || matAttachments.length > 0 || Boolean(matDescription.trim());

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      onSubmit={onSubmit}
      maxWidthClass="max-w-3xl"
      ariaLabel={t('newMaterialRequestBtn')}
      title={<h2 className="text-base sm:text-lg font-bold text-slate-900 leading-snug">{t('newMaterialRequestBtn')}</h2>}
      footer={
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3">
          <div className="flex items-center justify-center sm:justify-start gap-2.5 text-xs text-slate-500 tabular-nums">
            <span>
              <strong className="text-slate-900">{namedItemCount}</strong> {t('itemsCountLabel')}
            </span>
            <span className="text-slate-300">·</span>
            <span>
              {t('qtyLabel')}: <strong className="text-slate-900 font-mono">{totalQty}</strong>
            </span>
          </div>
          <div className="grid grid-cols-2 sm:flex sm:items-center gap-2.5 w-full sm:w-auto">
            <button
              type="button"
              onClick={onClose}
              className={`h-10 sm:h-9 px-4 rounded-lg text-xs font-semibold ${BRAND_SECONDARY_BTN}`}
            >
              {t('cancel')}
            </button>
            <button
              type="submit"
              disabled={submitting || activeMatWorkflows.length === 0 || selectableProjects.length === 0}
              className={`h-10 sm:h-9 px-5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 ${BRAND_PRIMARY_BTN}`}
            >
              {submitting && <i className="fa-solid fa-circle-notch fa-spin text-xs" aria-hidden="true" />}
              <span>{submitting ? t('loading') : t('submitRequestBtn')}</span>
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-5">
        {/* ESSENTIAL FIELDS */}
        <div className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3.5">
            {selectableProjects.length === 0 ? (
              <div className="sm:col-span-2 md:col-span-3 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 font-medium">
                {user.role === 'admin' ? t('noCompanyProjectsError') : t('noAssignedProjectsError')}
              </div>
            ) : selectableProjects.length === 1 ? (
              <div className="min-w-0 sm:col-span-2 md:col-span-1">
                <FieldLabel required>{t('projectRequiredLabel')}</FieldLabel>
                <div className="h-11 sm:h-10 px-3 bg-slate-50 border border-slate-200 rounded-lg text-sm font-medium text-slate-800 flex items-center min-w-0">
                  <span className="truncate">{selectableProjects[0].name}</span>
                </div>
              </div>
            ) : (
              <div className="min-w-0 sm:col-span-2 md:col-span-1">
                <FieldLabel htmlFor="mat-project" required>
                  {t('projectRequiredLabel')}
                </FieldLabel>
                <select
                  id="mat-project"
                  required
                  value={matProjectId}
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
              <FieldLabel htmlFor="mat-req-date" required>
                {t('requestDateLabel')}
              </FieldLabel>
              <input
                id="mat-req-date"
                type="date"
                required
                value={matRequestDate}
                onChange={(e) => onRequestDateChange(e.target.value)}
                className={`${BRAND_INPUT_CLS} h-11 sm:h-10 px-3 font-medium tabular-nums min-w-0`}
              />
            </div>

            <div className="min-w-0">
              <FieldLabel htmlFor="mat-del-date" required>
                {t('deliveryDateLabel')}
              </FieldLabel>
              <input
                id="mat-del-date"
                type="date"
                required
                min={minDeliveryDate}
                value={matDeliveryDate}
                onChange={(e) => onDeliveryDateChange(e.target.value)}
                className={`${BRAND_INPUT_CLS} h-11 sm:h-10 px-3 font-medium tabular-nums min-w-0`}
              />
            </div>
          </div>

          <div className="min-w-0">
            <FieldLabel htmlFor="mat-title" required>
              {t('requestTitleLabel')}
            </FieldLabel>
            <input
              id="mat-title"
              type="text"
              required
              value={matTitle}
              onChange={(e) => onTitleChange(e.target.value)}
              placeholder={t('matTitlePlaceholder')}
              className={`${BRAND_INPUT_CLS} h-11 sm:h-10 px-3 font-medium`}
            />
          </div>
        </div>

        {/* COMPACT ITEMS TABLE */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label className="text-xs font-semibold text-slate-700">
              {t('sectionMaterials')} <span className="text-slate-400 tabular-nums">({matItems.length})</span>
            </label>
            <button
              type="button"
              tabIndex={-1}
              disabled={matItems.length >= MAX_MATERIAL_ITEMS}
              onClick={() => onAppendRow(0)}
              className="text-xs font-semibold text-brand-accent-text hover:underline disabled:opacity-40 inline-flex items-center gap-1"
            >
              <i className="fa-solid fa-plus text-[10px]" aria-hidden="true" />
              <span>{t('addLineItemBtn')}</span>
            </button>
          </div>

          {/* Mobile Rows (< md) */}
          <div className="md:hidden space-y-2.5">
            {matItems.map((item, idx) => (
              <div key={item.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                    {t('itemLabel')} #{idx + 1}
                  </span>
                  <button
                    type="button"
                    disabled={matItems.length <= 1}
                    onClick={() => onRemoveRow(idx, 0)}
                    className="w-8 h-8 -me-1 -my-1 rounded-lg inline-flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-25 text-xs transition-colors"
                    title={t('delete')}
                    aria-label={t('delete')}
                  >
                    <i className="fa-solid fa-trash-can" aria-hidden="true" />
                  </button>
                </div>
                <input
                  type="text"
                  value={item.name}
                  onChange={(e) => onUpdateItem(idx, { name: e.target.value })}
                  placeholder={t('itemNamePlaceholder')}
                  className={`${BRAND_INPUT_CLS} h-10 px-3 text-sm`}
                  aria-label={t('itemLabel')}
                />
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="min-w-0">
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      {t('qtyLabel')}
                    </label>
                    <input
                      type="number"
                      inputMode="decimal"
                      min={1}
                      step="any"
                      value={item.quantity === 0 ? '' : item.quantity}
                      onFocus={(e) => e.currentTarget.select()}
                      onBlur={(e) => {
                        const val = Number(e.target.value);
                        if (!Number.isFinite(val) || val <= 0) onUpdateItem(idx, { quantity: 1 });
                      }}
                      onChange={(e) => {
                        const raw = e.target.value;
                        onUpdateItem(idx, { quantity: raw === '' ? 0 : Number(raw) });
                      }}
                      className={`${BRAND_INPUT_CLS} h-10 px-2.5 font-mono font-semibold text-center tabular-nums text-sm min-w-0`}
                      aria-label={t('qtyLabel')}
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      {t('unitLabelCol')}
                    </label>
                    <select
                      value={item.unit}
                      onChange={(e) => onUpdateItem(idx, { unit: e.target.value })}
                      className={`${BRAND_INPUT_CLS} h-10 px-2.5 text-sm cursor-pointer min-w-0`}
                      aria-label={t('unitLabelCol')}
                    >
                      {EXPANDED_MATERIAL_UNITS.map((u) => (
                        <option key={u.value} value={u.value}>
                          {t(u.labelKey) || u.fallback}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            ))}
            <button
              type="button"
              disabled={matItems.length >= MAX_MATERIAL_ITEMS}
              onClick={() => onAppendRow(0)}
              className="w-full h-10 rounded-xl border border-dashed border-slate-300 text-xs font-semibold text-brand-accent-text hover:bg-brand-accent-soft/60 hover:border-brand-accent disabled:opacity-40 inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <i className="fa-solid fa-plus text-[10px]" aria-hidden="true" />
              <span>{t('addLineItemBtn')}</span>
            </button>
          </div>

          {/* Desktop Compact Grid (>= md) — preserves full Excel keyboard navigation */}
          <div className="hidden md:block border border-slate-200 rounded-lg overflow-x-auto bg-white">
            <table className="w-full border-collapse text-start">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                  <th className="w-9 px-2 py-2 text-center border-e border-slate-200/70">#</th>
                  <th className="px-3 py-2 text-start border-e border-slate-200/70">{t('itemLabel')}</th>
                  <th className="w-24 px-2 py-2 text-center border-e border-slate-200/70">{t('qtyLabel')}</th>
                  <th className="w-40 px-2 py-2 text-start border-e border-slate-200/70">{t('unitLabelCol')}</th>
                  <th className="w-9 px-1 py-2 text-center" />
                </tr>
              </thead>
              <tbody>
                {matItems.map((item, idx) => (
                  <tr key={item.id} className="border-b border-slate-100 last:border-b-0 focus-within:bg-slate-50/60">
                    <td className="px-2 py-1 text-center text-[11px] font-mono text-slate-400 border-e border-slate-100 select-none tabular-nums">
                      {idx + 1}
                    </td>
                    <td className="p-0 border-e border-slate-100">
                      <input
                        ref={(el) => {
                          gridCellRefs.current[`${idx}-0`] = el;
                        }}
                        type="text"
                        value={item.name}
                        onChange={(e) => onUpdateItem(idx, { name: e.target.value })}
                        onKeyDown={(e) => onGridCellKeyDown(e, idx, 0)}
                        placeholder={t('itemNamePlaceholder')}
                        className="w-full h-9 px-3 bg-transparent text-xs font-medium text-slate-900 outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-brand/25 text-start"
                      />
                    </td>
                    <td className="p-0 border-e border-slate-100">
                      <input
                        ref={(el) => {
                          gridCellRefs.current[`${idx}-1`] = el;
                        }}
                        type="number"
                        min={1}
                        step="any"
                        value={item.quantity === 0 ? '' : item.quantity}
                        onFocus={(e) => e.currentTarget.select()}
                        onBlur={(e) => {
                          const val = Number(e.target.value);
                          if (!Number.isFinite(val) || val <= 0) onUpdateItem(idx, { quantity: 1 });
                        }}
                        onChange={(e) => {
                          const raw = e.target.value;
                          onUpdateItem(idx, { quantity: raw === '' ? 0 : Number(raw) });
                        }}
                        onKeyDown={(e) => onGridCellKeyDown(e, idx, 1)}
                        className="w-full h-9 px-2 bg-transparent text-xs font-mono font-semibold text-slate-900 text-center outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-brand/25 tabular-nums"
                      />
                    </td>
                    <td className="p-0 border-e border-slate-100">
                      <select
                        ref={(el) => {
                          gridCellRefs.current[`${idx}-2`] = el;
                        }}
                        value={item.unit}
                        onChange={(e) => onUpdateItem(idx, { unit: e.target.value })}
                        onKeyDown={(e) => onGridCellKeyDown(e, idx, 2)}
                        className="w-full h-9 px-2 bg-transparent text-xs font-medium text-slate-800 outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-brand/25 text-start cursor-pointer"
                      >
                        {EXPANDED_MATERIAL_UNITS.map((u) => (
                          <option key={u.value} value={u.value}>
                            {t(u.labelKey) || u.fallback}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="p-0 text-center">
                      <button
                        type="button"
                        tabIndex={-1}
                        disabled={matItems.length <= 1}
                        onClick={() => onRemoveRow(idx, 0)}
                        className="w-full h-9 text-slate-300 hover:text-rose-600 disabled:opacity-25 text-xs inline-flex items-center justify-center transition-colors"
                        title={t('delete')}
                      >
                        <i className="fa-solid fa-trash-can" aria-hidden="true" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-slate-400">{t('deliveryDateMinHint')}</p>
        </div>

        {/* COLLAPSIBLE OPTIONAL NOTES & ATTACHMENTS */}
        <div className="pt-1">
          <button
            type="button"
            onClick={() => setShowOptional((v) => !v)}
            className="text-xs font-semibold text-slate-600 hover:text-brand inline-flex items-center gap-1.5 transition-colors"
          >
            <i
              className={`fa-solid fa-chevron-right text-[10px] transition-transform ${
                optionalVisible ? 'rotate-90' : isRtl ? 'rotate-180' : ''
              }`}
              aria-hidden="true"
            />
            <span>{t('sectionSupportingInfo')}</span>
            {matAttachments.length > 0 && (
              <span className="text-[11px] text-brand-accent-text tabular-nums">({matAttachments.length})</span>
            )}
          </button>

          {optionalVisible && (
            <div className="mt-3 space-y-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200">
              <div>
                <FieldLabel htmlFor="mat-desc">{t('requestDetailsLabel')}</FieldLabel>
                <textarea
                  id="mat-desc"
                  rows={2}
                  value={matDescription}
                  onChange={(e) => onDescriptionChange(e.target.value)}
                  placeholder={t('requestDetailsPlaceholder')}
                  className={`${BRAND_INPUT_CLS} px-3 py-2 resize-y text-xs`}
                />
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700">
                    {t('requesterAttachmentsLabel')}
                  </span>
                  <label
                    className={`h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                      matAttachments.length >= MAX_MATERIAL_ATTACHMENTS
                        ? 'bg-slate-200 text-slate-400 pointer-events-none'
                        : BRAND_SECONDARY_BTN
                    }`}
                  >
                    <i className="fa-solid fa-paperclip text-[10px]" aria-hidden="true" />
                    <span>{t('uploadAttachmentBtn')}</span>
                    <input
                      type="file"
                      multiple
                      accept="image/*,.pdf,application/pdf"
                      onChange={onAttachmentsSelected}
                      disabled={matAttachments.length >= MAX_MATERIAL_ATTACHMENTS}
                      className="hidden"
                    />
                  </label>
                </div>

                {matAttachments.length > 0 && (
                  <div className="space-y-1.5">
                    {matAttachments.map((att) => (
                      <div
                        key={att.id}
                        className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-md px-3 py-1.5"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <i
                            className={`fa-solid ${
                              att.mimeType.startsWith('image/')
                                ? 'fa-file-image text-brand'
                                : 'fa-file-pdf text-rose-500'
                            } text-xs shrink-0`}
                            aria-hidden="true"
                          />
                          <span className="text-xs font-medium text-slate-800 truncate">{att.name}</span>
                          <span className="text-[11px] text-slate-400 shrink-0 tabular-nums">
                            {formatFileSizeKb(att.sizeBytes)}
                          </span>
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => onPreviewAttachment(att)}
                            className="text-xs font-semibold text-brand hover:underline"
                          >
                            {t('previewBtn')}
                          </button>
                          <button
                            type="button"
                            onClick={() => onRemoveAttachment(att.id)}
                            className="text-slate-400 hover:text-rose-600 text-xs"
                            title={t('delete')}
                          >
                            <i className="fa-solid fa-trash-can" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* UNOBTRUSIVE APPROVAL PREVIEW */}
        <div className="pt-2 border-t border-slate-100">
          <ApprovalPipelinePreview
            workflow={resolvedWorkflow.workflow}
            source={resolvedWorkflow.source}
          />
        </div>
      </div>
    </ModalShell>
  );
};
