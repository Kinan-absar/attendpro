import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as ReactRouterDOM from 'react-router-dom';
import { buildIndex, findHelp, normalise, type HelpEntry, type HelpFor } from '../../utils/helpMatch';
import { LEGAL_EMAIL } from '../saas/legalText';
import { useL } from '../workplace/ui';
import { showTourAgain } from '../workplace/WelcomeTour';
import { FACTS, FIRST_QUESTIONS, helpFor } from './helpContent';

const { Link, useLocation } = ReactRouterDOM as any;

interface Turn { id: number; asked: string; typed?: boolean; entry: HelpEntry | null; others: HelpEntry[]; hello?: boolean }
const WEBSITE_ONLY = ['/terms', '/privacy', '/features', '/pricing', '/get-started', '/login'];
const HELLO = new Set(['hi', 'hello', 'hey', 'salam', 'السلام عليكم', 'سلام', 'مرحبا', 'اهلا', 'هلا', 'صباح الخير', 'مساء الخير', 'thanks', 'thank you', 'شكرا', 'ok'].map(normalise));

/** Answers "how do I…" from the written list in helpContent.ts. Nothing that is typed leaves the device. */
export const HelpAssistant: React.FC<{ who: HelpFor }> = ({ who }) => {
  const { L, isRtl, dir } = useL();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const index = useMemo(() => buildIndex(helpFor(who)), [who]);
  const first = useMemo(() => FIRST_QUESTIONS[who].map((id) => index.rows.find((r) => r.entry.id === id)?.entry).filter(Boolean) as HelpEntry[], [who, index]);
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const last = useRef<HTMLDivElement>(null);

  const website = who === 'web';
  // On a phone the first screen already has its buttons at the bottom, so ours waits until people scroll
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    if (!website) return;
    const on = () => setScrolled(window.scrollY > window.innerHeight * 0.5);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, [website, pathname]);

  const close = () => { setOpen(false); opener.current?.focus(); };
  useEffect(() => {
    if (!open) return;
    // On a phone the keyboard would cover the suggestions, so only focus the box on larger screens
    if (window.matchMedia('(min-width: 640px)').matches) input.current?.focus(); else panel.current?.focus();
    const key = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') { close(); return; }
      if (ev.key !== 'Tab' || !panel.current) return;
      const stops = panel.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input');
      const a = stops[0], z = stops[stops.length - 1];
      if (ev.shiftKey && (document.activeElement === a || document.activeElement === panel.current)) { ev.preventDefault(); z.focus(); }
      else if (!ev.shiftKey && document.activeElement === z) { ev.preventDefault(); a.focus(); }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [open]);
  useEffect(() => { last.current?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }, [turns.length]);

  const say = (x: HelpEntry) => (isRtl ? x.ar : x.en);
  const add = (t: Omit<Turn, 'id'>) => setTurns((all) => [...all.slice(-19), { ...t, id: (all[all.length - 1]?.id ?? 0) + 1 }]);
  const pick = (x: HelpEntry) => add({ asked: say(x).q, entry: x, others: findHelp(index, x.en.q).others.filter((o) => o.id !== x.id).slice(0, 2) });
  const ask = (ev: React.FormEvent) => {
    ev.preventDefault();
    const q = text.trim();
    if (!q) return;
    setText('');
    if (HELLO.has(normalise(q))) { add({ asked: q, entry: null, others: first.slice(0, 4), hello: true }); return; }
    const { best, others } = findHelp(index, q);
    add({ asked: q, typed: true, entry: best, others: best ? others.slice(0, 2) : others });
  };

  const mail = (q: string) => `mailto:${LEGAL_EMAIL}?subject=${encodeURIComponent(L('Question about TeamFlow', 'سؤال عن TeamFlow'))}&body=${encodeURIComponent(q)}`;
  const choices = (list: HelpEntry[]) => (
    <ul className="mt-2 space-y-2">
      {list.map((x) => (
        <li key={x.id}><button type="button" onClick={() => pick(x)} className="w-full min-h-[2.75rem] px-4 py-2.5 rounded-2xl bg-white hover:bg-[#ccf3ed] text-start text-base font-medium">{say(x).q}</button></li>
      ))}
    </ul>
  );

  const onFilm = ['/', '/features', '/pricing', '/how-it-works', '/faq'].includes(pathname);
  if (website && !['/', '/features', '/pricing', '/how-it-works', '/faq', '/contact', '/terms', '/privacy', '/login'].includes(pathname)) return null;

  return (
    <>
      <button
        ref={opener} type="button" data-tour={website ? undefined : 'help'} onClick={() => setOpen(true)} aria-haspopup="dialog" aria-expanded={open}
        aria-label={website ? L('Ask a question', 'اسأل سؤالاً') : L('Help', 'المساعدة')}
        className={website
          ? `${pathname === '/login' ? 'absolute top-[calc(1rem+env(safe-area-inset-top,0px))] end-4 min-[761px]:end-auto min-[761px]:start-4' : `fixed end-4 bottom-[calc(1.75rem+env(safe-area-inset-bottom,0px))] ${onFilm && !scrolled ? 'max-[760px]:hidden' : ''}`} z-50 h-12 w-12 min-[761px]:w-auto min-[761px]:px-5 rounded-full bg-[#0d213b] text-white font-semibold text-base shadow-[0_8px_24px_rgb(13_33_59/.3)] hover:bg-[#1e3e69] print:hidden`
          : 'w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 text-white grid place-items-center text-lg font-semibold'}
        dir={dir}
      >
        {website && <span className="max-[760px]:hidden">{L('Ask a question', 'اسأل سؤالاً')}</span>}
        <span aria-hidden="true" className={website ? 'text-xl min-[761px]:hidden' : ''}>{isRtl ? '؟' : '?'}</span>
      </button>

      {open && createPortal(
        <div className="fixed inset-0 z-[240] bg-[#0d213b]/40 print:hidden" onMouseDown={(ev) => { if (ev.target === ev.currentTarget) close(); }}>
          <div
            ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="help-title" dir={dir}
            className="absolute inset-0 sm:inset-y-3 sm:start-auto sm:end-3 sm:w-[27rem] sm:rounded-3xl overflow-hidden bg-[#ffe9d6] text-[#0d213b] flex flex-col text-start outline-none"
          >
            <div className="bg-[#0d213b] text-white px-5 pb-4 pt-[calc(1rem+env(safe-area-inset-top,0px))] sm:pt-4 flex items-center justify-between gap-3">
              <h2 id="help-title" className="disp text-2xl">{L('How can we help?', 'كيف نساعدك؟')}</h2>
              <button type="button" onClick={close} className="min-h-[2.75rem] px-4 rounded-full bg-white/10 hover:bg-white/20 font-semibold">{L('Close', 'إغلاق')}</button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 py-5 space-y-6" aria-live="polite">
              <div>
                <p className="text-base">{website ? L('Type your question, or choose one.', 'اكتب سؤالك أو اختر واحداً.') : L('Type what you want to do, or choose a question.', 'اكتب ما تريد فعله أو اختر سؤالاً.')}</p>
                {turns.length === 0 && choices(first)}
                {turns.length === 0 && who === 'staff' && <button type="button" onClick={() => { setOpen(false); showTourAgain(); }} className="pill navy mt-5">{L('Show me around again', 'أعد الجولة التعريفية')}</button>}
              </div>

              {turns.map((t, i) => {
                const x = t.entry && say(t.entry);
                const go = t.entry?.go && (website || !WEBSITE_ONLY.includes(t.entry.go)) ? t.entry.go : null;
                return (
                  <div key={t.id} ref={i === turns.length - 1 ? last : undefined} className="space-y-3 scroll-mt-4">
                    <p dir="auto" className="w-fit max-w-[85%] ms-auto px-4 py-2.5 rounded-2xl bg-[#0d213b] text-white text-base break-words">{t.asked}</p>
                    {x ? (
                      <div className="rounded-3xl bg-white p-5">
                        {x.q !== t.asked && <p className="mb-3 text-lg font-semibold">{x.q}</p>}
                        {x.a.length === 1 || FACTS.has(t.entry!.id) ? <div className="space-y-2.5">{x.a.map((s) => <p key={s} className="text-base leading-relaxed break-words">{s}</p>)}</div> : (
                          <ol className="space-y-2.5">
                            {x.a.map((s, n) => (
                              <li key={s} className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-2 text-base leading-relaxed"><span className="font-semibold text-[#0f766e] tabular-nums">{n + 1}</span><span className="break-words">{s}</span></li>
                            ))}
                          </ol>
                        )}
                        {go && go !== pathname && <Link to={go} onClick={() => setOpen(false)} className="pill navy mt-4">{L('Take me there', 'خذني إلى هناك')}</Link>}
                      </div>
                    ) : (
                      <p className="text-base leading-relaxed">
                        {t.hello ? L('Hello! Ask me how to do something in TeamFlow.', 'أهلاً! اسألني كيف تفعل أي شيء في TeamFlow.')
                          : t.others.length ? L('I’m not sure which of these you mean:', 'لست متأكداً أيها تقصد:')
                          : L('I don’t have an answer for that yet. Try other words, or ask a person.', 'ليس لدي جواب لهذا بعد. جرّب كلمات أخرى أو اسأل شخصاً.')}
                      </p>
                    )}
                    {t.others.length > 0 && <div>{x && <p className="text-sm font-medium text-[#415166]">{L('Related questions', 'أسئلة قريبة')}</p>}{choices(t.others)}</div>}
                    {t.typed && t.entry && <p className="text-sm text-[#415166]">{L('Not what you meant? Try other words', 'ليس ما تقصده؟ جرّب كلمات أخرى')}{who === 'staff' ? L(', or ask your company admin.', '، أو اسأل مسؤول شركتك.') : <>{L(', or ', '، أو ')}<a href={mail(t.asked)} className="font-semibold underline underline-offset-4">{L('email us', 'راسلنا')}</a>.</>}</p>}
                    {!t.hello && !t.entry && (who === 'staff'
                      ? <p className="text-base">{L('Your company admin can also help with this.', 'يمكن لمسؤول شركتك مساعدتك أيضاً.')}</p>
                      : <a href={mail(t.asked)} className="inline-flex items-center min-h-[2.75rem] font-semibold underline underline-offset-4">{L('Email this question to us', 'أرسل لنا هذا السؤال بالبريد')}</a>)}
                  </div>
                );
              })}
            </div>

            <form onSubmit={ask} className="p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] sm:pb-4 bg-white flex gap-2">
              <input
                ref={input} value={text} onChange={(ev) => setText(ev.target.value)} maxLength={200} dir="auto" autoComplete="off" enterKeyHint="send"
                aria-label={L('Your question', 'سؤالك')} placeholder={L('Your question', 'سؤالك')}
                className="flex-1 min-w-0 h-12 px-4 rounded-2xl bg-slate-100 border border-transparent focus:border-[#0d213b] outline-none text-base"
              />
              <button type="submit" disabled={!text.trim()} className="pill !min-h-[3rem] !px-5">{L('Ask', 'اسأل')}</button>
            </form>
          </div>
        </div>,
        document.body
      )}
    </>
  );
};

export default HelpAssistant;
