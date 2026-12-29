import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ApprovalRole,
  ApprovalWorkflow,
  RequestApprovalStep,
  RequestPriority,
  RequestStatus,
  StepStatus,
} from '../../types';
import { APPROVAL_ROLES } from '../../utils/workflowEngine';
import { useLanguage } from '../../utils/LanguageContext';

export const BRAND_PRIMARY_BTN =
  'tf-btn-primary';

export const BRAND_SECONDARY_BTN =
  'tf-btn-secondary';

export const BRAND_INPUT_CLS =
  'w-full tf-input text-sm placeholder:text-slate-400';

export const getRoleDisplayLabel = (
  role: ApprovalRole | string | null | undefined,
  t: (k: string) => string
): string => {
  if (!role) return '';
  const found = APPROVAL_ROLES.find((r) => r.value === role);
  return found ? t(found.labelKey) || found.defaultLabel : String(role);
};

export const getRoleIcon = (role: ApprovalRole | string | null | undefined): string => {
  switch (role) {
    case 'employee_manager':
      return 'fa-user-tie';
    case 'hr_manager':
      return 'fa-id-badge';
    case 'finance_manager':
      return 'fa-coins';
    case 'purchase_representative':
    case 'procurement_officer':
      return 'fa-cart-shopping';
    case 'store_manager':
      return 'fa-warehouse';
    case 'project_manager':
      return 'fa-helmet-safety';
    case 'projects_director':
      return 'fa-building-columns';
    case 'ceo':
      return 'fa-crown';
    case 'supervisor':
      return 'fa-clipboard-check';
    case 'admin':
      return 'fa-shield-halved';
    default:
      return 'fa-user-check';
  }
};

export const getStepStatusLabel = (status: StepStatus | string, t: (k: string) => string): string => {
  switch (status) {
    case 'waiting':
      return t('stepStatusWaiting');
    case 'pending':
      return t('stepStatusPending');
    case 'returned':
      return t('stepStatusReturned');
    case 'approved':
      return t('stepStatusApproved');
    case 'rejected':
      return t('stepStatusRejected');
    case 'skipped':
      return t('stepStatusSkipped');
    default:
      return status;
  }
};

