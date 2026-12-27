import React, { useState } from 'react';
import type { AttendanceRecord } from '../../types';
import { teamService } from '../../services/teamService';
import { addDays, atTime, toYmd } from '../../utils/workday';
import { ModalShell } from '../requests/RequestDesignPrimitives';
import { Field, hhmm, inputCls, Notice, useL } from './ui';

/** Ask an admin to correct one day, or add a day that was never recorded. */
export const FixTimesModal: React.FC<{ record: AttendanceRecord | null; projectId?: string | null; onClose: () => void; onSent: () => void }> = ({ record, projectId, onClose, onSent }) => {
  const { L } = useL();
  const [day, setDay] = useState(record ? toYmd(record.checkIn) : addDays(toYmd(new Date()), -1));
  const [from, setFrom] = useState(record ? hhmm(record.checkIn) : '08:00');
  const [to, setTo] = useState(record?.checkOut ? hhmm(record.checkOut) : '17:00');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const checkIn = atTime(day, from);
    let checkOut = atTime(day, to);
    if (checkOut <= checkIn) checkOut = atTime(addDays(day, 1), to); // worked past midnight
    if (checkOut > new Date()) return setError(L('The end time has not happened yet.', 'وقت الانصراف لم يحن بعد.'));
    if (reason.trim().length < 3) return setError(L('Write a short reason.', 'اكتب سبباً مختصراً.'));
    setBusy(true);
    try {
      await teamService.askForFix({ attendanceId: record?.id ?? null, projectId: record?.projectId ?? projectId ?? null, day, checkIn, checkOut, reason });
      onSent();
    } catch (err) {
      console.error('Fix request failed:', err);
      setError(L('This could not be sent. Check your connection and try again.', 'تعذر الإرسال. تحقق من الاتصال وحاول مرة أخرى.'));
      setBusy(false);
    }
  };

  return (
    <ModalShell
      open onClose={onClose} onSubmit={send} checkFields maxWidthClass="max-w-lg"
      title={<h2 className="text-xl font-semibold text-brand">{record ? L('Fix my times', 'تصحيح أوقاتي') : L('Add a missing day', 'إضافة يوم ناقص')}</h2>}
      footer={<button type="submit" disabled={busy} className="pill teal w-full sm:w-auto">{busy ? L('Sending', 'جارٍ الإرسال') : L('Send to admin', 'إرسال للمسؤول')}</button>}
    >
      <div className="space-y-4">
        <Field label={L('Day', 'اليوم')}>
          <input type="date" required disabled={Boolean(record)} max={toYmd(new Date())} value={day} onChange={(e) => setDay(e.target.value)} className={`${inputCls} disabled:opacity-70`} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={L('I started at', 'بدأت الساعة')}><input type="time" required value={from} onChange={(e) => setFrom(e.target.value)} className={inputCls} /></Field>
          <Field label={L('I finished at', 'انتهيت الساعة')}><input type="time" required value={to} onChange={(e) => setTo(e.target.value)} className={inputCls} /></Field>
        </div>
        <Field label={L('What happened?', 'ماذا حدث؟')}>
          <textarea required maxLength={500} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={L('My phone ran out of battery', 'نفدت بطارية هاتفي')} className={`${inputCls} !h-auto py-3`} />
        </Field>
        {error && <Notice tone="error">{error}</Notice>}
      </div>
    </ModalShell>
  );
};
