import React from 'react';
import { useLanguage } from '../../utils/LanguageContext';
import { fromYmd, toYmd } from '../../utils/workday';

/** Both languages side by side, so no text can ship in one of them only. */
export function useL() {
  const { isRtl } = useLanguage();
  const L = (en: string, ar: string) => (isRtl ? ar : en);
  const locale = isRtl ? 'ar-u-ca-gregory-nu-latn' : 'en-GB';
  const dayLabel = (ymd: string, style: 'long' | 'short' = 'long') => {
    const today = toYmd(new Date());
    const diff = Math.round((fromYmd(ymd).getTime() - fromYmd(today).getTime()) / 86400000);
    if (style === 'long' && diff === 0) return L('Today', 'اليوم');
    if (style === 'long' && diff === 1) return L('Tomorrow', 'غداً');
    if (style === 'long' && diff === -1) return L('Yesterday', 'أمس');
    return fromYmd(ymd).toLocaleDateString(locale, style === 'long' ? { weekday: 'long', day: 'numeric', month: 'long' } : { weekday: 'short', day: 'numeric' });
  };
  return { L, isRtl, locale, dayLabel, dir: isRtl ? ('rtl' as const) : ('ltr' as const) };
}

export const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** A shift wears the colour of the sky when it starts. */
export function shiftColour(startTime: string): string {
  const h = Number(startTime.slice(0, 2));
  if (h < 5 || h >= 20) return 'bg-[#0d213b] text-white';
  if (h < 11) return 'bg-[#ffd0a6] text-[#0d213b]';
  if (h < 16) return 'bg-[#ffb52e] text-[#0d213b]';
  return 'bg-[#ff8265] text-[#0d213b]';
}

export const Times: React.FC<{ from: string; to?: string; className?: string }> = ({ from, to, className = '' }) => (
  <span dir="ltr" className={`tabular-nums whitespace-nowrap ${className}`}>{to ? `${from} – ${to}` : from}</span>
);

export const PageTitle: React.FC<{ title: string; note?: string; children?: React.ReactNode }> = ({ title, note, children }) => (
  <div className="flex flex-wrap items-end justify-between gap-4">
    <div className="min-w-0">
      <h1 className="disp text-4xl md:text-5xl text-brand">{title}</h1>
      {note && <p className="mt-2 text-base text-slate-600 max-w-2xl">{note}</p>}
    </div>
    {children && <div className="flex flex-wrap items-center gap-2.5">{children}</div>}
  </div>
);

export const Panel: React.FC<{ title?: string; action?: React.ReactNode; className?: string; children: React.ReactNode }> = ({ title, action, className = '', children }) => (
  <section className={`bg-white rounded-3xl p-6 md:p-8 min-w-0 ${className}`}>
    {(title || action) && (
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        {title && <h2 className="text-2xl font-semibold text-brand">{title}</h2>}
        {action}
      </div>
    )}
    {children}
  </section>
);

export const Notice: React.FC<{ tone?: 'warn' | 'error'; children: React.ReactNode }> = ({ tone = 'warn', children }) => (
  <div role="alert" className={`px-5 py-4 rounded-2xl text-base ${tone === 'error' ? 'bg-rose-50 text-rose-900' : 'bg-amber-50 text-amber-900'}`}>{children}</div>
);

export const Switch: React.FC<{ on: boolean; onChange: (on: boolean) => void; label: string; note?: string; disabled?: boolean }> = ({ on, onChange, label, note, disabled }) => (
  <button type="button" role="switch" aria-checked={on} disabled={disabled} onClick={() => onChange(!on)} className="w-full flex items-center justify-between gap-4 text-start disabled:opacity-60 min-h-[2.75rem]">
    <span className="min-w-0">
      <span className="block text-base font-semibold text-slate-900">{label}</span>
      {note && <span className="block text-sm text-slate-600 mt-0.5">{note}</span>}
    </span>
    <span className={`relative shrink-0 w-14 h-8 rounded-full transition-colors ${on ? 'bg-[#0f8a7c]' : 'bg-slate-300'}`} aria-hidden="true">
      <span className={`absolute top-1 w-6 h-6 rounded-full bg-white transition-all ${on ? 'start-7' : 'start-1'}`} />
    </span>
  </button>
);

export const Spinner: React.FC = () => (
  <div className="py-16 text-center" role="status"><i className="fa-solid fa-circle-notch fa-spin text-2xl text-brand" aria-hidden="true" /></div>
);

export const inputCls = 'w-full h-12 px-4 rounded-xl bg-slate-100 border border-transparent focus:border-brand outline-none text-base text-slate-900 min-w-0';

export const Field: React.FC<{ label: string; children: React.ReactNode; className?: string }> = ({ label, children, className = '' }) => (
  <label className={`block min-w-0 ${className}`}>
    <span className="block text-sm font-medium text-slate-700 mb-1.5">{label}</span>
    {children}
  </label>
);