export const StatusIndicator: React.FC<{
  status: RequestStatus;
  label?: string;
  size?: 'sm' | 'md';
  showLiveDot?: boolean;
}> = ({ status, label, size = 'sm', showLiveDot = true }) => {
  const { t } = useLanguage();
  const config: Record<
    RequestStatus,
    { text: string; bg: string; border: string; dot: string; icon: string; fallbackLabel: string }
  > = {
    approved: {
      text: 'text-emerald-800',
      bg: 'bg-emerald-50',
      border: 'border-emerald-200/80',
      dot: 'bg-emerald-500',
      icon: 'fa-circle-check',
      fallbackLabel: t('statusApproved'),
    },
    returned: {
      text: 'text-amber-800',
      bg: 'bg-amber-50',
      border: 'border-amber-200',
      dot: 'bg-amber-500',
      icon: 'fa-rotate-left',
      fallbackLabel: t('statusReturned'),
    },
    rejected: {
      text: 'text-rose-800',
      bg: 'bg-rose-50',
      border: 'border-rose-200/80',
      dot: 'bg-rose-500',
      icon: 'fa-circle-xmark',
      fallbackLabel: t('statusRejected'),
    },
    cancelled: {
      text: 'text-slate-600',
      bg: 'bg-slate-100',
      border: 'border-slate-200',
      dot: 'bg-slate-400',
      icon: 'fa-ban',
      fallbackLabel: t('statusCancelled'),
    },
    pending: {
      text: 'text-brand',
      bg: 'bg-slate-100/90',
      border: 'border-slate-200',
      dot: 'bg-brand-accent',
      icon: 'fa-clock',
      fallbackLabel: t('statusPending'),
    },
  };

  const c = config[status] || config.pending;
  const isLive = showLiveDot && (status === 'pending' || status === 'returned');

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border font-semibold whitespace-nowrap shrink-0 ${
        size === 'md' ? 'px-2.5 py-1 text-xs' : 'px-2 py-0.5 text-2xs'
      } ${c.bg} ${c.border} ${c.text}`}
    >
      {isLive ? (
        <span
          className={`status-dot-live w-1.5 h-1.5 ${
            status === 'returned' ? 'text-amber-500' : 'text-brand-accent'
          }`}
          aria-hidden="true"
        />
      ) : (
        <i className={`fa-solid ${c.icon} text-2xs opacity-85`} aria-hidden="true" />
      )}
      <span>{label || c.fallbackLabel}</span>
    </span>
  );
};

export const PriorityLabel: React.FC<{ priority?: RequestPriority }> = ({ priority }) => {
  const { t } = useLanguage();
  if (!priority || priority === 'normal') {
    return (
      <span className="inline-flex items-center gap-1 text-2xs font-medium text-slate-500 whitespace-nowrap">
        <i className="fa-solid fa-minus text-2xs text-slate-400" aria-hidden="true" />
        <span>{t('priorityNormal')}</span>
      </span>
    );
  }
  if (priority === 'low') {
    return (
      <span className="inline-flex items-center gap-1 text-2xs font-medium text-slate-400 whitespace-nowrap">
        <i className="fa-solid fa-arrow-down text-2xs" aria-hidden="true" />
        <span>{t('priorityLow')}</span>
      </span>
    );
  }
  if (priority === 'urgent') {
    return (
      <span className="inline-flex items-center gap-1 text-2xs font-semibold text-rose-700 whitespace-nowrap">
        <i className="fa-solid fa-triangle-exclamation text-2xs" aria-hidden="true" />
        <span>{t('priorityUrgent')}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-2xs font-semibold text-amber-700 whitespace-nowrap">
      <i className="fa-solid fa-arrow-up text-2xs" aria-hidden="true" />
      <span>{t('priorityHigh')}</span>
    </span>
  );
};

export const FormSectionCard: React.FC<{
  stepNumber: number;
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}> = ({ stepNumber, title, subtitle, action, children }) => (
  <section className="space-y-4">
    <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
      <div className="flex items-start gap-3 min-w-0">
        <span className="w-6 h-6 rounded-full bg-brand text-white text-2xs font-medium inline-flex items-center justify-center shrink-0 tabular-nums mt-0.5">
          {stepNumber}
        </span>
        <div className="min-w-0 text-start">
          <h3 className="text-sm font-medium text-slate-900 leading-snug">{title}</h3>
          {subtitle && <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">{subtitle}</p>}
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
    <div>{children}</div>
  </section>
);

export const FieldLabel: React.FC<{
  htmlFor?: string;
  required?: boolean;
  children: React.ReactNode;
  hint?: string;
}> = ({ htmlFor, required, children, hint }) => (
  <div className="flex items-baseline justify-between gap-2 mb-1.5">
    <label htmlFor={htmlFor} className="block text-xs font-semibold text-slate-700 text-start">
      {children}
      {required && (
        <span className="text-rose-500 ms-0.5" aria-hidden="true">
          *
        </span>
      )}
    </label>
    {hint && <span className="text-2xs text-slate-400 text-end">{hint}</span>}
  </div>
);

export const EmptyStateCard: React.FC<{
  icon: string;
  title: string;
  description?: string;
  action?: React.ReactNode;
}> = ({ icon, title, description, action }) => (
  <div className="py-14 px-6 text-center flex flex-col items-center justify-center gap-3">
    <div className="w-11 h-11 rounded-xl bg-slate-100 border border-slate-200/80 text-slate-400 flex items-center justify-center">
      <i className={`fa-solid ${icon} text-base`} aria-hidden="true" />
    </div>
    <div className="space-y-1 max-w-sm">
      <p className="text-sm font-semibold text-slate-800">{title}</p>
      {description && <p className="text-xs text-slate-500 leading-relaxed">{description}</p>}
    </div>
    {action && <div className="pt-1">{action}</div>}
  </div>
);

export const ListLoadingSkeleton: React.FC<{ rows?: number }> = ({ rows = 5 }) => (
  <div className="space-y-5 animate-fadeIn" aria-busy="true" aria-live="polite">
    <div className="flex flex-col sm:flex-row justify-between gap-3">
      <div className="h-7 w-44 rounded-lg bg-slate-200/70 animate-pulse" />
      <div className="flex gap-2">
        <div className="h-9 w-28 rounded-lg bg-slate-200/60 animate-pulse" />
        <div className="h-9 w-32 rounded-lg bg-slate-200/80 animate-pulse" />
      </div>
    </div>
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100">
      <div className="px-4 py-3 flex items-center justify-between gap-3">
        <div className="h-8 w-52 rounded-lg bg-slate-100 animate-pulse" />
        <div className="h-8 w-44 rounded-lg bg-slate-100 animate-pulse hidden sm:block" />
      </div>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="px-4 py-3.5 flex items-center justify-between gap-4">
          <div className="space-y-1.5 flex-1 min-w-0">
            <div className="h-4 w-2/3 max-w-sm rounded bg-slate-200/70 animate-pulse" />
            <div className="h-3 w-1/3 max-w-xs rounded bg-slate-100 animate-pulse" />
          </div>
          <div className="h-5 w-20 rounded-md bg-slate-100 animate-pulse shrink-0" />
        </div>
      ))}
    </div>
  </div>
);

export const SlideOverDrawer: React.FC<{
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  headerActions?: React.ReactNode;
  footer?: React.ReactNode;
  widthClass?: string;
  children: React.ReactNode;
  ariaLabel?: string;
}> = ({
  open,
  onClose,
  title,
  subtitle,
  headerActions,
  footer,
  widthClass = 'max-w-3xl',
  children,
  ariaLabel,
}) => {
  const { isRtl } = useLanguage();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;

  const drawerNode = (
    <div
      className="fixed inset-0 z-[200] flex justify-end items-end sm:items-stretch no-print"
      dir={isRtl ? 'rtl' : 'ltr'}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
    >
      <div
        className="fixed inset-0 bg-slate-950/40 backdrop-blur-[2px] animate-backdropIn"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        className={`relative z-10 w-full ${widthClass} bg-white shadow-2xl border-s border-slate-200 flex flex-col max-h-[calc(100dvh-1rem)] sm:max-h-full sm:h-full rounded-t-2xl sm:rounded-none animate-sheetUp sm:animate-drawerIn overflow-hidden`}
      >
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
          <span className="w-10 h-1 rounded-full bg-slate-200" aria-hidden="true" />
        </div>
        <header className="px-4 sm:px-6 py-4 border-b border-slate-200 bg-white flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0 flex-1 text-start">
            {title}
            {subtitle && <div className="mt-1">{subtitle}</div>}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {headerActions}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="w-9 h-9 rounded-lg text-slate-400 hover:text-slate-800 hover:bg-slate-100 inline-flex items-center justify-center transition-colors"
            >
              <i className="fa-solid fa-xmark text-lg" />
            </button>
          </div>
        </header>
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 py-5 text-start">
          {children}
        </div>
        {footer && (
          <footer className="px-4 sm:px-6 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] border-t border-slate-200 bg-slate-50/95 shrink-0">
            {footer}
          </footer>
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(drawerNode, document.body) : drawerNode;
};

export const ModalShell: React.FC<{
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  footer?: React.ReactNode;
  maxWidthClass?: string;
  zIndexClass?: string;
  onSubmit?: (e: React.FormEvent) => void;
  /** Let the browser refuse empty required fields before onSubmit runs. */
  checkFields?: boolean;
  children: React.ReactNode;
  ariaLabel?: string;
}> = ({
  open,
  onClose,
  title,
  subtitle,
  footer,
  maxWidthClass = 'max-w-3xl',
  zIndexClass = 'z-[200]',
  onSubmit,
  checkFields = false,
  children,
  ariaLabel,
}) => {
  const { isRtl } = useLanguage();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;

  const content = (
    <>
      <header className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-200 bg-white flex items-center justify-between gap-3 shrink-0">
        <div className="min-w-0 flex-1 text-start">
          {title}
          {subtitle && <div className="mt-0.5">{subtitle}</div>}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="w-9 h-9 rounded-lg text-slate-400 hover:text-slate-800 hover:bg-slate-100 inline-flex items-center justify-center transition-colors shrink-0"
        >
          <i className="fa-solid fa-xmark text-lg" />
        </button>
      </header>
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 py-4 sm:py-5 text-start">
        {children}
      </div>
      {footer && (
        <footer className="px-4 sm:px-6 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] bg-slate-50/95 border-t border-slate-200 shrink-0">
          {footer}
        </footer>
      )}
    </>
  );

  const shellClass = `relative z-10 bg-white rounded-2xl border border-slate-200 shadow-2xl w-full ${maxWidthClass} max-h-[calc(100dvh-1.5rem)] sm:max-h-[min(90dvh,calc(100dvh-3rem))] overflow-hidden flex flex-col animate-scaleIn`;

  const modalNode = (
    <div
      className={`fixed inset-0 ${zIndexClass} flex items-center justify-center p-3 sm:p-6 no-print`}
      style={{
        paddingTop: 'max(0.75rem, env(safe-area-inset-top))',
        paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))',
      }}
      dir={isRtl ? 'rtl' : 'ltr'}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
    >
      <div
        className="fixed inset-0 bg-slate-950/45 backdrop-blur-[2px] animate-backdropIn"
        onClick={onClose}
        aria-hidden="true"
      />
      {onSubmit ? (
        <form onSubmit={onSubmit} className={shellClass} noValidate={!checkFields}>
          {content}
        </form>
      ) : (
        <div className={shellClass}>{content}</div>
      )}
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode;
};

export const ApprovalPipelinePreview: React.FC<{
  workflow: ApprovalWorkflow | null | undefined;
  source?: 'project' | 'default' | 'fallback' | 'none';
  managerName?: string;
}> = ({ workflow, managerName }) => {
  const { t, isRtl } = useLanguage();

  if (!workflow) {
    return (
      <div className="px-3.5 py-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-center gap-2">
        <i className="fa-solid fa-triangle-exclamation shrink-0" aria-hidden="true" />
        <span>{t('noActiveWorkflowWarning')}</span>
      </div>
    );
  }

  const orderedSteps = [...(workflow.steps || [])].sort((a, b) => a.stepOrder - b.stepOrder);

  return (
    <div className="px-3.5 py-2.5 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-slate-600 min-w-0">
      <span className="inline-flex items-center gap-1.5 font-semibold text-brand min-w-0 break-words">
        <i className="fa-solid fa-route text-2xs text-brand-accent-text shrink-0" aria-hidden="true" />
        <span className="break-words">{workflow.name}:</span>
      </span>
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 min-w-0">
        {orderedSteps.map((step, idx) => {
          const assignee =
            step.specificUserName ||
            (step.requiredRole === 'employee_manager' && managerName ? managerName : undefined);
          return (
            <React.Fragment key={step.id || idx}>
              {idx > 0 && (
                <i
                  className={`fa-solid fa-arrow-right text-2xs text-slate-300 shrink-0 ${isRtl ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              )}
              <span className="text-slate-700 font-medium break-words">
                {getRoleDisplayLabel(step.requiredRole, t)}
                {assignee ? ` (${assignee})` : ''}
              </span>
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
};

