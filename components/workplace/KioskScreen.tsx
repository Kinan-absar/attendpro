import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { AttendanceRecord, Project, User } from '../../types';
import { dataService } from '../../services/dataService';
import { teamService } from '../../services/teamService';
import { useDialog } from '../../utils/DialogContext';
import { LanguageSelector } from '../LanguageSelector';
import { skyAt } from '../world/sky';
import { hhmm, useL } from './ui';

const PLACE_KEY = 'teamflow_tablet_place';
const MAX_TRIES = 5;
const LOCK_MS = 60000;

/** Full screen for one shared tablet: find your name, type your PIN, done. */
const KioskScreen: React.FC<{ user: User; onLogout: () => void }> = ({ user, onLogout }) => {
  const { L, dir, locale } = useL();
  const { showConfirm } = useDialog();
  const [now, setNow] = useState(new Date());
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [placeId, setPlaceId] = useState(() => localStorage.getItem(PLACE_KEY) || '');
  const [staff, setStaff] = useState<User[]>([]);
  const [open, setOpen] = useState<AttendanceRecord[]>([]);
  const [ready, setReady] = useState(false);
  const [search, setSearch] = useState('');
  const [person, setPerson] = useState<User | null>(null);
  const [pin, setPin] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const tries = useRef<Record<string, { n: number; until: number }>>({});

  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(timer); }, []);
  useEffect(() => {
    const load = () => {
      dataService.getProjects().then(setProjects);
      dataService.getCompanyStaffDirectory()
        .then((all) => setStaff(all.filter((u) => !u.disabled && u.activationStatus !== 'pending' && !u.isKiosk)))
        .catch((e) => console.error('Tablet staff list:', e));
    };
    load();
    const timer = setInterval(load, 15 * 60000); // new staff appear without touching the tablet
    const stop = dataService.subscribeToOpenAttendance((r) => { setOpen(r); setReady(true); }, (e) => console.error('Tablet attendance:', e));
    return () => { clearInterval(timer); stop(); };
  }, [user.companyId]);

  const place = projects?.find((p) => p.id === placeId) || null;
  const people = useMemo(() => {
    const here = place ? staff.filter((u) => place.assignedUserIds.includes(u.id)) : [];
    const words = search.trim().toLowerCase();
    return (words ? staff : here.length ? here : staff).filter((u) => !words || `${u.name} ${u.employeeId}`.toLowerCase().includes(words));
  }, [staff, place, search]);
  const openFor = (u: User) => open.find((r) => r.userId === u.id && Date.now() - r.checkIn.getTime() < 24 * 3600000) || null;

  const reset = () => { setPerson(null); setPin(''); setMessage(null); setSearch(''); };
  useEffect(() => {
    if (!person) return;
    // Nobody's name stays open for the next person
    const timer = setTimeout(reset, message?.ok ? 3500 : 30000);
    return () => clearTimeout(timer);
  }, [person, pin, message]);

  const punch = async (code: string) => {
    if (!person || !place) return;
    const t = tries.current[person.id];
    if (t && t.until > Date.now()) { setPin(''); return setMessage({ ok: false, text: L('Too many tries. Wait a minute.', 'محاولات كثيرة. انتظر دقيقة.') }); }
    setBusy(true);
    try {
      const done = await teamService.kioskPunch(person, code, place, openFor(person));
      delete tries.current[person.id];
      setMessage({ ok: true, text: done === 'in' ? L(`Welcome, ${person.name.split(' ')[0]}`, `أهلاً ${person.name.split(' ')[0]}`) : L(`See you, ${person.name.split(' ')[0]}`, `مع السلامة ${person.name.split(' ')[0]}`) });
    } catch (err: any) {
      const denied = err?.code === 'permission-denied';
      if (denied) {
        const n = (t && t.until === 0 ? t.n : 0) + 1;
        tries.current[person.id] = { n, until: n >= MAX_TRIES ? Date.now() + LOCK_MS : 0 };
      } else console.error('Tablet:', err);
      setMessage({ ok: false, text: denied
        ? L('Wrong PIN. If you have none yet, choose one in My TeamFlow on your phone.', 'رمز غير صحيح. إن لم يكن لديك رمز فاختره من صفحة "حسابي" على هاتفك.')
        : L('No internet connection. Try again in a moment.', 'لا يوجد اتصال بالإنترنت. حاول بعد قليل.') });
      setPin('');
    } finally { setBusy(false); }
  };
  const press = (d: string) => {
    if (busy || message?.ok || pin.length >= 4) return;
    const code = pin + d;
    setMessage(null);
    setPin(code);
    if (code.length === 4) punch(code);
  };

  const sky = skyAt(now.getHours() + now.getMinutes() / 60);
  const ink = sky.darkTop ? '#0d213b' : '#fff';
  const key = 'h-[4.5rem] rounded-2xl bg-slate-100 active:bg-[#ffd0a6] text-3xl font-semibold tabular-nums';

  return (
    <div dir={dir} className="min-h-[100dvh] flex flex-col text-start" style={{ background: sky.gradient, color: ink }}>
      <header className="px-5 md:px-10 pt-[max(1.25rem,env(safe-area-inset-top))] flex items-start justify-between gap-4">
        <div>
          <p dir="ltr" className="disp text-6xl md:text-8xl tabular-nums !leading-none">{hhmm(now)}</p>
          <p className="mt-2 text-lg md:text-xl">{now.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}{place ? ` · ${place.name}` : ''}</p>
        </div>
        <div className="flex items-center gap-2 text-[#0d213b]">
          <LanguageSelector align="end" />
          <button type="button" className="chip" aria-label={L('Tablet settings', 'إعدادات الجهاز')} onClick={async () => {
            if (await showConfirm(L('Signing back in needs this tablet’s password.', 'ستحتاج إلى كلمة مرور هذا الجهاز لتسجيل الدخول مجدداً.'), L('Sign out of this tablet?', 'تسجيل خروج هذا الجهاز؟'), 'warning')) onLogout();
          }}><i className="fa-solid fa-right-from-bracket" aria-hidden="true" /></button>
        </div>
      </header>

      <main className="flex-1 px-4 md:px-10 py-6 text-[#0d213b]">
        {projects && !place ? (
          <div className="bg-white rounded-3xl p-6 md:p-8 max-w-2xl">
            <h1 className="text-2xl font-semibold">{L('Where is this tablet?', 'أين يوجد هذا الجهاز؟')}</h1>
            <div className="mt-5 grid sm:grid-cols-2 gap-3">
              {projects.map((p) => <button key={p.id} type="button" className="min-h-[4rem] rounded-2xl bg-[#ffe9d6] hover:bg-[#ffd0a6] px-5 text-lg font-semibold text-start" onClick={() => { localStorage.setItem(PLACE_KEY, p.id); setPlaceId(p.id); }}>{p.name}</button>)}
            </div>
            {projects.length === 0 && <p className="mt-3">{L('Add a workplace first, from an admin account.', 'أضف موقع عمل أولاً من حساب المسؤول.')}</p>}
          </div>
        ) : person ? (
          <div className="mx-auto max-w-sm bg-white rounded-3xl p-6">
            {message?.ok ? (
              <div className="py-12 text-center" role="status">
                <span className="mx-auto w-20 h-20 rounded-full bg-[#14b8a6] flex items-center justify-center text-4xl"><i className="fa-solid fa-check" aria-hidden="true" /></span>
                <p className="mt-6 text-3xl font-semibold">{message.text}</p>
                <p className="mt-2 text-lg tabular-nums" dir="ltr">{hhmm(now)}</p>
              </div>
            ) : (
              <>
                <h1 className="text-2xl font-semibold text-center">{person.name}</h1>
                <p className="text-center text-lg">{openFor(person) ? L('Type your PIN to clock out', 'أدخل رمزك لتسجيل الانصراف') : L('Type your PIN to clock in', 'أدخل رمزك لتسجيل الحضور')}</p>
                <div dir="ltr" className="my-5 flex justify-center gap-4" aria-label={L(`${pin.length} of 4 digits`, `${pin.length} من 4 أرقام`)}>
                  {[0, 1, 2, 3].map((i) => <i key={i} className={`w-5 h-5 rounded-full ${i < pin.length ? 'bg-[#0d213b]' : 'bg-slate-200'}`} />)}
                </div>
                {message && <p role="alert" className="mb-4 text-center font-medium text-rose-800">{message.text}</p>}
                <div dir="ltr" className="grid grid-cols-3 gap-2.5">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button key={d} type="button" disabled={busy} className={key} onClick={() => press(d)}>{d}</button>)}
                  <button type="button" className={`${key} !text-base`} onClick={reset}>{L('Back', 'رجوع')}</button>
                  <button type="button" disabled={busy} className={key} onClick={() => press('0')}>0</button>
                  <button type="button" disabled={busy} className={key} aria-label={L('Delete digit', 'حذف رقم')} onClick={() => { setMessage(null); setPin(pin.slice(0, -1)); }}><i className="fa-solid fa-delete-left" aria-hidden="true" /></button>
                </div>
              </>
            )}
          </div>
        ) : (
          <>
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={L('Find your name', 'ابحث عن اسمك')} aria-label={L('Find your name', 'ابحث عن اسمك')} className="w-full max-w-md h-16 px-6 rounded-full bg-white text-xl outline-none focus:ring-4 ring-[#0d213b]/30" />
            <div className="mt-5 grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
              {people.map((u) => {
                const rec = openFor(u);
                return (
                  <button key={u.id} type="button" disabled={!ready} onClick={() => setPerson(u)} className={`min-h-[6rem] rounded-3xl p-5 text-start active:scale-[.98] transition-transform disabled:opacity-60 ${rec ? 'bg-[#ccf3ed]' : 'bg-white'}`}>
                    <span className="block text-xl font-semibold leading-snug">{u.name}</span>
                    <span className="block mt-1 text-base">{rec ? <>{L('In since', 'حاضر منذ')} <span dir="ltr" className="tabular-nums">{hhmm(rec.checkIn)}</span></> : L('Not in', 'لم يحضر')}</span>
                  </button>
                );
              })}
            </div>
            {people.length === 0 && staff.length > 0 && <p className="mt-6 text-xl font-semibold" style={{ color: ink }}>{L('No one by that name.', 'لا يوجد أحد بهذا الاسم.')}</p>}
          </>
        )}
      </main>
    </div>
  );
};

export default KioskScreen;
