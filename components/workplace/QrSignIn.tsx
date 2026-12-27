import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from '../../types';
import { dataService } from '../../services/dataService';
import { teamService } from '../../services/teamService';
import { codeLink, newDeviceKey } from '../../utils/deviceCode';
import { qrPath } from '../../utils/qr';
import { Notice, Spinner, useL } from './ui';

const ROUNDS = 5; // then the page rests until someone asks for a new code

/** On the computer: shows a code, and opens the account as soon as the phone says yes. */
export const QrSignIn: React.FC<{ onLogin: (user: User) => void; onBack: () => void }> = ({ onLogin, onBack }) => {
  const { L } = useL();
  const [code, setCode] = useState('');
  const [round, setRound] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<'loading' | 'showing' | 'resting' | 'opening' | 'failed'>('loading');
  const [problem, setProblem] = useState<[string, string]>(['', '']);
  const login = useRef(onLogin);
  login.current = onLogin;

  useEffect(() => {
    let live = true;
    let timer = 0;
    const fail = (en: string, ar: string) => { if (live) { setProblem([en, ar]); setState('failed'); } };
    (async () => {
      try {
        const { key, id } = await newDeviceKey();
        const started = await teamService.startDevice(id);
        if (!live) return;
        const end = performance.now() + started.seconds * 1000;
        setCode(started.code);
        setState('showing');
        const ask = async () => {
          if (!live) return;
          let answer: Awaited<ReturnType<typeof teamService.collectDevice>> = { ready: false };
          try {
            answer = await teamService.collectDevice(key, started.code);
          } catch (err: any) {
            if (err?.code === 'FORBIDDEN') return fail('This account cannot sign in. Ask your admin.', 'لا يمكن لهذا الحساب تسجيل الدخول. اسأل المسؤول.');
            console.warn('Waiting for the phone:', err); // a lost connection is tried again
          }
          if (!live) return;
          if (answer.ready) {
            setState('opening');
            try {
              login.current(await dataService.loginWithToken(answer.companyId, answer.token));
            } catch (err) {
              console.error('Sign-in from the phone failed:', err);
              fail('Your phone said yes, but the account did not open. Try again or use your password.', 'وافق هاتفك لكن الحساب لم يُفتح. حاول مرة أخرى أو استخدم كلمة المرور.');
            }
            return;
          }
          // Asked once more after the minute is over, so a yes in the last second is not lost
          if (performance.now() < end) timer = window.setTimeout(ask, 2000);
          else if (round < ROUNDS) setRound(round + 1);
          else setState('resting');
        };
        timer = window.setTimeout(ask, 2500);
      } catch (err) {
        console.error('The code could not be made:', err);
        fail('The code could not be shown. Check your connection and try again.', 'تعذر عرض الرمز. تحقق من الاتصال وحاول مرة أخرى.');
      }
    })();
    return () => { live = false; window.clearTimeout(timer); };
  }, [round, attempt]);

  const again = () => { setCode(''); setState('loading'); setRound(1); setAttempt((n) => n + 1); };
  const qr = useMemo(() => {
    try { return code ? qrPath(codeLink(window.location.origin, code)) : null; } catch { return null; }
  }, [code]);

  return (
    <div className="pt-1 text-start">
      {state === 'failed' ? <Notice tone="error">{L(problem[0], problem[1])}</Notice> : (
        <div className="rounded-3xl bg-[#ffe9d6] text-[#0d213b] p-5 grid place-items-center min-h-[17.5rem]">
          {state === 'opening' ? <div role="status" className="text-center"><Spinner /><p className="-mt-8 text-lg font-semibold">{L('Opening your account', 'جارٍ فتح حسابك')}</p></div>
            : state === 'resting' ? <p role="status" className="text-lg font-semibold text-center">{L('This code has expired.', 'انتهت مدة هذا الرمز.')}</p>
            : qr ? <svg viewBox={`0 0 ${qr.size} ${qr.size}`} role="img" aria-label={L('Code to scan with your phone', 'رمز لمسحه بهاتفك')} shapeRendering="crispEdges" className="w-60 h-60 rounded-2xl"><rect width={qr.size} height={qr.size} fill="#fff" /><path d={qr.path} fill="#0d213b" /></svg>
            : <Spinner />}
        </div>
      )}
      {(state === 'failed' || state === 'resting') && <button type="button" className="pill w-full mt-4" onClick={again}>{L('Show a new code', 'عرض رمز جديد')}</button>}
      <ol className="mt-5 space-y-2.5 text-base">
        {[
          L('Open TeamFlow on your phone, where you are signed in.', 'افتح TeamFlow على هاتفك حيث سجّلت الدخول.'),
          L('Press your picture, then Sign in on a computer.', 'اضغط صورتك ثم "تسجيل الدخول على كمبيوتر".'),
          L('Scan this code and press Yes.', 'امسح هذا الرمز واضغط "نعم".'),
        ].map((s, n) => <li key={n} className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-2"><span className="font-semibold text-[#0f766e] tabular-nums">{n + 1}</span><span>{s}</span></li>)}
      </ol>
      <button type="button" onClick={onBack} className="mt-5 min-h-[2.75rem] text-base font-semibold underline underline-offset-4">{L('Use my password instead', 'استخدام كلمة المرور')}</button>
    </div>
  );
};