export const ApprovalTimeline: React.FC<{
  steps: RequestApprovalStep[];
  currentStepIndex?: number;
}> = ({ steps }) => {
  const { t } = useLanguage();

  return (
    <ol className="relative space-y-0">
      {steps.map((step, idx) => {
        const isLast = idx === steps.length - 1;
        const nodeConfig: Record<
          string,
          { circle: string; icon: string; badge: string; rowBorder: string }
        > = {
          approved: {
            circle: 'bg-emerald-600 text-white ring-emerald-100',
            icon: 'fa-check',
            badge: 'text-emerald-700 bg-emerald-50 border-emerald-200/80',
            rowBorder: 'border-slate-200/90 bg-white',
          },
          returned: {
            circle: 'bg-amber-500 text-white ring-amber-100',
            icon: 'fa-rotate-left',
            badge: 'text-amber-800 bg-amber-50 border-amber-200',
            rowBorder: 'border-amber-300 bg-amber-50/40',
          },
          rejected: {
            circle: 'bg-rose-600 text-white ring-rose-100',
            icon: 'fa-xmark',
            badge: 'text-rose-700 bg-rose-50 border-rose-200/80',
            rowBorder: 'border-rose-200 bg-rose-50/40',
          },
          pending: {
            circle: 'bg-brand text-white ring-brand-accent/25',
            icon: 'fa-clock',
            badge: 'text-brand bg-brand-accent/10 border-brand-accent/40',
            rowBorder: 'border-brand/35 bg-white shadow-xs',
          },
          skipped: {
            circle: 'bg-slate-200 text-slate-500 ring-slate-100',
            icon: 'fa-minus',
            badge: 'text-slate-500 bg-slate-100 border-slate-200',
            rowBorder: 'border-slate-200/70 bg-slate-50/60',
          },
          waiting: {
            circle: 'bg-white text-slate-400 border border-slate-300 ring-transparent',
            icon: '',
            badge: 'text-slate-500 bg-slate-50 border-slate-200',
            rowBorder: 'border-slate-200/80 bg-white/70',
          },
        };

        const cfg = nodeConfig[step.status] || nodeConfig.waiting;
        const lineColor =
          step.status === 'approved' ? 'bg-emerald-300' : step.status === 'pending' ? 'bg-slate-300' : 'bg-slate-200';

        return (
          <li key={step.id || idx} className="tl-step relative flex gap-3.5 pb-4 last:pb-0" style={{ '--i': idx } as React.CSSProperties}>
            {/* Connector Rail */}
            <div className="flex flex-col items-center shrink-0 w-7">
              <span
                className={`w-7 h-7 rounded-full flex items-center justify-center text-2xs font-medium ring-4 shrink-0 z-10 tabular-nums ${cfg.circle}`}
                aria-hidden="true"
              >
                {cfg.icon ? <i className={`fa-solid ${cfg.icon}`} /> : idx + 1}
              </span>
              {!isLast && <span className={`tl-line w-1 flex-1 mt-1.5 rounded-full ${lineColor}`} aria-hidden="true" />}
            </div>

            {/* Step Body */}
            <div className={`flex-1 min-w-0 rounded-xl border p-3.5 text-start transition-colors ${cfg.rowBorder}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-xs font-medium text-slate-900">
                      <span className="text-slate-400 font-mono me-1 tabular-nums">{idx + 1}.</span>
                      {step.title}
                    </p>
                  </div>
                  <p className="text-2xs text-slate-500 flex items-center gap-1.5 flex-wrap">
                    <i className={`fa-solid ${getRoleIcon(step.requiredRole)} text-2xs text-slate-400`} aria-hidden="true" />
                    <span className="font-medium text-slate-600">{getRoleDisplayLabel(step.requiredRole, t)}</span>
                    {step.specificUserName && (
                      <>
                        <span className="text-slate-300">·</span>
                        <span className="text-brand font-medium">{step.specificUserName}</span>
                      </>
                    )}
                    {step.handlesPurchasing && (
                      <>
                        <span className="text-slate-300">·</span>
                        <span className="font-medium text-slate-600">{t('handlesPurchasingShort')}</span>
                      </>
                    )}
                    {step.slaHours && step.status === 'pending' && (
                      <>
                        <span className="text-slate-300">·</span>
                        <span className="tabular-nums text-slate-400">
                          {step.slaHours}h {t('slaShortLabel')}
                        </span>
                      </>
                    )}
                    {step.allowAdminOverride && (
                      <>
                        <span className="text-slate-300">·</span>
                        <span className="text-slate-400">{t('adminOverrideShort')}</span>
                      </>
                    )}
                  </p>
                </div>

                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-2xs font-semibold whitespace-nowrap shrink-0 ${cfg.badge}`}
                >
                  {(step.status === 'pending' || step.status === 'returned') && (
                    <span
                      className={`status-dot-live w-1.5 h-1.5 ${
                        step.status === 'returned' ? 'text-amber-500' : 'text-brand-accent'
                      }`}
                      aria-hidden="true"
                    />
                  )}
                  {getStepStatusLabel(step.status, t)}
                </span>
              </div>

              {(step.actorName || step.note) && (
                <div className="mt-2.5 pt-2.5 border-t border-slate-100 space-y-1">
                  {step.actorName && (
                    <p className="text-2xs text-slate-500 flex items-center gap-1.5 flex-wrap">
                      <span className="font-semibold text-slate-700">{step.actorName}</span>
                      {step.actedAt && (
                        <span className="font-mono tabular-nums text-slate-400" dir="ltr">
                          {new Date(step.actedAt).toLocaleString()}
                        </span>
                      )}
                    </p>
                  )}
                  {step.note && (
                    <p className="text-xs text-slate-700 leading-relaxed bg-slate-50 rounded-lg px-2.5 py-1.5 border border-slate-100">
                      {step.note}
                    </p>
                  )}
                </div>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
};

export interface DecisionConfirmState {
  type: 'approve' | 'return' | 'reject';
  requestCode: string;
  requestTitle: string;
  stepTitle?: string;
  initialNote: string;
}

export const DecisionConfirmDialog: React.FC<{
  state: DecisionConfirmState | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (note: string) => void;
}> = ({ state, busy, onCancel, onConfirm }) => {
  const { t, isRtl } = useLanguage();
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (state) {
      setNote(state.initialNote || '');
      setError('');
    }
  }, [state]);

  useEffect(() => {
    if (!state) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [state, busy, onCancel]);

  if (!state) return null;

  const isApprove = state.type === 'approve';
  const isReturn = state.type === 'return';
  const requiresReason = !isApprove;

  const handleConfirm = () => {
    if (requiresReason && !note.trim()) {
      setError(isReturn ? t('returnReasonRequired') : t('rejectionReasonRequired'));
      return;
    }
    onConfirm(note.trim());
  };

  const visual = isApprove
    ? {
        iconBg: 'bg-emerald-50 text-emerald-600 border-emerald-200',
        icon: 'fa-check',
        title: t('confirmApproveTitle'),
        desc: t('confirmApproveDesc'),
        btnCls: 'bg-emerald-600 hover:bg-emerald-700 text-white',
        btnLabel: t('approveStepBtn'),
      }
    : isReturn
      ? {
          iconBg: 'bg-amber-50 text-amber-600 border-amber-200',
          icon: 'fa-rotate-left',
          title: t('confirmReturnTitle'),
          desc: t('confirmReturnDesc'),
          btnCls: 'bg-amber-600 hover:bg-amber-700 text-white',
          btnLabel: t('returnForCorrectionBtn'),
        }
      : {
          iconBg: 'bg-rose-50 text-rose-600 border-rose-200',
          icon: 'fa-xmark',
          title: t('confirmRejectTitle'),
          desc: t('confirmRejectDesc'),
          btnCls: 'bg-rose-600 hover:bg-rose-700 text-white',
          btnLabel: t('rejectRequestBtn'),
        };

  const dialogNode = (
    <div
      className="fixed inset-0 z-[260] flex items-center justify-center p-3 sm:p-6 no-print"
      dir={isRtl ? 'rtl' : 'ltr'}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="fixed inset-0 bg-slate-950/45 backdrop-blur-[2px] animate-backdropIn"
        onClick={busy ? undefined : onCancel}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-md max-h-[calc(100dvh-1.5rem)] overflow-y-auto overscroll-contain bg-white rounded-2xl border border-slate-200 shadow-2xl p-5 sm:p-6 space-y-4 animate-scaleIn text-start">
        <div className="flex items-start gap-3.5">
          <div
            className={`w-10 h-10 rounded-xl border inline-flex items-center justify-center shrink-0 ${visual.iconBg}`}
          >
            <i className={`fa-solid ${visual.icon} text-sm`} aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <h3 className="text-base font-medium text-slate-900 leading-snug">{visual.title}</h3>
            <p className="text-xs text-slate-500 leading-relaxed">
              <span className="font-mono font-semibold text-slate-700 me-1" dir="ltr">
                #{state.requestCode}
              </span>
              · {state.requestTitle}
            </p>
            {state.stepTitle && (
              <p className="text-2xs font-medium text-slate-500">{state.stepTitle}</p>
            )}
          </div>
        </div>

        <p className="text-xs text-slate-600 leading-relaxed">{visual.desc}</p>

        <div className="space-y-1.5">
          <label className="block text-xs font-semibold text-slate-700">
            {isApprove
              ? t('optionalApprovalNoteLabel')
              : isReturn
                ? t('returnInstructionsLabel')
                : t('rejectionReasonLabel')}
            {requiresReason && <span className="text-rose-500 ms-0.5">*</span>}
          </label>
          <textarea
            rows={3}
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              if (error) setError('');
            }}
            placeholder={t('decisionNotePlaceholder')}
            className={`${BRAND_INPUT_CLS} px-3 py-2 resize-none ${
              error ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-200' : ''
            }`}
            autoFocus
          />
          {error && <p className="text-xs font-medium text-rose-600">{error}</p>}
        </div>

        <div className="grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2.5 pt-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className={`h-10 px-4 rounded-lg text-xs font-semibold ${BRAND_SECONDARY_BTN} disabled:opacity-50`}
          >
            {t('cancel')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={handleConfirm}
            className={`h-10 px-5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50 ${visual.btnCls}`}
          >
            {busy ? (
              <i className="fa-solid fa-circle-notch fa-spin text-xs" aria-hidden="true" />
            ) : (
              <i className={`fa-solid ${visual.icon} text-xs`} aria-hidden="true" />
            )}
            <span>{busy ? t('loading') : visual.btnLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(dialogNode, document.body) : dialogNode;
};
