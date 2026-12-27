import React, { useEffect, useState } from 'react';
import type { User } from '../../types';
import { dataService } from '../../services/dataService';
import { teamService } from '../../services/teamService';
import { Field, Notice, Spinner, useL } from './ui';

/** Opened from the email invite: choose a password, then straight into the app. */
export const AcceptInvite: React.FC<{ token: string; onLogin: (user: User) => void }> = ({ token, onLogin }) => {
  const { L } = useL();
  const [who, setWho] = useState<{ email: string; name: string; companyId: string; company: string } | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'dead' | 'offline'>('loading');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    teamService.readInvite(token)
      .then((w) => { if (live) { setWho(w); setState('ready'); } })
      .catch((err) => { if (live) setState(err?.code === 'INVALID_LINK' ? 'dead' : 'offline'); });
    return () => { live = false; };
  }, [token]);

  // A full reload also leaves the invite page when someone else is signed in on this device
  const toSignIn = () => { window.location.hash = '#/login'; window.location.reload(); };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (password.length < 8) return setError(L('Use at least 8 characters.', 'استخدم 8 أحرف على الأقل.'));
    setBusy(true);
    setError('');
    let saved = false;
    try {
      const { email, companyId } = await teamService.acceptInvite(token, password);
      saved = true;
      onLogin(await dataService.login(companyId, email, password));
    } catch (err: any) {
      console.error('Invite could not be accepted:', err);
      if (saved) return toSignIn(); // the password is set, so signing in the usual way works
      if (err?.code === 'INVALID_LINK') setState('dead');
      else setError(L('Your password was not saved. Check your connection and try again.', 'لم تُحفظ كلمة المرور. تحقق من الاتصال وحاول مرة أخرى.'));
      setBusy(false);
    }
  };

  if (state === 'loading') return <Spinner />;
  const Title: React.FC<{ children: React.ReactNode }> = ({ children }) => <h1 className="disp text-4xl sm:text-5xl text-brand !leading-[1.05]">{children}</h1>;
  if (state !== 'ready' || !who) return (
    <div className="space-y-6 text-start">
      <Title>{state === 'dead' ? L('This invite no longer works', 'لم تعد هذه الدعوة صالحة') : L('The invite could not be opened', 'تعذر فتح الدعوة')}</Title>
      <p className="text-base text-slate-600">{state === 'dead'
        ? L('It was already used, or it is too old. If you have a password, sign in. If not, ask your admin to send the invite again.', 'سبق استخدامها أو انتهت مدتها. إذا كانت لديك كلمة مرور فسجّل الدخول، وإلا فاطلب من المسؤول إعادة إرسال الدعوة.')
        : L('Check your connection and try again.', 'تحقق من الاتصال وحاول مرة أخرى.')}</p>
      {state === 'dead'
        ? <button type="button" className="pill w-full" onClick={toSignIn}>{L('Go to sign in', 'الذهاب إلى تسجيل الدخول')}</button>
        : <button type="button" className="pill w-full" onClick={() => window.location.reload()}>{L('Try again', 'حاول مرة أخرى')}</button>}
    </div>
  );
  return (
    <form onSubmit={submit} className="space-y-6 text-start">
      <div>
        <Title>{L(`Welcome, ${who.name.split(' ')[0]}.`, `أهلاً ${who.name.split(' ')[0]}.`)}</Title>
        <p className="mt-3 text-base text-slate-600">{L(`${who.company} added you to TeamFlow. Choose a password to start.`, `أضافتك ${who.company} إلى TeamFlow. اختر كلمة مرور لتبدأ.`)}</p>
      </div>
      <dl className="rounded-2xl bg-[#ffe9d6] text-[#0d213b] px-5 py-4 space-y-3 text-base">
        <div><dt className="text-sm">{L('You sign in with', 'تسجل الدخول بالبريد')}</dt><dd className="font-semibold break-all" dir="ltr">{who.email}</dd></div>
        <div><dt className="text-sm">{L('Company ID', 'رمز الشركة')}</dt><dd className="font-semibold" dir="ltr">{who.companyId}</dd></div>
      </dl>
      {/* Lets the phone save the password together with the right email */}
      <input type="email" autoComplete="username" value={who.email} readOnly hidden />
      <div>
        <Field label={L('New password, at least 8 characters', 'كلمة مرور جديدة، 8 أحرف على الأقل')}>
          <input required autoFocus type={show ? 'text' : 'password'} autoComplete="new-password" maxLength={128} dir="ltr" value={password} onChange={(e) => { setPassword(e.target.value); setError(''); }} className="w-full h-12 px-3.5 bg-white border border-slate-300 rounded-xl focus:border-brand transition-colors text-base text-slate-900 text-start" />
        </Field>
        <button type="button" onClick={() => setShow(!show)} className="mt-1 min-h-[2.75rem] text-sm font-medium text-brand-accent-text">{show ? L('Hide password', 'إخفاء كلمة المرور') : L('Show password', 'إظهار كلمة المرور')}</button>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      <button type="submit" disabled={busy} className="pill w-full">{busy ? L('Saving', 'جارٍ الحفظ') : L('Save and start', 'حفظ والبدء')}</button>
    </form>
  );
};
