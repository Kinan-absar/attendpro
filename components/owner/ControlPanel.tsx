import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as ReactRouterDOM from 'react-router-dom';
import { saasApi, type PlatformOverviewResponse } from '../../services/saasApi';
import { getPlan } from '../../utils/saasPlans';
import { ownerStats, toDate, type Attention, type OwnerCompany } from '../../utils/ownerStats';
import { Notice, PageTitle, Panel, Spinner, inputCls, useL } from '../workplace/ui';

const { Link } = ReactRouterDOM as any;
type Filter = 'all' | 'free' | 'paying' | 'other';

/** For the owner of TeamFlow only. It reads the platform figures and changes nothing. */
export const ControlPanel: React.FC = () => {
  const { L, isRtl, locale, dir } = useL();
  const [data, setData] = useState<PlatformOverviewResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [refused, setRefused] = useState(false);
  const [busy, setBusy] = useState(true);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [country, setCountry] = useState('');
  const [open, setOpen] = useState('');
  const [shown, setShown] = useState(25);

  const load = useCallback(async () => {
    setBusy(true);
    try { setData(await saasApi.getPlatformOverview()); setFailed(false); } catch (err) {
      console.error('Control panel:', err);
      setFailed(true);
      setRefused([401, 403].includes((err as any)?.status) || /owner|denied|forbidden/i.test((err as any)?.message || ''));
    } finally { setBusy(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const s = useMemo(() => (data ? ownerStats(data, new Date()) : null), [data]);
  const date = (v: unknown) => toDate(v)?.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' }) ?? L('Not recorded', 'غير مسجل');
  const planName = (c: OwnerCompany) => { const p = c.planId === 'internal' ? null : getPlan(c.planId); return p ? (isRtl ? p.nameAr : p.nameEn) : c.planId; };
  const status = (c: OwnerCompany) => ({
    active: c.isFree ? L('Free', 'مجانية') : L('Paying', 'مدفوعة'), pending: L('Not started', 'لم تبدأ'), past_due: L('Payment late', 'دفعة متأخرة'),
    grace_period: L('Payment late', 'دفعة متأخرة'), suspended: L('Suspended', 'موقوفة'), cancelled: L('Cancelled', 'ملغاة'), expired: L('Ended', 'منتهية'), internal: L('Internal', 'داخلية'),
  }[c.status] ?? c.status);
  const colour = (c: OwnerCompany) => c.status !== 'active' ? 'bg-[#ff8265]' : c.isFree ? 'bg-[#ffe9d6]' : 'bg-[#ccf3ed]';

  const title = <PageTitle title={L('Control panel', 'لوحة التحكم')} note={L('Every company on TeamFlow. Only you can open this page.', 'كل الشركات على TeamFlow. لا يفتح هذه الصفحة أحد غيرك.')}>
    <button type="button" className="pill line" disabled={busy} onClick={load}>{busy ? L('Refreshing', 'جارٍ التحديث') : L('Refresh', 'تحديث')}</button>
    <Link to="/platform-admin" className="pill navy">{L('Billing tools', 'أدوات الفوترة')}</Link>
  </PageTitle>;
  if (!s && refused) return <div dir={dir} className="text-start"><Notice>{L('This page is only for the owner of TeamFlow. Sign in with the owner account to open it.', 'هذه الصفحة لمالك TeamFlow فقط. سجّل الدخول بحساب المالك لفتحها.')}</Notice></div>;
  if (!s) return <div dir={dir} className="space-y-6 text-start">{title}{failed ? <Notice tone="error">{L('The figures could not be loaded. Check your connection and refresh.', 'تعذر تحميل الأرقام. تحقق من الاتصال ثم حدّث الصفحة.')}</Notice> : <Spinner />}</div>;

  const tallest = Math.max(1, ...s.skyline.map((w) => w.companies.length));
  const countries = Array.from(new Set(s.newest.map((c) => c.country).filter(Boolean))).sort();
  const q = search.trim().toLowerCase();
  const kindOf = (c: OwnerCompany): Filter => (c.status !== 'active' ? 'other' : c.isFree ? 'free' : 'paying');
  const list = s.newest.filter((c) =>
    (filter === 'all' || kindOf(c) === filter) && (!country || c.country === country) &&
    (!q || [c.companyName, c.companyId, c.ownerEmail].some((v) => (v || '').toLowerCase().includes(q))));

  const why = (a: Attention) => ({
    paid_not_ready: [L('Paid, but their company is not ready', 'دفعوا، لكن شركتهم لم تُجهز'), L('Open Billing tools and retry', 'افتح أدوات الفوترة وأعد المحاولة'), 'bg-[#ff8265]'],
    late: [L('Payment is late', 'الدفعة متأخرة'), a.at ? L(`Paid until ${date(a.at)}`, `مدفوعة حتى ${date(a.at)}`) : '', 'bg-[#ff8265]'],
    ending: [L('Cancelled, still has access', 'أُلغي الاشتراك وما زال يعمل'), L(`Ends ${date(a.at)}`, `ينتهي في ${date(a.at)}`), 'bg-[#ffb52e]'],
    full: [L('Free and out of seats', 'مجانية واكتملت مقاعدها'), L('A good time to suggest an upgrade', 'وقت مناسب لاقتراح الترقية'), 'bg-[#ccf3ed]'],
    unfinished: [L('Started paying, did not finish', 'بدأوا الدفع ولم يكملوه'), date(a.at), 'bg-[#ffd0a6]'],
  }[a.kind]);

  return (
    <div dir={dir} className="space-y-6 pb-12 text-start">
      {title}
      {failed && <Notice>{L('The refresh did not work. These are the last figures that loaded.', 'لم ينجح التحديث. هذه آخر أرقام تم تحميلها.')}</Notice>}

      <section className="rounded-3xl bg-[#0d213b] text-white overflow-hidden grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
        <div className="p-6 md:p-10">
          <p className="disp !leading-none text-8xl md:text-9xl tabular-nums">{s.newest.length}</p>
          <p className="mt-3 text-2xl font-semibold">{L('companies on TeamFlow', 'شركة على TeamFlow')}</p>
          <p className="mt-2 text-lg text-[#ffd0a6]">{L(`${s.week} joined this week, ${s.month} in the last 30 days`, `انضمت ${s.week} هذا الأسبوع، و${s.month} خلال آخر 30 يوماً`)}</p>
        </div>
        {/* One building a week, one lit window for each company that joined */}
        <div className="px-6 md:px-10 pt-2 lg:pt-10 flex flex-col justify-end" role="img" aria-label={L('Companies that joined each week: ', 'الشركات المنضمة كل أسبوع: ') + s.skyline.map((w) => w.companies.length).join(', ')}>
          <div className="flex items-end gap-1.5 md:gap-2.5 h-52" aria-hidden="true">
            {s.skyline.map((w, i) => {
              const n = w.companies.length;
              return (
                <div key={i} className="flex-1 min-w-0 flex flex-col items-center justify-end h-full">
                  {n > 0 && <span className="mb-1.5 text-sm font-semibold tabular-nums">{n}</span>}
                  <div className={`w-full rounded-t-lg p-1.5 flex flex-wrap-reverse content-start justify-center gap-1 overflow-hidden ${i === s.skyline.length - 1 ? 'bg-[#0f8a7c]' : 'bg-[#1e3e69]'}`} style={{ height: `${n ? 24 + (n / tallest) * 60 : 6}%` }}>
                    {Array.from({ length: Math.min(n, 24) }, (_, k) => <i key={k} className="w-2 md:w-2.5 h-2.5 md:h-3 rounded-[2px] bg-[#ffb52e]" />)}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="border-t-2 border-[#ffd0a6] py-3 flex justify-between text-sm text-[#ffd0a6]" aria-hidden="true"><span>{L('10 weeks ago', 'قبل 10 أسابيع')}</span><span>{L('This week', 'هذا الأسبوع')}</span></div>
        </div>
      </section>

      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-[#0d213b]" aria-label={L('Totals', 'الإجمالي')}>
        {[
          { n: s.paying, label: L('paying', 'مدفوعة'), bg: 'bg-[#ccf3ed]' },
          { n: s.free, label: L('on the free plan', 'على الباقة المجانية'), bg: 'bg-[#ffe9d6]' },
          { n: `$${Math.round(s.monthlyUsd).toLocaleString('en-US')}`, label: L('a month, estimated', 'شهرياً، تقديرياً'), bg: 'bg-[#ffb52e]' },
          { n: s.users, label: L('people using it', 'مستخدم'), bg: 'bg-white' },
        ].map((x) => (
          <div key={x.label} className={`rounded-3xl p-5 md:p-6 min-w-0 ${x.bg}`}>
            <p dir="ltr" className={`disp !leading-none text-5xl md:text-6xl tabular-nums ${isRtl ? 'text-right' : ''}`}>{x.n}</p>
            <p className="mt-2 text-lg font-semibold">{x.label}</p>
          </div>
        ))}
      </section>

      <Panel title={s.attention.length ? L(`Needs your attention (${s.attention.length})`, `تحتاج إلى انتباهك (${s.attention.length})`) : L('Needs your attention', 'تحتاج إلى انتباهك')}>
        {s.attention.length === 0 ? <p className="text-base text-slate-600">{L('Nothing right now. Late payments, cancelled plans and full free companies show up here.', 'لا شيء الآن. تظهر هنا الدفعات المتأخرة والاشتراكات الملغاة والشركات المجانية المكتملة.')}</p> : (
          <ul className="grid md:grid-cols-2 gap-3">
            {s.attention.map((a) => {
              const [what, detail, bg] = why(a);
              return (
                <li key={a.kind + a.id} className={`rounded-2xl p-4 text-[#0d213b] min-w-0 ${bg}`}>
                  <p className="text-lg font-semibold truncate">{a.name}</p>
                  <p className="font-medium">{what}</p>
                  {detail && <p className="text-sm">{detail}</p>}
                  {a.email && <a href={`mailto:${a.email}`} dir="ltr" className="inline-flex items-center min-h-[2.75rem] max-w-full font-semibold underline underline-offset-4"><span className="truncate">{a.email}</span></a>}
                </li>
              );
            })}
          </ul>
        )}
      </Panel>

      <Panel title={L('Companies', 'الشركات')}>
        <div className="flex flex-wrap items-center gap-3 mb-5">
          <input type="search" value={search} onChange={(e) => { setSearch(e.target.value); setShown(25); }} placeholder={L('Name, company ID or email', 'الاسم أو رمز الشركة أو البريد')} aria-label={L('Search companies', 'البحث في الشركات')} className={`${inputCls} md:!w-80`} />
          {countries.length > 1 && (
            <select value={country} onChange={(e) => { setCountry(e.target.value); setShown(25); }} aria-label={L('Country', 'الدولة')} className={`${inputCls} md:!w-52`}>
              <option value="">{L('All countries', 'كل الدول')}</option>
              {countries.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          )}
          <div className="subs max-w-full">
            {([['all', L('All', 'الكل')], ['paying', L('Paying', 'مدفوعة')], ['free', L('Free', 'مجانية')], ['other', L('Late or ended', 'متأخرة أو منتهية')]] as [Filter, string][]).map(([k, label]) => (
              <button key={k} type="button" className="sub" aria-current={filter === k ? 'page' : undefined} aria-pressed={filter === k} onClick={() => { setFilter(k); setShown(25); }}>
                {label} <span className="tabular-nums">{k === 'all' ? s.newest.length : s.newest.filter((c) => kindOf(c) === k).length}</span>
              </button>
            ))}
          </div>
        </div>
        {list.length === 0 && <p className="text-base text-slate-600">{s.newest.length ? L('No company matches. Try another search or filter.', 'لا توجد شركة مطابقة. جرّب بحثاً أو تصفية أخرى.') : L('No companies yet.', 'لا توجد شركات بعد.')}</p>}
        <ul className="divide-y divide-slate-200">
          {list.slice(0, shown).map((c) => {
            const isOpen = open === c.companyId;
            const full = c.maxActiveUsers > 0 && c.activeUserCount >= c.maxActiveUsers;
            return (
              <li key={c.companyId}>
                <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? '' : c.companyId)} className="w-full py-4 grid grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,1fr)_9rem_8rem_8rem_1.5rem] items-center gap-x-4 gap-y-1 text-start">
                  <span className="min-w-0"><span className="block text-lg font-semibold text-slate-900 truncate">{c.companyName}</span>
                    <span className="block text-sm text-slate-600 truncate">{[c.country, L(`Joined ${date(c.createdAt)}`, `انضمت ${date(c.createdAt)}`)].filter(Boolean).join(L(', ', '، '))}</span></span>
                  <span className={`justify-self-end md:justify-self-start rounded-full px-3 py-1 text-sm font-semibold text-[#0d213b] ${colour(c)}`}>{status(c)}</span>
                  <span className="hidden md:block text-base text-slate-800">{planName(c)}</span>
                  <span className={`text-base tabular-nums ${full ? 'font-semibold text-rose-800' : 'text-slate-800'}`}>{L(`${c.activeUserCount} of ${c.maxActiveUsers}`, `${c.activeUserCount} من ${c.maxActiveUsers}`)} <span className="md:hidden">{L('users', 'مستخدمين')}</span></span>
                  <i className={`fa-solid fa-chevron-down hidden md:block text-slate-500 transition-transform ${isOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                </button>
                {isOpen && (
                  <dl className="mb-5 rounded-2xl bg-slate-100 p-5 grid sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-4 text-base">
                    {([
                      [L('Owner', 'المالك'), c.ownerEmail ? <a href={`mailto:${c.ownerEmail}`} dir="ltr" className="underline underline-offset-4 break-all">{c.ownerEmail}</a> : L('Not recorded', 'غير مسجل')],
                      [L('Company ID', 'رمز الشركة'), <span dir="ltr" className="break-all">{c.companyId}</span>],
                      [L('Plan', 'الباقة'), `${planName(c)}${c.billingInterval === 'yearly' ? L(', paid yearly', '، دفع سنوي') : c.billingInterval === 'monthly' && !c.isFree ? L(', paid monthly', '، دفع شهري') : ''}`],
                      ...(c.isFree ? [] : [
                        [L('Last payment', 'آخر دفعة'), date(c.lastPaymentAt)],
                        [c.status === 'cancelled' ? L('Access ends', 'ينتهي الوصول') : L('Next renewal', 'التجديد القادم'), date(c.status === 'cancelled' ? c.paidThrough : c.nextBillingDate || c.paidThrough)],
                      ]),
                    ] as [string, React.ReactNode][]).map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-sm text-slate-600">{k}</dt><dd className="font-semibold text-slate-900">{v}</dd></div>)}
                  </dl>
                )}
              </li>
            );
          })}
        </ul>
        {list.length > shown && <button type="button" className="pill line mt-5 text-brand" onClick={() => setShown(shown + 25)}>{L(`Show more (${list.length - shown})`, `عرض المزيد (${list.length - shown})`)}</button>}
      </Panel>
    </div>
  );
};

export default ControlPanel;
