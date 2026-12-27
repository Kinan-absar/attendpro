import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { Payslip } from '../../types';
import { payslipLines } from '../../utils/payslip';
import { useL } from './ui';

/** Always shows Arabic and English together, on screen and on paper. */
export const PayslipSheet: React.FC<{ slip: Payslip; onClose: () => void }> = ({ slip, onClose }) => {
  const { L, dir } = useL();
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', esc);
    return () => { document.body.style.overflow = before; window.removeEventListener('keydown', esc); };
  }, [onClose]);

  const money = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const Row: React.FC<{ en: string; ar: string; value: string; strong?: boolean }> = ({ en, ar, value, strong }) => (
    <tr className={strong ? 'font-semibold' : ''}>
      <td className="py-2.5 pr-2 text-left align-top" lang="en">{en}</td>
      <td className="py-2.5 px-2 text-center tabular-nums whitespace-nowrap">{value}</td>
      <td className="py-2.5 pl-2 text-right align-top" dir="rtl" lang="ar">{ar}</td>
    </tr>
  );
  const { pay, off } = payslipLines(slip);
  const Head: React.FC<{ en: string; ar: string }> = ({ en, ar }) => (
    <tr className="text-[#0f766e] font-semibold"><td className="pt-5 pb-1 text-left" lang="en">{en}</td><td /><td className="pt-5 pb-1 text-right" dir="rtl" lang="ar">{ar}</td></tr>
  );

  return createPortal(
    <div className="print-sheet fixed inset-0 z-[210] bg-slate-950/50 overflow-y-auto p-3 sm:p-8" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={L('Payslip', 'قسيمة الراتب')} className="mx-auto max-w-2xl bg-white rounded-3xl overflow-hidden text-[#0d213b]">
        <div dir="ltr">
          <div className="bg-[#0d213b] text-white p-6 sm:p-8">
            <div className="flex justify-between gap-4 text-lg font-semibold"><span lang="en">Payslip</span><span lang="ar" dir="rtl">قسيمة الراتب</span></div>
            <div className="mt-1 text-[#ffd0a6]">{slip.companyName}</div>
            <div className="mt-5 flex flex-wrap items-end justify-between gap-3">
              <div>
                <div className="text-xl font-semibold" dir="auto">{slip.name}</div>
                <div className="text-sm text-slate-300">{[slip.employeeId, slip.department].filter(Boolean).join(' · ')}</div>
              </div>
              <div className="text-sm text-slate-300 tabular-nums">{slip.startDate} – {slip.endDate}</div>
            </div>
          </div>
          <div className="p-6 sm:p-8 text-[0.9375rem]">
            <table className="w-full border-collapse [&_tr+tr]:border-t [&_tr]:border-[#e8e0d7]">
              <tbody>
                <Head en="Pay" ar="المستحقات" />
                {pay.map((l) => <Row key={l.en} en={l.en} ar={l.ar} value={money(l.amount)} />)}
                {off.length > 0 && <Head en="Taken off" ar="الاستقطاعات" />}
                {off.map((l) => <Row key={l.en} en={l.en} ar={l.ar} value={money(-l.amount)} />)}
              </tbody>
            </table>
            <div className="mt-6 rounded-2xl bg-[#ccf3ed] p-5 grid grid-cols-[1fr_auto_1fr] items-center gap-3 font-semibold">
              <span lang="en">Net pay</span>
              <span className="text-2xl sm:text-3xl tabular-nums whitespace-nowrap">{money(slip.netPayable)} <span className="text-base">{slip.currency}</span></span>
              <span lang="ar" dir="rtl">صافي الراتب</span>
            </div>
            <table className="mt-4 w-full border-collapse [&_tr+tr]:border-t [&_tr]:border-[#e8e0d7]">
              <tbody>
                <Head en="Your month" ar="شهرك" />
                <Row en="Days worked" ar="أيام العمل" value={String(slip.daysWorked)} />
                <Row en="Hours worked" ar="ساعات العمل" value={slip.workedHours.toFixed(1)} />
                {slip.overtimeHours > 0 && <Row en="Overtime hours" ar="ساعات إضافية" value={slip.overtimeHours.toFixed(1)} />}
                {slip.absentDays > 0 && <Row en="Absent days" ar="أيام الغياب" value={String(slip.absentDays)} />}
                {slip.paidLeaveDays > 0 && <Row en="Paid leave days" ar="أيام الإجازة المدفوعة" value={String(slip.paidLeaveDays)} />}
                {slip.unpaidLeaveDays > 0 && <Row en="Unpaid leave days" ar="أيام الإجازة بدون راتب" value={String(slip.unpaidLeaveDays)} />}
              </tbody>
            </table>
          </div>
        </div>
        <div dir={dir} className="p-6 pt-0 sm:px-8 flex flex-wrap gap-2.5 print:hidden">
          <button type="button" className="pill teal" onClick={() => window.print()}>{L('Print or save as PDF', 'طباعة أو حفظ PDF')}</button>
          <button type="button" className="pill line" onClick={onClose}>{L('Close', 'إغلاق')}</button>
        </div>
      </div>
    </div>,
    document.body
  );
};
