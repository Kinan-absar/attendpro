import React, { useMemo, useRef, useState } from 'react';
import { dataService } from '../services/dataService';
import { useLanguage } from '../utils/LanguageContext';
import {
  downloadEmployeeImportTemplate,
  EmployeeImportParseResult,
  parseEmployeeSpreadsheet
} from '../utils/employeeExcel';

interface BulkEmployeeImportModalProps {
  existingEmails: string[];
  onClose: () => void;
  onSuccess: () => void;
}

const BulkEmployeeImportModal: React.FC<BulkEmployeeImportModalProps> = ({
  existingEmails,
  onClose,
  onSuccess
}) => {
  const { t, isRtl } = useLanguage();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [fileName, setFileName] = useState<string>('');
  const [parseResult, setParseResult] = useState<EmployeeImportParseResult | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<{ completed: number; total: number }>({ completed: 0, total: 0 });
  const [importResult, setImportResult] = useState<{
    createdCount: number;
    failed: Array<{ rowNumber: number; email: string; name: string; error: string }>;
  } | null>(null);

  const existingEmailSet = useMemo(
    () => new Set(existingEmails.map((e) => e.trim().toLowerCase()).filter(Boolean)),
    [existingEmails]
  );

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setParseError(null);
    setImportResult(null);
    setFileName(file.name);

    try {
      const buffer = await file.arrayBuffer();
      const parsed = parseEmployeeSpreadsheet(buffer, existingEmailSet);
      if (parsed.totalRows === 0) {
        setParseResult(null);
        setParseError(t('emptySpreadsheetError'));
        return;
      }
      setParseResult(parsed);
    } catch (err: any) {
      setParseResult(null);
      setParseError(err?.message || t('unexpectedError'));
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleImport = async () => {
    if (!parseResult) return;
    const validRows = parseResult.rows.filter((r) => r.valid);
    if (validRows.length === 0) {
      setParseError(t('noValidRowsError'));
      return;
    }

    setImporting(true);
    setParseError(null);
    setProgress({ completed: 0, total: validRows.length });

    try {
      const result = await dataService.bulkCreateEmployees(
        validRows.map((row) => ({
          rowNumber: row.rowNumber,
          userData: row.userData,
          password: row.password
        })),
        (completed, total) => setProgress({ completed, total })
      );

      setImportResult({
        createdCount: result.createdCount,
        failed: result.failed
      });

      if (result.createdCount > 0) {
        onSuccess();
      }
    } catch (err: any) {
      setParseError(err?.message || t('unexpectedError'));
    } finally {
      setImporting(false);
    }
  };

  const progressPct = progress.total > 0 ? Math.round((progress.completed / progress.total) * 100) : 0;

  return (
    <div
      className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4"
      dir={isRtl ? 'rtl' : 'ltr'}
    >
      <div className="bg-white rounded-3xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl border border-slate-100 animate-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="p-6 md:p-8 border-b border-slate-100 flex items-start justify-between gap-4 bg-slate-50/60">
          <div className="text-start min-w-0">
            <h2 className="text-xl font-black text-slate-900 tracking-tight">{t('bulkImportModalTitle')}</h2>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">{t('bulkImportModalSub')}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={importing}
            className="w-9 h-9 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-500 hover:bg-slate-100 transition-colors shrink-0 disabled:opacity-50"
            aria-label={t('closeBtn')}
          >
            <i className="fas fa-times"></i>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 md:p-8 space-y-6">
          {/* Step 1: Template + File Picker */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5 flex flex-col justify-between gap-4 text-start">
              <div>
                <div className="flex items-center gap-2 text-indigo-600 text-xs font-black uppercase tracking-wider mb-1.5">
                  <i className="fas fa-file-excel"></i>
                  <span>1. {t('downloadTemplateBtn')}</span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">{t('bulkImportModalSub')}</p>
              </div>
              <button
                type="button"
                onClick={() => downloadEmployeeImportTemplate()}
                disabled={importing}
                className="h-10 px-4 rounded-xl bg-white border border-indigo-200 text-indigo-700 font-bold text-xs hover:bg-indigo-50 transition-colors inline-flex items-center justify-center gap-2 self-start disabled:opacity-50"
              >
                <i className="fas fa-download"></i>
                <span>{t('downloadTemplateBtn')}</span>
              </button>
            </div>

            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-5 flex flex-col justify-between gap-4 text-start">
              <div>
                <div className="flex items-center gap-2 text-emerald-600 text-xs font-black uppercase tracking-wider mb-1.5">
                  <i className="fas fa-upload"></i>
                  <span>2. {t('selectSpreadsheetBtn')}</span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {fileName ? fileName : t('uploadExcelPrompt')}
                </p>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={importing}
                className="h-10 px-4 rounded-xl bg-slate-900 text-white font-bold text-xs hover:bg-slate-800 transition-colors inline-flex items-center justify-center gap-2 self-start disabled:opacity-50"
              >
                <i className="fas fa-folder-open"></i>
                <span>{parseResult ? t('reuploadFileBtn') : t('selectSpreadsheetBtn')}</span>
              </button>
            </div>
          </div>

          {parseError && (
            <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-3 text-start">
              <i className="fas fa-exclamation-triangle shrink-0"></i>
              <span>{parseError}</span>
            </div>
          )}

          {/* Import Progress */}
          {importing && (
            <div className="p-5 rounded-2xl bg-indigo-50 border border-indigo-200 space-y-2.5 text-start">
              <div className="flex items-center justify-between text-xs font-bold text-indigo-800">
                <span>{t('importingProgressLabel')}...</span>
                <span className="tabular-nums">
                  {progress.completed} / {progress.total} ({progressPct}%)
                </span>
              </div>
              <div className="w-full h-2.5 bg-indigo-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-indigo-600 transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          )}

          {/* Final Import Summary */}
          {importResult && (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-5 space-y-4 text-start">
              <div className="flex items-center justify-between flex-wrap gap-3">
                <h3 className="text-sm font-black text-slate-900">{t('importSummaryTitle')}</h3>
                <div className="flex items-center gap-3">
                  <span className="px-3 py-1 rounded-lg bg-emerald-100 text-emerald-800 text-xs font-bold tabular-nums">
                    {t('importedCountLabel')}: {importResult.createdCount}
                  </span>
                  <span className="px-3 py-1 rounded-lg bg-rose-100 text-rose-800 text-xs font-bold tabular-nums">
                    {t('failedCountLabel')}: {importResult.failed.length}
                  </span>
                </div>
              </div>
              {importResult.failed.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-amber-700">{t('importPartialNote')}</p>
                  <div className="max-h-40 overflow-y-auto space-y-1.5">
                    {importResult.failed.map((item) => (
                      <div
                        key={`${item.rowNumber}-${item.email}`}
                        className="p-2.5 rounded-xl bg-white border border-rose-200 text-xs text-rose-700 flex items-start justify-between gap-3"
                      >
                        <span className="font-bold shrink-0">
                          {t('rowNumberCol')} {item.rowNumber} ({item.email || item.name})
                        </span>
                        <span className="text-end">{item.error}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Validation Summary + Preview Table */}
          {parseResult && (
            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-start">
                  <p className="text-[11px] font-bold text-slate-500 uppercase">{t('totalRowsLabel')}</p>
                  <p className="text-2xl font-black text-slate-900 mt-1 tabular-nums">{parseResult.totalRows}</p>
                </div>
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 text-start">
                  <p className="text-[11px] font-bold text-emerald-700 uppercase">{t('validRowsLabel')}</p>
                  <p className="text-2xl font-black text-emerald-800 mt-1 tabular-nums">{parseResult.validCount}</p>
                </div>
                <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-4 text-start">
                  <p className="text-[11px] font-bold text-rose-700 uppercase">{t('invalidRowsLabel')}</p>
                  <p className="text-2xl font-black text-rose-800 mt-1 tabular-nums">{parseResult.invalidCount}</p>
                </div>
              </div>

              {parseResult.invalidCount > 0 && parseResult.validCount > 0 && (
                <p className="text-xs text-amber-700 font-semibold flex items-center gap-2 text-start">
                  <i className="fas fa-info-circle shrink-0"></i>
                  <span>{t('skipInvalidRowsNote')}</span>
                </p>
              )}

              <div className="border border-slate-200 rounded-2xl overflow-hidden">
                <div className="overflow-x-auto max-h-80">
                  <table className="w-full text-start border-collapse text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 z-10">
                      <tr className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                        <th className="py-3 px-4 text-start whitespace-nowrap">{t('rowNumberCol')}</th>
                        <th className="py-3 px-4 text-start whitespace-nowrap">{t('validationStatusCol')}</th>
                        <th className="py-3 px-4 text-start whitespace-nowrap">{t('fullLegalName')}</th>
                        <th className="py-3 px-4 text-start whitespace-nowrap">{t('emailAddress')}</th>
                        <th className="py-3 px-4 text-start whitespace-nowrap">{t('empId')}</th>
                        <th className="py-3 px-4 text-start whitespace-nowrap">{t('department')}</th>
                        <th className="py-3 px-4 text-start whitespace-nowrap">{t('roleCol')}</th>
                        <th className="py-3 px-4 text-end whitespace-nowrap">{t('grossSalary')}</th>
                        <th className="py-3 px-4 text-start whitespace-nowrap">{t('iqamaNationalId')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {parseResult.rows.map((row) => (
                        <tr
                          key={row.rowNumber}
                          className={row.valid ? 'bg-white hover:bg-slate-50/70' : 'bg-rose-50/40'}
                        >
                          <td className="py-3 px-4 font-bold text-slate-500 tabular-nums">{row.rowNumber}</td>
                          <td className="py-3 px-4">
                            {row.valid ? (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-50 text-emerald-700 font-bold text-[11px] whitespace-nowrap">
                                <i className="fas fa-check-circle"></i>
                                {t('validRowBadge')}
                              </span>
                            ) : (
                              <div className="space-y-1">
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-rose-100 text-rose-700 font-bold text-[11px] whitespace-nowrap">
                                  <i className="fas fa-times-circle"></i>
                                  {t('invalidRowBadge')}
                                </span>
                                <ul className="text-[11px] text-rose-700 space-y-0.5">
                                  {row.errorKeys.map((ek) => (
                                    <li key={ek}>• {t(ek)}</li>
                                  ))}
                                </ul>
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 font-semibold text-slate-900 whitespace-nowrap">
                            {row.userData.name || '—'}
                          </td>
                          <td className="py-3 px-4 text-slate-600 whitespace-nowrap" dir="ltr">
                            {row.userData.email || '—'}
                          </td>
                          <td className="py-3 px-4 font-mono text-slate-700 whitespace-nowrap">
                            {row.userData.employeeId || '—'}
                          </td>
                          <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                            {row.userData.department || '—'}
                          </td>
                          <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                            {row.userData.role === 'admin' ? t('admin') : t('employee')}
                            {row.userData.workflowRoles && row.userData.workflowRoles.length > 0 && (
                              <span className="block text-[10px] text-indigo-600">
                                {row.userData.workflowRoles.join(', ')}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-end font-semibold text-slate-800 tabular-nums whitespace-nowrap">
                            {Number(row.userData.grossSalary || 0).toLocaleString()}
                          </td>
                          <td className="py-3 px-4 font-mono text-slate-600 whitespace-nowrap" dir="ltr">
                            {row.userData.iqamaNumber || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-5 md:p-6 border-t border-slate-100 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={importing}
            className="h-10 px-5 rounded-xl bg-white border border-slate-200 text-slate-700 font-bold text-xs hover:bg-slate-100 transition-colors disabled:opacity-50"
          >
            {importResult ? t('closeBtn') : t('cancel')}
          </button>

          {!importResult && parseResult && (
            <button
              type="button"
              onClick={handleImport}
              disabled={importing || parseResult.validCount === 0}
              className="h-10 px-6 rounded-xl bg-emerald-600 text-white font-bold text-xs hover:bg-emerald-700 transition-colors inline-flex items-center gap-2 shadow-sm disabled:opacity-50"
            >
              <i className={`fas ${importing ? 'fa-spinner fa-spin' : 'fa-file-import'}`}></i>
              <span>
                {t('importValidEmployeesBtn')} ({parseResult.validCount})
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default BulkEmployeeImportModal;
