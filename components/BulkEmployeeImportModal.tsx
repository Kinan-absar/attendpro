import React, { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { dataService } from '../services/dataService';
import { Project, ShiftSchedule, User } from '../types';
import { useLanguage } from '../utils/LanguageContext';
import {
  CLEAR_FIELD_TOKEN,
  downloadEmployeeImportTemplate,
  downloadImportErrorReport,
  EmployeeImportParseResult,
  ImportMode,
  MAX_IMPORT_ROWS,
  ParsedEmployeeRow,
  parseEmployeeSpreadsheet,
  validateImportFile,
} from '../utils/employeeExcel';

interface BulkEmployeeImportModalProps {
  existingUsers: User[];
  projects: Project[];
  shifts: ShiftSchedule[];
  onClose: () => void;
  onSuccess: () => void;
}

type ModalStep = 1 | 2 | 3 | 4 | 5;
type PreviewFilter = 'all' | 'create' | 'update' | 'unchanged' | 'invalid';

interface ImportExecutionSummary {
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  invitationsSentCount: number;
  invitationsFailedCount: number;
  invitationsRequested: boolean;
  succeededRowNumbers: number[];
  failed: Array<{
    rowNumber: number;
    employeeId: string;
    email: string;
    name: string;
    action: string;
    error: string;
  }>;
  auditRecorded: boolean;
  timestamp: Date;
}

const BulkEmployeeImportModal: React.FC<BulkEmployeeImportModalProps> = ({
  existingUsers,
  projects,
  shifts,
  onClose,
  onSuccess,
}) => {
  const { t, isRtl, language } = useLanguage();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const rawBufferRef = useRef<Uint8Array | null>(null);
  const importInFlightRef = useRef(false);

  const [step, setStep] = useState<ModalStep>(1);
  const [mode, setMode] = useState<ImportMode>('add_only');
  const [fileName, setFileName] = useState<string>('');
  const [parseResult, setParseResult] = useState<EmployeeImportParseResult | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [previewFilter, setPreviewFilter] = useState<PreviewFilter>('all');
  const [importValidOnly, setImportValidOnly] = useState(false);
  const [sendInvitations, setSendInvitations] = useState(false);

  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<{ completed: number; total: number }>({ completed: 0, total: 0 });
  const [importResult, setImportResult] = useState<ImportExecutionSummary | null>(null);

  const runParse = (bytes: Uint8Array, nextMode: ImportMode): EmployeeImportParseResult | null => {
    try {
      const parsed = parseEmployeeSpreadsheet(bytes, {
        mode: nextMode,
        existingUsers,
        projects,
        shifts,
      });
      if (parsed.limitExceeded) {
        setParseResult(null);
        setParseError(t('maxRowsExceededError'));
        return null;
      }
      if (parsed.totalRows === 0) {
        setParseResult(null);
        setParseError(t('emptySpreadsheetError'));
        return null;
      }
      setParseError(null);
      setParseResult(parsed);
      return parsed;
    } catch (err: any) {
      setParseResult(null);
      setParseError(err?.message || t('unexpectedError'));
      return null;
    }
  };

  const handleModeChange = (nextMode: ImportMode) => {
    setMode(nextMode);
    setImportValidOnly(false);
    if (rawBufferRef.current) {
      runParse(rawBufferRef.current, nextMode);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setParseError(null);
    setImportResult(null);
    setImportValidOnly(false);

    const fileCheck = validateImportFile({ name: file.name, size: file.size });
    if (!fileCheck.valid && fileCheck.errorKey) {
      setFileName(file.name);
      setParseResult(null);
      rawBufferRef.current = null;
      setParseError(t(fileCheck.errorKey));
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    setFileName(file.name);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      rawBufferRef.current = bytes;
      const parsed = runParse(bytes, mode);
      if (parsed) {
        setPreviewFilter('all');
        setStep(3);
      }
    } catch (err: any) {
      setParseResult(null);
      setParseError(err?.message || t('unexpectedError'));
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const actionableRows = useMemo(() => {
    if (!parseResult) return [];
    return parseResult.rows.filter((r) => r.valid && (r.action === 'create' || r.action === 'update'));
  }, [parseResult]);

  const canProceedFromPreview = useMemo(() => {
    if (!parseResult || actionableRows.length === 0) return false;
    if (parseResult.invalidCount > 0 && !importValidOnly) return false;
    return true;
  }, [parseResult, actionableRows.length, importValidOnly]);

  const filteredPreviewRows = useMemo(() => {
    if (!parseResult) return [];
    if (previewFilter === 'all') return parseResult.rows;
    return parseResult.rows.filter((r) => r.action === previewFilter);
  }, [parseResult, previewFilter]);

  const formatRowError = (issue: { key: string; detail?: string }) => {
    const base = t(issue.key);
    return issue.detail ? `${base}: "${issue.detail}"` : base;
  };

  const executeImportRows = async (rowsToRun: ParsedEmployeeRow[], isRetry = false) => {
    if (importInFlightRef.current || rowsToRun.length === 0 || !parseResult) return;
    importInFlightRef.current = true;
    setImporting(true);
    setParseError(null);
    setProgress({ completed: 0, total: rowsToRun.length });

    try {
      const skippedCount =
        parseResult.unchangedCount + (importValidOnly ? parseResult.invalidCount : 0);

      const res = await dataService.bulkImportEmployees({
        rows: rowsToRun,
        mode,
        fileName: fileName || 'employees.xlsx',
        totalRowsInFile: parseResult.totalRows,
        skippedCount: isRetry ? 0 : skippedCount,
        sendInvitations,
        onProgress: (completed, total) => setProgress({ completed, total }),
      });

      setImportResult((prev) => {
        if (isRetry && prev) {
          const mergedSucceeded = Array.from(
            new Set([...prev.succeededRowNumbers, ...res.succeededRowNumbers])
          );
          return {
            createdCount: prev.createdCount + res.createdCount,
            updatedCount: prev.updatedCount + res.updatedCount,
            skippedCount: prev.skippedCount,
            invitationsSentCount: prev.invitationsSentCount + res.invitationsSentCount,
            invitationsFailedCount: res.invitationsFailedCount,
            invitationsRequested: prev.invitationsRequested || sendInvitations,
            succeededRowNumbers: mergedSucceeded,
            failed: res.failed,
            auditRecorded: res.auditRecorded,
            timestamp: new Date(),
          };
        }
        return {
          createdCount: res.createdCount,
          updatedCount: res.updatedCount,
          skippedCount: res.skippedCount,
          invitationsSentCount: res.invitationsSentCount,
          invitationsFailedCount: res.invitationsFailedCount,
          invitationsRequested: sendInvitations,
          succeededRowNumbers: res.succeededRowNumbers,
          failed: res.failed,
          auditRecorded: res.auditRecorded,
          timestamp: new Date(),
        };
      });

      setStep(5);
      if (res.createdCount > 0 || res.updatedCount > 0) {
        onSuccess();
      }
    } catch (err: any) {
      setParseError(err?.message || t('unexpectedError'));
    } finally {
      importInFlightRef.current = false;
      setImporting(false);
    }
  };

  const handleRetryFailed = () => {
    if (!parseResult || !importResult || importResult.failed.length === 0) return;
    const failedRowSet = new Set(importResult.failed.map((f) => f.rowNumber));
    const retryRows = actionableRows.filter((r) => failedRowSet.has(r.rowNumber));
    executeImportRows(retryRows, true);
  };

  const handleDownloadErrors = () => {
    const reportRows: Array<{
      rowNumber: number;
      action: string;
      employeeId: string;
      name: string;
      email: string;
      errors: string;
    }> = [];

    if (parseResult) {
      for (const r of parseResult.rows) {
        if (!r.valid) {
          reportRows.push({
            rowNumber: r.rowNumber,
            action: 'validation_error',
            employeeId: r.raw.employeeId || '',
            name: r.raw.name || '',
            email: r.raw.email || '',
            errors: r.errors.map(formatRowError).join(' | '),
          });
        }
      }
    }

    if (importResult) {
      for (const f of importResult.failed) {
        reportRows.push({
          rowNumber: f.rowNumber,
          action: f.action,
          employeeId: f.employeeId,
          name: f.name,
          email: f.email,
          errors: f.error,
        });
      }
    }

    if (reportRows.length > 0) {
      downloadImportErrorReport(reportRows, fileName || 'employee-import');
    }
  };

  const progressPct = progress.total > 0 ? Math.round((progress.completed / progress.total) * 100) : 0;

  const stepsMeta: Array<{ id: ModalStep; label: string }> = [
    { id: 1, label: t('importStepTemplate') },
    { id: 2, label: t('importStepUpload') },
    { id: 3, label: t('importStepPreview') },
    { id: 4, label: t('importStepConfirm') },
    { id: 5, label: t('importStepResults') },
  ];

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
        if (e.target === e.currentTarget && !importing) onClose();
      }}
    >
      <div className="bg-white rounded-2xl w-full max-w-6xl max-h-[calc(100dvh-1.5rem)] sm:max-h-[min(92dvh,calc(100dvh-3rem))] flex flex-col overflow-hidden shadow-2xl border border-slate-200 animate-scaleIn">
        {/* Header + 5-Step Progress Indicator */}
        <div className="px-4 py-3.5 sm:p-6 border-b border-slate-200 bg-slate-50/70 space-y-3 sm:space-y-4 shrink-0">
          <div className="flex items-start justify-between gap-4">
            <div className="text-start min-w-0">
              <h2 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">
                {t('importEmployeesBtn')}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                {t('importModalSubNew')}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={importing}
              className="w-9 h-9 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-500 hover:bg-slate-100 transition-colors shrink-0 disabled:opacity-50"
              aria-label={t('cancel')}
            >
              <i className="fa-solid fa-xmark"></i>
            </button>
          </div>

          <div className="grid grid-cols-5 gap-1.5 sm:gap-2">
            {stepsMeta.map((s) => {
              const isCurrent = step === s.id;
              const isDone = step > s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  disabled={
                    importing ||
                    (s.id === 3 && !parseResult) ||
                    (s.id === 4 && !canProceedFromPreview) ||
                    (s.id === 5 && !importResult)
                  }
                  onClick={() => {
                    if (!importing && (s.id <= 2 || (s.id === 3 && parseResult) || (s.id === 4 && canProceedFromPreview) || (s.id === 5 && importResult))) {
                      setStep(s.id);
                    }
                  }}
                  className={`px-2 py-2 rounded-xl border text-center transition-all flex items-center justify-center gap-1.5 text-[11px] font-bold disabled:cursor-default ${
                    isCurrent
                      ? 'bg-brand text-white border-brand shadow-sm'
                      : isDone
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-white text-slate-400 border-slate-200'
                  }`}
                >
                  <span className="tabular-nums font-black">{s.id}.</span>
                  <span className="hidden sm:inline truncate">{s.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-6 space-y-5">
          {parseError && (
            <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-start gap-3 text-start">
              <i className="fa-solid fa-triangle-exclamation text-rose-600 mt-0.5 shrink-0"></i>
              <span>{parseError}</span>
            </div>
          )}

          {/* STEP 1: DOWNLOAD TEMPLATE */}
          {step === 1 && (
            <div className="space-y-5 text-start">
              <div className="rounded-2xl border border-brand/15 bg-brand-soft/60 p-5 space-y-3">
                <div className="flex items-center gap-2.5 text-brand">
                  <i className="fa-solid fa-file-excel text-lg"></i>
                  <h3 className="text-sm font-black">{t('downloadTemplateBtn')}</h3>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">{t('templateDescNew')}</p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      downloadEmployeeImportTemplate({
                        projects,
                        shifts,
                        users: existingUsers,
                        language,
                      })
                    }
                    className="h-10 px-5 rounded-xl bg-brand text-white font-bold text-xs hover:bg-brand-hover transition-colors inline-flex items-center gap-2 shadow-sm"
                  >
                    <i className="fa-solid fa-download"></i>
                    <span>{t('downloadTemplateBtn')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="h-10 px-5 rounded-xl bg-white border border-slate-200 text-slate-700 font-bold text-xs hover:bg-slate-100 transition-colors inline-flex items-center gap-2"
                  >
                    <span>{t('alreadyHaveTemplateNextBtn')}</span>
                    <i className={`fa-solid ${isRtl ? 'fa-arrow-left' : 'fa-arrow-right'}`}></i>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-2">
                  <p className="text-xs font-black text-slate-800">{t('templateIncludedSheetsTitle')}</p>
                  <ul className="text-xs text-slate-600 space-y-1.5 list-disc list-inside">
                    <li>{t('templateSheetEmployeesDesc')}</li>
                    <li>{t('templateSheetRefDesc')}</li>
                    <li>{t('templateSheetInstructionsDesc')}</li>
                  </ul>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-2">
                  <p className="text-xs font-black text-slate-800">{t('importLimitsTitle')}</p>
                  <ul className="text-xs text-slate-600 space-y-1.5 list-disc list-inside">
                    <li>{t('importLimitFormat')}</li>
                    <li>{t('importLimitSizeAndRows')}</li>
                    <li>{t('importSecurityNoteShort')}</li>
                  </ul>
                </div>
              </div>
            </div>
          )}

          {/* STEP 2: UPLOAD EXCEL FILE & SELECT MODE */}
          {step === 2 && (
            <div className="space-y-5 text-start">
              {/* Limits Banner Before Upload */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2.5 text-slate-700 font-semibold">
                  <i className="fa-solid fa-shield-halved text-brand"></i>
                  <span>{t('importLimitSizeAndRows')} · {t('importLimitFormat')}</span>
                </div>
                <span className="text-[11px] font-bold text-slate-500">
                  {t('multiProjectSeparatorHint')}
                </span>
              </div>

              {/* Explicit Import Mode Selector */}
              <div className="space-y-2">
                <p className="text-xs font-black text-slate-800 uppercase tracking-wider">{t('importModeTitle')}</p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => handleModeChange('add_only')}
                    className={`p-4 rounded-2xl border-2 text-start transition-all space-y-1 ${
                      mode === 'add_only'
                        ? 'border-brand bg-brand-soft/70'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-black text-slate-900">{t('importModeAddOnly')}</span>
                      <i className={`fa-solid ${mode === 'add_only' ? 'fa-circle-check text-brand' : 'fa-circle text-slate-200'}`}></i>
                    </div>
                    <p className="text-[11px] text-slate-600">{t('importModeAddOnlySub')}</p>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleModeChange('update_existing')}
                    className={`p-4 rounded-2xl border-2 text-start transition-all space-y-1 ${
                      mode === 'update_existing'
                        ? 'border-amber-600 bg-amber-50/70'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-black text-slate-900">{t('importModeUpdateExisting')}</span>
                      <i className={`fa-solid ${mode === 'update_existing' ? 'fa-circle-check text-amber-600' : 'fa-circle text-slate-200'}`}></i>
                    </div>
                    <p className="text-[11px] text-slate-600">{t('importModeUpdateExistingSub')}</p>
                  </button>
                </div>
              </div>

              {/* Upload Drop Box */}
              <div className="rounded-2xl border-2 border-dashed border-slate-300 bg-white p-8 flex flex-col items-center justify-center text-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center text-xl">
                  <i className="fa-solid fa-file-arrow-up"></i>
                </div>
                <div>
                  <p className="text-sm font-black text-slate-900">
                    {fileName ? fileName : t('uploadXlsxOnlyPrompt')}
                  </p>
                  <p className="text-xs text-slate-500 mt-1">{t('uploadXlsxHint')}</p>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-10 px-5 rounded-xl bg-slate-900 text-white font-bold text-xs hover:bg-slate-800 transition-colors inline-flex items-center gap-2"
                >
                  <i className="fa-solid fa-folder-open"></i>
                  <span>{parseResult ? t('reuploadFileBtn') : t('selectXlsxFileBtn')}</span>
                </button>
              </div>
            </div>
          )}

          {/* STEP 3: PREVIEW & VALIDATE */}
          {step === 3 && parseResult && (
            <div className="space-y-4 text-start">
              {/* Mode & Re-upload Quick Controls */}
              <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-2xl p-3.5">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-bold text-slate-600">{t('importModeTitle')}:</span>
                  <button
                    type="button"
                    onClick={() => handleModeChange('add_only')}
                    className={`px-3 py-1 rounded-lg font-bold ${
                      mode === 'add_only'
                        ? 'bg-brand text-white'
                        : 'bg-white border border-slate-200 text-slate-600'
                    }`}
                  >
                    {t('importModeAddOnly')}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleModeChange('update_existing')}
                    className={`px-3 py-1 rounded-lg font-bold ${
                      mode === 'update_existing'
                        ? 'bg-amber-600 text-white'
                        : 'bg-white border border-slate-200 text-slate-600'
                    }`}
                  >
                    {t('importModeUpdateExisting')}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-100"
                >
                  <i className="fa-solid fa-rotate me-1.5"></i>
                  {t('reuploadFileBtn')}
                </button>
              </div>

              {/* 4 Breakdown Cards */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5">
                  <p className="text-[11px] font-bold text-emerald-700 uppercase">{t('previewNewEmployees')}</p>
                  <p className="text-2xl font-black text-emerald-900 mt-1 tabular-nums">{parseResult.newCount}</p>
                </div>
                <div className="rounded-2xl border border-brand/20 bg-brand-soft/70 p-3.5">
                  <p className="text-[11px] font-bold text-brand uppercase">{t('previewUpdates')}</p>
                  <p className="text-2xl font-black text-brand mt-1 tabular-nums">{parseResult.updateCount}</p>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
                  <p className="text-[11px] font-bold text-slate-500 uppercase">{t('previewUnchanged')}</p>
                  <p className="text-2xl font-black text-slate-700 mt-1 tabular-nums">{parseResult.unchangedCount}</p>
                </div>
                <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-3.5">
                  <p className="text-[11px] font-bold text-rose-700 uppercase">{t('invalidRowsLabel')}</p>
                  <p className="text-2xl font-black text-rose-800 mt-1 tabular-nums">{parseResult.invalidCount}</p>
                </div>
              </div>

              {/* Validation Guard & Explicit Import Valid Only Toggle */}
              {parseResult.invalidCount > 0 && (
                <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-bold text-amber-900">
                      <i className="fa-solid fa-triangle-exclamation me-1.5"></i>
                      {t('validationErrorsBlockingNote')}
                    </p>
                    <button
                      type="button"
                      onClick={handleDownloadErrors}
                      className="px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-900 text-xs font-bold hover:bg-amber-100 inline-flex items-center gap-1.5"
                    >
                      <i className="fa-solid fa-download"></i>
                      <span>{t('downloadErrorReportBtn')}</span>
                    </button>
                  </div>
                  {actionableRows.length > 0 && (
                    <label className="flex items-center gap-2.5 text-xs font-bold text-slate-800 cursor-pointer select-none pt-1">
                      <input
                        type="checkbox"
                        checked={importValidOnly}
                        onChange={(e) => setImportValidOnly(e.target.checked)}
                        className="w-4 h-4 rounded border-slate-300 text-brand focus:ring-brand/25"
                      />
                      <span>
                        {t('importValidOnlyToggle')} ({parseResult.invalidCount} {t('invalidRowsSkippedCount')})
                      </span>
                    </label>
                  )}
                </div>
              )}

              {/* Filter Tabs */}
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: 'all', label: t('allStatusesFilter'), count: parseResult.totalRows },
                    { id: 'create', label: t('previewNewEmployees'), count: parseResult.newCount },
                    { id: 'update', label: t('previewUpdates'), count: parseResult.updateCount },
                    { id: 'unchanged', label: t('previewUnchanged'), count: parseResult.unchangedCount },
                    { id: 'invalid', label: t('invalidRowsLabel'), count: parseResult.invalidCount },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setPreviewFilter(tab.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all inline-flex items-center gap-1.5 ${
                      previewFilter === tab.id
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span className="tabular-nums opacity-80">({tab.count})</span>
                  </button>
                ))}
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block border border-slate-200 rounded-2xl overflow-hidden">
                <div className="overflow-x-auto max-h-80">
                  <table className="w-full text-start border-collapse text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 z-10">
                      <tr className="text-[11px] font-bold text-slate-500 uppercase">
                        <th className="py-3 px-3 text-start">{t('rowNumberCol')}</th>
                        <th className="py-3 px-3 text-start">{t('validationStatusCol')}</th>
                        <th className="py-3 px-3 text-start">{t('empId')}</th>
                        <th className="py-3 px-3 text-start">{t('fullLegalName')}</th>
                        <th className="py-3 px-3 text-start">{t('emailAddress')}</th>
                        <th className="py-3 px-3 text-start">{t('department')}</th>
                        <th className="py-3 px-3 text-start">{t('assignedProjectsLabel')}</th>
                        <th className="py-3 px-3 text-start">{t('reportingManagerLabel')}</th>
                        <th className="py-3 px-3 text-start">{t('changesOrErrorsCol')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredPreviewRows.map((row) => (
                        <tr
                          key={row.rowNumber}
                          className={
                            row.action === 'invalid'
                              ? 'bg-rose-50/40'
                              : row.action === 'update'
                              ? 'bg-brand-soft/40'
                              : row.action === 'unchanged'
                              ? 'bg-slate-50/50 text-slate-500'
                              : 'bg-white'
                          }
                        >
                          <td className="py-2.5 px-3 font-bold tabular-nums">{row.rowNumber}</td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            {row.action === 'create' && (
                              <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold text-[11px]">
                                {t('statusNewBadge')}
                              </span>
                            )}
                            {row.action === 'update' && (
                              <span className="px-2 py-0.5 rounded bg-brand-soft text-brand font-bold text-[11px]">
                                {t('statusUpdateBadge')}
                              </span>
                            )}
                            {row.action === 'unchanged' && (
                              <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-700 font-bold text-[11px]">
                                {t('statusUnchangedBadge')}
                              </span>
                            )}
                            {row.action === 'invalid' && (
                              <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-800 font-bold text-[11px]">
                                {t('invalidRowBadge')}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-mono whitespace-nowrap" dir="ltr">
                            {row.userData.employeeId || row.raw.employeeId || '—'}
                          </td>
                          <td className="py-2.5 px-3 font-semibold whitespace-nowrap">
                            {row.userData.name || row.raw.name || '—'}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap" dir="ltr">
                            {row.userData.email || row.raw.email || '—'}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            {row.userData.department || '—'}
                          </td>
                          <td className="py-2.5 px-3 max-w-[160px] truncate">
                            {row.assignedProjectNames && row.assignedProjectNames.length > 0
                              ? row.assignedProjectNames.join('; ')
                              : '—'}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            {row.userData.managerName || row.raw.reportingManager || '—'}
                          </td>
                          <td className="py-2.5 px-3 min-w-[220px]">
                            {!row.valid ? (
                              <ul className="text-[11px] text-rose-700 space-y-0.5">
                                {row.errors.map((issue, idx) => (
                                  <li key={`${issue.key}-${idx}`}>• {formatRowError(issue)}</li>
                                ))}
                              </ul>
                            ) : row.proposedChanges.length > 0 ? (
                              <ul className="text-[11px] text-brand space-y-0.5">
                                {row.proposedChanges.map((ch) => (
                                  <li key={ch.field}>
                                    <span className="font-bold">{t(ch.labelKey)}:</span>{' '}
                                    <span className="line-through text-slate-400">{ch.oldValue}</span>{' '}
                                    →{' '}
                                    <span className={ch.isClear ? 'text-rose-600 font-bold' : 'font-bold'}>
                                      {ch.newValue === CLEAR_FIELD_TOKEN ? t('clearedFieldBadge') : ch.newValue}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            ) : row.action === 'unchanged' ? (
                              <span className="text-[11px] text-slate-400">{t('noChangesDetected')}</span>
                            ) : (
                              <span className="text-[11px] text-emerald-700 font-semibold">{t('readyToCreateLabel')}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Mobile Stacked Cards */}
              <div className="md:hidden space-y-2.5 max-h-96 overflow-y-auto">
                {filteredPreviewRows.map((row) => (
                  <div
                    key={row.rowNumber}
                    className={`rounded-2xl border p-3.5 space-y-2 text-xs ${
                      row.action === 'invalid'
                        ? 'border-rose-200 bg-rose-50/40'
                        : row.action === 'update'
                        ? 'border-brand/20 bg-brand-soft/40'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-black text-slate-900 truncate">
                        #{row.rowNumber} · {row.userData.name || row.raw.name || '—'}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded font-bold text-[10px] shrink-0 ${
                          row.action === 'create'
                            ? 'bg-emerald-100 text-emerald-800'
                            : row.action === 'update'
                            ? 'bg-brand-soft text-brand'
                            : row.action === 'unchanged'
                            ? 'bg-slate-200 text-slate-700'
                            : 'bg-rose-100 text-rose-800'
                        }`}
                      >
                        {row.action === 'create'
                          ? t('statusNewBadge')
                          : row.action === 'update'
                          ? t('statusUpdateBadge')
                          : row.action === 'unchanged'
                          ? t('statusUnchangedBadge')
                          : t('invalidRowBadge')}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600 flex flex-wrap gap-x-3 gap-y-0.5" dir="ltr">
                      <span className="font-mono">{row.userData.employeeId || row.raw.employeeId || '—'}</span>
                      <span>{row.userData.email || row.raw.email || '—'}</span>
                    </div>
                    {!row.valid && (
                      <ul className="text-[11px] text-rose-700 space-y-0.5 pt-1 border-t border-rose-100">
                        {row.errors.map((issue, idx) => (
                          <li key={`${issue.key}-${idx}`}>• {formatRowError(issue)}</li>
                        ))}
                      </ul>
                    )}
                    {row.valid && row.proposedChanges.length > 0 && (
                      <ul className="text-[11px] text-brand space-y-0.5 pt-1 border-t border-brand/15">
                        {row.proposedChanges.map((ch) => (
                          <li key={ch.field}>
                            <span className="font-bold">{t(ch.labelKey)}:</span> {ch.oldValue} →{' '}
                            <span className="font-bold">
                              {ch.newValue === CLEAR_FIELD_TOKEN ? t('clearedFieldBadge') : ch.newValue}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* STEP 4: CONFIRM IMPORT */}
          {step === 4 && parseResult && (
            <div className="space-y-4 text-start">
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-5 space-y-4">
                <h3 className="text-sm font-black text-slate-900">{t('confirmImportSummaryTitle')}</h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-xl bg-white border border-emerald-200 p-3">
                    <p className="text-[11px] font-bold text-emerald-700">{t('previewNewEmployees')}</p>
                    <p className="text-xl font-black text-emerald-900 tabular-nums">{parseResult.newCount}</p>
                  </div>
                  <div className="rounded-xl bg-white border border-brand/20 p-3">
                    <p className="text-[11px] font-bold text-brand">{t('previewUpdates')}</p>
                    <p className="text-xl font-black text-brand tabular-nums">{parseResult.updateCount}</p>
                  </div>
                  <div className="rounded-xl bg-white border border-slate-200 p-3">
                    <p className="text-[11px] font-bold text-slate-500">{t('previewUnchanged')}</p>
                    <p className="text-xl font-black text-slate-700 tabular-nums">{parseResult.unchangedCount}</p>
                  </div>
                  <div className="rounded-xl bg-white border border-rose-200 p-3">
                    <p className="text-[11px] font-bold text-rose-700">{t('invalidRowsSkippedCount')}</p>
                    <p className="text-xl font-black text-rose-800 tabular-nums">{parseResult.invalidCount}</p>
                  </div>
                </div>

                {parseResult.newCount > 0 && (
                  <label className="flex items-start gap-2.5 p-3.5 rounded-xl bg-white border border-slate-200 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={sendInvitations}
                      onChange={(e) => setSendInvitations(e.target.checked)}
                      disabled={importing}
                      className="w-4 h-4 mt-0.5 rounded border-slate-300 text-brand focus:ring-brand/25"
                    />
                    <div className="text-xs">
                      <p className="font-bold text-slate-900">{t('sendPasswordResetInvitesLabel')}</p>
                      <p className="text-[11px] text-slate-500 mt-0.5">{t('sendPasswordResetInvitesSub')}</p>
                    </div>
                  </label>
                )}

                <p className="text-xs text-slate-600 leading-relaxed">
                  <i className="fa-solid fa-lock text-brand me-1.5"></i>
                  {t('importAdminSessionSafeNote')}
                </p>
              </div>

              {importing && (
                <div className="p-5 rounded-2xl bg-brand-soft border border-brand/20 space-y-2.5">
                  <div className="flex items-center justify-between text-xs font-bold text-brand">
                    <span>{t('importingProgressLabel')}...</span>
                    <span className="tabular-nums">
                      {progress.completed} / {progress.total} ({progressPct}%)
                    </span>
                  </div>
                  <div className="w-full h-2.5 bg-brand-soft rounded-full overflow-hidden">
                    <div
                      className="h-full bg-brand transition-all duration-300"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STEP 5: RESULTS */}
          {step === 5 && importResult && (
            <div className="space-y-4 text-start">
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 className="text-base font-black text-slate-900">{t('importSummaryTitle')}</h3>
                  {importResult.auditRecorded && (
                    <span className="px-2.5 py-1 rounded-lg bg-slate-200 text-slate-700 text-[11px] font-bold">
                      <i className="fa-solid fa-clipboard-check me-1"></i>
                      {t('auditTrailRecordedBadge')}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-xl bg-white border border-emerald-200 p-3">
                    <p className="text-[11px] font-bold text-emerald-700">{t('importedCountLabel')}</p>
                    <p className="text-xl font-black text-emerald-900 tabular-nums">{importResult.createdCount}</p>
                  </div>
                  <div className="rounded-xl bg-white border border-brand/20 p-3">
                    <p className="text-[11px] font-bold text-brand">{t('updatedCountLabel')}</p>
                    <p className="text-xl font-black text-brand tabular-nums">{importResult.updatedCount}</p>
                  </div>
                  <div className="rounded-xl bg-white border border-slate-200 p-3">
                    <p className="text-[11px] font-bold text-slate-500">{t('skippedCountLabel')}</p>
                    <p className="text-xl font-black text-slate-700 tabular-nums">{importResult.skippedCount}</p>
                  </div>
                  <div className="rounded-xl bg-white border border-rose-200 p-3">
                    <p className="text-[11px] font-bold text-rose-700">{t('failedCountLabel')}</p>
                    <p className="text-xl font-black text-rose-800 tabular-nums">{importResult.failed.length}</p>
                  </div>
                </div>

                {/* Honest invitation status */}
                <div className="p-3.5 rounded-xl bg-white border border-slate-200 text-xs text-slate-700 flex items-center gap-2.5">
                  <i className="fa-solid fa-envelope text-brand"></i>
                  <span>
                    {importResult.invitationsRequested
                      ? `${t('invitationsSentSummary')}: ${importResult.invitationsSentCount}${
                          importResult.invitationsFailedCount > 0
                            ? ` (${t('failedCountLabel')}: ${importResult.invitationsFailedCount})`
                            : ''
                        }`
                      : t('invitationsNotSentSummary')}
                  </span>
                </div>

                {importResult.failed.length > 0 && (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-bold text-amber-800">{t('importPartialNote')}</p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={handleDownloadErrors}
                          className="h-9 px-3.5 rounded-xl bg-white border border-slate-200 text-slate-700 font-bold text-xs hover:bg-slate-100 inline-flex items-center gap-1.5"
                        >
                          <i className="fa-solid fa-download"></i>
                          <span>{t('downloadErrorReportBtn')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleRetryFailed}
                          disabled={importing}
                          className="h-9 px-4 rounded-xl bg-amber-600 text-white font-bold text-xs hover:bg-amber-700 inline-flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <i className="fa-solid fa-rotate-right"></i>
                          <span>{t('retryFailedRowsBtn')} ({importResult.failed.length})</span>
                        </button>
                      </div>
                    </div>

                    <div className="max-h-44 overflow-y-auto space-y-1.5">
                      {importResult.failed.map((item) => (
                        <div
                          key={`${item.rowNumber}-${item.email}`}
                          className="p-2.5 rounded-xl bg-white border border-rose-200 text-xs text-rose-700 flex items-start justify-between gap-3"
                        >
                          <span className="font-bold shrink-0">
                            {t('rowNumberCol')} {item.rowNumber} ({item.employeeId || item.email || item.name})
                          </span>
                          <span className="text-end">{item.error}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:p-5 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 shrink-0">
          <div className="flex items-center gap-2">
            {step > 1 && step < 5 && (
              <button
                type="button"
                onClick={() => setStep((step - 1) as ModalStep)}
                disabled={importing}
                className="h-10 px-4 rounded-xl bg-white border border-slate-200 text-slate-700 font-bold text-xs hover:bg-slate-100 transition-colors disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                <i className={`fa-solid ${isRtl ? 'fa-arrow-right' : 'fa-arrow-left'}`}></i>
                <span>{t('backBtn')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              disabled={importing}
              className="h-10 px-4 rounded-xl bg-white border border-slate-200 text-slate-700 font-bold text-xs hover:bg-slate-100 transition-colors disabled:opacity-50"
            >
              {step === 5 ? t('doneBtn') : t('cancel')}
            </button>
          </div>

          <div className="flex items-center gap-2">
            {step === 1 && (
              <button
                type="button"
                onClick={() => setStep(2)}
                className="h-10 px-5 rounded-xl bg-slate-900 text-white font-bold text-xs hover:bg-slate-800 transition-colors inline-flex items-center gap-1.5"
              >
                <span>{t('nextStepBtn')}</span>
                <i className={`fa-solid ${isRtl ? 'fa-arrow-left' : 'fa-arrow-right'}`}></i>
              </button>
            )}
            {step === 2 && parseResult && (
              <button
                type="button"
                onClick={() => setStep(3)}
                className="h-10 px-5 rounded-xl bg-brand text-white font-bold text-xs hover:bg-brand-hover transition-colors inline-flex items-center gap-1.5"
              >
                <span>{t('importStepPreview')}</span>
                <i className={`fa-solid ${isRtl ? 'fa-arrow-left' : 'fa-arrow-right'}`}></i>
              </button>
            )}
            {step === 3 && parseResult && (
              <button
                type="button"
                disabled={!canProceedFromPreview}
                onClick={() => setStep(4)}
                className="h-10 px-5 rounded-xl bg-brand text-white font-bold text-xs hover:bg-brand-hover transition-colors inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <span>{t('reviewAndConfirmBtn')} ({actionableRows.length})</span>
                <i className={`fa-solid ${isRtl ? 'fa-arrow-left' : 'fa-arrow-right'}`}></i>
              </button>
            )}
            {step === 4 && (
              <button
                type="button"
                disabled={importing || !canProceedFromPreview}
                onClick={() => executeImportRows(actionableRows, false)}
                className="h-10 px-6 rounded-xl bg-emerald-600 text-white font-bold text-xs hover:bg-emerald-700 transition-colors inline-flex items-center gap-2 shadow-sm disabled:opacity-50"
              >
                <i className={`fa-solid ${importing ? 'fa-circle-notch fa-spin' : 'fa-file-import'}`}></i>
                <span>{t('confirmAndImportBtn')} ({actionableRows.length})</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default BulkEmployeeImportModal;
