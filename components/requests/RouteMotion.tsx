import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { EmployeeRequest, MaterialRequest, RequestApprovalStep, RequestStatus } from '../../types';
import { useLanguage } from '../../utils/LanguageContext';
import './motion.css';

type AnyRequest = EmployeeRequest | MaterialRequest;

const reached = (steps: RequestApprovalStep[], status: RequestStatus) => {
  if (status === 'approved') return 1;
  const at = steps.findIndex((s) => s.status !== 'approved' && s.status !== 'skipped');
  return steps.length < 2 ? 0 : Math.max(0, at) / (steps.length - 1);
};

/** Small live route: one dot per signature, filled up to where the request is now. */
export const RouteTrack: React.FC<{ steps: RequestApprovalStep[]; status: RequestStatus }> = ({ steps, status }) => {
  if (!steps?.length) return null;
  const p = reached(steps, status);
  const done = steps.filter((s) => s.status === 'approved').length;
  return (
    <span className="rt" role="img" aria-label={`${done}/${steps.length}`} style={{ '--p': p } as React.CSSProperties}>
      <span className="rt-rail" /><span className="rt-fill" />
      {steps.map((s, i) => <b key={s.id || i} data-s={s.status} style={{ '--at': steps.length < 2 ? 0 : i / (steps.length - 1) } as React.CSSProperties} />)}
      {p > 0 && <span className="comet" />}
    </span>
  );
};

/** The whole trip, shown at the top of an open request. */
export const RequestJourney: React.FC<{ request: AnyRequest }> = ({ request }) => {
  const { t, isRtl } = useLanguage();
  const mark = (s: string, i: number) => (s === 'approved' ? <i className="fa-solid fa-check" aria-hidden="true" /> : s === 'rejected' ? <i className="fa-solid fa-xmark" aria-hidden="true" /> : s === 'returned' ? <i className="fa-solid fa-rotate-left" aria-hidden="true" /> : i);
  const word: Record<string, string> = { approved: t('filterApproved'), pending: t('filterAwaiting'), returned: t('filterReturned'), rejected: t('filterRejected') };
  return (
    <div className="journey" dir={isRtl ? 'rtl' : 'ltr'}>
      <ol>
        <li data-done="1" style={{ '--i': 0 } as React.CSSProperties}>
          <span className="node" data-s="from"><i className="fa-solid fa-paper-plane" aria-hidden="true" /></span>
          {request.requesterName}<small>{isRtl ? 'أرسل الطلب' : 'Sent it'}</small>
        </li>
        {request.steps.map((s, i) => (
          <li key={s.id || i} data-done={s.status === 'approved' ? '1' : '0'} style={{ '--i': i + 1 } as React.CSSProperties}>
            <span className="node" data-s={s.status}>{mark(s.status, i + 1)}</span>
            {s.title}{word[s.status] && <small>{word[s.status]}</small>}
          </li>
        ))}
      </ol>
    </div>
  );
};

export interface SignedMoment { type: 'approve' | 'return' | 'reject'; request: AnyRequest }
const BITS = ['#ff6b4a', '#14b8a6', '#ffb52e', '#0d213b', '#e85d75'];

/** A short moment after a decision: signed, and on its way to the next person. */
export const DecisionMoment: React.FC<{ moment: SignedMoment | null; onDone: () => void }> = ({ moment, onDone }) => {
  const { isRtl } = useLanguage();
  const done = useRef(onDone);
  done.current = onDone;
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!moment) return;
    ref.current?.focus();
    const id = window.setTimeout(() => done.current(), 2600);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') done.current(); };
    window.addEventListener('keydown', key);
    return () => { window.clearTimeout(id); window.removeEventListener('keydown', key); };
  }, [moment]);
  if (!moment) return null;

  const { type, request } = moment;
  const at = request.currentStepIndex;
  const next = type === 'approve' ? request.steps[at + 1] : undefined;
  const last = type === 'approve' && !next;
  const after = request.steps.map((s, i) => (i === at ? { ...s, status: type === 'approve' ? 'approved' : type === 'reject' ? 'rejected' : 'returned' } : type === 'approve' && i === at + 1 ? { ...s, status: 'pending' } : s)) as RequestApprovalStep[];
  const L = (en: string, ar: string) => (isRtl ? ar : en);
  const title = type === 'reject' ? L('Rejected', 'تم الرفض') : type === 'return' ? L('Sent back', 'أُعيد للتصحيح') : last ? L('Fully approved', 'اعتُمد بالكامل') : L('Signed', 'تم التوقيع');
  const line = type === 'approve'
    ? next ? L(`${request.title} is on its way to ${next.title}.`, `${request.title}: في الطريق إلى ${next.title}.`) : L(`${request.title} has every signature it needs.`, `${request.title}: اكتملت جميع التوقيعات.`)
    : L(`${request.requesterName} can see your decision.`, `يمكن لـ ${request.requesterName} رؤية قرارك.`);

  return createPortal(
    <button ref={ref} type="button" className="signed" onClick={onDone} dir={isRtl ? 'rtl' : 'ltr'} aria-live="polite">
      <span className="card block">
        {last && Array.from({ length: 26 }, (_, i) => {
          const a = (i / 26) * Math.PI * 2, r = 8 + ((i * 7) % 5) * 1.6;
          return <span key={i} className="bit" style={{ background: BITS[i % 5], '--x': `${Math.cos(a) * r}rem`, '--y': `${Math.sin(a) * r + 5}rem`, '--r': `${(i % 2 ? 1 : -1) * (180 + i * 20)}deg` } as React.CSSProperties} />;
        })}
        <svg viewBox="0 0 120 120" className="stamp block" aria-hidden="true" style={{ color: type === 'approve' ? '#0f9d8c' : type === 'reject' ? '#be123c' : '#c2700a' }}>
          <circle cx="60" cy="60" r="50" />
          <path pathLength={100} d={type === 'approve' ? 'M38 62 L54 78 L84 44' : type === 'reject' ? 'M42 42 L78 78 M78 42 L42 78' : 'M48 40 L34 54 L48 68 M34 54 H70 A14 14 0 0 1 70 82 H56'} />
        </svg>
        <h2>{title}</h2>
        <p>{line}</p>
        <RouteTrack steps={after} status={last ? 'approved' : request.status} />
      </span>
    </button>,
    document.body
  );
};
